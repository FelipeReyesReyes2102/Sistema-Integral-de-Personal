import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BookOpen, CalendarDays, Clock, DoorOpen, Home, MonitorCheck, Stethoscope, KeyRound, ListChecks, LogOut, Menu, PanelLeftClose, PanelLeftOpen,
  ClipboardList, History, PartyPopper, Settings, ShieldCheck, Users, UsersRound, X,
} from 'lucide-react'
import { api, elegirSede, sedeActiva } from '../api'
import { useAuth } from '../auth'
import { vistasDesde, marcarVistas, ROLES, esAdmin as esAdminFn, esConfig, esMedico, esTI, sinVacaciones } from '../utils'
import Avatar from './Avatar'
import CambiarPassword from './CambiarPassword'
import PerfilUsuario from './PerfilUsuario'
import { VERSION } from '../version'

// Título de cada página y, en una línea, para qué sirve
const PAGINAS = {
  '/': ['Mi calendario'],
  '/mis-solicitudes': ['Mis solicitudes', 'Lo que has pedido: lo que espera respuesta y lo ya resuelto.'],
  '/caseta': ['Caseta', 'Revisa quién tiene permiso de salir hoy y solicita el ingreso de quien llega tarde.'],
  '/equipos': ['Salida de equipo de cómputo', 'Pide permiso para sacar un equipo de la empresa y consulta en qué va tu solicitud.'],
  '/cumpleanos': ['Cumpleaños y aniversarios', 'Los del personal de tu sede aparecen en tu calendario; puedes ocultarlos.'],
  '/ti': ['Salidas de equipo (TI)', 'Revisa las salidas de equipo ya autorizadas por el jefe: séllalas o recházalas.'],
  '/aprobaciones': ['Aprobaciones', 'Solicitudes de tu personal que esperan tu respuesta.'],
  '/aprobaciones#gh': ['Aprobaciones', 'Todas las solicitudes de tus sedes, con su estado.'],
  '/mi-equipo': ['Mi equipo', 'Las personas que te reportan, sus días disponibles y su calendario.'],
  '/equipo': ['Calendario general', 'Quién está de vacaciones, con permiso o incapacidad cada día.'],
  '/equipo#jefe': ['Calendario del equipo', 'Quién de tu equipo está de vacaciones, con permiso o incapacidad cada día.'],
  '/empleados': ['Empleados', 'Alta, datos y permisos de cada persona.'],
  '/turnos': ['Turnos y rotación', 'Horarios de trabajo y rotación de los grupos de planta.'],
  '/grupos': ['Grupos de planta', 'Grupos de personal de planta y sus integrantes.'],
  '/festivos': ['Días festivos', 'Días que no se trabajan y no se descuentan de las vacaciones.'],
  '/configuracion': ['Configuración', 'Reglas de vacaciones y permisos, correo, Microsoft y SharePoint por sede.'],
  '/consultas': ['Consultas médicas', 'Registra consultas e incapacidades y revisa la bitácora.'],
  '/bitacora': ['Bitácora', 'Quién cambió qué y cuándo.'],
  '/super-admin': ['Super administrador'],
}

export const esJefe = (u) => u?.es_jefe || esAdminFn(u)

// Preferencia del menú lateral encogido (solo en este navegador)
const leerColapsado = () => {
  try { return localStorage.getItem('sip-menu-colapsado') === '1' } catch { return false }
}

/** Manual que corresponde a cada tipo de usuario (en /manuales/, servido por el contenedor web). */
function manualDe(user, jefe) {
  const m = { superadmin: 'superadmin', admin: 'gh', gerencia_gh: 'gh', administrador: 'gh', caseta: 'caseta', medico: 'servicio-medico' }[user.rol]
    || (jefe ? 'jefe' : esTI(user) ? 'ti' : 'empleado')
  return `/manuales/manual-${m}.html`
}

export default function Layout() {
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  const [pendientes, setPendientes] = useState({ total: 0, todas: 0 })
  const [menu, setMenu] = useState(false)
  const [pwd, setPwd] = useState(false)
  const [perfil, setPerfil] = useState(false)
  const [colapsado, setColapsado] = useState(leerColapsado)
  const esAdmin = esAdminFn(user)
  // Sin selector de sede: siempre se consultan todas las sedes de la persona (se olvida una sede elegida antes)
  useEffect(() => { if (sedeActiva()) elegirSede('') }, [])
  const jefe = esJefe(user)

  const conPendientes = jefe || esTI(user) || !sinVacaciones(user)
  useEffect(() => {
    if (!conPendientes) return
    // Con la última vez que vi «Mis solicitudes»: cuántas cambiaron desde entonces (la primera vez solo se guarda la hora)
    const cargar = () => {
      const desde = vistasDesde(user)
      api('/pendientes', { query: desde ? { vistas_desde: desde } : {} })
        .then((r) => { if (!desde) marcarVistas(user, r.ahora); setPendientes(r) }).catch(() => {})
    }
    cargar()
    const t = setInterval(cargar, 60000)
    window.addEventListener('pendientes:refrescar', cargar)
    return () => {
      clearInterval(t)
      window.removeEventListener('pendientes:refrescar', cargar)
    }
  }, [conPendientes])

  useEffect(() => setMenu(false), [pathname])
  useEffect(() => {
    try { localStorage.setItem('sip-menu-colapsado', colapsado ? '1' : '0') } catch { /* sin almacenamiento */ }
  }, [colapsado])

  const [titulo, descripcion] = PAGINAS[pathname === '/equipo' && !esAdmin ? '/equipo#jefe' : pathname === '/aprobaciones' && esAdmin ? '/aprobaciones#gh' : pathname] || [pathname.includes('/vacaciones') ? 'Vacaciones del colaborador' : '']
  // El inicio y el calendario de un colaborador ocupan toda la pantalla: no llevan encabezado
  const conEncabezado = pathname !== '/' && !pathname.includes('/vacaciones')
  const badge = (n) => n > 0 && <span className="badge">{n}</span>
  // Los enlaces entran escalonados la primera vez que se pinta el menú
  let orden = 0
  const retraso = () => ({ animationDelay: `${180 + orden++ * 35}ms` })
  const link = (to, Icon, texto, extra) => (
    <NavLink to={to} end className="nav-link" title={colapsado ? texto : undefined} style={retraso()}>
      <Icon size={18} /> <span className="nav-texto">{texto}</span> {extra}
    </NavLink>
  )

  const navegacion = (
    <>
      {!sinVacaciones(user) && (
        <>
          <div className="seccion">Mi espacio</div>
          {link('/', Home, 'Mi calendario')}
          {link('/mis-solicitudes', ClipboardList, 'Mis solicitudes', badge(pendientes.mis_cambios))}
        </>
      )}
      {jefe && (
        <>
          <div className="seccion">Mi personal</div>
          {link('/aprobaciones', ListChecks, 'Aprobaciones', badge(esAdmin ? pendientes.todas : pendientes.total))}
          {link('/equipo', CalendarDays, esAdmin ? 'Calendario general' : 'Calendario del equipo')}
        </>
      )}
      {esTI(user) && (
        <>
          <div className="seccion">TI</div>
          {link('/ti', MonitorCheck, 'Salidas de equipo', badge(pendientes.ti_equipos))}
        </>
      )}
      {user.rol === 'caseta' && (
        <>
          <div className="seccion">Caseta</div>
          {link('/caseta', DoorOpen, 'Permisos y retardos')}
        </>
      )}
      {esMedico(user) && (
        <>
          <div className="seccion">Servicio médico</div>
          {link('/consultas', Stethoscope, 'Consultas médicas')}
        </>
      )}
      {esAdmin && (
        <>
          <div className="seccion">Gestión Humana</div>
          {link('/empleados', Users, 'Empleados')}
          {link('/caseta', DoorOpen, 'Caseta')}
        </>
      )}
      {esConfig(user) && (
        <>
          <div className="seccion">Ajustes</div>
          {link('/grupos', UsersRound, 'Grupos')}
          {link('/turnos', Clock, 'Turnos')}
          {link('/festivos', PartyPopper, 'Festivos')}
          {link('/configuracion', Settings, 'Configuración')}
          {esAdmin && link('/bitacora', History, 'Bitácora')}
          {user.rol === 'superadmin' && link('/super-admin', ShieldCheck, 'Super administrador')}
        </>
      )}
    </>
  )
  const amplio = orden <= 7

  return (
    <div className={`app ${colapsado ? 'menu-colapsado' : ''}`}>
      {menu && <div className="overlay" style={{ zIndex: 35 }} onClick={() => setMenu(false)} />}
      <aside className={`sidebar ${menu ? 'abierto' : ''} ${amplio ? 'amplio' : ''}`}>
        <div className="brand">
          {/* Como Autori-SAP: monograma con borde verde, nombre con etiqueta y la versión debajo */}
          <div className="marca" title="SIP-O · Sistema Integral de Personal">
            <span className="monograma"><img src="/icono-sip.png" alt="SIP-O" /></span>
            <span className="marca-txt nav-texto">
              <span className="marca-nombre">SIP<span className="marca-tag">O</span></span>
              <span className="marca-version" title="Versión del sistema">Versión {VERSION}</span>
            </span>
          </div>
          <button className="menu-toggle oculto-movil" onClick={() => setColapsado(!colapsado)}
            title={colapsado ? 'Expandir menú' : 'Encoger menú'} aria-label={colapsado ? 'Expandir menú' : 'Encoger menú'}>
            {colapsado ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <div className="marca-empresa nav-texto">
            Sistema Integral de Personal
            <span className="otek-chip"><img src="/logo-otek.png" alt="O-tek" /></span>
          </div>
        </div>
        <nav>
          {navegacion}
        </nav>
        <div className="usuario">
          <button type="button" className="usuario-boton" onClick={() => setPerfil(true)}
            title={`${user.nombre} · ${ROLES[user.rol]} — ver mi información`}>
            <span className="usuario-foto"><Avatar usuario={user} tam={40} /><i title="En línea" /></span>
            <span className="usuario-txt nav-texto">
              <b className="nombre">{user.nombre}</b>
              <small className="usuario-rol">{ROLES[user.rol]}{user.es_jefe && !esAdmin ? ' · Jefe' : ''}</small>
            </span>
          </button>
          <div className="usuario-acciones">
            <a className="icono-barra" href={manualDe(user, jefe)} target="_blank" rel="noopener" title="Manual de usuario" aria-label="Manual de usuario">
              <BookOpen size={17} />
            </a>
            {user.puede_usar_password && user.auth_method !== 'microsoft' && (
              <button type="button" className="icono-barra" onClick={() => setPwd(true)} title="Cambiar contraseña" aria-label="Cambiar contraseña">
                <KeyRound size={17} />
              </button>
            )}
            <button type="button" className="icono-barra salir" onClick={logout} title="Cerrar sesión" aria-label="Cerrar sesión">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1>{titulo}</h1>
        </header>
        <main className="contenido">
          {conEncabezado && titulo && (
            <div className="pagina-cab">
              <h1>{titulo}</h1>
              {descripcion && <p>{descripcion}</p>}
            </div>
          )}
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav">
        {!sinVacaciones(user) && <NavLink to="/" end><Home size={22} />Inicio</NavLink>}
        {!sinVacaciones(user) && <NavLink to="/mis-solicitudes"><ClipboardList size={22} />Solicitudes{badge(pendientes.mis_cambios)}</NavLink>}
        {jefe && (
          <NavLink to="/aprobaciones">
            <ListChecks size={22} />Aprobaciones
            {badge(esAdmin ? pendientes.todas : pendientes.total)}
          </NavLink>
        )}
        {esMedico(user) && <NavLink to="/consultas"><Stethoscope size={22} />Consultas</NavLink>}
        {user.rol === 'caseta' && <NavLink to="/caseta"><DoorOpen size={22} />Caseta</NavLink>}
        {esTI(user) && !esAdmin && <NavLink to="/ti"><MonitorCheck size={22} />TI{badge(pendientes.ti_equipos)}</NavLink>}
        <button className={menu ? 'active' : ''} onClick={() => setMenu(!menu)}>
          {menu ? <X size={22} /> : <Menu size={22} />}Menú
        </button>
      </nav>
      {pwd && <CambiarPassword onClose={() => setPwd(false)} />}
      {perfil && <PerfilUsuario onClose={() => setPerfil(false)} onPassword={() => setPwd(true)} />}
    </div>
  )
}
