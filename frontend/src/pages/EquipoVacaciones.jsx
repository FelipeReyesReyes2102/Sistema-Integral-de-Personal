import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Building2, CalendarDays, Check, Clock, FileChartColumnIncreasing, MousePointerClick, Search, TreePalm, Users } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import YearCalendar from '../components/YearCalendar'
import SelectorEquipo from '../components/SelectorEquipo'
import VistaGeneral from '../components/VistaGeneral'
import DetalleSolicitud, { DelDia, normalizar } from '../components/DetalleSolicitud'
import Modal from '../components/Modal'
import DetalleConsulta from '../components/DetalleConsulta'
import DetalleAsistencia from '../components/DetalleAsistencia'
import ReporteEquipo from '../components/ReporteEquipo'
import FichaPersona from '../components/FichaPersona'
import Avatar from '../components/Avatar'
import IconoCategoria from '../components/IconoCategoria'
import { AZUL_OTRO_PERIODO, CATEGORIAS, MESES, PERMISO_CAPA, SEMAFORO, esAdmin, estiloEstado, eventosPorFecha, fmtFecha, horaEvento, hoyISO, nombreCorto } from '../utils'
import { avisar } from '../components/Dialogos'

// Rubros del equipo: vacaciones, home office y todos los permisos juntos
const RUBROS = [
  ['vacaciones', CATEGORIAS.vacaciones],
  ['home_office', CATEGORIAS.home_office],
  ['permisos', PERMISO_CAPA],
]
// Capas del calendario (como en Mis vacaciones): solo se muestran las que tienen algo en el mes o año que se ve
const CAPAS = [
  ...RUBROS,
  ['entrada', CATEGORIAS.entrada],
  ['salida', CATEGORIAS.salida],
  ['incapacidad', CATEGORIAS.incapacidad],
  ['consulta', CATEGORIAS.consulta],
  ['hora_extra', CATEGORIAS.hora_extra],
  ['festivo', CATEGORIAS.festivo],
  ['cumpleanos', { ...CATEGORIAS.cumpleanos, label: 'Cumpleaños' }],
  ['aniversario', { ...CATEGORIAS.aniversario, label: 'Aniversarios' }],
]
// Entrada y salida: cuentan sus incidencias (retardos, salidas temprano o después de su hora)
const delRubro = (k, e) => (k === 'entrada' || k === 'salida' ? e.cat === k && e.incidencia : k === 'permisos' ? e.permiso : k === 'consulta' ? ['consulta', 'consulta_medica'].includes(e.cat) : e.cat === k)

/**
 * Varias personas en el mismo calendario de «Mis vacaciones» (Calendario o General, por año o por mes):
 * - sin `general`: Todo mi equipo (yo primero y mi personal).
 * - con `general`: Calendario general. GH ve a todo el personal de sus sedes; un jefe, a su equipo. Con filtros.
 */
export default function EquipoVacaciones({ general = false }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [foco, setFoco] = useState(null)
  const [vistaCal, setVistaCal] = useState({ vista: 'mes', mes: new Date().getMonth() })
  const [tab, setTab] = useState('resumen')
  // Calendario general: filtros por nombre, tipo de personal y grupo
  const [filtros, setFiltros] = useState({ q: '', rol: '', grupo_id: '', jefe_id: '' })
  // Por omisión, solo mi equipo; GH y el super administrador pueden ver a todo el personal de sus sedes
  const puedeTodos = esAdmin(user)
  const [verTodos, setVerTodos] = useState(() => puedeTodos && !user?.es_jefe)
  const [grupos, setGrupos] = useState([])
  useEffect(() => { if (general && puedeTodos) api('/grupos').then(setGrupos).catch(() => setGrupos([])) }, [general])
  // Jefes: al elegir uno se ven él y quienes le reportan directo (su jefe viene del organigrama de Microsoft)
  const [jefes, setJefes] = useState([])
  useEffect(() => { if (general) api('/calendario/jefes').then(setJefes).catch(() => setJefes([])) }, [general])

  useEffect(() => {
    setError('')
    let vivo = true  // si cambian año o filtros antes de que llegue, esta respuesta ya no se usa
    const t = setTimeout(() => {
      (general ? api('/calendario/general', { query: { anio, ...filtros, ...(verTodos ? { todos: true } : {}) } }) : api('/calendario/mi-equipo', { query: { anio } }))
        .then((d) => vivo && setDatos(d)).catch((e) => vivo && setError(e.message))
    }, general ? 250 : 0)
    return () => { vivo = false; clearTimeout(t) }
  }, [anio, general, filtros, verTodos])

  const personas = useMemo(() => Object.fromEntries((datos?.personas || []).map((p) => [p.id, p])), [datos])
  const datosCal = datos
  const eventos = useMemo(() => eventosPorFecha(datosCal), [datosCal])
  const hoy = hoyISO()
  const prefijo = vistaCal.vista !== 'anio' ? `${anio}-${String(vistaCal.mes + 1).padStart(2, '0')}` : String(anio)

  // Vista General: una fila por persona, con sus eventos, aniversario, cumpleaños, descansos y festivos de su sede
  const filasTodas = useMemo(() => {
    const por = {}
    for (const [f, evs] of Object.entries(eventos)) for (const e of evs) ((por[e.usuario_id] ||= {})[f] ||= []).push(e)
    const ext = {}
    for (const c of datos?.cumpleanos || []) {
      ((ext[c.usuario_id] ||= {})[c.fecha] ||= []).push({
        tipo: c.tipo, fecha: c.fecha,
        titulo: c.tipo === 'aniversario' ? `Aniversario: ${c.anios} año${c.anios === 1 ? '' : 's'} en la empresa`
          : c.usuario_id === user?.id ? '¡Tu cumpleaños!' : 'Cumpleaños',
      })
    }
    return (datos?.personas || []).map((p) => ({
      // El jefe va primero; si soy yo, dice «Tú»
      persona: p.id === user?.id ? { ...p, puesto: ['Tú', p.puesto].filter(Boolean).join(' · ') } : p,
      eventos: por[p.id] || {}, extras: ext[p.id] || {}, festivos: p.festivos,
      noLab: new Set(p.no_laborables || datos.no_laborables || []),
    }))
  }, [eventos, datos, user?.id])
  // Primero el jefe; luego quien tiene algo visible en el mes (o año) que se ve: vacaciones, home office o permisos,
  // o solo lo de la capa elegida si hay filtro; después los demás
  const filas = useMemo(() => {
    const [fc, fe] = (foco || '').split(':')
    const coincide = (e) => (foco
      ? (fc === e.cat || (fc === 'consulta' && e.cat === 'consulta_medica') || (fc === 'permisos' && e.permiso)) && (!fe || e.estado === fe)
      : (['validado', 'solicitado'].includes(e.estado) && (e.cat === 'vacaciones' || e.cat === 'home_office' || e.permiso))
        || (e.lado && e.incidencia))
    const enPeriodo = (obj, ok) => Object.entries(obj || {}).some(([f, xs]) => f.startsWith(prefijo) && xs.some(ok))
    const tiene = (x) => enPeriodo(x.eventos, coincide)
      || (foco && (fc === 'cumpleanos' || fc === 'aniversario') && enPeriodo(x.extras, (c) => c.tipo === fc))
    const rango = (x) => (x.persona.es_jefe ? 0 : tiene(x) ? 1 : 2)
    return filasTodas.map((x, i) => [rango(x), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((r) => r[2])
  }, [filasTodas, prefijo, foco])

  // Totales del año (resumen) y del mes o año que se ve (capas)
  const contar = (pref) => {
    const r = Object.fromEntries(CAPAS.map(([k]) => {
      let aprobados = 0
      let pendientes = 0
      for (const [f, evs] of Object.entries(eventos)) {
        if (!f.startsWith(pref)) continue
        for (const e of evs) {
          if (!delRubro(k, e)) continue
          if (e.estado === 'validado' || e.estado === 'registrada') aprobados += 1
          else if (e.estado === 'solicitado') pendientes += 1
        }
      }
      return [k, { aprobados, pendientes, dias: aprobados + pendientes }]
    }))
    r.festivo.dias = (datos?.festivos || []).filter((x) => x.fecha.startsWith(pref)).length
    for (const t of ['cumpleanos', 'aniversario']) r[t].dias = (datos?.cumpleanos || []).filter((c) => c.tipo === t && c.fecha.startsWith(pref)).length
    return r
  }
  const enVista = useMemo(() => contar(prefijo), [eventos, datos, prefijo])
  // El resumen sigue lo que se ve: el mes elegido o, en la vista por año, la suma del año
  const totales = enVista
  const enQuePeriodo = vistaCal.vista !== 'anio' ? `${MESES[vistaCal.mes].toLowerCase()} ${anio}` : String(anio)

  // Quién no está hoy (vacaciones, home office o permiso aprobado o por aprobar)
  const fueraHoy = useMemo(() => {
    const vistos = new Map()
    for (const e of eventos[hoy] || []) {
      if (['validado', 'solicitado'].includes(e.estado) && !vistos.has(e.usuario_id)) vistos.set(e.usuario_id, e)
    }
    return [...vistos.entries()].map(([id, e]) => ({ persona: personas[id], e })).filter((x) => x.persona)
  }, [eventos, personas, hoy])

  // Clic en un día de la vista General: el detalle de lo que pidió esa persona ese día (si hay varias, se elige)
  const [detalle, setDetalle] = useState(null) // { lista: [solicitud normalizada], actual, delDia }
  const [dia, setDia] = useState(null) // un día sin solicitudes: solo cumpleaños o aniversario
  const [asis, setAsis] = useState(null) // entrada y salida del día: { usuarioId, fecha, delDia }
  const [reporte, setReporte] = useState(false)
  const [verConsulta, setVerConsulta] = useState(null)
  const [ficha, setFicha] = useState(null) // clic en el nombre: ficha flotante de la persona
  async function abrirDia(f, persona) {
    const fila = filasTodas.find((x) => x.persona.id === persona.id)
    const evs = fila?.eventos[f] || []
    const claseDe = (e) => (e.cat === 'vacaciones' ? 'vacaciones' : e.cat === 'incapacidad' ? 'incapacidades'
      : e.cat === 'consulta' || e.lado ? null : 'permisos')
    const pedir = [...new Map(evs.filter(claseDe).map((e) => [`${claseDe(e)}-${e.id}`, [claseDe(e), e.id]])).values()]
    // Lo demás de ese día: su cumpleaños o aniversario
    const delDia = (fila?.extras[f] || []).map((x) => ({ cat: x.tipo, texto: x.titulo }))
    const asistencia = evs.filter((e) => e.lado)
    if (!pedir.length) {
      const c = evs.find((e) => e.cat === 'consulta')
      if (asistencia.length) setAsis({ usuarioId: persona.id, fecha: f, delDia })  // a qué hora entró y salió, y si cumplió
      else if (c && esAdmin(user)) setVerConsulta(c.id)  // la consulta (con su detalle clínico) solo la ve GH
      else if (delDia.length) setDia({ persona: fila.persona, fecha: f, delDia })
      return
    }
    delDia.push(...asistencia.map((e) => ({ cat: e.cat, texto: `${e.lado === 'entrada' ? 'Entrada' : 'Salida'} · ${horaEvento(e)}` })))
    try {
      const lista = (await Promise.all(pedir.map(([cl, id]) => api(`/${cl}/${id}`)))).map((s, i) => normalizar(pedir[i][0], s))
      setDetalle({ lista, actual: lista[0], delDia })
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }
  const [hoyTodos, setHoyTodos] = useState(false) // «+N»: muestra a todos los que no están hoy
  const todas = datos?.personas || []
  // Personas a mi cargo (sin contarme a mí, que voy primero)
  const n = todas.filter((p) => !p.es_jefe).length
  const conmigo = todas.some((p) => p.es_jefe)
  const subtitulo = `${conmigo ? `Tú y ${n} persona${n === 1 ? '' : 's'} a tu cargo` : `${n} persona${n === 1 ? '' : 's'}`} · ${anio}`
  const f = (k) => (e) => setFiltros((x) => ({ ...x, [k]: e.target.value }))

  const resumen = (
    <div className={`card mv-resumen eq-resumen ${tab === 'calendario' ? 'oculto-movil' : ''}`}>
      <div className="mv-perfil">
        {!general && <button className="icon-btn plain" onClick={() => navigate(-1)} title="Regresar"><ArrowLeft size={16} /></button>}
        <div className="mv-foto eq-foto">
          {general ? <CalendarDays size={28} /> : <Users size={28} />}
          {!general && <SelectorEquipo actual="todos" anio={anio} enFoto />}
        </div>
        <div className="mv-perfil-datos">
          <h2 className="mv-nombre">{general ? 'Calendario general' : 'Todo mi equipo'}</h2>
          <div className="mv-puesto"><span className="mv-puesto-txt">{subtitulo}</span></div>
          {todas.length > 0 && (
            <div className="eq-caras" aria-label="Integrantes">
              {todas.slice(0, 10).map((p) => (
                <button key={p.id} type="button" className="eq-cara" title={`Ver a ${p.nombre}`}
                  onClick={() => navigate(p.id === user?.id ? '/' : `/mi-equipo/${p.id}/vacaciones`)}>
                  <Avatar usuario={p} tam={24} />
                </button>
              ))}
              {todas.length > 10 && <span className="eq-cara-mas">+{todas.length - 10}</span>}
            </div>
          )}
        </div>
      </div>

      <div className="eq-totales">
        {RUBROS.map(([k, c]) => (
          <button key={k} type="button" className={`eq-total ${foco === k ? 'activo' : ''}`} style={{ '--c': c.color }}
            onClick={() => setFoco((x) => (x === k ? null : k))} aria-pressed={foco === k}
            title={`${foco === k ? 'Quitar el filtro de' : 'Ver solo'} ${c.label} en el calendario`}>
            <span className="eq-total-ico"><IconoCategoria cat={k} size={16} /></span>
            <span className="eq-total-txt">
              <small>{c.label} · {enQuePeriodo}</small>
              <b>{totales[k].dias}</b> <span className="muted">día{totales[k].dias === 1 ? '' : 's'}</span>
              <span className="eq-total-det">
                <i style={estiloEstado('vacaciones', 'validado')}><Check size={10} strokeWidth={3.4} /></i>{totales[k].aprobados}
                <i style={estiloEstado('vacaciones', 'solicitado')}><Clock size={10} strokeWidth={3} /></i>{totales[k].pendientes}
              </span>
            </span>
          </button>
        ))}
        <div className="eq-total hoy">
          <span className="eq-total-txt">
            <small>Ausentes hoy</small>
            {fueraHoy.length ? (
              <span className="eq-hoy-lista">
                {(hoyTodos ? fueraHoy : fueraHoy.slice(0, 4)).map(({ persona, e }) => (
                  <button key={persona.id} type="button" className="eq-hoy" style={{ '--c': e.permiso ? PERMISO_CAPA.color : CATEGORIAS[e.cat]?.color }}
                    title={`Ver a ${persona.nombre} · ${e.permiso ? 'Permiso' : CATEGORIAS[e.cat]?.label}`}
                    onClick={() => navigate(persona.id === user?.id ? '/' : `/mi-equipo/${persona.id}/vacaciones`)}>
                    <IconoCategoria cat={e.permiso ? 'permisos' : e.cat} size={11} /> {nombreCorto(persona.nombre).split(' ')[0]}
                  </button>
                ))}
                {fueraHoy.length > 4 && (
                  <button type="button" className="eq-hoy mas" onClick={() => setHoyTodos((x) => !x)}>
                    {hoyTodos ? 'Menos' : `+${fueraHoy.length - 4}`}
                  </button>
                )}
              </span>
            ) : <b className="eq-hoy-todos">Nadie, todos están</b>}
          </span>
        </div>
      </div>
    </div>
  )

  // Calendario general: filtros arriba de todo (también cambian el resumen)
  const filtrosBarra = general && (
    <div className="eq-filtros arriba">
      {puedeTodos && user?.es_jefe && (
        <div className="cal-vistas cal-tipos eq-alcance" role="group" aria-label="A quién ver">
          <button className={verTodos ? '' : 'activo'} aria-pressed={!verTodos} onClick={() => setVerTodos(false)}><Users size={14} /> Mi equipo</button>
          <button className={verTodos ? 'activo' : ''} aria-pressed={verTodos} onClick={() => setVerTodos(true)}><Building2 size={14} /> Todo el personal</button>
        </div>
      )}
      <label className="eq-buscar"><Search size={14} />
        <input placeholder="Buscar empleado o jefe…" value={filtros.q} onChange={f('q')} />
      </label>
      <button type="button" className="btn btn-sm eq-reporte" onClick={() => setReporte(true)}
        title="Reporte por mes o por año de las personas que ves (o de una sola)">
        <span className="eq-reporte-ico"><FileChartColumnIncreasing size={13} strokeWidth={2.2} /></span> Reporte
      </button>
      {jefes.length > 1 && (
        <select value={filtros.jefe_id} onChange={f('jefe_id')} aria-label="Jefe">
          <option value="">Todos los jefes</option>
          {jefes.map((j) => <option key={j.id} value={j.id}>{j.id === user?.id ? `${j.nombre} (yo)` : j.nombre}</option>)}
        </select>
      )}
      {puedeTodos && (
        <>
          <select value={filtros.grupo_id} onChange={f('grupo_id')} aria-label="Grupo">
            <option value="">Todos los grupos</option>
            {grupos.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
          </select>
        </>
      )}
    </div>
  )

  return (
    <div className="vac-pagina mv">
      <div className="tabs">
        <button className={tab === 'resumen' ? 'activo' : ''} onClick={() => setTab('resumen')}>RESUMEN</button>
        <button className={tab === 'calendario' ? 'activo' : ''} onClick={() => setTab('calendario')}>CALENDARIO</button>
      </div>
      {filtrosBarra}
      {resumen}
      {error && <div className="alerta error">{error}</div>}

      <div className="mv-principal sin-panel">
        <div className={`card mv-cal ${tab === 'resumen' ? 'oculto-movil' : ''}`}>
          <YearCalendar anio={anio} onAnio={setAnio} datos={datosCal} personas={personas} compacto vistaInicial="mes" arrastrar
            onVista={setVistaCal} foco={foco} soloGeneral={general}
            vistaGeneral={general ? ({ anio: a, mes: m, escala, irMes }) => (
              <VistaGeneral anio={a} mes={m} escala={escala} irMes={irMes} foco={foco} filas={filas} festivos={datos?.festivos || []} onDia={abrirDia} cargando={!datos}
                onPersona={general ? setFicha : undefined} />
            ) : null}
            enBarra={(
              <div className="mv-capas">
                {CAPAS.filter(([k]) => enVista[k].dias > 0 || foco === k).map(([k, c]) => (
                  <button key={k} type="button" className={`mv-capa ${foco === k ? 'activo' : ''} ${foco && foco !== k ? 'apagado' : ''}`}
                    style={{ '--c': c.color }} aria-pressed={foco === k}
                    title={`${foco === k ? 'Quitar el filtro de' : 'Ver solo'} ${c.label}`}
                    onClick={() => setFoco((x) => (x === k ? null : k))}>
                    <IconoCategoria cat={k} size={14} /> {c.label}
                    <span className="mv-capa-n" aria-label={`${enVista[k].dias} en ${vistaCal.vista !== 'anio' ? MESES[vistaCal.mes].toLowerCase() : anio}`}>{enVista[k].dias}</span>
                  </button>
                ))}
              </div>
            )}
            bajoBarra={(
              <>
                <div className="mv-ayuda">
                  <MousePointerClick size={15} />
                  <span>{vistaCal.general && vistaCal.vista === 'anio' ? 'Clic en un mes para verlo por días.' : 'Pasa el mouse sobre un día para ver quién falta; clic para ver el detalle.'}</span>
                  <span className="ley-estados">
                    <i style={estiloEstado('vacaciones', 'validado')}><Check size={11} strokeWidth={3.4} /></i> Aprobado
                    <i style={estiloEstado('vacaciones', 'solicitado')}><Clock size={11} strokeWidth={3} /></i> Pendiente
                    <span className="ley-anterior" title="Vacaciones de un periodo que no es el que está en curso">
                      <i style={{ background: AZUL_OTRO_PERIODO, color: '#fff' }}><TreePalm size={11} strokeWidth={2.6} /></i> Periodo anterior
                    </span>
                    {(datos?.asistencia || []).length > 0 && (
                      <span className="ley-semaforo" title="Entrada y salida: arriba la entrada, abajo la salida">
                        <b style={{ background: SEMAFORO.verde }} /> Cumplió
                        <b style={{ background: SEMAFORO.ambar }} /> Por revisar
                        <b style={{ background: SEMAFORO.rojo }} /> Fuera de horario
                      </span>
                    )}
                    {vistaCal.vista !== 'anio' && (datos?.personas || []).some((p) => p.grupo_id) && (
                      <span className="ley-turnos" title="Turno de la gente de planta según el rol de su grupo">
                        <i className="tc0">D</i> Día
                        <i className="tc1">N</i> Noche
                      </span>
                    )}
                  </span>
                </div>
              </>
            )} />
        </div>
      </div>
      {detalle && (
        <DetalleSolicitud it={detalle.actual} admin={esAdmin(user)} otras={detalle.lista} delDia={detalle.delDia}
          onCambiar={(o) => setDetalle({ ...detalle, actual: o })} onClose={() => setDetalle(null)} />
      )}
      {reporte && (
        <ReporteEquipo anio={anio} mes={vistaCal.vista !== 'anio' ? vistaCal.mes : null} personas={datos?.personas || []}
          filtros={{ ...Object.fromEntries(Object.entries(filtros).filter(([, v]) => v)), ...(verTodos ? { todos: true } : {}) }}
          onClose={() => setReporte(false)} />
      )}
      {asis && <DetalleAsistencia usuarioId={asis.usuarioId} fecha={asis.fecha} delDia={asis.delDia} onClose={() => setAsis(null)} />}
      {dia && (
        <Modal titulo={fmtFecha(dia.fecha)} onClose={() => setDia(null)} pie={<button className="btn" onClick={() => setDia(null)}>Cerrar</button>}>
          <div className="apr-det-quien" style={{ marginBottom: 10 }}>
            <Avatar usuario={dia.persona} tam={40} />
            <div><b>{dia.persona.nombre}</b>{dia.persona.puesto && <small>{dia.persona.puesto}</small>}</div>
          </div>
          <DelDia items={dia.delDia} />
        </Modal>
      )}
      {verConsulta && <DetalleConsulta consultaId={verConsulta} onClose={() => setVerConsulta(null)} />}
      {ficha && <FichaPersona fila={ficha} anio={anio} onClose={() => setFicha(null)} />}
    </div>
  )
}
