import { useEffect, useState } from 'react'
import { Ban, CircleCheck, Clock, Lock, Undo2, UserCheck } from 'lucide-react'
import { api } from '../api'
import { CATEGORIAS, ESTADOS, RESULTADOS_CONSULTA, diaMes, fmtFecha, fmtMinutos, hoyISO, minutosEntre, nombreCorto, nombreTipo, hhmm, num } from '../utils'
import Modal from './Modal'
import Avatar from './Avatar'
import IconoCategoria from './IconoCategoria'
import IncapacidadInfo from './IncapacidadInfo'

// Fecha de un permiso de un día: dice «Hoy» si es hoy
const diaPermiso = (f) => (f === hoyISO() ? `Hoy · ${fmtFecha(f)}` : fmtFecha(f))

function Fila({ k, v }) {
  if (v === undefined || v === null || v === '') return null
  return <div className="ev-fila"><span>{k}</span><div>{v}</div></div>
}

/** Estatus en palabras sencillas: pendiente mientras no se aprueba, aprobado cuando ya se aprobó. */
function Estatus({ estado, quien, cancelando }) {
  if (estado === 'validado' && cancelando) {
    return <span className="ev-estatus pendiente"><Clock size={14} /> Cancelación en espera{cancelando.quien ? <small> · la autoriza {nombreCorto(cancelando.quien)}</small> : null}</span>
  }
  if (estado === 'validado') {
    return <span className="ev-estatus aprobado"><CircleCheck size={14} /> Aprobado{quien ? <small> · {nombreCorto(quien)}</small> : null}</span>
  }
  if (estado === 'solicitado') {
    return <span className="ev-estatus pendiente"><Clock size={14} /> Pendiente{quien ? <small> · lo autoriza {nombreCorto(quien)}</small> : null}</span>
  }
  return <span className={`ev-estatus ${estado}`}>{ESTADOS[estado] || estado}</span>
}

/** Fecha corta: un día, o del primero al último, con cuántos días laborales cuenta. */
function textoFecha(ini, fin, dias) {
  const rango = !fin || fin === ini ? fmtFecha(ini) : `${fmtFecha(ini)} al ${fmtFecha(fin)}`
  return dias ? `${rango} · ${num(dias)} día${Number(dias) === 1 ? '' : 's'}` : rango
}

/**
 * Cancelar desde la ficha. Pendiente: se cancela y ya no le aparece al aprobador. Aprobada: se pide la cancelación
 * y la autoriza quien la tenía asignada (o un autorizador sustituto).
 */
function Cancelar({ e, d, acciones, onListo }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [jefes, setJefes] = useState(null)
  const [aprobador, setAprobador] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')
  const ruta = e.cat === 'vacaciones' ? 'vacaciones' : 'permisos'
  const nombre = e.cat === 'vacaciones' ? 'vacaciones' : 'home office'
  const aprobada = d.estado === 'validado'
  const conAutorizacion = aprobada && acciones.propio
  // Por defecto la autoriza quien tenía asignada la solicitud (nunca uno mismo)
  const porDefecto = [d.aprobador_id].find((i) => i && i !== acciones.empleadoId) || null
  const elegido = aprobador ?? porDefecto
  const nombreElegido = jefes?.find((j) => j.id === elegido)?.nombre || (elegido === d.aprobador_id ? d.aprobador_nombre : null)

  function sustituto() {
    if (jefes) { setJefes(null); setAprobador(null); return }
    api('/jefes', { query: { sede_id: acciones.sedeId } })
      .then((js) => setJefes(js.filter((j) => j.id !== acciones.empleadoId))).catch((err) => setError(err.message))
  }

  async function ejecutar(url, body) {
    setError('')
    setEnviando(true)
    try {
      const r = await api(url, { method: 'POST', body })
      window.dispatchEvent(new Event('pendientes:refrescar'))
      onListo?.(r)
      acciones.onCambio?.()
      setAbierto(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setEnviando(false)
    }
  }

  if (!['borrador', 'solicitado', 'validado'].includes(d.estado)) return null

  // Ya pidió cancelarla: puede retirar la petición
  if (aprobada && d.cancelacion_solicitada) {
    return acciones.propio ? (
      <div className="ev-acciones">
        {error && <div className="alerta error">{error}</div>}
        <button type="button" className="ev-btn" disabled={enviando}
          onClick={() => ejecutar(`/cancelaciones/${ruta}/${d.id}/rechazar`)}>
          <Undo2 size={14} /> Ya no quiero cancelar
        </button>
      </div>
    ) : null
  }

  if (!abierto) {
    return (
      <div className="ev-acciones">
        <button type="button" className="ev-btn peligro" onClick={() => setAbierto(true)}>
          <Ban size={14} /> {conAutorizacion ? `Pedir cancelación de ${nombre}` : `Cancelar ${nombre}`}
        </button>
      </div>
    )
  }

  return (
    <div className="ev-cancelar">
      {conAutorizacion ? (
        <>
          <p>Ya está aprobado: la cancelación se aplica cuando la autorice.</p>
          <div className="ev-cancelar-jefe">
            <UserCheck size={15} />
            {jefes ? (
              <select value={elegido || ''} onChange={(ev) => setAprobador(ev.target.value ? Number(ev.target.value) : null)}
                aria-label="Quién autoriza la cancelación">
                <option value="">Selecciona quién autoriza…</option>
                {jefes.map((j) => <option key={j.id} value={j.id}>{j.nombre}</option>)}
              </select>
            ) : <span><b>{nombreElegido ? nombreCorto(nombreElegido) : 'Administración'}</b> <small>autoriza</small></span>}
            <button type="button" className="ns-link" onClick={sustituto}>{jefes ? 'Usar el de siempre' : 'Elegir sustituto'}</button>
          </div>
          <textarea rows={2} value={motivo} onChange={(ev) => setMotivo(ev.target.value)} placeholder="Motivo (opcional)" />
        </>
      ) : (
        <p>{aprobada ? `Se cancelará ${nombre === 'vacaciones' ? 'este periodo de vacaciones' : 'este home office'}.`
          : `Todavía no se aprueba: se cancela y ya no le aparecerá a ${d.aprobador_nombre ? nombreCorto(d.aprobador_nombre) : 'quien la aprueba'}.`}</p>
      )}
      {error && <div className="alerta error">{error}</div>}
      <div className="ev-cancelar-pie">
        <button type="button" className="ev-btn" onClick={() => setAbierto(false)} disabled={enviando}>No, dejarlo</button>
        <button type="button" className="ev-btn peligro lleno" disabled={enviando || (conAutorizacion && jefes && !elegido)}
          onClick={() => ejecutar(`/${ruta}/${d.id}/cancelar`, conAutorizacion ? { aprobador_id: elegido, motivo: motivo.trim() || null } : undefined)}>
          <Ban size={14} /> {enviando ? 'Enviando…' : conAutorizacion ? 'Enviar a autorizar' : `Sí, cancelar ${nombre}`}
        </button>
      </div>
    </div>
  )
}

/** Tarjeta con las especificaciones de un evento (se consultan al backend por su id). */
function Evento({ e, acciones }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const cat = { ...(CATEGORIAS[e.cat] || { label: e.cat, color: '#888' }), ...(e.cat === 'otro_permiso' && e.tipo_nombre ? { label: e.tipo_nombre } : {}) }

  const ruta = e.cat === 'vacaciones' ? `/vacaciones/${e.id}` : e.cat === 'consulta' ? `/consultas/${e.id}`
    : e.cat === 'incapacidad' ? `/incapacidades/${e.id}` : `/permisos/${e.id}`
  const recargar = () => api(ruta).then(setD).catch((err) => setError(err.message))
  useEffect(() => {
    if (e.id) recargar()
  }, [e.cat, e.id])

  // Horas de más: «+2 h extra» o «+1 h reposición» (sin consulta al backend)
  if (e.cat === 'hora_extra') {
    return (
      <div className="ev-card ev-practica" style={{ borderLeftColor: cat.color }}>
        <Fila k="Evento" v={<span className="ev-evento" style={{ color: cat.color }}><IconoCategoria cat={e.cat} size={22} /> {e.tipo_nombre}</span>} />
        <Fila k="Horas" v={`+${num(e.horas)} h ${e.destino === 'tiempo' ? 'reposición' : 'extra'}`} />
        <Fila k="Horario" v={`${e.hora_inicio} a ${e.hora_fin}`} />
        <Fila k="Estatus" v={e.confirmada ? 'Confirmada por el jefe' : 'Autorizada por GH; falta confirmar las horas reales'} />
      </div>
    )
  }

  // Vacaciones y permisos: ficha práctica (evento, tipo, fecha, motivo y estatus)
  if (e.cat !== 'consulta' && e.cat !== 'incapacidad') {
    const esVac = e.cat === 'vacaciones'
    const estado = d?.estado || e.estado
    const quien = estado === 'validado' ? d?.revisado_por_nombre : estado === 'solicitado' ? d?.aprobador_nombre : null
    const cancelando = d?.cancelacion_solicitada ? { quien: d.cancelacion_aprobador_nombre } : null
    return (
      <div className="ev-card ev-practica" style={{ borderLeftColor: cat.color }}>
        {error && <div className="alerta error">{error}</div>}
        <Fila k="Evento" v={<span className="ev-evento" style={{ color: cat.color }}><IconoCategoria cat={e.cat} size={22} /> {cat.label}</span>} />
        {d && (
          <>
            <Fila k="Tipo" v={esVac ? `Vacaciones${d.periodo_nombre ? ` · ${d.periodo_nombre}` : ''}` : nombreTipo(d)} />
            <Fila k="Fecha" v={esVac ? textoFecha(d.fecha_inicio, d.fecha_fin, d.dias_habiles)
              : d.por_dias || d.tipo === 'home_office' ? textoFecha(d.fecha, d.fecha_fin || d.fecha, d.dias)
                // Llegada tarde, salida temprana y no asistir: solo el día (la hora va en su propio renglón)
                : ['llegada_tarde', 'salida_temprana', 'no_asistir_a_planta'].includes(d.tipo) ? diaPermiso(d.fecha)
                  : `${diaPermiso(d.fecha)} · ${hhmm(d.hora_inicio)} a ${hhmm(d.hora_fin)} (${num(d.horas)} h)`} />
            {/* La hora y cuánto tiempo es respecto al horario */}
            {d.tipo === 'llegada_tarde' && <Fila k="Hora de entrada" v={`${hhmm(d.hora_fin)} · ${fmtMinutos(minutosEntre(hhmm(d.hora_inicio), hhmm(d.hora_fin)))} después del horario`} />}
            {d.tipo === 'salida_temprana' && <Fila k="Hora de salida" v={`${hhmm(d.hora_inicio)} · ${fmtMinutos(minutosEntre(hhmm(d.hora_inicio), hhmm(d.hora_fin)))} antes del horario`} />}
            <Fila k="Motivo" v={(esVac ? d.comentario : d.motivo) || '—'} />
          </>
        )}
        {estado && estado !== 'registrada' && <Fila k="Estatus" v={<Estatus estado={estado} quien={quien} cancelando={cancelando} />} />}
        {d?.motivo_rechazo && <Fila k="Motivo de rechazo" v={d.motivo_rechazo} />}
        {d && acciones && ['vacaciones', 'home_office'].includes(e.cat) && (
          <Cancelar e={e} d={d} acciones={acciones} onListo={recargar} />
        )}
      </div>
    )
  }

  return (
    <div className="ev-card" style={{ borderLeftColor: cat.color }}>
      <div className="ev-cab">
        <span className="ev-cat" style={{ color: cat.color }}><IconoCategoria cat={e.cat} size={15} /> {cat.label}</span>
        {e.estado && e.estado !== 'registrada' && <span className={`pill ${e.estado}`}>{ESTADOS[e.estado]}</span>}
        {e.cat === 'consulta' && <span className="pill consulta">Servicio médico</span>}
      </div>
      {error && <div className="alerta error">{error}</div>}
      {!e.id && e.cat === 'consulta' && (
        <div className="muted fila" style={{ gap: 6, fontSize: 13 }}>
          <Lock size={14} /> {e.hora_inicio}{e.hora_fin ? ` - ${e.hora_fin}` : ''} · La información clínica solo la ven el paciente, el médico y el administrador.
        </div>
      )}
      {d && e.cat === 'incapacidad' && <IncapacidadInfo inc={d} />}
      {d && e.cat === 'consulta' && (
        <>
          <Fila k="Horario" v={`${hhmm(d.hora_inicio)}${d.hora_fin ? ` - ${hhmm(d.hora_fin)}` : ''}`} />
          <Fila k="Atendió" v={d.medico_nombre} />
          {d.reservado && <div className="muted" style={{ fontSize: 12 }}>La información clínica solo la ven el paciente y el servicio médico.</div>}
          <Fila k="Síntomas" v={d.sintomas} />
          <Fila k="Diagnóstico" v={d.diagnostico} />
          <Fila k="Medicamento recetado" v={d.medicamentos?.length ? (
            <ul className="lista-meds">{d.medicamentos.map((m) => (
              <li key={m.id}><b>{m.nombre}</b>{[m.dosis, m.frecuencia, m.duracion].filter(Boolean).map((x) => ` · ${x}`).join('')}</li>
            ))}</ul>) : '—'} />
          <Fila k="Indicaciones" v={d.indicaciones} />
          {d.incapacidad && <IncapacidadInfo inc={d.incapacidad} />}
          <Fila k="Resultado" v={RESULTADOS_CONSULTA[d.resultado]} />
        </>
      )}
    </div>
  )
}

/**
 * Eventos, festivos, cumpleaños y aniversarios de uno o varios días (contenido de la ventana del día y del panel
 * "Nueva solicitud"). Con `conFecha` cada festivo y cumpleaños indica su día (cuando se muestran varios días).
 */
export function ContenidoDia({ eventos, festivos = [], descanso, cumpleanos = [], aniversario, conFecha = false, acciones = null }) {
  return (
    <>
      {aniversario && (
        <div className="ev-aniv"><IconoCategoria cat="aniversario" size={18} /> <b>{aniversario}</b></div>
      )}
      {(festivos.length > 0 || descanso) && (
        <div className="fila" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          {festivos.map((f) => (
            <span key={f.fecha} className="pill rechazado">
              <IconoCategoria cat="festivo" size={12} /> Festivo: {conFecha ? `${diaMes(f.fecha)} · ` : ''}{f.nombre}
            </span>
          ))}
          {descanso && <span className="pill borrador"><IconoCategoria cat="descanso" size={13} /> Día de descanso</span>}
        </div>
      )}
      {/* Cumpleaños (rosa) y aniversarios en la empresa (dorado), cada uno en su recuadro */}
      {[
        ['cumpleanos', 'Cumpleaños', cumpleanos.filter((c) => c.tipo !== 'aniversario')],
        ['aniversario', 'Aniversarios en la empresa', cumpleanos.filter((c) => c.tipo === 'aniversario')],
      ].filter(([, , lista]) => lista.length > 0).map(([clave, tituloGrupo, lista]) => (
        <div key={clave} className={`ev-cumples ${clave === 'aniversario' ? 'es-aniv' : ''}`}>
          <div className="ev-cumples-tit"><IconoCategoria cat={clave} size={14} /> {tituloGrupo}</div>
          {lista.map((c) => (
            <div key={`${c.tipo}-${c.usuario_id}`} className="ev-cumple">
              <Avatar usuario={{ id: c.usuario_id, nombre: c.nombre, tiene_foto: c.tiene_foto }} tam={34} />
              <div><b>{nombreCorto(c.nombre)}</b>
                <div className="muted" style={{ fontSize: 12 }}>
                  {c.tipo === 'aniversario' ? `🏅 ${c.anios} año${c.anios === 1 ? '' : 's'} en la empresa` : c.propio ? '🎂 ¡Tu cumpleaños!' : '🎂 Cumpleaños'}
                  {c.puesto ? ` · ${c.puesto}` : ''}
                  {conFecha ? ` · ${diaMes(c.fecha)}` : ''}
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
      {eventos.length > 0 && <div className="ev-subtit">{eventos.length} evento(s) registrado(s)</div>}
      {eventos.length === 0 && !cumpleanos.length && !festivos.length && !aniversario && (
        <div className="muted">{conFecha ? 'No hay eventos registrados en estos días.' : 'No hay eventos registrados este día.'}</div>
      )}
      <div className="ev-lista">
        {eventos.map((e, i) => <Evento key={`${e.cat}-${e.id}-${i}`} e={e} acciones={acciones} />)}
      </div>
    </>
  )
}

/** Ventana con todos los eventos de un día y sus especificaciones. */
export default function EventosDia({ fecha, eventos, festivo, descanso, persona, onClose, pie, cumpleanos = [], aniversario }) {
  return (
    <Modal titulo={`${persona ? `${persona} · ` : ''}${fmtFecha(fecha)}`} onClose={onClose}
      pie={<>{pie}<button className="btn" onClick={onClose}>Cerrar</button></>}>
      <ContenidoDia eventos={eventos} festivos={festivo ? [{ fecha, nombre: festivo }] : []} descanso={descanso}
        cumpleanos={cumpleanos} aniversario={aniversario} />
    </Modal>
  )
}
