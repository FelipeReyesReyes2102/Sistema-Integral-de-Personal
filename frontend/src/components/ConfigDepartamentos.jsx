import { useEffect, useState } from 'react'
import { Building2, Check, Eye, EyeOff, Pencil, Plus, Trash2, X } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { puede } from '../utils'
import { confirmar } from './Dialogos'

/** Catálogo de departamentos (común a todas las sedes): se usa en los empleados y en los permisos. */
export default function ConfigDepartamentos() {
  const { user } = useAuth()
  const puedeEditar = puede(user, 'configuracion.departamentos')
  const [lista, setLista] = useState(null)
  const [nuevo, setNuevo] = useState('')
  const [edicion, setEdicion] = useState(null) // { id, nombre }
  const [msg, setMsg] = useState(null)

  const cargar = () => api('/departamentos/catalogo').then(setLista).catch((e) => setMsg({ ok: false, t: e.message }))
  useEffect(() => { cargar() }, [])

  async function hacer(fn, ok) {
    setMsg(null)
    try {
      await fn()
      await cargar()
      if (ok) setMsg({ ok: true, t: ok })
      return true
    } catch (e) {
      setMsg({ ok: false, t: e.message })
      return false
    }
  }

  async function agregar(e) {
    e.preventDefault()
    const nombre = nuevo.trim()
    if (!nombre) return
    if (await hacer(() => api('/departamentos', { method: 'POST', body: { nombre } }), `Se agregó «${nombre}».`)) setNuevo('')
  }

  async function renombrar() {
    const d = lista.find((x) => x.id === edicion.id)
    const nombre = edicion.nombre.trim()
    if (!nombre || nombre === d.nombre) return setEdicion(null)
    const usado = d.empleados + d.permisos > 0 || d.areas?.length ? ' Los empleados, permisos y áreas que lo tienen pasan al nombre nuevo.' : ''
    if (await hacer(() => api(`/departamentos/${d.id}`, { method: 'PUT', body: { nombre, activo: d.activo } }), `«${d.nombre}» ahora se llama «${nombre}».${usado}`)) setEdicion(null)
  }

  const alternar = (d) => hacer(() => api(`/departamentos/${d.id}`, { method: 'PUT', body: { nombre: d.nombre, activo: !d.activo } }),
    d.activo ? `«${d.nombre}» ya no se ofrece en los formularios; quien ya lo tiene lo conserva.` : `«${d.nombre}» se vuelve a ofrecer.`)

  async function borrar(d) {
    if (!await confirmar(`¿Eliminar el departamento «${d.nombre}»?`, { peligro: true })) return
    hacer(() => api(`/departamentos/${d.id}`, { method: 'DELETE' }), `Se eliminó «${d.nombre}».`)
  }

  if (!lista) return <div className="card">{msg ? <div className="alerta error">{msg.t}</div> : 'Cargando…'}</div>

  return (
    <div className="card" style={{ maxWidth: 760 }}>
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><Building2 size={18} /> Departamentos</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Catálogo común a todas las sedes: se elige en el alta de empleados y en los permisos. Un departamento que ya
        tiene empleados o permisos no se elimina; se desactiva para que ya no se ofrezca.
      </p>
      {puedeEditar && (
        <form className="fila deptos-nuevo" onSubmit={agregar}>
          <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Nuevo departamento, p. ej. Mantenimiento" maxLength={120} />
          <button className="btn btn-primary btn-sm" disabled={!nuevo.trim()}><Plus size={14} /> Agregar</button>
        </form>
      )}
      <div className="tabla-wrap">
        <table className="tabla deptos">
          <thead><tr><th>Departamento</th><th>Empleados</th><th>Permisos</th><th>Área</th><th>Estado</th>{puedeEditar && <th />}</tr></thead>
          <tbody>
            {lista.map((d) => (
              <tr key={d.id} style={{ opacity: d.activo ? 1 : 0.55 }}>
                <td>
                  {edicion?.id === d.id ? (
                    <div className="fila" style={{ gap: 6 }}>
                      <input autoFocus value={edicion.nombre} maxLength={120} onChange={(e) => setEdicion({ ...edicion, nombre: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') renombrar(); if (e.key === 'Escape') setEdicion(null) }} />
                      <button className="icon-btn" title="Guardar" onClick={renombrar}><Check size={14} /></button>
                      <button className="icon-btn plain" title="Cancelar" onClick={() => setEdicion(null)}><X size={14} /></button>
                    </div>
                  ) : <b>{d.nombre}</b>}
                </td>
                <td>{d.empleados}</td>
                <td>{d.permisos}</td>
                <td className="deptos-area">{d.areas?.length ? d.areas.join(', ') : <span className="muted">—</span>}</td>
                <td><span className={`pill ${d.activo ? 'validado' : 'borrador'}`}>{d.activo ? 'Activo' : 'Desactivado'}</span></td>
                {puedeEditar && (
                  <td className="deptos-acciones">
                    <button className="icon-btn" title="Cambiar nombre" onClick={() => setEdicion({ id: d.id, nombre: d.nombre })}><Pencil size={14} /></button>
                    <button className="icon-btn" title={d.activo ? 'Desactivar' : 'Activar'} onClick={() => alternar(d)}>
                      {d.activo ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    {d.empleados + d.permisos === 0 && !d.areas?.length && (
                      <button className="icon-btn rojo" title="Eliminar" onClick={() => borrar(d)}><Trash2 size={14} /></button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {msg && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}
    </div>
  )
}
