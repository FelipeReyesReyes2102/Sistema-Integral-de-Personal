import { useEffect, useState } from 'react'
import { FileDown } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import Modal from './Modal'
import { MESES, fmtMinutos, num } from '../utils'

// Columnas del reporte: [clave, título, cómo se muestra]
const dias = (v) => (v ? num(v) : '—')
const veces = (n, min) => (n ? `${n} · ${fmtMinutos(min)}` : '—')
const COLUMNAS = [
  ['vacaciones_dias', 'Vacaciones', (f) => dias(f.vacaciones_dias) + (f.vacaciones_pendientes ? ` (+${f.vacaciones_pendientes})` : '')],
  ['home_office_dias', 'Home office', (f) => dias(f.home_office_dias)],
  ['permisos', 'Permisos', (f) => (f.permisos ? `${f.permisos} · ${num(f.permisos_horas)} h` : '—')],
  ['incapacidad_dias', 'Incapacidad', (f) => dias(f.incapacidad_dias)],
  ['consultas', 'Consultas', (f) => dias(f.consultas)],
  ['retardos', 'Retardos', (f) => veces(f.retardos, f.retardos_min), (f) => f.retardos_sin_permiso > 0],
  ['salidas_temprano', 'Salió temprano', (f) => veces(f.salidas_temprano, f.salidas_temprano_min), (f) => f.salidas_temprano > 0],
  ['salidas_despues', 'Después de su hora', (f) => veces(f.salidas_despues, f.salidas_despues_min)],
  // Después de su hora menos retardos y salidas temprano: verde a favor, rojo en contra
  ['balance_min', 'Balance', (f) => (!f.balance_min ? '—'
    : f.balance_min > 0 ? `+${fmtMinutos(f.balance_min)}` : `-${fmtMinutos(-f.balance_min)}`),
  (f) => f.balance_min < 0, (f) => f.balance_min > 0],
]

/**
 * Reporte por mes o por año de las personas del Calendario general (con sus mismos filtros) o de una sola persona:
 * vacaciones, home office, permisos, incapacidades, consultas, retardos, salidas temprano y tiempo después de su hora.
 */
export default function ReporteEquipo({ anio: anioInicial, mes: mesInicial, personas = [], filtros = {}, onClose }) {
  const [anio, setAnio] = useState(anioInicial)
  const [mes, setMes] = useState(mesInicial == null ? '' : String(mesInicial + 1))
  const [persona, setPersona] = useState('')
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [generando, setGenerando] = useState(false)
  const { user } = useAuth()
  const query = { anio, ...(mes ? { mes } : {}), ...(persona ? { usuario_id: persona } : {}), ...filtros }
  useEffect(() => {
    setDatos(null); setError('')
    api('/reportes/equipo', { query }).then(setDatos).catch((e) => setError(e.message))
  }, [anio, mes, persona, JSON.stringify(filtros)])

  // PDF (como el reporte de proyecto de OMNIS): se piden también los días fuera de lo normal de cada persona
  async function descargar() {
    setGenerando(true); setError('')
    try {
      const completo = await api('/reportes/equipo', { query: { ...query, detalle: true } })
      const p = persona && personas.find((x) => String(x.id) === String(persona))
      const unico = persona && completo.filas[0]
      const { descargarReporteEquipo } = await import('../reportes/reporteEquipo')
      await descargarReporteEquipo({
        datos: completo,
        alcance: p ? p.nombre : filtros.todos ? 'Todo el personal' : 'Mi equipo',
        generadoPor: user?.nombre,
        nombreArchivo: `Reporte_equipo_${anio}${mes ? `-${String(mes).padStart(2, '0')}` : ''}${unico?.numero_empleado ? `_${unico.numero_empleado}` : ''}.pdf`,
      })
    } catch (e) { setError(e.message) } finally { setGenerando(false) }
  }

  const anios = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 3 + i)
  return (
    <Modal titulo="Reporte del equipo" onClose={onClose} ancho
      pie={(
        <>
          <button className="btn" onClick={onClose}>Cerrar</button>
          <button className="btn btn-primary" onClick={descargar} disabled={!datos?.filas.length || generando}>
            <FileDown size={15} /> {generando ? 'Generando…' : 'Descargar PDF'}
          </button>
        </>
      )}>
      <div className="rep">
        <div className="rep-filtros">
          <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
            <option value="">Todo el año</option>
            {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} aria-label="Año">
            {anios.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={persona} onChange={(e) => setPersona(e.target.value)} aria-label="Persona">
            <option value="">Todas las personas ({personas.length})</option>
            {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
          {datos && <span className="muted">{datos.periodo}</span>}
        </div>
        {error && <div className="alerta error">{error}</div>}
        {!datos && !error && <div className="muted">Cargando…</div>}
        {datos && (
          <div className="rep-tabla">
            <table className="tabla">
              <thead>
                <tr><th>Empleado</th>{COLUMNAS.map(([k, t]) => <th key={k}>{t}</th>)}</tr>
              </thead>
              <tbody>
                {datos.filas.length === 0 && <tr><td colSpan={COLUMNAS.length + 1} className="muted">Sin personas.</td></tr>}
                {datos.filas.map((f) => (
                  <tr key={f.usuario_id}>
                    <td><b>{f.nombre}</b><small>{[f.numero_empleado && `No. ${f.numero_empleado}`, f.puesto].filter(Boolean).join(' · ')}</small></td>
                    {COLUMNAS.map(([k, , ver, alerta, bien]) => <td key={k} className={alerta?.(f) ? 'rep-rojo' : bien?.(f) ? 'rep-verde' : ''}>{ver(f)}</td>)}
                  </tr>
                ))}
              </tbody>
              {datos.filas.length > 1 && (
                <tfoot>
                  <tr><td>Total</td>{COLUMNAS.map(([k, , ver]) => <td key={k}>{ver(datos.totales)}</td>)}</tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}
