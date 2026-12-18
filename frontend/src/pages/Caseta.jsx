import { useEffect, useRef, useState } from 'react'
import { AlarmClock, Ban, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, DoorOpen, Footprints, Hourglass, Laptop, LogOut, MessageSquare, RefreshCw, Search, Send, X, XCircle } from 'lucide-react'
import { api } from '../api'
import { MODO_CASETA } from '../appCaseta'
import { CasetaEquipos } from '../components/CasetaEscaneo'
import CasetaAccesos from '../components/CasetaAccesos'
import { avisarCambioAccesos } from '../components/EnPlantaCaseta'
import CasetaSalidaTarde, { minutosDespues } from '../components/CasetaSalidaTarde'
import Avatar from '../components/Avatar'
import BuscadorPaciente from '../components/BuscadorPaciente'
import EnPlantaCaseta from '../components/EnPlantaCaseta'
import Modal from '../components/Modal'
import { CASETA_EQUIPOS, CATEGORIAS, MESES, SALIDAS_EQUIPO, datosEmp, fmtFecha, noEmp } from '../utils'
import { confirmar, avisar } from '../components/Dialogos'

const ahoraHHMM = () => new Date().toTimeString().slice(0, 5)
const minutos = (a, b) => {
  if (!a || !b) return 0
  const [h1, m1] = a.split(':').map(Number)
  const [h2, m2] = b.split(':').map(Number)
  return h2 * 60 + m2 - (h1 * 60 + m1)
}

/** Qué debe esperar caseta de cada permiso por horas. */
function Movimiento({ p, corto = false }) {
  if (corto) {
    if (p.tipo === 'llegada_tarde') return <><AlarmClock size={14} /> Entra <b>{p.hora_fin}</b> <span className="muted">· su entrada {p.hora_inicio}</span></>
    if (p.tipo === 'salida_temprana') return <><DoorOpen size={14} /> Sale <b>{p.hora_inicio}</b> <span className="muted">· no regresa</span></>
    if (p.tipo === 'salida_intermedia') return <><Footprints size={14} /> Sale <b>{p.hora_inicio}</b> · regresa <b>{p.hora_fin}</b></>
  }
  if (p.tipo === 'llegada_tarde') return <><AlarmClock size={14} /> Entra a las <b>{p.hora_fin}</b> <span className="muted">(su entrada es {p.hora_inicio})</span></>
  if (p.tipo === 'salida_temprana') return <><DoorOpen size={14} /> Sale a las <b>{p.hora_inicio}</b> y ya no regresa</>
  if (p.tipo === 'salida_intermedia') return <><Footprints size={14} /> Sale a las <b>{p.hora_inicio}</b> y regresa a las <b>{p.hora_fin}</b></>
  return <>De <b>{p.hora_inicio}</b> a <b>{p.hora_fin}</b></>
}

const TIPOS_EQUIPO = { laptop: 'Laptop', escritorio: 'De escritorio' }

/** Salidas de equipo de cómputo del día: autorizadas (registrar salida), fuera de planta (registrar regreso) y rechazadas por TI. */
function EquiposHoy() {
  const [lista, setLista] = useState([])
  const [error, setError] = useState('')
  const cargar = () => api('/equipos/hoy').then((d) => { setLista(d.salidas); setError('') }).catch((e) => setError(e.message))
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 60000)
    return () => clearInterval(t)
  }, [])
  async function registrar(s, que) {
    try {
      await api(`/equipos/${s.id}/${que}`, { method: 'POST' })
      cargar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }
  if (!lista.length && !error) return null
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h4 className="fila" style={{ gap: 6, margin: '0 0 8px', fontSize: 14 }}><Laptop size={16} /> Salidas de equipo de cómputo (F-630-03)</h4>
      {error && <div className="alerta error">{error}</div>}
      <div className="caseta-lista">
        {lista.map((s) => {
          const rechazada = s.estado === 'rechazado'
          const fuera = s.salida_registrada && !s.regreso_registrado
          return (
            <div key={s.id} className="caseta-item" style={{ borderLeftColor: rechazada ? '#c62828' : fuera ? '#e0a100' : '#2e7d32' }}>
              <Avatar usuario={{ id: s.usuario_id, nombre: s.usuario_nombre, tiene_foto: s.tiene_foto }} tam={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="caseta-nombre">{s.usuario_nombre}</div>
                <div className="muted" style={{ fontSize: 12 }}>{datosEmp(noEmp(s.usuario_numero), s.usuario_departamento, `plazo ${fmtFecha(s.fecha_inicio)} → ${fmtFecha(s.fecha_fin)}`)}</div>
                <div className="caseta-mov"><Laptop size={14} /> <b>{TIPOS_EQUIPO[s.tipo_equipo]} {s.marca} {s.modelo}</b> · SN <b>{s.serie}</b>{s.accesorios ? ` · ${s.accesorios}` : ''}</div>
                {rechazada
                  ? <div className="acceso no"><XCircle size={18} /> <b>NO DEJAR SALIR</b><span>{s.motivo_rechazo}</span></div>
                  : <div className="muted" style={{ fontSize: 12 }}>Autorizó: {s.revisado_por_nombre}{s.ti_estado === 'autorizado' ? ` · TI: ${s.ti_por_nombre}` : ''}</div>}
              </div>
              <div style={{ textAlign: 'right' }}>
                <span className={`pill ${rechazada ? 'rechazado' : fuera ? 'solicitado' : 'validado'}`}>{s.situacion}</span>
                <div style={{ marginTop: 6 }}>
                  {s.puede_salir && <button className="btn btn-sm btn-primary" onClick={() => registrar(s, 'salida')}>Registrar salida</button>}
                  {fuera && <button className="btn btn-sm" onClick={() => registrar(s, 'regreso')}>Registrar regreso</button>}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>Revisa que el equipo coincida (marca, modelo y número de serie) antes de registrar la salida.</p>
    </div>
  )
}

/** Qué hace la persona con su permiso (para la vista del mes). */
function movimiento(p) {
  if (p.por_dias) return 'Fuera de planta todo el día'
  if (p.categoria === 'llegada_tarde') return `Entra a las ${p.hora_fin}`
  if (p.categoria === 'salida_temprana') return `Sale a las ${p.hora_inicio} y ya no regresa`
  if (p.categoria === 'salida_intermedia') return `Sale a las ${p.hora_inicio} y regresa a las ${p.hora_fin}`
  return `${p.hora_inicio} – ${p.hora_fin}`
}

/** Permisos autorizados de un mes, agrupados por día. */
function PermisosMes() {
  const hoy = new Date()
  const [anio, setAnio] = useState(hoy.getFullYear())
  const [mes, setMes] = useState(hoy.getMonth() + 1)
  const [datos, setDatos] = useState(null)
  const [buscar, setBuscar] = useState('')
  const [error, setError] = useState('')
  const cargar = () => api('/caseta/mes', { query: { anio, mes } }).then((d) => { setDatos(d); setError('') }).catch((e) => setError(e.message))
  useEffect(() => { setDatos(null); cargar() }, [anio, mes])  // eslint-disable-line react-hooks/exhaustive-deps
  const mover = (delta) => {
    let m = mes + delta, a = anio
    if (m < 1) { m = 12; a -= 1 }
    if (m > 12) { m = 1; a += 1 }
    setMes(m)
    setAnio(a)
  }
  const norm = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const palabras = norm(buscar).split(/\s+/).filter(Boolean)
  const coincide = (p) => (!MODO_CASETA || !p.por_dias) && palabras.every((w) => norm(`${p.nombre} ${p.numero_empleado || ''} ${p.tipo_nombre}`).includes(w))
  const dias = (datos?.dias || []).map((d) => ({ ...d, permisos: d.permisos.filter(coincide) })).filter((d) => d.permisos.length)

  return (
    <>
      <div className="fila" style={{ marginBottom: 12 }}>
        <div className="cal-nav">
          <button onClick={() => mover(-1)} aria-label="Mes anterior"><ChevronLeft size={16} /></button>
          <button className="zoom-titulo" onClick={() => { setAnio(hoy.getFullYear()); setMes(hoy.getMonth() + 1) }} title="Ir al mes actual">{MESES[mes - 1]} {anio}</button>
          <button onClick={() => mover(1)} aria-label="Mes siguiente"><ChevronRight size={16} /></button>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>{datos ? `${datos.total} permiso(s) autorizado(s)` : 'Cargando…'}</span>
        <div className="espacio" />
        <div className="bp-input" style={{ width: 260 }}>
          <Search size={16} />
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Filtrar por nombre, nómina o tipo" />
          {buscar && <button type="button" className="icon-btn plain" title="Limpiar" onClick={() => setBuscar('')}><X size={14} /></button>}
        </div>
        <button className="btn btn-sm" onClick={cargar}><RefreshCw size={14} /> Actualizar</button>
      </div>
      {error && <div className="alerta error">{error}</div>}
      {datos && dias.length === 0 && (
        <div className="muted" style={{ padding: 16, textAlign: 'center' }}>{buscar ? 'Nadie coincide con el filtro.' : 'No hay permisos autorizados en este mes.'}</div>
      )}
      {dias.map((d) => (
        <div key={d.fecha} className="caseta-dia">
          <h4 className={d.fecha === datos.hoy ? 'hoy' : ''}>{fmtFecha(d.fecha)}{d.fecha === datos.hoy ? ' · hoy' : ''} <span className="muted">· {d.permisos.length}</span></h4>
          <div className="tabla-wrap">
            <table className="tabla">
              <tbody>
                {d.permisos.map((p) => (
                  <tr key={`${d.fecha}-${p.id}`}>
                    <td style={{ width: 44 }}><Avatar usuario={{ id: p.usuario_id, nombre: p.nombre, tiene_foto: p.tiene_foto }} tam={32} /></td>
                    <td><b>{p.nombre}</b><div className="muted" style={{ fontSize: 12 }}>{datosEmp(noEmp(p.numero_empleado), p.departamento)}</div></td>
                    <td><span className="chip" style={{ background: `${(CATEGORIAS[p.categoria] || {}).color || '#6d4c41'}1f` }}>{p.tipo_nombre}</span></td>
                    <td>{movimiento(p)}</td>
                    <td className="muted" style={{ fontSize: 12 }}>{p.autorizo ? `Autorizó: ${p.autorizo}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </>
  )
}

/** Permisos por horas de mañana y pasado mañana (hasta 48 horas desde ahora), por la hora del movimiento. */
function PermisosProximos() {
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const cargar = () => api('/caseta/proximos').then((d) => { setDatos(d); setError('') }).catch((e) => setError(e.message))
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 60000)
    return () => clearInterval(t)
  }, [])
  const dias = (datos?.dias || []).filter((d) => !d.es_hoy)
  return (
    <div className="card">
      <div className="fila" style={{ marginBottom: 12 }}>
        <div>
          <b style={{ fontSize: 16 }}>Próximas 48 horas</b>
          <div className="muted" style={{ fontSize: 12 }}>Permisos por horas autorizados después de hoy · se actualiza cada minuto</div>
        </div>
        <div className="espacio" />
        <button className="btn btn-sm" onClick={cargar}><RefreshCw size={14} /> Actualizar</button>
      </div>
      {error && <div className="alerta error">{error}</div>}
      {datos && dias.length === 0 && <div className="muted" style={{ padding: 24, textAlign: 'center' }}>No hay permisos autorizados en las próximas 48 horas.</div>}
      {dias.map((d) => (
        <div key={d.fecha} className="caseta-dia">
          <h4>{fmtFecha(d.fecha)} <span className="muted">· {d.permisos.length}</span></h4>
          <div className="caseta-lista">
            {d.permisos.map((p) => (
              <div key={`${d.fecha}-${p.id}`} className="caseta-item" style={{ borderLeftColor: CATEGORIAS[p.categoria]?.color || '#888' }}>
                <Avatar usuario={{ id: p.usuario_id, nombre: p.nombre, tiene_foto: p.tiene_foto }} tam={40} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="caseta-nombre">{p.nombre}</div>
                  {datosEmp(noEmp(p.numero_empleado), p.departamento) && <div className="muted" style={{ fontSize: 12 }}>{datosEmp(noEmp(p.numero_empleado), p.departamento)}</div>}
                  <div className="caseta-mov"><Movimiento p={p} /></div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className="pill validado">{p.tipo_nombre}</span>
                  <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Autorizó: {p.autorizo || '—'}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Permisos autorizados: vista del día (con búsqueda y solicitud de ingreso) y, en la app, las próximas 48 horas
 *  (sin permisos pasados); en la web, la vista del mes. */
function PermisosAutorizados(props) {
  const [vista, setVista] = useState('hoy')
  const otra = MODO_CASETA ? 'proximos' : 'mes'
  return (
    <>
      <div className="segmentado" role="tablist" style={{ marginBottom: 10 }}>
        <button role="tab" aria-selected={vista === 'hoy'} className={vista === 'hoy' ? 'activo' : ''} onClick={() => setVista('hoy')}>Hoy</button>
        <button role="tab" aria-selected={vista === otra} className={vista === otra ? 'activo' : ''} onClick={() => setVista(otra)}>
          <CalendarDays size={14} /> {MODO_CASETA ? 'Próximas 48 h' : 'Mes'}
        </button>
      </div>
      {vista === 'hoy' ? <PermisosHoy {...props} /> : MODO_CASETA ? <PermisosProximos /> : <div className="card"><PermisosMes /></div>}
    </>
  )
}

const textoBoton = (p) => (p.uso.siguiente === 'salida' ? 'Registrar salida' : p.tipo === 'llegada_tarde' ? 'Registrar entrada' : 'Registrar regreso')

/** Uso del permiso en caseta: lo ya registrado (hora y quién) y el botón del siguiente movimiento. */
function UsoPermiso({ p, ocupado, onUsar }) {
  const { movimientos, siguiente } = p.uso
  return (
    <div className="uso-permiso">
      {movimientos.map((m) => (
        <div key={m.id} className="muted" style={{ fontSize: 12 }}>
          <CheckCircle2 size={12} color="#2e7d32" /> {m.tipo === 'salida' ? 'Salió' : p.tipo === 'llegada_tarde' ? 'Entró' : 'Regresó'} {m.hora}{m.registrado_por ? ` · ${m.registrado_por}` : ''}
        </div>
      ))}
      {siguiente
        ? <button className="btn btn-sm btn-primary" disabled={ocupado} onClick={() => onUsar(p)}>{textoBoton(p)}</button>
        : <span className="pill validado" style={{ marginTop: 4 }}>Permiso usado</span>}
    </div>
  )
}

function PermisosHoy({ onSolicitar, onSalidaTarde, pendientesIds = [], incrustado = false }) {
  const [datos, setDatos] = useState(null)
  // App de caseta: el recuadro ocupa el resto de la pantalla y solo su lista se desplaza
  useEffect(() => {
    if (!MODO_CASETA || incrustado) return undefined   // dentro de Accesos, la pantalla fija ya la pone Accesos
    const h = document.documentElement
    h.classList.add('pantalla-permisos')
    window.scrollTo(0, 0)
    return () => h.classList.remove('pantalla-permisos')
  }, [])
  const [buscar, setBuscar] = useState('')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [ultimo, setUltimo] = useState(null)  // último registro, para deshacer un toque equivocado
  async function usar(p) {
    setOcupado(true)
    setError('')
    try {
      const r = await api(`/caseta/permisos/${p.id}/usar`, { method: 'POST' })
      setUltimo({ id: r.id, texto: `${p.nombre}: ${r.mensaje}`, aviso: /antes de la hora|después de la hora/.test(r.mensaje) })
      if (navigator.vibrate) navigator.vibrate(60)
      cargar()
    } catch (e) {
      setError(e.message)
    } finally {
      setOcupado(false)
    }
  }
  async function deshacer() {
    try {
      await api(`/caseta/movimientos/${ultimo.id}`, { method: 'DELETE' })
      setUltimo(null)
      cargar()
    } catch (e) {
      setError(e.message)
    }
  }
  const cargar = () => api('/caseta/hoy').then((d) => { setDatos(d); setError('') }).catch((e) => setError(e.message))
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 60000) // se actualiza solo cada minuto
    return () => clearInterval(t)
  }, [])
  // Búsqueda entre todo el personal de la sede (sin acentos, por palabras), con sus permisos del día
  const [personas, setPersonas] = useState(null)
  const [buscando, setBuscando] = useState(false)
  useEffect(() => {
    if (!buscar.trim()) { setPersonas(null); return undefined }
    setBuscando(true)
    const t = setTimeout(() => {
      api('/caseta/empleados', { query: { q: buscar, con_permisos: true, limite: 20 } })
        .then(setPersonas).catch((e) => setError(e.message)).finally(() => setBuscando(false))
    }, 250)
    return () => clearTimeout(t)
  }, [buscar])
  const enBusqueda = buscar.trim().length > 0
  const horas = enBusqueda ? [] : datos?.por_horas || []
  // En la app de Caseta solo interesan los permisos por horas (quién sale o entra y a qué hora)
  const dias = enBusqueda || MODO_CASETA ? [] : datos?.por_dias || []

  return (
    <div className="card permisos-hoy">
      <div className="fila permisos-cab" style={{ marginBottom: 12 }}>
        <div className="permisos-titulo">
          <b style={{ fontSize: 16 }}>Permisos validados · {datos ? fmtFecha(datos.fecha) : '…'}</b>
          <div className="muted" style={{ fontSize: 12 }}>Hora local {datos?.hora_local || '—'} · se actualiza cada minuto</div>
        </div>
        <div className="espacio" />
        <div className="bp-input permisos-buscar" style={{ width: 260 }}>
          <Search size={16} />
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar persona (nombre o nómina)" />
          {buscar && <button type="button" className="icon-btn plain" title="Limpiar" onClick={() => setBuscar('')}><X size={14} /></button>}
        </div>
        <button className="btn btn-sm permisos-actualizar" onClick={cargar} title="Actualizar"><RefreshCw size={14} /> <span>Actualizar</span></button>
      </div>
      <div className="permisos-cuerpo">
      {error && <div className="alerta error">{error}</div>}
      {ultimo && (
        <div className={`alerta ${ultimo.aviso ? 'warn' : 'ok'} fila`} role="status">
          <span style={{ flex: 1 }}>{ultimo.texto}</span>
          <button className="btn btn-sm" onClick={deshacer}>Deshacer</button>
          <button className="icon-btn plain" title="Cerrar" onClick={() => setUltimo(null)}><X size={14} /></button>
        </div>
      )}
      {enBusqueda && (
        <div className="caseta-lista">
          {buscando && !personas && <div className="muted" style={{ padding: 16, textAlign: 'center' }}>Buscando…</div>}
          {personas && personas.length === 0 && (
            <div className="muted" style={{ padding: 16, textAlign: 'center' }}>No se encontró a nadie con "{buscar}". Prueba con un apellido o el número de nómina.</div>
          )}
          {(personas || []).map((e) => (
            <div key={e.id} className="caseta-item" style={{ borderLeftColor: e.permisos_hoy.some((x) => x.estado === 'validado') ? '#2e7d32' : '#c3cad6' }}>
              <Avatar usuario={{ id: e.id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="caseta-nombre">{e.nombre}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {datosEmp(noEmp(e.numero_empleado), e.departamento, e.turno, e.entrada_hoy ? `hoy ${e.entrada_hoy}–${e.salida_hoy}` : 'sin turno', e.jefe_nombre && `Jefe: ${e.jefe_nombre}`)}
                </div>
                {e.permisos_hoy.length === 0 && <div className="caseta-mov muted">Sin permisos hoy</div>}
                {e.permisos_hoy.map((p) => (
                  <div key={p.id} className="caseta-mov">
                    <span className={`pill ${p.estado}`}>{p.estado === 'validado' ? 'Autorizado' : 'Pendiente'}</span>
                    <b>{p.tipo_nombre}</b>
                    {p.por_dias ? <span>todo el día ({fmtFecha(p.fecha)} → {fmtFecha(p.fecha_fin)})</span> : <Movimiento p={p} />}
                  </div>
                ))}
              </div>
              <div className="fila" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {e.salida_hoy && minutosDespues(e.salida_hoy) > 0 && (
                  <button className="btn btn-sm" title="Sale después de su horario" onClick={() => onSalidaTarde(e)}>
                    <LogOut size={14} /> Salida tarde
                  </button>
                )}
                {pendientesIds.includes(e.id)
                  ? <span className="muted" style={{ fontSize: 12 }}>Ya tiene solicitud de ingreso hoy</span>
                  : (
                    <button className="btn btn-sm btn-primary" disabled={!e.entrada_hoy} title={e.entrada_hoy ? 'Pedir a su jefe que autorice su ingreso' : 'No tiene turno asignado'}
                      onClick={() => onSolicitar(e)}>
                      <Send size={14} /> Solicitar ingreso
                    </button>
                  )}
              </div>
            </div>
          ))}
        </div>
      )}
      {!enBusqueda && datos && horas.length === 0 && dias.length === 0 && (
        <div className="muted" style={{ padding: 24, textAlign: 'center' }}>No hay permisos validados para hoy.</div>
      )}
      <div className="caseta-lista">
        {horas.map((p) => (
          <div key={p.id} className="caseta-item compacto permiso-hoy-item" style={{ borderLeftColor: CATEGORIAS[p.categoria]?.color || '#888' }}>
            <Avatar usuario={{ id: p.usuario_id, nombre: p.nombre, tiene_foto: p.tiene_foto }} tam={34} />
            <div className="ph-texto">
              <div className="ph-linea"><span className="caseta-nombre">{p.nombre}</span><span className="pill validado">{p.tipo_nombre}</span></div>
              <div className="caseta-mov"><Movimiento p={p} corto /></div>
              <div className="muted ph-meta">{datosEmp(noEmp(p.numero_empleado), `Autorizó: ${p.autorizo || '—'}`, p.registrado_por && 'retardo de caseta')}</div>
            </div>
            {p.uso && datos && !datos.qr_activo && <UsoPermiso p={p} ocupado={ocupado} onUsar={usar} />}
          </div>
        ))}
      </div>
      {dias.length > 0 && (
        <>
          <h4 className="fila" style={{ gap: 6, margin: '18px 0 8px', fontSize: 14 }}><Laptop size={16} /> Fuera de planta todo el día</h4>
          <div className="caseta-lista">
            {dias.map((p) => (
              <div key={p.id} className="caseta-item compacto" style={{ borderLeftColor: CATEGORIAS[p.categoria]?.color || '#888' }}>
                <Avatar usuario={{ id: p.usuario_id, nombre: p.nombre, tiene_foto: p.tiene_foto }} tam={32} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="caseta-nombre">{p.nombre}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{datosEmp(noEmp(p.numero_empleado), p.tipo_nombre, `${fmtFecha(p.fecha)} → ${fmtFecha(p.fecha_fin)}`)}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      </div>
    </div>
  )
}

// Estado de la solicitud de acceso a planta, tal como lo necesita caseta
function Acceso({ r }) {
  if (r.estado === 'validado') {
    return <div className="acceso ok"><CheckCircle2 size={18} /> <b>ACCESO AUTORIZADO</b><span>{r.autorizo}{r.observaciones ? ` · "${r.observaciones}"` : ''}</span></div>
  }
  if (r.estado === 'rechazado') {
    return <div className="acceso no"><XCircle size={18} /> <b>ACCESO DENEGADO</b><span>{r.autorizo}{r.motivo_rechazo ? ` · ${r.motivo_rechazo}` : r.motivo_pendiente ? ' · motivo pendiente del jefe' : ''}</span></div>
  }
  if (r.estado === 'cancelado') return <div className="acceso cancelado"><Ban size={18} /> <b>Cancelado</b></div>
  return (
    <div className="acceso espera">
      <Hourglass size={18} /> <b>Esperando autorización</b>
      <span>de {r.va_a_gh ? `GH (${r.aprobador_nombre || 'Gestión Humana'})` : r.aprobador_nombre}
        {r.teams ? (r.teams.estado === 'enviado' ? ' · enviada a Teams' : r.teams.estado === 'error' ? ' · error al enviar a Teams' : ' · enviando a Teams…')
          : ' · en SIP-O y por correo'}</span>
    </div>
  )
}

const espera = (iso) => {
  if (!iso) return ''
  const m = Math.max(0, Math.round((Date.now() - new Date(`${iso.slice(0, 19)}`).getTime()) / 60000))
  return m < 1 ? 'hace un momento' : `hace ${m} min`
}

/** Solicitudes de ingreso esperando la autorización del jefe: salen de aquí en cuanto responde. */
function Pendientes({ lista, onCancelar }) {
  const pend = lista.filter((r) => r.estado === 'solicitado')
  if (!pend.length) return null
  return (
    <div className="card pendientes-ingreso">
      <div className="fila" style={{ marginBottom: 8 }}>
        <Hourglass size={18} /> <b style={{ fontSize: 15 }}>Esperando autorización de ingreso ({pend.length})</b>
        <div className="espacio" />
        <span className="muted" style={{ fontSize: 12 }}>Salen de esta lista cuando el jefe responde</span>
      </div>
      <div className="caseta-lista">
        {pend.map((r) => (
          <div key={r.id} className="caseta-item" style={{ borderLeftColor: '#e0a100' }}>
            <Avatar usuario={{ id: r.usuario_id, nombre: r.nombre, tiene_foto: r.tiene_foto }} tam={40} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="caseta-nombre">{r.nombre}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {datosEmp(noEmp(r.numero_empleado), r.departamento, `llegó ${r.hora_fin}`)} (entrada {r.hora_inicio}, {minutos(r.hora_inicio, r.hora_fin)} min)
              </div>
              <Acceso r={r} />
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="muted" style={{ fontSize: 12 }}>Solicitado {espera(r.creado)}</div>
              <button className="btn btn-sm" style={{ marginTop: 6 }} title="Registro equivocado" onClick={() => onCancelar(r)}><Ban size={14} /> Cancelar</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// Motivos frecuentes: un toque y la solicitud queda lista (se puede completar a mano)
const MOTIVOS_RETARDO = ['Tráfico', 'Falla del transporte público', 'Problema con su vehículo', 'Cita médica', 'Asunto familiar', 'Lluvia o clima']

function Retardos({ lista, inicial, onRegistrado, soloFormulario = false }) {
  const [emp, setEmp] = useState(inicial || null)
  const [hora, setHora] = useState(ahoraHHMM())
  const [motivo, setMotivo] = useState('')
  const [gh, setGh] = useState(false)
  const [msg, setMsg] = useState(null)
  const [enviando, setEnviando] = useState(false)
  useEffect(() => { if (inicial) setEmp(inicial) }, [inicial])
  useEffect(() => { setHora(ahoraHHMM()); setGh(false) }, [emp?.id])
  // La hora de llegada es la actual y no se puede cambiar (el servidor registra su propia hora)
  useEffect(() => {
    const t = setInterval(() => setHora(ahoraHHMM()), 15000)
    return () => clearInterval(t)
  }, [])

  const retraso = emp?.entrada_hoy ? minutos(emp.entrada_hoy, hora) : 0
  const destino = !emp ? '' : gh || !emp.jefe_nombre ? 'Gestión Humana (GH)' : emp.jefe_nombre
  const yaPendiente = emp && lista.some((r) => r.usuario_id === emp.id && ['solicitado', 'validado'].includes(r.estado))
  const resueltos = lista.filter((r) => r.estado !== 'solicitado')

  async function registrar() {
    setMsg(null)
    setEnviando(true)
    try {
      const r = await api('/caseta/retardos', { method: 'POST', body: { usuario_id: emp.id, motivo: motivo.trim() || null, enviar_gh: gh } })
      setMsg({ ok: true, t: `Solicitud de ingreso de ${r.nombre} enviada a ${r.va_a_gh ? `GH (${r.aprobador_nombre || 'Gestión Humana'})` : r.aprobador_nombre}${r.teams ? ' en SIP-O y Teams' : ''}. Queda en "Esperando autorización" hasta que responda.` })
      setEmp(null)
      setMotivo('')
      onRegistrado()
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    } finally {
      setEnviando(false)
    }
  }

  return (
    <>
      <div className="card">
        <b style={{ fontSize: 16 }}>Solicitar ingreso a planta (retardo)</b>
        <p className="muted" style={{ marginTop: 4, fontSize: 13 }}>
          Selecciona a la persona que llegó después de su hora de entrada y envía la solicitud a su <b>jefe inmediato</b> (en SIP-O y en
          <b> Teams</b>). Si no tiene jefe o el jefe no está en planta, se pide a GH. Queda como permiso de llegada tarde.
        </p>
        <BuscadorPaciente value={emp} onChange={setEmp} endpoint="/caseta/empleados"
          placeholder={MODO_CASETA ? "Nombre o apellido…" : "Nombre, apellido o número de nómina…"}
          extra={(p) => [p.entrada_hoy ? `Entrada hoy ${p.entrada_hoy}` : 'Sin turno', p.jefe_nombre ? `Jefe: ${p.jefe_nombre}` : 'Sin jefe (GH)'].join(' · ')} />
        {emp && (
          <div className="form-grid" style={{ marginTop: 12 }}>
            {yaPendiente && <div className="full alerta warn" style={{ margin: 0 }}>{emp.nombre} ya tiene una solicitud de ingreso hoy (pendiente o autorizada).</div>}
            <label className="campo">Hora de llegada (automática)
              <input type="time" value={hora} readOnly disabled title="Se toma la hora actual" />
              <span className="muted" style={{ fontSize: 11 }}>
                {emp.entrada_hoy ? (retraso > 0 ? `Entrada ${emp.entrada_hoy} · ${retraso} min de retardo` : `Su entrada es ${emp.entrada_hoy}: no es retardo`) : 'No tiene turno asignado'}
              </span>
            </label>
            <label className="campo">Motivo (opcional)
              <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} placeholder="Elige uno abajo o escríbelo" />
            </label>
            <div className="full motivos-rapidos">
              {MOTIVOS_RETARDO.map((m) => (
                <button key={m} type="button" className={`chip-btn${motivo === m ? ' activo' : ''}`} onClick={() => setMotivo(motivo === m ? '' : m)}>{m}</button>
              ))}
            </div>
            <label className="checkbox full">
              <input type="checkbox" checked={gh} onChange={(e) => setGh(e.target.checked)} disabled={!emp.jefe_nombre} />
              El jefe inmediato no está en planta: enviar a GH
            </label>
            <div className="full fila">
              <span className="muted">Se enviará a: <b>{destino}</b></span>
              <div className="espacio" />
              <button className="btn btn-primary" onClick={registrar} disabled={enviando || !emp.entrada_hoy || retraso <= 0 || yaPendiente}>
                <Send size={15} /> {enviando ? 'Enviando…' : 'Enviar solicitud de ingreso'}
              </button>
            </div>
          </div>
        )}
        {msg && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`} style={{ marginTop: 12 }}>{msg.t}</div>}
      </div>

      {!soloFormulario && <div className="card" style={{ marginTop: 16 }}>
        <b>Resueltas hoy</b>
        <div className="tabla-wrap" style={{ marginTop: 10 }}>
          <table className="tabla">
            <thead><tr><th>Empleado</th><th>Entrada</th><th>Llegó</th><th>Ingreso a planta</th></tr></thead>
            <tbody>
              {resueltos.length === 0 && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center' }}>Aún no hay solicitudes resueltas hoy.</td></tr>}
              {resueltos.map((r) => (
                <tr key={r.id}>
                  <td>{r.nombre}<div className="muted" style={{ fontSize: 12 }}>{datosEmp(noEmp(r.numero_empleado), r.departamento)}</div></td>
                  <td>{r.hora_inicio}</td>
                  <td><b>{r.hora_fin}</b> <span className="muted">({minutos(r.hora_inicio, r.hora_fin)} min)</span></td>
                  <td><Acceso r={r} />{r.teams?.nota && <div className="muted" style={{ fontSize: 11 }}><MessageSquare size={11} /> {r.teams.nota}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>}
    </>
  )
}

/** Caseta: permisos validados del día y solicitudes de ingreso por retardo. */
export default function Caseta() {
  const [elegida, setTab] = useState('hoy')
  const [qr, setQr] = useState(false)
  const tab = elegida
  useEffect(() => { api('/politica').then((p) => setQr(!!p.caseta_qr)).catch(() => {}) }, [])
  const [seleccion, setSeleccion] = useState(null)
  const [salidaTarde, setSalidaTarde] = useState(null) // persona que sale después de su horario
  const [lista, setLista] = useState([])
  const [aviso, setAviso] = useState(null)
  const [aprobados, setAprobados] = useState(() => new Set())   // retardos recién autorizados (animación)
  const [versionAccesos, setVersionAccesos] = useState(0)
  const previos = useRef({})

  // Cada 15 s (en las dos pestañas): el jefe puede responder en SIP-O o en Teams y caseta lo ve casi al momento
  const cargar = () => api('/caseta/retardos').then((l) => {
    const cambios = l.filter((r) => previos.current[r.id] === 'solicitado' && ['validado', 'rechazado'].includes(r.estado))
    if (cambios.length) {
      const c = cambios[0]
      setAviso({ ok: c.estado === 'validado', t: `${c.nombre}: ingreso ${c.estado === 'validado' ? 'AUTORIZADO' : 'DENEGADO'} por ${c.autorizo || 'su jefe'}${c.estado === 'rechazado' && c.motivo_rechazo ? ` (${c.motivo_rechazo})` : ''}.` })
      const ok = cambios.filter((x) => x.estado === 'validado')
      try { navigator.vibrate?.(ok.length ? [200, 100, 200, 100, 400] : [400, 150, 400]) } catch { /* sin vibración */ }
      if (ok.length) {
        // Autorizado: se registra su ingreso (el servidor ignora el doble registro) y la fila cambia a verde con animación
        Promise.all(ok.map((x) => api('/caseta/accesos/empleado', { method: 'POST', body: { tipo: 'entrada', usuario_id: x.usuario_id } }).catch(() => null)))
          .then(() => { setVersionAccesos((v) => v + 1); avisarCambioAccesos() })
        setAprobados((a) => new Set([...a, ...ok.map((x) => x.id)]))
        setTimeout(() => setAprobados((a) => { const n = new Set(a); ok.forEach((x) => n.delete(x.id)); return n }), 6000)
      }
    }
    previos.current = Object.fromEntries(l.map((r) => [r.id, r.estado]))
    setLista(l)
  }).catch(() => {})
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 15000)
    return () => clearInterval(t)
  }, [])

  async function cancelar(r) {
    if (!await confirmar(`¿Cancelar la solicitud de ingreso de ${r.nombre}?`, { peligro: true })) return
    try {
      await api(`/caseta/retardos/${r.id}/cancelar`, { method: 'POST' })
      cargar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  // Solicitud de ingreso por retardo: ventana flotante desde Accesos o Permisos (ya no hay pestaña propia)
  const solicitar = (persona) => setSeleccion({ ...persona })

  return (
    <>
      {!MODO_CASETA && <div className="pestanas" role="tablist">
        <button className={tab === 'hoy' ? 'activo' : ''} onClick={() => setTab('hoy')}>Permisos</button>
        <button className={tab === 'accesos' ? 'activo' : ''} onClick={() => setTab('accesos')}>Accesos</button>
        {CASETA_EQUIPOS && <button className={tab === 'equipos' ? 'activo' : ''} onClick={() => setTab('equipos')}>Equipos</button>}
        <div className="espacio" /><EnPlantaCaseta />
      </div>}
      {aviso && (
        <div key={aviso.t} className={`alerta ${aviso.ok ? 'ok' : 'error'} acceso-aviso${aviso.ok ? ' recien-aprobado' : ''}`} role="alert" onClick={() => setAviso(null)} style={{ marginTop: 0, marginBottom: 12 }}>
          {aviso.ok ? <CheckCircle2 size={18} /> : <XCircle size={18} />} {aviso.t} <span className="muted">(clic para cerrar)</span>
        </div>
      )}
      <Pendientes lista={lista} onCancelar={cancelar} />
      {tab === 'accesos' || MODO_CASETA ? <CasetaAccesos qr={qr} onSolicitar={solicitar} onSalidaTarde={setSalidaTarde} retardos={lista} aprobados={aprobados}
          versionExterna={versionAccesos} onRetardo={cargar}
          permisosHoy={MODO_CASETA ? <PermisosHoy incrustado onSolicitar={solicitar} onSalidaTarde={setSalidaTarde}
            pendientesIds={lista.filter((r) => ['solicitado', 'validado'].includes(r.estado)).map((r) => r.usuario_id)} /> : null} />
        : tab === 'equipos' && CASETA_EQUIPOS ? <>{SALIDAS_EQUIPO && <EquiposHoy />}<CasetaEquipos qr={qr} /></>
        : tab === 'hoy'
        ? <><PermisosAutorizados onSolicitar={solicitar} onSalidaTarde={setSalidaTarde} pendientesIds={lista.filter((r) => ['solicitado', 'validado'].includes(r.estado)).map((r) => r.usuario_id)} /></>
        : null}
      {salidaTarde && <CasetaSalidaTarde persona={salidaTarde} onCerrar={() => setSalidaTarde(null)} />}
      {seleccion && (
        <Modal titulo="Solicitar ingreso por retardo" onClose={() => setSeleccion(null)} ancho>
          <Retardos lista={lista} inicial={seleccion} onRegistrado={cargar} soloFormulario />
        </Modal>
      )}
    </>
  )
}
