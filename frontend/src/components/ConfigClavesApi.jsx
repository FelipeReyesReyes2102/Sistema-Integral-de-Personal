import { useEffect, useState } from 'react'
import { Ban, Copy, Plug, Plus } from 'lucide-react'
import { api } from '../api'
import { confirmar } from './Dialogos'

const fecha = (iso) => (iso ? new Date(iso + 'Z').toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—')

/** Super administrador: claves para que otras aplicaciones consulten la API externa (solo lectura). */
export default function ConfigClavesApi() {
  const [claves, setClaves] = useState([])
  const [sedes, setSedes] = useState([])
  const [nombre, setNombre] = useState('')
  const [sedeId, setSedeId] = useState('')
  const [nueva, setNueva] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const cargar = () => api('/claves-api').then(setClaves).catch((e) => setError(e.message))
  useEffect(() => { cargar(); api('/sedes').then(setSedes).catch(() => {}) }, [])

  async function crear() {
    setOcupado(true); setError(''); setNueva(null)
    try {
      const r = await api('/claves-api', { method: 'POST', body: { nombre: nombre.trim(), sede_id: sedeId ? Number(sedeId) : null } })
      setNueva(r); setNombre(''); setSedeId(''); cargar()
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  async function revocar(c) {
    if (!await confirmar(`La aplicación «${c.nombre}» dejará de poder consultar SIP-O de inmediato. Esto no se puede deshacer (tendrías que crear una clave nueva). ¿Revocar?`, { peligro: true })) return
    try { await api(`/claves-api/${c.id}`, { method: 'DELETE' }); cargar() } catch (e) { setError(e.message) }
  }
  const base = `${window.location.origin}/api/externa/v1`

  return (
    <div className="card">
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><Plug size={18} /> API para otras aplicaciones</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Permite que otra aplicación de O-tek consulte, <b>solo en lectura</b>, a los empleados con sus días de vacaciones,
        su cumpleaños (solo día y mes), su aniversario en la empresa y el estatus de sus solicitudes de vacaciones y permisos. No entrega teléfonos, direcciones, contactos ni fotos.
        Cada aplicación debe tener su propia clave; si una clave se filtra, revócala y crea otra.
      </p>

      <div className="fila" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="campo" style={{ flex: '1 1 260px' }}>Aplicación que la usará
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} placeholder="Ej. Intranet O-tek" />
        </label>
        <label className="campo" style={{ flex: '0 1 240px' }}>Personal que puede ver
          <select value={sedeId} onChange={(e) => setSedeId(e.target.value)}>
            <option value="">Todas las sedes</option>
            {sedes.map((s) => <option key={s.id} value={s.id}>Solo {s.nombre}</option>)}
          </select>
        </label>
        <button className="btn btn-primary" onClick={crear} disabled={nombre.trim().length < 2 || ocupado}>
          <Plus size={16} /> {ocupado ? 'Creando…' : 'Crear clave'}
        </button>
      </div>

      {nueva && (
        <div className="alerta warn" style={{ marginTop: 12 }}>
          <b>Copia la clave ahora: no se volverá a mostrar.</b> Guárdala en el servidor de la otra aplicación (variable de entorno), nunca en su código ni en el navegador.
          <div className="fila" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <code style={{ wordBreak: 'break-all', userSelect: 'all', padding: '4px 8px', background: '#fff', borderRadius: 4 }}>{nueva.clave}</code>
            <button className="btn" onClick={() => navigator.clipboard?.writeText(nueva.clave)}><Copy size={14} /> Copiar</button>
          </div>
        </div>
      )}
      {error && <div className="alerta error" style={{ marginTop: 10 }}>{error}</div>}

      <div className="tabla-wrap" style={{ marginTop: 14 }}>
        <table className="tabla">
          <thead><tr><th>Aplicación</th><th>Clave</th><th>Personal</th><th>Creada</th><th>Último uso</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {claves.length === 0 && <tr><td colSpan={7} className="muted">Todavía no hay claves.</td></tr>}
            {claves.map((c) => (
              <tr key={c.id} style={c.activa ? undefined : { opacity: 0.55 }}>
                <td>{c.nombre}</td>
                <td><code>{c.prefijo}…</code></td>
                <td>{c.sede || 'Todas las sedes'}</td>
                <td>{fecha(c.creada)}</td>
                <td>{fecha(c.ultimo_uso)}</td>
                <td>{c.activa ? 'Activa' : `Revocada ${fecha(c.revocada)}`}</td>
                <td>{c.activa && <button className="btn btn-sm" onClick={() => revocar(c)}><Ban size={14} /> Revocar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4 style={{ margin: '20px 0 4px' }}>Cómo consultarla</h4>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Envía la clave en el encabezado <code>Authorization: Bearer &lt;clave&gt;</code> (o <code>X-API-Key</code>). Consúltala desde
        el servidor de la otra aplicación, no desde el navegador.
      </p>
      <ul style={{ fontSize: 13, margin: 0, paddingLeft: 18 }}>
        <li><code>GET {base}/empleados</code> — filtros: <code>sede_id</code>, <code>q</code>, <code>incluir_inactivos</code>, <code>vacaciones=false</code>, <code>pagina</code>, <code>por_pagina</code> (máx. 500)</li>
        <li><code>GET {base}/empleados/&lt;número de empleado&gt;</code></li>
        <li><code>GET {base}/celebraciones?desde=AAAA-MM-DD&amp;hasta=AAAA-MM-DD</code> — <code>tipo=cumpleanos|aniversario</code>, <code>sede_id</code></li>
        <li><code>GET {base}/solicitudes</code> — estatus actual de vacaciones y permisos; filtros: <code>tipo</code>, <code>estado</code>, <code>numero_empleado</code>, <code>desde</code>, <code>hasta</code></li>
        <li><code>GET {base}/solicitudes/&lt;vacaciones|permiso&gt;/&lt;id&gt;</code></li>
        <li><code>GET {base}/eventos?despues_de=&lt;último id&gt;</code> — cambios de estatus en orden, para notificar (guarda <code>ultimo_id</code> y vuelve a pedir desde ahí)</li>
      </ul>
    </div>
  )
}
