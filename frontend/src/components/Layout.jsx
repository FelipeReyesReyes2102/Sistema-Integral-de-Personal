import { useEffect, useState, Suspense } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BookOpen, CalendarDays, DoorOpen, Home, MonitorCheck, Stethoscope, KeyRound, ListChecks, LogOut, Menu, PanelLeftClose, PanelLeftOpen,
  CalendarRange, ClipboardList, History, Settings, ShieldCheck, Timer, Users, X,
} from 'lucide-react'
import { api, elegirSede, sedeActiva } from '../api'
import { useAuth } from '../auth'
import { vistasDesde, marcarVistas, ROLES, esTI, puede, puedeConfig, puedeRolTrabajo, sinVacaciones } from '../utils'
import Avatar from './Avatar'
import AvisoEvacuacion from './AvisoEvacuacion'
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
  '/horas-extra': ['Horas extra', 'Pide horas de más para tu personal, como hora extra o tiempo por tiempo, y confirma las reales.'],
  '/mi-equipo': ['Mi equipo', 'Las personas que te reportan, sus días disponibles y su calendario.'],
  '/equipo': ['Calendario general', 'Quién está de vacaciones, con permiso o incapacidad cada día.'],
  '/equipo#jefe': ['Calendario del equipo', 'Quién de tu equipo está de vacaciones, con permiso o incapacidad cada día.'],
  '/empleados': ['Empleados', 'Alta, datos y permisos de cada persona.'],
  '/turnos': ['Turnos y rotación', 'Horarios de trabajo y rotación de los grupos de planta.'],
  '/grupos': ['Grupos de planta', 'Grupos de personal de planta y sus integrantes.'],
  '/festivos': ['Días festivos', 'Días que no se trabajan y no se descuentan de las vacaciones.'],
  '/configuracion': ['Configuración', 'Grupos, turnos, festivos, reglas de vacaciones y permisos, flujos y correo de cada sede.'],
  '/consultas': ['Consultas médicas', 'Registra consultas e incapacidades y revisa la bitácora.'],
  '/bitacora': ['Bitácora', 'Quién cambió qué y cuándo.'],
  '/super-admin': ['Super administrador'],
}

export const esJefe = (u) => u?.es_jefe || puede(u, 'aprobaciones.sede')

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
  const esAdmin = puede(user, 'aprobaciones.sede')   // ve y aprueba las solicitudes de toda la sede
  // Sin selector de sede: siempre se consultan todas las sedes de la persona (se olvida una sede elegida antes)
  useEffect(() => { if (sedeActiva()) elegirSede('') }, [])
  const jefe = esJefe(user)
  const horasExtra = !!user?.es_jefe || puede(user, 'horas_extra.pedir', 'horas_extra.aprobar', 'horas_extra.reporte', 'horas_extra.deuda')
  const rolTrabajo = puedeRolTrabajo(user)  // rol de turnos, grupos y áreas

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
  // El inicio, el Calendario general, Mis solicitudes, Empleados y el calendario de un colaborador no llevan encabezado
  // (su título va en su tarjeta principal)
  const conEncabezado = !['/', '/equipo', '/mis-solicitudes', '/empleados'].includes(pathname) && !pathname.includes('/vacaciones')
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
          {puede(user, 'calendario.propio') && link('/', Home, 'Mi calendario')}
          {puede(user, 'solicitudes.ver') && link('/mis-solicitudes', ClipboardList, 'Mis solicitudes', badge(pendientes.mis_cambios))}
        </>
      )}
      {jefe && (
        <>
          <div className="seccion">Mi personal</div>
          {link('/aprobaciones', ListChecks, 'Aprobaciones', badge(esAdmin ? pendientes.todas : pendientes.total))}
          {link('/equipo', CalendarDays, puede(user, 'calendario.general') ? 'Calendario general' : 'Calendario del equipo')}
          {rolTrabajo && link('/rol-trabajo', CalendarRange, 'Rol de trabajo')}
          {horasExtra && link('/horas-extra', Timer, 'Horas extra', badge(pendientes.horas_extra))}
        </>
      )}
      {!jefe && (horasExtra || rolTrabajo || puede(user, 'calendario.general')) && (
        <>
          <div className="seccion">Mi personal</div>
          {puede(user, 'calendario.general') && link('/equipo', CalendarDays, 'Calendario general')}
          {rolTrabajo && link('/rol-trabajo', CalendarRange, 'Rol de trabajo')}
          {horasExtra && link('/horas-extra', Timer, 'Horas extra', badge(pendientes.horas_extra))}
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
      {puede(user, 'consultas.registrar') && (
        <>
          <div className="seccion">Servicio médico</div>
          {link('/consultas', Stethoscope, 'Consultas médicas')}
        </>
      )}
      {(puede(user, 'empleados.ver') || (puede(user, 'caseta.usar') && user.rol !== 'caseta')) && (
        <>
          <div className="seccion">Gestión Humana</div>
          {puede(user, 'empleados.ver') && link('/empleados', Users, 'Empleados')}
          {puede(user, 'caseta.usar') && user.rol !== 'caseta' && link('/caseta', DoorOpen, 'Caseta')}
        </>
      )}
      {(puedeConfig(user) || puede(user, 'bitacora.ver') || user.rol === 'superadmin') && (
        <>
          <div className="seccion">Ajustes</div>
          {puedeConfig(user) && link('/configuracion', Settings, 'Configuración')}
          {puede(user, 'bitacora.ver') && link('/bitacora', History, 'Bitácora')}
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
            title={`${user.nombre} · ${user.tipo_usuario_nombre || ROLES[user.rol]} — ver mi información`}>
            <span className="usuario-foto"><Avatar usuario={user} tam={40} /><i title="En línea" /></span>
            <span className="usuario-txt nav-texto">
              <b className="nombre">{user.nombre}</b>
              <small className="usuario-rol">{user.tipo_usuario_nombre || ROLES[user.rol]}{user.es_jefe && !esAdmin ? ' · Jefe' : ''}</small>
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
          <AvisoEvacuacion user={user} />
          <Suspense fallback={<div className="pagina-cargando">Cargando…</div>}><Outlet /></Suspense>
        </main>
      </div>

      <nav className="bottom-nav">
        {puede(user, 'calendario.propio') && <NavLink to="/" end><Home size={22} />Inicio</NavLink>}
        {puede(user, 'solicitudes.ver') && <NavLink to="/mis-solicitudes"><ClipboardList size={22} />Solicitudes{badge(pendientes.mis_cambios)}</NavLink>}
        {jefe && (
          <NavLink to="/aprobaciones">
            <ListChecks size={22} />Aprobaciones
            {badge(esAdmin ? pendientes.todas : pendientes.total)}
          </NavLink>
        )}
        {puede(user, 'consultas.registrar') && <NavLink to="/consultas"><Stethoscope size={22} />Consultas</NavLink>}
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
