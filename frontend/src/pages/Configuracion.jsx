import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Building2, CalendarDays, Clock, GitBranch, ListChecks, Mail, PartyPopper, Plus, Scale, ShieldCheck, Trash2, UserCog, IdCard } from 'lucide-react'
import { api } from '../api'
import { num } from '../utils'
import ConfigCorreo from '../components/ConfigCorreo'
import ConfigCaseta from '../components/ConfigCaseta'
import ConfigDepartamentos from '../components/ConfigDepartamentos'
import ConfigFlujos from '../components/ConfigFlujos'
import ConfigTiposUsuario from '../components/ConfigTiposUsuario'
import ConfigTiposEmpleado from '../components/ConfigTiposEmpleado'
import ConfigPolitica from '../components/ConfigPolitica'
import ConfigTiposPermiso from '../components/ConfigTiposPermiso'
import { useAuth } from '../auth'
import { CONFIG_PESTANAS, puede } from '../utils'
import SedeActual from '../components/SedeActual'
import Turnos from './Turnos'
import Festivos from './Festivos'
import { confirmar } from '../components/Dialogos'

// Menú superior: sólo se muestra la sección elegida
const SECCIONES = [
  ['turnos', 'Turnos', Clock],
  ['tipos_empleado', 'Tipos de empleado', IdCard],
  ['festivos', 'Festivos', PartyPopper],
  ['antiguedad', 'Días de vacaciones', CalendarDays],
  ['politica', 'Política', Scale],
  ['permisos', 'Tipos de permiso', ShieldCheck],
  ['flujos', 'Flujos de aprobación', GitBranch],
  ['departamentos', 'Departamentos', Building2],
  ['tipos', 'Tipos de usuario', UserCog],
  ['correo', 'Correo y caseta', Mail],
  ['reglas', 'Reglas vigentes', ListChecks],
]

export default function Configuracion() {
  // La sección va en la dirección (?seccion=grupos) para poder enlazarla y no perderla al recargar
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  // Solo las pestañas que su tipo de usuario puede usar
  const visibles = SECCIONES.filter(([k]) => puede(user, ...CONFIG_PESTANAS[k]))
  const seccion = visibles.some(([k]) => k === params.get('seccion')) ? params.get('seccion') : visibles[0]?.[0]
  const setSeccion = (k) => setParams({ seccion: k }, { replace: true })
  const [reglas, setReglas] = useState([])
  const [tabla, setTabla] = useState(null) // {sede_nombre, propia, principal}
  const [msg, setMsg] = useState(null)
  const aplicar = (t) => { setTabla(t); setReglas(t.reglas) }
  useEffect(() => { api('/reglas-antiguedad').then(aplicar).catch(() => {}) }, [])
  // Política de horas de operaciones: define cómo se leen sus días en la tabla
  const [polOp, setPolOp] = useState(null)
  useEffect(() => {
    if (seccion !== 'antiguedad') return
    api('/politica').then((p) => setPolOp((p.politicas_horas || []).find((x) => x.tipo_empleado === 'operaciones') || null)).catch(() => {})
  }, [seccion])
  const hOp = polOp?.turnos?.[0]?.horas_dia || 12
  const puedeEditar = puede(user, 'configuracion.vacaciones')

  const set = (i, k) => (e) => setReglas(reglas.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)))

  function agregar() {
    const ult = reglas[reglas.length - 1]
    const desde = ult ? Number(ult.anios_hasta) + 1 : 1
    setReglas([...reglas, { anios_desde: desde, anios_hasta: desde + 4, dias: ult ? Number(ult.dias) + 2 : 12 }])
  }

  async function usarPrincipal() {
    if (!await confirmar(`¿Quitar la tabla propia de ${tabla.sede_nombre} y usar la de ${tabla.principal}?`, { peligro: true })) return
    try {
      aplicar(await api('/reglas-antiguedad', { method: 'DELETE' }))
      setMsg({ ok: true, t: `${tabla.sede_nombre} ahora usa la tabla de ${tabla.principal}.` })
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  async function guardar() {
    setMsg(null)
    try {
      const body = reglas.map((r) => ({ anios_desde: Number(r.anios_desde), anios_hasta: Number(r.anios_hasta), dias: Number(r.dias) }))
      aplicar(await api('/reglas-antiguedad', { method: 'PUT', body }))
      setMsg({ ok: true, t: `Tabla de ${tabla?.sede_nombre} guardada. Los saldos de sus empleados se recalculan automáticamente.` })
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  // Rol de turnos, Grupos y Áreas se pasaron a Mi personal → Rol de trabajo
  if (['rol', 'grupos', 'areas'].includes(params.get('seccion'))) return <Navigate to={`/rol-trabajo?seccion=${params.get('seccion')}`} replace />
  return (
    <>
    <div className="pestanas" role="tablist">
      {visibles.map(([k, t, Icono]) => (
        <button key={k} role="tab" aria-selected={seccion === k} className={seccion === k ? 'activo' : ''} onClick={() => setSeccion(k)}>
          <Icono size={16} /> {t}
        </button>
      ))}
    </div>
    <div className="config-seccion" role="tabpanel">
    {seccion === 'antiguedad' && (
      <div className="card" style={{ maxWidth: 720 }}>
        <h3 style={{ marginBottom: 6 }}>Días de vacaciones por antigüedad{tabla?.sede_nombre ? ` · ${tabla.sede_nombre}` : ''}</h3>
        <p className="muted" style={{ marginTop: 0 }}>Días que corresponden a cada año de servicio en esta sede.</p>
        <SedeActual que="Los cambios de la tabla" />
        {tabla && !tabla.propia && (
          <div className="alerta warn" style={{ marginTop: 0 }}>
            Esta sede aún no tiene tabla propia: usa la de <b>{tabla.principal}</b>. Al guardar se crea su tabla.
          </div>
        )}
        <div className="tabla-wrap">
          <table className="tabla">
            <thead><tr><th>Años desde</th><th>Años hasta</th><th>Días</th><th>Operaciones ({hOp} h)</th><th /></tr></thead>
            <tbody>
              {reglas.map((r, i) => (
                <tr key={i}>
                  <td><input type="number" min={1} value={r.anios_desde} onChange={set(i, 'anios_desde')} /></td>
                  <td><input type="number" min={1} value={r.anios_hasta} onChange={set(i, 'anios_hasta')} /></td>
                  <td><input type="number" min={1} value={r.dias} onChange={set(i, 'dias')} /></td>
                  <td className="muted">{polOp?.activa
                    ? <>{Number(r.dias) * polOp.horas_por_dia} h · {num((Number(r.dias) * polOp.horas_por_dia) / hOp)} jornadas</>
                    : <>{Number(r.dias)} jornadas</>}</td>
                  <td><button className="icon-btn rojo" onClick={() => setReglas(reglas.filter((_, j) => j !== i))}><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fila" style={{ marginTop: 12 }}>
          {puedeEditar && <>
            <button className="btn" onClick={agregar}><Plus size={16} /> Agregar rango</button>
            {tabla?.propia && tabla.sede_nombre !== tabla.principal && (
              <button className="btn btn-sm" onClick={usarPrincipal}>Usar la tabla de {tabla.principal}</button>
            )}
            <div className="espacio" />
            <button className="btn btn-primary" onClick={guardar}>Guardar tabla</button>
          </>}
        </div>
        {msg && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}
      </div>
    )}
    {['politica', 'reglas'].includes(seccion) && <ConfigPolitica seccion={seccion} />}
    {seccion === 'permisos' && <ConfigTiposPermiso />}
    {seccion === 'flujos' && <ConfigFlujos />}
    {seccion === 'departamentos' && <ConfigDepartamentos />}
    {seccion === 'tipos' && <ConfigTiposUsuario />}
    {seccion === 'turnos' && <Turnos />}
    {seccion === 'tipos_empleado' && <ConfigTiposEmpleado />}
    {seccion === 'festivos' && <Festivos />}
    {seccion === 'correo' && <><ConfigCorreo /><ConfigCaseta /></>}
    </div>
    </>
  )
}
