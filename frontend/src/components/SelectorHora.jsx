import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Clock } from 'lucide-react'

/**
 * Campo de hora que solo se elige (no se escribe), en formato de 24 horas y en dos renglones:
 * primero la hora y luego los minutos. `opciones` son las horas válidas "HH:MM" (p. ej. cada 15 minutos
 * dentro del turno); solo se pueden elegir esas. `detalle(h)` agrega un texto corto bajo cada minuto.
 */
export default function SelectorHora({ value, onChange, opciones = [], placeholder = 'Elegir hora', etiqueta, detalle }) {
  const [abierto, setAbierto] = useState(false)
  const [pos, setPos] = useState(null)
  const [hora, setHora] = useState(null) // hora marcada en el primer renglón, antes de elegir minutos
  const boton = useRef(null)
  const caja = useRef(null)

  // Horas disponibles y, por hora, sus minutos válidos
  const porHora = {}
  for (const h of opciones) {
    const [hh, mm] = h.split(':')
    ;(porHora[hh] ||= []).push(mm)
  }
  const horas = Object.keys(porHora).sort()
  const MINUTOS = ['00', '15', '30', '45']

  function abrir() {
    const r = boton.current.getBoundingClientRect()
    const ancho = Math.max(260, Math.min(440, horas.length * 42 + 28))
    const alto = 170
    const left = Math.min(Math.max(8, r.left), window.innerWidth - ancho - 8)
    const top = window.innerHeight - r.bottom > alto + 8 ? r.bottom + 6 : Math.max(8, r.top - alto - 6)
    setPos({ left, top, width: ancho })
    setHora(value ? value.slice(0, 2) : null)
    setAbierto(true)
  }

  // Cerrar con clic fuera o con Esc (sin cerrar la ventana de atrás)
  useEffect(() => {
    if (!abierto) return
    const fuera = (e) => {
      if (!caja.current?.contains(e.target) && !boton.current?.contains(e.target)) setAbierto(false)
    }
    const tecla = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); setAbierto(false); boton.current?.focus() }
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

  function elegirHora(hh) {
    setHora(hh)
    // Si la hora solo tiene un minuto posible, se elige de una vez
    if (porHora[hh]?.length === 1) { onChange(`${hh}:${porHora[hh][0]}`); setAbierto(false); boton.current?.focus() }
  }
  function elegirMinuto(mm) {
    onChange(`${hora}:${mm}`)
    setAbierto(false)
    boton.current?.focus()
  }

  const sinOpciones = opciones.length === 0
  return (
    <>
      <button ref={boton} type="button" className={`sf-campo sh-campo ${abierto ? 'abierto' : ''} ${value ? '' : 'vacio'}`}
        onClick={() => (abierto ? setAbierto(false) : abrir())} disabled={sinOpciones} aria-haspopup="dialog" aria-expanded={abierto}
        aria-label={etiqueta ? `${etiqueta}: ${value || 'sin elegir'}` : undefined}>
        <Clock size={15} />
        <span>{value || placeholder}</span>
      </button>
      {abierto && pos && createPortal(
        <div ref={caja} className="sf-pop sh-pop" style={pos} role="dialog" aria-label={etiqueta || 'Elegir hora'}>
          <div className="sh-fila">
            <span className="sh-tit">Hora</span>
            <div className="sh-horas" role="listbox" aria-label="Hora">
              {horas.map((hh) => (
                <button key={hh} type="button" role="option" aria-selected={hh === hora}
                  className={`sh-op ${hh === hora ? 'sel' : ''}`} onClick={() => elegirHora(hh)}>
                  <b>{hh}</b>
                </button>
              ))}
            </div>
          </div>
          <div className={`sh-fila ${hora ? '' : 'apagada'}`}>
            <span className="sh-tit">Minutos</span>
            <div className="sh-minutos" role="listbox" aria-label="Minutos">
              {MINUTOS.map((mm) => {
                const valido = !!hora && porHora[hora]?.includes(mm)
                const h = `${hora}:${mm}`
                return (
                  <button key={mm} type="button" role="option" aria-selected={h === value} disabled={!valido}
                    className={`sh-op ${h === value ? 'sel' : ''}`} onClick={() => elegirMinuto(mm)}>
                    <b>:{mm}</b>
                    {detalle && <small>{valido ? detalle(h) : '—'}</small>}
                  </button>
                )
              })}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
