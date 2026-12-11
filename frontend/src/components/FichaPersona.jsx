import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, CalendarRange, CircleCheck, Clock, Gift, Hourglass, IdCard, TriangleAlert, UserRound } from 'lucide-react'
import { api } from '../api'
import Avatar from './Avatar'
import Modal from './Modal'
import IconoCategoria from './IconoCategoria'
import { CATEGORIAS, PERMISO_CAPA, SEMAFORO, eventosPorFecha, fmtFecha, enHoras, fmtMinutos, hoyISO, num, parseISO, toISO } from '../utils'

// Saldo en días de la jornada; si sobra una fracción, en días y horas (28 h en jornada de 12 h -> «2 d 4 h»)
function dias(horas, hd) {
  if (!hd) return num(horas)
  const d = Math.floor((horas + 1e-6) / hd)
  const h = Math.round((horas - d * hd) * 100) / 100
  return h > 0.01 ? `${d} d ${num(h)} h` : `${d} d`
}

const PRINCIPALES = [
  ['vacaciones', 'Vacaciones', (e) => e.cat === 'vacaciones'],
  ['home_office', 'Home office', (e) => e.cat === 'home_office'],
  ['permisos', 'Permisos', (e) => e.permiso],
  ['incapacidad', 'Incapacidad', (e) => e.cat === 'incapacidad'],
]
const colorDe = (k) => (k === 'permisos' ? PERMISO_CAPA.color : CATEGORIAS[k]?.color)

/**
 * Ficha flotante de una persona (Calendario general): sus datos clave, el saldo de vacaciones de sus periodos
 * vigentes con el periodo largo, lo que lleva en el año que se ve y lo próximo. Todo en una ventana, sin scroll.
 * `fila`: la fila de la vista General (persona y sus eventos del año que se ve). Desde otra pantalla basta `persona`:
 * sus eventos del año se consultan aquí.
 */
export default function FichaPersona({ fila: filaDada, persona, anio = new Date().getFullYear(), onClose }) {
  const navigate = useNavigate()
  const [eventosPropios, setEventosPropios] = useState({})
  const fila = filaDada || { persona, eventos: eventosPropios }
  const id = fila.persona.id
  useEffect(() => {
    if (filaDada) return
    setEventosPropios({})
    api('/calendario/general', { query: { anio, q: persona.numero_empleado || persona.nombre, todos: true } })
      .then((d) => {
        const todos = eventosPorFecha(d)
        const suyos = {}
        for (const [f, evs] of Object.entries(todos)) { const xs = evs.filter((e) => e.usuario_id === id); if (xs.length) suyos[f] = xs }
        setEventosPropios(suyos)
      }).catch(() => {})
  }, [id, anio])
  const [u, setU] = useState(null)
  const [periodos, setPeriodos] = useState(null)
  const [vacs, setVacs] = useState([])
  const [error, setError] = useState('')
  const [deuda, setDeuda] = useState(null)  // horas que debe por reposición de tiempo (si quien consulta puede verlo)
  useEffect(() => {
    setDeuda(null)
    api('/horas-extra/deuda', { query: { usuario_id: id } }).then(setDeuda).catch(() => {})
  }, [id])
  useEffect(() => {
    Promise.all([api(`/usuarios/${id}`), api('/periodos', { query: { usuario_id: id } }), api('/vacaciones', { query: { usuario_id: id } })])
      .then(([x, ps, vs]) => { setU(x); setPeriodos(ps); setVacs(vs) })
      .catch((e) => { setError(e.message); setPeriodos((p) => p || []) })  // con el error a la vista, no se queda «Cargando…»
  }, [id])

  const hoy = hoyISO()
  // Lo del año: días aprobados y por aprobar de cada rubro, y los permisos por tipo
  const anual = useMemo(() => {
    const r = Object.fromEntries(PRINCIPALES.map(([k]) => [k, { ok: 0, pend: 0 }]))
    const tipos = {}
    // Retardos, salidas después de su hora y salidas temprano (de su entrada y salida del día): cuántas y el tiempo
    const tarde = { retardos: { n: 0, min: 0, rojo: 0 }, despues: { n: 0, min: 0, rojo: 0 }, temprano: { n: 0, min: 0, rojo: 0 } }
    for (const [f, evs] of Object.entries(fila.eventos || {})) {
      if (!f.startsWith(String(anio))) continue
      for (const e of evs) {
        const k = !e.lado || !e.incidencia ? null : e.lado === 'entrada' ? 'retardos' : e.resultado === 'despues' ? 'despues' : 'temprano'
        if (k) {
          tarde[k].n += 1
          tarde[k].min += Math.abs(e.minutos || 0)
          if (e.semaforo === 'rojo') tarde[k].rojo += 1
        }
        const ok = e.estado === 'validado'
        if (!ok && e.estado !== 'solicitado') continue
        for (const [k, , es] of PRINCIPALES) if (es(e)) r[k][ok ? 'ok' : 'pend'] += 1
        if (e.permiso) {
          const t = (tipos[e.tipo_nombre || CATEGORIAS[e.cat]?.label || e.cat] ||= { n: 0, color: CATEGORIAS[e.cat]?.color })
          t.n += 1
        }
      }
    }
    return { r, tarde, tipos: Object.entries(tipos).sort((a, b) => b[1].n - a[1].n) }
  }, [fila, anio])

  // Lo próximo (desde hoy): cada solicitud una vez, con su rango de fechas
  const proximos = useMemo(() => {
    const por = new Map()
    for (const [f, evs] of Object.entries(fila.eventos || {})) {
      if (f < hoy) continue
      for (const e of evs) {
        if (!['validado', 'solicitado'].includes(e.estado) || !(e.cat === 'vacaciones' || e.cat === 'home_office' || e.permiso)) continue
        const k = `${e.cat}-${e.id}`
        const x = por.get(k) || { e, ini: f, fin: f, n: 0 }
        x.ini = f < x.ini ? f : x.ini
        x.fin = f > x.fin ? f : x.fin
        x.n += 1
        por.set(k, x)
      }
    }
    return [...por.values()].sort((a, b) => a.ini.localeCompare(b.ini)).slice(0, 4)
  }, [fila, hoy])

  // Vacaciones del año: de sus solicitudes (como el saldo), no del calendario, que solo pinta sus días laborales de hoy
  const vacAnio = { ok: 0, pend: 0 }
  for (const v of vacs) {
    if (!String(v.fecha_inicio).startsWith(String(anio))) continue
    if (v.estado === 'validado') vacAnio.ok += v.horas
    else if (v.estado === 'solicitado') vacAnio.pend += v.horas
  }
  const vigentes = (periodos || []).filter((p) => p.vigente).sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))
  const hd = vigentes[0]?.horas_por_dia || 8
  // Con la política de horas activa su saldo se muestra en horas; si no, en días (y horas sueltas)
  const enH = enHoras(u, periodos)
  const sal = (h, d) => (enH ? `${num(h)} h` : dias(h, d))
  // El periodo en curso es el último que ya empezó; los demás vigentes son de un periodo anterior (caducan a los 18 meses)
  const enCurso = vigentes.filter((x) => !x.futuro && x.fecha_inicio <= hoy).at(-1)
  const diasPara = (iso) => Math.round((parseISO(iso) - parseISO(hoy)) / 86400000)
  const disponible = vigentes.reduce((t, p) => t + Math.max(p.horas_disponible, 0), 0)

  // Próximo aniversario (cuando se generan sus días nuevos)
  let aniversario = null
  if (u?.fecha_ingreso) {
    const ing = parseISO(u.fecha_ingreso)
    const hoyD = parseISO(hoy)
    let a = new Date(hoyD.getFullYear(), ing.getMonth(), ing.getDate())
    if (toISO(a) < hoy) a = new Date(hoyD.getFullYear() + 1, ing.getMonth(), ing.getDate())
    aniversario = { fecha: toISO(a), anios: a.getFullYear() - ing.getFullYear() }
  }

  const p = { ...fila.persona, ...(u || {}) }
  const sub = [p.puesto, p.departamento].filter(Boolean).join(' · ')

  return (
    <Modal titulo="Ficha del empleado" onClose={onClose} ancho
      pie={(
        <>
          <button className="btn" onClick={onClose}>Cerrar</button>
          <button className="btn btn-primary" onClick={() => navigate(`/mi-equipo/${id}/vacaciones`)}>
            <CalendarDays size={15} /> Ver su calendario
          </button>
        </>
      )}>
      <div className="fp">
        <div className="fp-cab">
          <Avatar usuario={p} tam={56} />
          <div className="fp-quien">
            <b>{p.nombre}</b>
            {sub && <span className="muted">{sub}</span>}
            <div className="fp-chips">
              {p.numero_empleado && <span><IdCard size={13} /> Nómina {p.numero_empleado}</span>}
              {p.grupo_nombre && <span className="fp-grupo" style={{ '--g': p.grupo_color || '#94a3b8' }}><i /> {p.grupo_nombre}</span>}
              {(p.turno_hoy || p.turno_nombre) && <span title={p.turno_hoy ? 'Turno que tiene hoy según el rol de su grupo' : undefined}><Clock size={13} /> Turno {p.turno_hoy || p.turno_nombre}</span>}
              {p.fecha_ingreso && <span><CalendarRange size={13} /> Ingreso {fmtFecha(p.fecha_ingreso, false)} · {p.antiguedad_anios} año{p.antiguedad_anios === 1 ? '' : 's'}</span>}
              {p.jefe_nombre && <span><UserRound size={13} /> Jefe: {p.jefe_nombre}</span>}
            </div>
          </div>
        </div>

        {error && <div className="alerta error">{error}</div>}

        <div className="fp-grid">
          <section className="fp-caja">
            <div className="fp-titulo"><IconoCategoria cat="vacaciones" size={15} /> Vacaciones</div>
            {!periodos ? <div className="muted">Cargando…</div> : (
              <>
                <div className="fp-saldo">
                  <b>{sal(disponible, hd)}</b>
                  <span>disponibles{vigentes.length > 1 ? ` entre ${vigentes.length} periodos` : ''}</span>
                </div>
                {vigentes.length === 0 && <div className="muted">Sin periodos vigentes.</div>}
                {vigentes.map((x) => {
                  const total = x.horas_total || 1
                  const pct = (h) => `${Math.max(0, Math.min(100, (h / total) * 100))}%`
                  const pend = x.horas_solicitado + x.horas_borrador
                  return (
                    <div key={x.id} className="fp-periodo">
                      <div className="fp-per-cab">
                        <b>Periodo {x.numero}</b>
                        <small>{fmtFecha(x.fecha_inicio, false)} · vence {fmtFecha(x.fecha_vencimiento, false)}</small>
                      </div>
                      <div className="fp-barra" aria-hidden="true">
                        <i style={{ width: pct(x.horas_validado) }} />
                        <i className="pend" style={{ width: pct(pend) }} />
                      </div>
                      <div className="fp-nums">
                        <span><small>Le tocan</small>{sal(x.horas_total, x.horas_por_dia)}</span>
                        <span><small>Tomados</small>{sal(x.horas_validado, x.horas_por_dia)}</span>
                        <span><small>Por aprobar</small>{sal(pend, x.horas_por_dia)}</span>
                        <span className="fuerte"><small>Le quedan</small>{sal(Math.max(x.horas_disponible, 0), x.horas_por_dia)}</span>
                      </div>
                      {enCurso && x.id !== enCurso.id && !x.futuro && x.horas_disponible > 0 && (() => {
                        const n = diasPara(x.fecha_vencimiento)
                        return (
                          <div className={`fp-caduca${n <= 50 ? ' pronto' : ''}`}>
                            <Hourglass size={14} />
                            {n <= 0 ? `Sus ${sal(x.horas_disponible, x.horas_por_dia)} caducan hoy`
                              : `Sus ${sal(x.horas_disponible, x.horas_por_dia)} caducan en ${n} día${n === 1 ? '' : 's'} (${fmtFecha(x.fecha_vencimiento, false)})`}
                          </div>
                        )
                      })()}
                      <div className={`fp-bloque ${x.bloque_cumplido ? 'ok' : 'falta'}`}>
                        {x.bloque_cumplido ? <CircleCheck size={14} /> : <TriangleAlert size={14} />}
                        {x.bloque_cumplido
                          ? `Periodo largo cumplido (${x.minimo_dias} días seguidos)${x.bloque_previo ? ' fuera de SIP-O' : ''}`
                          : x.horas_disponible >= x.minimo_dias * x.horas_por_dia
                            ? `Le falta su periodo largo: ${x.minimo_dias} días seguidos`
                            : `Le falta su periodo largo y ya no le alcanza (${x.minimo_dias} días seguidos)`}
                      </div>
                    </div>
                  )
                })}
                {aniversario && (
                  <div className="fp-aniv"><Gift size={14} /> Aniversario {fmtFecha(aniversario.fecha, false)}: cumple {aniversario.anios} año{aniversario.anios === 1 ? '' : 's'} y se generan sus días nuevos</div>
                )}
              </>
            )}
          </section>

          <section className="fp-caja">
            <div className="fp-titulo"><CalendarDays size={15} /> En {anio}</div>
            <div className="fp-tiles">
              {PRINCIPALES.map(([k, label]) => (
                <div key={k} className="fp-tile" style={{ '--c': colorDe(k) }}>
                  <IconoCategoria cat={k} size={16} />
                  <b>{k === 'vacaciones' ? sal(vacAnio.ok, hd) : anual.r[k].ok}</b>
                  <small>{label}{k === 'home_office' || k === 'incapacidad' ? ' (días)' : ''}</small>
                  {k === 'vacaciones'
                    ? vacAnio.pend > 0 && <em>+{sal(vacAnio.pend, hd)} por aprobar</em>
                    : anual.r[k].pend > 0 && <em>+{anual.r[k].pend} por aprobar</em>}
                </div>
              ))}
            </div>
            <div className="fp-tarde">
              {[['retardos', 'Retardos', 'entrada'], ['despues', 'Salió después de su hora', 'salida'], ['temprano', 'Salió temprano', 'salida']].map(([k, label, icono]) => {
                const t = anual.tarde[k]
                return (
                  <div key={k} className="fp-tarde-it" style={{ '--c': t.rojo ? SEMAFORO.rojo : t.n ? '#334155' : '#94a3b8' }}>
                    <IconoCategoria cat={icono} size={16} />
                    <span>
                      <small>{label}</small>
                      <b>{t.n}</b>
                      {t.rojo > 0 && <em>{t.rojo} fuera de horario o sin permiso</em>}
                    </span>
                    <span className="fp-tarde-tiempo">
                      <small>Acumulado</small>
                      <b>{fmtMinutos(t.min)}</b>
                    </span>
                  </div>
                )
              })}
            </div>
            {(() => {
              // Horas de más confirmadas en el año y lo que debe por reposición de tiempo
              const he = { pago: 0, tiempo: 0 }
              for (const [f, evs] of Object.entries(fila.eventos || {})) {
                if (!f.startsWith(String(anio))) continue
                for (const e of evs) if (e.cat === 'hora_extra' && e.confirmada && e.destino in he) he[e.destino] += Number(e.horas) || 0
              }
              if (!he.pago && !he.tiempo && !deuda?.debe) return null
              return (
                <div className="he-fp">
                  <IconoCategoria cat="hora_extra" size={15} />
                  <span><small>Horas extra</small><b>{num(he.pago)} h</b></span>
                  <span><small>Tiempo por tiempo</small><b>{num(he.tiempo)} h</b></span>
                  {deuda && <span className={deuda.debe ? 'debe' : ''}><small>Debe</small><b>{num(deuda.debe)} h</b></span>}
                </div>
              )
            })()}
            <div className="fp-sub">Permisos por tipo</div>
            {anual.tipos.length ? (
              <div className="fp-tipos">
                {anual.tipos.slice(0, 5).map(([t, x]) => (
                  <span key={t} style={{ '--c': x.color || PERMISO_CAPA.color }}><i />{t}<b>{x.n}</b></span>
                ))}
              </div>
            ) : <div className="muted fp-vacio">Sin permisos en {anio}.</div>}
            <div className="fp-sub">Lo próximo</div>
            {proximos.length ? (
              <ul className="fp-prox">
                {proximos.map(({ e, ini, fin, n }) => (
                  <li key={`${e.cat}-${e.id}`} style={{ '--c': e.permiso ? PERMISO_CAPA.color : CATEGORIAS[e.cat]?.color }}>
                    <IconoCategoria cat={e.permiso ? 'permisos' : e.cat} size={13} />
                    <span>{e.permiso ? (e.tipo_nombre || CATEGORIAS[e.cat]?.label) : CATEGORIAS[e.cat]?.label}{n > 1 ? ` · ${n} días` : ''}</span>
                    <small>{ini === fin ? fmtFecha(ini) : `${fmtFecha(ini)} al ${fmtFecha(fin)}`}</small>
                    {e.estado === 'solicitado' && <em>Por aprobar</em>}
                  </li>
                ))}
              </ul>
            ) : <div className="muted fp-vacio">Nada programado.</div>}
          </section>
        </div>
      </div>
    </Modal>
  )
}
