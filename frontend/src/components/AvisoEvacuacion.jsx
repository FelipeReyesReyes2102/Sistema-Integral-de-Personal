import { useEffect, useState } from 'react'
import { Siren } from 'lucide-react'
import { api } from '../api'
import { puede } from '../utils'
import Modal from './Modal'
import PaseEvacuacion from './PaseEvacuacion'

/** En SIP-O (no en la app de caseta): si hay un pase de lista de evacuación en curso en su sede, los jefes (y caseta/GH)
 *  ven un aviso rojo arriba para abrirlo y marcar a su personal. */
export default function AvisoEvacuacion({ user }) {
  const aplica = !!user?.es_jefe || puede(user, 'caseta.usar')
  const [evac, setEvac] = useState(null)
  const [abierto, setAbierto] = useState(false)
  useEffect(() => {
    if (!aplica) return undefined
    const cargar = () => api('/caseta/evacuacion').then(setEvac).catch(() => {})
    cargar()
    const t = setInterval(cargar, 30000)
    return () => clearInterval(t)
  }, [aplica])
  const e = evac?.activa
  if (!e) return null
  return (
    <>
      <button type="button" className={`aviso-evacuacion ${e.motivo}`} onClick={() => setAbierto(true)}>
        <Siren size={20} />
        <span><b>{e.motivo === 'emergencia' ? 'Evacuación en curso' : 'Simulacro de evacuación en curso'}</b> · {e.a_salvo} de {e.total} a salvo</span>
        <em>Pasar lista</em>
      </button>
      {abierto && (
        <Modal titulo="Pase de lista de evacuación" onClose={() => setAbierto(false)} clase="modal-en-planta"
          pie={<button className="btn btn-primary" onClick={() => setAbierto(false)}>Cerrar ventana</button>}>
          <PaseEvacuacion inicial={e} puedeCerrar={evac.puede_iniciar} onCambio={(x) => setEvac((v) => ({ ...v, activa: x }))}
            onCerrado={() => { setAbierto(false); setEvac((x) => ({ ...x, activa: null })) }} />
        </Modal>
      )}
    </>
  )
}
