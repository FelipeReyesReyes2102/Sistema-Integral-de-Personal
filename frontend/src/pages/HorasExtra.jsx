import { Fragment, useEffect, useMemo, useState } from 'react'
import { Ban, Check, CheckCheck, Download, Plus, Search, X } from 'lucide-react'
import { api, sedeActiva } from '../api'
import { useAuth } from '../auth'
import { puede } from '../utils'
import Modal from '../components/Modal'
import { avisar, confirmar, preguntar } from '../components/Dialogos'

const ISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const deISO = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d) }
const fechaCorta = (s) => deISO(s).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })
const h = (n) => `${Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })} h`
const DESTINO = { pago: 'Hora extra', tiempo: 'Tiempo por tiempo' }
const SITUACION = {
  por_aprobar: ['Por autorizar', 'pend'], autorizada: ['Autorizada', 'ok'], por_confirmar: ['Por confirmar', 'conf'],
  confirmada: ['Confirmada', 'ok'], rechazado: ['Rechazada', 'no'], cancelado: ['Cancelada', 'no'],
}

function rangoDe(tipo) {
  const hoy = new Date()
  if (tipo === 'semana') {
    const l = new Date(hoy); l.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7))
    const d = new Date(l); d.setDate(l.getDate() + 6)
    return [ISO(l), ISO(d)]
  }
  if (tipo === 'mes_anterior') return [ISO(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), ISO(new Date(hoy.getFullYear(), hoy.getMonth(), 0))]
  return [ISO(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), ISO(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0))]
}

/** Horas extra y tiempo por tiempo: el jefe las pide, GH las autoriza y el jefe confirma las horas reales. */
export default function HorasExtra() {
  const { user } = useAuth()
  const gh = puede(user, 'horas_extra.aprobar')
  const conReporte = puede(user, 'horas_extra.reporte')
  const conDeuda = puede(user, 'horas_extra.deuda')
  const [vista, setVista] = useState(gh ? 'por_aprobar' : 'todas')
  const [lista, setLista] = useState([])
  const [conteo, setConteo] = useState({ por_aprobar: 0, por_confirmar: 0 })
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [pedir, setPedir] = useState(false)
  const [confirma, setConfirma] = useState(null)

  const recargar = () => {
    api('/horas-extra/conteo').then(setConteo).catch(() => {})
    window.dispatchEvent(new Event('pendientes:refrescar'))
    if (['todas', 'por_aprobar', 'por_confirmar'].includes(vista)) {
      setCargando(true)
      api('/horas-extra', { query: { vista } }).then((r) => { setLista(r); setError('') })
        .catch((e) => setError(e.message)).finally(() => setCargando(false))
    }
  }
  useEffect(recargar, [vista]) // eslint-disable-line react-hooks/exhaustive-deps

  async function accion(r, que) {
    try {
      if (que === 'autorizar') await api(`/horas-extra/${r.id}/autorizar`, { method: 'POST' })
      if (que === 'rechazar') {
        const motivo = await preguntar(`Motivo del rechazo de las horas de ${r.usuario.nombre}:`)
        if (!motivo) return
        await api(`/horas-extra/${r.id}/rechazar`, { method: 'POST', body: { motivo } })
      }
      if (que === 'cancelar') {
        if (!await confirmar(`¿Cancelar las horas de más de ${r.usuario.nombre} del ${fechaCorta(r.fecha)}?`, { peligro: true })) return
        await api(`/horas-extra/${r.id}/cancelar`, { method: 'POST' })
      }
      recargar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  const pestanas = [
    gh && ['por_aprobar', 'Por autorizar', conteo.por_aprobar],
    ['por_confirmar', 'Por confirmar', conteo.por_confirmar],
    ['todas', 'Solicitudes'],
    conReporte && ['reporte', 'Reporte'],
    conDeuda && ['deuda', 'Horas a deber'],
  ].filter(Boolean)

  return (
    <>
      <div className="card fila he-cab">
        <div className="stat"><b>{conteo.por_confirmar}</b><span>Por confirmar</span></div>
        {gh && <div className="stat"><b>{conteo.por_aprobar}</b><span>Por autorizar</span></div>}
        <div className="espacio" />
        <button className="btn btn-primary" onClick={() => setPedir(true)}><Plus size={16} /> Pedir horas extra</button>
      </div>
      <div className="pestanas" role="tablist">
        {pestanas.map(([k, t, n]) => (
          <button key={k} role="tab" aria-selected={vista === k} className={vista === k ? 'activo' : ''} onClick={() => setVista(k)}>
            {t}{n > 0 && <span className="he-num">{n}</span>}
          </button>
        ))}
      </div>
      {vista === 'reporte' && <Reporte />}
      {vista === 'deuda' && <Deudas />}
      {!['reporte', 'deuda'].includes(vista) && (
        <div className="card">
          {error && <div className="alerta error">{error}</div>}
          <div className="tabla-wrap">
            <table className="tabla he-tabla">
              <thead>
                <tr><th>Fecha</th><th>Empleado</th><th>Horario</th><th>Horas</th><th>Destino</th><th>Motivo</th><th>Estado</th><th /></tr>
              </thead>
              <tbody>
                {!cargando && lista.length === 0 && (
                  <tr><td colSpan={8} className="muted he-vacio">
                    {vista === 'por_aprobar' ? 'No hay horas extra por autorizar.' : vista === 'por_confirmar' ? 'No hay horas por confirmar.' : 'Aún no hay solicitudes de horas extra.'}
                  </td></tr>
                )}
                {lista.map((r) => {
                  const [st, cls] = SITUACION[r.situacion] || [r.situacion, '']
                  return (
                    <tr key={r.id}>
                      <td className="he-nw">{fechaCorta(r.fecha)}</td>
                      <td><b>{r.usuario.nombre}</b><div className="muted he-sub">{r.usuario.numero_empleado}{r.usuario.grupo ? ` · ${r.usuario.grupo}` : ''}</div></td>
                      <td className="he-nw">{r.hora_inicio}–{r.hora_fin}</td>
                      <td className="he-nw">{r.horas_reales != null ? <><b>{h(r.horas_reales)}</b> <span className="muted">de {h(r.horas)}</span></> : h(r.horas)}</td>
                      <td><span className={`he-dest ${r.destino}`}>{DESTINO[r.destino]}</span></td>
                      <td className="he-motivo" title={r.motivo}>{r.motivo}
                        {r.motivo_rechazo && <div className="he-sub he-rech">Rechazo: {r.motivo_rechazo}</div>}
                      </td>
                      <td><span className={`he-st ${cls}`}>{st}</span><div className="muted he-sub">Pidió {r.solicitado_por || '—'}</div></td>
                      <td className="he-acc">
                        {r.puede_autorizar && <>
                          <button className="icon-btn verde" title="Autorizar" onClick={() => accion(r, 'autorizar')}><Check size={16} /></button>
                          <button className="icon-btn rojo" title="Rechazar" onClick={() => accion(r, 'rechazar')}><X size={16} /></button>
                        </>}
                        {r.puede_confirmar && <button className="btn btn-sm" onClick={() => setConfirma(r)}><CheckCheck size={14} /> Confirmar</button>}
                        {r.puede_cancelar && <button className="icon-btn rojo" title="Cancelar" onClick={() => accion(r, 'cancelar')}><Ban size={16} /></button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {pedir && <PedirModal todos={gh} onClose={() => setPedir(false)} onSaved={() => { setPedir(false); setVista(gh ? 'por_aprobar' : 'todas'); recargar() }} />}
      {confirma && <ConfirmarModal r={confirma} onClose={() => setConfirma(null)} onSaved={() => { setConfirma(null); recargar() }} />}
    </>
  )
}

function PedirModal({ todos, onClose, onSaved }) {
  const [gente, setGente] = useState(null)
  const [sel, setSel] = useState(new Set())
  const [q, setQ] = useState('')
  const [d, setD] = useState({ fecha: ISO(new Date()), hora_inicio: '', hora_fin: '', destino: '', motivo: '' })
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { api('/horas-extra/personas', { query: { todos } }).then(setGente).catch((e) => setError(e.message)) }, [todos])
  const campo = (k) => (e) => setD({ ...d, [k]: e.target.value })
  const horas = useMemo(() => {
    if (!d.hora_inicio || !d.hora_fin) return 0
    const [a, b] = [d.hora_inicio, d.hora_fin].map((t) => { const [x, y] = t.split(':').map(Number); return x * 60 + y })
    return ((b - a + 1440) % 1440 || 1440) / 60
  }, [d.hora_inicio, d.hora_fin])
  const tiempo = d.destino === 'tiempo'
  const alcanza = (p) => !tiempo || p.disponible >= horas
  const visibles = (gente || []).filter((p) => !q || `${p.nombre} ${p.numero_empleado}`.toLowerCase().includes(q.toLowerCase()))
  const elegidos = (gente || []).filter((p) => sel.has(p.id))
  const listo = elegidos.length && d.fecha && horas > 0 && d.destino && d.motivo.trim().length >= 3 && elegidos.every(alcanza)
  const alternar = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  async function guardar() {
    setGuardando(true)
    try {
      await api('/horas-extra', { method: 'POST', body: { ...d, usuarios: [...sel] } })
      onSaved()
    } catch (e) {
      setError(e.message)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Modal titulo="Pedir horas extra" onClose={onClose} clase="he-modal" pie={(
      <>
        <span className="muted he-pie">{elegidos.length ? `${elegidos.length} persona${elegidos.length > 1 ? 's' : ''}${horas ? ` · ${h(horas)} c/u` : ''}` : ''}</span>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" onClick={guardar} disabled={!listo || guardando}>Enviar a GH</button>
      </>
    )}>
      <div className="he-pedir">
        <div className="he-col">
          <div className="he-seg" role="radiogroup" aria-label="Destino">
            {[['pago', 'Hora extra', 'Se paga en nómina'], ['tiempo', 'Tiempo por tiempo', 'Repone horas que debe']].map(([v, t, s]) => (
              <button key={v} type="button" role="radio" aria-checked={d.destino === v} className={d.destino === v ? 'on' : ''} onClick={() => setD({ ...d, destino: v })}>
                <b>{t}</b><small>{s}</small>
              </button>
            ))}
          </div>
          <label className="campo">Fecha<input type="date" value={d.fecha} min={todos ? undefined : ISO(new Date())} onChange={campo('fecha')} /></label>
          <div className="fila he-horas">
            <label className="campo">De<input type="time" value={d.hora_inicio} onChange={campo('hora_inicio')} /></label>
            <label className="campo">A<input type="time" value={d.hora_fin} onChange={campo('hora_fin')} /></label>
            <span className="he-total">{horas ? h(horas) : '—'}</span>
          </div>
          <label className="campo">Motivo<textarea rows={3} value={d.motivo} onChange={campo('motivo')} maxLength={500} placeholder="Para qué se necesitan" /></label>
          {error && <div className="alerta error">{error}</div>}
        </div>
        <div className="he-col he-gente">
          <label className="campo he-buscar"><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar persona" /></label>
          <div className="he-lista">
            {gente === null && <div className="muted he-vacio">Cargando…</div>}
            {gente && visibles.length === 0 && <div className="muted he-vacio">{gente.length ? 'Nadie coincide.' : 'No tienes personal a cargo.'}</div>}
            {visibles.map((p) => {
              const no = !alcanza(p)
              return (
                <label key={p.id} className={`he-persona ${sel.has(p.id) ? 'si' : ''} ${no ? 'no' : ''}`}>
                  <input type="checkbox" checked={sel.has(p.id)} onChange={() => alternar(p.id)} />
                  <span className="he-pn"><b>{p.nombre}</b><small>{p.numero_empleado}{p.grupo ? ` · ${p.grupo}` : ''}</small></span>
                  {p.debe > 0 && <span className={`he-debe ${no ? 'falta' : ''}`}>Debe {h(p.debe)}</span>}
                </label>
              )
            })}
          </div>
        </div>
      </div>
    </Modal>
  )
}

function ConfirmarModal({ r, onClose, onSaved }) {
  const [horas, setHoras] = useState(String(r.horas))
  const [error, setError] = useState('')
  const n = Number(horas)
  const valido = horas !== '' && n >= 0 && n <= r.horas
  async function guardar() {
    try {
      await api(`/horas-extra/${r.id}/confirmar`, { method: 'POST', body: { horas_reales: n } })
      onSaved()
    } catch (e) {
      setError(e.message)
    }
  }
  return (
    <Modal titulo="Confirmar horas reales" onClose={onClose} clase="he-modal-conf" pie={(
      <>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" onClick={guardar} disabled={!valido}>Confirmar</button>
      </>
    )}>
      <div className="he-conf">
        <div><b>{r.usuario.nombre}</b><div className="muted">{fechaCorta(r.fecha)} · {r.hora_inicio}–{r.hora_fin} · {DESTINO[r.destino]}</div></div>
        <label className="campo">¿Cuántas horas se quedó?
          <input type="number" min="0" max={r.horas} step="0.25" value={horas} onChange={(e) => setHoras(e.target.value)} />
        </label>
        <div className={`muted ${valido ? '' : 'he-rech'}`}>Autorizadas: {h(r.horas)}. Si fueron más, pide lo de más en otra solicitud.</div>
        {error && <div className="alerta error">{error}</div>}
      </div>
    </Modal>
  )
}

function Reporte() {
  const [rango, setRango] = useState(rangoDe('mes'))
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [abierto, setAbierto] = useState(null)
  useEffect(() => {
    setDatos(null)
    api('/horas-extra/reporte', { query: { desde: rango[0], hasta: rango[1] } }).then((r) => { setDatos(r); setError('') }).catch((e) => setError(e.message))
  }, [rango])
  const tot = (k) => (datos?.filas || []).reduce((s, f) => s + f[k], 0)

  async function descargar() {
    try {
      const headers = sedeActiva() ? { 'X-Sede-Id': sedeActiva() } : {}
      const res = await fetch(`/api/horas-extra/reporte?desde=${rango[0]}&hasta=${rango[1]}&formato=xlsx`, { headers, credentials: 'same-origin' })
      if (!res.ok) throw new Error('No se pudo generar el Excel')
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = `horas-extra_${rango[0]}_${rango[1]}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  return (
    <div className="card">
      <div className="fila he-filtros">
        {[['semana', 'Esta semana'], ['mes', 'Este mes'], ['mes_anterior', 'Mes anterior']].map(([k, t]) => {
          const r = rangoDe(k)
          return <button key={k} className={`chip-btn ${r[0] === rango[0] && r[1] === rango[1] ? 'activo' : ''}`} onClick={() => setRango(r)}>{t}</button>
        })}
        <label className="campo">Desde<input type="date" value={rango[0]} onChange={(e) => setRango([e.target.value, rango[1]])} /></label>
        <label className="campo">Hasta<input type="date" value={rango[1]} min={rango[0]} onChange={(e) => setRango([rango[0], e.target.value])} /></label>
        <div className="espacio" />
        <button className="btn" onClick={descargar} disabled={!datos?.filas.length}><Download size={16} /> Excel</button>
      </div>
      {error && <div className="alerta error">{error}</div>}
      <div className="tabla-wrap">
        <table className="tabla he-tabla">
          <thead>
            <tr><th>Empleado</th><th>Grupo</th><th className="num">Hora extra</th><th className="num">Dobles</th><th className="num">Triples</th><th className="num">Tiempo por tiempo</th></tr>
          </thead>
          <tbody>
            {datos && datos.filas.length === 0 && <tr><td colSpan={6} className="muted he-vacio">Sin horas confirmadas en el periodo.</td></tr>}
            {(datos?.filas || []).map((f) => (
              <Fragment key={f.usuario_id}>
                <tr className="he-click" onClick={() => setAbierto(abierto === f.usuario_id ? null : f.usuario_id)}>
                  <td><b>{f.nombre}</b><div className="muted he-sub">{f.numero_empleado}</div></td>
                  <td>{f.grupo || '—'}</td>
                  <td className="num">{h(f.extra)}</td>
                  <td className="num">{h(f.dobles)}</td>
                  <td className={`num ${f.triples ? 'he-triple' : ''}`}>{h(f.triples)}{f.excede && <span className="he-ley" title="Pasa de 3 h al día, 3 días o 9 h por semana"> · pasa del límite</span>}</td>
                  <td className="num">{h(f.tiempo)}</td>
                </tr>
                {abierto === f.usuario_id && f.dias.map((dd) => (
                  <tr key={`${f.usuario_id}-${dd.fecha}`} className="he-det">
                    <td>{fechaCorta(dd.fecha)} · {dd.hora_inicio}–{dd.hora_fin}</td>
                    <td><span className={`he-dest ${dd.destino}`}>{DESTINO[dd.destino]}</span></td>
                    <td className="num">{dd.destino === 'pago' ? h(dd.horas) : ''}</td>
                    <td className="num">{dd.destino === 'pago' ? h(dd.dobles) : ''}</td>
                    <td className="num">{dd.destino === 'pago' ? h(dd.triples) : ''}</td>
                    <td className="num">{dd.destino === 'tiempo' ? h(dd.horas) : ''}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
            {datos?.filas.length > 0 && (
              <tr className="he-total-fila"><td colSpan={2}>Total</td><td className="num">{h(tot('extra'))}</td><td className="num">{h(tot('dobles'))}</td><td className="num">{h(tot('triples'))}</td><td className="num">{h(tot('tiempo'))}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Deudas() {
  const [gente, setGente] = useState(null)
  const [abierta, setAbierta] = useState(null)
  useEffect(() => { api('/horas-extra/personas', { query: { todos: true } }).then((g) => setGente(g.filter((p) => p.debe > 0))).catch(() => setGente([])) }, [])
  return (
    <div className="card">
      <div className="tabla-wrap">
        <table className="tabla he-tabla">
          <thead><tr><th>Empleado</th><th>Grupo</th><th className="num">Debe</th><th className="num">Ya pedido</th><th /></tr></thead>
          <tbody>
            {gente && gente.length === 0 && <tr><td colSpan={5} className="muted he-vacio">Nadie debe horas.</td></tr>}
            {(gente || []).map((p) => (
              <tr key={p.id}>
                <td><b>{p.nombre}</b><div className="muted he-sub">{p.numero_empleado}</div></td>
                <td>{p.grupo || '—'}</td>
                <td className="num"><b>{h(p.debe)}</b></td>
                <td className="num">{h(p.debe - p.disponible)}</td>
                <td><button className="btn btn-sm" onClick={() => setAbierta(p)}>Detalle</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {abierta && <DeudaModal persona={abierta} onClose={() => setAbierta(null)} />}
    </div>
  )
}

/** Detalle de lo que debe una persona: qué permisos la generaron y con qué tiempo por tiempo se pagó. */
export function DeudaModal({ persona, titulo, onClose }) {
  const [d, setD] = useState(null)
  useEffect(() => { api('/horas-extra/deuda', { query: { usuario_id: persona.id } }).then(setD).catch(() => setD({ movimientos: [] })) }, [persona.id])
  return (
    <Modal titulo={titulo || `Horas a deber · ${persona.nombre}`} onClose={onClose} clase="he-modal-deuda">
      <DeudaDetalle d={d} />
    </Modal>
  )
}

export function DeudaDetalle({ d }) {
  if (!d) return <div className="muted he-vacio">Cargando…</div>
  return (
    <div className="he-deuda">
      <div className="he-deuda-cifras">
        <div><b>{h(d.debe)}</b><span>Debe</span></div>
        <div><b>{h(d.generada)}</b><span>Por reponer</span></div>
        <div><b>{h(d.pagada)}</b><span>Repuestas</span></div>
        <div><b>{h(d.pendiente)}</b><span>Programadas</span></div>
      </div>
      <div className="he-movs">
        {d.movimientos.length === 0 && <div className="muted he-vacio">Sin movimientos.</div>}
        {d.movimientos.map((m, i) => (
          <div key={i} className={`he-mov ${m.tipo}`}>
            <span className="he-mov-f">{fechaCorta(m.fecha)}{m.fecha_fin && m.fecha_fin !== m.fecha ? ` al ${fechaCorta(m.fecha_fin)}` : ''}</span>
            <span className="he-mov-t">{m.tipo === 'permiso' ? `${m.nombre} (reposición de tiempo)` : m.tipo === 'reposicion' ? `Se quedó ${m.hora_inicio}–${m.hora_fin}` : `Programada ${m.hora_inicio}–${m.hora_fin}`}</span>
            <b className="he-mov-h">{m.tipo === 'permiso' ? '+' : '−'}{h(m.horas)}</b>
          </div>
        ))}
      </div>
    </div>
  )
}
