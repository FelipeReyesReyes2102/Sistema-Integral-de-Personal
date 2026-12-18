import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Ban, Check, Clock, Eye, EyeOff, FileText, Medal, MousePointerClick, Pencil, Send, Stethoscope, Trash2, TreePalm } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import VistaGeneral from '../components/VistaGeneral'
import Modal from '../components/Modal'
import PermisoModal from '../components/PermisoModal'
import PermutaModal from '../components/PermutaModal'
import VacacionesModal from '../components/VacacionesModal'
import { colorTurno } from '../components/RolTurnos'
import YearCalendar from '../components/YearCalendar'
import PanelSolicitud from '../components/PanelSolicitud'
import PasosCadena from '../components/PasosCadena'
import { AZUL_OTRO_PERIODO, SALIDAS_EQUIPO, CATEGORIAS, PERMISO_CAPA, esPermisoCat, esAdmin as esAdminFn, ESTADOS, TIPOS_NOMINA, TIPOS_PERMISO_SOLICITABLES, ESTADOS_INCAPACIDAD, diaMes, nombreTipo, eventosPorFecha, estiloEstado, estiloEvento, cantSaldo, enHoras, fmtFecha, hhmm, hoyISO, num, parseISO, toISO, MESES } from '../utils'
import EventosDia, { ContenidoDia } from '../components/EventosDia'
import MiTurno from '../components/MiTurno'
import Avatar from '../components/Avatar'
import IconoCategoria from '../components/IconoCategoria'
import DetalleConsulta from '../components/DetalleConsulta'
import SalidaEquipoModal from '../components/SalidaEquipoModal'
import FormatoEquipo from '../components/FormatoEquipo'
import { claseSituacion } from '../components/TablaSalidas'
import { confirmar, avisar } from '../components/Dialogos'

// Color de cada periodo vacacional: el calendario pinta sus días con un tono claro de este color
const COLORES_PERIODO = ['#f9a825', '#7e57c2', '#00897b', '#d81b60', '#0288d1', '#ef6c00']
export const colorPeriodo = (p) => (p ? COLORES_PERIODO[(p.numero - 1) % COLORES_PERIODO.length] : COLORES_PERIODO[0])

const unAnioDespues = (iso) => toISO(new Date(Number(iso.slice(0, 4)) + 1, Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))))
const diaAnterior = (iso) => { const d = parseISO(iso); d.setDate(d.getDate() - 1); return toISO(d) }

// Periodos cuyo color está oculto en el calendario (preferencia de este navegador)
const leerOcultos = () => {
  try { return JSON.parse(localStorage.getItem('sip-periodos-ocultos') || '[]') } catch { return [] }
}

export default function MisVacaciones({ usuarioId }) {
  const { user } = useAuth()
  const [empleado, setEmpleado] = useState(usuarioId ? null : user)
  const [periodos, setPeriodos] = useState([])
  const [periodosCargados, setPeriodosCargados] = useState(false)
  const [periodoSel, setPeriodoSel] = useState(null)
  const [vacaciones, setVacaciones] = useState([])
  const [permisos, setPermisos] = useState([])
  const [consultas, setConsultas] = useState([])
  const [equipos, setEquipos] = useState([]) // mis salidas de equipo de cómputo (solo en mi propio calendario)
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [calendario, setCalendario] = useState(null)
  const [tab, setTab] = useState('resumen')
  const [modal, setModal] = useState(null) // {tipo: 'vac'|'perm'|'ver'|'dia'|'consulta', item, tipoPermiso, inicial}
  const [lista, setLista] = useState(null) // categoría de Registros cuya lista de solicitudes está abierta ('todas' = todas)
  const [foco, setFoco] = useState(null) // categoría de Registros resaltada en el calendario
  const [irA, setIrA] = useState(null)   // pide al calendario ir a un mes o al año completo
  const filtroSaldo = foco?.startsWith('vacaciones:') ? foco.split(':')[1] : null
  const filtroPermisos = foco?.startsWith('permisos:') ? foco.split(':')[1] : null
  const [ocultos, setOcultos] = useState(leerOcultos) // nombres de periodos sin color en el calendario
  useEffect(() => {
    try { localStorage.setItem('sip-periodos-ocultos', JSON.stringify(ocultos)) } catch { /* sin almacenamiento */ }
  }, [ocultos])
  const [seleccion, setSeleccion] = useState(null) // {inicio, fin} elegido en el calendario
  const [selCalc, setSelCalc] = useState(null)
  const [panelAbierto, setPanelAbierto] = useState(false) // panel flotante "Nueva solicitud"
  const [formAbierto, setFormAbierto] = useState(false) // campos de la solicitud desplegados en el panel
  const [periodoSolicitud, setPeriodoSolicitud] = useState(null) // periodo del que se toman los días seleccionados
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const esAdmin = esAdminFn(user)
  const soloLectura = !!usuarioId && !esAdmin // jefe consultando a su personal
  // Rol de turnos de mi grupo: qué turno me toca cada día (solo en mi propio calendario)
  const [miRol, setMiRol] = useState(null)
  useEffect(() => {
    if (usuarioId) return setMiRol(null)
    api(`/rol/mio?anio=${anio}`).then(setMiRol).catch(() => setMiRol(null))
  }, [anio, usuarioId])
  const turnoDe = useMemo(() => {
    if (!miRol?.grupo) return null
    return (f) => {
      const t = miRol.turnos.find((x) => x.id === miRol.dias[f])
      return t ? { nombre: t.nombre, clase: colorTurno(miRol.turnos, t.id),
        horario: `${t.nombre}: ${t.hora_entrada}–${t.hora_salida}${miRol.cambios.includes(f) ? ' (cambio en el rol)' : ''}` } : null
    }
  }, [miRol])
  const q = usuarioId ? { usuario_id: usuarioId } : undefined

  useEffect(() => {
    if (usuarioId) api(`/usuarios/${usuarioId}`).then(setEmpleado).catch((e) => setError(e.message))
  }, [usuarioId])
  // Política de la sede del empleado: permisos y módulos habilitados
  const [politica, setPolitica] = useState(null)
  useEffect(() => {
    api('/politica', { query: { usuario_id: usuarioId || user.id } }).then(setPolitica).catch(() => setPolitica(null))
  }, [usuarioId])
  const tiposPermiso = politica?.tipos_permiso || null
  const permisoHabilitado = (t) => !tiposPermiso || tiposPermiso.includes(t)
  const tiposSede = politica?.permisos_tipos || null

  const cargar = useCallback(async () => {
    try {
      const [ps, vs, pm, cs, eq] = await Promise.all([
        api('/periodos', { query: q }), api('/vacaciones', { query: q }), api('/permisos', { query: q }),
        api('/consultas', { query: q }).catch(() => []),
        usuarioId || !SALIDAS_EQUIPO ? [] : api('/equipos').catch(() => []),
      ])
      setPeriodos(ps)
      setPeriodosCargados(true)
      setVacaciones(vs)
      setPermisos(pm)
      setConsultas(cs)
      setEquipos(eq)
      setPeriodoSel((sel) => (sel === 'general' || (sel && ps.some((p) => p.id === sel)) ? sel : (ps.find((p) => p.vigente) || ps[0])?.id ?? null))
    } catch (e) {
      setError(e.message)
    }
  }, [usuarioId])

  const cargarCalendario = useCallback(() => {
    api('/calendario', { query: { anio, ...q } }).then(setCalendario).catch((e) => setError(e.message))
  }, [anio, usuarioId])

  useEffect(() => { cargar() }, [cargar])
  useEffect(() => { cargarCalendario() }, [cargarCalendario])

  // Periodos de los que todavía se pueden tomar días (el más antiguo primero, para no perderlos)
  const periodosConSaldo = useMemo(() => periodos.filter((p) => p.vigente && p.horas_disponible > 0).reverse(), [periodos])
  // Modo General (por defecto con saldo en varios periodos): suma los periodos y descuenta primero el más antiguo
  const hayGeneral = periodosConSaldo.length > 1
  useEffect(() => {
    setPeriodoSolicitud((id) => (
      (id === 'general' && hayGeneral) || periodosConSaldo.some((p) => p.id === id) ? id
        : hayGeneral ? 'general' : periodosConSaldo[0]?.id ?? null))
  }, [periodosConSaldo])
  const esGeneral = periodoSolicitud === 'general'
  const periodoElegido = periodos.find((p) => p.id === periodoSolicitud)
  const diasGeneral = periodosConSaldo.reduce((t, p) => t + p.dias_disponible, 0)
  // Con la política de horas activa su saldo se muestra en horas; si no, en días
  const enH = enHoras(empleado, periodos)
  const horasGeneral = periodosConSaldo.reduce((t, p) => t + p.horas_disponible, 0)
  // No se pueden pedir días después del vencimiento del periodo (aniversario + 18 meses); en General, el más lejano
  const fechaMax = esGeneral
    ? periodosConSaldo.reduce((m, p) => (p.fecha_vencimiento > m ? p.fecha_vencimiento : m), '') || null
    : periodoElegido?.fecha_vencimiento || null
  const maxDias = esGeneral
    ? periodosConSaldo.reduce((t, p) => t + Math.floor(p.dias_disponible + 1e-6), 0)
    : periodoElegido && periodoElegido.dias_disponible > 0 ? periodoElegido.dias_disponible : null
  useEffect(() => { if (periodoSolicitud) setPeriodoSel(periodoSolicitud) }, [periodoSolicitud])
  // Elegir en la tarjeta un periodo con saldo también lo usa para la selección del calendario
  const elegirPeriodo = (id) => {
    setPeriodoSel(id)
    if (id === 'general' || periodosConSaldo.some((p) => p.id === id)) setPeriodoSolicitud(id)
  }

  // Tramos del calendario que corresponden a cada periodo (de un aniversario al siguiente), más el próximo
  const franjas = useMemo(() => {
    const orden = periodos.filter((p) => !p.futuro).sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))
    const hoy = toISO(new Date())
    const out = orden.map((p, i) => ({
      desde: p.fecha_inicio,
      hasta: diaAnterior(orden[i + 1]?.fecha_inicio || unAnioDespues(p.fecha_inicio)),
      color: colorPeriodo(p), nombre: p.nombre,
      // Un periodo anterior se deja de mostrar cuando ya no tiene días (o venció); el actual siempre se muestra
      visible: p.fecha_inicio <= hoy && (orden[i + 1]?.fecha_inicio || '9999') > hoy
        ? true : p.vigente && p.dias_disponible > 0,
    })).filter((x) => x.visible)
    const ultimo = orden[orden.length - 1]
    const inicioProximo = ultimo ? unAnioDespues(ultimo.fecha_inicio) : empleado?.fecha_ingreso && unAnioDespues(empleado.fecha_ingreso)
    if (inicioProximo) {
      out.push({ desde: inicioProximo, hasta: '9999-12-31', color: colorPeriodo({ numero: (ultimo?.numero || 0) + 1 }),
        nombre: `Periodo ${inicioProximo.slice(0, 4)} (próximo)` })
    }
    return out
  }, [periodos, empleado?.fecha_ingreso])
  const franjasVisibles = franjas.filter((x) => !ocultos.includes(x.nombre))

  // Cumpleaños y aniversarios: en mi calendario se muestran según mis preferencias (Registros o menú Cumpleaños)
  const verCumples = !!usuarioId || user?.ver_cumpleanos !== false
  const verAnivs = !!usuarioId || user?.ver_aniversarios !== false
  const cumplesVisibles = useMemo(() => (calendario?.cumpleanos || [])
    .filter((c) => (c.tipo === 'aniversario' ? verAnivs : verCumples)), [calendario, verCumples, verAnivs])
  // Las vacaciones de otros periodos (no el que está en curso) ya vienen marcadas del servidor: van en gris
  const calendarioVisible = useMemo(() => (calendario ? { ...calendario, cumpleanos: cumplesVisibles } : calendario),
    [calendario, cumplesVisibles])

  // Aniversario de ingreso en el año mostrado: resaltado (renueva el periodo de vacaciones) salvo que lo oculte
  const aniversario = useMemo(() => {
    const fi = empleado?.fecha_ingreso
    if (!fi || Number(fi.slice(0, 4)) >= anio) return null
    const [m, d] = [Number(fi.slice(5, 7)), Number(fi.slice(8, 10))]
    const dia = m === 2 && d === 29 && new Date(anio, 1, 29).getMonth() !== 1 ? 28 : d
    const anios = anio - Number(fi.slice(0, 4))
    return { anios, fecha: toISO(new Date(anio, m - 1, dia)), titulo: `Aniversario: ${anios} año${anios === 1 ? '' : 's'} en la empresa · inicia el Periodo ${anio}` }
  }, [empleado?.fecha_ingreso, anio])

  // Vista General del calendario: solo lo propio (una fila, con su aniversario y su cumpleaños)
  const filaGeneral = useMemo(() => {
    if (!empleado || !calendarioVisible) return []
    const extras = {}
    const poner = (f, x) => (extras[f] ||= []).push({ ...x, fecha: f })
    if (verAnivs && aniversario) poner(aniversario.fecha, { tipo: 'aniversario', titulo: aniversario.titulo })
    for (const c of calendarioVisible.cumpleanos || []) {
      if (c.propio && c.tipo !== 'aniversario') poner(c.fecha, { tipo: 'cumpleanos', titulo: '¡Tu cumpleaños!' })
    }
    return [{ persona: empleado, eventos: eventosPorFecha(calendarioVisible), extras, noLab: new Set(calendarioVisible.no_laborables || []) }]
  }, [empleado, calendarioVisible, aniversario, verAnivs])

  // Vista previa de días laborales del rango seleccionado en el calendario
  useEffect(() => {
    setSelCalc(null)
    const vigente = periodoElegido || periodos.find((p) => p.vigente)
    if (!seleccion?.fin || soloLectura) return
    if (!vigente && !esGeneral) {
      api('/vacaciones/dias-laborales', {
        method: 'POST', body: { fecha_inicio: seleccion.inicio, fecha_fin: seleccion.fin, usuario_id: usuarioId },
      }).then((d) => setSelCalc({ ...d, errores: [] })).catch(() => {})
      return
    }
    api('/vacaciones/calcular', {
      method: 'POST',
      body: { periodo_id: esGeneral ? null : vigente.id, fecha_inicio: seleccion.inicio, fecha_fin: seleccion.fin, usuario_id: usuarioId },
    }).then(setSelCalc).catch(() => {})
  }, [seleccion, periodos, periodoSolicitud])

  // Al marcar días en el calendario se abre el panel flotante de la solicitud
  useEffect(() => { if (seleccion) setPanelAbierto(true) }, [seleccion])

  // Esc cierra el panel (y quita la selección de días); después quita el resaltado (si no hay una ventana abierta)
  useEffect(() => {
    if ((!seleccion && !foco && !panelAbierto) || modal || lista) return
    const alPresionar = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (panelAbierto || seleccion) { setPanelAbierto(false); setSeleccion(null) }
      else setFoco(null)
    }
    window.addEventListener('keydown', alPresionar)
    return () => window.removeEventListener('keydown', alPresionar)
  }, [seleccion, foco, panelAbierto, modal, lista])

  const refrescar = () => {
    setModal(null)
    setSeleccion(null)
    cargar()
    cargarCalendario()
    window.dispatchEvent(new Event('pendientes:refrescar'))
  }

  async function accion(ruta, metodo = 'POST', pregunta) {
    if (pregunta && !await confirmar(pregunta, { peligro: true })) return
    try {
      await api(ruta, { method: metodo })
      refrescar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  const periodo = periodoSel === 'general' ? null : periodos.find((p) => p.id === periodoSel)
  const esPlanta = empleado?.rol === 'planta'
  // Periodos vigentes anteriores al actual con saldo: se pierden al cumplir 18 meses
  const vigentesConSaldo = periodos.filter((p) => p.vigente && p.dias_disponible > 0)
  const porVencer = vigentesConSaldo.length > 1 ? vigentesConSaldo[vigentesConSaldo.length - 1] : null
  // Vencimiento a la vista: 12 meses por default; ya en los 6 meses extra (prórroga) se muestra la fecha final en naranja
  const vence12 = (iso) => { const d = parseISO(iso); d.setDate(d.getDate() + 1); d.setMonth(d.getMonth() - 6); d.setDate(d.getDate() - 1); return toISO(d) }
  const diasParaVencer = porVencer ? Math.ceil((parseISO(porVencer.fecha_vencimiento) - new Date()) / 864e5) : null

  const eventos = useMemo(() => eventosPorFecha(calendario), [calendario])

  // Leyenda del saldo como filtro: marca las vacaciones por aprobar o tomadas. Si caen en un solo mes se va a ese mes;
  // si están en varios, se muestra el año completo. «Disponibles» quita el filtro y regresa al mes actual.
  function filtrarSaldo(estado, cat = 'vacaciones') {
    if (!estado || foco === `${cat}:${estado}`) {
      setFoco(null)
      setIrA({ vista: 'mes', mes: new Date().getMonth() })
      return
    }
    setFoco(`${cat}:${estado}`)
    const delGrupo = (e) => (cat === 'permisos' ? e.permiso : e.cat === cat)
    const meses = new Set(Object.entries(eventos)
      .filter(([, evs]) => evs.some((e) => delGrupo(e) && e.estado === estado))
      .map(([f]) => Number(f.slice(5, 7)) - 1))
    if (meses.size === 1) setIrA({ vista: 'mes', mes: [...meses][0] })
    else if (meses.size > 1) setIrA({ vista: 'anio' })
  }

  // Lo que hay en los días seleccionados (se muestra arriba del panel, antes de crear la solicitud)
  const infoSeleccion = useMemo(() => {
    if (!seleccion?.inicio) return null
    const fin = seleccion.fin || seleccion.inicio
    const fechas = []
    for (const d = parseISO(seleccion.inicio); toISO(d) <= fin && fechas.length < 400; d.setDate(d.getDate() + 1)) fechas.push(toISO(d))
    const dias = new Set(fechas)
    const vistos = new Set()
    const evs = []
    for (const f of fechas) {
      for (const e of eventos[f] || []) {
        const k = `${e.cat}-${e.id ?? f}`
        if (!vistos.has(k)) { vistos.add(k); evs.push(e) }
      }
    }
    // Vacaciones u home office vigentes: ese día no admite otra solicitud (solo cancelarla)
    const ocupados = evs.filter((e) => ['vacaciones', 'home_office'].includes(e.cat) && ['borrador', 'solicitado', 'validado'].includes(e.estado))
    return {
      unDia: fechas.length === 1,
      eventos: evs,
      ocupados,
      festivos: (calendario?.festivos || []).filter((x) => dias.has(x.fecha)),
      descanso: fechas.length === 1 && (calendario?.no_laborables || []).includes(fechas[0]),
      cumpleanos: (calendarioVisible?.cumpleanos || []).filter((c) => dias.has(c.fecha)),
      aniversario: aniversario && dias.has(aniversario.fecha) ? aniversario.titulo : null,
    }
  }, [seleccion, eventos, calendario, calendarioVisible, aniversario])
  // Las capas cuentan lo del mes que se ve en el calendario (o el año completo en la vista de año)
  const [vistaCal, setVistaCal] = useState({ vista: 'mes', mes: new Date().getMonth() })
  const prefijo = vistaCal.vista !== 'anio' ? `${anio}-${String(vistaCal.mes + 1).padStart(2, '0')}` : String(anio)
  const registros = useMemo(() => {
    const r = Object.fromEntries(Object.keys(CATEGORIAS).map((k) => [k, { dias: 0, aprobados: 0, pendientes: 0, horas: 0 }]))
    for (const [f, evs] of Object.entries(eventos)) {
      if (!f.startsWith(prefijo)) continue
      for (const e of evs) {
        const k = e.cat === 'consulta_medica' ? 'consulta' : e.cat
        if (!r[k]) continue
        r[k].dias += 1
        if (e.estado === 'validado' || e.estado === 'registrada') r[k].aprobados += 1
        else if (e.estado === 'solicitado') r[k].pendientes += 1
      }
    }
    for (const pm of permisos) {
      const k = CATEGORIAS[pm.tipo] ? pm.tipo : 'otro_permiso'
      if (pm.fecha.startsWith(prefijo) && r[k] && !pm.por_dias && pm.tipo !== 'home_office' && ['solicitado', 'validado'].includes(pm.estado)) {
        r[k].horas += pm.horas
      }
    }
    // Todos los tipos de permiso juntos en una sola capa «Permisos»
    r.permisos = { dias: 0, aprobados: 0, pendientes: 0 }
    for (const [f, evs] of Object.entries(eventos)) {
      if (f.startsWith(prefijo)) r.permisos.dias += evs.filter((e) => e.permiso).length
    }
    const n = prefijo.length
    r.festivo.dias = (calendario?.festivos || []).filter((x) => x.fecha.startsWith(prefijo)).length
    r.equipo.dias = equipos.filter((s) => s.estado !== 'cancelado' && s.fecha_inicio.slice(0, n) <= prefijo && s.fecha_fin.slice(0, n) >= prefijo).length
    // Cumpleaños y aniversarios van por separado (el aniversario propio cuenta con los del personal)
    const delPeriodo = cumplesVisibles.filter((c) => c.fecha.startsWith(prefijo))
    r.cumpleanos.dias = delPeriodo.filter((c) => c.tipo !== 'aniversario').length
    r.aniversario.dias = delPeriodo.filter((c) => c.tipo === 'aniversario').length
      + (verAnivs && aniversario?.fecha?.startsWith(prefijo) ? 1 : 0)
    return r
  }, [eventos, permisos, equipos, calendario, cumplesVisibles, prefijo, aniversario, verAnivs])

  const base = periodo ? Math.max(periodo.horas_otorgadas, periodo.horas_total) : 0
  const pct = (h) => (base > 0 ? `${Math.max(0, (h / base) * 100)}%` : '0%')
  const aDias = (h) => (periodo ? h / periodo.horas_por_dia : 0)
  const diasLey = periodo ? aDias(periodo.horas_otorgadas) : 0
  // Ajuste negativo = días tomados antes del sistema (saldo capturado); positivo = días extra
  const tomadosAntes = periodo ? Math.max(0, -periodo.ajuste_horas) : 0
  const extra = periodo ? Math.max(0, periodo.ajuste_horas) : 0

  const tomados = periodo ? periodo.dias_validado + aDias(tomadosAntes) : 0
  const borrador = periodo ? aDias(periodo.horas_borrador) : 0

  // Franja única y compacta: datos del usuario (ingreso, nómina y turno) y balance de vacaciones
  const avisoVence = porVencer && (
    <div className="mv-aviso vencido" title="Después de 18 meses los días no usados se pierden">
      Usa antes del {fmtFecha(porVencer.fecha_vencimiento, false)} tus {cantSaldo(enH, porVencer.horas_disponible, porVencer.dias_disponible)} del {porVencer.nombre}
      {diasParaVencer !== null && ` (faltan ${diasParaVencer} días)`}
    </div>
  )

  // Apartado de permisos (como el saldo de vacaciones): cuántos van en el año, por aprobar y tomados
  const permisosAnio = useMemo(() => {
    // Solo permisos (llegar tarde, salir temprano, no asistir…): home office va aparte
    const delAnio = permisos.filter((p) => esPermisoCat(p.cat || p.tipo)
      && p.fecha.slice(0, 4) <= String(anio) && (p.fecha_fin || p.fecha).slice(0, 4) >= String(anio))
    const porAprobar = delAnio.filter((p) => p.estado === 'solicitado').length
    const tomados = delAnio.filter((p) => p.estado === 'validado').length
    return { porAprobar, tomados, total: porAprobar + tomados }
  }, [permisos, anio])

  const resumen = empleado && (
    <div className={`card mv-resumen ${tab === 'calendario' ? 'oculto-movil' : ''}`}>
      <div className="mv-perfil">
        {usuarioId && <button className="icon-btn plain" onClick={() => navigate(-1)} title="Regresar"><ArrowLeft size={16} /></button>}
        <div className="mv-foto">
          <Avatar usuario={empleado} tam={60} />
          {empleado.fecha_ingreso && (
            <span className={`mv-medalla ${empleado.antiguedad_anios > 0 ? '' : 'nuevo'}`} tabIndex={0}
              data-tip={`Ingreso: ${fmtFecha(empleado.fecha_ingreso, false)} · ${empleado.antiguedad_anios > 0
                ? `${empleado.antiguedad_anios} aniversario${empleado.antiguedad_anios === 1 ? '' : 's'}` : 'menos de 1 año'}`}
              aria-label={`${empleado.antiguedad_anios || 0} aniversarios; ingreso el ${fmtFecha(empleado.fecha_ingreso, false)}`}>
              <Medal size={11} /><b>{empleado.antiguedad_anios || 0}</b>
            </span>
          )}
        </div>
        <div className="mv-perfil-datos">
          <h2 className="mv-nombre" title={empleado.nombre}>{empleado.nombre}</h2>
          <div className="mv-puesto">
            <span className="mv-puesto-txt">{[empleado.puesto, empleado.departamento].filter(Boolean).join(' · ')}</span>
            {empleado.numero_empleado && <span className="mv-nomina">Nómina <b>{empleado.numero_empleado}</b></span>}
          </div>
          <MiTurno usuarioId={usuarioId} incrustado />
        </div>
      </div>

      <div className="mv-saldo">
        <span className="mv-saldo-ico" title="Balance de vacaciones"><TreePalm size={17} /></span>
        {periodoSel === 'general' ? (
          <>
            <div className="mv-numero"><b>{num(enH ? horasGeneral : diasGeneral)}</b><span>{enH ? 'horas' : 'días'} disponibles<small>Suma de tus periodos con saldo</small></span></div>
            <div className="mv-saldo-barra mv-reparto">
              {periodosConSaldo.map((p, i) => (
                <span key={p.id} style={{ '--c': colorPeriodo(p) }} title={`Vence el ${fmtFecha(p.fecha_vencimiento, false)}`}>
                  <i /> {p.nombre} <b>{enH ? `${num(p.horas_disponible)} h` : `${num(p.dias_disponible)} d`}</b>{i === 0 ? <span className="muted"> · se usa primero</span> : null}
                </span>
              ))}
              {avisoVence}
            </div>
          </>
        ) : periodo ? (
          <>
            <div className="mv-numero" title={[
              enH ? `${num(periodo.horas_otorgadas)} h por antigüedad` : `${num(diasLey)} días por antigüedad`,
              tomadosAntes > 0 && `${enH ? `${num(tomadosAntes)} h` : num(aDias(tomadosAntes))} tomados antes del sistema`,
              extra > 0 && `+${enH ? `${num(extra)} h` : num(aDias(extra))} de ajuste`,
            ].filter(Boolean).join(' · ')}>
              <b>{num(enH ? periodo.horas_disponible : periodo.dias_disponible)}</b>
              <span>de {enH ? `${num(periodo.horas_otorgadas + extra)} horas` : `${num(diasLey + aDias(extra))} días`} disponibles
                {(() => {
                  const limite = vence12(periodo.fecha_vencimiento)
                  const extra = periodo.vigente && hoyISO() > limite
                  return periodo.vigente
                    ? <small className={extra ? 'mv-vence-extra' : ''}
                        title={extra ? `En los 6 meses extra desde el ${fmtFecha(limite, false)}` : `Con 6 meses extra: hasta el ${fmtFecha(periodo.fecha_vencimiento, false)}`}>
                        Vencen el {fmtFecha(extra ? periodo.fecha_vencimiento : limite, false)}</small>
                    : periodo.futuro ? <small>Empieza el {fmtFecha(periodo.fecha_inicio, false)}</small>
                    : <small>Vencieron el {fmtFecha(periodo.fecha_vencimiento, false)}</small>
                })()}</span>
            </div>
            <div className="mv-saldo-barra">
              <div className="mv-barra" role="img"
                aria-label={`${cantSaldo(enH, periodo.horas_disponible, periodo.dias_disponible)} disponibles, ${cantSaldo(enH, periodo.horas_solicitado, periodo.dias_solicitado)} por aprobar, ${cantSaldo(enH, periodo.horas_validado + tomadosAntes, tomados)} tomados`}>
                {/* Orden: disponibles, por aprobar y tomados (como la leyenda) */}
                <div className="c-disp" style={{ width: pct(periodo.horas_disponible) }} title={`${cantSaldo(enH, periodo.horas_disponible, periodo.dias_disponible)} disponibles`} />
                <div className="c-soli" style={{ width: pct(periodo.horas_solicitado) }} title={`${cantSaldo(enH, periodo.horas_solicitado, periodo.dias_solicitado)} por aprobar`} />
                <div className="c-borr" style={{ width: pct(periodo.horas_borrador) }} />
                <div className="c-tom" style={{ width: pct(periodo.horas_validado + tomadosAntes) }} title={`${cantSaldo(enH, periodo.horas_validado + tomadosAntes, tomados)} tomados`} />
                <div className="c-perd" style={{ width: pct(periodo.horas_perdidas) }} />
              </div>
              <div className="mv-leyenda filtros">
                <button type="button" className={filtroSaldo === 'solicitado' ? 'activo' : ''} aria-pressed={filtroSaldo === 'solicitado'}
                  onClick={() => filtrarSaldo('solicitado')} title="Marcar en el calendario las vacaciones por aprobar">
                  <i className="c-soli" /> Por aprobar <b>{enH ? `${num(periodo.horas_solicitado)} h` : num(periodo.dias_solicitado)}</b>
                </button>
                {borrador > 0 && <span><i className="c-borr" /> Borrador <b>{enH ? `${num(periodo.horas_borrador)} h` : num(borrador)}</b></span>}
                <button type="button" className={filtroSaldo === 'validado' ? 'activo' : ''} aria-pressed={filtroSaldo === 'validado'}
                  onClick={() => filtrarSaldo('validado')} title="Marcar en el calendario las vacaciones tomadas">
                  <i className="c-tom" /> Tomados <b>{enH ? `${num(periodo.horas_validado + tomadosAntes)} h` : num(tomados)}</b>
                </button>
                {periodo.dias_perdidos > 0 && <span><i className="c-perd" /> Perdidos <b>{enH ? `${num(periodo.horas_perdidas)} h` : num(periodo.dias_perdidos)}</b></span>}
              </div>
              {!periodo.vigente && !periodo.futuro && (
                <div className="mv-aviso vencido">
                  {periodo.dias_perdidos > 0 ? `Periodo vencido: se perdieron ${cantSaldo(enH, periodo.horas_perdidas, periodo.dias_perdidos)}` : 'Periodo vencido'}
                </div>
              )}
              {avisoVence}
            </div>
          </>
        ) : (
          <div className="mv-saldo-barra">
            {periodosCargados
              ? <div className="mv-aviso">Aún no tienes días: se generan al cumplir cada año de servicio.</div>
              : <span className="muted">Cargando…</span>}
          </div>
        )}
      </div>

      {tiposSede?.length > 0 && (
        <div className="mv-permisos">
          <span className="mv-saldo-ico permisos" title="Permisos del año"><FileText size={17} /></span>
          <div className="mv-numero">
            <b>{permisosAnio.total}</b>
            <span>permiso{permisosAnio.total === 1 ? '' : 's'}<small>en {anio}</small></span>
          </div>
          <div className="mv-saldo-barra">
            <div className="mv-barra" role="img" aria-label={`${permisosAnio.porAprobar} por aprobar, ${permisosAnio.tomados} tomados`}>
              <div className="c-soli" style={{ width: permisosAnio.total ? `${(permisosAnio.porAprobar / permisosAnio.total) * 100}%` : '0%' }} />
              <div className="c-tom" style={{ width: permisosAnio.total ? `${(permisosAnio.tomados / permisosAnio.total) * 100}%` : '0%' }} />
            </div>
            <div className="mv-leyenda filtros">
              <button type="button" className={filtroPermisos === 'solicitado' ? 'activo' : ''} aria-pressed={filtroPermisos === 'solicitado'}
                onClick={() => filtrarSaldo('solicitado', 'permisos')} title="Marcar en el calendario los permisos por aprobar">
                <i className="c-soli" /> Por aprobar <b>{permisosAnio.porAprobar}</b>
              </button>
              <button type="button" className={filtroPermisos === 'validado' ? 'activo' : ''} aria-pressed={filtroPermisos === 'validado'}
                onClick={() => filtrarSaldo('validado', 'permisos')} title="Marcar en el calendario los permisos tomados">
                <i className="c-tom" /> Tomados <b>{permisosAnio.tomados}</b>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  const ayuda = !seleccion
    ? <>Clic en un día para elegirlo o <b>arrastra</b> para elegir varios. Pasa el mouse sobre un día para ver sus eventos.</>
    : !seleccion.fin ? <>Ahora marca el <b>último día</b>.</>
    : <>Revisa la información del día; desde ahí puedes <b>crear tu solicitud</b>.</>

  return (
    <div className="vac-pagina mv">
      <div className="tabs">
        <button className={tab === 'resumen' ? 'activo' : ''} onClick={() => setTab('resumen')}>RESUMEN</button>
        <button className={tab === 'calendario' ? 'activo' : ''} onClick={() => setTab('calendario')}>CALENDARIO</button>
      </div>
      {resumen}
      {error && <div className="alerta error">{error}</div>}

      <div className={`mv-principal ${soloLectura ? 'sin-panel' : ''}`}>
        <div className={`card mv-cal ${tab === 'resumen' ? 'oculto-movil' : ''}`}>
          <YearCalendar anio={anio} onAnio={setAnio} datos={calendarioVisible} seleccion={seleccion} compacto vistaInicial="mes" arrastrar
            onVista={setVistaCal}
            onSeleccion={soloLectura ? undefined : (s) => { setSeleccion(s); setFormAbierto(false) }}
            onDia={(f) => setModal({ tipo: 'dia', fecha: f })}
            franjas={franjasVisibles} aniversario={verAnivs ? aniversario : null}
            foco={foco} irA={irA} turnoDe={turnoDe}
            vistaGeneral={({ anio: a, mes: m, escala, irMes }) => (
              <VistaGeneral anio={a} mes={m} escala={escala} irMes={irMes} foco={foco} filas={filaGeneral} festivos={calendario?.festivos || []}
                onDia={(f) => setModal({ tipo: 'dia', fecha: f })} />
            )}
            enBarra={(
              <CapasRegistros registros={registros} foco={foco}
                periodoTxt={vistaCal.vista !== 'anio' ? MESES[vistaCal.mes].toLowerCase() : String(anio)}
                onFoco={(k) => setFoco((f) => (f === k ? null : k))}
                onAbrir={(k) => { setFoco(k === 'todas' ? null : k); setLista(k.split(':')[0]) }} />
            )}
            bajoBarra={(
              <>
                <div className="mv-ayuda">
                  <MousePointerClick size={15} />
                  <span>{vistaCal.general ? (vistaCal.vista === 'anio' ? 'Clic en un mes para verlo por días.' : 'Clic en un día con algo para ver sus detalles.') : soloLectura ? 'Clic en un día para ver qué hay.' : ayuda}</span>
                  <span className="ley-estados">
                    <i style={estiloEstado('vacaciones', 'validado')}><Check size={11} strokeWidth={3.4} /></i> Aprobado
                    <i style={estiloEstado('vacaciones', 'solicitado')}><Clock size={11} strokeWidth={3} /></i> Pendiente
                    <span className="ley-anterior" title="Vacaciones de un periodo que no es el que está en curso">
                      <i style={{ background: AZUL_OTRO_PERIODO, color: '#fff' }}><TreePalm size={11} strokeWidth={2.6} /></i> Periodo anterior
                    </span>
                  </span>
                </div>
              </>
            )} />
        </div>

        {!soloLectura && panelAbierto && <div className="mv-velo" onClick={() => { setPanelAbierto(false); setSeleccion(null) }} />}
        {!soloLectura && panelAbierto && (
          <div className="mv-lateral" role="dialog" aria-modal="true" aria-label="Día seleccionado">
            <PanelSolicitud onCerrar={() => { setPanelAbierto(false); setSeleccion(null) }} seleccion={seleccion}
              formAbierto={formAbierto} onFormAbierto={setFormAbierto}
              empleado={empleado} usuarioId={usuarioId}
              noLaborable={(f) => (calendario?.no_laborables || []).includes(f) || (calendario?.festivos || []).some((x) => x.fecha === f)}
              diaInfo={(f) => ({ festivo: (calendario?.festivos || []).some((x) => x.fecha === f), evento: eventos[f]?.[0] || null })}
              onEnviado={() => { setPanelAbierto(false); setFormAbierto(false); refrescar() }}
              bloqueo={infoSeleccion?.ocupados.length ? `${infoSeleccion.unDia ? 'Este día ya tiene' : 'Estos días ya tienen'} ${
                [...new Set(infoSeleccion.ocupados.map((e) => (e.cat === 'vacaciones' ? 'vacaciones' : 'home office')))].join(' y ')
              }, así que no admite otra solicitud. Si ya no lo necesitas, cancélalo arriba.` : null}
              info={infoSeleccion && (
                <ContenidoDia eventos={infoSeleccion.eventos} festivos={infoSeleccion.festivos} descanso={infoSeleccion.descanso}
                  cumpleanos={infoSeleccion.cumpleanos} aniversario={infoSeleccion.aniversario} conFecha={!infoSeleccion.unDia}
                  acciones={{ propio: !usuarioId, sedeId: empleado?.sede_id, empleadoId: empleado?.id, onCambio: () => { cargar(); cargarCalendario() } }} />
              )} onSeleccion={setSeleccion} calc={selCalc}
              periodos={periodosConSaldo} periodoId={periodoSolicitud} onPeriodo={setPeriodoSolicitud}
              hayGeneral={hayGeneral} diasGeneral={diasGeneral} maxDias={maxDias} fechaMax={fechaMax}
              colorDe={colorPeriodo} periodoBloque={esGeneral ? null : periodoElegido}
              homeOffice={permisoHabilitado('home_office')}
              permisos={tiposSede ? tiposSede.some((t) => ['llegada_tarde', 'salida_temprana', 'salida_intermedia', 'no_asistir_a_planta'].includes(t.clave))
                : ['llegada_tarde', 'salida_temprana', 'salida_intermedia'].some(permisoHabilitado)}
              onVacaciones={(comentario) => setModal({ tipo: 'vac', inicial: seleccion
                ? { fecha_inicio: seleccion.inicio, fecha_fin: seleccion.fin || seleccion.inicio, periodo_id: esGeneral ? null : periodoSolicitud, comentario }
                : { comentario } })}
              onHomeOffice={(comentario) => setModal({ tipo: 'perm', tipoPermiso: 'home_office', motivo: comentario,
                fechaInicial: seleccion?.inicio, fechaFinInicial: seleccion ? seleccion.fin || seleccion.inicio : undefined })}
              onPermiso={(comentario, tipoP, hora) => setModal({ tipo: 'perm', tipoPermiso: tipoP, motivo: comentario, fechaFija: true, hora,
                fechaInicial: seleccion?.inicio, fechaFinInicial: seleccion?.inicio })}
              tiposPermiso={tiposSede}
              onPermuta={tiposSede?.some((t) => t.clave === 'permuta') ? () => setModal({ tipo: 'permuta', fechaInicial: seleccion?.inicio }) : null}
              onEquipo={usuarioId || !SALIDAS_EQUIPO ? null : () => setModal({ tipo: 'equipo', inicial: seleccion ? { fecha_inicio: seleccion.inicio, fecha_fin: seleccion.fin || seleccion.inicio } : null })} />
          </div>
        )}
      </div>

      {lista && (
        <ListaSolicitudes categoria={lista} anio={anio} vacaciones={vacaciones} permisos={permisos} consultas={consultas} equipos={equipos}
          festivos={calendario?.festivos || []} cumpleanos={cumplesVisibles} esAdmin={esAdmin} soloLectura={soloLectura} accion={accion}
          onVer={(i) => setModal({ tipo: 'ver', item: i })}
          onEditar={(i) => setModal({ tipo: i.cat === 'vacaciones' ? 'vac' : 'perm', item: i })}
          onConsulta={(i) => setModal({ tipo: 'consulta', item: i })}
          onEquipo={(i, que) => setModal({ tipo: que, salida: i })}
          onClose={() => setLista(null)} />
      )}
      {modal?.tipo === 'vac' && (
        <VacacionesModal periodos={periodos} usuarioId={usuarioId} empleado={empleado} solicitud={modal.item}
          inicial={modal.inicial}
          onClose={() => setModal(null)} onSaved={refrescar} />
      )}
      {modal?.tipo === 'perm' && (
        <PermisoModal usuario={empleado} tipoInicial={modal.tipoPermiso} permiso={modal.item} fechaInicial={modal.fechaInicial} fechaFija={!!modal.fechaFija} horaElegida={modal.hora || ''}
          tipos={tiposSede} motivoInicial={modal.motivo || ''}
          fechaFinInicial={modal.fechaFinInicial}
          onClose={() => setModal(null)} onSaved={refrescar} />
      )}
      {modal?.tipo === 'permuta' && (
        <PermutaModal usuario={empleado} fechaInicial={modal.fechaInicial} onClose={() => setModal(null)}
          onSaved={() => { setPanelAbierto(false); setFormAbierto(false); refrescar() }} />
      )}
      {modal?.tipo === 'ver' && <Detalle item={modal.item} onClose={() => setModal(null)} />}
      {modal?.tipo === 'equipo' && (
        <SalidaEquipoModal salida={modal.salida} inicial={modal.inicial} onClose={() => setModal(null)} onSaved={refrescar} />
      )}
      {modal?.tipo === 'formato' && <FormatoEquipo salida={modal.salida} onClose={() => setModal(null)} />}
      {modal?.tipo === 'dia' && (
        <EventosDia fecha={modal.fecha} eventos={eventos[modal.fecha] || []}
          festivo={(calendario?.festivos || []).find((x) => x.fecha === modal.fecha)?.nombre}
          descanso={(calendario?.no_laborables || []).includes(modal.fecha)}
          persona={usuarioId ? empleado?.nombre : null} onClose={() => setModal(null)}
          cumpleanos={[
            // Mi aniversario también va en la lista de aniversarios del día (primero), junto con los del personal
            ...(aniversario?.fecha === modal.fecha && empleado ? [{ tipo: 'aniversario', propio: true, usuario_id: empleado.id,
              nombre: empleado.nombre, tiene_foto: empleado.tiene_foto, puesto: empleado.puesto, anios: aniversario.anios, fecha: modal.fecha }] : []),
            ...(calendario?.cumpleanos || []).filter((c) => c.fecha === modal.fecha && !(c.tipo === 'aniversario' && c.usuario_id === empleado?.id)),
          ]}
          aniversario={aniversario?.fecha === modal.fecha ? aniversario.titulo : null} />
      )}
      {modal?.tipo === 'consulta' && (
        <DetalleConsulta consultaId={modal.item.detalle_clinico ? modal.item.id : null} resumen={modal.item}
          onClose={() => setModal(null)} />
      )}
    </div>
  )
}

/** Capas del calendario: una pastilla por categoría con su conteo del año (clic: la marca; doble clic: su lista). */
function CapasRegistros({ registros, foco: focoCompleto, onFoco, onAbrir, periodoTxt = '' }) {
  const foco = focoCompleto?.split(':')[0] || null
  // Filtros del calendario: solo lo que aparece en el periodo que se está viendo (permisos incluidos), con icono y nombre
  const capas = Object.entries(CATEGORIAS).filter(([k]) => !esPermisoCat(k) || ['festivo', 'cumpleanos', 'aniversario', 'equipo', 'descanso'].includes(k))
  // Los tipos de permiso van juntos como «Permisos», después de home office
  const iHO = capas.findIndex(([k]) => k === 'home_office')
  capas.splice(iHO + 1, 0, ['permisos', PERMISO_CAPA])
  const cats = capas.filter(([k]) => k !== 'consulta_medica' && (registros[k]?.dias || 0) > 0)
    .map(([k, c]) => [k, k === 'cumpleanos' ? { ...c, label: 'Cumpleaños' } : k === 'aniversario' ? { ...c, label: 'Aniversarios' } : c])
  return (
    <div className="mv-capas">
      {cats.map(([k, c]) => (
        <button key={k} type="button" className={`mv-capa ${foco === k ? 'activo' : ''} ${foco && foco !== k ? 'apagado' : ''}`}
          style={{ '--c': c.color }} aria-pressed={foco === k}
          title={k === 'equipo' ? `Ver la lista: ${c.label}` : `${foco === k ? 'Quitar el filtro de' : 'Ver solo'} ${c.label} · doble clic: ver la lista`}
          onClick={() => (k === 'equipo' ? onAbrir(k) : onFoco(k))} onDoubleClick={() => onAbrir(k)}>
          <IconoCategoria cat={k} size={14} /> {c.label}
          <span className="mv-capa-n" aria-label={`${registros[k].dias} en total`}>{registros[k].dias}</span>
        </button>
      ))}
    </div>
  )
}

/** Ventana con las solicitudes de una categoría de Registros (o todas), con filtros y acciones. */
function ListaSolicitudes({ categoria, anio, vacaciones, permisos, consultas, equipos = [], festivos, cumpleanos, esAdmin, soloLectura, accion,
  onVer, onEditar, onConsulta, onEquipo, onClose }) {
  const [estado, setEstado] = useState('')
  const [cat, setCat] = useState(categoria === 'todas' ? '' : categoria)
  const [soloAnio, setSoloAnio] = useState(true)

  const items = useMemo(() => {
    const vs = vacaciones.map((v) => ({ ...v, cat: 'vacaciones', orden: v.fecha_inicio, fin: v.fecha_fin }))
    const ps = permisos.map((p) => ({ ...p, cat: CATEGORIAS[p.tipo] ? p.tipo : 'otro_permiso', orden: p.fecha, fin: p.fecha_fin || p.fecha }))
    const cs = consultas.map((c) => ({ ...c, cat: 'consulta', orden: `${c.fecha}T${c.hora_inicio}`, fin: c.fecha }))
    const es = equipos.map((s) => ({ ...s, cat: 'equipo', orden: s.fecha_inicio, fin: s.fecha_fin }))
    return [...vs, ...ps, ...cs, ...es]
      .filter((i) => !estado || i.estado === estado)
      .filter((i) => !cat || (cat === 'permisos' ? !['vacaciones', 'consulta', 'equipo'].includes(i.cat)
        : cat === 'incapacidad' ? i.cat === 'consulta' && i.incapacidad : i.cat === cat))
      .filter((i) => !soloAnio || (i.orden.slice(0, 4) <= String(anio) && i.fin.slice(0, 4) >= String(anio)))
      .sort((a, b) => b.orden.localeCompare(a.orden))
  }, [vacaciones, permisos, consultas, equipos, estado, cat, soloAnio, anio])

  if (cat === 'cumpleanos' || cat === 'aniversario') {
    const hoy = hoyISO()
    const titulo = cat === 'aniversario' ? 'Aniversarios' : 'Cumpleaños'
    cumpleanos = cumpleanos.filter((c) => (c.tipo === 'aniversario') === (cat === 'aniversario'))
    const proximo = cumpleanos.find((c) => c.fecha >= hoy)
    return (
      <Modal titulo={`${titulo} ${anio}`} onClose={onClose}
        pie={<><a className="btn" href="/cumpleanos">Preferencias</a><button className="btn" onClick={onClose}>Cerrar</button></>}>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>{titulo} del personal de tu sede.</p>
        {cumpleanos.length === 0 && <div className="muted">Aún no hay {titulo.toLowerCase()} que mostrar.</div>}
        <div className="lista-cumples">
          {cumpleanos.map((c) => (
            <div key={`${c.tipo}-${c.usuario_id}`} className={`cumple-fila ${c.fecha === hoy ? 'hoy' : ''} ${c === proximo && c.fecha !== hoy ? 'proximo' : ''}`}>
              <Avatar usuario={{ id: c.usuario_id, nombre: c.nombre, tiene_foto: c.tiene_foto }} tam={30} />
              <div className="cf-datos"><b>{c.nombre}</b>
                <span className="muted"> · {c.tipo === 'aniversario' ? `${c.anios} año${c.anios === 1 ? '' : 's'} en la empresa` : 'cumpleaños'}</span></div>
              <span className="cf-fecha">{c.fecha === hoy ? (c.tipo === 'aniversario' ? '🏅 ¡Hoy!' : '🎂 ¡Hoy!') : diaMes(c.fecha)}</span>
            </div>
          ))}
        </div>
      </Modal>
    )
  }

  if (cat === 'festivo') {
    return (
      <Modal titulo={`Días festivos ${anio}`} onClose={onClose} pie={<button className="btn" onClick={onClose}>Cerrar</button>}>
        <table className="tabla">
          <tbody>
            {festivos.length === 0 && <tr><td className="muted">Sin festivos registrados.</td></tr>}
            {festivos.map((f) => <tr key={f.fecha}><td style={{ width: 130 }}>{fmtFecha(f.fecha)}</td><td>{f.nombre}</td></tr>)}
          </tbody>
        </table>
      </Modal>
    )
  }

  const titulo = cat ? (CATEGORIAS[cat]?.label || 'Permisos') : 'Todas las solicitudes'
  return (
    <Modal ancho titulo={titulo} onClose={onClose} pie={<button className="btn" onClick={onClose}>Cerrar</button>}>
      <div className="lista-cab">
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Cualquier categoría</option>
          <option value="vacaciones">Vacaciones</option>
          <option value="permisos">Todos los permisos</option>
          {Object.entries(TIPOS_PERMISO_SOLICITABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          <option value="otro_permiso">Otros permisos</option>
          <option value="consulta">Consultas médicas</option>
          <option value="incapacidad">Incapacidades</option>
          {equipos.length > 0 && <option value="equipo">Salida de equipo</option>}
        </select>
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Cualquier estado</option>
          {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="checkbox"><input type="checkbox" checked={soloAnio} onChange={(e) => setSoloAnio(e.target.checked)} /> Solo {anio}</label>
      </div>
      <div className="lista-sol">
        {items.length === 0 && <div className="muted" style={{ padding: 20, textAlign: 'center' }}>No hay solicitudes.</div>}
        {items.map((i) => (
          <div className="item-sol" key={`${i.cat === 'vacaciones' ? 'v' : i.cat === 'consulta' ? 'c' : i.cat === 'equipo' ? 'e' : 'p'}${i.id}`}>
            <div className="info">
              <div className="titulo">
                <span className="reg-icono" style={{ background: CATEGORIAS[i.cat]?.color, marginRight: 6 }}><IconoCategoria cat={i.cat} size={12} /></span>
                {i.cat === 'vacaciones' ? 'Vacaciones' : i.cat === 'equipo' ? `Salida de equipo · ${i.marca} ${i.modelo}` : i.cat === 'consulta'
                  ? <span className="fila" style={{ gap: 6 }}><Stethoscope size={16} color="#00796b" /> Consulta médica</span>
                  : nombreTipo(i)}
              </div>
              <div className="detalle">
                {i.cat === 'vacaciones'
                  ? `${fmtFecha(i.fecha_inicio)} - ${fmtFecha(i.fecha_fin)} (${i.dias_habiles} d) · ${i.periodo_nombre}`
                  : i.cat === 'equipo'
                    ? `${fmtFecha(i.fecha_inicio)} - ${fmtFecha(i.fecha_fin)} · SN ${i.serie}`
                  : i.cat === 'consulta'
                    ? `${fmtFecha(i.fecha)} ${hhmm(i.hora_inicio)}${i.hora_fin ? ` - ${hhmm(i.hora_fin)}` : ''} · Atendió: ${i.medico_nombre || 'Servicio médico'}`
                    : i.por_dias || i.tipo === 'home_office'
                      ? `${fmtFecha(i.fecha)} - ${fmtFecha(i.fecha_fin || i.fecha)} (${i.dias ?? '—'} d laborales)`
                      : `${fmtFecha(i.fecha)} ${hhmm(i.hora_inicio)} - ${hhmm(i.hora_fin)} (${num(i.horas)} h)`}
              </div>
              {i.aprobador_nombre && (
                <div className="detalle muted" style={{ marginTop: 2, fontSize: 12 }}>
                  {i.estado === 'validado' || i.estado === 'rechazado' ? 'Revisó' : 'Aprueba'}: {i.revisado_por_nombre || i.aprobador_nombre}
                </div>
              )}
              {i.estado === 'rechazado' && i.motivo_rechazo && (
                <div className="detalle" style={{ color: 'var(--danger)' }}>Motivo: {i.motivo_rechazo}</div>
              )}
            </div>
            <div className="acciones">
              {i.cat === 'equipo' ? (
                <>
                  <span className={`pill ${claseSituacion(i)}`}>{i.situacion}</span>
                  <button className="icon-btn" title="Ver formato F-630-03" onClick={() => onEquipo(i, 'formato')}><FileText size={16} /></button>
                  {i.estado === 'borrador' && (
                    <>
                      <button className="icon-btn" title="Editar" onClick={() => onEquipo(i, 'equipo')}><Pencil size={16} /></button>
                      <button className="icon-btn verde" title="Firmar y enviar" onClick={() => onEquipo(i, 'equipo')}><Send size={16} /></button>
                      <button className="icon-btn rojo" title="Eliminar" onClick={() => accion(`/equipos/${i.id}`, 'DELETE', '¿Eliminar este borrador?')}><Trash2 size={16} /></button>
                    </>
                  )}
                  {['solicitado', 'validado'].includes(i.estado) && !i.salida_registrada && (
                    <button className="icon-btn rojo" title="Cancelar solicitud"
                      onClick={() => accion(`/equipos/${i.id}/cancelar`, 'POST', '¿Cancelar esta solicitud de salida de equipo?')}><Ban size={16} /></button>
                  )}
                </>
              ) : i.cat === 'consulta' ? (
                <>
                  {i.incapacidad
                    ? <span className={`pill ${i.incapacidad.estado}`}>Incapacidad · {ESTADOS_INCAPACIDAD[i.incapacidad.estado]}</span>
                    : <span className="pill consulta">Servicio médico</span>}
                  <button className="icon-btn" title="Ver lo que registró el médico" onClick={() => onConsulta(i)}><Eye size={16} /></button>
                </>
              ) : (
                <>
                  <span className={`pill ${i.estado}`}>{ESTADOS[i.estado]}</span>
                  <Acciones item={i} esAdmin={esAdmin} soloLectura={soloLectura} onVer={() => onVer(i)} onEditar={() => onEditar(i)}
                    accion={accion} />
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}

function Acciones({ item, esAdmin, soloLectura, onVer, onEditar, accion }) {
  const base = item.cat === 'vacaciones' ? `/vacaciones/${item.id}` : `/permisos/${item.id}`
  if (soloLectura) return <button className="icon-btn" title="Ver detalle" onClick={onVer}><Eye size={16} /></button>
  return (
    <>
      <button className="icon-btn" title="Ver detalle" onClick={onVer}><Eye size={16} /></button>
      {item.estado === 'borrador' && (
        <>
          <button className="icon-btn" title="Editar" onClick={onEditar}><Pencil size={16} /></button>
          <button className="icon-btn verde" title="Firmar y enviar" onClick={onEditar}><Send size={16} /></button>
          <button className="icon-btn rojo" title="Eliminar"
            onClick={() => accion(base, 'DELETE', '¿Eliminar este borrador?')}><Trash2 size={16} /></button>
        </>
      )}
      {(item.estado === 'solicitado' || (esAdmin && item.estado === 'validado')) ? (
        <button className="icon-btn rojo" title="Cancelar solicitud"
          onClick={() => accion(`${base}/cancelar`, 'POST', item.cat === 'vacaciones' && (item.estado === 'validado' || item.aprobado_jefe_nombre)
            ? '¿Cancelar estas vacaciones? Ya estaban aprobadas: se avisará a tu jefe y a GH, y los días regresarán a tu saldo.'
            : '¿Cancelar esta solicitud?')}><Ban size={16} /></button>
      ) : item.cat === 'vacaciones' && item.estado === 'validado' && item.fecha_inicio > hoyISO() && (
        <button className="icon-btn rojo" title="Cancelar vacaciones (se avisa a tu jefe y a GH)"
          onClick={() => accion(`${base}/cancelar`, 'POST',
            '¿Cancelar estas vacaciones? Ya estaban aprobadas: se avisará a tu jefe y a GH, y los días regresarán a tu saldo.')}><Ban size={16} /></button>
      )}
    </>
  )
}

function Detalle({ item, onClose }) {
  const vac = item.cat === 'vacaciones'
  const filas = vac
    ? [['Periodo', item.periodo_nombre], ['Desde', fmtFecha(item.fecha_inicio)], ['Hasta', fmtFecha(item.fecha_fin)],
       ['Días laborales', item.dias_habiles], ['Horas', num(item.horas)], ['Comentario', item.comentario]]
    : [['Tipo', nombreTipo(item)], ...(item.por_dias
      ? [['Desde', fmtFecha(item.fecha)], ['Hasta', fmtFecha(item.fecha_fin || item.fecha)], ['Días laborales', item.dias]]
      : [['Fecha', fmtFecha(item.fecha)], ['Horario', `${hhmm(item.hora_inicio)} - ${hhmm(item.hora_fin)}`], ['Horas', num(item.horas)]]),
       ['Departamento', item.departamento], ['Tiempo en nómina', TIPOS_NOMINA[item.tipo_nomina]],
       ['Motivo', item.motivo], ['Observaciones', item.observaciones]]
  filas.push(['Jefe que aprueba', item.aprobador_nombre || 'Administración'])
  filas.push(['Estado', ESTADOS[item.estado]])
  if (item.revisado_por_nombre) filas.push(['Revisado por', `${item.revisado_por_nombre} · ${item.fecha_revision?.slice(0, 16).replace('T', ' ')}`])
  if (item.motivo_rechazo) filas.push(['Motivo de rechazo', item.motivo_rechazo])
  const [firma, setFirma] = useState(null)
  useEffect(() => {
    if (item.tiene_firma) api(`/${vac ? 'vacaciones' : 'permisos'}/${item.id}/firma`).then((r) => setFirma(r.firma)).catch(() => {})
  }, [item.id])
  return (
    <Modal titulo={vac ? 'Solicitud de vacaciones' : 'Permiso'} onClose={onClose}
      pie={<button className="btn" onClick={onClose}>Cerrar</button>}>
      <table className="tabla">
        <tbody>
          {filas.map(([k, v]) => <tr key={k}><td className="muted" style={{ width: 160 }}>{k}</td><td>{v || '—'}</td></tr>)}
          {item.pasos?.length > 0 && (
            <tr><td className="muted">Aprobación</td><td><PasosCadena pasos={item.pasos} /></td></tr>
          )}
          <tr>
            <td className="muted">Firma</td>
            <td>{firma ? <img className="firma-img" src={firma} alt="Firma del solicitante" /> : <span className="muted">Sin firma</span>}</td>
          </tr>
        </tbody>
      </table>
    </Modal>
  )
}
