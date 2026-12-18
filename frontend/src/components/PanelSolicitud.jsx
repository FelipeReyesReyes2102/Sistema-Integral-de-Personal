import { useEffect, useState } from 'react'
import { AlarmClock, ArrowLeftRight, ArrowRight, CalendarDays, ChevronDown, ChevronUp, CircleCheck, Clock, DoorOpen, Factory, FileText, Footprints, Info, Laptop, Plus, Save, Send, TreePalm, TriangleAlert, UserCheck, X, Zap } from 'lucide-react'
import { api } from '../api'
import { DESVIACIONES, TIPOS_NOMINA, cantSaldo, enHoras, esAdmin, fmtFecha, hhmm, horasEntre, hoyISO, num, parseISO } from '../utils'
import FirmaPad from './FirmaPad'
import SelectorFecha from './SelectorFecha'
import SelectorHora from './SelectorHora'
import BuscarJefe from './BuscarJefe'

/**
 * Ventana centrada de los días elegidos en el calendario: arriba lo que hay esos días (`info`) y abajo
 * "Crear solicitud", que despliega tipo, periodo, rango (sincronizado con el calendario) y resumen en vivo.
 * Vacaciones y home office se firman y envían aquí mismo: lo autoriza el jefe directo (se puede elegir un sustituto).
 * Los permisos (llegada tarde, salida temprana, sale y regresa o no asistir a planta) son de un solo día: el elegido en el calendario;
 * se elige el tipo aquí y se abre la ventana de siempre con el tipo y la fecha ya puestos.
 */
const PERMISOS_PANEL = [
  { clave: 'llegada_tarde', nombre: 'Llegada tarde', Icono: AlarmClock },
  { clave: 'salida_temprana', nombre: 'Salida temprana', Icono: DoorOpen },
  // Salida durante la jornada: sale y vuelve el mismo día (caseta registra la salida y el regreso)
  { clave: 'salida_intermedia', nombre: 'Sale y regresa', Icono: Footprints, nombreFijo: true },
  { clave: 'no_asistir_a_planta', nombre: 'No asistir a planta', Icono: Factory },
]

export default function PanelSolicitud({
  seleccion, onSeleccion, calc,
  periodos, periodoId, onPeriodo, hayGeneral, diasGeneral, maxDias, fechaMax, colorDe, periodoBloque,
  homeOffice = true, permisos = true, onEquipo, onPermuta = null,
  onVacaciones, onHomeOffice, onPermiso, onCerrar, info = null, formAbierto = true, onFormAbierto,
  empleado, usuarioId, onEnviado, noLaborable, diaInfo, bloqueo = null, tiposPermiso = null,
}) {
  const puedeVac = periodos.length > 0
  const tipos = [
    puedeVac && { k: 'vacaciones', label: 'Vacaciones', Icono: TreePalm },
    homeOffice && { k: 'home_office', label: 'Home office', Icono: Laptop },
    permisos && { k: 'permiso', label: 'Permiso', Icono: FileText },
    onPermuta && { k: 'permuta', label: 'Permuta', Icono: ArrowLeftRight },
  ].filter(Boolean)
  // Tipos de permiso que se pueden pedir desde aquí (los que tenga la sede de estos tres)
  const opcionesPermiso = PERMISOS_PANEL
    .filter((o) => (tiposPermiso ? tiposPermiso.some((t) => t.clave === o.clave) : o.clave !== 'no_asistir_a_planta'))
    .map((o) => ({ ...o, nombre: (!o.nombreFijo && tiposPermiso?.find((t) => t.clave === o.clave)?.nombre) || o.nombre }))
  const [permisoTipo, setPermisoTipo] = useState(null)
  const [permisoHora, setPermisoHora] = useState('') // llegada tarde: a qué hora llega; salida temprana / sale y regresa: a qué hora sale
  const [permisoRegreso, setPermisoRegreso] = useState('') // sale y regresa: a qué hora vuelve
  const saleRegresa = permisoTipo === 'salida_intermedia'
  const pideHora = permisoTipo === 'llegada_tarde' || permisoTipo === 'salida_temprana' || saleRegresa
  const cfgPermiso = tiposPermiso?.find((t) => t.clave === permisoTipo)
  const pideNomina = pideHora && cfgPermiso?.pide_nomina !== false
  const [tipoNomina, setTipoNomina] = useState('')
  const [turnoDia, setTurnoDia] = useState(null) // {entrada, salida} del día elegido
  const [tipoSel, setTipo] = useState(null)
  const tipo = tipos.some((t) => t.k === tipoSel) ? tipoSel : tipos[0]?.k
  const [comentario, setComentario] = useState('')
  const hoy = hoyISO()

  // Quién autoriza: su jefe directo (o el de su grupo); se puede elegir un autorizador sustituto
  const [jefes, setJefes] = useState([])
  const [aprobador, setAprobador] = useState(null)
  const [cambiarJefe, setCambiarJefe] = useState(false)
  const [firma, setFirma] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [confirmar, setConfirmar] = useState(false) // ventana «¿Seguro?» con el detalle antes de enviar
  // Con la confirmación abierta, Esc solo la cierra (no cierra el panel)
  useEffect(() => {
    if (!confirmar) return
    const tecla = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); setConfirmar(false) } }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  }, [confirmar])
  const [errorEnvio, setErrorEnvio] = useState('')
  const requiereJefe = !esAdmin(empleado)
  useEffect(() => {
    if (!empleado) return
    api('/jefes', { query: { sede_id: empleado.sede_id } }).then((js) => {
      const lista = js.filter((j) => j.id !== empleado.id)
      setJefes(lista)
      const porDefecto = lista.find((j) => j.id === empleado.jefe_id)
        || lista.find((j) => (empleado.jefes_grupo || []).includes(j.id)) || (lista.length === 1 ? lista[0] : null)
      setAprobador((a) => a ?? porDefecto?.id ?? null)
    }).catch(() => {})
  }, [empleado?.id])
  const elegido = jefes.find((j) => j.id === aprobador)
  const esDirecto = !!elegido && (elegido.id === empleado?.jefe_id || (empleado?.jefes_grupo || []).includes(elegido.id))

  const inicio = seleccion?.inicio || ''
  const fin = seleccion?.fin || ''
  const general = periodoId === 'general'
  const periodoSel = periodos.find((p) => p.id === periodoId)
  const disponible = general ? diasGeneral : periodoSel?.dias_disponible ?? 0
  // Con la política de horas activa el saldo se muestra en horas
  const enH = enHoras(null, periodos)
  const horasGeneral = periodos.reduce((t, p) => t + (p.horas_disponible > 0 ? p.horas_disponible : 0), 0)
  const dispH = general ? horasGeneral : periodoSel?.horas_disponible ?? 0
  const naturales = inicio && fin ? Math.round((parseISO(fin) - parseISO(inicio)) / 864e5) + 1 : 0
  const esVac = tipo === 'vacaciones'
  const esPermiso = tipo === 'permiso'

  useEffect(() => {
    if (!(esPermiso && pideHora && inicio)) return
    api('/turnos/horario', { query: { fecha: inicio, ...(empleado?.id ? { usuario_id: empleado.id } : {}) } })
      .then((h) => setTurnoDia(h.turno ? { entrada: hhmm(h.entrada), salida: hhmm(h.salida) } : null))
      .catch(() => setTurnoDia(null))
  }, [esPermiso, pideHora, inicio, empleado?.id])
  // Horario del permiso: llegada tarde va de la entrada del turno a la hora de llegada; salida temprana, de la hora de salida al fin del turno
  const horaIni = permisoTipo === 'llegada_tarde' ? turnoDia?.entrada : permisoHora
  const horaFin = permisoTipo === 'llegada_tarde' ? permisoHora : saleRegresa ? permisoRegreso : turnoDia?.salida
  const horasPermiso = pideHora && horaIni && horaFin ? horasEntre(horaIni, horaFin) : 0
  // Horas que se pueden elegir: cada 15 minutos dentro del turno (sin la entrada ni la salida)
  const aMin = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5))
  const aHora = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const opcionesHora = turnoDia ? Array.from({ length: Math.max(0, Math.floor((aMin(turnoDia.salida) - aMin(turnoDia.entrada)) / 15) - 1) },
    (_, i) => aHora(aMin(turnoDia.entrada) + (i + 1) * 15)) : []
  const tiempoDe = (h) => num(permisoTipo === 'llegada_tarde' ? horasEntre(turnoDia.entrada, h) : horasEntre(h, turnoDia.salida)) + ' h'
  // Sale y regresa: el regreso, después de la salida y a más tardar al terminar el turno
  const opcionesRegreso = saleRegresa && permisoHora && turnoDia
    ? [...opcionesHora.filter((h) => aMin(h) > aMin(permisoHora)), turnoDia.salida].filter((h, i, l) => l.indexOf(h) === i) : []
  const tiempoFuera = (h) => num(horasEntre(permisoHora, h)) + ' h fuera'
  const faltaRegreso = saleRegresa && !permisoRegreso
  const errorHora = pideHora && permisoHora && !faltaRegreso && turnoDia && horasPermiso <= 0
    ? (permisoTipo === 'llegada_tarde' ? `La hora de llegada debe ser después de las ${turnoDia.entrada}`
      : saleRegresa ? `La hora de regreso debe ser después de las ${permisoHora}` : `La hora de salida debe ser antes de las ${turnoDia.salida}`)
    : null

  // Un permiso es de un solo día: si había varios días elegidos, se queda el primero
  useEffect(() => {
    if (esPermiso && inicio && fin !== inicio) onSeleccion({ inicio, fin: inicio })
  }, [esPermiso, inicio, fin])

  // Tope solo para vacaciones: días disponibles del periodo y fecha de vencimiento
  const excede = esVac && fin && calc && maxDias !== null && calc.dias_habiles > Math.floor(maxDias + 1e-6)
    ? `Para vacaciones tienes máximo ${Math.floor(maxDias + 1e-6)} días laborales`
    : esVac && fin && fechaMax && fin > fechaMax ? `Para vacaciones, a más tardar el ${fmtFecha(fechaMax, false)}` : null
  // Si no se puede, el servidor dice con qué excepción sí (la autorizan su jefe y GH); se elige aquí
  const [desviacion, setDesviacion] = useState(null)
  useEffect(() => { setDesviacion(null) }, [inicio, fin, periodoId])
  const excepciones = esVac && fin && calc?.desviaciones?.length ? calc.desviaciones : []
  const conExcepcion = !!desviacion && excepciones.includes(desviacion)
  // Con excepción también la autoriza una persona de GH (si su flujo lo pide): el empleado elige a quién se le envía
  const pideGh = conExcepcion && calc?.pide_gh_excepcion !== false
  const quienesExcepcion = calc?.flujo_excepcion || 'tu jefe y GH'
  const [ghs, setGhs] = useState(null)
  const [aprobadorGh, setAprobadorGh] = useState('')
  useEffect(() => {
    if (!pideGh || ghs) return
    api('/gh-aprobadores', { query: { sede_id: empleado?.sede_id } }).then((l) => {
      setGhs(l)
      if (l.length === 1) setAprobadorGh(String(l[0].id))
    }).catch(() => setGhs([]))
  }, [pideGh])
  const faltaGh = pideGh && (ghs === null || (ghs.length > 0 && !aprobadorGh))
  const nombreGh = ghs?.find((g) => String(g.id) === aprobadorGh)?.nombre
  const errorVac = esVac && !conExcepcion ? excede || calc?.errores?.[0] : null

  function cambiarDesde(v) {
    if (!v) return onSeleccion(null)
    onSeleccion({ inicio: v, fin: fin && fin >= v ? fin : null })
  }
  function cambiarHasta(v) {
    if (!v) return onSeleccion(inicio ? { inicio, fin: null } : null)
    if (!inicio) return onSeleccion({ inicio: v, fin: v })
    onSeleccion(v < inicio ? { inicio: v, fin: inicio } : { inicio, fin: v })
  }

  let deshabilitado = false
  let etiqueta = 'Continuar: firmar y enviar'
  if (esVac) {
    if (!inicio) etiqueta = 'Abrir solicitud de vacaciones'
    else if (!fin) { deshabilitado = true; etiqueta = 'Elige el último día' }
    else if (!calc) { deshabilitado = true; etiqueta = 'Calculando…' }
    else if (errorVac) deshabilitado = true
  } else if (tipo === 'home_office') {
    if (!inicio) etiqueta = 'Abrir solicitud de home office'
    else if (!fin) { deshabilitado = true; etiqueta = 'Elige el último día' }
  } else if (tipo === 'permuta') etiqueta = 'Elegir días de la permuta'
  else if (!inicio) { deshabilitado = true; etiqueta = 'Elige el día en el calendario' }
  else if (!permisoTipo) { deshabilitado = true; etiqueta = 'Elige el tipo de permiso' }
  else if (pideHora && !permisoHora) { deshabilitado = true; etiqueta = permisoTipo === 'llegada_tarde' ? 'Indica a qué hora llegas' : 'Indica a qué hora sales' }
  else if (faltaRegreso) { deshabilitado = true; etiqueta = 'Indica a qué hora regresas' }

  function continuar() {
    if (esVac) onVacaciones(comentario)
    else if (tipo === 'home_office') onHomeOffice(comentario)
    else if (tipo === 'permuta') onPermuta()
    else onPermiso(comentario, permisoTipo, pideHora ? permisoHora : null)
  }

  // Vacaciones y home office se firman y envían desde aquí (sin abrir otra ventana)
  const esHO = tipo === 'home_office'
  const enLinea = esVac || esHO || esPermiso
  const permisoListo = !!permisoTipo && (!pideHora || (!!permisoHora && !faltaRegreso && !!turnoDia && !errorHora)) && (!pideNomina || !!tipoNomina)
  const datosListos = enLinea && !!inicio && !!fin && (!requiereJefe || !!aprobador) && !faltaGh
    && (esVac ? !!calc && !errorVac : !!comentario.trim()) && (!esPermiso || permisoListo)
  let etiquetaEnvio = 'Enviar solicitud'
  if (!inicio) etiquetaEnvio = esPermiso ? 'Elige el día en el calendario' : 'Elige los días en el calendario'
  else if (!fin) etiquetaEnvio = 'Elige el último día'
  else if (esPermiso && !permisoTipo) etiquetaEnvio = 'Elige el tipo de permiso'
  else if (esPermiso && pideHora && !permisoHora) etiquetaEnvio = permisoTipo === 'llegada_tarde' ? 'Indica a qué hora llegas' : 'Indica a qué hora sales'
  else if (esPermiso && faltaRegreso && turnoDia) etiquetaEnvio = 'Indica a qué hora regresas'
  else if (esPermiso && pideHora && !turnoDia) etiquetaEnvio = 'No tienes turno ese día'
  else if (esPermiso && pideNomina && !tipoNomina) etiquetaEnvio = 'Elige el tiempo en nómina'
  else if (esPermiso && !comentario.trim()) etiquetaEnvio = 'Escribe el motivo'
  else if (esVac && !calc) etiquetaEnvio = 'Calculando…'
  else if (esHO && !comentario.trim()) etiquetaEnvio = 'Escribe tus actividades'
  else if (requiereJefe && !aprobador) etiquetaEnvio = 'Elige quién autoriza'
  else if (faltaGh) etiquetaEnvio = 'Elige quién autoriza en GH'
  else if (!firma && !errorVac) etiquetaEnvio = 'Firma para enviar'

  async function enviar(definitivo) {
    setErrorEnvio('')
    setEnviando(true)
    try {
      if (esVac) {
        await api('/vacaciones', { method: 'POST', body: {
          periodo_id: general ? null : periodoId, fecha_inicio: inicio, fecha_fin: fin, comentario,
          aprobador_id: aprobador, enviar: definitivo, usuario_id: usuarioId, firma, horas: null, cuenta_como_bloque: false,
          desviacion: conExcepcion ? desviacion : null, aprobador_gh_id: pideGh && aprobadorGh ? Number(aprobadorGh) : null,
        } })
      } else if (esPermiso) {
        await api('/permisos', { method: 'POST', body: {
          tipo: permisoTipo, fecha: inicio, fecha_fin: pideHora ? null : inicio,
          hora_inicio: pideHora ? horaIni : null, hora_fin: pideHora ? horaFin : null, tipo_nomina: pideNomina ? tipoNomina : null,
          motivo: comentario.trim(), departamento: empleado?.departamento || '', aprobador_id: aprobador,
          enviar: definitivo, usuario_id: empleado?.id, firma,
        } })
      } else {
        await api('/permisos', { method: 'POST', body: {
          tipo: 'home_office', fecha: inicio, fecha_fin: fin, hora_inicio: null, hora_fin: null, tipo_nomina: null,
          motivo: comentario.trim(), departamento: empleado?.departamento || '', aprobador_id: aprobador,
          enviar: definitivo, usuario_id: empleado?.id, firma,
        } })
      }
      window.dispatchEvent(new Event('pendientes:refrescar'))
      onEnviado?.(definitivo)
    } catch (e) {
      setErrorEnvio(e.message)
    } finally {
      setEnviando(false)
    }
  }

  // Por pasos: cada paso se habilita hasta que los anteriores están completos (no se puede escribir ni guardar antes)
  const pasos = esPermiso
    ? [['dia', !!inicio], ['permTipo', !!permisoTipo], pideHora && ['hora', !!permisoHora && !faltaRegreso && !!turnoDia && !errorHora],
      pideNomina && ['nomina', !!tipoNomina], ['texto', !!comentario.trim()], ['autoriza', !requiereJefe || !!aprobador], ['firma', !!firma]]
    : [['fechas', !!inicio && !!fin && (!esVac || (!!calc && !errorVac))], ['texto', esVac || !!comentario.trim()],
      ['autoriza', (!requiereJefe || !!aprobador) && !faltaGh], ['firma', !!firma]]
  const orden = pasos.filter(Boolean)
  const habil = (k) => {
    const i = orden.findIndex(([n]) => n === k)
    return i <= 0 || orden.slice(0, i).every(([, ok]) => ok)
  }
  // Atributos del <fieldset> de cada paso (deshabilitado desactiva todo lo de adentro)
  const paso = (k) => ({ className: `ns-paso ${habil(k) ? '' : 'bloqueado'}`, disabled: !habil(k) })

  const reparto = calc?.reparto || []
  const numAutoriza = esPermiso ? (pideNomina ? 6 : pideHora ? 5 : 4) : 4
  const despues = esVac && calc && fin ? disponible - calc.dias_habiles : null
  const despuesH = esVac && calc && fin ? dispH - (calc.horas ?? 0) : null
  const bloque = esVac && periodoBloque?.vigente && !periodoBloque.bloque_cumplido ? periodoBloque.minimo_dias : null

  const varios = !!inicio && !!fin && fin !== inicio
  const largo = (iso) => parseISO(iso).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const titulo = !inicio ? 'Elige los días en el calendario' : varios ? `${fmtFecha(inicio, false)} al ${fmtFecha(fin, false)}` : largo(inicio)

  return (
    <aside className="ns">
      <div className="ns-cab">
        <span className="ns-eti"><CalendarDays size={13} /> {varios ? `${naturales} días seleccionados` : 'Día seleccionado'}</span>
        <h3>{titulo}</h3>
        {onCerrar && (
          <button type="button" className="ns-cerrar" onClick={onCerrar} title="Cerrar (Esc)" aria-label="Cerrar">
            <X size={16} />
          </button>
        )}
      </div>

      {info && !(formAbierto && tipos.length > 0 && !bloqueo) && <div className="ns-info">{info}</div>}


      {!bloqueo && tipos.length > 0 && !formAbierto && (
        <div className="ns-crear-zona">
          <button type="button" className="ns-crear" onClick={() => onFormAbierto?.(true)}>
            <Plus size={17} /> Crear solicitud <ChevronDown size={17} />
          </button>
        </div>
      )}

      {!bloqueo && tipos.length > 0 && formAbierto && (
      <div className="ns-cuerpo ns-desplegado">
        <div className="ns-form-cab">
          <span><Zap size={14} /> Nueva solicitud</span>
        </div>
        {/* Izquierda: qué se pide; derecha: quién autoriza, firma y envío (el tamaño no cambia con el tipo) */}
        <div className="ns-col ns-col-izq">
        <div className="ns-campo">
          <label>1. Tipo</label>
          <div className="ns-tipos" role="radiogroup" aria-label="Tipo de solicitud">
            {tipos.map(({ k, label, Icono }) => (
              <button key={k} type="button" role="radio" aria-checked={tipo === k}
                className={`ns-tipo ${tipo === k ? 'activo' : ''} t-${k}`} onClick={() => { if (k !== tipo) { setTipo(k); setComentario('') } }}>
                <Icono size={16} /> <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {esVac && periodos.length > 0 && (hayGeneral || periodos.length > 1) && (
          <div className="ns-campo">
            <label>Periodo</label>
            <div className="sel-periodos" role="radiogroup" aria-label="Periodo vacacional">
              {hayGeneral && (
                <button type="button" role="radio" aria-checked={general}
                  className={`sel-periodo ${general ? 'activo' : ''}`} style={{ '--c': 'var(--primary)' }}
                  onClick={() => onPeriodo('general')} title="Suma tus periodos y descuenta primero los días del más antiguo">
                  <i /> General · {cantSaldo(enH, horasGeneral, diasGeneral, true)}
                </button>
              )}
              {periodos.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={p.id === periodoId}
                  className={`sel-periodo ${p.id === periodoId ? 'activo' : ''}`} style={{ '--c': colorDe(p) }}
                  onClick={() => onPeriodo(p.id)} title={`Vence el ${fmtFecha(p.fecha_vencimiento, false)}`}>
                  <i /> {p.nombre} · {cantSaldo(enH, p.horas_disponible, p.dias_disponible, true)}
                </button>
              ))}
            </div>
          </div>
        )}

        {esPermiso && (
          <fieldset {...paso('permTipo')}>
          <div className="ns-campo">
            <label>2. Tipo de permiso</label>
            <div className="ns-tipos ns-permisos" role="radiogroup" aria-label="Tipo de permiso">
              {opcionesPermiso.map(({ clave, nombre, Icono }) => (
                <button key={clave} type="button" role="radio" aria-checked={permisoTipo === clave}
                  className={`ns-tipo ${permisoTipo === clave ? 'activo' : ''} t-permiso`} onClick={() => { if (clave !== permisoTipo) { setPermisoTipo(clave); setPermisoHora(''); setPermisoRegreso('') } }}>
                  <Icono size={16} /> <span>{nombre}</span>
                </button>
              ))}
            </div>
          </div>
          </fieldset>
        )}
        {esPermiso && pideHora && (
          <>
            <fieldset {...paso('hora')}>
            <div className={saleRegresa ? 'ns-horas-par' : 'ns-horas-uno'}>
            <div className="ns-campo">
              <label>3. {permisoTipo === 'llegada_tarde' ? 'Hora de llegada' : saleRegresa ? 'Sale a las' : 'Hora de salida'}</label>
              <SelectorHora value={permisoHora} onChange={(h) => { setPermisoHora(h); if (permisoRegreso && aMin(permisoRegreso) <= aMin(h)) setPermisoRegreso('') }}
                opciones={opcionesHora} detalle={saleRegresa ? undefined : tiempoDe}
                etiqueta={permisoTipo === 'llegada_tarde' ? 'Hora de llegada' : saleRegresa ? 'Sale a las' : 'Hora de salida'}
                placeholder={turnoDia ? 'Elegir hora' : 'Sin turno ese día'} />
            </div>
            {saleRegresa && (
              <div className="ns-campo">
                <label>y regresa a las</label>
                <SelectorHora value={permisoRegreso} onChange={setPermisoRegreso} opciones={opcionesRegreso} detalle={tiempoFuera}
                  etiqueta="Regresa a las" placeholder={!turnoDia ? 'Sin turno ese día' : permisoHora ? 'Elegir hora' : 'Primero la hora de salida'} />
              </div>
            )}
            </div>
            <div className="ns-resumen" aria-live="polite">
              <div className="ns-res-cab">
                <span>{saleRegresa ? 'Tiempo fuera' : 'Tiempo del permiso'}</span>
                <b>{horasPermiso > 0 ? `${num(horasPermiso)} h` : '—'}</b>
              </div>
              <div className="ns-res-detalle">
                {turnoDia ? `Turno ${turnoDia.entrada} - ${turnoDia.salida}` : 'Sin turno ese día'}
                {horasPermiso > 0 && ` · ${permisoTipo === 'llegada_tarde' ? `llegas a las ${permisoHora}`
                  : saleRegresa ? `sales a las ${permisoHora} y regresas a las ${permisoRegreso}` : `sales a las ${permisoHora}`}`}
              </div>
              {errorHora && <div className="ns-aviso error"><TriangleAlert size={13} /> {errorHora}</div>}
            </div>
            </fieldset>
            {pideNomina && (
              <fieldset {...paso('nomina')}>
              <div className="ns-campo">
                <label htmlFor="ns-nomina">4. Tiempo en nómina</label>
                <select id="ns-nomina" className="ns-select" value={tipoNomina} onChange={(e) => setTipoNomina(e.target.value)}>
                  <option value="">Selecciona…</option>
                  {Object.entries(TIPOS_NOMINA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              </fieldset>
            )}
          </>
        )}

        {!esPermiso && tipo !== 'permuta' && (<fieldset {...paso('fechas')}>
        <div className="ns-campo">
          <div className="ns-campo-cab">
            <label>2. Fechas</label>
          </div>
          <div className="ns-fechas">
            <div><span>Desde</span>
              <SelectorFecha etiqueta="Desde" value={inicio} min={hoy} max={esVac && fechaMax ? fechaMax : undefined}
                rango={[inicio, fin]} noLaborable={noLaborable} diaInfo={diaInfo} onChange={cambiarDesde} />
            </div>
            <div><span>Hasta</span>
              <SelectorFecha etiqueta="Hasta" value={fin} min={inicio || hoy} max={esVac && fechaMax ? fechaMax : undefined}
                rango={[inicio, fin]} noLaborable={noLaborable} diaInfo={diaInfo} onChange={cambiarHasta} placeholder="Último día" />
            </div>
          </div>
        </div>

        <div className="ns-resumen" aria-live="polite">
          <div className="ns-res-cab">
            <span>{esVac ? 'Días a descontar' : 'Días laborales'}</span>
            <b>{fin && calc ? `${calc.dias_habiles} día${calc.dias_habiles === 1 ? '' : 's'}` : '—'}</b>
          </div>
          <div className="ns-res-detalle">
            {!inicio && 'Elige el primer y el último día: se descuentan solo los días laborales (sin fines de semana, descansos ni festivos).'}
            {inicio && !fin && `Elige el último día…${esVac && maxDias ? ` Máximo ${Math.floor(maxDias + 1e-6)} días laborales${fechaMax ? `, a más tardar el ${fmtFecha(fechaMax, false)}` : ''}.` : ''}`}
            {inicio && fin && (
              <>
                {fmtFecha(inicio, false)}{naturales > 1 && ` al ${fmtFecha(fin, false)}`} · {naturales} día{naturales === 1 ? '' : 's'} natural{naturales === 1 ? '' : 'es'}
                {reparto.length > 1 && <div>{reparto.map((t) => `${t.dias} del ${t.periodo_nombre}`).join(' + ')}</div>}
              </>
            )}
          </div>
          {esVac && (
            <div className="ns-res-saldo">
              <span>Saldo después</span>
              <span className="ns-res-cifras">
                {cantSaldo(enH, dispH, disponible, true)} <ArrowRight size={12} />
                <b className={(enH ? despuesH : despues) !== null && (enH ? despuesH : despues) < 0 ? 'neg' : ''}>{cantSaldo(enH, despuesH ?? dispH, despues ?? disponible, true)}</b>
              </span>
            </div>
          )}
          {errorVac && fin && <div className="ns-aviso error"><TriangleAlert size={13} /> {errorVac}</div>}
          {excepciones.map((d) => (
            <label key={d} className={`ns-excepcion ${desviacion === d ? 'activa' : ''}`}>
              <input type="checkbox" checked={desviacion === d} onChange={(e) => setDesviacion(e.target.checked ? d : null)} />
              <span><b>{DESVIACIONES[d].opcion}</b>
                <small>{DESVIACIONES[d].detalle(calc.minimo_dias)} La autoriza: {quienesExcepcion}.</small></span>
            </label>
          ))}
        </div>
        </fieldset>)}

        {tipo === 'permuta' && (
          <div className="ns-campo">
            <div className="ns-aviso"><ArrowLeftRight size={13} /> Trabaja un día que no te toca (con el horario de tu turno
              de ese día) y descansa otro laborable, o mándalo a tu saldo de permuta. Sin festivos. La aprueban tu jefe y luego GH.</div>
          </div>
        )}
        {tipo !== 'permuta' && <fieldset {...paso('texto')}>
        <div className="ns-campo">
          <label htmlFor="ns-comentario">
            {esHO ? <>3. Actividades a realizar <i className="ns-req">*</i></> : esPermiso ? <>{pideNomina ? 5 : pideHora ? 4 : 3}. Motivo <i className="ns-req">*</i></> : <>3. Comentario <span className="muted">(opcional)</span></>}
          </label>
          <textarea id="ns-comentario" rows={2} value={comentario} onChange={(e) => setComentario(e.target.value)}
            placeholder={esVac ? 'Ej. viaje familiar; mis pendientes quedan cubiertos.'
              : esHO ? 'Ej. revisión de reportes y atención de tickets.' : 'Motivo del permiso'} />
        </div>
        </fieldset>}

        </div>
        <div className="ns-col ns-col-der">
        {enLinea && (
          <>
            <fieldset {...paso('autoriza')}>
            <div className="ns-campo">
              <div className="ns-campo-cab">
                <label>{numAutoriza}. Autoriza</label>
                {jefes.length > 1 && elegido && (
                  <button type="button" className="ns-link" onClick={() => setCambiarJefe((c) => !c)}>
                    {cambiarJefe ? 'Cancelar' : 'Elegir sustituto'}
                  </button>
                )}
              </div>
              {cambiarJefe || (requiereJefe && !elegido) ? (
                <BuscarJefe jefes={jefes} empleado={empleado} autoFocus={cambiarJefe}
                  onElegir={(id) => { setAprobador(id); setCambiarJefe(false) }} />
              ) : (
                <div className="ns-jefe">
                  <UserCheck size={16} />
                  <span><b>{elegido?.nombre || 'Administración'}</b>
                    <small>{!elegido ? 'Sin jefe asignado' : esDirecto ? 'Tu jefe directo' : 'Autorizador sustituto'}</small></span>
                </div>
              )}
              {pideGh && ghs?.length > 0 && (
                <select className="ns-select ns-gh" value={aprobadorGh} onChange={(e) => setAprobadorGh(e.target.value)}
                  aria-label="Quién de GH autoriza la excepción">
                  <option value="">Elige quién de GH la autoriza…</option>
                  {ghs.map((g) => <option key={g.id} value={g.id}>{g.nombre}{g.puesto ? ` · ${g.puesto}` : ''}</option>)}
                </select>
              )}
            </div>
            </fieldset>
            <fieldset {...paso('firma')}>
            <div className="ns-campo ns-firma">
              <label>{numAutoriza + 1}. Firma</label>
              <FirmaPad onChange={setFirma} />
            </div>
            </fieldset>
          </>
        )}

        {errorEnvio && <div className="ns-aviso error"><TriangleAlert size={13} /> {errorEnvio}</div>}
        {enLinea ? (
          <button type="button" className="ns-enviar" onClick={() => setConfirmar(true)} disabled={!datosListos || !firma || enviando}
            title={errorVac || undefined}>
            <Send size={15} /> {enviando ? 'Enviando…' : etiquetaEnvio}
          </button>
        ) : (
          <button type="button" className="ns-enviar" onClick={continuar} disabled={deshabilitado} title={errorVac || undefined}>
            <Send size={15} /> {etiqueta}
          </button>
        )}
        </div>
      </div>
      )}

      {confirmar && (() => {
        const nombreTipo = esVac ? 'Vacaciones' : esHO ? 'Home office'
          : `Permiso · ${opcionesPermiso.find((o) => o.clave === permisoTipo)?.nombre || ''}`
        const IconoTipo = esVac ? TreePalm : esHO ? Laptop : FileText
        const filas = [
          ['Fecha', varios ? `${fmtFecha(inicio, false)} al ${fmtFecha(fin, false)}` : largo(inicio)],
          esVac && calc && (enH
            ? ['Horas a descontar', `${num(calc.horas)} h (${calc.dias_habiles} día${calc.dias_habiles === 1 ? '' : 's'}) · te quedan ${num(despuesH ?? dispH)} h`]
            : ['Días a descontar', `${calc.dias_habiles} día${calc.dias_habiles === 1 ? '' : 's'} · te quedan ${num(despues ?? disponible)} d`]),
          esHO && calc && ['Días laborales', `${calc.dias_habiles} día${calc.dias_habiles === 1 ? '' : 's'}`],
          esPermiso && pideHora && ['Horario', `${horaIni} a ${horaFin} · ${num(horasPermiso)} h`],
          esPermiso && !pideHora && ['Duración', 'Día completo'],
          esPermiso && pideNomina && ['Tiempo en nómina', TIPOS_NOMINA[tipoNomina]],
          [esHO ? 'Actividades' : esPermiso ? 'Motivo' : 'Comentario', comentario.trim() || '—'],
          ['Autoriza', elegido?.nombre || 'Administración'],
          esVac && pideGh && nombreGh && ['Autoriza en GH', nombreGh],
          esVac && conExcepcion && ['Excepción', `${DESVIACIONES[desviacion].nombre} · la autoriza: ${quienesExcepcion}`],
        ].filter(Boolean)
        return (
          <div className="ns-confirma-velo" onClick={() => !enviando && setConfirmar(false)}>
            <div className="ns-confirma" role="alertdialog" aria-modal="true" aria-labelledby="ns-confirma-tit" onClick={(e) => e.stopPropagation()}>
              <div className="ns-confirma-cab">
                <span className={`ns-confirma-ico t-${tipo}`}><IconoTipo size={20} /></span>
                <div>
                  <h4 id="ns-confirma-tit">¿Seguro que quieres enviar esta solicitud?</h4>
                  <span>{nombreTipo}</span>
                </div>
              </div>
              <dl className="ns-confirma-det">
                {filas.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                {typeof firma === 'string' && firma.startsWith('data:') && (
                  <div><dt>Firma</dt><dd><img src={firma} alt="Tu firma" className="ns-confirma-firma" /></dd></div>
                )}
              </dl>
              {errorEnvio && <div className="ns-aviso error"><TriangleAlert size={13} /> {errorEnvio}</div>}
              <div className="ns-confirma-pie">
                <button type="button" className="btn" onClick={() => setConfirmar(false)} disabled={enviando}>Regresar</button>
                <button type="button" className="ns-enviar" onClick={() => enviar(true)} disabled={enviando} autoFocus>
                  <Send size={15} /> {enviando ? 'Enviando…' : 'Sí, enviar'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}
    </aside>
  )
}
