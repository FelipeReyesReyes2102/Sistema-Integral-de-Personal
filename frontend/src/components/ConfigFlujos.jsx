import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, GitBranch, Lock, Pencil, Plus, Save, Trash2, X } from 'lucide-react'
import { api } from '../api'
import { confirmar } from './Dialogos'

const APROBADORES = {
  jefe: 'Jefe directo', jefe_del_jefe: 'Jefe del jefe', gh: 'GH de la sede', gh_elegido: 'GH que elige el empleado',
  ti: 'TI', usuario: 'Persona específica',
}
// «GH que elige el empleado» solo existe en el flujo de las excepciones de vacaciones
const opcionesDe = (proceso) => Object.entries(APROBADORES).filter(([k]) => k !== 'gh_elegido' || proceso === 'vacaciones_excepcion')
const PASO_NUEVO = { aprobador: 'jefe', usuario_id: '', teams: true, si_falta: 'omitir' }

/** Cadenas de aprobación de la sede: las de cada proceso (se editan, no se apagan) y las que se asignan a tipos de permiso. */
export default function ConfigFlujos() {
  const [flujos, setFlujos] = useState(null)
  const [personas, setPersonas] = useState([])
  const [edicion, setEdicion] = useState(null)
  const [msg, setMsg] = useState(null)

  const [tipos, setTipos] = useState([])
  const cargar = () => {
    api('/flujos').then(setFlujos).catch((e) => setMsg({ ok: false, t: e.message }))
    api('/tipos-permiso').then((l) => setTipos(l.filter((t) => t.clave !== 'home_office'))).catch(() => {})
  }
  useEffect(() => {
    cargar()
    api('/usuarios', { query: { activos: true, saldo: false } }).then(setPersonas).catch(() => {})
  }, [])
  if (!flujos) return <div className="card">{msg ? <div className="alerta error">{msg.t}</div> : 'Cargando…'}</div>

  const setPaso = (i, k) => (e) => {
    const valor = e.target.type === 'checkbox' ? e.target.checked : e.target.value
    setEdicion({ ...edicion, pasos: edicion.pasos.map((p, j) => (j === i ? { ...p, [k]: valor } : p)) })
  }
  const mover = (i, d) => {
    const pasos = [...edicion.pasos]
    ;[pasos[i], pasos[i + d]] = [pasos[i + d], pasos[i]]
    setEdicion({ ...edicion, pasos })
  }

  async function guardar() {
    setMsg(null)
    const body = {
      nombre: edicion.nombre.trim(), activo: edicion.proceso ? true : edicion.activo,
      tipos_ids: edicion.proceso ? null : edicion.tipos_ids || [],
      pasos: edicion.pasos.map((p) => ({ ...p, usuario_id: p.aprobador === 'usuario' && p.usuario_id ? Number(p.usuario_id) : null })),
    }
    try {
      if (edicion.id) await api(`/flujos/${edicion.id}`, { method: 'PUT', body })
      else await api('/flujos', { method: 'POST', body })
      setEdicion(null)
      setMsg({ ok: true, t: `Flujo "${body.nombre}" guardado. Aplica a las solicitudes que se envíen desde ahora.` })
      cargar()
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  async function borrar(f) {
    if (!await confirmar(`¿Eliminar el flujo "${f.nombre}"?`, { peligro: true })) return
    setMsg(null)
    try {
      await api(`/flujos/${f.id}`, { method: 'DELETE' })
      cargar()
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  const editar = (f) => setEdicion({ ...f, tipos_ids: f.tipos_ids || [], pasos: f.pasos.map((p) => ({ ...p, usuario_id: p.usuario_id ?? '' })) })
  const alternarTipo = (id) => setEdicion((e) => ({
    ...e, tipos_ids: e.tipos_ids.includes(id) ? e.tipos_ids.filter((x) => x !== id) : [...e.tipos_ids, id],
  }))

  return (
    <div className="card">
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><GitBranch size={18} /> Flujos de aprobación</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Cada proceso tiene su flujo: se edita, pero no se desactiva ni se borra. También puedes armar flujos (p. ej. <b>Jefe → TI → GH</b>)
        y ligarlos a los tipos de permiso que quieras. Al aprobar un paso se activa el siguiente y la solicitud queda autorizada
        hasta que aprueba el último; un rechazo la termina. El paso <b>Jefe directo</b> respeta al sustituto que elija el empleado.
      </p>
      {!edicion && (
        <div className="tabla-wrap">
          <table className="tabla">
            <thead><tr><th>Proceso</th><th>Flujo</th><th>Pasos</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {flujos.map((f) => (
                <tr key={f.id} className={f.proceso ? 'flujo-proceso' : ''} style={{ opacity: f.activo ? 1 : 0.5 }}>
                  <td className="flujo-que">
                    {f.proceso
                      ? <><b>{f.proceso_nombre}</b><small>{f.proceso_descripcion}</small></>
                      : f.tipos.length
                        ? <><b>{f.tipos.join(', ')}</b><small>Tipo de permiso</small></>
                        : <span className="muted">Sin asignar</span>}
                  </td>
                  <td>{f.nombre}</td>
                  <td>{f.resumen}</td>
                  <td>{f.proceso
                    ? <span className="chip-sistema" title="Es el flujo de un proceso: se edita, pero no se desactiva ni se borra"><Lock size={12} /> Siempre activo</span>
                    : f.activo ? 'Activo' : 'Inactivo'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="icon-btn" title="Editar" onClick={() => editar(f)}><Pencil size={14} /></button>
                    {!f.proceso && <>{' '}<button className="icon-btn rojo" title="Eliminar" onClick={() => borrar(f)}><Trash2 size={14} /></button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!edicion && <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setEdicion({ nombre: '', activo: true, tipos_ids: [], pasos: [{ ...PASO_NUEVO }] })}><Plus size={14} /> Agregar flujo</button>}

      {edicion && (
        <div className="flujo-edicion">
          <div className="pol-grid">
            <label className="campo">Nombre del flujo
              <input value={edicion.nombre} onChange={(e) => setEdicion({ ...edicion, nombre: e.target.value })} placeholder="Ej. Jefe → TI → GH" />
            </label>
            {edicion.proceso ? (
              <div className="campo">
                <span>Proceso</span>
                <div className="flujo-que"><b>{edicion.proceso_nombre}</b><small>Siempre activo: se edita, pero no se desactiva ni se borra</small></div>
              </div>
            ) : (
              <div className="campo">
                <span>Estado</span>
                <label className="checkbox"><input type="checkbox" checked={edicion.activo} onChange={(e) => setEdicion({ ...edicion, activo: e.target.checked })} /> Activo (si no, los tipos que lo usan siguen la regla de la sede)</label>
              </div>
            )}
          </div>
          {!edicion.proceso && (
            <div className="campo flujo-tipos">
              <span>Tipos de permiso que usan este flujo</span>
              <div className="flujo-tipos-lista">
                {tipos.map((t) => {
                  const elegido = edicion.tipos_ids.includes(t.id)
                  const otro = !elegido && t.flujo_id && t.flujo_id !== edicion.id ? t.flujo_nombre : null
                  return (
                    <button key={t.id} type="button" className={`flujo-tipo ${elegido ? 'elegido' : ''}`} onClick={() => alternarTipo(t.id)}
                      title={otro ? `Ahora usa «${otro}»; al elegirlo pasa a este flujo` : undefined}>
                      <span className="flujo-tipo-color" style={{ background: t.color }} />
                      {t.nombre}{otro && <small> · ahora: {otro}</small>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div className="tabla-wrap" style={{ marginTop: 10 }}>
            <table className="tabla">
              <thead><tr><th>Paso</th><th>Quién aprueba</th><th>Aprobar en Teams</th><th /></tr></thead>
              <tbody>
                {edicion.pasos.map((p, i) => (
                  <tr key={i} className="fila-edicion">
                    <td><b>{i + 1}</b></td>
                    <td>
                      <select value={p.aprobador} onChange={setPaso(i, 'aprobador')}>
                        {opcionesDe(edicion.proceso).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      {p.aprobador === 'usuario' && (
                        <select value={p.usuario_id} onChange={setPaso(i, 'usuario_id')} style={{ marginTop: 4 }}>
                          <option value="">— Elige a la persona —</option>
                          {personas.map((u) => <option key={u.id} value={u.id}>{u.nombre}{u.puesto ? ` · ${u.puesto}` : ''}</option>)}
                        </select>
                      )}
                    </td>
                    <td><label className="checkbox"><input type="checkbox" checked={p.teams} onChange={setPaso(i, 'teams')} /> Sí</label></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="icon-btn plain" title="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp size={14} /></button>{' '}
                      <button className="icon-btn plain" title="Bajar" disabled={i === edicion.pasos.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={14} /></button>{' '}
                      {edicion.pasos.length > 1 && (  // un flujo siempre tiene al menos una etapa
                        <button className="icon-btn rojo" title="Quitar etapa"
                          onClick={() => setEdicion({ ...edicion, pasos: edicion.pasos.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 11, margin: '6px 0' }}>
            Cada paso marcado con Teams genera su propia tarjeta al activarse (en GH o TI, para todos sus integrantes; responde el
            primero). Con aprobación por lista de SharePoint, el flujo debe dispararse también al modificarse el elemento.
          </p>
          <div className="fila" style={{ gap: 8, marginTop: 8 }}>
            {edicion.pasos.length < 8 && <button className="btn btn-sm" onClick={() => setEdicion({ ...edicion, pasos: [...edicion.pasos, { ...PASO_NUEVO, aprobador: 'gh' }] })}><Plus size={14} /> Agregar paso</button>}
            <div className="espacio" />
            <button className="btn btn-sm" onClick={() => setEdicion(null)}><X size={14} /> Cancelar</button>
            <button className="btn btn-primary btn-sm" onClick={guardar}
              disabled={edicion.nombre.trim().length < 2 || edicion.pasos.some((p) => p.aprobador === 'usuario' && !p.usuario_id)}><Save size={14} /> Guardar flujo</button>
          </div>
        </div>
      )}
      {msg && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}
    </div>
  )
}
