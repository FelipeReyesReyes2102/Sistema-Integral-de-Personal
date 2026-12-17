import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, Check, ChevronRight, ClipboardList, History, Inbox, Search, X } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import Avatar from '../components/Avatar'
import DetalleSolicitud, { estadoDe as estadoSol, normalizar, rango } from '../components/DetalleSolicitud'
import FormatoEquipo from '../components/FormatoEquipo'
import IconoCategoria from '../components/IconoCategoria'
import Modal from '../components/Modal'
import { DiasPermuta } from '../components/PermutaModal'
import {
  CATEGORIAS, DESVIACIONES, PERMISO_CAPA, TIPOS_INCAPACIDAD, TIPOS_NOMINA, fmtFecha,
  SALIDAS_EQUIPO, esTI, nombreTipo, hhmm, num, vistasDesde, marcarVistas,
} from '../utils'
import { confirmar, avisar } from '../components/Dialogos'
import { DeudaModal } from './HorasExtra'

/**
 * Por aprobar: dos pestañas, «Pendientes» (lo que espera mi respuesta) e «Historial» (lo ya resuelto).
 * Una sola lista con vacaciones, home office, permisos e incapacidades: quién lo pidió, qué pidió, fechas y
 * comentario, con Aprobar y Rechazar. Al hacer clic en una fila se abre una ventana con todo el detalle.
 * modo="jefe": solicitudes donde el usuario es el jefe aprobador. modo="admin": las de todas sus sedes.
 * modo="propio" (Mis solicitudes): lo que pidió el propio usuario, con quién lo aprueba y su estado (sin aprobar ni rechazar).
 */

// Filtros por tipo (mismo color e icono que en el calendario)
const TIPOS = [
  { k: 'vacaciones', label: 'Vacaciones', cat: 'vacaciones', color: CATEGORIAS.vacaciones.color },
  { k: 'home_office', label: 'Home office', cat: 'home_office', color: CATEGORIAS.home_office.color },
  { k: 'permisos', label: 'Permisos', cat: 'permisos', color: PERMISO_CAPA.color },
  { k: 'incapacidad', label: 'Incapacidades', cat: 'incapacidad', color: CATEGORIAS.incapacidad.color },
  { k: 'equipo', label: 'Salida de equipo (F-630-03)', cat: 'equipo', color: CATEGORIAS.equipo.color },
]

/** Permuta: vencimiento propuesto de los días que van a su saldo (el que ya tenga o el de 90 días). */
const venceSugerido = (s) => (s.permuta || []).find((x) => x.tipo === 'trabajo' && !x.descanso)?.vencimiento || null

export default function Solicitudes({ modo = 'jefe' }) {
  const admin = modo === 'admin'
  const propio = modo === 'propio'
  const { user } = useAuth()  // en "Todas", las salidas de equipo solo las ve TI
  const navigate = useNavigate()
  const verEquipos = SALIDAS_EQUIPO && (propio || !admin || esTI(user))
  const clases = ['vacaciones', 'permisos', 'incapacidades', ...(verEquipos ? ['equipos'] : [])]

  const [pestana, setPestana] = useState('pendientes')
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [tipo, setTipo] = useState('')
  const [buscar, setBuscar] = useState('')
  const [estadoHist, setEstadoHist] = useState('')
  const [anioHist, setAnioHist] = useState(new Date().getFullYear())
  const [detalle, setDetalle] = useState(null)
  const [rechazo, setRechazo] = useState(null)
  const [validarPermiso, setValidarPermiso] = useState(null)
  const [validarInc, setValidarInc] = useState(null)
  const [formatoEq, setFormatoEq] = useState(null)
  const [pendPropio, setPendPropio] = useState(0) // Mis solicitudes: cuántas esperan respuesta
  // Mis solicitudes: lo que cambió desde la última vez que entré se marca; al entrar quedan vistas
  const [vistoAntes] = useState(() => (propio ? vistasDesde(user) : ''))
  useEffect(() => {
    if (!propio) return
    api('/pendientes').then((r) => { marcarVistas(user, r.ahora); window.dispatchEvent(new Event('pendientes:refrescar')) }).catch(() => {})
  }, [propio])
  const esNuevo = (it) => propio && !!vistoAntes && [it.s.fecha_revision, it.s.fecha_aprobado_jefe].some((f) => f && f.slice(0, 19) > vistoAntes)

  const cargar = () => {
    setError('')
    setItems(null)
    const pendientes = pestana === 'pendientes'
    const query = propio ? {} : { ...(admin ? { todos: true } : { por_aprobar: true }), ...(pendientes ? { estado: 'solicitado' } : {}) }
    Promise.all(clases.map((c) => api(`/${c}`, { query }).then((l) => agruparLotes(c, l).map((s) => normalizar(c, s)))
      .catch((e) => { setError(e.message); return [] })))
      .then((ls) => {
        let todo = ls.flat()
        // Historial: lo ya resuelto (y lo que aprobé como jefe y espera a GH)
        if (propio) {
          // Mis solicitudes: pendientes = enviadas sin respuesta y borradores; historial = lo ya resuelto
          const espera = (it) => ['solicitado', 'borrador'].includes(it.s.estado)
          todo = todo.filter((it) => espera(it) === pendientes)
          if (pendientes) setPendPropio(todo.filter((it) => it.s.estado === 'solicitado').length)
        } else if (!pendientes) todo = todo.filter((it) => !['solicitado', 'borrador'].includes(it.s.estado) || (!admin && it.s.falta_gh))
        todo.sort((a, b) => (pendientes ? a.desde.localeCompare(b.desde) : b.desde.localeCompare(a.desde)))
        setItems(todo)
      })
  }
  useEffect(cargar, [pestana, modo])

  // Accesos a planta negados en Teams sin motivo: hay que capturarlo aquí
  const [sinMotivo, setSinMotivo] = useState([])
  const cargarSinMotivo = () => (propio ? null : api('/permisos/motivos-pendientes').then(setSinMotivo).catch(() => {}))
  useEffect(() => { cargarSinMotivo() }, [modo])

  // Cancelaciones de solicitudes ya aprobadas: el empleado las pidió y me toca autorizarlas
  const [cancelaciones, setCancelaciones] = useState([])
  const cargarCancelaciones = () => (propio ? null : api('/cancelaciones').then(setCancelaciones).catch(() => {}))
  useEffect(() => { cargarCancelaciones() }, [modo])

  // Total por revisar (círculo rojo de la pestaña), se actualiza al aprobar/rechazar
  const [pend, setPend] = useState({})
  useEffect(() => {
    const leer = () => api('/pendientes').then(setPend).catch(() => {})
    leer()
    window.addEventListener('pendientes:refrescar', leer)
    return () => window.removeEventListener('pendientes:refrescar', leer)
  }, [])
  const totalPend = (propio ? pendPropio : admin ? pend.todas : pend.total) || 0
  // Cambios desde la última vez (los da el servidor al entrar, antes de marcarlas como vistas)
  const [nuevasHist, setNuevasHist] = useState(0)
  useEffect(() => {
    if (propio && vistoAntes) api('/pendientes', { query: { vistas_desde: vistoAntes } }).then((r) => setNuevasHist(r.mis_cambios || 0)).catch(() => {})
  }, [propio])

  async function ejecutar(ruta, body) {
    try {
      await api(ruta, { method: 'POST', body })
      setRechazo(null)
      setValidarPermiso(null)
      setValidarInc(null)
      setDetalle(null)
      cargar()
      cargarSinMotivo()
      cargarCancelaciones()
      window.dispatchEvent(new Event('pendientes:refrescar'))
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  const puedeActuar = (it) => !propio && it.s.estado === 'solicitado' && (admin || !it.s.falta_gh)
  function aprobar(it) {
    if (it.clase === 'permisos') setValidarPermiso(it.s.tipo === 'permuta' ? { ...it.s, vence: venceSugerido(it.s) } : it.s)
    else if (it.clase === 'incapacidades') setValidarInc({ i: it.s, fecha_inicio: it.s.fecha_inicio, fecha_fin: it.s.fecha_fin, comentario: '' })
    else ejecutar(`/${it.clase}/${it.s.id}/validar`)
  }
  const rechazar = (it) => setRechazo({ it, motivo: '' })
  const estadoDe = (it) => estadoSol(it, admin)

  // Filtros: búsqueda, tipo y (en el historial) año y estado
  const historial = pestana === 'historial'
  const anios = useMemo(() => {
    const s = new Set([new Date().getFullYear()])
    for (const it of items || []) s.add(Number(it.desde.slice(0, 4)))
    return [...s].sort((a, b) => b - a)
  }, [items])
  const base = (items || []).filter((it) => (!buscar || it.nombre?.toLowerCase().includes(buscar.toLowerCase()))
    && (!historial || ((it.desde.startsWith(anioHist) || it.hasta?.startsWith(anioHist))
      && (!estadoHist || (estadoHist === 'falta_gh' ? it.s.falta_gh : !it.s.falta_gh && it.s.estado === estadoHist)))))
  const cuentaTipo = (k) => base.filter((it) => it.grupo === k).length
  const lista = base.filter((it) => !tipo || it.grupo === tipo)
  const tiposVisibles = TIPOS.filter((t) => (t.k !== 'equipo' || verEquipos) && (t.k !== 'salida_equipo' || cuentaTipo(t.k) > 0 || tipo === t.k))

  // Mis solicitudes: horas que debo por permisos de reposición de tiempo (se pagan con tiempo por tiempo)
  const [deuda, setDeuda] = useState(null)
  const [verDeuda, setVerDeuda] = useState(false)
  useEffect(() => { if (propio) api('/horas-extra/deuda').then(setDeuda).catch(() => {}) }, [propio])

  const pestanas = [
    ['pendientes', 'Pendientes', Inbox],
    ['historial', 'Historial', History],
  ]

  return (
    <div className="card apr">
      {/* Mis solicitudes: el título va dentro de la tarjeta (la página no lleva encabezado) */}
      {propio && (
        <div className="apr-cab">
          <span className="apr-cab-ico"><ClipboardList size={20} /></span>
          <div>
            <h2>Mis solicitudes</h2>
            <p>Lo que has pedido: lo que espera respuesta y lo ya resuelto.</p>
          </div>
          {deuda?.debe > 0 && (
            <button type="button" className="he-debe-btn" onClick={() => setVerDeuda(true)} title="Horas por reponer con tiempo por tiempo">
              <IconoCategoria cat="hora_extra" size={15} /> Debes {num(deuda.debe)} h
            </button>
          )}
        </div>
      )}
      {verDeuda && <DeudaModal persona={{ id: user.id, nombre: user.nombre }} titulo="Mis horas a deber" onClose={() => setVerDeuda(false)} />}
      <div className="pestanas" role="tablist">
        {pestanas.map(([k, t, Icono]) => (
          <button key={k} role="tab" aria-selected={pestana === k} className={pestana === k ? 'activo' : ''} onClick={() => { setPestana(k); setTipo('') }}>
            <Icono size={15} /> {t}
            {k === 'historial' && propio && nuevasHist > 0 && <span className="badge tab-badge" title={`${nuevasHist} con cambios`}>{nuevasHist}</span>}
            {k === 'pendientes' && totalPend > 0 && <span className="badge tab-badge" title={`${totalPend} ${propio ? 'esperando respuesta' : 'por revisar'}`}>{totalPend}</span>}
          </button>
        ))}
      </div>

      <>
          {pestana === 'pendientes' && sinMotivo.length > 0 && (
            <div className="alerta error">
              <b>Falta el motivo de {sinMotivo.length === 1 ? 'un acceso negado' : `${sinMotivo.length} accesos negados`} en Teams.</b>{' '}
              Teams no permite escribirlo; captúralo aquí para que caseta y GH sepan por qué no se dio el acceso.
              {sinMotivo.map((s) => (
                <div key={s.id} className="fila" style={{ marginTop: 6, gap: 8 }}>
                  <span>{s.usuario_nombre} · {fmtFecha(s.fecha)} · llegó {hhmm(s.hora_fin)}</span>
                  <button className="btn btn-sm" onClick={() => setRechazo({ it: { clase: 'permisos', s }, motivo: '', capturar: true })}>Agregar motivo</button>
                </div>
              ))}
            </div>
          )}
          {pestana === 'pendientes' && cancelaciones.length > 0 && (
            <div className="cancel-bandeja">
              <div className="cancel-bandeja-tit">
                <Ban size={16} /> <b>{cancelaciones.length === 1 ? 'Una cancelación por autorizar' : `${cancelaciones.length} cancelaciones por autorizar`}</b>
                <span className="muted">Ya estaban aprobadas; se cancelan hasta que las autorices.</span>
              </div>
              {cancelaciones.map((c) => (
                <div key={`${c.tipo}-${c.id}`} className="cancel-item">
                  <div>
                    <b>{c.usuario_nombre}</b> · {c.evento} · {c.fecha_inicio === c.fecha_fin ? fmtFecha(c.fecha_inicio) : `${fmtFecha(c.fecha_inicio)} al ${fmtFecha(c.fecha_fin)}`}
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.motivo ? `Motivo: ${c.motivo}` : 'Sin motivo'}{c.aprobador_nombre ? ` · La autoriza ${c.aprobador_nombre}` : ''}
                    </div>
                  </div>
                  <span className="fila" style={{ display: 'inline-flex', gap: 6, flexWrap: 'nowrap' }}>
                    <button className="btn btn-sm btn-success" onClick={() => ejecutar(`/cancelaciones/${c.tipo}/${c.id}/autorizar`)}>
                      <Check size={14} /> Autorizar cancelación
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => ejecutar(`/cancelaciones/${c.tipo}/${c.id}/rechazar`)}>
                      <X size={14} /> Rechazar
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="apr-barra">
            <div className="apr-tipos" role="group" aria-label="Tipo de solicitud">
              <button className={!tipo ? 'activo' : ''} style={{ '--c': '#1e3a5f' }} onClick={() => setTipo('')}>
                Todo <span className="apr-n">{base.length}</span>
              </button>
              {tiposVisibles.map((t) => (
                <button key={t.k} className={tipo === t.k ? 'activo' : ''} style={{ '--c': t.color }} onClick={() => setTipo(tipo === t.k ? '' : t.k)}>
                  <IconoCategoria cat={t.cat} size={14} /> {t.label} <span className="apr-n">{cuentaTipo(t.k)}</span>
                </button>
              ))}
            </div>
            <span className="espacio" />
            {historial && (
              <>
                <select value={estadoHist} onChange={(e) => setEstadoHist(e.target.value)} aria-label="Estado">
                  <option value="">Todos los estados</option>
                  <option value="validado">Aprobadas</option>
                  <option value="rechazado">Rechazadas</option>
                  <option value="cancelado">Canceladas</option>
                  {!admin && !propio && <option value="falta_gh">Falta GH</option>}
                </select>
                <select value={anioHist} onChange={(e) => setAnioHist(Number(e.target.value))} aria-label="Año">
                  {anios.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </>
            )}
            {!propio && <label className="eq-buscar"><Search size={15} /><input placeholder="Buscar empleado…" value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>}
          </div>

          {error && <div className="alerta error">{error}</div>}

          <div className="apr-lista" role="table">
            <div className="apr-fila apr-cabeza" role="row">
              <span>{propio ? 'Quién lo aprueba' : 'Quién lo pidió'}</span><span>{propio ? 'Qué pediste' : 'Qué pidió'}</span><span>Fechas</span><span>Duración</span><span>Comentario</span>
              <span>{historial || propio ? 'Estado' : ''}</span>
            </div>
            {items === null && <div className="apr-vacio muted">Cargando…</div>}
            {items !== null && lista.length === 0 && (
              <div className="apr-vacio">
                {pestana === 'pendientes' && !buscar && !tipo
                  ? <div className="vacio-ok"><b>No hay nada pendiente</b>{propio ? 'Cuando pidas vacaciones, home office o un permiso aparecerá aquí hasta que te respondan.' : 'Cuando alguien envíe una solicitud aparecerá aquí.'}</div>
                  : <span className="muted">No hay solicitudes con estos filtros.</span>}
              </div>
            )}
            {lista.map((it) => {
              const est = estadoDe(it)
              return (
                <div key={it.key} className={`apr-fila ${esNuevo(it) ? 'nuevo' : ''}`} role="row" tabIndex={0} style={{ '--c': it.color }}
                  onClick={() => setDetalle(it)} onKeyDown={(e) => e.key === 'Enter' && setDetalle(it)}>
                  {propio ? (() => {
                    // Ya resuelta: quién la resolvió; si no, a quién le toca responder
                    const resuelta = ['validado', 'rechazado'].includes(it.s.estado) && it.s.revisado_por_nombre
                    const quien = resuelta ? it.s.revisado_por_nombre
                      : it.s.aprobador_nombre || (it.clase === 'incapacidades' ? 'GH' : 'Administración')
                    const que = it.s.falta_gh ? 'Ya aprobó · falta GH' : it.s.estado === 'borrador' ? 'Sin enviar'
                      : it.s.estado === 'solicitado' ? (it.s.paso_actual || 'Por responder')
                        : { validado: 'Aprobó', rechazado: 'Rechazó', cancelado: 'Cancelada' }[it.s.estado] || ''
                    return (
                      <span className="apr-quien">
                        <Avatar usuario={{ id: resuelta ? null : it.s.aprobador_id, nombre: quien }} tam={34} />
                        <span><b>{quien}</b><small>{que}</small></span>
                      </span>
                    )
                  })() : (
                  <span className="apr-quien">
                    <Avatar usuario={{ id: it.s.usuario_id, nombre: it.nombre }} tam={34} />
                    <span>
                      <b>{it.nombre}</b>
                      {admin && it.s.aprobador_nombre !== undefined && <small>Jefe: {it.s.aprobador_nombre || 'Administración'}</small>}
                    </span>
                  </span>
                  )}
                  <span className="apr-que">
                    <i className="apr-icono"><IconoCategoria cat={it.cat} size={15} /></i>
                    <span><b>{it.etiqueta}</b>{it.sub && <small>{it.sub}</small>}</span>
                  </span>
                  <span className="apr-fechas">{rango(it.desde, it.hasta)}</span>
                  <span className="apr-dur">{it.duracion && <b>{it.duracion}</b>}{it.duracionSub && <small>{it.duracionSub}</small>}</span>
                  <span className="apr-com" title={it.comentario || ''}>
                    {it.s.planeada && <span className="chip">Planeada por GH</span>}
                    {it.s.desviacion && <span className="chip chip-excepcion" title={`Excepción: la autorizan su jefe y ${it.s.aprobador_gh_nombre || 'GH'}`}>{DESVIACIONES[it.s.desviacion]?.nombre || 'Excepción'}</span>}
                    {it.s.registrado_por_nombre && <span className="chip">Caseta</span>}
                    {it.comentario || <span className="apr-sin">—</span>}
                  </span>
                  <span className="apr-acc" onClick={(e) => e.stopPropagation()}>
                    {historial || !puedeActuar(it) ? (
                      <span className={`pill ${est.clase}`}>{est.txt}</span>
                    ) : (
                      <>
                        <button className="btn btn-sm btn-success" onClick={() => aprobar(it)}><Check size={14} /> Aprobar</button>
                        <button className="btn btn-sm btn-danger" onClick={() => rechazar(it)}><X size={14} /> Rechazar</button>
                      </>
                    )}
                    <ChevronRight size={16} className="apr-ir" aria-hidden="true" />
                  </span>
                </div>
              )
            })}
          </div>
      </>

      {detalle && (
        <DetalleSolicitud it={detalle} admin={admin} onClose={() => setDetalle(null)} rutaCalendario={propio ? '/' : null}
          pie={<>
            {detalle.clase === 'equipos' && <button className="btn" onClick={() => setFormatoEq(detalle.s)}>Ver formato</button>}
            {!propio && detalle.s.estado === 'validado' && ['vacaciones', 'permisos'].includes(detalle.clase) && (
              <button className="btn" onClick={async () => await confirmar('¿Cancelar la solicitud aprobada? Se devolverá el saldo.', { peligro: true }) && ejecutar(`/${detalle.clase}/${detalle.s.id}/cancelar`)}>
                Cancelar solicitud
              </button>
            )}
            <span className="espacio" />
            {puedeActuar(detalle) ? (
              <>
                <button className="btn btn-danger" onClick={() => rechazar(detalle)}><X size={14} /> Rechazar</button>
                <button className="btn btn-success" onClick={() => aprobar(detalle)}><Check size={14} /> Aprobar</button>
              </>
            ) : <button className="btn" onClick={() => setDetalle(null)}>Cerrar</button>}
          </>} />
      )}

      {formatoEq && <FormatoEquipo salida={formatoEq} onClose={() => setFormatoEq(null)} />}
      {rechazo && (() => {
        const { it } = rechazo
        const clase = it.clase
        // Negar el acceso a planta por retardo (caseta) exige el motivo
        const acceso = rechazo.capturar || (clase === 'permisos' && it.s.tipo === 'llegada_tarde')
        const minimo = acceso ? 5 : clase === 'equipos' ? 3 : clase === 'incapacidades' ? 1 : 0
        const falta = rechazo.motivo.trim().length < minimo
        const ruta = rechazo.capturar ? `/permisos/${it.s.id}/motivo-rechazo` : `/${clase}/${it.s.id}/rechazar`
        return (
          <Modal titulo={rechazo.capturar ? 'Motivo del acceso negado' : acceso ? 'Negar acceso a planta'
            : clase === 'incapacidades' ? 'Rechazar incapacidad' : clase === 'equipos' ? 'Rechazar salida de equipo' : 'Rechazar solicitud'} onClose={() => setRechazo(null)}
            pie={<>
              <button className="btn" onClick={() => setRechazo(null)}>Cancelar</button>
              <button className="btn btn-danger" disabled={falta}
                onClick={() => ejecutar(ruta, { motivo: rechazo.motivo })}>{rechazo.capturar ? 'Guardar motivo' : acceso ? 'Negar acceso' : 'Rechazar'}</button>
            </>}>
            <p>{acceso ? 'Acceso a planta por retardo' : clase === 'incapacidades' ? 'Incapacidad' : 'Solicitud'} de <b>{it.s.usuario_nombre}</b>
              {acceso && <span className="muted"> · {fmtFecha(it.s.fecha)}, llegó {hhmm(it.s.hora_fin)}. Caseta verá el motivo.</span>}
              {clase === 'incapacidades' && !acceso && <span className="muted"> · {fmtFecha(it.s.fecha_inicio)} → {fmtFecha(it.s.fecha_fin)} ({it.s.dias} día(s)). Se notificará a GH y quedará en la bitácora del servicio médico.</span>}
            </p>
            <label className="campo">{acceso ? 'Motivo por el que no se da el acceso (obligatorio)' : 'Motivo del rechazo'}
              <textarea rows={3} maxLength={500} autoFocus value={rechazo.motivo}
                onChange={(e) => setRechazo({ ...rechazo, motivo: e.target.value })} />
            </label>
            {acceso && falta && <p className="muted" style={{ fontSize: 12 }}>Escribe al menos 5 caracteres.</p>}
          </Modal>
        )
      })()}
      {validarInc && (() => {
        const v = validarInc
        const dias = v.fecha_inicio && v.fecha_fin && v.fecha_fin >= v.fecha_inicio
          ? Math.round((new Date(v.fecha_fin) - new Date(v.fecha_inicio)) / 864e5) + 1 : 0
        const cambio = v.fecha_inicio !== v.i.fecha_inicio || v.fecha_fin !== v.i.fecha_fin
        return (
          <Modal titulo="Validar incapacidad" onClose={() => setValidarInc(null)}
            pie={<>
              <button className="btn" onClick={() => setValidarInc(null)}>Cancelar</button>
              <button className="btn btn-danger" onClick={() => { setValidarInc(null); setRechazo({ it: { clase: 'incapacidades', s: v.i }, motivo: '' }) }}>
                <X size={14} /> Rechazar
              </button>
              <button className="btn btn-success" disabled={!dias}
                onClick={() => ejecutar(`/incapacidades/${v.i.id}/validar`, {
                  fecha_inicio: cambio ? v.fecha_inicio : null, fecha_fin: cambio ? v.fecha_fin : null, comentario: v.comentario.trim() || null,
                })}>
                <Check size={14} /> {cambio ? `Validar con ${dias} día(s)` : 'Validar'}
              </button>
            </>}>
            <p style={{ marginTop: 0 }}>
              <b>{v.i.usuario_nombre}</b> · {TIPOS_INCAPACIDAD[v.i.tipo] || v.i.tipo}{v.i.folio ? ` · Folio ${v.i.folio}` : ''}<br />
              <span className="muted">El servicio médico registró {fmtFecha(v.i.fecha_inicio)} → {fmtFecha(v.i.fecha_fin)} ({v.i.dias} día(s)). Puedes ajustar los días antes de validarla.</span>
            </p>
            <div className="form-grid">
              <label className="campo">Desde
                <input type="date" value={v.fecha_inicio}
                  onChange={(e) => setValidarInc({ ...v, fecha_inicio: e.target.value, fecha_fin: v.fecha_fin < e.target.value ? e.target.value : v.fecha_fin })} />
              </label>
              <label className="campo">Hasta
                <input type="date" value={v.fecha_fin} min={v.fecha_inicio} onChange={(e) => setValidarInc({ ...v, fecha_fin: e.target.value })} />
              </label>
              <div className="full fila" style={{ gap: 8 }}>
                <b>{dias} día(s) naturales</b>
                {cambio && <span className="pill solicitado">Ajustada: antes {v.i.dias} día(s)</span>}
                {cambio && (
                  <button type="button" className="btn btn-sm" onClick={() => setValidarInc({ ...v, fecha_inicio: v.i.fecha_inicio, fecha_fin: v.i.fecha_fin })}>
                    Restaurar fechas del médico
                  </button>
                )}
              </div>
              <label className="campo full">Comentario {cambio ? '(recomendado: por qué se ajustan los días)' : '(opcional)'}
                <textarea rows={2} maxLength={500} value={v.comentario} onChange={(e) => setValidarInc({ ...v, comentario: e.target.value })} />
              </label>
            </div>
            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
              Los días validados quedan en el calendario del colaborador y se notifica a GH, incluidas las fechas originales si las cambias.
            </p>
          </Modal>
        )
      })()}
      {validarPermiso && (
        <Modal titulo="Validar permiso" onClose={() => setValidarPermiso(null)}
          pie={<>
            <button className="btn" onClick={() => setValidarPermiso(null)}>Cancelar</button>
            <button className="btn btn-success" disabled={!!validarPermiso.registrado_por_nombre && !validarPermiso.tipo_nomina && !validarPermiso.nomina}
              onClick={() => ejecutar(`/permisos/${validarPermiso.id}/validar`, {
                observaciones: validarPermiso.obs || null, tipo_nomina: validarPermiso.nomina || null,
                vencimiento: validarPermiso.vence || null,
              })}>Validar</button>
          </>}>
          {validarPermiso.tipo === 'permuta' ? (<>
            <p><b>{validarPermiso.usuario_nombre}</b> · {nombreTipo(validarPermiso)}</p>
            <DiasPermuta dias={validarPermiso.permuta || []} conVencimiento={false} />
            <p className="muted" style={{ fontSize: 13 }}>
              {validarPermiso.falta_gh ? 'Su jefe ya la aprobó; al validarla cambia su calendario.' : 'Después de tu aprobación la valida GH.'}
            </p>
            {(validarPermiso.permuta || []).some((x) => x.tipo === 'trabajo' && !x.descanso) && (
              <label className="campo" style={{ marginBottom: 10 }}>Vencimiento de los días que van a su saldo
                <input type="date" value={validarPermiso.vence || ''} min={(validarPermiso.permuta || []).reduce((m, x) => (x.tipo === 'trabajo' && x.fecha > m ? x.fecha : m), '')}
                  onChange={(e) => setValidarPermiso({ ...validarPermiso, vence: e.target.value })} />
                <small className="muted">Hasta esa fecha puede elegir su día de descanso.</small>
              </label>
            )}
          </>) : (<>
          <p><b>{validarPermiso.usuario_nombre}</b> · {nombreTipo(validarPermiso)} · {validarPermiso.dias_lote
            ? `${validarPermiso.dias_lote.length} días (${validarPermiso.dias_lote.map((f) => fmtFecha(f)).join(', ')})`
            : fmtFecha(validarPermiso.fecha)} {hhmm(validarPermiso.hora_inicio)}-{hhmm(validarPermiso.hora_fin)}</p>
          {validarPermiso.dias_lote && <p className="muted" style={{ marginTop: -6, fontSize: 13 }}>Se validan todos los días juntos.</p>}
          </>)}
          {validarPermiso.registrado_por_nombre && (
            <div className="alerta warn" style={{ margin: '0 0 10px' }}>
              Retardo registrado en caseta por <b>{validarPermiso.registrado_por_nombre}</b>: el empleado no lo solicitó ni lo firmó.
            </div>
          )}
          {validarPermiso.registrado_por_nombre && !validarPermiso.tipo_nomina && (
            <label className="campo" style={{ marginBottom: 10 }}>Cómo se considera el tiempo en nómina *
              <select value={validarPermiso.nomina || ''} onChange={(e) => setValidarPermiso({ ...validarPermiso, nomina: e.target.value })}>
                <option value="">Selecciona…</option>
                {Object.entries(TIPOS_NOMINA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          <label className="campo">
            {validarPermiso.tipo === 'consulta_medica' ? 'Observaciones del médico de planta (opcional)' : 'Observaciones (opcional)'}
            <textarea rows={3} value={validarPermiso.obs || ''} onChange={(e) => setValidarPermiso({ ...validarPermiso, obs: e.target.value })} />
          </label>
        </Modal>
      )}
    </div>
  )
}

/** Junta en una fila los días de un permiso pedido para varios días (mismo lote y mismo punto de aprobación). */
function agruparLotes(clase, lista) {
  if (clase !== 'permisos') return lista
  const grupos = new Map()
  const res = []
  for (const s of lista) {
    if (!s.lote) { res.push(s); continue }
    const k = `${s.lote}|${s.estado}|${s.paso_actual || ''}|${s.falta_gh ? 1 : 0}`
    const g = grupos.get(k)
    if (!g) {
      const fila = { ...s, dias_lote: [s.fecha], ids_lote: [s.id] }
      grupos.set(k, fila)
      res.push(fila)
    } else {
      g.dias_lote.push(s.fecha)
      g.ids_lote.push(s.id)
      if (s.id === s.lote) Object.assign(g, { ...s, dias_lote: g.dias_lote, ids_lote: g.ids_lote })  // el principal representa al lote
    }
  }
  for (const g of grupos.values()) {
    g.dias_lote.sort()
    if (g.dias_lote.length < 2) delete g.dias_lote
  }
  return res
}
