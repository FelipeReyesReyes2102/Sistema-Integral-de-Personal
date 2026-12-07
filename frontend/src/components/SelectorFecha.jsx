import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { MESES, estiloEvento, hoyISO, parseISO, toISO } from '../utils'

const DIAS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa', 'Do']

/** Texto corto de la fecha: "jue 10 dic 2026". */
function texto(iso) {
  if (!iso) return ''
  return parseISO(iso).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    .replace(/\./g, '').replace(/,/g, '').replace(/ de /g, ' ')
}

/**
 * Campo de fecha que solo se elige en un calendario desplegable (no se escribe).
 * - `min` / `max`: días permitidos. `rango`: [inicio, fin] para sombrear los días elegidos.
 * - `noLaborable(f)`: días de descanso o festivos (se ven atenuados, pero se pueden elegir si están en rango).
 * - `diaInfo(f)`: {festivo, evento: {cat, estado}} para pintar el día como en la vista de año del calendario.
 */
export default function SelectorFecha({ value, onChange, min, max, rango = null, noLaborable, diaInfo, placeholder = 'Elegir día', etiqueta }) {
  const [abierto, setAbierto] = useState(false)
  const [mes, setMes] = useState(() => {
    const d = parseISO(value || min || hoyISO())
    return { anio: d.getFullYear(), m: d.getMonth() }
  })
  const [pos, setPos] = useState(null)
  const boton = useRef(null)
  const caja = useRef(null)
  const hoy = hoyISO()

  function abrir() {
    const d = parseISO(value || min || hoy)
    setMes({ anio: d.getFullYear(), m: d.getMonth() })
    const r = boton.current.getBoundingClientRect()
    const ancho = 280
    const alto = 320
    const left = Math.min(Math.max(8, r.left), window.innerWidth - ancho - 8)
    const top = window.innerHeight - r.bottom > alto + 8 ? r.bottom + 6 : Math.max(8, r.top - alto - 6)
    setPos({ left, top, width: ancho })
    setAbierto(true)
  }

  // Cerrar con clic fuera o con Esc (sin cerrar la ventana de atrás)
  useEffect(() => {
    if (!abierto) return
    const fuera = (e) => {
      if (!caja.current?.contains(e.target) && !boton.current?.contains(e.target)) setAbierto(false)
    }
    const tecla = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.stopImmediatePropagation(); setAbierto(false); boton.current?.focus() }
    }
    const cerrar = () => setAbierto(false)
    document.addEventListener('pointerdown', fuera, true)
    window.addEventListener('keydown', tecla, true)
    window.addEventListener('resize', cerrar)
    return () => {
      document.removeEventListener('pointerdown', fuera, true)
      window.removeEventListener('keydown', tecla, true)
      window.removeEventListener('resize', cerrar)
    }
  }, [abierto])

  function mover(delta) {
    setMes(({ anio, m }) => {
      const d = new Date(anio, m + delta, 1)
      return { anio: d.getFullYear(), m: d.getMonth() }
    })
  }

  const primero = new Date(mes.anio, mes.m, 1)
  const offset = (primero.getDay() + 6) % 7
  const total = new Date(mes.anio, mes.m + 1, 0).getDate()
  const fechas = Array.from({ length: total }, (_, i) => toISO(new Date(mes.anio, mes.m, i + 1)))
  const fuera = (f) => (min && f < min) || (max && f > max)
  const puedeAtras = !min || toISO(new Date(mes.anio, mes.m, 0)) >= min
  const puedeAdelante = !max || toISO(new Date(mes.anio, mes.m + 1, 1)) <= max
  const [ri, rf] = rango || []

  return (
    <>
      <button ref={boton} type="button" className={`sf-campo ${abierto ? 'abierto' : ''} ${value ? '' : 'vacio'}`}
        onClick={() => (abierto ? setAbierto(false) : abrir())} aria-haspopup="dialog" aria-expanded={abierto}
        aria-label={etiqueta ? `${etiqueta}: ${value ? texto(value) : 'sin elegir'}` : undefined}>
        <CalendarDays size={15} />
        <span>{value ? texto(value) : placeholder}</span>
      </button>
      {abierto && pos && createPortal(
        <div ref={caja} className="sf-pop" style={pos} role="dialog" aria-label={etiqueta || 'Elegir fecha'}>
          <div className="sf-cab">
            <button type="button" onClick={() => mover(-1)} disabled={!puedeAtras} aria-label="Mes anterior"><ChevronLeft size={16} /></button>
            <b>{MESES[mes.m]} {mes.anio}</b>
            <button type="button" onClick={() => mover(1)} disabled={!puedeAdelante} aria-label="Mes siguiente"><ChevronRight size={16} /></button>
          </div>
          <div className="sf-grid">
            {DIAS.map((d) => <span key={d} className="sf-dow">{d}</span>)}
            {Array.from({ length: offset }, (_, i) => <span key={`v${i}`} />)}
            {fechas.map((f) => {
              // Como en la vista de año: los días laborales elegidos en sólido, los de descanso o festivos dentro del
              // rango rayados (no cuentan), festivos en rojo, eventos con su color, hoy oscuro y lo que falta en azul
              const info = diaInfo?.(f) || {}
              const nolab = noLaborable?.(f)
              const enRango = ri && rf && f >= ri && f <= rf
              const clases = ['sf-dia']
              if (enRango) clases.push(nolab ? 'rango-excluido' : 'en-rango')
              if (f === value) clases.push('sel')
              if (f === hoy) clases.push('hoy')
              if (nolab) clases.push('nolab')
              if (info.festivo) clases.push('festivo')
              if (f > hoy) clases.push('falta')
              const estilo = !enRango && info.evento ? estiloEvento(info.evento.cat, info.evento.estado) : undefined
              return (
                <button key={f} type="button" className={clases.join(' ')} disabled={fuera(f)} style={estilo}
                  onClick={() => { onChange(f); setAbierto(false) }}>
                  {Number(f.slice(8))}
                </button>
              )
            })}
          </div>
          <div className="sf-pie">
            {!fuera(hoy) && <button type="button" onClick={() => { onChange(hoy); setAbierto(false) }}>Hoy</button>}
            <span className="sf-ley"><i className="l-sel" /> Elegido <i className="l-exc" /> No cuenta</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
