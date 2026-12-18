import { useEffect, useState } from 'react'
import { Briefcase, CheckCircle2, Circle, Flag, HardHat, Plus, Search, Siren, X } from 'lucide-react'
import { api } from '../api'
import Avatar from './Avatar'

const SIN_GRUPO = { adm: 'Sin departamento', ope: 'Sin área' }
const grupoDe = (p) => p.grupo || (p.origen === 'manual' ? 'Agregados a mano' : p.operaciones ? SIN_GRUPO.ope : SIN_GRUPO.adm)
const claveDe = (p) => `${p.operaciones ? 'ope' : 'adm'}|${grupoDe(p)}`
const sinAcentos = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Pase de lista de evacuación en curso: se marca a cada persona «a salvo»; varios celulares marcan a la vez
 *  (se actualiza cada 5 s). Caseta y GH lo cierran; los jefes solo marcan. */
export default function PaseEvacuacion({ inicial, puedeCerrar = false, onCerrado, onCambio }) {
  const [e, setEstado] = useState(inicial)
  const setE = (x) => { setEstado(x); onCambio?.(x) }
  const [ver, setVer] = useState('faltan')     // faltan | todos
  const [grupo, setGrupo] = useState('')
  const [q, setQ] = useState('')
  const [nuevo, setNuevo] = useState(null)      // nombre para agregar a mano (null = cerrado)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(null)

  useEffect(() => {
    const t = setInterval(() => {
      api('/caseta/evacuacion').then((r) => {
        if (r.activa && r.activa.id === e.id) setE(r.activa)
        else if (!r.activa) onCerrado?.(null)
      }).catch(() => {})
    }, 5000)
    return () => clearInterval(t)
  }, [e.id])

  async function llamar(ruta, body, id = 'x') {
    setError(''); setOcupado(id)
    try { const r = await api(`/caseta/evacuacion/${e.id}/${ruta}`, { method: 'POST', body }); setE(r); return r } catch (err) { setError(err.message) } finally { setOcupado(null) }
    return null
  }
  const marcar = (p) => {
    if (p.a_salvo && !window.confirm(`¿Quitar a ${p.nombre} de «a salvo»?`)) return
    llamar('marcar', { persona_id: p.id, a_salvo: !p.a_salvo }, p.id)
  }
  async function agregar(ev) {
    ev.preventDefault()
    if (await llamar('agregar', { nombre: nuevo })) setNuevo(null)
  }
  async function cerrar() {
    const faltan = e.total - e.a_salvo
    if (!window.confirm(faltan ? `Faltan ${faltan} persona(s) por marcar. ¿Cerrar el pase de lista de todos modos?` : '¿Cerrar el pase de lista?')) return
    const r = await llamar('cerrar', undefined)
    if (r) onCerrado?.(r)
  }

  const faltan = e.total - e.a_salvo
  const pct = e.total ? Math.round((e.a_salvo / e.total) * 100) : 100
  const opciones = (t) => [...new Set(e.personas.filter((p) => (t === 'ope') === !!p.operaciones).map(grupoDe))].sort((a, b) => a.localeCompare(b, 'es'))
  const texto = sinAcentos(q.trim())
  const lista = e.personas.filter((p) => (ver === 'todos' || !p.a_salvo) && (!grupo || claveDe(p) === grupo)
    && (!texto || sinAcentos(`${p.nombre} ${grupoDe(p)}`).includes(texto)))
  const grupos = {}
  lista.forEach((p) => { (grupos[claveDe(p)] ||= []).push(p) })
  const claves = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'es'))

  return (
    <div className={`evac ${e.motivo === 'emergencia' ? 'emergencia' : ''}`}>
      <div className="evac-cab">
        <div className="evac-titulo">
          <Siren size={18} /> <b>{e.motivo === 'emergencia' ? 'Emergencia' : 'Simulacro'}</b>
          <span className="muted">· desde {e.iniciada}{e.iniciada_por ? ` · ${e.iniciada_por}` : ''}</span>
        </div>
        <div className="evac-conteo">
          <b>{e.a_salvo}</b><span>de {e.total} a salvo</span>
          <em className={faltan ? 'faltan' : 'completo'}>{faltan ? `Faltan ${faltan}` : 'Todos a salvo'}</em>
        </div>
        <div className="evac-barra"><i style={{ width: `${pct}%` }} /></div>
      </div>

      <div className="evac-filtros">
        <div className="segmentado evac-ver" role="tablist">
          <button type="button" className={ver === 'faltan' ? 'activo' : ''} onClick={() => setVer('faltan')}>Faltan ({faltan})</button>
          <button type="button" className={ver === 'todos' ? 'activo' : ''} onClick={() => setVer('todos')}>Todos ({e.total})</button>
        </div>
        <label className="ep-buscar"><Search size={16} />
          <input value={q} onChange={(x) => setQ(x.target.value)} placeholder="Buscar nombre, departamento o área" aria-label="Buscar" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Borrar búsqueda"><X size={15} /></button>}
        </label>
        <select value={grupo} onChange={(x) => setGrupo(x.target.value)} aria-label="Departamento o área">
          <option value="">Todos los departamentos y áreas</option>
          {opciones('adm').length > 0 && <optgroup label="Departamentos">{opciones('adm').map((o) => <option key={o} value={`adm|${o}`}>{o}</option>)}</optgroup>}
          {opciones('ope').length > 0 && <optgroup label="Áreas">{opciones('ope').map((o) => <option key={o} value={`ope|${o}`}>{o}</option>)}</optgroup>}
        </select>
      </div>

      {error && <div className="alerta error" style={{ margin: 0 }}>{error}</div>}

      <div className="ep-lista evac-lista">
        {!lista.length && (
          <div className="muted ep-vacio">{ver === 'faltan' && !texto && !grupo ? '✔ Todas las personas están marcadas a salvo.' : 'Nadie coincide con la búsqueda.'}</div>
        )}
        {claves.map((k) => (
          <section key={k} className="ep-grupo">
            <h5>{k.startsWith('ope') ? <HardHat size={13} /> : <Briefcase size={13} />} {k.split('|')[1]}<span>{grupos[k].length}</span></h5>
            {grupos[k].map((p) => (
              <button key={p.id} type="button" className={`evac-persona ${p.a_salvo ? 'salvo' : ''}`} onClick={() => marcar(p)} disabled={ocupado === p.id}>
                <Avatar usuario={{ id: p.usuario_id || `m${p.id}`, nombre: p.nombre, tiene_foto: p.tiene_foto }} tam={34} />
                <span className="evac-datos">
                  <b>{p.nombre}</b>
                  <small className="muted">
                    {p.a_salvo ? `A salvo ${p.a_salvo}${p.marcado_por ? ` · ${p.marcado_por}` : ''}`
                      : p.origen === 'retardo' ? 'Llegó tarde (esperaba autorización)' : p.desde ? `Entró ${p.desde}` : ''}
                  </small>
                </span>
                {p.a_salvo ? <CheckCircle2 size={26} className="evac-ok" /> : <Circle size={26} className="evac-pend" />}
              </button>
            ))}
          </section>
        ))}
      </div>

      <div className="evac-pie">
        {nuevo === null ? (
          <button type="button" className="btn" onClick={() => setNuevo('')}><Plus size={15} /> Agregar persona</button>
        ) : (
          <form className="evac-agregar" onSubmit={agregar}>
            <input autoFocus value={nuevo} onChange={(x) => setNuevo(x.target.value)} placeholder="Nombre de quien no aparece" maxLength={150} />
            <button className="btn btn-primary" disabled={nuevo.trim().length < 3 || ocupado}>Agregar</button>
            <button type="button" className="btn" onClick={() => setNuevo(null)}>Cancelar</button>
          </form>
        )}
        {puedeCerrar && nuevo === null && (
          <button type="button" className="btn evac-cerrar" onClick={cerrar} disabled={!!ocupado}><Flag size={15} /> Cerrar pase de lista</button>
        )}
      </div>
    </div>
  )
}

/** Elegir si es simulacro o emergencia e iniciar el pase de lista (caseta o GH). */
export function IniciarEvacuacion({ onIniciada, onCancelar }) {
  const [motivo, setMotivo] = useState('simulacro')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  async function iniciar() {
    setError(''); setEnviando(true)
    try { onIniciada(await api('/caseta/evacuacion', { method: 'POST', body: { motivo } })) } catch (e) { setError(e.message) } finally { setEnviando(false) }
  }
  return (
    <div className="evac-iniciar">
      <p><Siren size={18} /> Se toma la lista de quién está en planta ahora (según los registros de caseta) para marcar a cada persona en el punto de reunión. Caseta, GH y los jefes pueden marcar desde su celular.</p>
      <div className="segmentado evac-ver" role="radiogroup" aria-label="Tipo">
        <button type="button" className={motivo === 'simulacro' ? 'activo' : ''} onClick={() => setMotivo('simulacro')}>Simulacro</button>
        <button type="button" className={motivo === 'emergencia' ? 'activo' : ''} onClick={() => setMotivo('emergencia')}>Emergencia</button>
      </div>
      {error && <div className="alerta error">{error}</div>}
      <div className="evac-pie">
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn evac-cerrar activo" onClick={iniciar} disabled={enviando}><Siren size={15} /> {enviando ? 'Iniciando…' : 'Iniciar pase de lista'}</button>
      </div>
    </div>
  )
}

/** Pases de lista ya cerrados (caseta y GH): cuándo, cuántos a salvo y quiénes faltaron. */
export function HistorialEvacuacion() {
  const [abierto, setAbierto] = useState(false)
  const [lista, setLista] = useState(null)
  const [ver, setVer] = useState(null)
  useEffect(() => { if (abierto && !lista) api('/caseta/evacuacion/historial').then(setLista).catch(() => setLista([])) }, [abierto])
  const fecha = (f) => (f ? f.split('-').reverse().join('/') : '')
  return (
    <div className="evac-historial">
      <button type="button" className="evac-hist-btn" onClick={() => setAbierto((a) => !a)} aria-expanded={abierto}>
        <Flag size={14} /> Pases de lista anteriores
      </button>
      {abierto && (
        <div className="evac-hist-lista">
          {!lista && <div className="muted">Cargando…</div>}
          {lista && !lista.length && <div className="muted">Aún no hay pases de lista cerrados.</div>}
          {lista?.map((e) => {
            const faltaron = e.personas.filter((p) => !p.a_salvo)
            return (
              <div key={e.id} className="evac-hist-item">
                <button type="button" onClick={() => setVer(ver === e.id ? null : e.id)}>
                  <span><b>{fecha(e.fecha)} · {e.iniciada}–{e.cerrada}</b> · {e.motivo === 'emergencia' ? 'Emergencia' : 'Simulacro'}</span>
                  <em className={faltaron.length ? 'faltan' : 'completo'}>{e.a_salvo}/{e.total}</em>
                </button>
                {ver === e.id && (
                  <div className="muted evac-hist-detalle">
                    Inició {e.iniciada_por || '—'} · cerró {e.cerrada_por || '—'}
                    <br />{faltaron.length ? <>Faltaron: <b>{faltaron.map((p) => p.nombre).join(', ')}</b></> : 'Todas las personas quedaron a salvo.'}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
