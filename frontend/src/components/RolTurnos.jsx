import { useEffect, useRef, useState } from 'react'
import { CalendarCheck, ChevronLeft, ChevronRight, Moon, Pencil, Plus, Sun, Trash2, Users } from 'lucide-react'
import { api } from '../api'
import Modal from './Modal'
import AreaIcono, { colorArea } from './AreaIcono'
import { jornadaMaximaEn } from './ConfigPolitica'
import { hoyISO, toISO } from '../utils'
import { confirmar } from './Dialogos'

const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const LETRAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

const masDias = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r }
const lunesAntes = (d) => masDias(d, -((d.getDay() + 6) % 7))
const deISO = (iso) => new Date(`${iso}T12:00:00`)
const fechaCorta = (iso) => deISO(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
const corto = (n) => n.replace(/^grupo\s+/i, '')
/** Número de semana del año (ISO: la semana 1 es la del primer jueves). */
const numSemana = (d) => {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)
}
/** Renglón del rol: un grupo o un área dentro de un grupo (p. ej. Accesorios del Grupo A). */
const clave = (x) => `${x.grupo_id}-${x.subgrupo_id || 0}`
const mismo = (a, b) => a.grupo_id === b.grupo_id && (a.subgrupo_id || null) === (b.subgrupo_id || null)

/** Clase de color de un turno según su hora de entrada: de día amarillo, de tarde verde y de noche azul. */
export const colorTurno = (turnos, id) => {
  const t = turnos.find((x) => x.id === id)
  if (!t) return ''
  const h = parseInt(t.hora_entrada, 10)
  return h >= 18 || h < 5 ? 'tc1' : h >= 12 ? 'tc2' : 'tc0'
}
// Tope de horas por semana: la jornada máxima de la sede y, en un turno fijo (p. ej. Oficina), sus horas por semana
export const topeSemana = (t, maximo) => {
  const propio = t?.fijo && t.horas_semana ? t.horas_semana : null
  return propio && maximo ? Math.min(propio, maximo) : propio || maximo || null
}
export const letraTurno = (turnos, id) => turnos.find((t) => t.id === id)?.nombre?.slice(0, 1).toUpperCase() || '?'

/** Rol de turnos: la semana en curso arriba y las siguientes abajo; en cada semana se asigna a cada grupo (y, si se
 *  quiere, a sus áreas) su turno y sus días de trabajo. */
const VER_SEMANAS = 6
export default function RolTurnos() {
  const [inicio, setInicio] = useState(() => lunesAntes(deISO(hoyISO())))  // lunes de la primera semana que se ve
  const [rol, setRol] = useState(null)
  const [error, setError] = useState('')
  const [ventana, setVentana] = useState(null) // lunes de la semana que se asigna
  const [rolVentana, setRolVentana] = useState(null)  // el rol (festivos, semanas) del rango donde cae esa semana, si no está a la vista
  const desde = inicio
  const hasta = masDias(inicio, VER_SEMANAS * 7 - 1)
  const hoy = hoyISO()
  const semanas = []
  for (let l = desde; l <= hasta; l = masDias(l, 7)) semanas.push(Array.from({ length: 7 }, (_, i) => masDias(l, i)))

  const ultimo = useRef(0)  // al dar clic varias veces en ‹ ›, solo se usa la respuesta de las semanas que se ven
  const cargar = () => {
    setError('')
    const n = ++ultimo.current
    api(`/rol?desde=${toISO(desde)}&hasta=${toISO(hasta)}`).then((r) => n === ultimo.current && setRol(r))
      .catch((e) => n === ultimo.current && setError(e.message))
  }
  useEffect(cargar, [inicio]) // eslint-disable-line react-hooks/exhaustive-deps

  const festivos = Object.fromEntries((rol?.festivos || []).map((f) => [f.fecha, f.nombre]))
  const grupo = (id) => rol.grupos.find((g) => g.id === id)
  const turno = (id) => rol.turnos.find((t) => t.id === id)
  const area = (id) => rol.areas?.find((a) => a.id === id)?.nombre || 'Área'
  const etiqueta = (s) => (s.subgrupo_id ? `${corto(grupo(s.grupo_id).nombre)} · ${area(s.subgrupo_id)}` : corto(grupo(s.grupo_id).nombre))
  const nombre = (s) => (s.subgrupo_id ? `${grupo(s.grupo_id).nombre} · ${area(s.subgrupo_id)}` : grupo(s.grupo_id).nombre)
  const orden = (s) => [rol.grupos.findIndex((g) => g.id === s.grupo_id), s.subgrupo_id ? 1 : 0, s.subgrupo_id ? area(s.subgrupo_id) : '']
  const porOrden = (a, b) => { const x = orden(a); const y = orden(b); return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2], 'es') }
  const abrir = (lunes) => rol.puede_editar && setVentana(lunes)

  return (
    <div className="card rol-card">
      <div className="fila rol-cabeza">
        <button className="icon-btn" title="Semanas anteriores" onClick={() => setInicio(masDias(inicio, -7 * VER_SEMANAS))}><ChevronLeft size={16} /></button>
        <h3 className="rol-rango">{fechaCorta(toISO(desde))} – {fechaCorta(toISO(hasta))} {hasta.getFullYear()}</h3>
        <button className="icon-btn" title="Semanas siguientes" onClick={() => setInicio(masDias(inicio, 7 * VER_SEMANAS))}><ChevronRight size={16} /></button>
        <button className="btn btn-sm" onClick={() => setInicio(lunesAntes(deISO(hoy)))}>Hoy</button>
        <div className="espacio" />
        {rol && (
          <div className="rol-leyenda">
            {rol.turnos.filter((t) => t.activo && t.en_rol).map((t) => <span key={t.id}><i className={`rol-dot ${colorTurno(rol.turnos, t.id)}`}>{letraTurno(rol.turnos, t.id)}</i>{t.nombre}</span>)}
            <span><i className="rol-dot">·</i>Descansa</span>
            <span><i className="rolc-fest-dot" />Festivo</span>
          </div>
        )}
        {rol?.puede_editar && rol.grupos.length > 0 && (
          // Asignar rol: en la próxima semana (desde la de hoy) en la que ningún grupo tiene rol
          <button type="button" className="btn btn-primary btn-sm" onClick={async () => {
            const lunesHoy = lunesAntes(deISO(hoy))
            try {
              const r = await api(`/rol?desde=${toISO(lunesHoy)}&hasta=${toISO(masDias(lunesHoy, 7 * 56 - 1))}`)
              const con = new Set(r.semanas.filter((x) => !x.subgrupo_id).map((x) => x.lunes))
              let l = lunesHoy
              while (con.has(toISO(l))) l = masDias(l, 7)
              setRolVentana(r)
              abrir(toISO(l))
            } catch (e) { setError(e.message) }
          }}><Plus size={14} /> Asignar rol</button>
        )}
      </div>
      {error && <div className="alerta error">{error}</div>}
      {rol && !rol.grupos.length && <div className="muted" style={{ fontSize: 13 }}>La sede no tiene grupos.</div>}
      {rol && rol.grupos.length > 0 && (() => {
        // Hoy: qué horario trabaja cada grupo (y las áreas con horario propio) y cuántas personas son
        const hoyLunes = toISO(lunesAntes(deISO(hoy)))
        const hoyDia = (deISO(hoy).getDay() + 6) % 7
        const deHoy = rol.semanas.filter((s) => s.lunes === hoyLunes && grupo(s.grupo_id)).sort(porOrden)
        const personas = (s) => (s.subgrupo_id
          ? grupo(s.grupo_id).areas?.find((a) => a.subgrupo_id === s.subgrupo_id)?.total_miembros ?? 0
          : grupo(s.grupo_id).total_miembros)
        const enMes = hoy >= toISO(desde) && hoy <= toISO(hasta)  // la semana de hoy está a la vista
        return (<>
          {enMes && (
            <div className="rolh">
              <div className="rolh-tit"><CalendarCheck size={15} /> <b>Hoy</b>
                <span>{deISO(hoy).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
                {festivos[hoy] && <span className="rolc-fest">{festivos[hoy]}</span>}
              </div>
              <div className="rolh-lista">
                {deHoy.length === 0 && <span className="muted">Esta semana no tiene turnos asignados.</span>}
                {deHoy.map((s) => {
                  const t = s.dias.includes(hoyDia) ? turno(s.turno_id) : null
                  const noche = t && colorTurno(rol.turnos, t.id) === 'tc1'
                  return (
                    <div key={clave(s)} className={`rolh-item ${t ? colorTurno(rol.turnos, t.id) : 'descanso'}`}>
                      <i style={{ background: grupo(s.grupo_id).color }} />
                      <div>
                        <b>{nombre(s)}</b>
                        <small>{t ? <>{noche ? <Moon size={11} /> : <Sun size={11} />} {t.nombre} · {t.hora_entrada.slice(0, 5)}–{t.hora_salida.slice(0, 5)}</> : 'Descansa'} · {personas(s)} pers.</small>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          <div className="rolw-lista">
            {semanas.map((sem) => {
              const lunes = toISO(sem[0])
              const asignadas = rol.semanas.filter((s) => s.lunes === lunes && grupo(s.grupo_id))
              // Todos los grupos activos (aunque no tengan turno esa semana) y, debajo de cada uno, sus áreas con horario propio
              const filas = [...rol.grupos.map((g) => asignadas.find((s) => s.grupo_id === g.id && !s.subgrupo_id) || { grupo_id: g.id, subgrupo_id: null, sin: true }),
                ...asignadas.filter((s) => s.subgrupo_id)].sort(porOrden)
              const vacia = !asignadas.length
              const actual = sem.some((d) => toISO(d) === hoy)
              return (
                <section key={lunes} className={`rolw ${actual ? 'actual' : ''}`}>
                  <header className="rolw-cab">
                    <div className="rolw-sem"><b>Semana {numSemana(sem[0])}</b>
                      <span>{fechaCorta(lunes)} al {fechaCorta(toISO(sem[6]))}</span>
                      {actual && <span className="rolw-badge hoy">Esta semana</span>}
                      {vacia && <span className="rolw-badge vacia">Sin asignar</span>}
                    </div>
                    {rol.puede_editar && (
                      <button type="button" className="btn btn-sm" onClick={() => abrir(lunes)}>
                        {vacia ? <><Plus size={13} /> Asignar</> : <><Pencil size={13} /> Editar</>}
                      </button>
                    )}
                  </header>
                  <div className="rolw-tabla">
                    <span className="rolw-th">Grupo y horario</span>
                    {sem.map((d) => {
                      const f = toISO(d)
                      return (
                        <span key={f} className={`rolw-th dia ${f === hoy ? 'hoy' : ''} `}
                          title={festivos[f] ? `${festivos[f]} (festivo)` : undefined}>
                          {DIAS_SEMANA[(d.getDay() + 6) % 7].slice(0, 1)}<b>{d.getDate()}</b>{festivos[f] && <i className="rolc-fest-dot" />}
                        </span>
                      )
                    })}
                    <span className="rolw-th num">Horas</span>
                    {filas.map((s) => {
                      const g = grupo(s.grupo_id)
                      const t = s.sin ? null : turno(s.turno_id)
                      const h = t ? t.horas_jornada * s.dias.length : 0
                      const max = t ? topeSemana(t, jornadaMaximaEn(rol.jornada_maxima, lunes)) : null
                      return [
                        <div key={`n${clave(s)}`} className={`rolw-quien ${s.subgrupo_id ? 'area' : ''}`}>
                          {s.subgrupo_id
                            ? <span className="rolw-area-ico" style={{ color: colorArea(s.subgrupo_id) }}><AreaIcono id={s.subgrupo_id} nombre={area(s.subgrupo_id)} size={12} /></span>
                            : <i style={{ background: g.color }} />}
                          <div>
                            <b>{s.subgrupo_id ? `${area(s.subgrupo_id)} · ${corto(g.nombre)}` : g.nombre}<small> {personas(s)} pers.</small></b>
                            {t
                              ? <span className={`chip-turno rolw-turno ${colorTurno(rol.turnos, t.id)}`}>{t.nombre} {t.hora_entrada.slice(0, 5)}–{t.hora_salida.slice(0, 5)}</span>
                              : <span className="rolw-sin">Sin turno asignado</span>}
                          </div>
                        </div>,
                        ...sem.map((d, i) => {
                          const f = toISO(d)
                          const trabaja = t && s.dias.includes(i)
                          return (
                            <button key={`${clave(s)}${f}`} type="button" onClick={() => abrir(lunes)}
                              className={`rolw-dia ${trabaja ? colorTurno(rol.turnos, t.id) : t ? 'descanso' : 'vacio'} ${f === hoy ? 'hoy' : ''} ${rol.puede_editar ? '' : 'fijo'}`}
                              title={`${nombre(s.sin ? { ...s } : s)} · ${d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}: ${trabaja ? `${t.nombre} ${t.hora_entrada.slice(0, 5)}–${t.hora_salida.slice(0, 5)}${festivos[f] ? ' (festivo, se paga)' : ''}` : t ? 'descansa' : 'sin turno'}`}>
                              {trabaja ? letraTurno(rol.turnos, t.id) : t ? '·' : ''}
                            </button>
                          )
                        }),
                        <span key={`h${clave(s)}`} className={`rolw-h ${max && h > max ? 'excede' : ''}`} title={max ? `Máximo ${max} h por semana` : undefined}>
                          {t ? <><b>{h}</b> h{max ? <small>/{max}</small> : null}</> : '—'}
                        </span>,
                      ]
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        </>)
      })()}
      {ventana && <AsignarSemana rol={rolVentana || rol} lunes={ventana}
        onClose={() => { setVentana(null); setRolVentana(null) }} onGuardado={() => { setVentana(null); setRolVentana(null); cargar() }} />}
    </div>
  )
}

/** Ventana de una semana: el horario y los días de cada grupo activo (o vacío) y de las áreas que se agreguen dentro
 *  de un grupo, y cómo siguen las semanas siguientes. */
function AsignarSemana({ rol, lunes, onClose, onGuardado }) {
  const delRol = rol.turnos.filter((t) => t.activo && t.en_rol)
  const activos = rol.turnos.filter((t) => t.activo)  // un área puede tener cualquier turno activo (p. ej. Oficina)
  const domingo = toISO(masDias(deISO(lunes), 6))
  const maximo = jornadaMaximaEn(rol.jornada_maxima, lunes)  // la vigente al empezar la semana
  const previas = rol.semanas.filter((s) => s.lunes === lunes)
  const previa = (x) => previas.find((s) => mismo(s, x))
  // Primero el horario general de cada grupo (el que rota y el que siguen quienes no tienen área); después cada área
  // con los grupos que tienen gente en ella (vacío: sigue el horario de su grupo)
  const [filas, setFilas] = useState(() => {
    const fila = (g, sid) => { const p = previa({ grupo_id: g.id, subgrupo_id: sid }); return { grupo_id: g.id, subgrupo_id: sid, turno_id: p?.turno_id ?? '', dias: p?.dias ?? [] } }
    const deAreas = [...(rol.areas || [])].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).flatMap((a) => rol.grupos
      .filter((g) => g.areas?.some((x) => x.subgrupo_id === a.id) || previa({ grupo_id: g.id, subgrupo_id: a.id }))
      .map((g) => fila(g, a.id)))
    return [...rol.grupos.map((g) => fila(g, null)), ...deAreas]
  })
  const [modo, setModo] = useState('semana')   // semana | repetir | rotar
  const [cada, setCada] = useState(2)
  const finAnio = `${lunes.slice(0, 4)}-12-31`
  const [hasta, setHasta] = useState(finAnio)
  const [luego, setLuego] = useState([])  // al rotar: horarios a los que pasan después (p. ej. todos en Día → Noche)
  // Áreas que NO aplican el horario general: cada grupo del área lleva su horario y el área decide sus semanas siguientes
  const [propias, setPropias] = useState(() => new Set(previas.filter((x) => x.subgrupo_id).map((x) => x.subgrupo_id)))
  const [modosArea, setModosArea] = useState({})  // {área: {modo, cada, hasta}}; sin modo: falta elegirlo
  const modoDe = (sid) => ({ cada: 2, hasta: finAnio, luego: [], ...modosArea[sid] })
  const cambiarModoArea = (sid, cambio) => setModosArea((m) => ({ ...m, [sid]: { ...modoDe(sid), ...cambio } }))
  const [vista, setVista] = useState(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const festivosSemana = (rol.festivos || []).filter((f) => f.fecha >= lunes && f.fecha <= domingo)
  const turnoDe = (id) => activos.find((t) => t.id === Number(id))
  const nombreArea = (id) => rol.areas?.find((a) => a.id === id)?.nombre || 'Área'
  const nombreFila = (f) => { const g = rol.grupos.find((x) => x.id === f.grupo_id); return f.subgrupo_id ? `${g.nombre} · ${nombreArea(f.subgrupo_id)}` : g.nombre }
  // Al rotar, los grupos se pasan sus horarios; un área con horario propio rota entre los horarios de sus grupos
  const ordenDe = (sid) => [...new Set(filas.filter((f) => (f.subgrupo_id || null) === sid).map((f) => Number(f.turno_id)).filter(Boolean))]
  // El ciclo: los horarios de los renglones y, después, los que se agregan con «luego»
  const extras = (base, ls) => ls.filter((id) => !base.includes(id))
  const cicloDe = (base, ls) => [...base, ...extras(base, ls)]
  const orden = ordenDe(null)
  const cicloGeneral = cicloDe(orden, luego)
  function aplicaGeneral(sid, si) {
    setPropias((ps) => { const n = new Set(ps); if (si) n.delete(sid); else n.add(sid); return n })
    // Con el horario general, sus grupos no llevan horario propio; sin él, se eligen desde cero
    setFilas((fs) => fs.map((f) => (f.subgrupo_id === sid ? { ...f, turno_id: '', dias: [] } : f)))
  }

  const cambiar = (i, cambio) => setFilas((fs) => fs.map((f, k) => (k === i ? { ...f, ...cambio } : f)))
  // Los días se marcan a mano después de elegir el horario; sin horario no quedan días
  const elegirTurno = (i, id) => cambiar(i, { turno_id: id, dias: id ? filas[i].dias : [] })
  const alternar = (i, d) => cambiar(i, { dias: filas[i].dias.includes(d) ? filas[i].dias.filter((x) => x !== d) : [...filas[i].dias, d].sort() })

  const llenas = filas.filter((f) => f.turno_id)
  // Renglones que tenían horario esta semana y se dejaron vacíos: se quitan de la semana (un área vuelve a seguir a su grupo)
  const aQuitar = filas.filter((f) => !f.turno_id && previa(f)).map((f) => ({ grupo_id: f.grupo_id, subgrupo_id: f.subgrupo_id || null }))
  const rotaBien = modo !== 'rotar' || (cicloGeneral.length >= 2 && cicloGeneral.length <= 3)
  // Cada área sin el horario general: todos sus grupos con horario y días, y elegido cómo siguen sus semanas
  const areaBien = (sid) => {
    const m = modoDe(sid)
    const n = cicloDe(ordenDe(sid), m.luego).length
    return filas.filter((f) => f.subgrupo_id === sid).every((f) => f.turno_id && f.dias.length)
      && !!m.modo && (m.modo !== 'rotar' || (n >= 2 && n <= 3 && m.cada >= 1)) && (m.modo === 'semana' || m.hasta)
  }
  const bien = llenas.every((f) => f.dias.length) && [...propias].every(areaBien)
  const listo = bien && (llenas.length > 0 || aQuitar.length > 0) && rotaBien && (modo === 'semana' || (cada >= 1 && hasta))
  const cuerpo = (reemplazar = false) => ({
    desde: lunes, modo, cada_semanas: Number(cada) || 1, hasta: modo === 'semana' ? null : hasta, reemplazar,
    luego: modo === 'rotar' ? extras(orden, luego) : [],
    grupos: llenas.map((f) => ({ grupo_id: f.grupo_id, subgrupo_id: f.subgrupo_id || null, turno_id: Number(f.turno_id), dias: f.dias })),
    areas: [...propias].map((sid) => { const m = modoDe(sid); return { subgrupo_id: sid, modo: m.modo, cada_semanas: Number(m.cada) || 1, hasta: m.modo === 'semana' ? null : m.hasta,
      luego: m.modo === 'rotar' ? extras(ordenDe(sid), m.luego) : [] } }),
    quitar: aQuitar,
  })

  useEffect(() => {
    setVista(null)
    if (!listo) return undefined
    let vivo = true  // la vista previa de una configuración que ya cambió no se muestra
    const id = setTimeout(() => {
      api('/rol/semanas/vista', { method: 'POST', body: cuerpo() }).then((r) => { if (vivo) { setVista(r); setError('') } }).catch((e) => vivo && setError(e.message))
    }, 250)
    return () => { vivo = false; clearTimeout(id) }
  }, [filas, modo, cada, hasta, luego, propias, modosArea]) // eslint-disable-line react-hooks/exhaustive-deps

  async function guardar() {
    setGuardando(true)
    setError('')
    try {
      try {
        await api('/rol/semanas', { method: 'POST', body: cuerpo() })
      } catch (e) {
        if (!/Ya hay turnos asignados/.test(e.message)) throw e
        if (!await confirmar(`${e.message}. Si continúas, se reemplazan por lo que elegiste.`, { titulo: '¿Reemplazar los turnos?', aceptar: 'Reemplazar', peligro: true })) return
        await api('/rol/semanas', { method: 'POST', body: cuerpo(true) })
      }
      onGuardado()
    } catch (e) {
      setError(e.message)
    } finally {
      setGuardando(false)
    }
  }
  async function quitar() {
    if (!await confirmar('Se quitan los turnos de todos los grupos y áreas en esta semana.', { titulo: '¿Quitar la semana?', aceptar: 'Quitar', peligro: true })) return
    try {
      await api(`/rol/semanas/${lunes}`, { method: 'DELETE' })
      onGuardado()
    } catch (e) {
      setError(e.message)
    }
  }

  // Cómo siguen las semanas siguientes: el mismo bloque para el horario general y para cada área con horario propio
  const semanasSiguientes = (clave, m, cambiar, base, opciones) => {
    const ciclo = cicloDe(base, m.luego)
    const mas = extras(base, m.luego)
    const libres = opciones.filter((t) => !ciclo.includes(t.id))
    const chip = (id) => <span className={`chip-turno ${colorTurno(rol.turnos, id)}`}>{turnoDe(id)?.nombre}</span>
    return (
    <div key={clave} className={`asig-modo2 ${m.modo ? '' : 'falta'}`}>
      <div className="asig-modo2-fila">
        <span className="asig-et">Semanas siguientes</span>
        <div className="asig-seg" role="radiogroup" aria-label="Semanas siguientes">
          {[['semana', 'Solo esta semana'], ['repetir', 'Se repite igual'], ['rotar', 'Rotan los turnos']].map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={m.modo === v} className={m.modo === v ? 'on' : ''} onClick={() => cambiar({ modo: v })}>{t}</button>
          ))}
        </div>
      </div>
      {m.modo && m.modo !== 'semana' && (
        <div className="asig-modo2-fila">
          {m.modo === 'rotar' && (
            <label>Cada <input type="number" min="1" max="12" value={m.cada} onChange={(e) => cambiar({ cada: e.target.value })} className="asig-cada" /> sem.</label>
          )}
          <label>Hasta <input type="date" value={m.hasta} min={lunes} onChange={(e) => cambiar({ hasta: e.target.value })} className="asig-hasta" /></label>
          {m.modo === 'rotar' && (base.length === 0 || base.length > 3
            ? <span className="muted">{base.length ? 'Elige de 2 a 3 horarios distintos entre los grupos.' : 'Elige primero los horarios de los grupos.'}</span>
            : (
              <span className="asig-ciclo2">
                {base.map((id, k) => <span key={id} className="fila" style={{ gap: 4 }}>{k > 0 && <span className="muted">→</span>}{chip(id)}</span>)}
                {mas.map((id) => (
                  <span key={id} className="fila" style={{ gap: 4 }}><span className="muted">→</span>
                    <span className="asig-luego">{chip(id)}<button type="button" title="Quitar de la rotación" onClick={() => cambiar({ luego: m.luego.filter((x) => x !== id) })}>×</button></span>
                  </span>))}
                {ciclo.length < 3 && libres.length > 0 && (
                  <span className="fila" style={{ gap: 4 }}><span className="muted">→</span>
                    <select value="" onChange={(e) => e.target.value && cambiar({ luego: [...mas, Number(e.target.value)] })}
                      className={`asig-luego-sel ${ciclo.length < 2 ? 'falta' : ''}`}>
                      <option value="">{ciclo.length < 2 ? 'luego pasan a…' : '+ otro'}</option>
                      {libres.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                    </select>
                  </span>)}
                {ciclo.length >= 2 && <span className="fila" style={{ gap: 4 }}><span className="muted">→</span>{chip(ciclo[0])}</span>}
              </span>))}
        </div>
      )}
    </div>
    )
  }
  const modoGeneral = semanasSiguientes('modo', { modo, cada, hasta, luego }, (c) => {
    if (c.modo) setModo(c.modo)
    if (c.cada !== undefined) setCada(c.cada)
    if (c.hasta !== undefined) setHasta(c.hasta)
    if (c.luego) setLuego(c.luego)
  }, orden, delRol)
  const trabajados = [...new Set((vista?.semanas || []).flatMap((s) => s.grupos.flatMap((g) => g.festivos)))]
  const nombreFestivo = (f) => (vista.semanas.flatMap((s) => s.festivos).find((x) => x.fecha === f) || {}).nombre
  return (
    <Modal titulo={`Semana ${numSemana(deISO(lunes))} · ${fechaCorta(lunes)} al ${fechaCorta(domingo)}`} onClose={onClose} ancho pie={(
      <>
        {previas.length > 0 && <button className="btn btn-sm rol-quitar" onClick={quitar}><Trash2 size={14} /> Quitar semana</button>}
        <div className="espacio" />
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" onClick={guardar} disabled={!listo || !vista || vista.excede.length > 0 || vista.falta?.length > 0 || guardando}>Guardar</button>
      </>
    )}>
      <div className="asig-tabla">
        <span className="asig-cab">Área y grupo</span><span className="asig-cab">Horario</span>
        <span className="asig-cab">Días que trabaja</span><span className="asig-cab">Horas</span>
        {(() => { const piezas = filas.map((f, i) => {
          const g = rol.grupos.find((x) => x.id === f.grupo_id)
          // Un área con el horario general: se ven los días de su grupo, sin editarlos; sin él, se elige todo
          const general = f.subgrupo_id && !propias.has(f.subgrupo_id)
          const delGrupo = general ? filas.find((x) => x.grupo_id === f.grupo_id && !x.subgrupo_id && x.turno_id) : null
          const t = turnoDe(f.turno_id || delGrupo?.turno_id)
          const dias = delGrupo ? delGrupo.dias : f.dias
          const h = t ? t.horas_jornada * dias.length : 0
          const tope = topeSemana(t, maximo)
          const minimo = t?.fijo ? null : t?.horas_semana  // en un turno variable, sus horas por semana son el mínimo
          const fuera = (tope && h > tope) || (minimo && dias.length > 0 && h < minimo)
          const k = clave(f)
          const enArea = (sid) => rol.grupos.reduce((n, x) => n + (x.areas?.find((a) => a.subgrupo_id === sid)?.total_miembros || 0), 0)
          const deArea = f.subgrupo_id ? g.areas?.find((a) => a.subgrupo_id === f.subgrupo_id) : null
          const anterior = filas[i - 1]
          // Encabezado al empezar cada área y al empezar el horario general de los grupos
          const titulo = f.subgrupo_id
            ? (anterior?.subgrupo_id !== f.subgrupo_id && (
              <div key={`s${k}`} className="asig-seccion area"><span className="asig-area-ico"><AreaIcono id={f.subgrupo_id} nombre={nombreArea(f.subgrupo_id)} size={13} /></span>
                <b>{nombreArea(f.subgrupo_id)}</b><small>{enArea(f.subgrupo_id)} pers.</small>
                <label className="asig-aplica"><input type="checkbox" checked={general} onChange={(e) => aplicaGeneral(f.subgrupo_id, e.target.checked)} /> Aplica el horario general</label>
              </div>))
            : (i === 0 && (
              <div key="sg" className="asig-seccion gen"><Users size={13} /> <b>Horario general</b><small>de cada grupo</small></div>))
          return [
            titulo || null,
            <span key={`g${k}`} className={`asig-grupo ${f.subgrupo_id ? 'asig-area asig-linea' : ''}`}><i style={{ background: g.color }} /><b>{g.nombre}</b>
              <small>{f.subgrupo_id ? deArea?.total_miembros ?? 0 : g.total_miembros} pers.</small>
            </span>,
            <div key={`t${k}`} className="asig-horario">
              {general
                ? <select value="" disabled><option value="">Horario general</option></select>
                : (
                  <select value={f.turno_id} onChange={(e) => elegirTurno(i, e.target.value)} className={f.subgrupo_id && !f.turno_id ? 'falta' : ''}>
                    <option value="" disabled={!!f.subgrupo_id}>{f.subgrupo_id ? 'Elige horario…' : 'Sin asignar'}</option>
                    {(f.subgrupo_id ? activos : delRol).map((x) => <option key={x.id} value={x.id}>{x.nombre} ({x.hora_entrada}–{x.hora_salida})</option>)}
                  </select>)}
            </div>,
            <div key={`d${k}`} className={`asig-dias ${delGrupo ? 'hereda' : ''}`}>
              {LETRAS.map((l, d) => {
                const fecha = toISO(masDias(deISO(lunes), d))
                const fest = festivosSemana.find((x) => x.fecha === fecha)
                return (
                  <button key={d} type="button" className={`${dias.includes(d) ? 'si' : ''} ${fest ? 'fest' : ''}`} disabled={general || !f.turno_id}
                    onClick={() => alternar(i, d)}
                    title={fest ? `${fest.nombre}: si lo trabaja cuenta como trabajado y se paga` : `${DIAS_SEMANA[d]} ${deISO(fecha).getDate()}`}>
                    <b>{l}</b><small>{deISO(fecha).getDate()}</small>
                  </button>
                )
              })}
            </div>,
            <span key={`h${k}`} className={`asig-h ${fuera ? 'excede' : ''} ${delGrupo ? 'hereda' : ''}`}
              title={t ? [tope && `Máximo ${tope} h`, minimo && `mínimo ${minimo} h`].filter(Boolean).join(' · ') : undefined}>{t ? `${h} h` : '—'}</span>,
          ]
        })
        // El horario general de los grupos va resaltado en su propio recuadro
        const nG = filas.filter((f) => !f.subgrupo_id).length
        // Cada área en su propio recuadro, con su color
        const cajas = []
        filas.forEach((f, i) => {
          if (!f.subgrupo_id) return
          if (filas[i - 1]?.subgrupo_id !== f.subgrupo_id) cajas.push({ sid: f.subgrupo_id, piezas: [] })
          cajas[cajas.length - 1].piezas.push(piezas[i])
        })
        return [<div key="gen" className="asig-general">{piezas.slice(0, nG)}{modoGeneral}</div>,
          ...cajas.map((c) => (
            <div key={`a${c.sid}`} className="asig-area-caja" style={{ '--ac': colorArea(c.sid) }}>
              {c.piezas}
              {propias.has(c.sid) && semanasSiguientes(`m${c.sid}`, modoDe(c.sid), (cambio) => cambiarModoArea(c.sid, cambio), ordenDe(c.sid), activos)}
            </div>))] })()}
      </div>


      {vista && vista.semanas.length > 1 && (
        <div className="asig-plan">
          {llenas.map((f) => (
            <div key={clave(f)} className="asig-plan-fila">
              <b>{f.subgrupo_id ? `${corto(rol.grupos.find((g) => g.id === f.grupo_id).nombre)} · ${nombreArea(f.subgrupo_id)}` : corto(nombreFila(f))}</b>
              <div className="asig-pills">
                {vista.semanas.map((s) => {
                  const x = s.grupos.find((y) => mismo(y, f))
                  if (!x) return null
                  return (
                    <span key={s.lunes} className={`asig-pill ${colorTurno(rol.turnos, x.turno_id)} ${x.excede || x.falta ? 'excede' : ''}`}
                      title={`Semana ${s.numero} (${fechaCorta(s.lunes)} al ${fechaCorta(s.domingo)}): ${x.turno}, ${x.horas} h${x.festivos.length ? ' · con festivo' : ''}`}>
                      <b>{s.numero}</b>{letraTurno(rol.turnos, x.turno_id)}{x.festivos.length > 0 && <i className="rolc-fest-dot" />}
                    </span>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      {vista && vista.excede.length > 0 && <div className="asig-resumen excede">Pasa del máximo de horas por semana: {vista.excede.join('; ')}</div>}
      {vista && vista.falta?.length > 0 && <div className="asig-resumen excede">No llega al mínimo de horas por semana: {vista.falta.join('; ')}</div>}
      {vista && trabajados.length > 0 && (
        <div className="asig-resumen">Festivos trabajados (se pagan): {trabajados.map((f) => `${fechaCorta(f)} ${nombreFestivo(f)}`).join(', ')}</div>
      )}
      {error && <div className="alerta error">{error}</div>}
    </Modal>
  )
}
