import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { ChevronDown, LogOut, UserRound, Users } from 'lucide-react'
import { api, elegirSede, sedeActiva } from '../api'
import { useAuth } from '../auth'
import EnPlantaCaseta from './EnPlantaCaseta'
import AvisosCaseta from './AvisosCaseta'
import { detenerAvisosNativos } from '../nativo'
import Avatar from './Avatar'

/** Marco de la app de Caseta (Android): sin menú lateral ni otras secciones de SIP-O, solo Caseta. */
export default function LayoutCaseta() {
  const { user } = useAuth()
  const sedes = user.sedes || []
  const sedeElegida = sedes.some((s) => String(s.id) === sedeActiva()) ? sedeActiva() : ''
  useEffect(() => { if (sedeActiva() && !sedeElegida) elegirSede('') }, [])

  return (
    <div className="app-caseta">
      <header className="app-caseta-barra">
        <MenuUsuario />
        <div className="app-caseta-titulo">
          <strong>Caseta</strong>
          {sedes.length > 1 ? (
            <select value={sedeElegida} onChange={(e) => elegirSede(e.target.value)} title="Sede que estás consultando">
              <option value="">Todas mis sedes ({sedes.length})</option>
              {sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          ) : <span>{user.sede_nombre || user.nombre}</span>}
        </div>
        <EnPlantaCaseta className="en-barra" />
      </header>
      <main className="app-caseta-contenido">
        <AvisosCaseta />
        <Suspense fallback={<div className="pagina-cargando">Cargando…</div>}><Outlet /></Suspense>
      </main>
      <footer className="app-caseta-pie">{user.nombre}</footer>
    </div>
  )
}

/** Ícono de Caseta: al tocarlo muestra quién tiene la sesión, permite pasarla a otra persona en turno o cerrarla. */
function MenuUsuario() {
  const { user, logout } = useAuth()
  const [abierto, setAbierto] = useState(false)
  const [disp, setDisp] = useState(null)       // personal de caseta del dispositivo (si está autorizado)
  const [cambiando, setCambiando] = useState(null)
  const [error, setError] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    if (!abierto) return undefined
    setError('')
    api('/caseta-acceso/estado').then(setDisp).catch(() => setDisp({ dispositivo: null, personal: [] }))
    const fuera = (e) => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false) }
    const esc = (e) => { if (e.key === 'Escape') setAbierto(false) }
    document.addEventListener('pointerdown', fuera)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', fuera); document.removeEventListener('keydown', esc) }
  }, [abierto])
  const salir = async () => { await detenerAvisosNativos(); logout() }
  async function cambiarA(p) {
    setCambiando(p.id); setError('')
    try {
      await detenerAvisosNativos()
      await api('/caseta-acceso/entrar', { method: 'POST', body: { usuario_id: p.id } })
      window.location.reload()   // todo se vuelve a cargar a nombre de la nueva persona
    } catch (e) { setError(e.message); setCambiando(null) }
  }
  const otros = (disp?.personal || []).filter((p) => p.id !== user.id)
  return (
    <div className="caseta-menu" ref={ref}>
      <button type="button" className="caseta-menu-btn" onClick={() => setAbierto((a) => !a)} aria-expanded={abierto}
        aria-haspopup="menu" title="Usuario de caseta">
        <img src="/caseta-192.png" alt="" className="app-caseta-icono" />
        <ChevronDown size={14} className="caseta-menu-flecha" />
      </button>
      {abierto && (
        <div className="caseta-menu-panel" role="menu">
          <div className="caseta-menu-yo">
            <Avatar usuario={{ id: user.id, nombre: user.nombre, tiene_foto: user.tiene_foto }} tam={42} />
            <div>
              <span className="muted">Sesión iniciada</span>
              <b>{user.nombre}</b>
              {user.sede_nombre && <small className="muted">{user.sede_nombre}</small>}
            </div>
          </div>
          <div className="caseta-menu-titulo"><Users size={14} /> Cambiar de usuario</div>
          {!disp && <div className="muted caseta-menu-nota">Cargando…</div>}
          {disp?.dispositivo && !otros.length && <div className="muted caseta-menu-nota">No hay más personal de caseta registrado en esta sede.</div>}
          {disp?.dispositivo && otros.map((p) => (
            <button key={p.id} type="button" role="menuitem" className="caseta-menu-item" disabled={!!cambiando} onClick={() => cambiarA(p)}>
              <Avatar usuario={{ id: p.id, nombre: p.nombre }} tam={30} /> <span className="cmi-nombre">{p.nombre}</span>
              {cambiando === p.id && <small className="muted">Cambiando…</small>}
            </button>
          ))}
          {disp && !disp.dispositivo && (
            <button type="button" role="menuitem" className="caseta-menu-item" onClick={salir}>
              <UserRound size={18} /> <span className="cmi-nombre">Entrar con otro usuario</span>
            </button>
          )}
          {error && <div className="alerta error" style={{ margin: '6px 0 0' }}>{error}</div>}
          <button type="button" role="menuitem" className="caseta-menu-salir" onClick={salir}><LogOut size={17} /> Cerrar sesión</button>
        </div>
      )}
    </div>
  )
}

/** Quien entra a la app de Caseta sin el rol correspondiente: solo puede salir. */
export function SinAccesoCaseta() {
  const { user, logout } = useAuth()
  return (
    <div className="app-caseta-aviso">
      <div className="card">
        <img src="/caseta-192.png" alt="" width="64" height="64" />
        <h2>Esta app es solo para Caseta</h2>
        <p>
          La cuenta <b>{user.nombre}</b> no tiene acceso a Caseta. Para tus vacaciones y permisos entra a SIP-O
          desde el navegador en <b>https://sip-o.otek.internal</b>.
        </p>
        <button className="btn btn-primary" onClick={logout}><LogOut size={16} /> Salir</button>
      </div>
    </div>
  )
}
