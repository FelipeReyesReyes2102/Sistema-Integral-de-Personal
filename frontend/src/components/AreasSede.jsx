import { useEffect, useState } from 'react'
import { ChevronRight, Pencil, Plus, Search, Trash2, UserMinus, Users } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import AreaIcono, { colorArea } from './AreaIcono'
import Avatar from './Avatar'
import FichaPersona from './FichaPersona'
import Modal from './Modal'
import SedeActual from './SedeActual'
import { confirmar, avisar } from './Dialogos'

/** Áreas de la sede (son departamentos del catálogo): solo su nombre; quién está en cada una y sus encargados se ven en Grupos. */
export default function AreasSede() {
  const { user } = useAuth()
  const variasSedes = (user?.sedes || []).length > 1
  const [areas, setAreas] = useState([])
  const [areaForm, setAreaForm] = useState(null) // {area?, depto, nuevo}
  const [detalle, setDetalle] = useState(null) // id del área cuyos integrantes se ven
  const [deptos, setDeptos] = useState([])
  const [error, setError] = useState('')
  const cargar = () => api('/areas').then(setAreas).catch(() => setAreas([]))
  useEffect(() => { cargar() }, [])

  // Las áreas son departamentos: se eligen del catálogo; uno nuevo se agrega también a Departamentos
  function abrirArea(a = null) {
    setError('')
    api('/departamentos').then(setDeptos).catch(() => setDeptos([]))
    setAreaForm({ area: a, depto: a?.nombre || '', nuevo: '' })
  }
  async function guardarArea() {
    const { area: a, depto, nuevo } = areaForm
    const nombre = (depto === '__nuevo' ? nuevo : depto).trim()
    if (!nombre || nombre === a?.nombre) return setAreaForm(null)
    try {
      if (a) await api(`/subgrupos/${a.id}`, { method: 'PUT', body: { nombre } })
      else await api('/areas', { method: 'POST', body: { nombre } })
      setAreaForm(null)
      cargar()
    } catch (e) {
      setError(e.message)
    }
  }
  async function borrarArea(a) {
    if (!await confirmar(`¿Eliminar el área ${a.nombre}? Sus ${a.total_miembros} integrante(s) conservan su grupo y quedan a cargo de los jefes de su grupo.`, { peligro: true })) return
    await api(`/subgrupos/${a.id}`, { method: 'DELETE' }).then(cargar).catch((e) => avisar(e.message, { tipo: 'error' }))
  }
  return (
    <>
      <SedeActual que="Las áreas nuevas" />
      <div className="fila" style={{ marginBottom: 14 }}>
        <div className="espacio" />
        <button className="btn btn-primary" onClick={() => abrirArea()}><Plus size={16} /> Nueva área</button>
      </div>
      <div className="areas-tarjetas">
        {areas.map((a) => {
          const grupos = gruposDe(a)
          return (
            <div key={a.id} className="card area-tarjeta" style={{ '--gc': colorArea(a.id) }}
              role="button" tabIndex={0} title="Ver sus integrantes" onClick={() => setDetalle(a.id)}
              onKeyDown={(e) => { if (e.key === 'Enter') setDetalle(a.id) }}>
              <div className="gc-cab">
                <span className="gc-ico"><AreaIcono id={a.id} nombre={a.nombre} size={18} /></span>
                <div className="gc-nombre">
                  <h3>{a.nombre}</h3>
                  {variasSedes && a.sede_nombre && <small>{a.sede_nombre}</small>}
                </div>
                <button className="icon-btn plain" title="Cambiar departamento" onClick={(e) => { e.stopPropagation(); abrirArea(a) }}><Pencil size={15} /></button>
                <button className="icon-btn plain rojo" title="Eliminar área" onClick={(e) => { e.stopPropagation(); borrarArea(a) }}><Trash2 size={15} /></button>
              </div>
              <div className="gc-cifras area-cifras">
                <div><b>{a.total_miembros}</b><small>{a.total_miembros === 1 ? 'integrante' : 'integrantes'}</small></div>
                <div><b>{grupos.filter((g) => g.id).length}</b><small>{grupos.filter((g) => g.id).length === 1 ? 'grupo' : 'grupos'}</small></div>
                <div><b>{encargados(a).length}</b><small>{encargados(a).length === 1 ? 'encargado' : 'encargados'}</small></div>
              </div>
              <div className="gc-barra" aria-hidden="true">
                {grupos.map((g) => <i key={g.nombre} style={{ flex: g.total, background: g.color }} />)}
              </div>
              <div className="gc-areas">
                {grupos.map((g) => <span key={g.nombre}><i style={{ background: g.color }} />{g.nombre} <b>{g.total}</b></span>)}
                {!grupos.length && <span className="muted">Sin integrantes</span>}
              </div>
              <div className="gc-pie">Ver integrantes <ChevronRight size={14} /></div>
            </div>
          )
        })}
        {!areas.length && <div className="muted">Todavía no hay áreas.</div>}
      </div>

      {detalle && areas.some((a) => a.id === detalle) && (
        <DetalleArea area={areas.find((a) => a.id === detalle)} variasSedes={variasSedes} onClose={() => setDetalle(null)} onCambio={cargar} />)}
      {areaForm && (() => {
        const sedeArea = areaForm.area?.sede_id
        const usadas = new Set(areas.filter((x) => x.id !== areaForm.area?.id && (!sedeArea || x.sede_id === sedeArea)).map((x) => x.nombre))
        const opciones = deptos.filter((d) => !usadas.has(d))
        if (areaForm.area && !opciones.includes(areaForm.area.nombre)) opciones.unshift(areaForm.area.nombre)
        const listo = areaForm.depto === '__nuevo' ? areaForm.nuevo.trim() : areaForm.depto
        return (
          <Modal titulo={areaForm.area ? `Área ${areaForm.area.nombre}` : 'Nueva área'}
            onClose={() => setAreaForm(null)}
            pie={<>
              <button className="btn" onClick={() => setAreaForm(null)}>Cancelar</button>
              <button className="btn btn-primary" disabled={!listo} onClick={guardarArea}>Guardar</button>
            </>}>
            <div className="form-grid">
              <label className="campo full">Departamento
                <select autoFocus value={areaForm.depto} onChange={(e) => setAreaForm({ ...areaForm, depto: e.target.value })}>
                  <option value="">Elige un departamento…</option>
                  {opciones.map((d) => <option key={d} value={d}>{d}</option>)}
                  <option value="__nuevo">Nuevo departamento…</option>
                </select>
              </label>
              {areaForm.depto === '__nuevo' && (
                <label className="campo full">Nombre del departamento
                  <input value={areaForm.nuevo} maxLength={80} placeholder="Ej. Pintura"
                    onChange={(e) => setAreaForm({ ...areaForm, nuevo: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter' && listo) guardarArea() }} />
                </label>
              )}
              {error && <div className="full alerta error">{error}</div>}
            </div>
          </Modal>
        )
      })()}
    </>
  )
}

const SIN_GRUPO = '#94a3b8'
// Integrantes del área por grupo, con el color de cada grupo (los que no tienen grupo, al final)
function gruposDe(a) {
  const color = new Map((a.jefes_por_grupo || []).map((g) => [g.grupo, { id: g.grupo_id, color: g.color }]))
  return Object.entries(a.por_grupo || {}).filter(([, n]) => n > 0)
    .map(([nombre, total]) => ({ nombre, total, id: color.get(nombre)?.id || null, color: color.get(nombre)?.color || SIN_GRUPO }))
}
// Encargados del área: el de cada grupo dentro del área (se asigna en el detalle del grupo)
function encargados(a) {
  const todos = new Map()
  for (const j of (a.jefes_por_grupo || []).flatMap((g) => g.jefes)) todos.set(j.id, j)
  return [...todos.values()]
}

/** Integrantes del área: cuántos hay de cada grupo, quién los atiende y la ficha de cada uno. */
function DetalleArea({ area, variasSedes, onClose, onCambio }) {
  const [gente, setGente] = useState(null)
  const [agregar, setAgregar] = useState(false)
  const [filtro, setFiltro] = useState(() => new Set())  // grupos elegidos ('' = sin grupo); ninguno: todos
  const [buscar, setBuscar] = useState('')
  const [ficha, setFicha] = useState(null)
  const cargarGente = () => api('/usuarios', { query: { activos: true, subgrupo_id: area.id, saldo: false } })
    .then((r) => setGente(r.filter((u) => u.subgrupo_id === area.id))).catch(() => setGente((g) => g || []))
  useEffect(() => { cargarGente() }, [area.id])
  // Quitar a alguien del área siempre se confirma; conserva su grupo
  async function quitar(u) {
    if (!await confirmar(`¿Quitar a ${u.nombre} del área ${area.nombre}? Conserva su grupo.`, { peligro: true, aceptar: 'Quitar' })) return
    try {
      await api(`/subgrupos/${area.id}/miembros/${u.id}`, { method: 'DELETE' })
      setGente((g) => (g || []).filter((x) => x.id !== u.id))
      onCambio()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }
  const integrantes = (gente || []).slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  const grupos = gruposDe(area)
  const delGrupo = new Map((area.jefes_por_grupo || []).map((g) => [g.grupo, g.jefes]))
  const claveDe = (u) => u.grupo_nombre || ''
  const cuenta = (nombre) => integrantes.filter((u) => claveDe(u) === (nombre === 'Sin grupo' ? '' : nombre)).length
  const claves = grupos.map((g) => (g.id ? g.nombre : ''))
  const todas = claves.length > 0 && claves.every((k) => filtro.has(k))
  const elegir = (k) => setFiltro((f) => { const n = new Set(f); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const q = buscar.trim().toLowerCase()
  const visibles = integrantes.filter((u) => (!filtro.size || filtro.has(claveDe(u)))
    && (!q || [u.nombre, u.numero_empleado, u.puesto].some((x) => (x || '').toLowerCase().includes(q))))
  const nombres = (js) => js.map((j) => j.nombre).join(', ')
  const color = colorArea(area.id)
  const jefes = encargados(area)

  return (
    <Modal ancho clase="gd-modal" titulo="Detalle del área" onClose={onClose}>
      <div className="gd-cab2" style={{ '--gc': color }}>
        <div className="gd-cab2-quien">
          <span className="gc-ico"><AreaIcono id={area.id} nombre={area.nombre} size={20} /></span>
          <div>
            <b>{area.nombre}</b>
            <small>{(variasSedes && area.sede_nombre) || 'Área de planta'}</small>
            <small className="ad-encargados">{jefes.length
              ? <><span>{jefes.length === 1 ? 'Encargado:' : 'Encargados:'}</span> <b>{nombres(jefes)}</b></>
              : <span>Sin encargado</span>}</small>
          </div>
        </div>
        <div className="gd-cab2-cifras">
          <div><b>{gente === null ? area.total_miembros : integrantes.length}</b><small>Integrantes</small></div>
          <div><b>{grupos.filter((g) => g.id).length}</b><small>Grupos</small></div>
          <div><b>{jefes.length}</b><small>{jefes.length === 1 ? 'Encargado' : 'Encargados'}</small></div>
          <div><b>{cuenta('Sin grupo')}</b><small>Sin grupo</small></div>
        </div>
      </div>

      {grupos.length > 0 && (<>
        <div className="gd-sec-tit"><span className="fila" style={{ gap: 6 }}><Users size={14} /> Por grupo</span></div>
        <div className="tabla-wrap">
          <table className="tabla gd-tabla gd-areas-tabla">
            <thead><tr>
              <th className="gd-sel"><input type="checkbox" checked={todas} onChange={() => setFiltro(todas ? new Set() : new Set(claves))}
                title="Elegir todos los grupos" aria-label="Elegir todos los grupos" /></th>
              <th className="gd-c-nom">Grupo</th><th className="num gd-c-num">Integrantes</th><th>Encargado</th></tr></thead>
            <tbody>
              {grupos.map((g) => {
                const k = g.id ? g.nombre : ''
                const js = delGrupo.get(g.nombre) || []
                return (
                  <tr key={g.nombre} className={`gd-fila-area ${filtro.has(k) ? 'elegida' : ''}`} onClick={() => elegir(k)}>
                    <td className="gd-sel"><input type="checkbox" checked={filtro.has(k)} readOnly aria-label={`Ver solo ${g.nombre}`} /></td>
                    <td><span className="fila" style={{ gap: 6 }}><i className="area-punto" style={{ background: g.color }} /><b className={g.id ? '' : 'muted'}>{g.nombre}</b></span></td>
                    <td className="num">{gente === null ? g.total : cuenta(g.nombre)}</td>
                    <td>{js.length ? nombres(js) : <span className="muted">{g.id ? 'Sin asignar' : '—'}</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </>)}

      <div className="gd-sec-tit fila">
        <span className="fila" style={{ gap: 6 }}><Users size={14} /> Integrantes{gente !== null && <span className="gd-cuenta">{filtro.size ? `${visibles.length} de ${integrantes.length}` : integrantes.length}</span>}</span>
        <div className="espacio" />
        {integrantes.length > 8 && (
          <label className="gd-buscar"><Search size={13} />
            <input placeholder="Buscar…" value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
        )}
      </div>
      {gente === null ? <div className="muted gd-vacio">Cargando…</div> : (
        <div className="tabla-wrap">
          <table className="tabla gd-tabla gd-emp-tabla">
            <thead><tr><th>Empleado</th><th className="gd-c-no">No.</th><th className="gd-c-area">Grupo</th>
              <th className="gd-th-agregar"><button type="button" className="gd-agregar" onClick={() => setAgregar(true)} title="Agrega personas al área"><Plus size={13} /> Agregar integrantes</button></th></tr></thead>
            <tbody>
              {visibles.map((u) => (
                <tr key={u.id} className="gd-fila-emp" onClick={() => setFicha(u)} title="Ver su ficha">
                  <td><div className="gd-persona"><Avatar usuario={u} tam={26} />
                    <span><b>{u.nombre}</b>{u.puesto && <small>{u.puesto}</small>}</span></div></td>
                  <td>{u.numero_empleado || '—'}</td>
                  <td>{u.grupo_nombre || <span className="muted">Sin grupo</span>}</td>
                  <td className="gd-editar">
                    <button className="icon-btn rojo" title={`Quitar a ${u.nombre} del área`} onClick={(e) => { e.stopPropagation(); quitar(u) }}><UserMinus size={14} /></button>
                  </td>
                </tr>
              ))}
              {integrantes.length === 0 && <tr><td colSpan={4} className="muted">Nadie integra esta área todavía.</td></tr>}
              {integrantes.length > 0 && visibles.length === 0 && (
                <tr><td colSpan={4} className="muted">{q ? `Nadie coincide con «${buscar}».` : 'Nadie en ese grupo.'}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
      {ficha && <FichaPersona persona={ficha} onClose={() => setFicha(null)} />}
      {agregar && <AgregarIntegrantes area={area} onClose={() => setAgregar(false)}
        onSaved={() => { setAgregar(false); cargarGente(); onCambio() }} />}
    </Modal>
  )
}

/** Agregar integrantes al área: personal de planta de la sede que no está en ella (conservan su grupo). */
function AgregarIntegrantes({ area, onClose, onSaved }) {
  const [empleados, setEmpleados] = useState(null)
  const [sel, setSel] = useState(() => new Set())
  const [buscar, setBuscar] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    api('/usuarios', { query: { rol: 'planta', activos: true, saldo: false } })
      .then((us) => setEmpleados(us.filter((u) => u.sede_id === area.sede_id && u.subgrupo_id !== area.id)
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))))
      .catch((e) => { setEmpleados([]); setError(e.message) })
  }, [area.id])
  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const q = buscar.trim().toLowerCase()
  const visibles = (empleados || []).filter((u) => !q || [u.nombre, u.numero_empleado, u.grupo_nombre, u.subgrupo_nombre]
    .some((x) => (x || '').toLowerCase().includes(q)))
  async function guardar() {
    const elegidos = (empleados || []).filter((u) => sel.has(u.id))
    const quienes = elegidos.length > 3 ? `${elegidos.length} personas` : elegidos.map((u) => u.nombre).join(', ')
    const cambian = elegidos.filter((u) => u.subgrupo_id).length
    const msg = `¿Agregar a ${quienes} al área ${area.nombre}?${cambian ? ` ${cambian === 1 ? 'Una ya tenía' : `${cambian} ya tenían`} otra área y se cambia${cambian === 1 ? '' : 'n'} a esta.` : ''}`
    if (!await confirmar(msg, { aceptar: 'Agregar' })) return
    try {
      await api(`/subgrupos/${area.id}/miembros/agregar`, { method: 'POST', body: { usuario_ids: [...sel] } })
      onSaved()
    } catch (e) {
      setError(e.message)
    }
  }
  return (
    <Modal ancho clase="ai-modal" titulo={`Agregar integrantes a ${area.nombre}`} onClose={onClose}
      pie={<><button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={!sel.size} onClick={guardar}>Agregar{sel.size ? ` (${sel.size})` : ''}</button></>}>
      <label className="gd-buscar ai-buscar"><Search size={13} />
        <input placeholder="Buscar por nombre, número, grupo o área…" value={buscar} onChange={(e) => setBuscar(e.target.value)} autoFocus /></label>
      <div className="tabla-wrap ai-lista">
        <table className="tabla gd-tabla">
          <thead><tr><th className="gd-sel" /><th>Empleado</th><th className="gd-c-no">No.</th><th>Grupo</th><th>Área actual</th></tr></thead>
          <tbody>
            {visibles.map((u) => (
              <tr key={u.id} className={`gd-fila-area ${sel.has(u.id) ? 'elegida' : ''}`} onClick={() => toggle(u.id)}>
                <td className="gd-sel"><input type="checkbox" checked={sel.has(u.id)} readOnly aria-label={`Elegir a ${u.nombre}`} /></td>
                <td><div className="gd-persona"><Avatar usuario={u} tam={24} /><span><b>{u.nombre}</b></span></div></td>
                <td>{u.numero_empleado || '—'}</td>
                <td>{u.grupo_nombre || <span className="muted">Sin grupo</span>}</td>
                <td>{u.subgrupo_nombre || <span className="muted">Sin área</span>}</td>
              </tr>
            ))}
            {empleados === null && <tr><td colSpan={5} className="muted">Cargando…</td></tr>}
            {empleados !== null && visibles.length === 0 && (
              <tr><td colSpan={5} className="muted">{q ? `Nadie coincide con «${buscar}».` : 'No hay más personal de planta en la sede.'}</td></tr>)}
          </tbody>
        </table>
      </div>
      {error && <div className="alerta error">{error}</div>}
    </Modal>
  )
}
