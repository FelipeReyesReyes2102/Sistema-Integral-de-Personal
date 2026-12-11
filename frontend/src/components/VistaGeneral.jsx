import { Fragment, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleCheck, Clock, Minus, Plus } from 'lucide-react'
import { api } from '../api'
import Avatar from './Avatar'
import { colorTurno, letraTurno } from './RolTurnos'
import IconoCategoria from './IconoCategoria'
import { AZUL_OTRO_PERIODO, CATEGORIAS, DIAS_SEMANA, ESTADOS, PERMISO_CAPA, SEMAFORO, estiloEstado, fmtFecha, horaEvento, hoyISO, MESES, nombreCorto, parseISO, toISO } from '../utils'

// Color, icono y orden de un evento como en el calendario de Mis vacaciones (permisos juntos, en café)
// Vacaciones de otro periodo (no el que está en curso): azul marino casi negro
const colorDe = (e) => (e.lado ? SEMAFORO[e.semaforo] || '#94a3b8' : e.permiso ? PERMISO_CAPA.color : e.cat === 'vacaciones' && e.anterior ? AZUL_OTRO_PERIODO : CATEGORIAS[e.cat]?.color || '#888')
const iconoDe = (e) => (e.permiso ? 'permisos' : e.cat === 'consulta_medica' ? 'consulta' : e.cat)
// Grupo del resumen por mes: las vacaciones de otro periodo van aparte (en azul marino)
const grupoDe = (e) => (e.cat === 'vacaciones' && e.anterior ? 'vacaciones_otro' : iconoDe(e))
const ORDEN = ['incapacidad', 'vacaciones', 'home_office']
const orden = (e) => { const i = ORDEN.indexOf(e.cat); return i >= 0 ? i : e.permiso ? 3 : e.lado ? 5 : 4 }
function estiloCelda(e) {
  const c = colorDe(e)
  if (e.estado === 'borrador') return { background: '#fff', color: c, boxShadow: `inset 0 0 0 1.5px ${c}` }
  if (e.estado === 'solicitado') return { background: `${c}38`, color: c, boxShadow: `inset 0 0 0 1px ${c}80` }
  return { background: c, color: '#fff' }
}
const etiqueta = (e) => (e.lado ? (e.lado === 'entrada' ? 'Entrada' : 'Salida') : e.tipo_nombre && e.cat === 'otro_permiso' ? e.tipo_nombre : CATEGORIAS[e.cat]?.label || e.tipo_nombre)
// Festivos, aniversarios y cumpleaños: los mismos tonos del calendario
const TONOS = {
  festivo: { background: '#fef2f2', color: '#dc2626', boxShadow: 'inset 0 0 0 1px #fecaca' },
  aniversario: { background: '#ffe8a3', color: '#6b4700', boxShadow: 'inset 0 0 0 1px #c99a06' },
  cumpleanos: { background: '#fde4ee', color: '#ad1457', boxShadow: 'inset 0 0 0 1px #ec407a' },
}
// Cuenta de días tomados (aprobados) debajo del nombre
const CUENTAS = [
  ['vacaciones', (e) => e.cat === 'vacaciones'],
  ['home_office', (e) => e.cat === 'home_office'],
  ['permisos', (e) => e.permiso],
]
// Por año, solo estos llevan icono (en este orden); lo demás va en puntos
const PRINCIPALES = ['vacaciones', 'home_office', 'permisos']
const nombreDe = (k) => (k === 'permisos' ? PERMISO_CAPA.label : k === 'vacaciones_otro' ? 'Vacaciones de otro periodo' : CATEGORIAS[k]?.label || k)
const icono = (k) => (k === 'vacaciones_otro' ? 'vacaciones' : k)

/**
 * Vista «General» dentro del calendario de Mis vacaciones: una fila por persona, con los mismos colores, iconos y
 * estados (palomita / reloj) del calendario. Solo muestra a quien se está viendo: yo, un integrante o todo mi equipo.
 * - `filas`: [{persona, eventos: {fecha: [evento]}, extras: {fecha: [{tipo: 'aniversario'|'cumpleanos', titulo}]}, noLab: Set,
 *   festivos?: [{fecha, nombre}] (los de su sede; si no, `festivos`)}]
 * - `escala`: 'mes' (una columna por día) o 'anio' (una columna por mes, con cuántos días de cada cosa; clic → `irMes(m)`).
 * - `mes`: 0 a 11 · `foco`: capa elegida · `onDia(fecha, persona)`: clic en un día con algo (abre sus detalles).
 */
export default function VistaGeneral({ anio, mes, filas = [], festivos = [], foco = null, onDia, onPersona, escala = 'mes', irMes, cargando }) {
  const [pop, setPop] = useState(null) // lo que hay en el día (o el mes) bajo el mouse
  useEffect(() => {
    if (!pop) return
    const cerrar = () => setPop(null)
    window.addEventListener('scroll', cerrar, true)
    return () => window.removeEventListener('scroll', cerrar, true)
  }, [pop])
  const hoy = hoyISO()
  const fest = Object.fromEntries(festivos.map((x) => [x.fecha, x.nombre]))
  // Festivos de cada fila (los de la sede de esa persona)
  const festFilas = new Map()
  const festDe = (fila) => {
    if (!fila.festivos) return fest
    if (!festFilas.has(fila)) festFilas.set(fila, Object.fromEntries(fila.festivos.map((x) => [x.fecha, x.nombre])))
    return festFilas.get(fila)
  }
  const total = new Date(anio, mes + 1, 0).getDate()
  const fechas = Array.from({ length: total }, (_, i) => toISO(new Date(anio, mes, i + 1)))
  // Rol de turnos: abajo, qué grupo trabaja y en qué turno cada día (solo consulta)
  const [rol, setRol] = useState(null)
  const [abiertos, setAbiertos] = useState(() => new Set())  // grupos desplegados: se ven sus áreas
  const desplegar = (id) => setAbiertos((a) => { const n = new Set(a); n.has(id) ? n.delete(id) : n.add(id); return n })
  // Solo si hay gente de planta en la vista (si no, no hay rol que mostrar y la petición sobra)
  const hayPlanta = filas.some((f) => f.persona.grupo_id)
  useEffect(() => {
    if (escala === 'anio' || !hayPlanta) return setRol(null)
    let vivo = true
    api(`/rol?desde=${fechas[0]}&hasta=${fechas[fechas.length - 1]}`).then((r) => vivo && setRol(r)).catch(() => vivo && setRol(null))
    return () => { vivo = false }
  }, [anio, mes, escala, hayPlanta]) // eslint-disable-line react-hooks/exhaustive-deps
  // Grupos y turnos por id (se buscan en cada celda: 31 días × cada persona)
  const grupoPorId = useMemo(() => new Map((rol?.grupos || []).map((g) => [g.id, g])), [rol])
  // Turno de cada persona de planta según el rol de su grupo (o de su área, si esa semana tiene horario propio)
  const grupoRol = (fila) => (fila.persona.grupo_id && grupoPorId.get(fila.persona.grupo_id)) || null
  const turnoEn = (fila, f) => {
    const g = grupoRol(fila)
    if (!g) return null
    const a = fila.persona.subgrupo_id ? g.areas?.find((x) => x.subgrupo_id === fila.persona.subgrupo_id) : null
    const id = a?.dias[f] ?? g.dias[f]
    return id ? rol.turnos.find((t) => t.id === id) || null : null
  }
  const [fc, fe] = (foco || '').split(':')
  // La entrada y salida del día solo se pintan si es incidencia (o si se eligió su capa); a tiempo se ve al pasar el mouse
  const visibles = (evs = []) => evs.filter((e) => (!foco ? !(e.lado && !e.incidencia)
    : (fc === e.cat || (fc === 'consulta' && e.cat === 'consulta_medica') || (fc === 'permisos' && e.permiso))
      && (!fe || e.estado === fe)))
  const asistenciaDe = (fila, f) => (fila.eventos[f] || []).filter((e) => e.lado)
  const verExtra = (x) => !foco || fc === x.tipo
  const verFestivo = !foco || fc === 'festivo'
  const extrasDe = (fila, f) => (fila.extras?.[f] || []).filter(verExtra)
  const pref = escala === 'anio' ? String(anio) : `${anio}-${String(mes + 1).padStart(2, '0')}`

  function posicion(r, ancho) {
    const left = Math.min(Math.max(8, r.left + r.width / 2 - ancho / 2), window.innerWidth - ancho - 8)
    const abajo = window.innerHeight - r.bottom > 220 || r.top < 220
    return abajo ? { left, top: r.bottom + 6, width: ancho } : { left, bottom: window.innerHeight - r.top + 6, width: ancho }
  }

  // Nombre, puesto y debajo los días tomados (aprobados) del mes o del año que se ve
  function persona(fila) {
    const cuenta = CUENTAS.map(([k, es]) => {
      let n = 0
      for (const [f, evs] of Object.entries(fila.eventos)) if (f.startsWith(pref)) n += evs.filter((e) => es(e) && e.estado === 'validado').length
      return [k, n]
    })
    const periodo = escala === 'anio' ? `en ${anio}` : `en ${MESES[mes].toLowerCase()}`
    return (
      <div className={`vg-persona ${onPersona ? 'clic' : ''}`}
        title={[fila.persona.nombre, fila.persona.puesto, fila.persona.departamento, grupoRol(fila)?.nombre].filter(Boolean).join(' · ') + (onPersona ? ' — clic para ver su ficha' : '')}
        {...(onPersona ? { role: 'button', tabIndex: 0, onClick: () => onPersona(fila),
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPersona(fila) } } } : {})}>
        <Avatar usuario={fila.persona} tam={26} />
        <span>
          <b>{fila.persona.nombre}</b>
          {(fila.persona.puesto || fila.persona.departamento) && (
            <small className="vg-puesto">{[fila.persona.puesto, fila.persona.departamento].filter(Boolean).join(' · ')}</small>
          )}
          <span className="vg-cuenta" title={`Días tomados ${periodo}: ${cuenta.map(([k, n]) => `${nombreDe(k)} ${n}`).join(' · ')}`}>
            {cuenta.map(([k, n]) => (
              <span key={k} className={n ? '' : 'cero'} style={{ '--c': k === 'permisos' ? PERMISO_CAPA.color : CATEGORIAS[k].color }}>
                <IconoCategoria cat={k} size={10} strokeWidth={2.4} />{n}
              </span>
            ))}
            {grupoRol(fila) && <span className="vg-grupo-de" style={{ '--g': grupoRol(fila).color }}>{grupoRol(fila).nombre}</span>}
          </span>
        </span>
      </div>
    )
  }

  // ---------- Por año: una columna por mes ----------
  function resumenMes(fila, p) {
    const g = {}
    for (const [f, evs] of Object.entries(fila.eventos)) {
      if (!f.startsWith(p)) continue
      for (const e of visibles(evs)) {
        const k = grupoDe(e)
        const x = (g[k] ||= { k, color: colorDe(e), total: 0, aprobados: 0, pendientes: 0, orden: orden(e) + (k === 'vacaciones_otro' ? 0.5 : 0) })
        x.total += 1
        if (e.estado === 'validado' || e.estado === 'registrada') x.aprobados += 1
        else if (e.estado === 'solicitado') x.pendientes += 1
      }
    }
    return Object.values(g).sort((a, b) => a.orden - b.orden)
  }

  function celdaMes(fila, m) {
    const p = `${anio}-${String(m + 1).padStart(2, '0')}`
    const grupos = resumenMes(fila, p)
    const fests = verFestivo ? (fila.festivos || festivos).filter((x) => x.fecha.startsWith(p)) : []
    const extras = Object.entries(fila.extras || {}).filter(([f]) => f.startsWith(p)).flatMap(([, xs]) => xs.filter(verExtra))
    const hay = grupos.length || fests.length || extras.length
    // Solo lo más importante lleva icono (vacaciones, home office y permisos); lo demás va en puntos de color
    const conIcono = ['vacaciones', 'vacaciones_otro', ...PRINCIPALES.slice(1)]
    const iconos = conIcono.map((k) => grupos.find((g) => g.k === k)).filter(Boolean)
    const puntos = [
      ...grupos.filter((g) => !conIcono.includes(g.k)).map((g) => ({ k: g.k, color: g.color })),
      ...(fests.length ? [{ k: 'festivo', color: CATEGORIAS.festivo.color }] : []),
      ...extras.map((x) => ({ k: x.tipo, color: CATEGORIAS[x.tipo].color })),
    ]
    const clases = ['vg-mes']
    if (p === hoy.slice(0, 7)) clases.push('actual')
    if (p < hoy.slice(0, 7)) clases.push('pasado')
    if (hay) clases.push('con-evento')
    else if (foco) clases.push('atenuado')
    return (
      <div key={m} className={clases.join(' ')} onClick={() => { setPop(null); irMes?.(m) }}
        onMouseEnter={hay ? (e) => setPop({ fila, m, grupos, fests, extras, r: e.currentTarget.getBoundingClientRect() }) : undefined}
        onMouseLeave={() => setPop(null)}>
        {iconos.map((g) => (
          <span key={g.k} className="vg-chip" style={g.aprobados
            ? { background: g.color, color: '#fff' }
            : { background: `${g.color}38`, color: g.color, boxShadow: `inset 0 0 0 1px ${g.color}80` }}>
            <IconoCategoria cat={icono(g.k)} size={11} strokeWidth={2.4} />{g.total}
            {g.pendientes > 0 && <span className="vg-estado espera" aria-hidden="true"><Clock size={8} strokeWidth={3.4} /></span>}
          </span>
        ))}
        {puntos.length > 0 && (
          <span className="cd-marcas vg-puntos" aria-hidden="true">
            {puntos.map((x) => <i key={x.k} style={{ background: x.color }} />)}
          </span>
        )}
      </div>
    )
  }

  function ventanitaMes() {
    const { fila, m, grupos, fests, extras, r } = pop
    return createPortal(
      <div className="cal-pop" style={posicion(r, 280)} role="tooltip">
        <div className="cal-pop-cab">{filas.length > 1 && <span className="vg-pop-quien">{nombreCorto(fila.persona.nombre)} · </span>}{MESES[m]} {anio}</div>
        <div className="cal-pop-cuerpo">
          {grupos.map((g) => (
            <div key={g.k} className="cal-pop-fila">
              <span className="cal-pop-ico" style={{ background: g.color, color: '#fff' }}><IconoCategoria cat={icono(g.k)} size={13} /></span>
              <span>
                <b>{nombreDe(g.k)} · {g.total} día{g.total === 1 ? '' : 's'}</b>
                <small>{[g.aprobados && `${g.aprobados} aprobado${g.aprobados === 1 ? '' : 's'}`,
                  g.pendientes && `${g.pendientes} pendiente${g.pendientes === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</small>
              </span>
            </div>
          ))}
          {fests.map((x) => (
            <div key={x.fecha} className="cal-pop-fila rojo"><IconoCategoria cat="festivo" size={14} /> <span><b>{x.nombre}</b><small>{fmtFecha(x.fecha)}</small></span></div>
          ))}
          {extras.map((x) => (
            <div key={x.tipo} className={`cal-pop-fila ${x.tipo === 'aniversario' ? 'aniv' : 'cumple'}`}>
              <IconoCategoria cat={x.tipo} size={14} /> <span><b>{x.titulo}</b><small>{fmtFecha(x.fecha)}</small></span>
            </div>
          ))}
        </div>
        <div className="cal-pop-pie">Clic para verlo por días</div>
      </div>,
      document.body,
    )
  }

  // ---------- Por mes: una columna por día ----------
  function celda(fila, f) {
    const fest = festDe(fila)
    const evs = visibles(fila.eventos[f]).sort((a, b) => orden(a) - orden(b))
    const extras = extrasDe(fila, f)
    const fiesta = verFestivo && fest[f]
    const p = evs[0]
    // Entrada y salida del día: el cuadro se parte, arriba la entrada y abajo la salida, cada una en su semáforo
    const llegada = evs.find((e) => e.lado === 'entrada')
    const salida = evs.find((e) => e.lado === 'salida')
    const partido = !!((llegada || salida) && p?.lado)
    // Sin evento, el cuadro es del festivo, del aniversario o del cumpleaños (en ese orden); lo demás va en puntos
    const marca = !p && (fiesta ? 'festivo' : extras[0]?.tipo)
    const clases = ['vg-dia']
    const tur = turnoEn(fila, f)
    if (grupoRol(fila)) clases.push('con-turno')
    if (fila.noLab.has(f)) clases.push('descanso')
    if (fiesta) clases.push('festivo')
    if (f === hoy) clases.push('hoy')
    if (f < hoy) clases.push('pasado')
    if (p) clases.push('con-evento')
    if (partido) clases.push('partido')
    else if (marca) clases.push('con-marca')
    if (p?.cat === 'vacaciones' && p.anterior) clases.push('anterior')
    if (foco && !p && !marca) clases.push('atenuado')
    const conInfo = !!p || !!marca || asistenciaDe(fila, f).length > 0
    if (conInfo && onDia) clases.push('clic')
    const puntos = [
      ...evs.filter((e) => (partido ? e !== llegada && e !== salida : e !== p)).map((e) => colorDe(e)),
      ...(p && fiesta ? [CATEGORIAS.festivo.color] : []),
      ...extras.filter((x) => x.tipo !== marca).map((x) => CATEGORIAS[x.tipo].color),
    ].slice(0, 4)
    return (
      <div key={f} className={clases.join(' ')} style={partido ? undefined : p ? estiloCelda(p) : marca ? TONOS[marca] : undefined}
        onMouseEnter={conInfo || tur || fila.noLab.has(f) ? (e) => setPop({ fila, f, r: e.currentTarget.getBoundingClientRect() }) : undefined}
        onMouseLeave={() => setPop(null)}
        onClick={conInfo && onDia ? () => { setPop(null); onDia(f, fila.persona) } : undefined}>
        {partido ? [llegada, salida].map((e, i) => (e
          // Dentro de lo normal (a tiempo) va sin ícono: solo las incidencias lo llevan
          ? <span key={i} className="vg-mitad" style={{ background: colorDe(e), color: '#fff' }}>{e.incidencia && <IconoCategoria cat={e.cat} size={10} strokeWidth={2.6} />}</span>
          : <span key={i} className="vg-mitad vacia" />))
          : p ? <IconoCategoria cat={iconoDe(p)} size={13} strokeWidth={2.3} />
          : marca ? <IconoCategoria cat={marca} size={13} />
            : fila.noLab.has(f) ? <IconoCategoria cat="descanso" size={12} /> : null}
        {(() => {
          // Partido: con reloj si alguna de las dos está por aprobar; si no, con palomita si alguna está aprobada
          const ests = partido ? [] : [p?.estado]
          const est = ests.includes('solicitado') ? 'solicitado' : ests.includes('validado') ? 'validado' : null
          return est && (
          <span className={`vg-estado ${est === 'validado' ? 'ok' : 'espera'}`} aria-hidden="true">
            {est === 'validado' ? <Check size={8} strokeWidth={4} /> : <Clock size={8} strokeWidth={3.4} />}
          </span>
          )
        })()}
        {puntos.length > 0 && (
          <span className="cd-marcas" aria-hidden="true">
            {puntos.map((c, i) => <i key={i} style={{ background: c }} />)}
          </span>
        )}
        {tur && <span className={`vg-turno ${colorTurno(rol.turnos, tur.id)}`} aria-hidden="true">{letraTurno(rol.turnos, tur.id)}</span>}
      </div>
    )
  }

  function ventanita() {
    if (!pop) return null
    if (pop.m != null) return ventanitaMes()
    const { fila, f, r } = pop
    const fest = festDe(fila)
    const vis = visibles(fila.eventos[f])
    // Su entrada y salida siempre se ven aquí (aunque hayan sido a tiempo y no se pinten)
    const evs = [...vis, ...asistenciaDe(fila, f).filter((e) => !vis.includes(e))]
    const extras = extrasDe(fila, f)
    const fiesta = verFestivo && fest[f]
    return createPortal(
      <div className="cal-pop" style={posicion(r, 290)} role="tooltip">
        <div className="cal-pop-cab">{filas.length > 1 && <span className="vg-pop-quien">{nombreCorto(fila.persona.nombre)} · </span>}{fmtFecha(f)}</div>
        <div className="cal-pop-cuerpo">
          {extras.map((x) => (
            <div key={x.tipo} className={`cal-pop-fila ${x.tipo === 'aniversario' ? 'aniv' : 'cumple'}`}>
              <IconoCategoria cat={x.tipo} size={14} /> <b>{x.titulo}</b>
            </div>
          ))}
          {turnoEn(fila, f) && (() => {
            const t = turnoEn(fila, f)
            return (
              <div className="cal-pop-fila">
                <span className={`vg-turno-pop ${colorTurno(rol.turnos, t.id)}`}>{letraTurno(rol.turnos, t.id)}</span>
                <span><b>Turno {t.nombre} · {t.hora_entrada.slice(0, 5)}–{t.hora_salida.slice(0, 5)}</b><small>{grupoRol(fila).nombre}</small></span>
              </div>
            )
          })()}
          {fiesta && <div className="cal-pop-fila rojo"><IconoCategoria cat="festivo" size={14} /> <span><b>{fest[f]}</b><small>Día festivo</small></span></div>}
          {fila.noLab.has(f) && !fest[f] && <div className="cal-pop-fila gris"><IconoCategoria cat="descanso" size={13} /> Día de descanso</div>}
          {evs.map((e, i) => (
            <div key={i} className="cal-pop-fila">
              <span className="cal-pop-ico" style={e.lado ? { background: colorDe(e), color: '#fff' } : estiloEstado(e.cat, e.estado)}>
                {e.estado === 'solicitado' ? <Clock size={13} strokeWidth={2.4} />
                  : e.estado === 'validado' ? <CircleCheck size={13} strokeWidth={2.4} /> : <IconoCategoria cat={e.cat} size={13} />}
              </span>
              <span>
                <b>{etiqueta(e)}</b>
                <small>{[e.estado === 'solicitado' ? 'Pendiente · en espera de aprobación' : e.estado === 'validado' ? 'Aprobado'
                  : e.estado && e.estado !== 'registrada' && ESTADOS[e.estado],
                  horaEvento(e),
                  e.cat === 'vacaciones' && e.periodo && `Periodo ${e.periodo}${e.anterior ? ' (no es el que está en curso)' : ''}`].filter(Boolean).join(' · ')}</small>
              </span>
            </div>
          ))}
        </div>
        {onDia && (evs.length > 0 || fiesta || extras.length > 0) && <div className="cal-pop-pie">Clic para ver los detalles</div>}
      </div>,
      document.body,
    )
  }

  const porAnio = escala === 'anio'
  // La cuadrícula (personas × días) no depende de la ventanita: al pasar el mouse solo cambia `pop`, y sin esto se
  // volvían a dibujar todas las casillas en cada día que tocaba el mouse
  const rejilla = useMemo(() => (
      <div className="vg-grid">
        <div className="vg-cab vg-esquina"><b>{porAnio ? anio : `${MESES[mes]} ${anio}`}</b></div>
        {porAnio
          ? MESES.map((nm, m) => (
            <div key={nm} className={`vg-cab ${`${anio}-${String(m + 1).padStart(2, '0')}` === hoy.slice(0, 7) ? 'hoy' : ''}`}>
              <b>{nm.slice(0, 3)}</b>
            </div>
          ))
          : fechas.map((f) => {
            const dow = (parseISO(f).getDay() + 6) % 7
            return (
              <div key={f} className={`vg-cab ${f === hoy ? 'hoy' : ''} ${fest[f] ? 'fest' : ''}`}>
                <small>{DIAS_SEMANA[dow]}</small><b>{Number(f.slice(8))}</b>
              </div>
            )
          })}
        {filas.map((fila) => (
          <Fragment key={fila.persona.id}>
            {persona(fila)}
            {porAnio ? MESES.map((nm, m) => celdaMes(fila, m)) : fechas.map((f) => celda(fila, f))}
          </Fragment>
        ))}
        {!porAnio && filas.length > 0 && rol?.grupos?.some((g) => Object.keys(g.dias).length || g.areas?.some((a) => Object.keys(a.dias).length)) && (() => {
          // Cada grupo; con el + se despliegan sus áreas. Un área sin horario propio esa semana trabaja el del grupo
          const renglones = rol.grupos.filter((g) => Object.keys(g.dias).length || g.areas?.some((a) => Object.keys(a.dias).length)).flatMap((g) => [
            { ...g, clave: `${g.id}`, cambios: g.cambios || [] },
            ...(abiertos.has(g.id) ? (g.areas || []).map((a) => ({ ...a, clave: `${g.id}-${a.subgrupo_id}`, grupo: g, color: g.color, cambios: [],
              dias: Object.fromEntries(fechas.filter((f) => a.dias[f] !== undefined || g.dias[f] !== undefined).map((f) => [f, a.dias[f] ?? g.dias[f]])) })) : []),
          ])
          return (
            <>
              <div className="vg-rol-tit">Rol de turnos</div>
              {renglones.map((g) => (
                <Fragment key={`rol${g.clave}`}>
                  {g.grupo
                    ? <div className="vg-rol-grupo area" title={`${g.grupo.nombre} · ${g.nombre}: ${g.total_miembros} pers.`}>{g.nombre}<small>{g.total_miembros}</small></div>
                    : <div className="vg-rol-grupo" style={{ borderLeftColor: g.color }}>
                      {g.areas?.length > 0
                        ? <button type="button" className="vg-rol-mas" onClick={() => desplegar(g.id)} title={abiertos.has(g.id) ? 'Ocultar áreas' : 'Ver sus áreas'}>
                          {abiertos.has(g.id) ? <Minus size={12} /> : <Plus size={12} />}</button>
                        : <span className="vg-rol-mas vacio" />}
                      <b>{g.nombre}</b>
                    </div>}
                  {fechas.map((f) => {
                    if (g.dias[f] === undefined) return <div key={f} className="vg-rol-dia vacio" />  // semana sin asignar
                    const t = rol.turnos.find((x) => x.id === g.dias[f])
                    const trabaja = g.dias[f] === null  // trabaja, pero el grupo no tiene un solo turno
                    return (
                      <div key={f} className={`vg-rol-dia ${t ? colorTurno(rol.turnos, t.id) : trabaja ? '' : 'descanso'}`}
                        title={`${g.grupo ? `${g.grupo.nombre} · ` : ''}${g.nombre} · ${fmtFecha(f)}: ${t ? `${t.nombre} ${t.hora_entrada}–${t.hora_salida}` : trabaja ? 'trabaja' : 'descansa'}${g.cambios.includes(f) ? ' (cambiado)' : ''}${g.grupo && rol.grupos.find((x) => x.id === g.grupo.id).areas.find((a) => a.subgrupo_id === g.subgrupo_id).dias[f] !== undefined ? ' (horario propio del área)' : ''}`}>
                        {t ? letraTurno(rol.turnos, t.id) : trabaja ? 'T' : '·'}
                      </div>
                    )
                  })}
                </Fragment>
              ))}
            </>
          )
        })()}
      </div>
  ), [filas, anio, mes, escala, foco, rol, abiertos, onDia, onPersona, festivos]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`vg ${porAnio ? 'vg-anio' : ''}`} style={{ '--dias': porAnio ? 12 : total }}>
      {rejilla}
      {!filas.length && <div className="vg-cargando">{(cargando ?? true) ? 'Cargando…' : 'Nadie coincide con la búsqueda.'}</div>}
      {ventanita()}
    </div>
  )
}
