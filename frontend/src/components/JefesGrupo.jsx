import { useEffect, useState } from 'react'
import { api } from '../api'
import Modal from './Modal'
import { confirmar } from './Dialogos'

/** Jefes de un grupo o de un área: cualquiera de ellos ve a sus integrantes y aprueba sus solicitudes. */
export default function JefesGrupo({ titulo, ruta, sede_id: sedeId, actuales, nota, confirmacion, onClose, onSaved }) {
  const [jefes, setJefes] = useState([])
  const [sel, setSel] = useState(() => new Set(actuales.map((j) => j.id)))
  const [buscar, setBuscar] = useState('')
  const [error, setError] = useState('')

  useEffect(() => { api('/jefes', { query: { sede_id: sedeId } }).then(setJefes).catch((e) => setError(e.message)) }, [ruta])

  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  async function guardar() {
    // confirmacion(agregados, quitados): el mensaje para confirmar el cambio (sin cambios no hace nada)
    if (confirmacion) {
      const antes = new Set(actuales.map((j) => j.id))
      const nombre = (id) => jefes.find((j) => j.id === id)?.nombre || actuales.find((j) => j.id === id)?.nombre
      const agregados = [...sel].filter((id) => !antes.has(id)).map(nombre)
      const quitados = [...antes].filter((id) => !sel.has(id)).map(nombre)
      if (!agregados.length && !quitados.length) return onClose()
      if (!await confirmar(confirmacion(agregados, quitados), { peligro: !agregados.length })) return
    }
    try {
      await api(ruta, { method: 'PUT', body: { usuario_ids: [...sel] } })
      onSaved()
    } catch (e) {
      setError(e.message)
    }
  }
  const q = buscar.trim().toLowerCase()
  const visibles = jefes.filter((j) => !q || `${j.nombre} ${j.puesto || ''}`.toLowerCase().includes(q))
  // Primero los supervisores de producción (planta, manufactura, mantenimiento); después los demás jefes
  const deProduccion = (j) => /supervis/i.test(j.puesto || '')
    && (j.rol === 'planta' || /manufactura|producci|mantenimiento|planta|embarque/i.test(`${j.puesto} ${j.departamento || ''}`))
  const grupos = [
    ['Supervisores de producción', visibles.filter(deProduccion)],
    ['Otros jefes', visibles.filter((j) => !deProduccion(j))],
  ].filter(([, l]) => l.length)

  return (
    <Modal titulo={titulo} onClose={onClose}
      pie={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={guardar}>Guardar ({sel.size})</button></>}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        {nota} Cualquiera de los jefes que marques los ve en <b>Mi equipo</b> y puede aprobar sus solicitudes. Solo aparecen
        personas marcadas como <b>jefe</b> en la sede.
      </p>
      <input placeholder="Buscar jefe o puesto…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ marginBottom: 8 }} />
      <div className="tabla-wrap jefes-grupo-lista" style={{ maxHeight: 340, overflowY: 'auto' }}>
        <table className="tabla">
          {grupos.map(([titulo, lista]) => (
            <tbody key={titulo}>
              <tr className="jefes-grupo-seccion"><td colSpan={2}>{titulo} <span>{lista.length}</span></td></tr>
              {lista.map((j) => (
                <tr key={j.id} onClick={() => toggle(j.id)} style={{ cursor: 'pointer' }}>
                  <td style={{ width: 30 }}><input type="checkbox" checked={sel.has(j.id)} readOnly style={{ width: 'auto' }} /></td>
                  <td>{j.nombre}<div className="muted" style={{ fontSize: 12 }}>{[j.puesto, j.email].filter(Boolean).join(' · ')}</div></td>
                </tr>
              ))}
            </tbody>
          ))}
          {visibles.length === 0 && <tbody><tr><td className="muted">No hay jefes en la sede. Marca «Es jefe» en la ficha del empleado.</td></tr></tbody>}
        </table>
      </div>
      {error && <div className="alerta error">{error}</div>}
    </Modal>
  )
}
