import { Fragment, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleCheck, Clock } from 'lucide-react'
import Avatar from './Avatar'
import IconoCategoria from './IconoCategoria'
import { CATEGORIAS, DIAS_SEMANA, ESTADOS, PERMISO_CAPA, estiloEstado, fmtFecha, hoyISO, MESES, nombreCorto, parseISO, toISO } from '../utils'

// Color, icono y orden de un evento como en el calendario de Mis vacaciones (permisos juntos, en café)
const colorDe = (e) => (e.permiso ? PERMISO_CAPA.color : CATEGORIAS[e.cat]?.color || '#888')
const iconoDe = (e) => (e.permiso ? 'permisos' : e.cat === 'consulta_medica' ? 'consulta' : e.cat)
const ORDEN = ['incapacidad', 'vacaciones', 'home_office']
const orden = (e) => { const i = ORDEN.indexOf(e.cat); return i >= 0 ? i : e.permiso ? 3 : 4 }
function estiloCelda(e) {
  const c = colorDe(e)
  if (e.estado === 'borrador') return { background: '#fff', color: c, boxShadow: `inset 0 0 0 1.5px ${c}` }
  if (e.estado === 'solicitado') return { background: `${c}38`, color: c, boxShadow: `inset 0 0 0 1px ${c}80` }
  return { background: c, color: '#fff' }
}
const etiqueta = (e) => (e.tipo_nombre && e.cat === 'otro_permiso' ? e.tipo_nombre : CATEGORIAS[e.cat]?.label || e.tipo_nombre)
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
const nombreDe = (k) => (k === 'permisos' ? PERMISO_CAPA.label : CATEGORIAS[k]?.label || k)

/**
 * Vista «General» dentro del calendario de Mis vacaciones: una fila por persona, con los mismos colores, iconos y
 * estados (palomita / reloj) del calendario. Solo muestra a quien se está viendo: yo, un integrante o todo mi equipo.
 * - `filas`: [{persona, eventos: {fecha: [evento]}, extras: {fecha: [{tipo: 'aniversario'|'cumpleanos', titulo}]}, noLab: Set,
 *   festivos?: [{fecha, nombre}] (los de su sede; si no, `festivos`)}]
 * - `escala`: 'mes' (una columna por día) o 'anio' (una columna por mes, con cuántos días de cada cosa; clic → `irMes(m)`).
 * - `mes`: 0 a 11 · `foco`: capa elegida · `onDia(fecha, persona)`: clic en un día con algo (abre sus detalles).
 */
export default function VistaGeneral({ anio, mes, filas = [], festivos = [], foco = null, onDia, onPersona, escala = 'mes', irMes }) {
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
  const [fc, fe] = (foco || '').split(':')
  const visibles = (evs = []) => evs.filter((e) => !foco
    || ((fc === e.cat || (fc === 'consulta' && e.cat === 'consulta_medica') || (fc === 'permisos' && e.permiso))
      && (!fe || e.estado === fe)))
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
        title={[fila.persona.nombre, fila.persona.puesto].filter(Boolean).join(' · ') + (onPersona ? ' — clic para ver su ficha' : '')}
        {...(onPersona ? { role: 'button', tabIndex: 0, onClick: () => onPersona(fila),
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPersona(fila) } } } : {})}>
        <Avatar usuario={fila.persona} tam={26} />
        <span>
          <b>{fila.persona.nombre}</b>
          {fila.persona.puesto && <small>{fila.persona.puesto}</small>}
          <span className="vg-cuenta" title={`Días tomados ${periodo}: ${cuenta.map(([k, n]) => `${nombreDe(k)} ${n}`).join(' · ')}`}>
            {cuenta.map(([k, n]) => (
              <span key={k} className={n ? '' : 'cero'} style={{ '--c': k === 'permisos' ? PERMISO_CAPA.color : CATEGORIAS[k].color }}>
                <IconoCategoria cat={k} size={10} strokeWidth={2.4} />{n}
              </span>
            ))}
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
        const k = iconoDe(e)
        const x = (g[k] ||= { k, color: colorDe(e), total: 0, aprobados: 0, pendientes: 0, orden: orden(e) })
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
    const iconos = PRINCIPALES.map((k) => grupos.find((g) => g.k === k)).filter(Boolean)
    const puntos = [
      ...grupos.filter((g) => !PRINCIPALES.includes(g.k)).map((g) => ({ k: g.k, color: g.color })),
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
            <IconoCategoria cat={g.k} size={11} strokeWidth={2.4} />{g.total}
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
              <span className="cal-pop-ico" style={{ background: g.color, color: '#fff' }}><IconoCategoria cat={g.k} size={13} /></span>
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
    // Sin evento, el cuadro es del festivo, del aniversario o del cumpleaños (en ese orden); lo demás va en puntos
    const marca = !p && (fiesta ? 'festivo' : extras[0]?.tipo)
    const clases = ['vg-dia']
    if (fila.noLab.has(f)) clases.push('descanso')
    if (fiesta) clases.push('festivo')
    if (f === hoy) clases.push('hoy')
    if (f < hoy) clases.push('pasado')
    if (p) clases.push('con-evento')
    else if (marca) clases.push('con-marca')
    if (p?.cat === 'vacaciones' && p.anterior) clases.push('anterior')
    if (foco && !p && !marca) clases.push('atenuado')
    const conInfo = !!p || !!marca
    if (conInfo && onDia) clases.push('clic')
    const puntos = [
      ...evs.slice(1).map((e) => colorDe(e)),
      ...(p && fiesta ? [CATEGORIAS.festivo.color] : []),
      ...extras.filter((x) => x.tipo !== marca).map((x) => CATEGORIAS[x.tipo].color),
    ].slice(0, 4)
    return (
      <div key={f} className={clases.join(' ')} style={p ? estiloCelda(p) : marca ? TONOS[marca] : undefined}
        onMouseEnter={conInfo || fila.noLab.has(f) ? (e) => setPop({ fila, f, r: e.currentTarget.getBoundingClientRect() }) : undefined}
        onMouseLeave={() => setPop(null)}
        onClick={conInfo && onDia ? () => { setPop(null); onDia(f, fila.persona) } : undefined}>
        {p ? <IconoCategoria cat={iconoDe(p)} size={13} strokeWidth={2.3} />
          : marca ? <IconoCategoria cat={marca} size={13} />
            : fila.noLab.has(f) ? <IconoCategoria cat="descanso" size={12} /> : null}
        {p && ['solicitado', 'validado'].includes(p.estado) && (
          <span className={`vg-estado ${p.estado === 'validado' ? 'ok' : 'espera'}`} aria-hidden="true">
            {p.estado === 'validado' ? <Check size={8} strokeWidth={4} /> : <Clock size={8} strokeWidth={3.4} />}
          </span>
        )}
        {puntos.length > 0 && (
          <span className="cd-marcas" aria-hidden="true">
            {puntos.map((c, i) => <i key={i} style={{ background: c }} />)}
          </span>
        )}
      </div>
    )
  }

  function ventanita() {
    if (!pop) return null
    if (pop.m != null) return ventanitaMes()
    const { fila, f, r } = pop
    const fest = festDe(fila)
    const evs = visibles(fila.eventos[f])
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
          {fiesta && <div className="cal-pop-fila rojo"><IconoCategoria cat="festivo" size={14} /> <span><b>{fest[f]}</b><small>Día festivo</small></span></div>}
          {fila.noLab.has(f) && !fest[f] && <div className="cal-pop-fila gris"><IconoCategoria cat="descanso" size={13} /> Día de descanso</div>}
          {evs.map((e, i) => (
            <div key={i} className="cal-pop-fila">
              <span className="cal-pop-ico" style={estiloEstado(e.cat, e.estado)}>
                {e.estado === 'solicitado' ? <Clock size={13} strokeWidth={2.4} />
                  : e.estado === 'validado' ? <CircleCheck size={13} strokeWidth={2.4} /> : <IconoCategoria cat={e.cat} size={13} />}
              </span>
              <span>
                <b>{etiqueta(e)}</b>
                <small>{[e.estado === 'solicitado' ? 'Pendiente · en espera de aprobación' : e.estado === 'validado' ? 'Aprobado'
                  : e.estado && e.estado !== 'registrada' && ESTADOS[e.estado],
                  e.hora_inicio && e.cat !== 'home_office' && e.hora_inicio].filter(Boolean).join(' · ')}</small>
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
  return (
    <div className={`vg ${porAnio ? 'vg-anio' : ''}`} style={{ '--dias': porAnio ? 12 : total }}>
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
      </div>
      {!filas.length && <div className="vg-cargando">Cargando…</div>}
      {ventanita()}
    </div>
  )
}
