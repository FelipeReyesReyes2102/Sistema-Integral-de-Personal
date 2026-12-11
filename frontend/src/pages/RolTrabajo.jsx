import { Navigate, useSearchParams } from 'react-router-dom'
import { CalendarRange, Layers, UsersRound } from 'lucide-react'
import { useAuth } from '../auth'
import { ROL_TRABAJO_PESTANAS, puede } from '../utils'
import RolTurnos from '../components/RolTurnos'
import AreasSede from '../components/AreasSede'
import Grupos from './Grupos'

// Pestañas de Rol de trabajo (Mi personal): el rol de cada semana, los grupos de planta y las áreas
const SECCIONES = [
  ['rol', 'Rol de turnos', CalendarRange],
  ['grupos', 'Grupos', UsersRound],
  ['areas', 'Áreas', Layers],
]

export default function RolTrabajo() {
  // La pestaña va en la dirección (?seccion=grupos) para poder enlazarla y no perderla al recargar
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const visibles = SECCIONES.filter(([k]) => puede(user, ...ROL_TRABAJO_PESTANAS[k]))
  if (!visibles.length) return <Navigate to="/" replace />
  const seccion = visibles.some(([k]) => k === params.get('seccion')) ? params.get('seccion') : visibles[0][0]
  return (
    <>
      <div className="pestanas" role="tablist">
        {visibles.map(([k, t, Icono]) => (
          <button key={k} role="tab" aria-selected={seccion === k} className={seccion === k ? 'activo' : ''}
            onClick={() => setParams({ seccion: k }, { replace: true })}>
            <Icono size={16} /> {t}
          </button>
        ))}
      </div>
      <div className="config-seccion" role="tabpanel">
        {seccion === 'rol' && <RolTurnos />}
        {seccion === 'grupos' && <Grupos />}
        {seccion === 'areas' && <AreasSede />}
      </div>
    </>
  )
}
