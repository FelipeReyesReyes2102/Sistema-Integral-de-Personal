import { useEffect, useState } from 'react'
import { KeyRound, Plus, ShieldOff, Smartphone, UserCheck, Users } from 'lucide-react'
import { api } from '../api'
import { confirmar } from './Dialogos'

const fecha = (v) => (v ? new Date(v).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : '—')

/** GH: personal de caseta de la sede y dispositivos autorizados donde entran solo tocando su nombre. */
export default function ConfigCaseta() {
  const [d, setD] = useState(null)
  const [nombre, setNombre] = useState('')
  const [dispNombre, setDispNombre] = useState('')
  const [codigo, setCodigo] = useState(null)   // { codigo, para }
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => { api('/admin/caseta').then(setD).catch((e) => setError(e.message)) }, [])

  async function hacer(fn) {
    setOcupado(true); setError('')
    try {
      const r = await fn()
      setD(r)
      if (r.codigo) setCodigo({ codigo: r.codigo, para: r.codigo_para })
      return r
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }

  if (!d) return <div className="card" style={{ marginTop: 16 }}>{error ? <div className="alerta error">{error}</div> : 'Cargando…'}</div>
  const agregar = async (e) => {
    e.preventDefault()
    if (await hacer(() => api('/admin/caseta/personal', { method: 'POST', body: { nombre } }))) setNombre('')
  }
  const agregarDisp = async (e) => {
    e.preventDefault()
    if (await hacer(() => api('/admin/caseta/dispositivos', { method: 'POST', body: { nombre: dispNombre } }))) setDispNombre('')
  }
  const nombreDisp = (id) => d.dispositivos.find((x) => x.id === id)?.nombre

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><Users size={18} /> Personal y dispositivos de caseta · {d.sede_nombre}</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        En los dispositivos autorizados (teléfono o tablet de caseta con la app SIP-O Caseta) no se pide contraseña: al abrir la
        app aparece la lista del personal de caseta de esta sede y cada quien toca su nombre al iniciar su turno. Los registros
        quedan a su nombre. En cualquier otro equipo se sigue pidiendo usuario y contraseña.
      </p>

      <h4 className="fila" style={{ gap: 8, margin: '14px 0 6px' }}><UserCheck size={16} /> Personal de caseta</h4>
      <form className="fila" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={agregar}>
        <input style={{ flex: '1 1 260px' }} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre completo (p. ej. Juan Pérez García)" minLength={3} required />
        <button className="btn btn-primary" disabled={ocupado || nombre.trim().length < 3}><Plus size={16} /> Agregar</button>
      </form>
      {d.personal.length ? (
        <table className="tabla" style={{ marginTop: 8 }}>
          <thead><tr><th>Nombre</th><th>Usuario</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {d.personal.map((u) => (
              <tr key={u.id} style={u.activo ? null : { opacity: 0.55 }}>
                <td>{u.nombre}</td>
                <td className="muted" style={{ fontSize: 12 }}>{u.numero_empleado}{u.con_password ? ' · también con contraseña' : ''}</td>
                <td>{u.activo ? <span className="pill validado">En la lista</span> : <span className="pill borrador">Inactivo</span>}</td>
                <td style={{ textAlign: 'right' }}>
                  <button className="btn btn-sm" disabled={ocupado} onClick={() => hacer(() => api(`/admin/caseta/personal/${u.id}`, { method: 'PUT', body: { activo: !u.activo } }))}>
                    {u.activo ? 'Desactivar' : 'Activar'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted" style={{ fontSize: 13 }}>Aún no hay personal de caseta en esta sede.</p>}

      <h4 className="fila" style={{ gap: 8, margin: '20px 0 6px' }}><Smartphone size={16} /> Dispositivos autorizados</h4>
      <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>
        Da de alta el dispositivo y captura el código en la pantalla de inicio de la app de Caseta en ese teléfono o tablet
        (vale 15 minutos y un solo uso). Si el dispositivo se pierde o se cambia, revócalo.
      </p>
      <form className="fila" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={agregarDisp}>
        <input style={{ flex: '1 1 260px' }} value={dispNombre} onChange={(e) => setDispNombre(e.target.value)} placeholder="Nombre del dispositivo (p. ej. Tablet caseta principal)" minLength={2} required />
        <button className="btn btn-primary" disabled={ocupado || dispNombre.trim().length < 2}><Plus size={16} /> Autorizar dispositivo</button>
      </form>
      {codigo && (
        <div className="alerta ok" style={{ marginTop: 10 }}>
          Código para <b>{nombreDisp(codigo.para)}</b>:{' '}
          <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: 3, fontFamily: 'monospace' }}>{codigo.codigo}</span>
          <div style={{ fontSize: 12, marginTop: 4 }}>Captúralo en la app de Caseta de ese dispositivo en los próximos 15 minutos. No se volverá a mostrar.</div>
        </div>
      )}
      {d.dispositivos.length > 0 && (
        <table className="tabla" style={{ marginTop: 8 }}>
          <thead><tr><th>Dispositivo</th><th>Estado</th><th>Último uso</th><th /></tr></thead>
          <tbody>
            {d.dispositivos.map((x) => (
              <tr key={x.id}>
                <td>{x.nombre}</td>
                <td>{x.activado ? <span className="pill validado">Activo desde {fecha(x.activado)}</span>
                  : x.codigo_vigente ? <span className="pill solicitado">Esperando código</span>
                    : <span className="pill borrador">Código vencido</span>}</td>
                <td className="muted" style={{ fontSize: 12 }}>{fecha(x.ultimo_uso)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button className="btn btn-sm" disabled={ocupado} title="Genera un código nuevo para activar (o volver a activar) este dispositivo"
                    onClick={() => hacer(() => api(`/admin/caseta/dispositivos/${x.id}/codigo`, { method: 'POST' }))}><KeyRound size={14} /> Código</button>{' '}
                  <button className="btn btn-sm" disabled={ocupado}
                    onClick={async () => await confirmar(`¿Revocar «${x.nombre}»? Dejará de mostrar la lista y se cerrarán las sesiones abiertas en él.`, { peligro: true })
                      && hacer(() => api(`/admin/caseta/dispositivos/${x.id}`, { method: 'DELETE' }))}><ShieldOff size={14} /> Revocar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error && <div className="alerta error" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  )
}
