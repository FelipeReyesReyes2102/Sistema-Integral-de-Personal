import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { useAuth } from './auth'
import { SALIDAS_EQUIPO, esSuperAdmin, esTI, inicioDe, puede, puedeConfig, sinVacaciones } from './utils'
import Layout, { esJefe } from './components/Layout'
import LayoutCaseta, { SinAccesoCaseta } from './components/LayoutCaseta'
import { MODO_CASETA } from './appCaseta'
import Login from './pages/Login'
import CambioObligatorio from './pages/CambioObligatorio'
import ConfirmarDatos from './pages/ConfirmarDatos'

// Cada pantalla se descarga al abrirla por primera vez (antes, todas al entrar)
const Caseta = lazy(() => import('./pages/Caseta'))
const SalidasEquipo = lazy(() => import('./pages/SalidasEquipo'))
const TI = lazy(() => import('./pages/TI'))
const Estimados = lazy(() => import('./pages/Estimados'))
const MisVacaciones = lazy(() => import('./pages/MisVacaciones'))
const EquipoVacaciones = lazy(() => import('./pages/EquipoVacaciones'))
const Solicitudes = lazy(() => import('./pages/Solicitudes'))
const MiEquipo = lazy(() => import('./pages/MiEquipo'))
const Empleados = lazy(() => import('./pages/Empleados'))
const Configuracion = lazy(() => import('./pages/Configuracion'))
const RolTrabajo = lazy(() => import('./pages/RolTrabajo'))
const Bitacora = lazy(() => import('./pages/Bitacora'))
const SuperAdmin = lazy(() => import('./pages/SuperAdmin'))
const Consultas = lazy(() => import('./pages/Consultas'))
const HorasExtra = lazy(() => import('./pages/HorasExtra'))

/** Su tipo de usuario no tiene ningún módulo asignado. */
function SinAcceso() {
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <h3 style={{ marginTop: 0 }}>Sin módulos asignados</h3>
      <p className="muted" style={{ marginBottom: 0 }}>Tu tipo de usuario todavía no tiene acceso a ningún módulo. Pide a Gestión Humana que te lo asigne.</p>
    </div>
  )
}

/** Aprobaciones: el jefe ve las solicitudes de su personal; GH y el super administrador, las de todas sus sedes. */
function PorAprobar() {
  const { user } = useAuth()
  return <Solicitudes modo={puede(user, 'aprobaciones.sede') ? 'admin' : 'jefe'} />
}

function SoloConfig({ children }) {
  const { user } = useAuth()
  return puedeConfig(user) ? children : <Navigate to="/" replace />
}

/** Pantalla que pide alguna función de un módulo (Configuración → Tipos de usuario). */
function ConPermiso({ f, children }) {
  const { user } = useAuth()
  return puede(user, ...[f].flat()) ? children : <Navigate to="/" replace />
}

function SoloSuperAdmin({ children }) {
  const { user } = useAuth()
  return esSuperAdmin(user) ? children : <Navigate to="/" replace />
}

function SoloCaseta({ children }) {
  const { user } = useAuth()
  return puede(user, 'caseta.usar') ? children : <Navigate to="/" replace />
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
  return puede(user, 'consultas.registrar') ? children : <Navigate to="/" replace />
}

/** Horas extra: los jefes (para su personal) y quien tenga alguna función del módulo. */
const conHorasExtra = (u) => !!u?.es_jefe || puede(u, 'horas_extra.pedir', 'horas_extra.aprobar', 'horas_extra.reporte', 'horas_extra.deuda')
function ConHorasExtra({ children }) {
  const { user } = useAuth()
  return conHorasExtra(user) ? children : <Navigate to="/" replace />
}

/** Calendario general: los jefes y quien tenga la función «Calendario general» (es a donde lo manda inicioDe; si la
 *  ruta lo regresara, la página rebotaría sin fin). */
function ConCalendarioGeneral({ children }) {
  const { user } = useAuth()
  return esJefe(user) || puede(user, 'calendario.general') ? children : <Navigate to="/" replace />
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
    if (!puede(user, 'caseta.usar')) return <SinAccesoCaseta />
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
        <Route index element={!puede(user, 'calendario.propio') ? <Navigate to={inicioDe(user)} replace /> : <MisVacaciones />} />
        <Route path="/consultas" element={<SoloMedico><Consultas /></SoloMedico>} />
        <Route path="/caseta" element={<SoloCaseta><Caseta /></SoloCaseta>} />
        {SALIDAS_EQUIPO && <Route path="/equipos" element={<ConVacaciones><SalidasEquipo /></ConVacaciones>} />}
        <Route path="/ti" element={<SoloTI><TI /></SoloTI>} />
        <Route path="/mis-solicitudes" element={<ConPermiso f="solicitudes.ver"><Solicitudes modo="propio" /></ConPermiso>} />
        <Route path="/cumpleanos" element={<ConVacaciones><Estimados /></ConVacaciones>} />
        <Route path="/aprobaciones" element={<SoloJefe><PorAprobar /></SoloJefe>} />
        <Route path="/horas-extra" element={<ConHorasExtra><HorasExtra /></ConHorasExtra>} />
        <Route path="/mi-equipo" element={<SoloJefe><MiEquipo /></SoloJefe>} />
        <Route path="/mi-equipo/todos" element={<SoloJefe><EquipoVacaciones key="equipo" /></SoloJefe>} />
        <Route path="/mi-equipo/:id/vacaciones" element={<SoloJefe><VacacionesEmpleado /></SoloJefe>} />
        <Route path="/solicitudes" element={<Navigate to="/aprobaciones" replace />} />
        <Route path="/equipo" element={<ConCalendarioGeneral><EquipoVacaciones key="general" general /></ConCalendarioGeneral>} />
        <Route path="/empleados" element={<ConPermiso f="empleados.ver"><Empleados /></ConPermiso>} />
        <Route path="/empleados/:id/vacaciones" element={<ConPermiso f="empleados.ver"><VacacionesEmpleado /></ConPermiso>} />
        <Route path="/turnos" element={<Navigate to="/configuracion?seccion=turnos" replace />} />
        <Route path="/grupos" element={<Navigate to="/rol-trabajo?seccion=grupos" replace />} />
        <Route path="/rol-trabajo" element={<ConPermiso f={['configuracion.rol', 'configuracion.grupos']}><RolTrabajo /></ConPermiso>} />
        <Route path="/festivos" element={<Navigate to="/configuracion?seccion=festivos" replace />} />
        <Route path="/configuracion" element={<SoloConfig><Configuracion /></SoloConfig>} />
        <Route path="/bitacora" element={<ConPermiso f="bitacora.ver"><Bitacora /></ConPermiso>} />
        <Route path="/super-admin" element={<SoloSuperAdmin><SuperAdmin /></SoloSuperAdmin>} />
        <Route path="/sin-acceso" element={<SinAcceso />} />
        <Route path="*" element={<Navigate to={inicioDe(user)} replace />} />
      </Route>
    </Routes>
  )
}
