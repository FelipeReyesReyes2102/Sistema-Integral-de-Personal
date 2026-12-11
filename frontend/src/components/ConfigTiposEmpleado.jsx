import { useEffect, useState } from 'react'
import { Building, Factory, Pencil, Plus, Trash2, UserRoundCog } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { puede } from '../utils'
import Modal from './Modal'
import SedeActual from './SedeActual'
import { confirmar } from './Dialogos'

const VACIO = { nombre: '', descripcion: '', operativo: null, activo: true }

/** Política de conversión por horas del tipo, en una línea. */
const politicaTexto = (p) => {
  if (!p) return '—'
  if (!p.activa) return 'Saldo en días'
  return `Saldo en horas · ${p.horas_por_dia} h por día${p.por_horas ? ` · por horas desde ${p.minimo_horas} h` : ''}`
}

/** Catálogo de tipos de empleado de la sede (Administrativo, Operaciones…). La jornada sale de su turno. */
export default function ConfigTiposEmpleado() {
  const { user } = useAuth()
  const puedeEditar = puede(user, 'configuracion.tipos_empleado')
  const [lista, setLista] = useState(null)
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState(null)

  const cargar = () => api('/tipos-empleado').then(setLista).catch((e) => setMsg({ ok: false, t: e.message }))
  useEffect(() => { cargar() }, [])

  async function guardar() {
    setError('')
    if (form.nombre.trim().length < 2) return setError('Escribe el nombre del tipo de empleado.')
    if (form.operativo === null) return setError('Indica si va en grupos y Rol de turnos.')
    const body = { nombre: form.nombre.trim(), descripcion: form.descripcion, operativo: form.operativo, activo: form.activo }
    try {
      await api(form.id ? `/tipos-empleado/${form.id}` : '/tipos-empleado', { method: form.id ? 'PUT' : 'POST', body })
      setForm(null)
      setMsg({ ok: true, t: form.id ? `Se guardó «${body.nombre}».` : `Se agregó «${body.nombre}». Su política de horas está en Política.` })
      cargar()
    } catch (e) {
      setError(e.message)
    }
  }

  async function borrar(t) {
    if (!await confirmar(`¿Eliminar el tipo de empleado «${t.nombre}»?`, { peligro: true })) return
    setMsg(null)
    try {
      await api(`/tipos-empleado/${t.id}`, { method: 'DELETE' })
      setMsg({ ok: true, t: `Se eliminó «${t.nombre}».` })
      cargar()
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  if (!lista) return <div className="card">{msg ? <div className="alerta error">{msg.t}</div> : 'Cargando…'}</div>

  return (
    <>
      <SedeActual que="Los tipos de empleado nuevos" />
      <div className="card" style={{ maxWidth: 860 }}>
        <div className="fila" style={{ marginBottom: 6 }}>
          <h3 className="fila" style={{ gap: 8 }}><UserRoundCog size={18} /> Tipos de empleado</h3>
          <div className="espacio" />
          {puedeEditar && (
            <button className="btn btn-primary btn-sm" onClick={() => { setError(''); setForm(VACIO) }}><Plus size={14} /> Nuevo tipo</button>
          )}
        </div>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Se elige en la ficha y en el alta del empleado. Las horas por día y por semana salen de su turno.
        </p>
        <div className="tabla-wrap">
          <table className="tabla">
            <thead><tr><th>Tipo</th><th>Turnos y grupos</th><th>Empleados</th><th>Política de horas</th>{puedeEditar && <th />}</tr></thead>
            <tbody>
              {lista.map((t) => (
                <tr key={t.id} style={{ opacity: t.activo ? 1 : 0.55 }}>
                  <td>
                    <b>{t.nombre}</b>{!t.activo && <span className="turno-tipo" style={{ marginLeft: 6 }}>Inactivo</span>}
                    {t.descripcion && <div className="muted" style={{ fontSize: 12 }}>{t.descripcion}</div>}
                  </td>
                  <td>{t.operativo
                    ? <span className="turno-tipo">Cualquier turno · en grupos</span>
                    : <span className="turno-tipo fijo">Turno fijo</span>}</td>
                  <td>{t.empleados}</td>
                  <td style={{ fontSize: 12.5 }}>{politicaTexto(t.politica_horas)}</td>
                  {puedeEditar && (
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="icon-btn" title="Editar" onClick={() => { setError(''); setForm({ ...t, descripcion: t.descripcion || '' }) }}><Pencil size={14} /></button>
                      {!t.base && t.empleados === 0 && (
                        <button className="icon-btn rojo" title="Eliminar" onClick={() => borrar(t)}><Trash2 size={14} /></button>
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

      {form && (
        <Modal titulo={form.id ? 'Editar tipo de empleado' : 'Nuevo tipo de empleado'} onClose={() => setForm(null)}
          pie={<>
            <button className="btn" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn btn-primary" onClick={guardar}>Guardar</button>
          </>}>
          <div className="form-grid">
            <label className="campo">Nombre<input value={form.nombre} maxLength={80} onChange={set('nombre')} placeholder="p. ej. Mantenimiento" /></label>
            <label className="campo full">Descripción<input value={form.descripcion || ''} maxLength={255} onChange={set('descripcion')} /></label>
            <div className="turno-tipos full" style={{ margin: '4px 0' }}>
              <div className="turno-tipos-q">¿Va en grupos y Rol de turnos?{form.base && ' (tipo base: no se cambia)'}</div>
              {[[true, Factory, 'Sí, personal de planta', 'Puede tener cualquier turno activo; su turno y días se asignan en Rol de turnos.'],
                [false, Building, 'No, turno fijo', 'Trabaja en un turno fijo, como Oficina; no va en grupos.']].map(([v, Icono, titulo, texto]) => (
                <button key={String(v)} type="button" disabled={form.base && form.operativo !== v}
                  className={`turno-tipo-op ${form.operativo === v ? 'on' : ''}`} onClick={() => setForm({ ...form, operativo: v })}>
                  <Icono size={18} /><span><b>{titulo}</b><small>{texto}</small></span>
                </button>
              ))}
            </div>
            {!form.base && <label className="checkbox"><input type="checkbox" checked={form.activo} onChange={set('activo')} /> Activo</label>}
            {error && <div className="full alerta error">{error}</div>}
          </div>
        </Modal>
      )}
    </>
  )
}
