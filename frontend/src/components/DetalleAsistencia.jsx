import { useEffect, useState } from 'react'
import { LogIn, LogOut } from 'lucide-react'
import { api } from '../api'
import Avatar from './Avatar'
import Modal from './Modal'
import { DelDia } from './DetalleSolicitud'
import { ESTADOS, RESULTADOS_ASISTENCIA, SEMAFORO, TIPOS_NOMINA, fmtFecha, fmtMinutos } from '../utils'

// Cuánto antes o después de su horario (o de lo autorizado), también cuando está dentro de lo normal
function diferencia(x) {
  if (!x.minutos) return null
  if (x.lado === 'entrada') return x.minutos > 0 ? `${fmtMinutos(x.minutos)} después de su entrada` : `${fmtMinutos(-x.minutos)} antes de su entrada`
  if (x.minutos > 0) return `${fmtMinutos(x.minutos)} después de su salida`
  if (x.minutos < 0) return `${fmtMinutos(-x.minutos)} antes de su salida`
  return null
}

function Lado({ titulo, icono: Icono, x, horario }) {
  const c = x ? SEMAFORO[x.semaforo] : '#94a3b8'
  const conPermiso = x && x.permiso_id
  const datos = !x ? [] : [
    [x.lado === 'entrada' ? 'Llegó' : 'Salió', x.real ? `${x.real}${x.real_fuente === 'caseta' ? ' (registro de caseta)' : ''}` : 'Sin registro de caseta'],
    ['Su horario', horario ? (x.lado === 'entrada' ? horario.entrada : horario.salida) : 'Sin turno'],
    conPermiso && ['Permiso', `${x.tipo_nombre}${x.origen === 'caseta' ? ' (pedido en caseta)' : ''} · ${ESTADOS[x.estado_permiso] || x.estado_permiso}`],
    conPermiso && [x.lado === 'entrada' ? 'Autorizado hasta' : 'Autorizado desde', x.autorizado],
    conPermiso && [x.estado_permiso === 'solicitado' ? 'Lo autoriza' : 'Autorizó', x.autorizo || x.aprobador || 'GH'],
    conPermiso && x.tipo_nomina && ['En nómina', TIPOS_NOMINA[x.tipo_nomina] || x.tipo_nomina],
    x.registrado_por && ['Registró en caseta', x.registrado_por],
    // Entró sin permiso y caseta lo dejó pasar bajo su responsabilidad
    x.acceso_caseta_por && x.acceso_caseta_por !== x.registrado_por && ['Lo dejó entrar', x.acceso_caseta_por],
    x.acceso_caseta && ['Por qué lo dejó entrar caseta', x.acceso_caseta],
    x.motivo_general && ['Motivo general de la llegada tarde', x.motivo_general],
    x.motivo && ['Motivo', x.motivo],
    x.motivo_rechazo && ['Motivo del rechazo', x.motivo_rechazo],
  ].filter(Boolean)
  const dif = x && diferencia(x)
  return (
    <section className="da-lado" style={{ '--c': c }}>
      <div className="da-cab">
        <i><Icono size={16} /></i>
        <div>
          <small>{titulo}</small>
          <b>{x ? `${x.hora || '—'} · ${RESULTADOS_ASISTENCIA[x.lado][x.resultado]}` : 'Sin registro'}</b>
          {dif && <span>{dif}</span>}
        </div>
        {dif && <em className="da-tiempo">{fmtMinutos(Math.abs(x.minutos))}</em>}
      </div>
      {datos.length > 0 && (
        <dl className="da-datos">
          {datos.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}
        </dl>
      )}
    </section>
  )
}

/** Entrada y salida de una persona en un día: a qué hora entró y salió, contra su horario, con qué permiso y si cumplió. */
export default function DetalleAsistencia({ usuarioId, fecha, delDia = [], onClose }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api('/calendario/asistencia', { query: { fecha, usuario_id: usuarioId } }).then(setD).catch((e) => setError(e.message))
  }, [usuarioId, fecha])
  return (
    <Modal titulo={`Entrada y salida · ${fmtFecha(fecha)}`} onClose={onClose} pie={<button className="btn" onClick={onClose}>Cerrar</button>}>
      {error && <div className="alerta error">{error}</div>}
      {!d && !error && <div className="muted">Cargando…</div>}
      {d && (
        <div className="da">
          {delDia.length > 0 && <DelDia items={delDia} />}
          <div className="apr-det-quien">
            <Avatar usuario={{ id: d.usuario_id, nombre: d.nombre, tiene_foto: d.tiene_foto }} tam={40} />
            <div>
              <b>{d.nombre}</b>
              <small>{[d.puesto, d.turno && `Turno ${d.turno}`, d.horario && `${d.horario.entrada}–${d.horario.salida}`].filter(Boolean).join(' · ')}</small>
            </div>
          </div>
          <Lado titulo="Entrada" icono={LogIn} x={d.entrada} horario={d.horario} />
          <Lado titulo="Salida" icono={LogOut} x={d.salida} horario={d.horario} />
        </div>
      )}
    </Modal>
  )
}
