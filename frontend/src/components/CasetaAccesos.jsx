import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Building2, Plus, RefreshCw, Search, Undo2, UserPlus, Users, X, XCircle } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import Avatar from './Avatar'
import { Escanear, MovimientosHoy, Resultado } from './CasetaEscaneo'

const vibrar = (ok) => { try { navigator.vibrate?.(ok ? 80 : [120, 80, 120]) } catch { /* sin vibración */ } }
const TIPOS = { proveedor: 'Proveedor', visita: 'Visita' }

/** Conteo de personas en planta: empleados con ingreso sin salida (24 h) y visitas dentro. */
function EnPlanta({ resumen, onActualizar }) {
  const [ver, setVer] = useState(false)
  if (!resumen) return null
  return (
    <div className="card en-planta">
      <div className="fila" style={{ gap: 14, flexWrap: 'wrap' }}>
        <Users size={26} />
        <div><div className="en-planta-num">{resumen.total}</div><div className="muted" style={{ fontSize: 12 }}>personas en planta</div></div>
        <div className="en-planta-det">
          <span><b>{resumen.empleados}</b> empleados</span>
          <span><b>{resumen.visitantes}</b> proveedores y visitas{resumen.empresas ? ` (${resumen.empresas} empresa${resumen.empresas === 1 ? '' : 's'})` : ''}</span>
          {resumen.pendientes?.length > 0 && <span style={{ color: '#b45309' }}><b>{resumen.pendientes.length}</b> esperando autorización de ingreso (no se cuentan)</span>}
        </div>
        <div className="espacio" />
        <button className="btn btn-sm" onClick={() => setVer(!ver)}>{ver ? 'Ocultar' : 'Ver empleados'}</button>
        <button className="btn btn-sm" onClick={onActualizar} title="Actualizar"><RefreshCw size={14} /></button>
      </div>
      {ver && (
        <div className="caseta-lista" style={{ marginTop: 10 }}>
          {resumen.empleados_dentro.length === 0 && <div className="muted" style={{ padding: 8 }}>No hay empleados con ingreso registrado.</div>}
          {resumen.empleados_dentro.map((e) => (
            <div key={e.usuario_id} className="caseta-item compacto">
              <Avatar usuario={{ id: e.usuario_id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={28} />
              <span style={{ flex: 1 }}><b>{e.nombre}</b></span>
              <span className="muted" style={{ fontSize: 12 }}>desde {e.desde}</span>
            </div>
          ))}
          {resumen.pendientes?.map((e) => (
            <div key={`p${e.usuario_id}`} className="caseta-item compacto" style={{ borderLeftColor: '#d97706' }}>
              <Avatar usuario={{ id: e.usuario_id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={28} />
              <span style={{ flex: 1 }}><b>{e.nombre}</b>
                <span className="muted" style={{ fontSize: 12 }}> · llegó {e.desde} · {e.estado === 'esperando' ? 'esperando que autoricen su ingreso' : 'falta solicitar su ingreso por retardo'}</span></span>
            </div>
          ))}
        </div>
      )}
      <p className="muted" style={{ fontSize: 11, margin: '8px 0 0' }}>Cuenta a quienes se registraron en caseta. Quien llegó tarde sin permiso se cuenta hasta que se autoriza su ingreso; un ingreso de hace más de 24 h sin salida ya no se cuenta.</p>
    </div>
  )
}

/** Empleado: escaneo de su QR o búsqueda por nombre. */
function Empleados({ tipo, qr, onCambio, onSolicitar }) {
  const [q, setQ] = useState('')
  const [lista, setLista] = useState([])
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { setRes(null); setError('') }, [tipo])
  useEffect(() => {
    if (!q.trim()) { setLista([]); return undefined }
    const t = setTimeout(() => api('/caseta/empleados', { query: { q, limite: 8 } }).then(setLista).catch(() => setLista([])), 250)
    return () => clearTimeout(t)
  }, [q])

  async function registrar(cuerpo) {
    setOcupado(true); setError('')
    try {
      const r = await api('/caseta/accesos/empleado', { method: 'POST', body: { tipo, ...cuerpo } })
      setRes(r); setQ(''); setLista([])
      vibrar(r.con_permiso)
      onCambio()
    } catch (e) { setRes(null); setError(e.message); vibrar(false) } finally { setOcupado(false) }
  }
  async function deshacer() {
    try { await api(`/caseta/movimientos/${res.id}`, { method: 'DELETE' }); setRes(null); onCambio() } catch (e) { setError(e.message) }
  }
  async function solicitar() {
    try {
      const l = await api('/caseta/empleados', { query: { usuario_id: res.persona.usuario_id } })
      const p = l.find((x) => x.id === res.persona.usuario_id)
      if (p) onSolicitar(p)
    } catch (e) { setError(e.message) }
  }
  const verbo = tipo === 'entrada' ? 'Dar ingreso' : 'Registrar salida'
  return (
    <div className="card">
      <h3 className="fila" style={{ gap: 8, margin: '0 0 6px' }}>{tipo === 'entrada' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />} Empleados</h3>
      {qr && <Escanear formato="qr" texto={`Escanear QR · ${tipo === 'entrada' ? 'ingreso' : 'salida'}`} onCodigo={(codigo) => registrar({ codigo })} ocupado={ocupado} />}
      <div className="bp-input" style={{ marginTop: qr ? 12 : 0 }}><Search size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o apellido" />
      </div>
      {lista.length > 0 && (
        <div className="caseta-lista" style={{ marginTop: 6 }}>
          {lista.map((e) => (
            <div key={e.id} className="caseta-item compacto">
              <Avatar usuario={{ id: e.id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={32} />
              <span style={{ flex: 1, minWidth: 0 }}><b>{e.nombre}</b>
                {e.entrada_hoy && <span className="muted" style={{ fontSize: 12 }}> · hoy {e.entrada_hoy}–{e.salida_hoy}</span>}</span>
              <button className="btn btn-sm btn-primary" disabled={ocupado} onClick={() => registrar({ usuario_id: e.id })}>{verbo}</button>
            </div>
          ))}
        </div>
      )}
      {error && <div className="alerta error" style={{ marginTop: 10 }}><XCircle size={16} /> {error}</div>}
      {res && (
        <>
          <Resultado r={res} onSolicitar={solicitar} />
          {!res.repetido && <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={deshacer}><Undo2 size={14} /> Deshacer (me equivoqué)</button>}
        </>
      )}
    </div>
  )
}

/** Alta de proveedores o visitas: empresa, motivo y nombres de las personas que ingresan. */
function NuevaVisita({ onCambio }) {
  const { user } = useAuth()
  const vacio = { tipo: 'proveedor', empresa: '', motivo: '', visita_a: '', personas: [''] }
  const [f, setF] = useState(vacio)
  const [empresas, setEmpresas] = useState([])
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => api('/caseta/visitas/empresas', { query: { q: f.empresa } }).then(setEmpresas).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [f.empresa])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const setPersona = (i, v) => setF({ ...f, personas: f.personas.map((p, j) => (j === i ? v : p)) })
  const nombres = f.personas.map((p) => p.trim()).filter(Boolean)

  async function guardar(e) {
    e.preventDefault()
    setOcupado(true); setError(''); setOk('')
    try {
      const v = await api('/caseta/visitas', { method: 'POST', body: { ...f, visita_a: f.visita_a || null, personas: nombres } })
      setOk(`Ingreso registrado: ${v.empresa} · ${v.total} persona${v.total === 1 ? '' : 's'}.`)
      setF({ ...vacio, tipo: f.tipo })
      vibrar(true)
      onCambio()
    } catch (err) { setError(err.message); vibrar(false) } finally { setOcupado(false) }
  }
  return (
    <form className="card" onSubmit={guardar}>
      <h3 className="fila" style={{ gap: 8, margin: '0 0 8px' }}><Building2 size={18} /> Proveedores y visitas</h3>
      <div className="segmentado" style={{ marginBottom: 10 }}>
        {Object.entries(TIPOS).map(([k, t]) => <button type="button" key={k} className={f.tipo === k ? 'activo' : ''} onClick={() => setF({ ...f, tipo: k })}>{t}</button>)}
      </div>
      <div className="visita-grid">
        <label className="campo">Empresa
          <input value={f.empresa} onChange={set('empresa')} list="empresas-caseta" required minLength={2} maxLength={150} placeholder="Nombre de la empresa" />
          <datalist id="empresas-caseta">{empresas.map((x) => <option key={x} value={x} />)}</datalist>
        </label>
        <label className="campo">Motivo de la visita
          <input value={f.motivo} onChange={set('motivo')} required minLength={3} maxLength={300} placeholder="Entrega, mantenimiento, junta…" />
        </label>
        <label className="campo">A quién visitan (opcional)
          <input value={f.visita_a} onChange={set('visita_a')} maxLength={150} placeholder="Persona o área" />
        </label>
      </div>
      <span className="campo" style={{ marginTop: 8 }}>Personas que ingresan</span>
      {f.personas.map((p, i) => (
        <div key={i} className="fila" style={{ gap: 6, marginTop: 6, flexWrap: 'nowrap' }}>
          <input style={{ flex: 1 }} value={p} onChange={(e) => setPersona(i, e.target.value)} placeholder={`Nombre completo de la persona ${i + 1}`} maxLength={150}
            onKeyDown={(e) => { if (e.key === 'Enter' && p.trim()) { e.preventDefault(); setF({ ...f, personas: [...f.personas, ''] }) } }} />
          {f.personas.length > 1 && <button type="button" className="icon-btn plain" title="Quitar" onClick={() => setF({ ...f, personas: f.personas.filter((_, j) => j !== i) })}><X size={14} /></button>}
        </div>
      ))}
      <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => setF({ ...f, personas: [...f.personas, ''] })}><Plus size={14} /> Agregar persona</button>
      <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>Da ingreso: <b>{user?.display_name || '—'}</b></div>
      <button className="btn btn-primary escanear-btn" style={{ marginTop: 8 }} disabled={ocupado || !nombres.length || !f.empresa.trim() || f.motivo.trim().length < 3}>
        <UserPlus size={18} /> Dar ingreso a {nombres.length || ''} persona{nombres.length === 1 ? '' : 's'}
      </button>
      {ok && <div className="alerta ok" style={{ marginTop: 10 }}>{ok}</div>}
      {error && <div className="alerta error" style={{ marginTop: 10 }}>{error}</div>}
    </form>
  )
}

/** Un grupo de proveedor o visita: elegir quiénes salen (o regresan). */
function GrupoVisita({ v, modo, onCambio }) {
  const candidatos = v.personas.filter((p) => (modo === 'salida' ? p.dentro : !p.dentro))
  const [sel, setSel] = useState(() => new Set())
  const [nuevo, setNuevo] = useState('')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const alternar = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  async function enviar(ids, nuevos = []) {
    setOcupado(true); setError('')
    try {
      await api(`/caseta/visitas/${v.id}/${modo}`, { method: 'POST', body: { persona_ids: ids, nuevos } })
      setSel(new Set()); setNuevo('')
      vibrar(true)
      onCambio()
    } catch (e) { setError(e.message); vibrar(false) } finally { setOcupado(false) }
  }
  if (!candidatos.length && modo === 'salida') return null
  return (
    <div className="visita-grupo">
      <div className="fila" style={{ gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15 }}>{v.empresa}</b>
        <span className={`pill ${v.tipo === 'proveedor' ? 'solicitado' : 'consulta'}`}>{TIPOS[v.tipo]}</span>
        <div className="espacio" />
        <span className="muted" style={{ fontSize: 12 }}>{v.dentro} de {v.total} dentro</span>
      </div>
      <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>
        {v.motivo}{v.visita_a ? ` · visita a ${v.visita_a}` : ''} · ingresó {v.fecha === new Date().toLocaleDateString('en-CA') ? '' : `${v.fecha} `}{v.hora}{v.registrado_por ? ` · le dio ingreso ${v.registrado_por}` : ''}
      </div>
      {candidatos.map((p) => (
        <label key={p.id} className="checkbox visita-persona">
          <input type="checkbox" checked={sel.has(p.id)} onChange={() => alternar(p.id)} /> {p.nombre}
          {p.ultimo && <span className="muted" style={{ fontSize: 11 }}> · {p.ultimo.tipo === 'salida' ? 'salió' : 'entró'} {p.ultimo.hora}</span>}
        </label>
      ))}
      {modo === 'salida' && v.personas.some((p) => !p.dentro) && (
        <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Fuera: {v.personas.filter((p) => !p.dentro).map((p) => p.nombre).join(', ')}</div>
      )}
      {modo === 'entrada' && (
        <div className="fila" style={{ gap: 6, marginTop: 6, flexWrap: 'nowrap' }}>
          <input style={{ flex: 1 }} value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Sumar a otra persona de esta empresa (opcional)" maxLength={150} />
        </div>
      )}
      <div className="fila" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        {modo === 'salida' ? (
          <>
            <button className="btn btn-sm btn-primary" disabled={ocupado || !sel.size} onClick={() => enviar([...sel])}><ArrowUpRight size={14} /> Salen {sel.size || ''} seleccionada{sel.size === 1 ? '' : 's'}</button>
            <button className="btn btn-sm" disabled={ocupado} onClick={() => window.confirm(`¿Salen las ${candidatos.length} personas de ${v.empresa}?`) && enviar(candidatos.map((p) => p.id))}>Salen todas ({candidatos.length})</button>
          </>
        ) : (
          <button className="btn btn-sm btn-primary" disabled={ocupado || (!sel.size && !nuevo.trim())} onClick={() => enviar([...sel], nuevo.trim() ? [nuevo.trim()] : [])}>
            <ArrowDownLeft size={14} /> Dar ingreso{sel.size ? ` (${sel.size})` : ''}{nuevo.trim() ? ' + nueva' : ''}
          </button>
        )}
      </div>
      {error && <div className="alerta error" style={{ marginTop: 8 }}>{error}</div>}
    </div>
  )
}

function Visitas({ modo, lista, onCambio }) {
  const grupos = modo === 'salida'
    ? lista.filter((v) => v.vigente)
    : lista.filter((v) => v.personas.some((p) => !p.dentro))
  if (modo === 'entrada' && !grupos.length) return null
  return (
    <div className="card">
      <h3 className="fila" style={{ gap: 8, margin: '0 0 8px' }}><Building2 size={18} /> {modo === 'salida' ? 'Proveedores y visitas en planta' : 'Regresan a planta (proveedores y visitas que salieron)'}</h3>
      {!grupos.length && <div className="muted" style={{ padding: 8 }}>No hay proveedores ni visitas dentro de planta.</div>}
      {grupos.map((v) => <GrupoVisita key={`${v.id}-${modo}-${v.dentro}-${v.total}`} v={v} modo={modo} onCambio={onCambio} />)}
    </div>
  )
}

/** Pestaña Accesos de Caseta: ingresos y salidas de empleados, proveedores y visitas, con el conteo en planta. */
export default function CasetaAccesos({ qr, onSolicitar }) {
  const [modo, setModo] = useState('entrada')
  const [version, setVersion] = useState(0)
  const [resumen, setResumen] = useState(null)
  const [visitas, setVisitas] = useState([])
  const cargar = () => {
    api('/caseta/accesos/resumen').then(setResumen).catch(() => {})
    api('/caseta/visitas').then(setVisitas).catch(() => {})
  }
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 30000)
    return () => clearInterval(t)
  }, [version])
  const cambio = () => setVersion((v) => v + 1)
  return (
    <>
      <EnPlanta resumen={resumen} onActualizar={cargar} />
      <div className="segmentado accesos-modo" role="tablist">
        <button role="tab" className={modo === 'entrada' ? 'activo' : ''} onClick={() => setModo('entrada')}><ArrowDownLeft size={16} /> Ingreso</button>
        <button role="tab" className={modo === 'salida' ? 'activo' : ''} onClick={() => setModo('salida')}><ArrowUpRight size={16} /> Salida</button>
      </div>
      <Empleados tipo={modo} qr={qr} onCambio={cambio} onSolicitar={onSolicitar} />
      {modo === 'entrada' ? <NuevaVisita onCambio={cambio} /> : null}
      <Visitas modo={modo} lista={visitas} onCambio={cambio} />
      <MovimientosHoy version={version} clase="persona" />
    </>
  )
}
