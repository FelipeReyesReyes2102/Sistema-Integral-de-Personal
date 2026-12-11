import { useEffect, useState } from 'react'
import { CheckCircle2, LogOut, Undo2, XCircle } from 'lucide-react'
import { api } from '../api'
import Avatar from './Avatar'
import Modal from './Modal'
import { fmtMinutos } from '../utils'

const ahoraHHMM = () => new Date().toTimeString().slice(0, 5)

/** Minutos después de su hora de salida (un turno que cruza la medianoche cuenta al día siguiente). */
export function minutosDespues(salida, hora = ahoraHHMM()) {
  if (!salida) return 0
  const [h1, m1] = salida.split(':').map(Number)
  const [h2, m2] = hora.split(':').map(Number)
  let d = h2 * 60 + m2 - (h1 * 60 + m1)
  if (d < -720) d += 1440
  return d
}

/** Caseta registra que el empleado sale después de su horario: solo queda el registro (no se aprueba ni se avisa). */
export default function CasetaSalidaTarde({ persona, onCerrar, onCambio }) {
  const [hora, setHora] = useState(ahoraHHMM())
  const [motivo, setMotivo] = useState('')
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  // La hora es la actual y no se puede cambiar (el servidor registra su propia hora)
  useEffect(() => {
    const t = setInterval(() => setHora(ahoraHHMM()), 15000)
    return () => clearInterval(t)
  }, [])
  const min = minutosDespues(persona.salida_hoy, hora)

  async function registrar() {
    setOcupado(true); setError('')
    try {
      setRes(await api('/caseta/salidas-tarde', { method: 'POST', body: { usuario_id: persona.id, motivo: motivo.trim() || null } }))
      onCambio?.()
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  async function deshacer() {
    try { await api(`/caseta/salidas-tarde/${res.id}/cancelar`, { method: 'POST' }); onCambio?.(); onCerrar() } catch (e) { setError(e.message) }
  }

  return (
    <Modal titulo={res ? 'Salida tarde registrada' : 'Registrar salida tarde'} onClose={onCerrar}
      pie={res ? (
        <>
          <button className="btn" onClick={deshacer}><Undo2 size={15} /> Deshacer</button>
          <button className="btn btn-primary" onClick={onCerrar}>Listo</button>
        </>
      ) : (
        <>
          <button className="btn" onClick={onCerrar}>Cancelar</button>
          <button className="btn btn-primary" onClick={registrar} disabled={ocupado || !persona.salida_hoy || min <= 0}>
            <LogOut size={15} /> {ocupado ? 'Registrando…' : 'Registrar salida tarde'}
          </button>
        </>
      )}>
      <div className={`confirmar-persona ${res ? 'ok' : ''}`}>
        {res && <div className="escaneo-titulo"><CheckCircle2 size={24} /> SALIDA TARDE REGISTRADA</div>}
        <Avatar usuario={{ id: persona.id, nombre: persona.nombre, tiene_foto: persona.tiene_foto }} tam={120} />
        <div className="confirmar-nombre">{persona.nombre}</div>
        {persona.salida_hoy
          ? <div className="muted">Horario de hoy: {persona.entrada_hoy}–{persona.salida_hoy}</div>
          : <div className="muted">Sin turno asignado</div>}
        {res ? (
          <p style={{ margin: '10px 0 0' }}>Salió a las <b>{res.hora_salida}</b>: {fmtMinutos(res.minutos)} después de su horario ({res.hora_turno}).</p>
        ) : persona.salida_hoy && (
          <p style={{ margin: '10px 0 0' }}>
            {min > 0 ? <>Sale a las <b>{hora}</b>: {fmtMinutos(min)} después de su horario.</> : `Su salida es a las ${persona.salida_hoy}: aún no es salida tarde.`}
          </p>
        )}
        {!res && (
          <label className="campo" style={{ width: '100%', marginTop: 12, textAlign: 'left' }}>Motivo (opcional)
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} placeholder="Por ejemplo: cierre de mes" />
          </label>
        )}
        {error && <div className="alerta error" style={{ marginTop: 10, textAlign: 'left' }}><XCircle size={16} /> {error}</div>}
      </div>
    </Modal>
  )
}
