import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { useAuth } from './auth'
import { esConfig, SALIDAS_EQUIPO, esAdmin, esCaseta, esMedico, esSuperAdmin, esTI, inicioDe, sinVacaciones } from './utils'
import Layout, { esJefe } from './components/Layout'
import LayoutCaseta, { SinAccesoCaseta } from './components/LayoutCaseta'
import { MODO_CASETA } from './appCaseta'
import Login from './pages/Login'
import CambioObligatorio from './pages/CambioObligatorio'
import ConfirmarDatos from './pages/ConfirmarDatos'
import Caseta from './pages/Caseta'
import SalidasEquipo from './pages/SalidasEquipo'
import TI from './pages/TI'
import Estimados from './pages/Estimados'
import MisVacaciones from './pages/MisVacaciones'
import EquipoVacaciones from './pages/EquipoVacaciones'
import Solicitudes from './pages/Solicitudes'
import MiEquipo from './pages/MiEquipo'
import Empleados from './pages/Empleados'
import Turnos from './pages/Turnos'
import Grupos from './pages/Grupos'
import Festivos from './pages/Festivos'
import Configuracion from './pages/Configuracion'
import Bitacora from './pages/Bitacora'
import SuperAdmin from './pages/SuperAdmin'
import Consultas from './pages/Consultas'

/** Aprobaciones: el jefe ve las solicitudes de su personal; GH y el super administrador, las de todas sus sedes. */
function PorAprobar() {
  const { user } = useAuth()
  return <Solicitudes modo={esAdmin(user) ? 'admin' : 'jefe'} />
}

function SoloConfig({ children }) {
  const { user } = useAuth()
  return esConfig(user) ? children : <Navigate to="/" replace />
}

function SoloAdmin({ children }) {
  const { user } = useAuth()
  return esAdmin(user) ? children : <Navigate to="/" replace />
}

function SoloSuperAdmin({ children }) {
  const { user } = useAuth()
  return esSuperAdmin(user) ? children : <Navigate to="/" replace />
}

function SoloCaseta({ children }) {
  const { user } = useAuth()
  return esCaseta(user) ? children : <Navigate to="/" replace />
}

function SoloTI({ children }) {
  const { user } = useAuth()
  return esTI(user) ? children : <Navigate to="/" replace />
}

function ConVacaciones({ children }) {
  const { user } = useAuth()
  return sinVacaciones(user) ? <Navigate to={inicioDe(user)} replace /> : children
}

function SoloMedico({ children }) {
  const { user } = useAuth()
  return esMedico(user) ? children : <Navigate to="/" replace />
}

function SoloJefe({ children }) {
  const { user } = useAuth()
  return esJefe(user) ? children : <Navigate to="/" replace />
}

function VacacionesEmpleado() {
  const { id } = useParams()
  return <MisVacaciones key={id} usuarioId={Number(id)} />
}

export default function App() {
  const { user, cargando } = useAuth()
  if (cargando) return <div style={{ padding: 40 }}>Cargando…</div>
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login />} />
      </Routes>
    )
  }
  // Primer inicio de sesión con contraseña temporal: solo puede cambiarla
  if (user.debe_cambiar_password && user.auth_method !== 'microsoft') return <CambioObligatorio />
  // Cada 6 meses desde el registro o el último cambio: confirmar o actualizar datos personales
  if (user.debe_confirmar_datos) return <ConfirmarDatos />
  // App de Caseta instalada en Android: solo la pantalla de Caseta
  if (MODO_CASETA) {
    if (!esCaseta(user)) return <SinAccesoCaseta />
    return (
      <Routes>
        <Route element={<LayoutCaseta />}>
          <Route path="/caseta" element={<Caseta />} />
          <Route path="*" element={<Navigate to="/caseta" replace />} />
        </Route>
      </Routes>
    )
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={sinVacaciones(user) ? <Navigate to={inicioDe(user)} replace /> : <MisVacaciones />} />
        <Route path="/consultas" element={<SoloMedico><Consultas /></SoloMedico>} />
        <Route path="/caseta" element={<SoloCaseta><Caseta /></SoloCaseta>} />
        {SALIDAS_EQUIPO && <Route path="/equipos" element={<ConVacaciones><SalidasEquipo /></ConVacaciones>} />}
        <Route path="/ti" element={<SoloTI><TI /></SoloTI>} />
        <Route path="/mis-solicitudes" element={<ConVacaciones><Solicitudes modo="propio" /></ConVacaciones>} />
        <Route path="/cumpleanos" element={<ConVacaciones><Estimados /></ConVacaciones>} />
        <Route path="/aprobaciones" element={<SoloJefe><PorAprobar /></SoloJefe>} />
        <Route path="/mi-equipo" element={<SoloJefe><MiEquipo /></SoloJefe>} />
        <Route path="/mi-equipo/todos" element={<SoloJefe><EquipoVacaciones key="equipo" /></SoloJefe>} />
        <Route path="/mi-equipo/:id/vacaciones" element={<SoloJefe><VacacionesEmpleado /></SoloJefe>} />
        <Route path="/solicitudes" element={<Navigate to="/aprobaciones" replace />} />
        <Route path="/equipo" element={<SoloJefe><EquipoVacaciones key="general" general /></SoloJefe>} />
        <Route path="/empleados" element={<SoloAdmin><Empleados /></SoloAdmin>} />
        <Route path="/empleados/:id/vacaciones" element={<SoloAdmin><VacacionesEmpleado /></SoloAdmin>} />
        <Route path="/turnos" element={<SoloConfig><Turnos /></SoloConfig>} />
        <Route path="/grupos" element={<SoloConfig><Grupos /></SoloConfig>} />
        <Route path="/festivos" element={<SoloConfig><Festivos /></SoloConfig>} />
        <Route path="/configuracion" element={<SoloConfig><Configuracion /></SoloConfig>} />
        <Route path="/bitacora" element={<SoloAdmin><Bitacora /></SoloAdmin>} />
        <Route path="/super-admin" element={<SoloSuperAdmin><SuperAdmin /></SoloSuperAdmin>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
