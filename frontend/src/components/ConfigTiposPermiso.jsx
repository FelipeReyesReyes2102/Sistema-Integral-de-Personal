import { useEffect, useState } from 'react'
import { CalendarRange, Clock, GitBranch, Gauge, ListChecks, Plus, Save, Trash2, X } from 'lucide-react'
import { api } from '../api'
import { textoLimite } from '../utils'
import { confirmar } from './Dialogos'

const NUEVO = {
  nombre: '', modalidad: 'horas', pide_nomina: true, limite_cantidad: '', limite_unidad: 'dias', limite_periodo: '',
  max_dias_solicitud: '', color: '#6d4c41', activo: true, flujo_id: '',
}
const PERIODOS = { '': 'Sin límite de periodo (en total)', mes: 'Por mes', anio: 'Por año' }

/** Tipos de permiso de la sede: los 4 base (se activan o desactivan) y los que agregue GH, con su límite. */
export default function ConfigTiposPermiso() {
  const [tipos, setTipos] = useState(null)
  const [edicion, setEdicion] = useState(null)
  const [msg, setMsg] = useState(null)
  const [flujos, setFlujos] = useState([])

  const cargar = () => api('/tipos-permiso').then(setTipos).catch((e) => setMsg({ ok: false, t: e.message }))
  useEffect(() => { cargar(); api('/flujos').then(setFlujos).catch(() => {}) }, [])
  // El panel flotante se cierra con Esc
  useEffect(() => {
    if (!edicion) return undefined
    const tecla = (ev) => { if (ev.key === 'Escape') setEdicion(null) }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [!!edicion])
  if (!tipos) return <div className="card" style={{ marginTop: 24 }}>{msg ? <div className="alerta error">{msg.t}</div> : 'Cargando…'}</div>

  const setE = (k) => (e) => setEdicion({ ...edicion, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const conLimite = edicion && edicion.limite_cantidad !== '' && edicion.limite_cantidad !== null

  const aviso = (t) => {
    setMsg(t)
    cargar()
    window.dispatchEvent(new Event('politica:refrescar'))
  }

  async function guardar() {
    setMsg(null)
    const e = edicion
    const body = {
      nombre: e.nombre.trim(), modalidad: e.modalidad, pide_nomina: e.modalidad === 'horas' && e.pide_nomina, color: e.color,
      activo: e.activo,
      limite_cantidad: conLimite ? Number(e.limite_cantidad) : null,
      limite_unidad: e.modalidad === 'dias' ? 'dias' : e.limite_unidad,
      limite_periodo: e.limite_periodo || null,
      max_dias_solicitud: e.modalidad === 'dias' && e.max_dias_solicitud ? Number(e.max_dias_solicitud) : null,
      flujo_id: e.flujo_id ? Number(e.flujo_id) : null,
    }
    try {
      if (e.id) await api(`/tipos-permiso/${e.id}`, { method: 'PUT', body })
      else await api('/tipos-permiso', { method: 'POST', body })
      setEdicion(null)
      aviso({ ok: true, t: `Tipo de permiso «${body.nombre}» guardado.` })
    } catch (err) {
      setMsg({ ok: false, t: err.message })
    }
  }

  async function borrar(t) {
    if (!await confirmar(`¿Eliminar el tipo de permiso "${t.nombre}"?`, { peligro: true })) return
    setMsg(null)
    try {
      await api(`/tipos-permiso/${t.id}`, { method: 'DELETE' })
      setEdicion(null)
      aviso({ ok: true, t: `Tipo «${t.nombre}» eliminado.` })
    } catch (err) {
      setMsg({ ok: false, t: err.message })
    }
  }

  const editar = (t) => setEdicion({
    ...t, limite_cantidad: t.limite_cantidad ?? '', limite_periodo: t.limite_periodo || '', max_dias_solicitud: t.max_dias_solicitud ?? '',
    flujo_id: t.flujo_id ?? '',
  })

  const activos = tipos.filter((t) => t.activo).length
  return (
    <div className="card tpl">
      <div className="tpl-cab">
        <div>
          <h3 className="fila" style={{ gap: 8, margin: 0 }}><ListChecks size={18} /> Tipos de permiso</h3>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            {activos} de {tipos.length} activos. Elige uno para ver y cambiar cómo se pide, su límite y quién lo aprueba.
          </p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => { setMsg(null); setEdicion({ ...NUEVO }) }}><Plus size={14} /> Agregar tipo de permiso</button>
      </div>

      <div className="tpl-lista">
        {tipos.map((t) => (
          <button key={t.id} type="button" className={`tpl-tarjeta ${edicion?.id === t.id ? 'elegida' : ''} ${t.activo ? '' : 'inactiva'}`}
            onClick={() => { setMsg(null); editar(t) }}>
            <span className="tpl-color" style={{ background: t.color }} />
            <span className="tpl-info">
              <span className="tpl-nombre">
                <b>{t.nombre}</b>
                <span className={`pill ${t.activo ? 'validado' : 'borrador'}`}>{t.activo ? 'Activo' : 'Inactivo'}</span>
              </span>
              <span className="tpl-datos">
                <span>{t.modalidad === 'dias' ? <CalendarRange size={12} /> : <Clock size={12} />} {t.modalidad === 'dias' ? 'Por días' : 'Por horas'}</span>
                <span><Gauge size={12} /> {textoLimite(t)}</span>
                <span><GitBranch size={12} /> {t.flujo_nombre || 'Como la sede'}</span>
              </span>
              <small className="muted">
                {t.base ? 'Tipo base' : 'Agregado por GH'}{t.en_uso > 0 ? ` · ${t.en_uso} ${t.en_uso === 1 ? 'solicitud' : 'solicitudes'}` : ''}
              </small>
            </span>
          </button>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>
        Los tipos base no se eliminan: desactívalos si la sede no los usa. Un tipo con solicitudes registradas solo se puede desactivar.
      </p>
      {msg && !edicion && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}

      {edicion && (
        <>
          <div className="tpd-velo" onClick={() => setEdicion(null)} aria-hidden="true" />
          <aside className="card tpd-panel" role="dialog" aria-label={edicion.id ? `Tipo de permiso ${edicion.nombre}` : 'Nuevo tipo de permiso'}>
            <button className="icon-btn plain emp-cerrar" onClick={() => setEdicion(null)} title="Cerrar (Esc)"><X size={16} /></button>
            <FormularioTipo edicion={edicion} setE={setE} conLimite={conLimite} flujos={flujos}
              onGuardar={guardar} onCancelar={() => setEdicion(null)}
              onBorrar={edicion.id && !edicion.base ? () => borrar(edicion) : null} />
            {msg && !msg.ok && <div className="alerta error">{msg.t}</div>}
          </aside>
        </>
      )}
    </div>
  )
}

/** Formulario para crear o editar un tipo de permiso, con cada dato explicado y un resumen de cómo quedará. */
function FormularioTipo({ edicion: e, setE, conLimite, flujos, onGuardar, onCancelar, onBorrar }) {
  const porDias = e.modalidad === 'dias'
  const flujo = flujos.find((f) => String(f.id) === String(e.flujo_id))
  const limite = textoLimite({ ...e, limite_cantidad: conLimite ? Number(e.limite_cantidad) : null,
    limite_unidad: porDias ? 'dias' : e.limite_unidad })
  return (
    <div className="tp-form">
      <div className="tp-form-cab">
        <span className="tpl-color grande" style={{ background: e.color }} />
        <div>
          <h4>{e.id ? e.nombre : 'Nuevo tipo de permiso'}</h4>
          <span className="muted" style={{ fontSize: 12 }}>
            {e.base ? 'Tipo base: el nombre y la forma de pedirse no cambian.' : e.id ? 'Agregado por GH' : 'Llena los datos y revisa el resumen al final.'}
          </span>
        </div>
      </div>

      <div className="tp-seccion">
        <h5>1. Datos generales</h5>
        <div className="pol-grid">
          <label className="campo">Nombre del permiso
            <span className="tp-nombre">
              <input type="color" value={e.color} onChange={setE('color')} title="Color en el calendario" className="tp-color" />
              <input value={e.nombre} onChange={setE('nombre')} placeholder="Ej. Día de cumpleaños" disabled={e.base} autoFocus={!e.id} />
            </span>
            <span className="muted" style={{ fontSize: 11 }}>El color identifica el permiso en el calendario.</span>
          </label>
          <div className="campo">
            <span>Estado</span>
            <label className="checkbox"><input type="checkbox" checked={e.activo} onChange={setE('activo')} /> Activo: los empleados lo pueden solicitar</label>
          </div>
        </div>
      </div>

      <div className="tp-seccion">
        <h5>2. Cómo se solicita</h5>
        <div className="tp-opciones">
          {[['horas', 'Por horas', 'Un solo día, con hora de inicio y de fin (p. ej. salida temprana).'],
            ['dias', 'Por días', 'Un rango de fechas completo (p. ej. home office, día de cumpleaños).']].map(([k, t, d]) => (
            <label key={k} className={`tp-opcion ${e.modalidad === k ? 'activa' : ''} ${e.base ? 'bloqueada' : ''}`}>
              <input type="radio" name="modalidad" value={k} checked={e.modalidad === k} onChange={setE('modalidad')} disabled={e.base} />
              <span><b>{t}</b><span className="muted">{d}</span></span>
            </label>
          ))}
        </div>
        <div className="pol-grid" style={{ marginTop: 10 }}>
          {porDias ? (
            <label className="campo">Máximo de días por solicitud
              <input type="number" min={1} max={365} value={e.max_dias_solicitud} onChange={setE('max_dias_solicitud')} placeholder="31" />
              <span className="muted" style={{ fontSize: 11 }}>Días naturales que puede abarcar una sola solicitud (vacío = 31).</span>
            </label>
          ) : (
            <div className="campo">
              <span>Tiempo en nómina</span>
              <label className="checkbox"><input type="checkbox" checked={e.pide_nomina} onChange={setE('pide_nomina')} /> Pedir al empleado si es con goce, sin goce o reposición</label>
            </div>
          )}
        </div>
      </div>

      <div className="tp-seccion">
        <h5>3. Límite de uso</h5>
        <div className="tp-limite">
          <label className="campo">Cantidad
            <input type="number" min={0.5} step={0.5} value={e.limite_cantidad} onChange={setE('limite_cantidad')} placeholder="Sin límite" />
          </label>
          <label className="campo">Unidad
            {porDias ? <input value="día(s) laborales" disabled /> : (
              <select value={e.limite_unidad} onChange={setE('limite_unidad')}>
                <option value="dias">permisos (cada solicitud cuenta uno)</option>
                <option value="horas">horas</option>
              </select>
            )}
          </label>
          <label className="campo">Periodo
            <select value={e.limite_periodo} onChange={setE('limite_periodo')} disabled={!conLimite}>
              {Object.entries(PERIODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <span className="muted" style={{ fontSize: 11 }}>Deja la cantidad vacía si no hay límite.</span>
      </div>

      <div className="tp-seccion">
        <h5>4. Aprobación</h5>
        <div className="pol-grid">
          {e.flujo_proceso ? (
            <div className="campo">Flujo de aprobación
              <input value={e.flujo_nombre || ''} disabled />
              <span className="muted" style={{ fontSize: 11 }}>Es el flujo de su proceso: se edita en la pestaña Flujos de aprobación.</span>
            </div>
          ) : (
            <label className="campo">Flujo de aprobación
              <select value={e.flujo_id} onChange={setE('flujo_id')}>
                <option value="">Como la sede (jefe, o jefe y después GH)</option>
                {flujos.filter((f) => !f.proceso).map((f) => <option key={f.id} value={f.id}>{f.nombre}{f.activo ? '' : ' (inactivo)'}</option>)}
              </select>
              <span className="muted" style={{ fontSize: 11 }}>
                {flujo ? `Pasos: ${flujo.resumen}` : 'Las cadenas se arman en la pestaña Flujos de aprobación.'}
              </span>
            </label>
          )}
        </div>
      </div>

      <div className="tp-resumen">
        <b>Así quedará:</b> {e.nombre.trim() || 'Sin nombre'} · {porDias ? `por días (máx. ${e.max_dias_solicitud || 31} por solicitud)` : 'por horas'}
        {' '}· límite: {limite.toLowerCase()} · aprobación: {flujo ? flujo.nombre : 'como la sede'}{e.activo ? '' : ' · inactivo'}
      </div>

      <div className="fila tp-acciones">
        {onBorrar && (
          <button className="btn btn-sm tp-borrar" onClick={onBorrar} disabled={e.en_uso > 0}
            title={e.en_uso > 0 ? 'Tiene solicitudes registradas: solo se puede desactivar' : 'Eliminar este tipo de permiso'}>
            <Trash2 size={14} /> Eliminar
          </button>
        )}
        <div className="espacio" />
        <button className="btn btn-sm" onClick={onCancelar}><X size={14} /> Cancelar</button>
        <button className="btn btn-primary btn-sm" onClick={onGuardar} disabled={e.nombre.trim().length < 2}>
          <Save size={14} /> {e.id ? 'Guardar cambios' : 'Crear tipo de permiso'}
        </button>
      </div>
    </div>
  )
}
