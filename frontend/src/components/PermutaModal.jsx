import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, Briefcase, Coffee, Plus, Trash2, Wallet } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { esAdmin, fmtFecha, hoyISO, parseISO, toISO } from '../utils'
import Modal from './Modal'
import SelectorJefe from './SelectorJefe'
import { avisar } from './Dialogos'

const sumar = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d) }

/** Días de una permuta (los que trabaja y los que descansa) para el detalle, la aprobación y la confirmación. */
export function DiasPermuta({ dias = [], conVencimiento = true }) {
  if (!dias.length) return null
  return (
    <ul className="permuta-lista">
      {dias.map((x, i) => (x.tipo === 'trabajo' ? (
        <li key={i}>
          <span className="pm-trabajo"><Briefcase size={13} /> Trabaja <b>{fmtFecha(x.fecha)}</b>{x.horario ? ` · ${x.horario}` : ''}</span>
          <ArrowLeftRight size={13} className="pm-flecha" />
          {x.descanso
            ? <span className="pm-descanso"><Coffee size={13} /> Descansa <b>{fmtFecha(x.descanso)}</b></span>
            : <span className="pm-saldo"><Wallet size={13} /> A su saldo{conVencimiento && x.vencimiento ? ` · vence ${fmtFecha(x.vencimiento, false)}` : ''}</span>}
        </li>
      ) : (
        <li key={i}>
          <span className="pm-descanso"><Coffee size={13} /> Descansa <b>{fmtFecha(x.fecha)}</b></span>
          <span className="pm-saldo"><Wallet size={13} /> con su saldo{x.trabajado ? ` (trabajó el ${fmtFecha(x.trabajado, false)})` : ''}</span>
        </li>
      )))}
    </ul>
  )
}

const ESTADOS_SALDO = {
  por_aprobar: 'Por aprobar', por_trabajar: 'Por trabajar', pendiente: 'Descanso por aprobar', usado: 'Descanso aprobado',
  disponible: 'Disponible', vencido: 'Vencido',
}

/**
 * Permuta de día (1 a 1): elige días que no te tocan para trabajarlos (con el horario de tu turno de ese día de la
 * semana) y, por cada uno, el día laborable que descansas o «a mi saldo» para elegirlo después. También se usa el
 * saldo para descansar. Nunca festivos. La aprueban tu jefe y luego GH.
 */
export default function PermutaModal({ usuario, fechaInicial, onClose, onSaved }) {
  const { user } = useAuth()
  const [dias, setDias] = useState(null)
  const [saldo, setSaldo] = useState(null)
  const [trabajos, setTrabajos] = useState([])
  const [usos, setUsos] = useState([])
  const [motivo, setMotivo] = useState('')
  const [aprobador, setAprobador] = useState(null)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const paraOtro = usuario && user && usuario.id !== user.id
  const q = paraOtro ? { usuario_id: usuario.id } : {}

  useEffect(() => {
    const hoy = hoyISO()
    const tramos = [[hoy, sumar(hoy, 89)], [sumar(hoy, 90), sumar(hoy, 120)]]
    Promise.all(tramos.map(([desde, hasta]) => api('/permutas/dias', { query: { desde, hasta, ...q } })))
      .then((ps) => setDias(ps.flat())).catch((e) => setError(e.message))
    api('/permutas/saldo', { query: q }).then(setSaldo).catch(() => setSaldo(null))
  }, [usuario?.id])

  // Día elegido en el calendario: si no le toca, ya queda como día a trabajar
  useEffect(() => {
    if (!dias || trabajos.length || usos.length) return
    const d = fechaInicial && dias.find((x) => x.fecha === fechaInicial)
    setTrabajos([{ fecha: d && !d.laborable && !d.festivo && !d.ocupado && d.horario ? d.fecha : '', descanso: '' }])
  }, [dias])

  const usados = new Set([...trabajos.flatMap((t) => [t.fecha, t.descanso]), ...usos].filter(Boolean))
  const libres = (laborable) => (dias || []).filter((d) => d.laborable === laborable && !d.festivo && !d.ocupado && (!laborable ? d.horario : true))
  const opcionesTrabajo = libres(false)
  const opcionesDescanso = libres(true)
  const disponibles = (saldo?.dias || []).filter((d) => d.estado === 'disponible')
  const vencMax = disponibles.reduce((m, d) => (d.vencimiento > m ? d.vencimiento : m), '')
  const max = saldo?.max_dias || 10
  const etiqueta = (d) => `${fmtFecha(d.fecha)}${d.horario && !d.laborable ? ` · ${d.horario}` : ''}`

  const setTrabajo = (i, k, v) => setTrabajos((ts) => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)))
  const completos = trabajos.filter((t) => t.fecha)
  const usosOk = usos.filter(Boolean)
  const requiereJefe = !esAdmin(usuario)
  const listo = (completos.length + usosOk.length) > 0 && motivo.trim().length >= 5 && (!requiereJefe || aprobador)
    && completos.length === trabajos.length && usosOk.length === usos.length

  const resumen = useMemo(() => [
    ...completos.map((t) => ({ tipo: 'trabajo', fecha: t.fecha, horario: dias?.find((d) => d.fecha === t.fecha)?.horario, descanso: t.descanso || null })),
    ...usosOk.map((f) => ({ tipo: 'saldo', fecha: f })),
  ], [trabajos, usos, dias, saldo])

  async function enviar() {
    setError('')
    setEnviando(true)
    try {
      await api('/permutas', { method: 'POST', body: {
        usuario_id: paraOtro ? usuario.id : null, motivo, aprobador_id: aprobador,
        trabajos: completos.map((t) => ({ fecha: t.fecha, descanso: t.descanso || null })), usar_saldo: usosOk,
      } })
      avisar('Tu permuta se envió: la aprueban tu jefe y después GH.', { tipo: 'exito', titulo: 'Permuta enviada' })
      window.dispatchEvent(new Event('pendientes:refrescar'))
      onSaved()
    } catch (e) {
      setError(e.message)
    } finally {
      setEnviando(false)
    }
  }

  const selector = (valor, opciones, onCambio, vacio, filtro = () => true) => (
    <select value={valor} onChange={(e) => onCambio(e.target.value)}>
      <option value="">{vacio}</option>
      {opciones.filter((d) => d.fecha === valor || (!usados.has(d.fecha) && filtro(d))).map((d) => (
        <option key={d.fecha} value={d.fecha}>{etiqueta(d)}</option>
      ))}
    </select>
  )

  return (
    <Modal titulo={`Permuta de día${paraOtro ? ` · ${usuario.nombre}` : ''}`} onClose={onClose} ancho clase="permuta-modal"
      pie={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={!listo || enviando} onClick={enviar}>{enviando ? 'Enviando…' : 'Enviar a aprobación'}</button>
      </>}>
      <p className="muted pm-intro">
        Trabaja un día que <b>no te toca</b> (con el horario de tu turno para ese día de la semana) y descansa a cambio un
        día laborable, uno por uno. Si aún no sabes cuál, mándalo <b>a tu saldo de permuta</b> (aparte de tus vacaciones) y
        elígelo después, antes del vencimiento que pone tu jefe. No se pueden elegir festivos. La aprueban tu jefe y luego GH.
      </p>
      {!dias ? <p className="muted">Cargando tus días…</p> : (<>
        <div className="pm-seccion">
          <h4><Briefcase size={15} /> Días a trabajar</h4>
          {trabajos.map((t, i) => (
            <div key={i} className="pm-fila">
              <label>Trabajo el
                {selector(t.fecha, opcionesTrabajo, (v) => setTrabajo(i, 'fecha', v), 'Elige un día que no te toca…')}
              </label>
              <ArrowLeftRight size={16} className="pm-flecha" />
              <label>Y descanso el
                {selector(t.descanso, opcionesDescanso, (v) => setTrabajo(i, 'descanso', v), 'A mi saldo (lo elijo después)')}
              </label>
              <button type="button" className="icon-btn plain" aria-label="Quitar" onClick={() => setTrabajos((ts) => ts.filter((_, j) => j !== i))}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {trabajos.length + usos.length < max && (
            <button type="button" className="btn btn-sm" onClick={() => setTrabajos((ts) => [...ts, { fecha: '', descanso: '' }])}>
              <Plus size={14} /> Agregar día a trabajar
            </button>
          )}
          {!opcionesTrabajo.length && <p className="muted">No tienes días libres para trabajar en los próximos {saldo?.horizonte || 120} días.</p>}
        </div>

        <div className="pm-seccion">
          <h4><Wallet size={15} /> Mi saldo de permuta</h4>
          {saldo && (
            <div className="pm-saldo-cifras">
              <span><b>{saldo.disponible}</b> disponible{saldo.disponible === 1 ? '' : 's'}</span>
              <span><b>{saldo.por_trabajar}</b> por trabajar</span>
              <span><b>{saldo.por_aprobar}</b> por aprobar</span>
              <span><b>{saldo.usado}</b> con descanso aprobado</span>
              {saldo.vencido > 0 && <span className="neg"><b>{saldo.vencido}</b> vencidos</span>}
              {saldo.proximo_vencimiento && <span>Próximo vencimiento: <b>{fmtFecha(saldo.proximo_vencimiento, false)}</b></span>}
            </div>
          )}
          {saldo?.dias?.some((d) => !d.fecha_descanso) && (
            <ul className="pm-saldo-dias">
              {saldo.dias.filter((d) => !d.fecha_descanso).map((d) => (
                <li key={d.id} className={`pm-est-${d.estado}`}>
                  Trabajado el <b>{fmtFecha(d.fecha_trabajo)}</b> · {ESTADOS_SALDO[d.estado] || d.estado}
                  {d.estado !== 'vencido' && <> · vence {fmtFecha(d.vencimiento, false)}</>}
                </li>
              ))}
            </ul>
          )}
          {usos.map((f, i) => (
            <div key={i} className="pm-fila">
              <label>Descanso con mi saldo el
                {selector(f, opcionesDescanso, (v) => setUsos((us) => us.map((x, j) => (j === i ? v : x))), 'Elige un día laborable…',
                  (d) => !vencMax || d.fecha <= vencMax)}
              </label>
              <button type="button" className="icon-btn plain" aria-label="Quitar" onClick={() => setUsos((us) => us.filter((_, j) => j !== i))}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {disponibles.length > usos.length && trabajos.length + usos.length < max && (
            <button type="button" className="btn btn-sm" onClick={() => setUsos((us) => [...us, ''])}>
              <Coffee size={14} /> Descansar un día con mi saldo
            </button>
          )}
          {!disponibles.length && <p className="muted">Los días van a tu saldo cuando ya los trabajaste y se aprobó la permuta.</p>}
        </div>

        <label className="campo">Motivo *
          <textarea rows={2} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ej. cubrir el inventario del sábado; descanso el lunes siguiente." />
        </label>
        <label className="campo">Jefe que aprueba {requiereJefe && '*'}
          <SelectorJefe empleado={usuario} value={aprobador} onChange={setAprobador} />
        </label>
        {resumen.length > 0 && (<><h4 className="pm-resumen-tit">Resumen</h4><DiasPermuta dias={resumen} conVencimiento={false} /></>)}
        {error && <div className="alerta error">{error}</div>}
      </>)}
    </Modal>
  )
}
