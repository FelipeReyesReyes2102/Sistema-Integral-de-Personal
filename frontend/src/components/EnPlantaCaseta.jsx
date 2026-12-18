import { useEffect, useState } from 'react'
import { Briefcase, Building2, Clock, HardHat, RefreshCw, Search, Siren, Users, X } from 'lucide-react'
import { api } from '../api'
import { CASETA_VISITAS } from '../utils'
import Avatar from './Avatar'
import Modal from './Modal'
import PaseEvacuacion, { HistorialEvacuacion, IniciarEvacuacion } from './PaseEvacuacion'

/** Avisa al contador que hubo un ingreso o una salida (lo llama la pestaña Accesos). */
export const avisarCambioAccesos = () => { try { window.dispatchEvent(new Event('caseta-accesos')) } catch { /* sin eventos */ } }

/** Número de personas registradas en planta, siempre visible; al tocarlo, la lista de quiénes están dentro. Desde ahí
 *  caseta o GH inician el pase de lista de evacuación; mientras esté en curso, el botón se pone en rojo y abre el pase. */
export default function EnPlantaCaseta({ className = '' }) {
  const [res, setRes] = useState(null)
  const [visitas, setVisitas] = useState([])
  const [evac, setEvac] = useState(null)        // { activa, puede_iniciar }
  const [abierto, setAbierto] = useState(false)
  const [iniciando, setIniciando] = useState(false)
  const [cerrado, setCerrado] = useState(null)  // resumen del pase recién cerrado
  const cargar = () => {
    api('/caseta/accesos/resumen').then(setRes).catch(() => {})
    api('/caseta/evacuacion').then(setEvac).catch(() => {})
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
  const activa = evac?.activa
  const abrir = () => { cargar(); setCerrado(null); setIniciando(false); setAbierto(true) }
  const terminar = (r) => { setEvac((x) => ({ ...x, activa: null })); setCerrado(r); cargar() }
  const titulo = activa ? 'Pase de lista de evacuación' : iniciando ? 'Iniciar pase de lista de evacuación' : `Personas en planta: ${total ?? '…'}`
  return (
    <>
      <button className={`en-planta-btn ${className} ${activa ? 'evac-activa' : ''}`} onClick={abrir} title={activa ? 'Pase de lista de evacuación en curso' : 'Personas en planta'}>
        {activa ? <><Siren size={18} /> <b>{activa.a_salvo}/{activa.total}</b> <span>a salvo</span></>
          : <><Users size={18} /> <b>{res ? total : '…'}</b> <span>en planta</span></>}
      </button>
      {abierto && (
        <Modal titulo={titulo} onClose={() => setAbierto(false)} clase="modal-en-planta"
          pie={activa || iniciando ? <button className="btn btn-primary" onClick={() => setAbierto(false)}>Cerrar ventana</button>
            : <>{evac?.puede_iniciar && <button className="btn evac-cerrar" onClick={() => setIniciando(true)}><Siren size={14} /> Evacuación</button>}
              <div className="espacio" />
              <button className="btn" onClick={cargar}><RefreshCw size={14} /> Actualizar</button><button className="btn btn-primary" onClick={() => setAbierto(false)}>Cerrar</button></>}>
          {activa ? <PaseEvacuacion inicial={activa} puedeCerrar={evac?.puede_iniciar} onCerrado={terminar}
              onCambio={(x) => setEvac((v) => ({ ...v, activa: x }))} />
            : iniciando ? <IniciarEvacuacion onCancelar={() => setIniciando(false)} onIniciada={(e) => { setIniciando(false); setEvac((x) => ({ ...x, activa: e })) }} />
            : <>
              {cerrado && (
                <div className={`alerta ${cerrado.a_salvo === cerrado.total ? 'ok' : 'error'}`} style={{ marginTop: 0 }}>
                  Pase de lista cerrado a las {cerrado.cerrada}: {cerrado.a_salvo} de {cerrado.total} a salvo
                  {cerrado.a_salvo < cerrado.total && ` · faltaron: ${cerrado.personas.filter((p) => !p.a_salvo).map((p) => p.nombre).join(', ')}`}
                </div>
              )}
              <ListaEnPlanta res={res} />
              {evac?.puede_iniciar && <HistorialEvacuacion />}
              {CASETA_VISITAS && <h4 className="fila" style={{ gap: 6, margin: '14px 0 6px' }}><Building2 size={16} /> Proveedores y visitas ({res?.visitantes ?? 0})</h4>}
              {CASETA_VISITAS && !dentro.length && <div className="muted" style={{ padding: 8 }}>No hay proveedores ni visitas dentro.</div>}
              {CASETA_VISITAS && dentro.map((v) => (
                <div key={v.id} className="visita-grupo" style={{ marginTop: 6 }}>
                  <div className="fila" style={{ gap: 8 }}><b>{v.empresa}</b><div className="espacio" /><span className="muted" style={{ fontSize: 12 }}>{v.dentro} dentro · desde {v.hora}</span></div>
                  <div className="muted" style={{ fontSize: 12 }}>{v.personas.filter((p) => p.dentro).map((p) => p.nombre).join(', ')}</div>
                </div>
              ))}
            </>}
        </Modal>
      )}
    </>
  )
}

const SIN_GRUPO = { adm: 'Sin departamento', ope: 'Sin área' }
const grupoDe = (e) => e.grupo || (e.operaciones ? SIN_GRUPO.ope : SIN_GRUPO.adm)
const sinAcentos = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Empleados dentro, agrupados por departamento (administrativos) o área (operaciones), con buscador y un solo
 *  filtro que ofrece ambos. */
function ListaEnPlanta({ res }) {
  const [grupo, setGrupo] = useState('')       // "adm|Finanzas" u "ope|Tuberías"
  const [q, setQ] = useState('')
  const todos = res?.empleados_dentro || []
  const claveDe = (e) => `${e.operaciones ? 'ope' : 'adm'}|${grupoDe(e)}`
  const unicos = (t) => [...new Set(todos.filter((e) => (t === 'ope') === !!e.operaciones).map(grupoDe))].sort((a, b) => a.localeCompare(b, 'es'))
  const deptos = unicos('adm')
  const areas = unicos('ope')
  const texto = sinAcentos(q.trim())
  const lista = todos.filter((e) => (!grupo || claveDe(e) === grupo)
    && (!texto || sinAcentos(`${e.nombre} ${grupoDe(e)}`).includes(texto)))
  const grupos = {}
  lista.forEach((e) => { (grupos[claveDe(e)] ||= []).push(e) })
  const claves = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'es'))
  return (
    <div className="en-planta">
      <div className="ep-filtros">
        <label className="ep-buscar"><Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre, departamento o área" aria-label="Buscar" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Borrar búsqueda"><X size={15} /></button>}
        </label>
        <select value={grupo} onChange={(e) => setGrupo(e.target.value)} aria-label="Departamento o área">
          <option value="">Todos ({res ? todos.length : '…'})</option>
          {deptos.length > 0 && (
            <optgroup label="Departamentos">
              {deptos.map((o) => <option key={o} value={`adm|${o}`}>{o} ({todos.filter((e) => claveDe(e) === `adm|${o}`).length})</option>)}
            </optgroup>
          )}
          {areas.length > 0 && (
            <optgroup label="Áreas">
              {areas.map((o) => <option key={o} value={`ope|${o}`}>{o} ({todos.filter((e) => claveDe(e) === `ope|${o}`).length})</option>)}
            </optgroup>
          )}
        </select>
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
