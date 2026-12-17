import { useEffect, useState } from 'react'
import { ChevronRight, Clock, Layers, Pencil, Plus, Search, Trash2, UserMinus, Users } from 'lucide-react'
import { api } from '../api'
import Modal from '../components/Modal'
import Avatar from '../components/Avatar'
import FichaPersona from '../components/FichaPersona'
import JefesGrupo from '../components/JefesGrupo'
import SedeActual from '../components/SedeActual'
import { useAuth } from '../auth'
import { confirmar, avisar } from '../components/Dialogos'
import { colorTurno } from '../components/RolTurnos'
import AreaIcono, { colorArea } from '../components/AreaIcono'


// Un grupo solo reúne a los operarios: su turno y sus días de cada semana se asignan en Rol de turnos
const VACIO = { nombre: '', descripcion: '', color: '#1976d2', activo: true }

export default function Grupos() {
  const { user } = useAuth()
  const variasSedes = (user?.sedes || []).length > 1
  const [lista, setLista] = useState([])
  const [form, setForm] = useState(null)
  const [miembros, setMiembros] = useState(null)
  const [detalle, setDetalle] = useState(null)  // grupo cuyo detalle (integrantes y jefes) se ve
  const [jefes, setJefes] = useState(null) // {titulo, ruta, sede_id, actuales, nota} de los jefes que se editan
  const [error, setError] = useState('')
  const cargar = () => api('/grupos').then((gs) => { setLista(gs); setDetalle((d) => (d ? gs.find((g) => g.id === d.id) || null : d)) })
  useEffect(() => { cargar() }, [])
  const [turnos, setTurnos] = useState([])
  useEffect(() => { api('/turnos').then(setTurnos).catch(() => {}) }, [])

  async function guardar() {
    setError('')
    if (!form.nombre.trim()) return setError('Te falta el nombre del grupo.')
    const body = { nombre: form.nombre.trim(), descripcion: form.descripcion || null, color: form.color, activo: form.activo }
    try {
      if (form.id) await api(`/grupos/${form.id}`, { method: 'PUT', body })
      else await api('/grupos', { method: 'POST', body })
      setForm(null)
      cargar()
    } catch (e) {
      setError(e.message)
    }
  }

  // Jefes de un área dentro del grupo (p. ej. Accesorios del Grupo A)
  const lista_ = (ns) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}` : ns[0])
  const jefesAreaGrupo = (g, a) => setJefes({
    titulo: `Encargado de ${a.area} · ${g.nombre}`, ruta: `/grupos/${g.id}/areas/${a.subgrupo_id}/jefes`, sede_id: g.sede_id,
    actuales: a.jefes, nota: '',
    confirmacion: (ag, qu) => (a.nuevo
      ? `¿Agregar el área ${a.area} a ${g.nombre} con ${lista_(ag)} como encargado?`
      : `¿${[ag.length && `Agregar a ${lista_(ag)}`, qu.length && `${ag.length ? 'quitar' : 'Quitar'} a ${lista_(qu)}`].filter(Boolean).join(' y ')} como encargado de ${a.area} en ${g.nombre}?`),
  })
  async function borrar(g) {
    if (!await confirmar(`¿Eliminar ${g.nombre}? Sus ${g.total_miembros} miembro(s) quedarán sin grupo.`, { peligro: true })) return
    await api(`/grupos/${g.id}`, { method: 'DELETE' }).catch((e) => avisar(e.message, { tipo: 'error' }))
    cargar()
  }

  const editar = (g) => { setError(''); setForm({ id: g.id, nombre: g.nombre, descripcion: g.descripcion || '', color: g.color, activo: g.activo }) }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return (
    <>
      <SedeActual que="Los grupos nuevos" />
      <div className="fila" style={{ marginBottom: 14 }}>
        <div className="muted">Los grupos reúnen al personal de planta; su turno y sus días de cada semana se asignan en Rol de turnos.</div>
        <div className="espacio" />
        <button className="btn btn-primary" onClick={() => { setError(''); setForm(VACIO) }}><Plus size={16} /> Nuevo grupo</button>
      </div>
      <div className="grupos">
        {lista.map((g) => {
          const hoy = turnos.find((t) => t.id === g.turno_hoy_id)
          const areas = g.areas || []
          const conArea = areas.filter((a) => a.subgrupo_id).length
          return (
            <div key={g.id} className={`card grupo-card ${g.activo ? '' : 'inactivo'}`} style={{ '--gc': g.color }}
              role="button" tabIndex={0} title="Ver integrantes y áreas" onClick={() => setDetalle(g)}
              onKeyDown={(e) => { if (e.key === 'Enter') setDetalle(g) }}>
              <div className="gc-cab">
                <span className="gc-ico"><Users size={18} /></span>
                <div className="gc-nombre">
                  <h3>{g.nombre}{!g.activo && <span className="turno-tipo">Inactivo</span>}</h3>
                  <small>{[variasSedes && g.sede_nombre, g.descripcion].filter(Boolean).join(' · ') || ' '}</small>
                </div>
                <button className="icon-btn plain" title="Editar" onClick={(e) => { e.stopPropagation(); editar(g) }}><Pencil size={15} /></button>
                <button className="icon-btn plain rojo" title="Eliminar" onClick={(e) => { e.stopPropagation(); borrar(g) }}><Trash2 size={15} /></button>
              </div>
              <div className="gc-cifras">
                <div><b>{g.total_miembros}</b><small>empleados</small></div>
                <div><b>{conArea}</b><small>{conArea === 1 ? 'área' : 'áreas'}</small></div>
                <div>{hoy ? <span className={`chip-turno gc-turno ${colorTurno(turnos, hoy.id)}`}><Clock size={12} /> {hoy.nombre}</span> : <b>—</b>}<small>turno de hoy</small></div>
              </div>
              <div className="gc-barra" aria-hidden="true">
                {areas.map((a) => <i key={a.subgrupo_id || 0} style={{ flex: a.total, background: colorArea(a.subgrupo_id) }} />)}
              </div>
              <div className="gc-areas">
                {areas.slice(0, 4).map((a) => (
                  <span key={a.subgrupo_id || 0}><i style={{ background: colorArea(a.subgrupo_id) }} />{a.nombre} <b>{a.total}</b></span>
                ))}
                {areas.length > 4 && <span>+{areas.length - 4} más</span>}
                {!areas.length && <span className="muted">Sin integrantes</span>}
              </div>
              <div className="gc-pie">Ver detalle <ChevronRight size={14} /></div>
            </div>
          )
        })}
      </div>

      {form && (
        <Modal titulo={form.id ? 'Editar grupo' : 'Nuevo grupo'} onClose={() => setForm(null)}
          pie={<>
            <button className="btn" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn btn-primary" onClick={() => guardar()}>Guardar</button>
          </>}>
          <div className="form-grid">
            <label className="campo">Nombre<input value={form.nombre} onChange={set('nombre')} /></label>
            <label className="campo">Color<input type="color" value={form.color} onChange={set('color')} style={{ height: 36, padding: 2 }} /></label>
            <label className="campo full">Descripción<input value={form.descripcion || ''} onChange={set('descripcion')} /></label>
            <label className="checkbox"><input type="checkbox" checked={form.activo} onChange={set('activo')} /> Activo</label>
            {error && <div className="full alerta error">{error}</div>}
          </div>
        </Modal>
      )}
      {detalle && !miembros && !jefes && !form && (
        <DetalleGrupo grupo={detalle} variasSedes={variasSedes} onClose={() => setDetalle(null)}
          onEditar={() => editar(detalle)} onMiembros={() => setMiembros(detalle)}
          onJefesArea={(a) => jefesAreaGrupo(detalle, a)} onCambio={cargar} />
      )}
      {miembros && <Miembros grupo={miembros} onClose={() => setMiembros(null)} onSaved={() => { setMiembros(null); cargar() }} />}
      {jefes && <JefesGrupo {...jefes} onClose={() => setJefes(null)} onSaved={() => { setJefes(null); cargar() }} />}
    </>
  )
}

// Detalle de cada grupo ya consultado (integrantes y jefes por área), para abrirlo al instante la siguiente vez
const cacheGrupo = new Map()
const guardarCache = (id, datos) => cacheGrupo.set(id, { ...cacheGrupo.get(id), ...datos })

/** Detalle de un grupo: los jefes de cada área y la lista de empleados que lo integran. */
function DetalleGrupo({ grupo, variasSedes, onClose, onEditar, onMiembros, onJefesArea, onCambio }) {
  const [gente, setGente] = useState(null)  // usuarios activos (integrantes y datos de los jefes)
  const [turnos, setTurnos] = useState([])
  const [buscar, setBuscar] = useState('')
  const [ficha, setFicha] = useState(null)  // empleado elegido: su ficha flotante
  const [filtro, setFiltro] = useState(() => new Set())  // áreas elegidas (0 = sin área); ninguna: todos
  const [porArea, setPorArea] = useState([])  // jefes de cada área dentro del grupo
  const [areasSede, setAreasSede] = useState([])  // para agregar un área al grupo con sus jefes
  // Lo ya cargado se muestra al instante y se actualiza por detrás
  useEffect(() => {
    const c = cacheGrupo.get(grupo.id)
    setPorArea(c?.porArea || [])
    cargarAreas()
    api('/areas').then((as) => setAreasSede(as.filter((a) => a.sede_id === grupo.sede_id))).catch(() => setAreasSede([]))
  }, [grupo.id, grupo.total_miembros])
  function cargarAreas() {
    api(`/grupos/${grupo.id}/jefes-area`).then((r) => { setPorArea(r); guardarCache(grupo.id, { porArea: r }) }).catch(() => {})
  }
  useEffect(() => {
    const c = cacheGrupo.get(grupo.id)
    setGente(c?.gente || null)
    // Solo los integrantes del grupo y sin calcular su saldo de vacaciones (no se usa aquí)
    api('/usuarios', { query: { activos: true, grupo_id: grupo.id, saldo: false } })
      .then((r) => { setGente(r); guardarCache(grupo.id, { gente: r }) }).catch(() => setGente((g) => g || []))
    api('/turnos').then(setTurnos).catch(() => {})
  }, [grupo.id, grupo.total_miembros])
  const integrantes = (gente || []).filter((u) => u.grupo_id === grupo.id).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  const porId = new Map((gente || []).map((u) => [u.id, u]))
  const q = buscar.trim().toLowerCase()
  const cuenta = (id) => integrantes.filter((u) => (u.subgrupo_id || 0) === id).length
  const sinArea = cuenta(0)
  const idsArea = [...porArea.map((a) => a.subgrupo_id), ...(sinArea ? [0] : [])]
  const todas = idsArea.length > 0 && idsArea.every((id) => filtro.has(id))
  const elegir = (id) => setFiltro((f) => { const n = new Set(f); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const visibles = integrantes.filter((u) => (!filtro.size || filtro.has(u.subgrupo_id || 0))
    && (!q || [u.nombre, u.numero_empleado, u.puesto].some((x) => (x || '').toLowerCase().includes(q))))
  const turnoHoy = turnos.find((t) => t.id === grupo.turno_hoy_id)
  const sinAgregar = areasSede.filter((a) => !porArea.some((x) => x.subgrupo_id === a.id))
  const agregarArea = (e) => {
    const a = areasSede.find((x) => String(x.id) === e.target.value)
    if (a) onJefesArea({ subgrupo_id: a.id, area: a.nombre, jefes: [], jefes_area: a.jefes, nuevo: true })
  }
  // Quitar algo del grupo siempre se confirma
  async function quitarEmpleado(u) {
    if (!await confirmar(`¿Quitar a ${u.nombre} de ${grupo.nombre}?`, { peligro: true, aceptar: 'Quitar' })) return
    try {
      await api(`/grupos/${grupo.id}/miembros/${u.id}`, { method: 'DELETE' })
      setGente((g) => { const r = (g || []).filter((x) => x.id !== u.id); guardarCache(grupo.id, { gente: r }); return r })
      onCambio()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  return (
    <Modal ancho clase="gd-modal" titulo="Detalle del grupo" onClose={onClose}
      pie={<>
        <button className="btn" onClick={onEditar}><Pencil size={14} /> Editar</button>
      </>}>
      <div className="gd-cab2" style={{ '--gc': grupo.color }}>
        <div className="gd-cab2-quien">
          <span className="gc-ico"><Users size={20} /></span>
          <div>
            <b>{grupo.nombre}{!grupo.activo && <span className="turno-tipo">Inactivo</span>}</b>
            <small>{[variasSedes && grupo.sede_nombre, grupo.descripcion].filter(Boolean).join(' · ') || 'Personal de planta'}</small>
          </div>
        </div>
        <div className="gd-cab2-cifras">
          <div><b>{gente === null ? grupo.total_miembros : integrantes.length}</b><small>Empleados</small></div>
          <div><b>{porArea.length}</b><small>{porArea.length === 1 ? 'Área' : 'Áreas'}</small></div>
          <div><b>{new Set(porArea.flatMap((a) => a.jefes.map((j) => j.id))).size}</b><small>Encargados</small></div>
          <div className="gd-cab2-hoy">
            {turnoHoy ? <span className={`chip-turno gc-turno ${colorTurno(turnos, turnoHoy.id)}`}><Clock size={12} /> {turnoHoy.nombre}</span> : <b>—</b>}
            <small>{turnoHoy ? `Hoy · ${turnoHoy.hora_entrada.slice(0, 5)}–${turnoHoy.hora_salida.slice(0, 5)}` : 'Hoy descansa'}</small>
          </div>
        </div>
      </div>

      {(porArea.length > 0 || sinAgregar.length > 0 || sinArea > 0) && (<>
        <div className="gd-sec-tit">
          <span className="fila" style={{ gap: 6 }}><Layers size={14} /> Áreas</span>
        </div>
        <div className="tabla-wrap">
            <table className="tabla gd-tabla gd-areas-tabla">
              <thead><tr>
                <th className="gd-sel"><input type="checkbox" checked={todas} onChange={() => setFiltro(todas ? new Set() : new Set(idsArea))}
                  title="Elegir todas las áreas" aria-label="Elegir todas las áreas" /></th>
                <th className="gd-c-nom">Área</th><th className="num gd-c-num">Empleados</th><th>Encargado</th>
                <th className="gd-th-agregar">{sinAgregar.length > 0 && (
                  <select className="gd-agregar" value="" onChange={agregarArea} title="Agrega un área al grupo y elige su encargado">
                    <option value="">+ Agregar área</option>
                    {sinAgregar.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
                  </select>
                )}</th></tr></thead>
              <tbody>
                {porArea.map((a) => (
                  <tr key={a.subgrupo_id} className={`gd-fila-area ${filtro.has(a.subgrupo_id) ? 'elegida' : ''}`} onClick={() => elegir(a.subgrupo_id)}>
                    <td className="gd-sel"><input type="checkbox" checked={filtro.has(a.subgrupo_id)} readOnly aria-label={`Ver solo ${a.area}`} /></td>
                    <td><span className="gd-area-nom" style={{ color: colorArea(a.subgrupo_id) }}><AreaIcono id={a.subgrupo_id} nombre={a.area} /><b>{a.area}</b></span></td>
                    <td className="num">{cuenta(a.subgrupo_id)}</td>
                    <td>{a.jefes.length ? a.jefes.map((j) => porId.get(j.id)?.nombre || j.nombre).join(', ') : <span className="muted">Sin asignar</span>}</td>
                    <td className="gd-editar">
                      <button className="icon-btn" title={`Editar encargado de ${a.area}`} onClick={(e) => { e.stopPropagation(); onJefesArea(a) }}><Pencil size={14} /></button>
                    </td>
                  </tr>
                ))}
                {sinArea > 0 && (
                  <tr className={`gd-fila-area ${filtro.has(0) ? 'elegida' : ''}`} onClick={() => elegir(0)}>
                    <td className="gd-sel"><input type="checkbox" checked={filtro.has(0)} readOnly aria-label="Ver solo los que no tienen área" /></td>
                    <td className="muted">Sin área</td>
                    <td className="num">{sinArea}</td>
                    <td colSpan={2} />
                  </tr>
                )}
                {porArea.length === 0 && !sinArea && <tr><td colSpan={5} className="muted">Sin áreas.</td></tr>}
              </tbody>
            </table>
        </div>
      </>)}

      <div className="gd-sec-tit fila">
        <span className="fila" style={{ gap: 6 }}><Users size={14} /> Empleados{gente !== null && <span className="gd-cuenta">{filtro.size ? `${visibles.length} de ${integrantes.length}` : integrantes.length}</span>}</span>
        <div className="espacio" />
        {integrantes.length > 8 && (
          <label className="gd-buscar"><Search size={13} />
            <input placeholder="Buscar…" value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
        )}
      </div>
      {gente === null ? <div className="muted gd-vacio">Cargando…</div> : (
          <div className="tabla-wrap">
            <table className="tabla gd-tabla gd-emp-tabla">
              <thead><tr><th>Empleado</th><th className="gd-c-no">No.</th><th className="gd-c-area">Área</th>
                <th className="gd-th-agregar"><button type="button" className="gd-agregar" onClick={onMiembros} title="Elige quiénes integran el grupo"><Plus size={13} /> Agregar empleados</button></th></tr></thead>
              <tbody>
                {visibles.map((u) => (
                  <tr key={u.id} className="gd-fila-emp" onClick={() => setFicha(u)} title="Ver su ficha">
                    <td><div className="gd-persona"><Avatar usuario={u} tam={26} />
                      <span><b>{u.nombre}</b>{u.puesto && <small>{u.puesto}</small>}</span></div></td>
                    <td>{u.numero_empleado || '—'}</td>
                    <td>{u.subgrupo_nombre ? <span className="fila" style={{ gap: 4 }}><Layers size={12} /> {u.subgrupo_nombre}</span> : <span className="muted">—</span>}</td>
                    <td className="gd-editar">
                      <button className="icon-btn rojo" title={`Quitar a ${u.nombre} del grupo`} onClick={(e) => { e.stopPropagation(); quitarEmpleado(u) }}><UserMinus size={14} /></button>
                    </td>
                  </tr>
                ))}
                {integrantes.length === 0 && <tr><td colSpan={4} className="muted">Nadie integra este grupo todavía.</td></tr>}
                {integrantes.length > 0 && visibles.length === 0 && (
                  <tr><td colSpan={4} className="muted">{q ? `Nadie coincide con «${buscar}».` : 'Nadie en esa área.'}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      {ficha && <FichaPersona persona={ficha} onClose={() => setFicha(null)} />}
    </Modal>
  )
}

function Miembros({ grupo, onClose, onSaved }) {
  const [empleados, setEmpleados] = useState([])
  const [turnos, setTurnos] = useState([])
  const [sel, setSel] = useState(new Set())
  const [antes, setAntes] = useState(new Set())  // quienes ya estaban en el grupo
  const [turnoId, setTurnoId] = useState('')
  const [buscar, setBuscar] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api('/usuarios', { query: { rol: 'planta', activos: true, saldo: false } }).then((us) => {
      const deSede = us.filter((u) => u.sede_id === grupo.sede_id)
      setEmpleados(deSede)
      const ya = new Set(deSede.filter((u) => u.grupo_id === grupo.id).map((u) => u.id))
      setAntes(ya)
      setSel(new Set(ya))
    })
    api('/turnos').then((ts) => setTurnos(ts.filter((t) => t.sede_id === grupo.sede_id)))
  }, [grupo.id])

  const toggle = (id) => {
    const s = new Set(sel)
    s.has(id) ? s.delete(id) : s.add(id)
    setSel(s)
  }

  async function guardar() {
    const nombres = (ids) => { const ns = ids.map((id) => empleados.find((u) => u.id === id)?.nombre); return ns.length > 3 ? `${ns.length} empleados` : ns.join(', ') }
    const ag = [...sel].filter((id) => !antes.has(id))
    const qu = [...antes].filter((id) => !sel.has(id))
    const turno = turnos.find((t) => String(t.id) === String(turnoId))
    if (!ag.length && !qu.length && !turno) return onClose()
    const partes = [ag.length && `agregar a ${nombres(ag)}`, qu.length && `quitar a ${nombres(qu)}`].filter(Boolean)
    const msg = partes.length
      ? `¿${partes.join(' y ').replace(/^./, (c) => c.toUpperCase())} ${qu.length && !ag.length ? 'de' : 'en'} ${grupo.nombre}?${turno ? ` Los seleccionados quedan en el turno ${turno.nombre}.` : ''}`
      : `¿Asignar el turno ${turno.nombre} a los ${sel.size} empleados de ${grupo.nombre}?`
    if (!await confirmar(msg, { peligro: !!qu.length })) return
    try {
      await api(`/grupos/${grupo.id}/miembros`, {
        method: 'PUT', body: { usuario_ids: [...sel], turno_id: turnoId ? Number(turnoId) : null },
      })
      onSaved()
    } catch (e) {
      setError(e.message)
    }
  }

  const visibles = empleados.filter((u) => !buscar || u.nombre.toLowerCase().includes(buscar.toLowerCase()))

  return (
    <Modal ancho titulo={`Empleados de ${grupo.nombre}`} onClose={onClose}
      pie={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={guardar}>Guardar ({sel.size})</button></>}>
      <div className="fila" style={{ marginBottom: 10 }}>
        <input style={{ maxWidth: 260 }} placeholder="Buscar…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <label className="campo" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          Asignar turno a los seleccionados:
          <select style={{ width: 170 }} value={turnoId} onChange={(e) => setTurnoId(e.target.value)}>
            <option value="">No cambiar</option>
            {turnos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
          </select>
        </label>
      </div>
      <div className="tabla-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
        <table className="tabla">
          <thead><tr><th /><th>No.</th><th>Nombre</th><th>Grupo actual</th><th>Turno</th></tr></thead>
          <tbody>
            {visibles.map((u) => (
              <tr key={u.id} onClick={() => toggle(u.id)} style={{ cursor: 'pointer' }}>
                <td><input type="checkbox" checked={sel.has(u.id)} readOnly style={{ width: 'auto' }} /></td>
                <td>{u.numero_empleado}</td>
                <td>{u.nombre}</td>
                <td className="muted">{u.grupo_nombre || '—'}</td>
                <td className="muted">{u.turno_nombre || '—'}</td>
              </tr>
            ))}
            {visibles.length === 0 && <tr><td colSpan={5} className="muted">No hay empleados de planta activos.</td></tr>}
          </tbody>
        </table>
      </div>
      {error && <div className="alerta error">{error}</div>}
    </Modal>
  )
}

/** Jefes de un grupo o de un área: cualquiera de ellos ve a sus integrantes en Mi equipo y aprueba sus solicitudes. */
