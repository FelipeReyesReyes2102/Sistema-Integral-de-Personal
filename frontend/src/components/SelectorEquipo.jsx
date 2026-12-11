import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Check, CircleCheck, Clock, Users } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import Avatar from './Avatar'
import IconoCategoria from './IconoCategoria'
import { CATEGORIAS, PERMISO_CAPA, num } from '../utils'

/** Tomados (palomita verde) y por aprobar (reloj naranja) de un rubro. */
function Cifras({ tomados, porAprobar, extra }) {
  return (
    <span className="eqs-cifras">
      <span className={`eqs-n ok ${tomados ? '' : 'cero'}`} title="Tomados (aprobados)"><CircleCheck size={11} strokeWidth={2.6} />{num(tomados)}</span>
      <span className={`eqs-n espera ${porAprobar ? '' : 'cero'}`} title="Por aprobar"><Clock size={11} strokeWidth={2.6} />{num(porAprobar)}</span>
      {extra}
    </span>
  )
}

/**
 * Botón «Mi equipo» de la tarjeta de perfil: despliega al personal a cargo con lo que lleva de vacaciones (de su
 * periodo actual) y de permisos y home office (del año). Elegir a alguien muestra su calendario como si fuera el mío;
 * «Todo mi equipo» los junta en un solo calendario.
 * - `actual`: 'yo', 'todos' o el id del empleado que se está viendo.
 */
export default function SelectorEquipo({ actual = 'yo', anio, enFoto = false }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [abierto, setAbierto] = useState(false)
  const [equipo, setEquipo] = useState(null)
  const [error, setError] = useState('')
  const caja = useRef(null)
  const menu = useRef(null)
  const [pos, setPos] = useState(null)

  useEffect(() => {
    setEquipo(null)
    api('/equipo', { query: { anio } }).then(setEquipo).catch((e) => setError(e.message))
  }, [anio])

  // Clic fuera o Esc lo cierran
  useEffect(() => {
    if (!abierto) return
    const fuera = (e) => { if (!caja.current?.contains(e.target) && !menu.current?.contains(e.target)) setAbierto(false) }
    const tecla = (e) => { if (e.key === 'Escape') { e.preventDefault(); setAbierto(false) } }
    document.addEventListener('mousedown', fuera)
    window.addEventListener('keydown', tecla)
    return () => { document.removeEventListener('mousedown', fuera); window.removeEventListener('keydown', tecla) }
  }, [abierto])

  // La lista flota sobre la página (la tarjeta recorta lo que se sale): se acomoda bajo el botón sin salirse de la pantalla
  useLayoutEffect(() => {
    if (!abierto) return
    const acomodar = () => {
      const r = caja.current?.getBoundingClientRect()
      if (!r) return
      const ancho = Math.min(600, window.innerWidth - 32)
      setPos({ top: r.bottom + 8, left: Math.max(16, Math.min(r.left - 12, window.innerWidth - ancho - 16)), width: ancho })
    }
    acomodar()
    window.addEventListener('resize', acomodar)
    window.addEventListener('scroll', acomodar, true)
    return () => { window.removeEventListener('resize', acomodar); window.removeEventListener('scroll', acomodar, true) }
  }, [abierto])

  const ir = (ruta) => { setAbierto(false); navigate(ruta) }
  const n = equipo?.length || 0
  const suma = (k) => (equipo || []).reduce((t, m) => t + (m[k] || 0), 0)

  return (
    <div className={`eqs ${enFoto ? 'en-foto' : ''}`} ref={caja}>
      <button type="button" className={`eqs-btn ${abierto ? 'activo' : ''} ${actual !== 'yo' ? 'viendo' : ''}`}
        onClick={() => setAbierto((a) => !a)} aria-expanded={abierto} aria-haspopup="menu" title="Mi equipo">
        <Users size={enFoto ? 13 : 16} strokeWidth={2.4} />
        {n > 0 && <span className="eqs-badge">{n}</span>}
      </button>
      {abierto && pos && createPortal(
        <div className="eqs-menu" role="menu" ref={menu} style={{ ...pos, maxHeight: `calc(100vh - ${Math.round(pos.top) + 16}px)` }}>
          <div className="eqs-cab">
            <b>Mi equipo</b>
            <span className="eqs-leyenda">
              <span className="eqs-n ok"><CircleCheck size={11} strokeWidth={2.6} /></span> Tomados
              <span className="eqs-n espera"><Clock size={11} strokeWidth={2.6} /></span> Por aprobar
            </span>
          </div>

          <div className="eqs-fijos">
            <button type="button" role="menuitem" className={`eqs-op ${actual === 'yo' ? 'sel' : ''}`} onClick={() => ir('/')}>
              <Avatar usuario={user} tam={30} />
              <span className="eqs-nombre"><b>Yo</b><small>Mi calendario</small></span>
              {actual === 'yo' && <Check size={15} className="eqs-check" />}
            </button>
            <button type="button" role="menuitem" className={`eqs-op ${actual === 'todos' ? 'sel' : ''}`} onClick={() => ir('/mi-equipo/todos')}
              disabled={!n}>
              <span className="eqs-todos"><Users size={15} /></span>
              <span className="eqs-nombre"><b>Todo mi equipo</b><small>Tú y {n} persona{n === 1 ? '' : 's'} en el mismo calendario</small></span>
              {actual === 'todos' && <Check size={15} className="eqs-check" />}
            </button>
          </div>

          {error && <div className="alerta error">{error}</div>}
          {!equipo && !error && <div className="eqs-vacio">Cargando…</div>}
          {equipo && !n && <div className="eqs-vacio">No tienes personal a cargo.</div>}
          {n > 0 && (
            <>
              <div className="eqs-col-cab" aria-hidden="true">
                <span />
                <span />
                <span style={{ '--c': CATEGORIAS.vacaciones.color }}><IconoCategoria cat="vacaciones" size={11} /> Vacaciones <small>periodo</small></span>
                <span style={{ '--c': PERMISO_CAPA.color }}><IconoCategoria cat="permisos" size={11} /> Permisos <small>{anio}</small></span>
                <span style={{ '--c': CATEGORIAS.home_office.color }}><IconoCategoria cat="home_office" size={11} /> Home office <small>{anio}</small></span>
              </div>
              <div className="eqs-lista">
                {equipo.map((m) => (
                  <button key={m.usuario.id} type="button" role="menuitem" className={`eqs-op miembro ${actual === m.usuario.id ? 'sel' : ''}`}
                    onClick={() => ir(`/mi-equipo/${m.usuario.id}/vacaciones`)}
                    title={[m.usuario.nombre, m.usuario.puesto, m.periodo_actual && `Periodo actual: ${m.periodo_actual}`].filter(Boolean).join('\n')}>
                    <Avatar usuario={m.usuario} tam={28} />
                    <span className="eqs-nombre"><b>{m.usuario.nombre}</b><small>{m.usuario.puesto || ' '}</small></span>
                    <Cifras tomados={m.dias_tomados} porAprobar={m.dias_solicitados}
                      extra={<span className="eqs-quedan" title={m.usuario.saldo_en_horas ? 'Horas disponibles del periodo actual' : 'Días disponibles del periodo actual'}>quedan {m.usuario.saldo_en_horas ? `${num(m.horas_restantes)} h` : num(m.dias_restantes)}</span>} />
                    <Cifras tomados={m.permisos_tomados} porAprobar={m.permisos_por_aprobar} />
                    <Cifras tomados={m.home_office_tomados} porAprobar={m.home_office_por_aprobar} />
                  </button>
                ))}
              </div>
              <div className="eqs-op total" aria-label="Totales del equipo">
                <span />
                <span className="eqs-nombre"><b>Total</b></span>
                <Cifras tomados={suma('dias_tomados')} porAprobar={suma('dias_solicitados')} />
                <Cifras tomados={suma('permisos_tomados')} porAprobar={suma('permisos_por_aprobar')} />
                <Cifras tomados={suma('home_office_tomados')} porAprobar={suma('home_office_por_aprobar')} />
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  )
}
