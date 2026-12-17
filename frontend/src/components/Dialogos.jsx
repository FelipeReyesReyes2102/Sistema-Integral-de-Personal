import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleHelp, Info, XCircle } from 'lucide-react'

// Ventanas de aviso y confirmación propias de la app, en lugar de las del navegador
// (window.confirm / alert / prompt). Se usan igual que aquellas, pero devuelven una promesa:
//   if (!(await confirmar('¿Eliminar…?', { peligro: true }))) return
//   avisar(e.message, { tipo: 'error' })
//   const texto = await preguntar('Número de nómina:')   // null si cancela

let agregar = null
const pendientes = []

function abrir(d) {
  return new Promise((resolve) => {
    const item = { ...d, resolve, id: Math.random() }
    if (agregar) agregar(item)
    else pendientes.push(item)
  })
}

export const confirmar = (mensaje, op = {}) => abrir({ ...op, clase: 'confirmar', mensaje })
export const avisar = (mensaje, op = {}) => abrir({ ...op, clase: 'aviso', mensaje })
export const preguntar = (mensaje, op = {}) => abrir({ ...op, clase: 'pregunta', mensaje })

const ICONOS = {
  peligro: [AlertTriangle, 'peligro'],
  confirmar: [CircleHelp, 'info'],
  pregunta: [CircleHelp, 'info'],
  error: [XCircle, 'peligro'],
  exito: [CheckCircle2, 'exito'],
  info: [Info, 'info'],
}

function Dialogo({ d, cerrar }) {
  const [texto, setTexto] = useState(d.valor ?? '')
  const aceptarRef = useRef(null)
  const inputRef = useRef(null)
  const esAviso = d.clase === 'aviso'
  const tipo = d.clase === 'aviso' ? (d.tipo || 'info') : d.peligro ? 'peligro' : d.clase
  const [Icono, tono] = ICONOS[tipo] || ICONOS.info
  const titulo = d.titulo ?? (tipo === 'error' ? 'No se pudo completar' : null)

  const cancelar = () => cerrar(esAviso ? undefined : d.clase === 'pregunta' ? null : false)
  const aceptar = () => cerrar(esAviso ? undefined : d.clase === 'pregunta' ? texto.trim() : true)

  useEffect(() => {
    (inputRef.current || aceptarRef.current)?.focus()
    const tecla = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelar() }
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  })

  return (
    <div className="dlg-overlay" onMouseDown={(e) => e.target === e.currentTarget && cancelar()}>
      <div className="dlg" role="alertdialog" aria-modal="true">
        <div className={`dlg-icono ${tono}`}><Icono size={26} /></div>
        {titulo && <h3 className="dlg-titulo">{titulo}</h3>}
        <p className={`dlg-mensaje ${titulo ? '' : 'solo'}`}>{d.mensaje}</p>
        {d.clase === 'pregunta' && (
          <input ref={inputRef} className="dlg-input" value={texto} placeholder={d.placeholder}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && texto.trim() && aceptar()} />
        )}
        <div className="dlg-botones">
          {!esAviso && <button className="btn" onClick={cancelar}>{d.cancelar || 'Cancelar'}</button>}
          <button ref={aceptarRef} className={`btn ${d.peligro ? 'btn-danger' : 'btn-primary'}`}
            disabled={d.clase === 'pregunta' && !texto.trim()} onClick={aceptar}>
            {d.aceptar || (esAviso ? 'Entendido' : d.peligro ? 'Sí, continuar' : 'Aceptar')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Dialogos() {
  const [lista, setLista] = useState([])
  useEffect(() => {
    agregar = (d) => setLista((l) => [...l, d])
    pendientes.splice(0).forEach(agregar)
    return () => { agregar = null }
  }, [])
  const d = lista[0]
  if (!d) return null
  const cerrar = (valor) => {
    d.resolve(valor)
    setLista((l) => l.filter((x) => x !== d))
  }
  return <Dialogo key={d.id} d={d} cerrar={cerrar} />
}
