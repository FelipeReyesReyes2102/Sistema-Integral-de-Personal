import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'

// Sin acentos ni mayúsculas, para buscar "jose" y encontrar "José"
const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Buscar a quién autoriza escribiendo su nombre: muestra solo las coincidencias (hasta 6), hacia abajo.
 * Con flechas se recorre la lista, Enter elige y Esc cierra.
 */
export default function BuscarJefe({ jefes = [], empleado, onElegir, autoFocus = false }) {
  const [texto, setTexto] = useState('')
  const [idx, setIdx] = useState(0)
  const [abierto, setAbierto] = useState(false)
  const input = useRef(null)
  const lista = useRef(null)

  useEffect(() => { if (autoFocus) input.current?.focus() }, [autoFocus])

  const palabras = normal(texto).split(/\s+/).filter(Boolean)
  const coincidencias = palabras.length
    ? jefes.filter((j) => { const n = normal(j.nombre); return palabras.every((p) => n.includes(p)) }).slice(0, 6)
    : []
  const visible = abierto && palabras.length > 0

  useEffect(() => { if (visible) lista.current?.scrollIntoView({ block: 'nearest' }) }, [visible, coincidencias.length])

  const nota = (j) => (j.id === empleado?.jefe_id ? 'Jefe directo' : (empleado?.jefes_grupo || []).includes(j.id) ? 'Jefe del grupo' : null)

  function elegir(j) {
    onElegir(j.id)
    setTexto('')
    setAbierto(false)
  }
  function tecla(e) {
    if (!visible || !coincidencias.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => (i + 1) % coincidencias.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (i - 1 + coincidencias.length) % coincidencias.length) }
    else if (e.key === 'Enter') { e.preventDefault(); elegir(coincidencias[Math.min(idx, coincidencias.length - 1)]) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAbierto(false) }
  }

  return (
    <div className="bj">
      <div className="bj-campo">
        <Search size={15} />
        <input ref={input} value={texto} placeholder="Escribe el nombre de quién autoriza…" aria-label="Buscar quién autoriza"
          role="combobox" aria-expanded={visible} aria-autocomplete="list"
          onChange={(e) => { setTexto(e.target.value); setIdx(0); setAbierto(true) }}
          onFocus={() => setAbierto(true)} onBlur={() => setTimeout(() => setAbierto(false), 120)} onKeyDown={tecla} />
      </div>
      {visible && (
        <ul ref={lista} className="bj-lista" role="listbox">
          {coincidencias.length === 0 && <li className="bj-vacio">Sin coincidencias</li>}
          {coincidencias.map((j, i) => (
            <li key={j.id} role="option" aria-selected={i === idx} className={i === idx ? 'activo' : ''}
              onMouseDown={(e) => { e.preventDefault(); elegir(j) }} onMouseEnter={() => setIdx(i)}>
              <span>{j.nombre}</span>
              {nota(j) && <small>{nota(j)}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
