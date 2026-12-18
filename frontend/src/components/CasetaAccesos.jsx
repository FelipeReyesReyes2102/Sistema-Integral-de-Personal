import { useEffect, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Building2, CalendarCheck, CameraOff, CheckCircle2, ClipboardList, Clock, CloudRain, Hourglass, LogOut, PenLine, Plus, Search, Send, Undo2, UserCog, UserPlus, X, XCircle } from 'lucide-react'
import { api } from '../api'
import { MODO_CASETA } from '../appCaseta'
import { useAuth } from '../auth'
import Avatar from './Avatar'
import Modal from './Modal'
import { EscanerFijo } from './CasetaEscaneo'
import { avisarCambioAccesos } from './EnPlantaCaseta'
import { minutosDespues } from './CasetaSalidaTarde'
import { CASETA_VISITAS } from '../utils'

const vibrar = (ok) => { try { navigator.vibrate?.(ok ? 80 : [120, 80, 120]) } catch { /* sin vibración */ } }
const vibrarTarde = () => { try { navigator.vibrate?.([60, 60, 60, 60, 60]) } catch { /* sin vibración */ } }
const CLAVE_FIJO = 'caseta.escanerFijo'
const leerFijo = () => { try { return localStorage.getItem(CLAVE_FIJO) !== '0' } catch { return true } }   // activo salvo que lo apaguen
const guardarFijo = (v) => { try { localStorage.setItem(CLAVE_FIJO, v ? '1' : '0') } catch { /* sin almacenamiento */ } }

// Llegada tarde por un motivo general (tráfico, transporte…): mientras está activo, quien llega tarde entra sin retardo
// y sin solicitud al jefe. Se guarda en este equipo solo por el día de hoy.
export const MOTIVOS_GENERALES = ['Tráfico o accidente vial', 'Retraso del transporte de personal', 'Lluvia o clima extremo',
  'Bloqueo o manifestación', 'Falla en el acceso o lector de caseta']
const CLAVE_GENERAL = 'caseta.motivoGeneral'
const hoyLocal = () => new Date().toLocaleDateString('en-CA')
const leerGeneral = () => {
  try { const v = JSON.parse(localStorage.getItem(CLAVE_GENERAL) || 'null'); return v && v.dia === hoyLocal() ? v.motivo : '' } catch { return '' }
}
const guardarGeneral = (motivo) => {
  try { motivo ? localStorage.setItem(CLAVE_GENERAL, JSON.stringify({ dia: hoyLocal(), motivo })) : localStorage.removeItem(CLAVE_GENERAL) } catch { /* sin almacenamiento */ }
}

/** Ventana flotante para elegir el motivo general de la llegada tarde: lista de motivos u «Otro», escrito. */
function MotivoGeneralModal({ valor, onAceptar, onCancelar }) {
  const [eleccion, setEleccion] = useState(valor && !MOTIVOS_GENERALES.includes(valor) ? 'otro' : valor || '')
  const [otro, setOtro] = useState(valor && !MOTIVOS_GENERALES.includes(valor) ? valor : '')
  const motivo = eleccion === 'otro' ? otro.trim() : eleccion
  const valido = motivo.length >= 3
  return (
    <Modal titulo="Llegada tarde por motivo general" onClose={onCancelar} clase="modal-motivo-general" pie={<>
      <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
      <button type="button" className="btn btn-primary" disabled={!valido} onClick={() => onAceptar(motivo)}>Activar</button>
    </>}>
      <p className="mgm-ayuda">Mientras esté activo, quien llegue tarde entra <b>sin retardo y sin solicitud</b> al jefe. Solo aplica hoy
        en este equipo.</p>
      <div className="mg-opciones" role="radiogroup" aria-label="Motivo general">
        {[...MOTIVOS_GENERALES, 'otro'].map((m) => (
          <label key={m} className={`mg-opcion${eleccion === m ? ' activo' : ''}`}>
            <input type="radio" name="motivo-general" checked={eleccion === m} onChange={() => setEleccion(m)} />
            {m === 'otro' ? 'Otro…' : m}
          </label>
        ))}
      </div>
      {eleccion === 'otro' && (
        <input className="mg-otro" autoFocus placeholder="¿Qué pasó?" maxLength={200} value={otro} onChange={(e) => setOtro(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && valido) onAceptar(motivo) }} />
      )}
    </Modal>
  )
}
const TIPOS = { proveedor: 'Proveedor', visita: 'Visita' }

/** Ventana para reconocer a la persona (foto grande): revisa si su ingreso o salida procede y solo entonces se
 *  registra. Un intento sin permiso no se guarda: si llegó tarde, caseta pide la aprobación del jefe (solicitud de
 *  ingreso por retardo) o lo deja entrar escribiendo por qué (se ve en su entrada del día). */
function ConfirmarEmpleado({ persona, tipo, onCerrar, onCambio, onSolicitar, onSalidaTarde, general }) {
  const [rev, setRev] = useState(null)   // revisión previa (no guarda nada)
  const [res, setRes] = useState(null)   // registro hecho
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [justificar, setJustificar] = useState(false)   // dejarlo entrar sin permiso, con el motivo de caseta
  const [motivo, setMotivo] = useState('')
  const verbo = tipo === 'entrada' ? 'Dar ingreso' : 'Registrar salida'
  useEffect(() => {
    api('/caseta/accesos/empleado/revisar', { method: 'POST', body: { tipo, usuario_id: persona.id } })
      .then((r) => { setRev(r); if (!r.con_permiso) vibrar(false) })
      .catch((e) => setError(e.message))
  }, [persona.id, tipo])

  async function registrar(extra) {
    setOcupado(true); setError('')
    try {
      const r = await api('/caseta/accesos/empleado', { method: 'POST',
        body: { tipo, usuario_id: persona.id, ...(justificar ? { justificacion: motivo.trim() } : {}), ...(extra || {}) } })
      setRes(r)
      vibrar(true)
      onCambio()
    } catch (e) { setError(e.message); vibrar(false) } finally { setOcupado(false) }
  }
  async function deshacer() {
    try { await api(`/caseta/movimientos/${res.id}`, { method: 'DELETE' }); onCambio(); onCerrar() } catch (e) { setError(e.message) }
  }
  const denegado = rev && !rev.con_permiso && !res
  const esperando = denegado && /esperando autorización/.test(rev.mensaje)
  const estado = res ? 'ok' : denegado ? 'no' : ''
  const info = res || rev
  // Sale después de su horario: caseta puede registrarlo como salida tarde
  const tarde = tipo === 'salida' && !!onSalidaTarde && !!persona.salida_hoy && minutosDespues(persona.salida_hoy) > 0
  return (
    <Modal titulo={res ? 'Registrado' : (tipo === 'entrada' ? 'Confirmar ingreso' : 'Confirmar salida')} onClose={onCerrar}
      pie={res ? (
        <>
          {!res.repetido && <button className="btn" onClick={deshacer}><Undo2 size={15} /> Deshacer</button>}
          {tarde && <button className="btn" onClick={() => { onCerrar(); onSalidaTarde(persona) }}><LogOut size={15} /> Registrar salida tarde</button>}
          <button className="btn btn-primary" onClick={onCerrar}>Listo</button>
        </>
      ) : denegado && justificar ? (
        <>
          <button className="btn" onClick={() => setJustificar(false)}>Regresar</button>
          <button className="btn btn-primary" onClick={() => registrar()} disabled={ocupado || motivo.trim().length < 5}>
            <ArrowDownLeft size={16} /> {ocupado ? 'Registrando…' : 'Dar ingreso'}
          </button>
        </>
      ) : denegado ? (
        <>
          <button className="btn" onClick={onCerrar}>Cerrar</button>
          {rev.puede_justificar && <button className="btn" onClick={() => setJustificar(true)}><PenLine size={15} /> Dejar entrar con motivo</button>}
          {tipo === 'entrada' && !esperando && general && <button className="btn btn-primary" disabled={ocupado} onClick={() => registrar({ motivo_general: general })}><CloudRain size={15} /> Entrar por motivo general</button>}
          {tipo === 'entrada' && !esperando && !general && <button className="btn btn-primary" onClick={() => { onCerrar(); onSolicitar(persona) }}><Send size={15} /> Pedir aprobación del jefe</button>}
        </>
      ) : (
        <>
          <button className="btn" onClick={onCerrar}>Cancelar</button>
          <button className="btn btn-primary" onClick={() => registrar()} disabled={ocupado || !rev}>
            {tipo === 'entrada' ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />} {ocupado ? 'Registrando…' : verbo}
          </button>
        </>
      )}>
      <div className={`confirmar-persona ${estado}`}>
        {res && <div className="escaneo-titulo"><CheckCircle2 size={24} /> {tipo === 'entrada' ? 'INGRESO REGISTRADO' : 'SALIDA REGISTRADA'}</div>}
        {denegado && <div className="escaneo-titulo"><XCircle size={24} /> {tipo === 'entrada' ? 'NO PUEDE INGRESAR' : 'NO PUEDE SALIR'}</div>}
        <Avatar usuario={{ id: persona.id, nombre: persona.nombre, tiene_foto: persona.tiene_foto }} tam={200} />
        <div className="confirmar-nombre">{persona.nombre}</div>
        {persona.entrada_hoy
          ? <div className="muted">Horario de hoy: {persona.entrada_hoy}–{persona.salida_hoy}</div>
          : <div className="muted">Sin turno asignado</div>}
        {info?.permiso && <div style={{ fontSize: 14, marginTop: 6 }}><b>{info.permiso.tipo_nombre}</b> · {info.permiso.hora_inicio}–{info.permiso.hora_fin}</div>}
        {!rev && !error && <div className="muted" style={{ marginTop: 8 }}>Revisando…</div>}
        {info && <p style={{ margin: '10px 0 0' }}>{info.mensaje || info.detalle}</p>}
        {!res && rev?.con_permiso && <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>Compara la foto con la persona antes de {tipo === 'entrada' ? 'darle ingreso' : 'registrar su salida'}.</p>}
        {denegado && !justificar && <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>No se registró {tipo === 'entrada' ? 'su ingreso' : 'su salida'}.</p>}
        {denegado && justificar && (
          <label className="campo" style={{ width: '100%', marginTop: 12, textAlign: 'left' }}>¿Por qué lo dejas entrar?
            <textarea rows={3} maxLength={500} autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)}
              placeholder="Por ejemplo: lo autorizó su jefe por teléfono" />
          </label>
        )}
        {res && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Registrado a las {res.hora}{res.repetido ? ' (ya se había registrado hace un momento)' : ''}</div>}
        {error && <div className="alerta error" style={{ marginTop: 10, textAlign: 'left' }}><XCircle size={16} /> {error}</div>}
      </div>
    </Modal>
  )
}

/** Empleado: escaneo de su QR o búsqueda por nombre; la confirmación es en una ventana con su foto. */
function Empleados({ tipo, onTipo, qr, onCambio, onSolicitar, onSalidaTarde, onRetardo }) {
  const [q, setQ] = useState('')
  const [lista, setLista] = useState([])
  const [persona, setPersona] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [fijo, setFijo] = useState(leerFijo)   // escáner fijo visible (se recuerda en este equipo)
  const [ultimo, setUltimo] = useState(null)   // resultado del último ingreso automático
  const [cambiar, setCambiar] = useState(null)   // retardo al que se le cambia el aprobador
  const [general, setGeneralEstado] = useState(leerGeneral)   // motivo general de llegada tarde activo hoy
  const setGeneral = (m) => { guardarGeneral(m); setGeneralEstado(m) }
  const [eligeGeneral, setEligeGeneral] = useState(false)   // ventana para elegir el motivo general
  const enCurso = useRef(false)
  useEffect(() => { setPersona(null); setError(''); setUltimo(null) }, [tipo])
  const alternarFijo = () => setFijo((v) => { guardarFijo(!v); return !v })
  // App de caseta con el escáner fijo: la pantalla no se desplaza; solo las listas, dentro de su recuadro
  const pantallaFija = MODO_CASETA && qr   // el lugar del escáner no cambia aunque esté desactivado
  useEffect(() => {
    if (!pantallaFija) return undefined
    const h = document.documentElement
    h.classList.add('pantalla-fija')
    window.scrollTo(0, 0)
    return () => h.classList.remove('pantalla-fija')
  }, [pantallaFija])
  // Con la pantalla fija, el resultado del último QR se quita solo para dejar lugar a la lista
  useEffect(() => {
    if (!pantallaFija || !ultimo || ultimo.estado === 'no') return undefined
    const t = setTimeout(() => setUltimo(null), 8000)
    return () => clearTimeout(t)
  }, [pantallaFija, ultimo])
  // Captura manual: con escáner, un número es la nómina (se registra como si leyera su QR); texto, busca por nombre
  const esNomina = qr && /^\d+$/.test(q.trim())
  useEffect(() => {
    if (!q.trim()) { setLista([]); return undefined }
    // Por nómina: la persona con ese número exacto (igual que si leyera su QR); por texto: búsqueda por nombre
    const buscar = esNomina
      ? () => api('/caseta/persona-qr', { query: { codigo: q.trim() } })
        .then((p) => api('/caseta/empleados', { query: { usuario_id: p.usuario_id } }))
      : () => api('/caseta/empleados', { query: { q, limite: 8 } })
    const t = setTimeout(() => buscar().then(setLista).catch(() => setLista([])), 250)
    return () => clearTimeout(t)
  }, [q])

  // El QR solo identifica a la persona; el registro se confirma en la ventana
  async function porQr(codigo) {
    setOcupado(true); setError('')
    try {
      const p = await api('/caseta/persona-qr', { query: { codigo } })
      const l = await api('/caseta/empleados', { query: { usuario_id: p.usuario_id } })
      setPersona(l.find((x) => x.id === p.usuario_id) || { id: p.usuario_id, nombre: p.nombre, tiene_foto: p.tiene_foto })
    } catch (e) { setError(e.message); vibrar(false) } finally { setOcupado(false) }
  }
  /** Ingreso por QR sin ventanas: a tiempo se registra; si llegó tarde, la solicitud de ingreso se envía sola a su
   *  jefe inmediato (o a GH si no tiene) y queda en naranja en «Ingresos de hoy» hasta que la autoricen. */
  async function ingresoAutomatico(codigo) {
    if (enCurso.current) return
    enCurso.current = true
    setOcupado(true); setError('')
    let quien = null
    try {
      const p = await api('/caseta/persona-qr', { query: { codigo } })
      quien = { id: p.usuario_id, nombre: p.nombre, tiene_foto: p.tiene_foto, numero_empleado: p.numero_empleado }
      const rev = await api('/caseta/accesos/empleado/revisar', { method: 'POST', body: { tipo: 'entrada', usuario_id: quien.id } })
      if (rev.con_permiso) {
        const r = await api('/caseta/accesos/empleado', { method: 'POST', body: { tipo: 'entrada', usuario_id: quien.id } })
        setUltimo({ estado: 'ok', persona: quien, mensaje: r.mensaje, hora: r.hora, repetido: r.repetido })
        vibrar(true)
        onCambio()
      } else if (/esperando autorización/.test(rev.mensaje)) {
        setUltimo({ estado: 'tarde', persona: quien, mensaje: rev.mensaje })
        vibrarTarde()
      } else if (/ingreso por retardo/.test(rev.mensaje) && general) {
        // Motivo general activo: entra sin retardo y sin pedir nada al jefe
        const r = await api('/caseta/accesos/empleado', { method: 'POST', body: { tipo: 'entrada', usuario_id: quien.id, motivo_general: general } })
        setUltimo({ estado: 'general', persona: quien, mensaje: r.mensaje, hora: r.hora, repetido: r.repetido })
        vibrar(true)
        onCambio()
      } else if (/ingreso por retardo/.test(rev.mensaje)) {
        const r = await api('/caseta/retardos', { method: 'POST', body: { usuario_id: quien.id } })
        const a = r.va_a_gh ? `GH (${r.aprobador_nombre || 'Gestión Humana'})` : r.aprobador_nombre
        setUltimo({ estado: 'tarde', persona: quien, hora: r.hora_fin, retardo: r,
          mensaje: `Llegó tarde (entrada ${r.hora_inicio}). Se pidió su ingreso a ${a}; espera la autorización.` })
        vibrarTarde()
        onRetardo?.()
      } else {
        setUltimo({ estado: 'no', persona: quien, mensaje: rev.mensaje })
        vibrar(false)
      }
    } catch (e) {
      setUltimo({ estado: 'no', persona: quien, mensaje: e.message })
      vibrar(false)
    } finally {
      enCurso.current = false
      setOcupado(false)
    }
  }
  const leido = tipo === 'entrada' ? ingresoAutomatico : porQr
  const elegir = (e) => { setPersona(e); setQ(''); setLista([]); setError('') }
  return (
    <div className="card accesos-empleados">
      <div className={`acc-fila${qr && fijo ? ' con-escaner' : ''}`}>
        {qr && (fijo ? <EscanerFijo onCodigo={leido} pausado={ocupado || !!persona || eligeGeneral} onToque={alternarFijo} /> : (
          <button type="button" className="escaner-fijo apagado" onClick={alternarFijo} title="Activar el escáner">
            <CameraOff size={28} /><span>Escáner desactivado</span><small>Toca para activarlo</small>
          </button>
        ))}
        <div className="acc-controles">
          <div className={`segmentado acc-modo ${tipo}`} role="radiogroup" aria-label="Qué se registra">
            <button type="button" role="radio" aria-checked={tipo === 'entrada'} className={tipo === 'entrada' ? 'activo' : ''}
              onClick={() => onTipo('entrada')}><ArrowDownLeft size={16} /> Ingreso</button>
            <button type="button" role="radio" aria-checked={tipo === 'salida'} className={tipo === 'salida' ? 'activo' : ''}
              onClick={() => onTipo('salida')}><ArrowUpRight size={16} /> Salida</button>
          </div>
          {tipo === 'entrada' && (
            <label className={`acc-check${general ? ' general' : ''}`} title="Quien llegue tarde entra sin retardo y sin solicitud al jefe (solo hoy)">
              <input type="checkbox" checked={!!general}
                onChange={(e) => { if (e.target.checked) setEligeGeneral(true); else setGeneral('') }} />
              <CloudRain size={16} />
              <span><b className="txt-largo">Llegada tarde por motivo general</b><b className="txt-corto">Motivo general</b></span>
            </label>
          )}
          {tipo === 'entrada' && general && (
            <button type="button" className="acc-motivo" onClick={() => setEligeGeneral(true)} title={`${general} · toca para cambiarlo`}>
              <b>{general}</b>
            </button>
          )}
        </div>
      </div>
      {eligeGeneral && <MotivoGeneralModal valor={general}
        onAceptar={(m) => { setGeneral(m); setEligeGeneral(false) }} onCancelar={() => setEligeGeneral(false)} />}
      <div className="acc-buscador">
      <form className="acc-manual" onSubmit={(e) => {
        e.preventDefault()
        if (esNomina) { leido(q.trim()); setQ('') } else if (lista.length === 1) elegir(lista[0])
      }}>
        <div className="bp-input"><Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} inputMode="search"
            placeholder={qr ? 'Nómina (p. ej. 0183) o nombre' : 'Buscar por nombre o apellido'} />
        </div>
        {qr && <button className="btn btn-primary" disabled={!esNomina || ocupado}>Registrar</button>}
      </form>
        {lista.length > 0 && (
          <div className="caseta-lista acc-resultados">
            {lista.map((e) => (
              <button key={e.id} className="caseta-item compacto" style={{ textAlign: 'left', cursor: 'pointer', width: '100%' }} onClick={() => elegir(e)}>
                <Avatar usuario={{ id: e.id, nombre: e.nombre, tiene_foto: e.tiene_foto }} tam={36} />
                <span style={{ flex: 1, minWidth: 0 }}><b>{e.nombre}</b>
                  {e.entrada_hoy && <span className="muted" style={{ fontSize: 12 }}> · hoy {e.entrada_hoy}–{e.salida_hoy}</span>}</span>
                {tipo === 'entrada' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
              </button>
            ))}
          </div>
        )}
      </div>
      {ultimo && <UltimoIngreso u={ultimo} onCerrar={() => setUltimo(null)}
        onCambiarAprobador={ultimo.retardo && ultimo.estado === 'tarde' ? () => setCambiar(ultimo.retardo) : null} onOpciones={ultimo.persona && ultimo.estado === 'no' ? () => { setPersona(ultimo.persona); setUltimo(null) } : null} />}
      {error && <div className="alerta error" style={{ marginTop: 10 }}><XCircle size={16} /> {error}</div>}
      {cambiar && <CambiarAprobador retardo={cambiar} onCerrar={() => setCambiar(null)}
        onHecho={(r) => { setCambiar(null); setUltimo((u) => (u && u.retardo?.id === r.id ? { ...u, retardo: r,
          mensaje: `Llegó tarde (entrada ${r.hora_inicio}). Se pidió su ingreso a ${r.aprobador_nombre}; espera la autorización.` } : u)); onRetardo?.() }} />}
      {persona && <ConfirmarEmpleado key={`${persona.id}-${tipo}`} persona={persona} tipo={tipo} onCerrar={() => setPersona(null)}
        onCambio={onCambio} onSolicitar={onSolicitar} onSalidaTarde={onSalidaTarde} general={tipo === 'entrada' ? general : ''} />}
    </div>
  )
}

const TITULOS = { ok: 'INGRESO REGISTRADO', general: 'INGRESO · MOTIVO GENERAL', tarde: 'LLEGÓ TARDE · ESPERANDO AUTORIZACIÓN', no: 'NO PUEDE INGRESAR' }

/** Tarjeta del último QR leído: foto grande para reconocer a la persona y el resultado en su color. */
function UltimoIngreso({ u, onCerrar, onOpciones, onCambiarAprobador }) {
  return (
    <div className={`ingreso-ultimo ${u.estado}`} role="status">
      {u.persona && <Avatar usuario={{ id: u.persona.id, nombre: u.persona.nombre, tiene_foto: u.persona.tiene_foto }} tam={84} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="escaneo-titulo">{u.estado === 'ok' ? <CheckCircle2 size={20} /> : u.estado === 'general' ? <CloudRain size={20} /> : u.estado === 'tarde' ? <Hourglass size={20} /> : <XCircle size={20} />} {TITULOS[u.estado]}</div>
        {u.persona && <div className="caseta-nombre">{u.persona.nombre}</div>}
        <div style={{ fontSize: 13, marginTop: 2 }}>{u.mensaje}</div>
        {u.hora && <div className="muted" style={{ fontSize: 12 }}>{u.repetido ? 'Ya se había registrado a las' : 'A las'} {u.hora}</div>}
        {onOpciones && <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={onOpciones}><PenLine size={14} /> Ver opciones</button>}
        {onCambiarAprobador && <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={onCambiarAprobador}><UserCog size={14} /> Cambiar aprobador</button>}
      </div>
      <button className="icon-btn plain" title="Cerrar" onClick={onCerrar}><X size={16} /></button>
    </div>
  )
}

/** No está su jefe directo: elegir a otro jefe o a GH para que autorice el ingreso (se le avisa por correo y Teams). */
function CambiarAprobador({ retardo, onCerrar, onHecho }) {
  const [lista, setLista] = useState(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    api('/caseta/aprobadores', { query: { usuario_id: retardo.usuario_id } }).then(setLista).catch((e) => setError(e.message))
  }, [retardo.usuario_id])
  const norm = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const buscando = q.trim().length >= 2   // no se muestra la lista de jefes: solo quien coincide con lo escrito
  const visibles = buscando ? (lista || []).filter((a) => norm(`${a.nombre} ${a.puesto || ''} ${a.etiqueta}`).includes(norm(q.trim()))) : []
  async function elegir(a) {
    setOcupado(true); setError('')
    try {
      onHecho(await api(`/caseta/retardos/${retardo.id}/aprobador`, { method: 'POST', body: { aprobador_id: a.id } }))
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  return (
    <Modal titulo="¿Quién autoriza el ingreso?" onClose={onCerrar}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Ingreso de <b>{retardo.nombre}</b>. Ahora lo autoriza <b>{retardo.aprobador_nombre || 'GH'}</b>. Elige a otra persona si no está;
        se le avisa por correo y Teams, y la solicitud anterior deja de servir.
      </p>
      <div className="bp-input" style={{ marginBottom: 8 }}><Search size={16} />
        <input autoFocus placeholder="Escribe el nombre de quien autoriza o «GH»" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && <div className="alerta error" style={{ marginBottom: 8 }}>{error}</div>}
      {!lista && !error && <div className="muted">Cargando…</div>}
      <div className="caseta-lista aprobadores-lista">
        {visibles.map((a) => (
          <button key={a.id} type="button" className={`caseta-item compacto aprobador-opcion${a.id === retardo.aprobador_id ? ' actual' : ''}`}
            disabled={ocupado || a.id === retardo.aprobador_id} onClick={() => elegir(a)}>
            <Avatar usuario={{ id: a.id, nombre: a.nombre }} tam={30} />
            <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
              <div><b>{a.nombre}</b> <span className={`pill aprobador-${a.etiqueta === 'GH' ? 'gh' : a.etiqueta === 'Jefe directo' ? 'directo' : 'jefe'}`}>{a.etiqueta}</span></div>
              <div className="muted" style={{ fontSize: 12 }}>{a.id === retardo.aprobador_id ? 'Aprobador actual' : a.puesto || ''}{!a.con_correo ? ' · sin correo: lo verá en SIP-O' : ''}</div>
            </div>
          </button>
        ))}
        {lista && !buscando && <div className="muted" style={{ padding: 8 }}>Escribe al menos 2 letras para buscar.</div>}
        {lista && buscando && !visibles.length && <div className="muted" style={{ padding: 8 }}>Nadie coincide con la búsqueda.</div>}
      </div>
    </Modal>
  )
}

/** Ingresos de hoy: verde a tiempo; naranja a destiempo (esperando a su jefe o con permiso de caseta); al autorizarse
 *  el retardo cambia a verde con una animación. */
/** Registros de hoy: ingresos (a tiempo, retardos, motivo general, denegados) y salidas en una sola lista. */
function RegistrosHoy({ version, retardos, aprobados, onRetardo }) {
  const [movs, setMovs] = useState([])
  const [cambiar, setCambiar] = useState(null)
  const cargar = () => api('/caseta/movimientos', { query: { clase: 'persona' } }).then(setMovs).catch(() => {})
  useEffect(() => { cargar() }, [version])
  const deRetardo = new Map()
  movs.forEach((m) => { if (m.tipo === 'entrada' && m.permiso?.id) deRetardo.set(m.permiso.id, m) })
  const filas = []
  for (const r of retardos) {
    if (r.estado === 'cancelado') continue
    const m = deRetardo.get(r.id)
    const quien = r.va_a_gh ? `GH (${r.aprobador_nombre || 'Gestión Humana'})` : r.aprobador_nombre
    filas.push({
      clave: `r${r.id}`, hora: r.hora_fin, persona: { id: r.usuario_id, nombre: r.nombre, tiene_foto: r.tiene_foto },
      estado: r.estado === 'validado' ? 'ok' : r.estado === 'rechazado' ? 'no' : 'tarde', anim: aprobados.has(r.id),
      retardo: r.estado === 'solicitado' ? r : null,
      texto: r.estado === 'validado' ? `Retardo autorizado por ${r.autorizo || 'su jefe'} (entrada ${r.hora_inicio})${m ? ` · ingresó ${m.hora}` : ''}`
        : r.estado === 'rechazado' ? `Acceso denegado por ${r.autorizo || 'su jefe'}${r.motivo_rechazo ? `: ${r.motivo_rechazo}` : ''}`
          : `Llegó tarde (entrada ${r.hora_inicio}) · esperando a ${quien || 'su jefe'} · toca para cambiar quién autoriza`,
    })
  }
  for (const m of movs) {
    if (m.tipo === 'salida' || !m.con_permiso) {   // salidas y registros sin permiso
      if (m.tipo === 'entrada' && m.permiso?.id && retardos.some((r) => r.id === m.permiso.id)) continue
      filas.push({ clave: `m${m.id}`, hora: m.hora, salida: m.tipo === 'salida',
        persona: m.persona ? { id: m.persona.usuario_id, nombre: m.persona.nombre, tiene_foto: m.persona.tiene_foto } : null,
        estado: !m.con_permiso ? 'no' : 'salida', texto: m.detalle || (m.tipo === 'salida' ? 'Salida' : 'Entrada') })
      continue
    }
    if (m.permiso?.id && retardos.some((r) => r.id === m.permiso.id)) continue
    const porCaseta = /sin permiso autorizado por caseta/i.test(m.detalle || '')
    filas.push({ clave: `m${m.id}`, hora: m.hora, persona: m.persona ? { id: m.persona.usuario_id, nombre: m.persona.nombre, tiene_foto: m.persona.tiene_foto } : null,
      estado: m.motivo_general ? 'general' : porCaseta ? 'tarde' : 'ok', texto: m.motivo_general ? `Motivo general: ${m.motivo_general} · sin retardo` : m.detalle })
  }
  filas.sort((a, b) => (b.hora || '').localeCompare(a.hora || ''))
  const cuenta = (e) => filas.filter((f) => f.estado === e).length
  return (
    <div className="card registros-hoy" style={{ marginTop: 12 }}>
      <div className="fila registros-cab" style={{ marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
        <b>Registros de hoy</b>
        <span className="ingreso-cuenta ok">{cuenta('ok')} a tiempo / autorizados</span>
        {cuenta('general') > 0 && <span className="ingreso-cuenta general">{cuenta('general')} por motivo general</span>}
        {cuenta('tarde') > 0 && <span className="ingreso-cuenta tarde">{cuenta('tarde')} a destiempo</span>}
        {cuenta('no') > 0 && <span className="ingreso-cuenta no">{cuenta('no')} sin permiso</span>}
        {cuenta('salida') > 0 && <span className="ingreso-cuenta salida">{cuenta('salida')} salida{cuenta('salida') === 1 ? '' : 's'}</span>}
        <div className="espacio" />
        <button className="btn btn-sm" onClick={cargar}><Clock size={14} /> Actualizar</button>
      </div>
      {!filas.length && <div className="muted" style={{ padding: 12, textAlign: 'center' }}>Todavía no hay ingresos ni salidas registrados hoy.</div>}
      <div className="caseta-lista registros-lista">
        {filas.map((f) => (
          <div key={f.clave} className={`caseta-item compacto ingreso-fila ${f.estado}${f.anim ? ' recien-aprobado' : ''}${f.retardo ? ' tocable' : ''}`}
            {...(f.retardo ? { role: 'button', tabIndex: 0, title: 'Toca para elegir quién autoriza el ingreso', onClick: () => setCambiar(f.retardo),
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCambiar(f.retardo) } } } : {})}>
            <Avatar usuario={{ id: f.persona?.id, nombre: f.persona?.nombre || '?', tiene_foto: f.persona?.tiene_foto }} tam={32} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div><b>{f.hora}</b> · {f.persona?.nombre || (f.salida ? 'Salida' : 'Ingreso')}</div>
              <div className="muted" style={{ fontSize: 12 }}>{f.texto}</div>
            </div>
            {f.estado === 'ok' ? <CheckCircle2 size={18} /> : f.estado === 'salida' ? <ArrowUpRight size={18} /> : f.estado === 'general' ? <CloudRain size={18} /> : f.estado === 'tarde' ? <Hourglass size={18} /> : <XCircle size={18} />}
          </div>
        ))}
      </div>
      {cambiar && <CambiarAprobador retardo={cambiar} onCerrar={() => setCambiar(null)} onHecho={() => { setCambiar(null); onRetardo?.() }} />}
    </div>
  )
}

/** Ventana flotante para registrar el ingreso de un proveedor o una visita: empresa, motivo y nombres. */
function NuevaVisita({ onListo, onClose }) {
  const { user } = useAuth()
  const [f, setF] = useState({ tipo: 'proveedor', empresa: '', motivo: '', visita_a: '', personas: [''] })
  const [empresas, setEmpresas] = useState([])
  const [visitados, setVisitados] = useState([])
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => api('/caseta/visitas/empresas', { query: { q: f.empresa } }).then(setEmpresas).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [f.empresa])
  // A quién visitan: empleados de la sede por nombre y lo escrito en visitas anteriores
  useEffect(() => {
    const t = setTimeout(() => api('/caseta/visitas/visitados', { query: { q: f.visita_a } }).then(setVisitados).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [f.visita_a])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const setPersona = (i, v) => setF({ ...f, personas: f.personas.map((p, j) => (j === i ? v : p)) })
  const nombres = f.personas.map((p) => p.trim()).filter(Boolean)
  const listo = nombres.length && f.empresa.trim().length >= 2 && f.motivo.trim().length >= 3

  async function guardar(e) {
    e?.preventDefault()
    if (!listo) return
    setOcupado(true); setError('')
    try {
      const v = await api('/caseta/visitas', { method: 'POST', body: { ...f, visita_a: f.visita_a || null, personas: nombres } })
      vibrar(true)
      onListo(`Ingreso registrado: ${v.empresa} · ${v.total} persona${v.total === 1 ? '' : 's'}.`)
    } catch (err) { setError(err.message); vibrar(false) } finally { setOcupado(false) }
  }
  return (
    <Modal titulo="Registrar proveedor o visita" onClose={onClose} ancho
      pie={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" onClick={guardar} disabled={ocupado || !listo}>
          <UserPlus size={16} /> Dar ingreso a {nombres.length || ''} persona{nombres.length === 1 ? '' : 's'}
        </button>
      </>}>
      <form onSubmit={guardar}>
        <div className="segmentado" style={{ marginBottom: 10 }}>
          {Object.entries(TIPOS).map(([k, t]) => <button type="button" key={k} className={f.tipo === k ? 'activo' : ''} onClick={() => setF({ ...f, tipo: k })}>{t}</button>)}
        </div>
        <div className="visita-grid">
          <label className="campo">Empresa
            <input value={f.empresa} onChange={set('empresa')} list="empresas-caseta" autoComplete="off" required minLength={2} maxLength={150} placeholder="Nombre de la empresa" autoFocus />
            <datalist id="empresas-caseta">{empresas.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <label className="campo">Motivo de la visita
            <input value={f.motivo} onChange={set('motivo')} required minLength={3} maxLength={300} placeholder="Entrega, mantenimiento, junta…" />
          </label>
          <label className="campo">A quién visitan (opcional)
            <input value={f.visita_a} onChange={set('visita_a')} maxLength={150} placeholder="Escribe el nombre o el área" list="visitados-caseta" autoComplete="off" />
            <datalist id="visitados-caseta">{visitados.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
        </div>
        <span className="campo" style={{ marginTop: 10 }}>Personas que ingresan</span>
        {f.personas.map((p, i) => (
          <div key={i} className="fila" style={{ gap: 6, marginTop: 6, flexWrap: 'nowrap' }}>
            <input style={{ flex: 1 }} value={p} onChange={(e) => setPersona(i, e.target.value)} placeholder={`Nombre completo de la persona ${i + 1}`} maxLength={150}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (p.trim()) setF({ ...f, personas: [...f.personas, ''] }) } }} />
            {f.personas.length > 1 && <button type="button" className="icon-btn plain" title="Quitar" onClick={() => setF({ ...f, personas: f.personas.filter((_, j) => j !== i) })}><X size={14} /></button>}
          </div>
        ))}
        <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => setF({ ...f, personas: [...f.personas, ''] })}><Plus size={14} /> Agregar persona</button>
        <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>Da ingreso: <b>{user?.display_name || '—'}</b></div>
        {error && <div className="alerta error" style={{ marginTop: 10 }}>{error}</div>}
      </form>
    </Modal>
  )
}

/** Ventana flotante de un grupo de proveedor o visita: elegir quiénes salen (o regresan). */
function GrupoVisita({ v, modo, onListo, onClose }) {
  const candidatos = v.personas.filter((p) => (modo === 'salida' ? p.dentro : !p.dentro && !p.definitiva))
  const [sel, setSel] = useState(() => new Set())
  const [nuevo, setNuevo] = useState('')
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const alternar = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const todos = candidatos.length > 0 && candidatos.every((p) => sel.has(p.id))

  // accion: 'salida' (regresan después), 'definitiva' (ya no regresan), 'entrada' o 'no-regresan'
  async function enviar(accion) {
    const nuevos = accion === 'entrada' && nuevo.trim() ? [nuevo.trim()] : []
    const ruta = accion === 'definitiva' ? 'salida' : accion
    setOcupado(true); setError('')
    try {
      const r = await api(`/caseta/visitas/${v.id}/${ruta}`, { method: 'POST', body: { persona_ids: [...sel], nuevos, definitiva: accion === 'definitiva' } })
      vibrar(true)
      const n = sel.size + nuevos.length
      const pl = n === 1 ? '' : 's'
      onListo(accion === 'entrada' ? `${v.empresa}: ingresan ${n} persona${pl}.`
        : accion === 'no-regresan' ? `${v.empresa}: ${n} persona${pl} ya no regresa${n === 1 ? '' : 'n'}.`
          : `${v.empresa}: salen ${n} persona${pl}${accion === 'definitiva' ? ' (salida definitiva)' : ''}${r.dentro ? ` · quedan ${r.dentro} dentro` : ' · ya no queda nadie dentro'}.`)
    } catch (e) { setError(e.message); vibrar(false) } finally { setOcupado(false) }
  }
  const n = sel.size + (modo === 'entrada' && nuevo.trim() ? 1 : 0)
  return (
    <Modal titulo={`${modo === 'salida' ? 'Salida' : 'Regreso'} · ${v.empresa}`} onClose={onClose}
      pie={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        {modo === 'salida' ? (
          <>
            <button className="btn" onClick={() => enviar('salida')} disabled={ocupado || !n} title="Salen por un rato y van a regresar">
              <ArrowUpRight size={16} /> Salida temporal{n ? ` (${n})` : ''}</button>
            <button className="btn btn-primary" onClick={() => enviar('definitiva')} disabled={ocupado || !n} title="Ya no regresan">
              <ArrowUpRight size={16} /> Salida definitiva{n ? ` (${n})` : ''}</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => enviar('no-regresan')} disabled={ocupado || !sel.size} title="Ya no van a regresar: dejan de aparecer aquí">
              Ya no regresan{sel.size ? ` (${sel.size})` : ''}</button>
            <button className="btn btn-primary" onClick={() => enviar('entrada')} disabled={ocupado || !n}>
              <ArrowDownLeft size={16} /> Dar ingreso{n ? ` (${n})` : ''}</button>
          </>
        )}
      </>}>
      <div className="fila" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className={`pill ${v.tipo === 'proveedor' ? 'solicitado' : 'consulta'}`}>{TIPOS[v.tipo]}</span>
        <span className="muted" style={{ fontSize: 12 }}>{v.dentro} de {v.total} dentro</span>
      </div>
      <div className="muted" style={{ fontSize: 12, margin: '4px 0 10px' }}>
        {v.motivo}{v.visita_a ? ` · visita a ${v.visita_a}` : ''} · ingresó {v.fecha === new Date().toLocaleDateString('en-CA') ? '' : `${v.fecha} `}{v.hora}{v.registrado_por ? ` · le dio ingreso ${v.registrado_por}` : ''}
      </div>
      <b style={{ fontSize: 13 }}>{modo === 'salida' ? '¿Quiénes salen?' : '¿Quiénes regresan?'}</b>
      {candidatos.length > 1 && (
        <label className="checkbox visita-persona" style={{ borderBottom: '1px solid var(--border, #d9dee7)' }}>
          <input type="checkbox" checked={todos} onChange={() => setSel(todos ? new Set() : new Set(candidatos.map((p) => p.id)))} /> <i>Todas ({candidatos.length})</i>
        </label>
      )}
      {candidatos.map((p) => (
        <label key={p.id} className="checkbox visita-persona">
          <input type="checkbox" checked={sel.has(p.id)} onChange={() => alternar(p.id)} /> {p.nombre}
          {p.ultimo && <span className="muted" style={{ fontSize: 11 }}> · {p.ultimo.tipo === 'salida' ? 'salió' : 'entró'} {p.ultimo.hora}</span>}
        </label>
      ))}
      {!candidatos.length && <div className="muted" style={{ padding: 6 }}>{modo === 'salida' ? 'No queda nadie dentro.' : 'No hay personas fuera.'}</div>}
      {modo === 'salida' && (
        <div className="muted" style={{ fontSize: 12, marginTop: 8 }}><b>Temporal:</b> salen un rato y aparecerán en «Regresan». <b>Definitiva:</b> ya no regresan.</div>
      )}
      {modo === 'salida' && v.personas.some((p) => !p.dentro) && (
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>Ya fuera: {v.personas.filter((p) => !p.dentro).map((p) => p.nombre).join(', ')}</div>
      )}
      {modo === 'entrada' && (
        <input style={{ width: '100%', marginTop: 10 }} value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Sumar a otra persona de esta empresa (opcional)" maxLength={150} />
      )}
      {error && <div className="alerta error" style={{ marginTop: 10 }}>{error}</div>}
    </Modal>
  )
}

/** Lista breve de empresas; cada una abre su ventana para registrar la salida o el regreso. */
function ListaVisitas({ grupos, modo, onElegir }) {
  return (
    <div className="caseta-lista" style={{ marginTop: 8 }}>
      {grupos.map((v) => (
        <div key={v.id} className="caseta-item compacto">
          <Building2 size={20} />
          <span style={{ flex: 1, minWidth: 0 }}><b>{v.empresa}</b>
            <span className="muted" style={{ fontSize: 12 }}> · {modo === 'salida' ? `${v.dentro} de ${v.total} dentro` : `${v.regresan} fuera`} · desde {v.hora}</span></span>
          <button className="btn btn-sm btn-primary" onClick={() => onElegir(v)}>
            {modo === 'salida' ? <><ArrowUpRight size={14} /> Salida</> : <><ArrowDownLeft size={14} /> Regresan</>}
          </button>
        </div>
      ))}
    </div>
  )
}

/** Proveedores y visitas: botón para registrar un ingreso y empresas para salidas o regresos (en ventanas flotantes). */
function Visitas({ modo, lista, onCambio }) {
  const [nueva, setNueva] = useState(false)
  const [grupo, setGrupo] = useState(null)
  const [aviso, setAviso] = useState('')
  const grupos = modo === 'salida' ? lista.filter((v) => v.vigente && v.dentro > 0) : lista.filter((v) => v.regresan > 0)
  useEffect(() => { setAviso('') }, [modo])
  const listo = (t) => { setNueva(false); setGrupo(null); setAviso(t); onCambio() }
  return (
    <div className="card visitas-card" style={{ marginTop: 12 }}>
      <div className="fila" style={{ gap: 8, flexWrap: 'wrap' }}>
        <h3 className="fila" style={{ gap: 8, margin: 0 }}><Building2 size={18} /> Proveedores y visitas</h3>
        <div className="espacio" />
        {modo === 'entrada' && <button className="btn btn-primary" onClick={() => { setAviso(''); setNueva(true) }}><UserPlus size={16} /> Registrar proveedor o visita</button>}
      </div>
      {modo === 'salida' && !grupos.length && <div className="muted" style={{ padding: '10px 0 0' }}>No hay proveedores ni visitas dentro de planta.</div>}
      {modo === 'entrada' && grupos.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>Regresan a planta (salieron en las últimas 24 h):</div>}
      {grupos.length > 0 && <ListaVisitas grupos={grupos} modo={modo} onElegir={(v) => { setAviso(''); setGrupo(v) }} />}
      {aviso && <div className="alerta ok" style={{ marginTop: 10 }}>{aviso}</div>}
      {nueva && <NuevaVisita onListo={listo} onClose={() => setNueva(false)} />}
      {grupo && <GrupoVisita v={grupo} modo={modo} onListo={listo} onClose={() => setGrupo(null)} />}
    </div>
  )
}

/** Pestaña Accesos de Caseta: ingresos y salidas de empleados, proveedores y visitas (el conteo va en la barra). */
export default function CasetaAccesos({ qr, onSolicitar, onSalidaTarde, retardos = [], aprobados = new Set(), versionExterna = 0, onRetardo, permisosHoy = null }) {
  const [modo, setModo] = useState('entrada')
  const [lista, setLista] = useState('registros')   // con permisosHoy (app de caseta): qué se ve debajo del escáner
  const [version, setVersion] = useState(0)
  const [visitas, setVisitas] = useState([])
  const cargar = () => api('/caseta/visitas').then(setVisitas).catch(() => {})
  useEffect(() => {
    if (!CASETA_VISITAS) return undefined
    cargar()
    const t = setInterval(cargar, 30000)
    return () => clearInterval(t)
  }, [version])
  useEffect(() => { if (versionExterna) setVersion((v) => v + 1) }, [versionExterna])
  const cambio = () => { setVersion((v) => v + 1); avisarCambioAccesos() }
  return (
    <>
      <Empleados tipo={modo} onTipo={setModo} qr={qr} onCambio={cambio} onSolicitar={onSolicitar} onSalidaTarde={onSalidaTarde} onRetardo={onRetardo} />
      {permisosHoy && (
        <div className="segmentado acc-vista" role="tablist" aria-label="Qué se muestra">
          <button type="button" role="tab" aria-selected={lista === 'registros'} className={lista === 'registros' ? 'activo' : ''}
            onClick={() => setLista('registros')}><ClipboardList size={15} /> Registros de hoy</button>
          <button type="button" role="tab" aria-selected={lista === 'permisos'} className={lista === 'permisos' ? 'activo' : ''}
            onClick={() => setLista('permisos')}><CalendarCheck size={15} /> Permisos de hoy</button>
        </div>
      )}
      <div className="accesos-desplazable">
        {permisosHoy && lista === 'permisos' ? permisosHoy
          : <RegistrosHoy version={version} retardos={retardos} aprobados={aprobados} onRetardo={onRetardo} />}
        {CASETA_VISITAS && <Visitas modo={modo} lista={visitas} onCambio={cambio} />}
      </div>
    </>
  )
}
