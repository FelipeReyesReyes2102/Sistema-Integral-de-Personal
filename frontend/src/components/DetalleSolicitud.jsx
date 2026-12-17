import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays } from 'lucide-react'
import { api } from '../api'
import Avatar from './Avatar'
import IconoCategoria from './IconoCategoria'
import Modal from './Modal'
import { DiasPermuta } from './PermutaModal'
import {
  CATEGORIAS, ESTADOS, ESTADOS_INCAPACIDAD, PERMISO_CAPA, TIPOS_INCAPACIDAD, TIPOS_NOMINA, fmtFecha, nombreTipo, hhmm, num,
} from '../utils'

/** Lo demás de ese día que no es una solicitud: cumpleaños, aniversario o salida tarde. `items`: [{cat, texto}] */
export function DelDia({ items }) {
  return (
    <ul className="apr-det-dia">
      {items.map((x, i) => (
        <li key={i} style={{ '--c': CATEGORIAS[x.cat]?.color }}><IconoCategoria cat={x.cat} size={15} /> {x.texto}</li>
      ))}
    </ul>
  )
}

export const rango = (d, h) => (!h || h === d ? fmtFecha(d) : `${fmtFecha(d)} – ${fmtFecha(h)}`)
const plural = (n, s) => `${num(n)} ${s}${Number(n) === 1 ? '' : 's'}`
const fechaHora = (x) => (x ? new Date(x).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : null)

/** Lleva cada solicitud (de su propio endpoint) a una forma común para listas y para el detalle. */
export function normalizar(clase, s) {
  const base = { clase, s, key: `${clase}-${s.id}`, nombre: s.usuario_nombre, comentario: null, sub: null }
  if (clase === 'vacaciones') {
    return {
      ...base, grupo: 'vacaciones', cat: 'vacaciones', color: CATEGORIAS.vacaciones.color, etiqueta: 'Vacaciones',
      sub: s.periodo_nombre, desde: s.fecha_inicio, hasta: s.fecha_fin, comentario: s.comentario,
      duracion: s.por_horas ? `${num(s.horas)} h` : plural(s.dias_habiles, 'día'),
      duracionSub: s.por_horas ? 'por horas' : `${num(s.horas)} h`,
    }
  }
  if (clase === 'permisos') {
    const ho = s.tipo === 'home_office'
    const eq = s.tipo === 'salida_de_equipo'  // se pide como permiso, pero va aparte
    const cat = ho ? 'home_office' : eq ? 'salida_equipo' : s.tipo === 'consulta_medica' ? 'consulta_medica' : CATEGORIAS[s.tipo] ? s.tipo : 'otro_permiso'
    const lote = s.dias_lote || (s.lote_fechas?.length > 1 ? s.lote_fechas : null)
    if (s.tipo === 'permuta') {
      const trab = (s.permuta || []).filter((x) => x.tipo === 'trabajo').length
      const desc = (s.permuta || []).filter((x) => x.tipo === 'saldo' || x.descanso).length
      return {
        ...base, grupo: 'permisos', cat: 'otro_permiso', color: PERMISO_CAPA.color, etiqueta: nombreTipo(s), sub: 'Permuta de día',
        desde: s.fecha, hasta: s.fecha_fin || s.fecha, comentario: s.motivo, permuta: s.permuta || [],
        duracion: trab ? `${plural(trab, 'día')} a trabajar` : plural(desc, 'día'), duracionSub: trab ? `${desc} con descanso elegido` : 'con su saldo',
      }
    }
    return {
      ...base, grupo: ho ? 'home_office' : eq ? 'salida_equipo' : 'permisos', cat,
      color: ho ? CATEGORIAS.home_office.color : eq ? CATEGORIAS.salida_equipo.color : PERMISO_CAPA.color,
      etiqueta: ho ? 'Home office' : nombreTipo(s), sub: ho ? 'Trabajo desde casa' : eq ? 'Equipo de la empresa' : 'Permiso',
      desde: lote ? lote[0] : s.fecha, hasta: lote ? lote[lote.length - 1] : s.fecha_fin || s.fecha,
      comentario: s.motivo, lote,
      duracion: lote ? plural(lote.length, 'día') : s.por_dias ? plural(s.dias ?? 1, 'día') : `${num(s.horas)} h`,
      duracionSub: lote ? 'una sola aprobación' : s.por_dias ? 'laborales' : `${hhmm(s.hora_inicio)} – ${hhmm(s.hora_fin)}`,
    }
  }
  if (clase === 'incapacidades') {
    return {
      ...base, grupo: 'incapacidad', cat: 'incapacidad', color: CATEGORIAS.incapacidad.color, etiqueta: 'Incapacidad',
      sub: TIPOS_INCAPACIDAD[s.tipo] || s.tipo, desde: s.fecha_inicio, hasta: s.fecha_fin,
      comentario: s.observaciones || (s.folio ? `Folio ${s.folio}` : null),
      duracion: plural(s.dias, 'día'), duracionSub: 'naturales',
    }
  }
  return {
    ...base, grupo: 'equipo', cat: 'equipo', color: CATEGORIAS.equipo.color, etiqueta: 'Salida de equipo',
    sub: [s.tipo_equipo, s.marca].filter(Boolean).join(' · ') || null, desde: s.fecha_inicio, hasta: s.fecha_fin,
    comentario: s.justificacion, duracion: null, duracionSub: null,
  }
}

/** Estado visible: «Aprobada por el jefe» (GH) o «Aprobada · falta GH» (jefe) cuando aún falta GH. */
export const estadoDe = (it, admin) => (it.s.falta_gh
  ? { clase: 'solicitado', txt: admin ? 'Aprobada por el jefe' : 'Aprobada · falta GH' }
  : { clase: it.s.estado, txt: (it.clase === 'incapacidades' && ESTADOS_INCAPACIDAD[it.s.estado]) || ESTADOS[it.s.estado] || it.s.estado })

/**
 * Vacaciones y home office (mismo diseño que la entrada y salida del día): tarjeta con barra de color, las fechas y los
 * días a la derecha; abajo solo días, fechas, periodo (vacaciones), quién autorizó y el comentario. Sin firma.
 */
function Tarjeta({ it, est, notas, quien }) {
  const s = it.s
  const vac = it.clase === 'vacaciones'
  const dias = vac ? (s.por_horas ? `${num(s.horas)} h` : plural(s.dias_habiles, 'día')) : plural(s.dias ?? 1, 'día')
  // Quién la autorizó: el jefe y GH (si son distintos); pendiente, a quién le toca; rechazada, quién la negó
  const jefe = s.aprobado_jefe_nombre
  const gh = s.revisado_por_nombre
  const autorizo = s.estado === 'validado'
    ? ['Autorizó', jefe && gh && jefe !== gh ? `${jefe} (jefe) · ${gh} (GH)` : gh || jefe || s.aprobador_nombre || 'Administración']
    : s.estado === 'rechazado' ? ['Rechazó', gh || jefe || '—']
      : s.estado === 'cancelado' ? ['Autorizó', gh || jefe || '—']
        : ['Lo autoriza', jefe ? `${jefe} (jefe) · falta GH` : s.aprobador_nombre || 'Administración']
  const datos = [
    [vac ? 'Días tomados' : 'Días', `${dias}${vac && s.por_horas ? ' (por horas)' : ''}`],
    ['Fechas', rango(it.desde, it.hasta)],
    vac && ['Periodo', s.periodo_nombre],
    autorizo,
  ].filter(Boolean)
  return (
    <>
      {quien}
      <section className="da-lado" style={{ '--c': it.color }}>
        <div className="da-cab">
          <i><IconoCategoria cat={it.cat} size={16} /></i>
          <div>
            <small>{it.etiqueta}{vac ? (s.periodo_nombre ? ` · ${s.periodo_nombre}` : '') : ' · Trabajo desde casa'}</small>
            <b>{rango(it.desde, it.hasta)}</b>
            <span>{est.txt}</span>
          </div>
          <em className="da-tiempo">{dias}</em>
        </div>
        <dl className="da-datos">
          {datos.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}
          <div className="da-ancho"><dt>Comentario</dt><dd>{it.comentario || 'Sin comentario'}</dd></div>
          {notas.map(([k, v]) => <div key={k} className="da-ancho"><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </section>
    </>
  )
}

/**
 * Ventana flotante con todo el detalle de una solicitud (vacaciones, home office, permiso, incapacidad o salida de
 * equipo): quién la pidió, fechas, duración, comentario, quién la aprobó o revisó, motivo del rechazo y firma.
 * - `it`: la solicitud ya normalizada (`normalizar`). Con `otras` (varias el mismo día) se puede cambiar entre ellas.
 * - `pie`: botones del pie (por omisión, «Cerrar»).
 */
export default function DetalleSolicitud({ it, admin = false, onClose, pie = null, otras = null, onCambiar, rutaCalendario = null, delDia = [] }) {
  const navigate = useNavigate()
  const [firma, setFirma] = useState(null)
  const s = it.s
  useEffect(() => {
    setFirma(null)
    if (s.tiene_firma && it.clase !== 'vacaciones' && s.tipo !== 'home_office') api(`/${it.clase}/${s.id}/firma`).then((r) => setFirma(r.firma || '')).catch(() => setFirma(''))
  }, [it.key])

  const est = estadoDe(it, admin)
  // Siempre los mismos seis datos, en el mismo orden (con «—» si no hay); el tercero depende del tipo
  const tercero = it.clase === 'vacaciones' ? ['Periodo', s.periodo_nombre]
    : it.clase === 'incapacidades' ? ['Tipo', TIPOS_INCAPACIDAD[s.tipo] || s.tipo]
      : it.clase === 'equipos' ? ['Equipo', [s.tipo_equipo, s.marca, s.modelo].filter(Boolean).join(' · ')]
        : it.lote ? ['Días', it.lote.map((f) => fmtFecha(f)).join(', ')]
          : !s.por_dias ? ['Horario', `${hhmm(s.hora_inicio)} – ${hhmm(s.hora_fin)}`]
            : ['Departamento', s.departamento]
  const reviso = s.revisado_por_nombre ? [s.revisado_por_nombre, fechaHora(s.fecha_revision)].filter(Boolean).join(' · ')
    : s.aprobado_jefe_nombre ? `${s.aprobado_jefe_nombre} (jefe) · falta GH`
      : s.estado === 'solicitado' ? 'Pendiente' : null
  const datos = [
    ['Fechas', rango(it.desde, it.hasta)],
    ['Duración', it.duracion ? `${it.duracion}${it.duracionSub ? ` · ${it.duracionSub}` : ''}` : null],
    tercero,
    ['Solicitada', fechaHora(s.creado)],
    ['Aprueba', it.clase === 'incapacidades' ? s.aprobador_nombre || 'GH' : s.aprobador_nombre || 'Administración'],
    ['Revisó', reviso],
    // Lo que solo traen algunas solicitudes va después, en la misma cuadrícula
    s.tipo_nomina && ['En nómina', TIPOS_NOMINA[s.tipo_nomina] || s.tipo_nomina],
    s.registrado_por_nombre && ['Registrado en caseta', s.registrado_por_nombre],
    it.clase === 'incapacidades' && s.medico_nombre && ['Registró', s.medico_nombre],
    s.fecha_inicio_original && ['Fechas del médico', `${rango(s.fecha_inicio_original, s.fecha_fin_original)} (${plural(s.dias_original, 'día')})`],
    s.paso_actual && ['Paso actual', s.paso_actual],
  ].filter(Boolean)
  const notas = [
    s.observaciones && it.clase === 'permisos' && ['Observaciones', s.observaciones],
    s.nota_revision && ['Nota de la revisión', s.nota_revision],
    (s.motivo_rechazo || s.motivo_rechazo_pendiente) && ['Motivo del rechazo', s.motivo_rechazo || 'Falta capturar el motivo'],
    s.cancelacion_solicitada && ['Pidió cancelarla', s.cancelacion_motivo || 'Sin motivo'],
  ].filter(Boolean)
  const tarjeta = it.clase === 'vacaciones' || it.cat === 'home_office'

  return (
    <Modal titulo="Detalle de la solicitud" onClose={onClose}
      pie={pie || <button className="btn" onClick={onClose}>Cerrar</button>}>
      <div className="apr-det" style={{ '--c': it.color }}>
        {otras?.length > 1 && (
          <div className="apr-tipos apr-det-otras" role="group" aria-label="Solicitudes de ese día">
            {otras.map((o) => (
              <button key={o.key} className={o.key === it.key ? 'activo' : ''} style={{ '--c': o.color }} onClick={() => onCambiar?.(o)}>
                <IconoCategoria cat={o.cat} size={14} /> {o.etiqueta}
              </button>
            ))}
          </div>
        )}
        {delDia.length > 0 && <DelDia items={delDia} />}
        {tarjeta ? <Tarjeta it={it} est={est} notas={notas} quien={(
          <div className="apr-det-quien">
            <Avatar usuario={{ id: s.usuario_id, nombre: it.nombre }} tam={40} />
            <div>
              <b>{it.nombre}</b>
              {s.usuario_numero && <small>No. {s.usuario_numero}{s.usuario_departamento ? ` · ${s.usuario_departamento}` : ''}</small>}
            </div>
            <button className="btn btn-sm" onClick={() => navigate(rutaCalendario || `${admin ? '/empleados' : '/mi-equipo'}/${s.usuario_id}/vacaciones`)}>
              <CalendarDays size={14} /> {rutaCalendario ? 'Ver en mi calendario' : 'Ver su calendario'}
            </button>
          </div>
        )} /> : (<>
        <div className="apr-det-cab">
          <i className="apr-icono grande"><IconoCategoria cat={it.cat} size={22} /></i>
          <div>
            <b>{it.etiqueta}</b>
            <small>{it.sub || CATEGORIAS[it.cat]?.label || 'Solicitud'}</small>
          </div>
          <span className={`pill ${est.clase}`}>{est.txt}</span>
        </div>
        <div className="apr-det-quien">
          <Avatar usuario={{ id: s.usuario_id, nombre: it.nombre }} tam={40} />
          <div>
            <b>{it.nombre}</b>
            {s.usuario_numero && <small>No. {s.usuario_numero}{s.usuario_departamento ? ` · ${s.usuario_departamento}` : ''}</small>}
          </div>
          {it.clase !== 'equipos' && (
            <button className="btn btn-sm" onClick={() => navigate(rutaCalendario || `${admin ? '/empleados' : '/mi-equipo'}/${s.usuario_id}/vacaciones`)}>
              <CalendarDays size={14} /> {rutaCalendario ? 'Ver en mi calendario' : 'Ver su calendario'}
            </button>
          )}
        </div>
        <dl className="apr-datos">
          {datos.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || <span className="apr-sin">—</span>}</dd></div>)}
        </dl>
        {it.permuta?.length > 0 && <div className="apr-texto"><dt>Días de la permuta</dt><dd><DiasPermuta dias={it.permuta} /></dd></div>}
        <div className="apr-texto"><dt>Comentario</dt><dd>{it.comentario || <span className="muted">Sin comentario</span>}</dd></div>
        {notas.map(([k, v]) => (
          <div key={k} className={`apr-texto ${k === 'Motivo del rechazo' ? 'rechazo' : ''}`}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
        <div className="apr-texto"><dt>Firma</dt>
          <dd>
            <div className="apr-firma-caja">
              {!s.tiene_firma ? <span className="muted">Sin firma</span>
                : firma === null ? <span className="muted">Cargando…</span>
                  : firma ? <img src={firma} alt="Firma" /> : <span className="muted">Sin firma</span>}
            </div>
          </dd>
        </div>
        </>)}
      </div>
    </Modal>
  )
}
