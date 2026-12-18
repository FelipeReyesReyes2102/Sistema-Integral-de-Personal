import { useEffect, useState } from 'react'
import { Building2, RefreshCw, Users } from 'lucide-react'
import { api } from '../api'
import { CASETA_VISITAS } from '../utils'
import Avatar from './Avatar'
import Modal from './Modal'

/** Avisa al contador que hubo un ingreso o una salida (lo llama la pestaña Accesos). */
export const avisarCambioAccesos = () => { try { window.dispatchEvent(new Event('caseta-accesos')) } catch { /* sin eventos */ } }

/** Número de personas registradas en planta, siempre visible; al tocarlo, la lista de quiénes están dentro. */
export default function EnPlantaCaseta({ className = '' }) {
  const [res, setRes] = useState(null)
  const [visitas, setVisitas] = useState([])
  const [abierto, setAbierto] = useState(false)
  const cargar = () => {
    api('/caseta/accesos/resumen').then(setRes).catch(() => {})
    if (CASETA_VISITAS) api('/caseta/visitas').then(setVisitas).catch(() => {})
  }
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 30000)
    window.addEventListener('caseta-accesos', cargar)
    return () => { clearInterval(t); window.removeEventListener('caseta-accesos', cargar) }
  }, [])
  const dentro = visitas.filter((v) => v.vigente && v.dentro > 0)
  const total = CASETA_VISITAS ? res?.total : res?.empleados   // sin visitas a la vista, solo cuenta empleados
  return (
    <>
      <button className={`en-planta-btn ${className}`} onClick={() => { cargar(); setAbierto(true) }} title="Personas en planta">
        <Users size={18} /> <b>{res ? total : '…'}</b> <span>en planta</span>
      </button>
      {abierto && (
        <Modal titulo={`Personas en planta: ${total ?? ''}`} onClose={() => setAbierto(false)}
          pie={<><button className="btn" onClick={cargar}><RefreshCw size={14} /> Actualizar</button><button className="btn btn-primary" onClick={() => setAbierto(false)}>Cerrar</button></>}>
          <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>Personas con ingreso registrado en caseta y sin salida (últimas 24 h).</p>
          <h4 className="fila" style={{ gap: 6, margin: '4px 0 6px' }}><Users size={16} /> Empleados ({res?.empleados ?? 0})</h4>
          <div className="caseta-lista">
            {!res?.empleados_dentro?.length && <div className="muted" style={{ padding: 8 }}>No hay empleados con ingreso registrado.</div>}
            {res?.empleados_dentro?.map((e) => (
              <div key={e.usuario_id} className="caseta-item compacto">
                <Avatar usuario={{ id: e.usuario_id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={30} />
                <span style={{ flex: 1, minWidth: 0 }}><b>{e.nombre}</b></span>
                <span className="muted" style={{ fontSize: 12 }}>desde {e.desde}</span>
              </div>
            ))}
          </div>
          {CASETA_VISITAS && <h4 className="fila" style={{ gap: 6, margin: '14px 0 6px' }}><Building2 size={16} /> Proveedores y visitas ({res?.visitantes ?? 0})</h4>}
          {CASETA_VISITAS && !dentro.length && <div className="muted" style={{ padding: 8 }}>No hay proveedores ni visitas dentro.</div>}
          {CASETA_VISITAS && dentro.map((v) => (
            <div key={v.id} className="visita-grupo" style={{ marginTop: 6 }}>
              <div className="fila" style={{ gap: 8 }}><b>{v.empresa}</b><div className="espacio" /><span className="muted" style={{ fontSize: 12 }}>{v.dentro} dentro · desde {v.hora}</span></div>
              <div className="muted" style={{ fontSize: 12 }}>{v.personas.filter((p) => p.dentro).map((p) => p.nombre).join(', ')}</div>
            </div>
          ))}
        </Modal>
      )}
    </>
  )
}
