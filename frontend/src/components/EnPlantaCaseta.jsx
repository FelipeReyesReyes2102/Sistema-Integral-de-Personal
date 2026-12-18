import { useEffect, useState } from 'react'
import { Briefcase, Building2, Clock, HardHat, RefreshCw, Search, Users, X } from 'lucide-react'
import { api } from '../api'
import { CASETA_VISITAS } from '../utils'
import Avatar from './Avatar'
import Modal from './Modal'

/** Avisa al contador que hubo un ingreso o una salida (lo llama la pestaña Accesos). */
export const avisarCambioAccesos = () => { try { window.dispatchEvent(new Event('caseta-accesos')) } catch { /* sin eventos */ } }

/** Número de personas registradas en planta, siempre visible; al tocarlo, la lista de quiénes están dentro. */
export default function EnPlantaCaseta({ className = '' }) {
  const [res, setRes] = useState(null)
  const [visitas, setVisitas] = useState([])
  const [abierto, setAbierto] = useState(false)
  const cargar = () => {
    api('/caseta/accesos/resumen').then(setRes).catch(() => {})
    if (CASETA_VISITAS) api('/caseta/visitas').then(setVisitas).catch(() => {})
  }
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 30000)
    window.addEventListener('caseta-accesos', cargar)
    return () => { clearInterval(t); window.removeEventListener('caseta-accesos', cargar) }
  }, [])
  const dentro = visitas.filter((v) => v.vigente && v.dentro > 0)
  const total = CASETA_VISITAS ? res?.total : res?.empleados   // sin visitas a la vista, solo cuenta empleados
  return (
    <>
      <button className={`en-planta-btn ${className}`} onClick={() => { cargar(); setAbierto(true) }} title="Personas en planta">
        <Users size={18} /> <b>{res ? total : '…'}</b> <span>en planta</span>
      </button>
      {abierto && (
        <Modal titulo="Personas en planta" onClose={() => setAbierto(false)} clase="modal-en-planta"
          pie={<><button className="btn" onClick={cargar}><RefreshCw size={14} /> Actualizar</button><button className="btn btn-primary" onClick={() => setAbierto(false)}>Cerrar</button></>}>
          <ListaEnPlanta res={res} />
          {CASETA_VISITAS && <h4 className="fila" style={{ gap: 6, margin: '14px 0 6px' }}><Building2 size={16} /> Proveedores y visitas ({res?.visitantes ?? 0})</h4>}
          {CASETA_VISITAS && !dentro.length && <div className="muted" style={{ padding: 8 }}>No hay proveedores ni visitas dentro.</div>}
          {CASETA_VISITAS && dentro.map((v) => (
            <div key={v.id} className="visita-grupo" style={{ marginTop: 6 }}>
              <div className="fila" style={{ gap: 8 }}><b>{v.empresa}</b><div className="espacio" /><span className="muted" style={{ fontSize: 12 }}>{v.dentro} dentro · desde {v.hora}</span></div>
              <div className="muted" style={{ fontSize: 12 }}>{v.personas.filter((p) => p.dentro).map((p) => p.nombre).join(', ')}</div>
            </div>
          ))}
        </Modal>
      )}
    </>
  )
}

const SIN_GRUPO = { adm: 'Sin departamento', ope: 'Sin área' }
const grupoDe = (e) => e.grupo || (e.operaciones ? SIN_GRUPO.ope : SIN_GRUPO.adm)
const sinAcentos = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Empleados dentro: administrativos por departamento y operaciones por área, con buscador y filtro. */
function ListaEnPlanta({ res }) {
  const [tipo, setTipo] = useState('todos')    // todos | adm | ope
  const [grupo, setGrupo] = useState('')       // departamento o área elegida
  const [q, setQ] = useState('')
  const todos = res?.empleados_dentro || []
  const adm = todos.filter((e) => !e.operaciones)
  const ope = todos.filter((e) => e.operaciones)
  const base = tipo === 'adm' ? adm : tipo === 'ope' ? ope : todos
  const opciones = [...new Set(base.map(grupoDe))].sort((a, b) => a.localeCompare(b, 'es'))
  const texto = sinAcentos(q.trim())
  const lista = base.filter((e) => (!grupo || grupoDe(e) === grupo)
    && (!texto || sinAcentos(`${e.nombre} ${grupoDe(e)}`).includes(texto)))
  const grupos = {}
  lista.forEach((e) => { const g = `${e.operaciones ? 'ope' : 'adm'}|${grupoDe(e)}`; (grupos[g] ||= []).push(e) })
  const claves = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'es'))
  const elegirTipo = (t) => { setTipo(t); setGrupo('') }
  return (
    <div className="en-planta">
      <div className="ep-resumen">
        <button type="button" className={tipo === 'todos' ? 'activo' : ''} onClick={() => elegirTipo('todos')}>
          <b>{res ? todos.length : '…'}</b><span>Todos</span>
        </button>
        <button type="button" className={tipo === 'adm' ? 'activo' : ''} onClick={() => elegirTipo('adm')}>
          <b>{res ? adm.length : '…'}</b><span>Administrativos</span>
        </button>
        <button type="button" className={tipo === 'ope' ? 'activo' : ''} onClick={() => elegirTipo('ope')}>
          <b>{res ? ope.length : '…'}</b><span>Operaciones</span>
        </button>
      </div>
      <div className="ep-filtros">
        <label className="ep-buscar"><Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre, departamento o área" aria-label="Buscar" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Borrar búsqueda"><X size={15} /></button>}
        </label>
        {tipo !== 'todos' && (
          <select value={grupo} onChange={(e) => setGrupo(e.target.value)} aria-label={tipo === 'adm' ? 'Departamento' : 'Área'}>
            <option value="">{tipo === 'adm' ? 'Todos los departamentos' : 'Todas las áreas'}</option>
            {opciones.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
      </div>
      <p className="ep-nota muted">Con ingreso registrado en caseta y sin salida (últimas 24 h).</p>
      <div className="ep-lista">
        {!res && <div className="muted ep-vacio">Cargando…</div>}
        {res && !lista.length && (
          <div className="muted ep-vacio">{todos.length ? 'Nadie coincide con la búsqueda.' : 'No hay empleados con ingreso registrado.'}</div>
        )}
        {claves.map((k) => {
          const [t, nombre] = k.split('|')
          return (
            <section key={k} className="ep-grupo">
              <h5>{t === 'ope' ? <HardHat size={13} /> : <Briefcase size={13} />} {nombre}<span>{grupos[k].length}</span></h5>
              {grupos[k].map((e) => (
                <div key={e.usuario_id} className="ep-persona">
                  <Avatar usuario={{ id: e.usuario_id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={34} />
                  <div className="ep-datos"><b>{e.nombre}</b></div>
                  <span className="ep-hora"><Clock size={12} /> {e.desde}</span>
                </div>
              ))}
            </section>
          )
        })}
      </div>
    </div>
  )
}
