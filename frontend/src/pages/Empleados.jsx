import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Briefcase, CalendarDays, Cloud, Copy, Download, FileSpreadsheet, IdCard, KeyRound, Pencil, Plus, QrCode, Scale, Search, ShieldCheck, UserPlus, UserRound, UserX } from 'lucide-react'
import { api, sedeActiva } from '../api'
import Avatar from '../components/Avatar'
import Modal from '../components/Modal'
import ImportarEmpleados from '../components/ImportarEmpleados'
import QrEmpleado from '../components/QrEmpleado'
import TarjetasEmpleados from '../components/TarjetasEmpleados'
import { ROLES, SALIDAS_EQUIPO, esSuperAdmin, fmtFecha, num } from '../utils'
import { useAuth } from '../auth'

const VACIO = {
  numero_empleado: '', nombre: '', sede_id: '', sedes_admin: [], tipo_jornada_id: '', email: '', email_personal: '', rol: 'oficina', fecha_ingreso: '', fecha_nacimiento: '', puesto: '', departamento: '',
  turno_id: '', grupo_id: '', jefe_id: '', es_jefe: false, puede_consultas: false, puede_ti: false, activo: true, password: '', microsoft_oid: '', dias_disponibles: '',
  direccion: '', telefono: '', contacto_nombre: '', contacto_telefono: '',
}

export default function Empleados() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const soySuper = esSuperAdmin(user)
  const variasSedes = (user.sedes || []).length > 1
  const [lista, setLista] = useState([])
  const [turnos, setTurnos] = useState([])
  const [grupos, setGrupos] = useState([])
  const [filtros, setFiltros] = useState({ q: '', rol: '', grupo_id: '' })
  const [editar, setEditar] = useState(null)
  const [saldos, setSaldos] = useState(null)
  const [qr, setQr] = useState(null)  // gafete con QR para caseta
  const [qrSede, setQrSede] = useState(false)  // la sede usa el QR en caseta
  useEffect(() => { api('/politica').then((p) => setQrSede(!!p.caseta_qr)).catch(() => {}) }, [])
  const [temporal, setTemporal] = useState(null) // usuario con contraseña temporal recién generada
  const [importar, setImportar] = useState(false)
  const [sel, setSel] = useState(() => new Set())  // empleados elegidos (tarjetas y restablecer contraseña)
  const [masivo, setMasivo] = useState(false)
  const [tarjetas, setTarjetas] = useState(false)  // imprimir tarjetas (gafetes) con foto y QR

  async function restablecer(u) {
    if (!window.confirm(`¿Generar una nueva contraseña temporal para ${u.nombre}? La actual dejará de funcionar y se cerrarán sus sesiones.`)) return
    try {
      setTemporal(await api(`/usuarios/${u.id}/password-temporal`, { method: 'POST' }))
      cargar()
    } catch (e) {
      alert(e.message)
    }
  }
  const [estado, setEstado] = useState({})  // qué está configurado de Microsoft (sin credenciales)

  const cargar = () => api('/usuarios', { query: filtros }).then(setLista).catch((e) => alert(e.message))
  useEffect(() => { cargar() }, [filtros])
  useEffect(() => {
    api('/turnos').then(setTurnos)
    api('/grupos').then(setGrupos)
    api('/health').then(setEstado).catch(() => {})
  }, [])

  async function desactivar(u) {
    if (!window.confirm(`¿Desactivar a ${u.nombre}? Ya no podrá iniciar sesión.`)) return
    try {
      await api(`/usuarios/${u.id}`, { method: 'DELETE' })
      cargar()
    } catch (e) {
      alert(e.message)
    }
  }

  const f = (k) => (e) => setFiltros({ ...filtros, [k]: e.target.value })
  // Cualquiera activo se puede elegir (p. ej. para imprimir su tarjeta); la contraseña solo se restablece a quien aplica
  const elegibles = lista.filter((u) => u.activo)
  const conPassword = (u) => u.id !== user.id && u.puede_usar_password !== false && (u.rol !== 'superadmin' || soySuper)
  const paraPassword = elegibles.filter((u) => sel.has(u.id) && conPassword(u))
  const todos = elegibles.length > 0 && elegibles.every((u) => sel.has(u.id))
  const marcar = (id) => setSel((s0) => { const n = new Set(s0); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const marcarTodos = () => setSel((s0) => {
    const n = new Set(s0)
    elegibles.forEach((u) => (todos ? n.delete(u.id) : n.add(u.id)))
    return n
  })

  return (
    <div className="card">
      <div className="fila" style={{ marginBottom: 14 }}>
        <input style={{ maxWidth: 260 }} placeholder="Buscar nombre, correo o nómina…" value={filtros.q} onChange={f('q')} />
        <select style={{ width: 160 }} value={filtros.rol} onChange={f('rol')}>
          <option value="">Todos los tipos</option>
          {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select style={{ width: 160 }} value={filtros.grupo_id} onChange={f('grupo_id')}>
          <option value="">Todos los grupos</option>
          {grupos.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
        </select>
        <div className="espacio" />
        {sel.size > 0 && (
          <span className="fila" style={{ gap: 6 }}>
            <button className="btn" onClick={() => setMasivo(true)} disabled={!paraPassword.length}
              title={paraPassword.length < sel.size ? 'No aplica a tu propio usuario ni a quienes entran solo con Microsoft' : ''}>
              <KeyRound size={16} /> Restablecer contraseña ({paraPassword.length})</button>
            <button className="btn btn-sm" onClick={() => setSel(new Set())} title="Quitar la selección">Quitar selección</button>
          </span>
        )}
        <button className="btn" onClick={() => setTarjetas(true)} title="Tarjetas con foto, datos y QR para caseta"><IdCard size={16} /> Tarjetas{sel.size > 0 ? ` (${sel.size})` : ''}</button>
        <button className="btn" onClick={() => setImportar(true)}><FileSpreadsheet size={16} /> Importar desde Excel</button>
        <button className="btn btn-primary" onClick={() => setEditar({ ...VACIO, sede_id: Number(sedeActiva()) || user.sede_id || '' })}>
          <Plus size={16} /> Nuevo empleado
        </button>
      </div>
      <div className="tabla-wrap">
        <table className="tabla">
          <thead>
            <tr><th><input type="checkbox" style={{ width: 'auto' }} checked={todos} onChange={marcarTodos}
              title="Elegir a todos los de la lista (para restablecer su contraseña o imprimir sus tarjetas)" aria-label="Elegir a todos" /></th><th>No. nómina</th><th>Nombre</th>{variasSedes && <th>Sede</th>}<th>Tipo</th><th>Jefe directo</th><th>Ingreso</th><th>Antigüedad</th><th>Días disponibles</th><th>Grupo</th><th>Turno</th><th>Estado</th><th /></tr>
          </thead>
          <tbody>
            {lista.map((u) => (
              <tr key={u.id} style={{ opacity: u.activo ? 1 : 0.5 }}>
                <td>{elegibles.includes(u) && <input type="checkbox" style={{ width: 'auto' }} checked={sel.has(u.id)} onChange={() => marcar(u.id)}
                  aria-label={`Elegir a ${u.nombre}`} />}</td>
                <td>{u.numero_empleado}</td>
                <td>
                  <div className="persona">
                    <Avatar usuario={u} tam={34} />
                    <div>
                      <div>{u.nombre} {u.microsoft_vinculado && <span className="chip-ms" title="Cuenta de Microsoft vinculada"><Cloud size={11} /> Microsoft</span>}</div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {u.email && <span title="Correo corporativo">{u.email}</span>}
                        {u.email && u.email_personal && ' · '}
                        {u.email_personal && <span title="Correo personal">{u.email_personal} (personal)</span>}
                        {!u.email && !u.email_personal && <i>sin correo</i>}
                      </div>
                    </div>
                  </div>
                </td>
                {variasSedes && <td>{u.sede_nombre || '—'}</td>}
                <td>
                  <span className="chip">{ROLES[u.rol]}</span>
                  {u.tipo_jornada_nombre && <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{u.tipo_jornada_nombre}</div>}
                  {u.es_jefe && <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>Jefe · {u.total_a_cargo} a cargo</div>}
                </td>
                <td>{u.jefe_nombre || (u.jefes_grupo_nombres?.length ? (
                  <>
                    {u.jefes_grupo_nombres.join(', ')}
                    <div className="muted" style={{ fontSize: 11 }}>{u.subgrupo_nombre ? `Jefes del área ${u.subgrupo_nombre}` : 'Jefes del grupo'}</div>
                  </>
                ) : <span className="muted">Sin jefe</span>)}</td>
                <td>{fmtFecha(u.fecha_ingreso, false)}</td>
                <td>{u.antiguedad_anios} año(s)</td>
                <td title={u.saldo_detalle || 'Sin periodos vigentes'}>
                  <b className="saldo-num">{num(u.saldo_dias ?? 0)}</b> <span className="muted">d</span>
                  {u.dias_por_vencer > 0 && (
                    <div className="saldo-vence">{num(u.dias_por_vencer)} vencen {fmtFecha(u.fecha_por_vencer, false)}</div>
                  )}
                </td>
                <td>{u.grupo_nombre || '—'}</td>
                <td>{u.turno_nombre || '—'}</td>
                <td>
                  {u.activo ? 'Activo' : 'Inactivo'}
                  {u.bloqueado && <div><span className="pill rechazado">Bloqueado</span></div>}
                  {!u.bloqueado && u.debe_cambiar_password && <div><span className="pill solicitado" title="Aún no cambia su contraseña temporal">Contraseña temporal</span></div>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="icon-btn" title="Vacaciones y permisos" onClick={() => navigate(`/empleados/${u.id}/vacaciones`)}><CalendarDays size={16} /></button>{' '}
                  <button className="icon-btn" title="Saldos y ajustes" onClick={() => setSaldos(u)}><Scale size={16} /></button>{' '}
                  {u.activo && qrSede && <><button className="icon-btn" title="QR para caseta (gafete)" onClick={() => setQr(u)}><QrCode size={16} /></button>{' '}</>}
                  {u.activo && conPassword(u) && (
                    <><button className="icon-btn" title="Restablecer contraseña (temporal de 6 dígitos)" onClick={() => restablecer(u)}><KeyRound size={16} /></button>{' '}</>
                  )}
                  {u.activo && u.id === user.id && (
                    <><button className="icon-btn" title="Es tu cuenta: tu contraseña se cambia en «Contraseña» del menú (o la restablece otro super administrador)" disabled><KeyRound size={16} /></button>{' '}</>
                  )}
                  <button className="icon-btn" title="Editar" onClick={() => setEditar({ ...u, password: '', email: u.email ?? '', email_personal: u.email_personal ?? '', turno_id: u.turno_id ?? '', grupo_id: u.grupo_id ?? '', jefe_id: u.jefe_id ?? '', dias_disponibles: '', sede_id: u.sede_id ?? '', sedes_admin: u.sedes_admin || [], tipo_jornada_id: u.tipo_jornada_id ?? '' })}><Pencil size={16} /></button>{' '}
                  {(soySuper || u.rol !== 'superadmin') && u.activo && <button className="icon-btn rojo" title="Desactivar" onClick={() => desactivar(u)}><UserX size={16} /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editar && <FormEmpleado inicial={editar} turnos={turnos} grupos={grupos} estado={estado} soySuper={soySuper} sedes={user.sedes || []}
        onClose={() => setEditar(null)}
        onSaved={(creado) => { setEditar(null); cargar(); if (creado?.password_temporal) setTemporal(creado) }} />}
      {masivo && <RestablecerVarios usuarios={paraPassword} onClose={(hecho) => { setMasivo(false); if (hecho) { setSel(new Set()); cargar() } }} />}
      {tarjetas && <TarjetasEmpleados seleccionados={lista.filter((u) => sel.has(u.id))} lista={lista} onClose={() => setTarjetas(false)} />}
      {temporal && <PasswordTemporal usuario={temporal} onClose={() => setTemporal(null)} />}
      {importar && <ImportarEmpleados onClose={() => setImportar(false)} onImportado={cargar} />}
      {saldos && <Saldos usuario={saldos} onClose={() => setSaldos(null)} />}
      {qr && (
        <Modal titulo={`QR para caseta · ${qr.nombre}`} onClose={() => setQr(null)} pie={<button className="btn btn-primary" onClick={() => setQr(null)}>Cerrar</button>}>
          <p className="muted" style={{ marginTop: 0 }}>Con este QR caseta registra sus entradas y salidas y valida sus permisos. Imprímelo para su gafete; también lo ve en SIP-O, en «Mi información».</p>
          <QrEmpleado usuarioId={qr.id} tam={220} />
        </Modal>
      )}
    </div>
  )
}

function FormEmpleado({ inicial, turnos: todosTurnos, grupos: todosGrupos, estado, soySuper, sedes, onClose, onSaved }) {
  const [form, setForm] = useState(inicial)
  // Turnos, grupos y jefes son de la sede del empleado
  const sedeId = Number(form.sede_id) || null
  const turnos = todosTurnos.filter((t) => t.sede_id === sedeId)
  const grupos = todosGrupos.filter((g) => g.sede_id === sedeId)
  const puedeCambiarSede = !inicial.id || soySuper
  // GH edita los datos laborales y de vacaciones de un super administrador, pero no su acceso
  const accesoProtegido = !!inicial.id && inicial.rol === 'superadmin' && !soySuper
  function cambiarSede(e) {
    const nueva = Number(e.target.value) || ''
    setForm((f) => ({ ...f, sede_id: nueva, turno_id: '', grupo_id: '', jefe_id: '', tipo_jornada_id: '' }))
  }
  // Tipos de jornada de la sede del empleado
  const [jornadas, setJornadas] = useState([])
  useEffect(() => {
    if (!sedeId) return setJornadas([])
    api('/politica', { query: { sede_id: sedeId } }).then((p) => setJornadas(p.jornadas.filter((j) => j.activo || j.id === Number(form.tipo_jornada_id)))).catch(() => {})
  }, [sedeId])
  const [error, setError] = useState('')
  const [departamentos, setDepartamentos] = useState([])
  useEffect(() => { api('/departamentos').then(setDepartamentos).catch(() => {}) }, [])
  const [jefes, setJefes] = useState([])
  const [foto, setFoto] = useState(null)            // nueva foto (data URL) traída de Microsoft
  const [quitarFoto, setQuitarFoto] = useState(false)
  const [ms, setMs] = useState({ buscando: false, error: '', resultado: null })
  const [registrando, setRegistrando] = useState(false)
  const [temporalJefe, setTemporalJefe] = useState(null) // jefe recién registrado: muestra su contraseña temporal
  useEffect(() => {
    if (!sedeId) return setJefes([])
    api('/jefes', { query: { sede_id: sedeId } }).then((js) => setJefes(js.filter((j) => j.id !== inicial.id))).catch(() => {})
  }, [sedeId])
  // Saldo actual (al editar) para mostrarlo junto al campo de días disponibles
  const [saldoActual, setSaldoActual] = useState(null)
  useEffect(() => {
    if (!inicial.id) return
    api('/periodos', { query: { usuario_id: inicial.id } }).then((ps) => {
      const vig = ps.filter((p) => p.vigente)
      setSaldoActual({
        total: vig.reduce((t, p) => t + p.dias_disponible, 0),
        detalle: vig.map((p) => `${p.nombre}: ${num(p.dias_disponible)} d`).join(' · '),
      })
    }).catch(() => {})
  }, [inicial.id])
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const graph = estado?.microsoft_graph_configurado
  const msLogin = estado?.microsoft_login_configurado

  async function buscarMicrosoft() {
    if (!form.email) return setMs({ buscando: false, error: 'Escribe el correo corporativo del empleado.', resultado: null })
    setMs({ buscando: true, error: '', resultado: null })
    try {
      const r = await api('/usuarios/microsoft/buscar', { query: { email: form.email } })
      setMs({ buscando: false, error: '', resultado: r })
      setForm((f) => ({
        ...f,
        nombre: r.nombre || f.nombre,
        email: r.email || f.email,
        puesto: r.puesto || f.puesto,
        departamento: r.departamento || f.departamento,
        numero_empleado: f.numero_empleado || r.numero_empleado || '',
        fecha_ingreso: r.fecha_ingreso || f.fecha_ingreso,
        jefe_id: r.jefe_id || f.jefe_id,
        sede_id: r.sede_id && !inicial.id ? r.sede_id : f.sede_id, // al editar no se cambia la sede
        es_jefe: f.es_jefe || r.tiene_reportes,     // tiene personas a cargo en Microsoft
        turno_id: f.turno_id || (f.rol !== 'planta' ? turnoOficina() : '') || '',
        microsoft_oid: r.oid,
      }))
      if (r.foto) { setFoto(r.foto); setQuitarFoto(false) }
    } catch (e) {
      setMs({ buscando: false, error: e.message, resultado: null })
    }
  }

  // Turno por omisión para oficinas: el único turno activo de 8 horas, si solo hay uno
  function turnoOficina() {
    const t = turnos.filter((x) => x.activo !== false && x.horas_jornada === 8)
    return t.length === 1 ? String(t[0].id) : ''
  }

  // Registra en SIP-O al jefe que indica Microsoft (o lo marca como jefe si ya existe) y lo asigna
  async function registrarJefe(nomina) {
    setRegistrando(true)
    try {
      const j = await api('/usuarios/microsoft/registrar-jefe', {
        method: 'POST', body: { email: r.jefe.email, numero_empleado: nomina || null, sede_id: sedeId },
      })
      setJefes((js) => (js.some((x) => x.id === j.id) ? js : [...js, j].sort((a, b) => a.nombre.localeCompare(b.nombre))))
      setForm((f) => ({ ...f, jefe_id: j.id }))
      setMs((m) => ({ ...m, error: '', resultado: { ...m.resultado, jefe_id: j.id, jefe_registrado_id: j.id } }))
      if (j.password_temporal) setTemporalJefe(j)
    } catch (e) {
      if (!nomina && e.message.includes('nómina')) {
        const n = window.prompt(`${e.message}\n\nNúmero de nómina de ${r.jefe.nombre}:`)
        if (n && n.trim()) return registrarJefe(n.trim())
      } else {
        setMs((m) => ({ ...m, error: e.message }))
      }
    } finally {
      setRegistrando(false)
    }
  }

  async function guardar() {
    setError('')
    const faltan = [!(form.nombre || '').trim() && 'Nombre completo', !(form.numero_empleado || '').trim() && 'Número de nómina',
      !form.fecha_ingreso && 'Fecha de ingreso'].filter(Boolean)
    if (faltan.length) {
      setError(`Falta capturar: ${faltan.join(', ')}.`)
      return
    }
    const body = {
      ...form,
      turno_id: form.turno_id ? Number(form.turno_id) : null,
      grupo_id: form.rol === 'planta' && form.grupo_id ? Number(form.grupo_id) : null,
      jefe_id: form.jefe_id ? Number(form.jefe_id) : null,
      email: (form.email || '').trim() || null,
      email_personal: (form.email_personal || '').trim() || null,
      fecha_nacimiento: form.fecha_nacimiento || null,
      direccion: (form.direccion || '').trim() || null,
      telefono: (form.telefono || '').trim() || null,
      contacto_nombre: (form.contacto_nombre || '').trim() || null,
      contacto_telefono: (form.contacto_telefono || '').trim() || null,
      puede_consultas: form.rol !== 'medico' && !!form.puede_consultas,
      puede_ti: !['medico', 'caseta'].includes(form.rol) && !!form.puede_ti,
      sede_id: sedeId,
      tipo_jornada_id: form.tipo_jornada_id ? Number(form.tipo_jornada_id) : null,
      sedes_admin: soySuper && form.rol === 'gerencia_gh' ? (form.sedes_admin || []).filter((x) => x !== sedeId) : (soySuper ? [] : null),
      password: null,
      microsoft_oid: form.microsoft_oid || null,
      foto: foto || null,
      quitar_foto: quitarFoto,
      // Vacío: sin cambios (en el alta, los días completos que le corresponden por antigüedad)
      dias_disponibles: form.dias_disponibles === '' || form.dias_disponibles == null ? null : Number(form.dias_disponibles),
    }
    try {
      if (inicial.id) {
        await api(`/usuarios/${inicial.id}`, { method: 'PUT', body })
        onSaved()
      } else {
        onSaved(await api('/usuarios', { method: 'POST', body }))
      }
    } catch (e) {
      setError(e.message)
    }
  }

  const r = ms.resultado
  const fotoActual = quitarFoto ? null : foto || (inicial.tiene_foto ? `/api/usuarios/${inicial.id}/foto` : null)

  return (
    <Modal ancho titulo={inicial.id ? 'Editar empleado' : 'Nuevo empleado'} onClose={onClose}
      pie={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={guardar}>Guardar</button></>}>
      <div className="emp-cab">
        <Avatar usuario={{ nombre: form.nombre }} src={fotoActual} tam={56} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="emp-cab-nombre">{form.nombre || 'Nuevo empleado'}</div>
          <div className="muted" style={{ fontSize: 12 }}>
            {[ROLES[form.rol], form.puesto, form.numero_empleado && `No. ${form.numero_empleado}`].filter(Boolean).join(' · ')}
          </div>
          {inicial.id && (
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
              {inicial.datos_confirmados
                ? `Confirmó sus datos personales el ${new Date(`${inicial.datos_confirmados.slice(0, 19)}Z`).toLocaleDateString('es-MX')}`
                : 'Aún no ha confirmado sus datos personales'}
            </div>
          )}
        </div>
        <div className="emp-cab-acciones">
          {fotoActual
            ? <button type="button" className="btn btn-sm" onClick={() => { setFoto(null); setQuitarFoto(true) }}>Quitar foto</button>
            : <span className="muted" style={{ fontSize: 11 }}>La foto se carga desde Microsoft</span>}
          <label className="checkbox"><input type="checkbox" checked={form.activo} onChange={set('activo')} disabled={accesoProtegido} /> Activo</label>
        </div>
      </div>

      <section className="emp-seccion">
        <h4><KeyRound size={15} /> Cuenta y acceso</h4>
        {accesoProtegido && (
          <div className="alerta" style={{ marginBottom: 10 }}>
            Es un super administrador: puedes cambiar sus datos laborales y de vacaciones, pero su acceso (tipo de usuario, correos y si está activo) solo lo cambia otro super administrador.
          </div>
        )}
        <div className="form-grid">
        <div className="campo full">
          <span>Correo corporativo {['planta', 'caseta'].includes(form.rol) && <span className="muted">(opcional; p. ej. supervisores)</span>}</span>
          <div className="ms-buscar">
            <input type="email" value={form.email} onChange={set('email')} placeholder="nombre@o-tek.com" disabled={accesoProtegido}
              onKeyDown={(e) => { if (e.key === 'Enter' && graph) { e.preventDefault(); buscarMicrosoft() } }} />
            {graph && !accesoProtegido && (
              <button className="btn" onClick={buscarMicrosoft} disabled={ms.buscando} type="button">
                <Search size={15} /> {ms.buscando ? 'Buscando…' : 'Buscar en Microsoft'}
              </button>
            )}
          </div>
          {!graph && (
            <span className="muted" style={{ fontSize: 11 }}>
              Para cargar los datos y la foto desde Microsoft, configura MICROSOFT_GRAPH_ENABLED (ver docs/MICROSOFT_ENTRA.md).
            </span>
          )}
        </div>
        <label className="campo">Correo personal (opcional)
          <input type="email" value={form.email_personal || ''} onChange={set('email_personal')} placeholder="nombre@gmail.com" disabled={accesoProtegido} />
          <span className="muted" style={{ fontSize: 11 }}>
            También sirve para iniciar sesión. Los avisos van al correo corporativo; si no tiene, a este.
          </span>
        </label>
        <label className="campo">Número de nómina
          <input value={form.numero_empleado} onChange={set('numero_empleado')} placeholder="Ej. 2001" />
          <span className="muted" style={{ fontSize: 11 }}>También sirve para iniciar sesión.</span>
        </label>
        {ms.error && <div className="full alerta error">{ms.error}</div>}
        {r && (
          <div className="full ms-resultado">
            <Avatar usuario={{ nombre: r.nombre }} src={r.foto} tam={56} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{r.nombre}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {[r.puesto, r.departamento, r.numero_empleado && `No. ${r.numero_empleado}`].filter(Boolean).join(' · ')}
              </div>
              <div style={{ fontSize: 12, marginTop: 4 }}>
                {r.jefe
                  ? <>Jefe en Microsoft: <b>{r.jefe.nombre}</b>{' '}
                    {r.jefe_id ? '✓ asignado' : r.jefe_registrado_id ? '(registrado, pero no está marcado como jefe)' : '(aún no está registrado en SIP-O)'}</>
                  : 'Sin jefe en Microsoft'}
              </div>
              {r.jefe && !r.jefe_id && r.jefe.email && (
                <button className="btn btn-sm" type="button" style={{ marginTop: 6 }} onClick={() => registrarJefe()} disabled={registrando}>
                  <UserPlus size={14} />{' '}
                  {registrando ? 'Registrando…' : r.jefe_registrado_id ? `Marcar a ${r.jefe.nombre.split(' ')[0]} como jefe y asignarlo` : `Registrar a ${r.jefe.nombre.split(' ')[0]} como jefe desde Microsoft`}
                </button>
              )}
              {r.tiene_reportes && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Tiene personas a cargo en Microsoft: se marcó "Es jefe".</div>}
              {r.ubicacion && (
                <div style={{ fontSize: 12, marginTop: 4 }}>
                  Ubicación del trabajo: <b>{r.ubicacion}</b>{' '}
                  {!r.sede_id
                    ? <span className="muted">(no coincide con ninguna de tus sedes: se conserva la sede elegida)</span>
                    : inicial.id ? (Number(r.sede_id) !== Number(form.sede_id) && <span className="muted">(se conserva su sede actual; cámbiala abajo si es necesario)</span>)
                      : '→ sede asignada'}
                </div>
              )}
              {!r.cuenta_habilitada && <div className="alerta warn" style={{ margin: '6px 0 0' }}>La cuenta está deshabilitada en Microsoft.</div>}
              {r.ya_registrado_id && r.ya_registrado_id !== inicial.id && (
                <div className="alerta warn" style={{ margin: '6px 0 0' }}>Este empleado ya está registrado en el sistema.</div>
              )}
            </div>
            <span className="chip-ms"><Cloud size={11} /> Datos de Microsoft</span>
          </div>
        )}
        <label className="campo">Tipo de usuario
          <select value={form.rol} onChange={set('rol')} disabled={accesoProtegido}>
            {Object.entries(ROLES).filter(([k]) => soySuper || accesoProtegido || k !== 'superadmin').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {form.rol === 'superadmin' && <span className="muted" style={{ fontSize: 11 }}>Acceso total, incluida la configuración de Microsoft.</span>}
          {form.rol === 'administrador' && <span className="muted" style={{ fontSize: 11 }}>Solo Ajustes de su sede: grupos, turnos, festivos y configuración. No ve empleados ni solicitudes de otros.</span>}
        </label>
        <div className="campo emp-nota">
          <span>Contraseña</span>
          <span>
            {inicial.id
              ? 'Para dar una nueva contraseña usa "Restablecer contraseña" en la lista de empleados.'
              : 'Al guardar se genera una contraseña temporal de 6 dígitos que el empleado deberá cambiar en su primer inicio de sesión.'}
            {form.microsoft_oid && <><br />Cuenta de Microsoft vinculada.</>}
          </span>
        </div>
        </div>
      </section>

      <section className="emp-seccion">
        <h4><UserRound size={15} /> Datos personales</h4>
        <div className="form-grid">
        <label className="campo full">Nombre completo<input value={form.nombre} onChange={set('nombre')} /></label>
        <label className="campo">Fecha de nacimiento (cumpleaños)
          <input type="date" value={form.fecha_nacimiento || ''} onChange={set('fecha_nacimiento')} />
          <span className="muted" style={{ fontSize: 11 }}>En el calendario todos ven solo el día y el mes, nunca el año.</span>
        </label>
        <label className="campo">Teléfono<input type="tel" value={form.telefono || ''} onChange={set('telefono')} placeholder="Ej. 55 1234 5678" /></label>
        <label className="campo full">Dirección<input value={form.direccion || ''} onChange={set('direccion')} placeholder="Calle, número, colonia, ciudad" /></label>
        <label className="campo">Contacto de emergencia (nombre)<input value={form.contacto_nombre || ''} onChange={set('contacto_nombre')} placeholder="Ej. María López (esposa)" /></label>
        <label className="campo">Número de contacto<input type="tel" value={form.contacto_telefono || ''} onChange={set('contacto_telefono')} placeholder="Ej. 55 8765 4321" /></label>
        <div className="full muted" style={{ fontSize: 11 }}>
          El empleado también puede actualizar estos datos desde <b>Mi información</b>; cada 6 meses se le pide confirmarlos al iniciar sesión.
        </div>
        </div>
      </section>

      <section className="emp-seccion">
        <h4><Briefcase size={15} /> Datos laborales</h4>
        <div className="form-grid">
        <label className="campo">Sede
          <select value={form.sede_id || ''} onChange={cambiarSede} disabled={!puedeCambiarSede}>
            <option value="">Selecciona…</option>
            {sedes.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
          </select>
          <span className="muted" style={{ fontSize: 11 }}>
            {puedeCambiarSede
              ? 'Se toma de la "Ubicación del trabajo" de Microsoft. Turnos, grupos y jefe son de esta sede.'
              : 'Solo un super administrador puede cambiar a un empleado de sede.'}
          </span>
        </label>
        <label className="campo">Fecha de ingreso<input type="date" value={form.fecha_ingreso || ''} onChange={set('fecha_ingreso')} /></label>
        <label className="campo">Puesto<input value={form.puesto || ''} onChange={set('puesto')} /></label>
        <label className="campo">Departamento
          <select value={departamentos.includes(form.departamento) ? form.departamento : ''} onChange={set('departamento')}>
            <option value="">{form.departamento && !departamentos.includes(form.departamento) ? `Elige (antes: ${form.departamento})` : 'Selecciona…'}</option>
            {departamentos.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label className="campo">Jefe directo (aprueba sus solicitudes)
          <select value={form.jefe_id} onChange={set('jefe_id')}>
            <option value="">Sin jefe</option>
            {jefes.map((j) => <option key={j.id} value={j.id}>{j.nombre}{j.puesto ? ` — ${j.puesto}` : ''}</option>)}
          </select>
        </label>
        <label className="campo">Tipo de jornada
          <select value={form.tipo_jornada_id || ''} onChange={set('tipo_jornada_id')}>
            <option value="">{form.rol === 'planta' ? 'La de planta de su sede' : 'La de oficina de su sede'}</option>
            {jornadas.map((j) => (
              <option key={j.id} value={j.id}>{j.nombre} · {j.horas_dia} h · {j.usa_ciclo_grupo ? 'ciclo del grupo' : 'L-V'}</option>
            ))}
          </select>
          <span className="muted" style={{ fontSize: 11 }}>Define horas por día, bloque mínimo y cómo se cuentan sus días hábiles.</span>
        </label>
        <label className="campo">Turno
          <select value={form.turno_id} onChange={set('turno_id')}>
            <option value="">Sin turno</option>
            {turnos.map((t) => <option key={t.id} value={t.id}>{t.nombre} ({t.hora_entrada.slice(0, 5)}-{t.hora_salida.slice(0, 5)})</option>)}
          </select>
        </label>
        {form.rol === 'planta' ? (
          <label className="campo">Grupo
            <select value={form.grupo_id} onChange={set('grupo_id')}>
              <option value="">Sin grupo</option>
              {grupos.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
            </select>
          </label>
        ) : <div className="emp-hueco" />}
        {['medico', 'caseta'].includes(form.rol) ? (
          <div className="full alerta warn" style={{ margin: 0 }}>
            {form.rol === 'medico' ? 'El médico de planta' : 'El personal de caseta'} no pide vacaciones ni permisos en SIP-O: solo usa su apartado
            ({form.rol === 'medico' ? 'Consultas médicas' : 'Caseta'}).
          </div>
        ) : (
        <label className="campo full">Días de vacaciones disponibles (opcional)
          <input type="number" min="0" step="0.5" value={form.dias_disponibles ?? ''} onChange={set('dias_disponibles')}
            placeholder={saldoActual ? `Actualmente ${num(saldoActual.total)}` : 'Ej. 18'} style={{ maxWidth: 220 }} />
          <span className="muted" style={{ fontSize: 11 }}>
            {saldoActual && saldoActual.detalle ? `Hoy: ${saldoActual.detalle}. ` : ''}
            Se llenan primero en el periodo actual (hasta sus días de ley) y el resto en el anterior.
            {inicial.id ? ' Vacío: sin cambios.' : ' Vacío: los días completos según su antigüedad.'}
          </span>
        </label>
        )}
        <div className="full muted" style={{ fontSize: 12 }}>
          {form.rol === 'planta'
            ? 'Planta: días de 12 h (año 1 = 8 días). Al menos una vez por periodo debe tomar 4 días seguidos.'
            : 'Oficinas / administrador: días de 8 h (año 1 = 12 días). Al menos una vez por periodo debe tomar 6 días seguidos.'}
        </div>
        </div>
      </section>

      <section className="emp-seccion">
        <h4><ShieldCheck size={15} /> Permisos en el sistema</h4>
        <div className="emp-permisos">
          <label className="checkbox">
            <input type="checkbox" checked={form.es_jefe} onChange={set('es_jefe')} /> Es jefe (puede aprobar y ver a su equipo)
          </label>
          {form.rol !== 'medico' && (
            <label className="checkbox">
              <input type="checkbox" checked={!!form.puede_consultas} onChange={set('puede_consultas')} /> Puede registrar consultas médicas e incapacidades
            </label>
          )}
          {SALIDAS_EQUIPO && !['medico', 'caseta'].includes(form.rol) && (
            <label className="checkbox">
              <input type="checkbox" checked={!!form.puede_ti} onChange={set('puede_ti')} /> TI: puede revisar (sellar o rechazar) las salidas de equipo de cómputo
            </label>
          )}
        </div>
        {soySuper && form.rol === 'gerencia_gh' ? (
          <div className="campo">
            <span>Sedes adicionales que gestiona (Gerencia GH)</span>
            <div className="sedes-admin">
              {sedes.filter((x) => x.id !== sedeId).map((x) => (
                <label key={x.id} className="checkbox">
                  <input type="checkbox" checked={(form.sedes_admin || []).includes(x.id)}
                    onChange={(e) => setForm((f) => ({
                      ...f, sedes_admin: e.target.checked ? [...(f.sedes_admin || []), x.id] : (f.sedes_admin || []).filter((y) => y !== x.id),
                    }))} /> {x.nombre}
                </label>
              ))}
              {sedes.length < 2 && <span className="muted" style={{ fontSize: 11 }}>Solo existe una sede.</span>}
            </div>
          </div>
        ) : null}
      </section>
      {error && <div className="alerta error">{error}</div>}
      {temporalJefe && <PasswordTemporal usuario={temporalJefe} onClose={() => setTemporalJefe(null)} />}
    </Modal>
  )
}

function PasswordTemporal({ usuario, onClose }) {
  const [copiado, setCopiado] = useState(false)
  const acceso = [usuario.numero_empleado && `nómina ${usuario.numero_empleado}`, usuario.email, usuario.email_personal].filter(Boolean).join(' · ')
  return (
    <Modal titulo="Contraseña temporal" onClose={onClose} pie={<button className="btn btn-primary" onClick={onClose}>Listo</button>}>
      <p style={{ marginTop: 0 }}>Entrega esta contraseña a <b>{usuario.nombre}</b>. <b>Solo se muestra esta vez.</b></p>
      <div className="pass-temporal">{usuario.password_temporal}</div>
      <div className="fila" style={{ justifyContent: 'center', marginBottom: 10 }}>
        <button className="btn btn-sm" onClick={() => { navigator.clipboard?.writeText(usuario.password_temporal); setCopiado(true) }}>
          <Copy size={14} /> {copiado ? 'Copiada' : 'Copiar'}
        </button>
      </div>
      <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, paddingLeft: 18, margin: 0 }}>
        <li>Puede entrar con: {acceso}.</li>
        <li>Al entrar deberá crear su propia contraseña (8 caracteres o más, con letras y números).</li>
        <li>Vence el {usuario.password_temporal_expira ? new Date(`${usuario.password_temporal_expira}Z`).toLocaleString('es-MX') : '—'}; después habrá que restablecerla.</li>
      </ul>
    </Modal>
  )
}

function Saldos({ usuario, onClose }) {
  const [periodos, setPeriodos] = useState([])
  const [edit, setEdit] = useState(null)
  const cargar = () => api('/periodos', { query: { usuario_id: usuario.id } }).then(setPeriodos).catch((e) => alert(e.message))
  useEffect(() => { cargar() }, [])

  async function guardar() {
    try {
      await api(`/periodos/${edit.id}/ajuste`, { method: 'PUT', body: { ajuste_horas: Number(edit.ajuste_horas), nota_ajuste: edit.nota_ajuste, bloque_previo: !!edit.bloque_previo } })
      setEdit(null)
      cargar()
    } catch (e) {
      alert(e.message)
    }
  }

  return (
    <Modal ancho titulo={`Saldos de ${usuario.nombre}`} onClose={onClose} pie={<button className="btn" onClick={onClose}>Cerrar</button>}>
      <div className="tabla-wrap">
        <table className="tabla">
          <thead><tr><th>Periodo</th><th>Año serv.</th><th>Días ley</th><th>Total</th><th>Usado</th><th>Disponible</th><th>Perdidos</th><th>Vence</th><th title="Días seguidos que debe tomar al menos una vez en el periodo">Días seguidos</th><th>Ajuste (h)</th><th /></tr></thead>
          <tbody>
            {periodos.map((p) => (
              <tr key={p.id}>
                <td>{p.nombre}</td>
                <td>{p.numero}</td>
                <td>{p.dias_ley}</td>
                <td>{num(p.dias_total)} d <span className="muted">({num(p.horas_total)} h)</span></td>
                <td>{num(p.dias_validado + p.dias_solicitado + p.dias_borrador)} d</td>
                <td><b>{num(p.dias_disponible)} d</b></td>
                <td style={{ color: p.dias_perdidos > 0 ? 'var(--danger)' : undefined }}>{p.dias_perdidos > 0 ? `${num(p.dias_perdidos)} d` : '—'}</td>
                <td style={{ color: p.vigente ? '' : 'var(--danger)' }}>{fmtFecha(p.fecha_vencimiento, false)}</td>
                <td>
                  {edit?.id === p.id
                    ? <label className="checkbox" style={{ fontSize: 12 }} title="Ya tomó sus días seguidos fuera de SIP-O (p. ej. antes de usarlo): no se le exigirán en este periodo">
                        <input type="checkbox" checked={!!edit.bloque_previo} onChange={(e) => setEdit({ ...edit, bloque_previo: e.target.checked })} /> Ya los tomó
                      </label>
                    : p.bloque_cumplido
                      ? <span className="pill validado" title={p.bloque_previo ? 'Marcado por GH: los tomó fuera de SIP-O' : 'Con una solicitud de vacaciones'}>Cumplido{p.bloque_previo ? ' (previo)' : ''}</span>
                      : <span className="muted">Pendiente ({p.minimo_dias})</span>}
                </td>
                <td>
                  {edit?.id === p.id ? (
                    <div style={{ display: 'grid', gap: 4 }}>
                      <input type="number" step="1" value={edit.ajuste_horas} onChange={(e) => setEdit({ ...edit, ajuste_horas: e.target.value })} />
                      <input placeholder="Nota" value={edit.nota_ajuste || ''} onChange={(e) => setEdit({ ...edit, nota_ajuste: e.target.value })} />
                    </div>
                  ) : <span title={p.nota_ajuste || ''}>{num(p.ajuste_horas)}</span>}
                </td>
                <td>
                  {edit?.id === p.id
                    ? <button className="btn btn-sm btn-primary" onClick={guardar}>Guardar</button>
                    : <button className="icon-btn" onClick={() => setEdit(p)}><Pencil size={14} /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        El ajuste en horas permite sumar o restar saldo (p. ej. días pendientes de un sistema anterior). Usa valores negativos para restar.
        «Ya los tomó» marca que en ese periodo la persona ya tomó sus días seguidos fuera de SIP-O, para que ya no se le exijan.
      </p>
    </Modal>
  )
}

/** Restablece la contraseña de varios empleados: una temporal distinta para cada uno o la misma para todos. */
function RestablecerVarios({ usuarios, onClose }) {
  const [modo, setModo] = useState('aleatoria')
  const [password, setPassword] = useState('')
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [copiado, setCopiado] = useState(false)

  async function aplicar() {
    if (!window.confirm(`¿Restablecer la contraseña de ${usuarios.length} empleado(s)? Sus contraseñas actuales dejarán de funcionar y se cerrarán sus sesiones.`)) return
    setError('')
    setOcupado(true)
    try {
      setRes(await api('/usuarios/restablecer-passwords', {
        method: 'POST', body: { usuario_ids: usuarios.map((u) => u.id), password: modo === 'comun' ? password : null },
      }))
    } catch (e) {
      setError(e.message)
    } finally {
      setOcupado(false)
    }
  }
  const valor = (r) => r.password_temporal || password
  const texto = () => res.restablecidos.map((r) => `${r.numero_empleado || ''}\t${r.nombre}\t${valor(r)}`).join('\n')
  function descargar() {
    const filas = [['Nomina', 'Nombre', 'Contraseña temporal'], ...res.restablecidos.map((r) => [r.numero_empleado || '', r.nombre, valor(r)])]
    const csv = '\ufeff' + filas.map((f) => f.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `contrasenas-temporales-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  if (res) {
    return (
      <Modal ancho titulo="Contraseñas restablecidas" onClose={() => onClose(true)}
        pie={<>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(texto()); setCopiado(true) }}><Copy size={14} /> {copiado ? 'Copiada' : 'Copiar lista'}</button>
          <button className="btn" onClick={descargar}><Download size={14} /> Descargar (Excel)</button>
          <button className="btn btn-primary" onClick={() => onClose(true)}>Listo</button>
        </>}>
        <div className="alerta warn" style={{ marginTop: 0 }}>
          <b>Solo se muestran esta vez.</b> Entrega a cada persona su contraseña; al entrar deberá crear la suya.
          {res.password_comun ? ' Todos quedaron con la contraseña que escribiste.' : ' Las temporales de 6 dígitos vencen en unos días.'}
          {' '}Si descargas la lista, guárdala en un lugar seguro y bórrala cuando ya las hayas entregado.
        </div>
        <div className="tabla-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
          <table className="tabla">
            <thead><tr><th>No.</th><th>Nombre</th><th>Entra con</th><th>Contraseña</th></tr></thead>
            <tbody>
              {res.restablecidos.map((r) => (
                <tr key={r.usuario_id}>
                  <td>{r.numero_empleado}</td>
                  <td>{r.nombre}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{[r.numero_empleado && `nómina ${r.numero_empleado}`, r.email, r.email_personal].filter(Boolean).join(' · ')}</td>
                  <td><code style={{ fontSize: 15 }}>{valor(r)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {res.omitidos.length > 0 && (
          <div className="alerta error">
            No se restablecieron {res.omitidos.length}: {res.omitidos.map((o) => `${o.nombre || `#${o.usuario_id}`} (${o.motivo})`).join('; ')}.
          </div>
        )}
      </Modal>
    )
  }
  const valida = modo === 'aleatoria' || (password.length >= 6 && password.trim() === password)
  return (
    <Modal titulo={`Restablecer contraseña de ${usuarios.length} empleado(s)`} onClose={() => onClose(false)}
      pie={<>
        <button className="btn" onClick={() => onClose(false)}>Cancelar</button>
        <button className="btn btn-primary" disabled={!valida || ocupado} onClick={aplicar}><KeyRound size={14} /> Restablecer</button>
      </>}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        {usuarios.slice(0, 8).map((u) => u.nombre).join(', ')}{usuarios.length > 8 ? ` y ${usuarios.length - 8} más` : ''}.
      </p>
      <label className="checkbox"><input type="radio" name="modo" checked={modo === 'aleatoria'} onChange={() => setModo('aleatoria')} />
        <span><b>Una temporal distinta para cada uno</b> (6 dígitos al azar; vence en unos días)</span></label>
      <label className="checkbox" style={{ marginTop: 6 }}><input type="radio" name="modo" checked={modo === 'comun'} onChange={() => setModo('comun')} />
        <span><b>La misma contraseña para todos</b> (por ejemplo, la inicial de la empresa)</span></label>
      {modo === 'comun' && (
        <label className="campo" style={{ marginTop: 8 }}>Contraseña (mínimo 6 caracteres)
          <input type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
      )}
      <p className="muted" style={{ fontSize: 12 }}>En ambos casos deberán crear su propia contraseña al entrar. Se cierran sus sesiones abiertas.</p>
      {error && <div className="alerta error">{error}</div>}
    </Modal>
  )
}
