import { useEffect, useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, Briefcase, CalendarDays, ChevronRight, CircleCheck, Clock, Cloud, Copy, Download, FileSpreadsheet, Hourglass, IdCard, KeyRound, Layers, Network, Pencil, Plus, QrCode, RefreshCw, Scale, Search, ShieldCheck, SlidersHorizontal, TriangleAlert, UserCheck, UserPlus, UserRound, UserX, Users, X } from 'lucide-react'
import { api, sedeActiva } from '../api'
import Avatar from '../components/Avatar'
import FotoEmpleado from '../components/FotoEmpleado'
import Modal from '../components/Modal'
import ImportarEmpleados from '../components/ImportarEmpleados'
import QrEmpleado from '../components/QrEmpleado'
import TarjetasEmpleados from '../components/TarjetasEmpleados'
import IconoCategoria from '../components/IconoCategoria'
import SincronizarOrganigrama from '../components/SincronizarOrganigrama'
import { ROLES, cantSaldo, esSuperAdmin, fmtFecha, num, puede } from '../utils'
import { useAuth } from '../auth'
import { confirmar, avisar, preguntar } from '../components/Dialogos'

const VACIO = {
  numero_empleado: '', nombre: '', sede_id: '', sedes_admin: [], email: '', email_personal: '', rol: 'oficina', fecha_ingreso: '', fecha_nacimiento: '', puesto: '', departamento: '',
  turno_id: '', grupo_id: '', jefe_id: '', tipo_empleado_id: '', es_jefe: false, puede_consultas: false, puede_ti: false, activo: true, password: '', microsoft_oid: '', dias_disponibles: '',
  direccion: '', telefono: '', contacto_nombre: '', contacto_telefono: '',
}

export default function Empleados() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const soySuper = esSuperAdmin(user)
  // Funciones del módulo Empleados que tiene su tipo de usuario
  const puedeEditar = puede(user, 'empleados.editar')
  const puedeImportar = puede(user, 'empleados.importar')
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
  const [tarjetaDe, setTarjetaDe] = useState(null)  // la tarjeta de una sola persona (desde su ficha)
  const [organigrama, setOrganigrama] = useState(false)  // jefes desde el organigrama de Microsoft

  async function restablecer(u) {
    if (!await confirmar(`¿Generar una nueva contraseña temporal para ${u.nombre}? La actual dejará de funcionar y se cerrarán sus sesiones.`, { peligro: true })) return
    try {
      setTemporal(await api(`/usuarios/${u.id}/password-temporal`, { method: 'POST' }))
      cargar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }
  const [estado, setEstado] = useState({})  // qué está configurado de Microsoft (sin credenciales)

  const ultimo = useRef(0)  // solo se usa la respuesta de la última petición (las búsquedas pueden llegar en desorden)
  // Saldo de vacaciones de la tabla: se pide aparte (tarda más) para que la lista aparezca enseguida
  const [saldoTabla, setSaldoTabla] = useState(null)   // { id: { dias, horas, enH, porVencer, vence } } o null mientras carga
  const cargar = () => {
    const n = ++ultimo.current
    setSaldoTabla(null)
    api('/usuarios', { query: { ...filtros, saldo: true } }).then((l) => n === ultimo.current && setSaldoTabla(Object.fromEntries(
      l.map((u) => [u.id, { dias: u.saldo_dias, horas: u.saldo_horas, enH: !!u.saldo_en_horas, detalle: u.saldo_detalle,
        porVencer: u.saldo_en_horas ? u.horas_por_vencer : u.dias_por_vencer, vence: u.fecha_por_vencer }])))).catch(() => {})
    return api('/usuarios', { query: { ...filtros, saldo: false } }).then((l) => n === ultimo.current && setLista(l))
      .catch((e) => n === ultimo.current && avisar(e.message, { tipo: 'error' }))
  }
  useEffect(() => { const t = setTimeout(cargar, filtros.q ? 250 : 0); return () => clearTimeout(t) }, [filtros])
  useEffect(() => {
    api('/turnos').then(setTurnos)
    api('/grupos').then(setGrupos)
    api('/health').then(setEstado).catch(() => {})
  }, [])

  async function desactivar(u) {
    if (!await confirmar(`¿Desactivar a ${u.nombre}? Ya no podrá iniciar sesión.`, { peligro: true })) return
    try {
      await api(`/usuarios/${u.id}`, { method: 'DELETE' })
      cargar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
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

  // Empleado elegido: su ficha a la derecha (datos, saldo y acciones)
  const [ver, setVer] = useState(null)
  const elegido = ver ? lista.find((u) => u.id === ver) : null
  const editarA = (u) => setEditar({ ...u, password: '', email: u.email ?? '', email_personal: u.email_personal ?? '', turno_id: u.turno_id ?? '', grupo_id: u.grupo_id ?? '', jefe_id: u.jefe_id ?? '', dias_disponibles: '', sede_id: u.sede_id ?? '', sedes_admin: u.sedes_admin || [], tipo_usuario_id: u.tipo_usuario_id ?? '', tipo_empleado_id: u.tipo_empleado_id ?? '' })
  const activos = lista.filter((u) => u.activo)
  // Orden de la tabla: clic en un encabezado ordena de forma ascendente; otro clic, descendente
  const [orden, setOrden] = useState({ k: null, asc: true })
  const ESTADO_ORDEN = (u) => (!u.activo ? 3 : u.bloqueado ? 2 : u.debe_cambiar_password ? 1 : 0)
  const VALOR = {
    nombre: (u) => u.nombre || '',
    sede: (u) => u.sede_nombre || '',
    tipo: (u) => u.tipo_usuario_nombre || ROLES[u.rol] || '',
    jefe: (u) => u.jefe_nombre || u.jefes_grupo_nombres?.join(', ') || '',
    antiguedad: (u) => u.fecha_ingreso || '9999',  // la fecha más antigua es la de más antigüedad
    saldo: (u) => saldoTabla?.[u.id]?.dias ?? -1,
    estado: ESTADO_ORDEN,
  }
  const ordenada = orden.k ? [...lista].sort((a, b) => {
    const x = VALOR[orden.k](a)
    const y = VALOR[orden.k](b)
    let r = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'es', { sensitivity: 'base' })
    if (orden.k === 'antiguedad') r = -r  // ascendente: de menos a más antigüedad
    return (orden.asc ? r : -r) || (a.nombre || '').localeCompare(b.nombre || '', 'es')
  }) : lista
  const ordenarPor = (k) => setOrden((o) => (o.k === k ? (o.asc ? { k, asc: false } : { k: null, asc: true }) : { k, asc: true }))
  const Th = ({ k, children, className = '' }) => (
    <th className={`${className} emp-ord ${orden.k === k ? 'activo' : ''}`}
      aria-sort={orden.k === k ? (orden.asc ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => ordenarPor(k)} title="Ordenar">
        {children}
        {orden.k === k ? (orden.asc ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} className="tenue" />}
      </button>
    </th>
  )
  const cifras = [
    ['Activos', activos.length],
    ['Jefes', activos.filter((u) => u.es_jefe).length],
    ['Con Microsoft', activos.filter((u) => u.microsoft_vinculado).length],
  ]

  return (
    <div className={`emp ${elegido ? 'con-detalle' : ''}`}>
      <div className="card emp-lista">
        <div className="apr-cab emp-cab">
          <span className="apr-cab-ico"><Users size={20} /></span>
          <div>
            <h2>Empleados</h2>
            <p>Alta, datos y permisos de cada persona. Elige a alguien para ver su ficha.</p>
          </div>
          <div className="emp-cifras">
            {cifras.map(([t, n]) => <span key={t}><b>{n}</b><small>{t}</small></span>)}
          </div>
        </div>

        <div className="emp-barra">
          <label className="eq-buscar"><Search size={14} />
            <input placeholder="Buscar nombre, correo o nómina…" value={filtros.q} onChange={f('q')} />
          </label>
          <select value={filtros.rol} onChange={f('rol')} aria-label="Tipo de personal">
            <option value="">Todos los tipos</option>
            {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={filtros.grupo_id} onChange={f('grupo_id')} aria-label="Grupo">
            <option value="">Todos los grupos</option>
            {grupos.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
          </select>
          <div className="espacio" />
          {sel.size > 0 && puedeEditar && (
            <>
              <button className="btn btn-sm" onClick={() => setMasivo(true)} disabled={!paraPassword.length}
                title={paraPassword.length < sel.size ? 'No aplica a tu propio usuario ni a quienes entran solo con Microsoft' : ''}>
                <KeyRound size={15} /> Restablecer contraseña ({paraPassword.length})</button>
              <button className="btn btn-sm" onClick={() => setSel(new Set())} title="Quitar la selección"><X size={15} /> Quitar selección</button>
            </>
          )}
          <button className="btn btn-sm" onClick={() => setTarjetas(true)} title="Tarjetas con foto, datos y QR para caseta"><IdCard size={15} /> Tarjetas{sel.size > 0 ? ` (${sel.size})` : ''}</button>
          {estado.microsoft_graph_configurado && puedeImportar && (
            <button className="btn btn-sm" onClick={() => setOrganigrama(true)} title="Jefe directo de cada persona desde el organigrama de Microsoft">
              <Network size={15} /> Organigrama</button>
          )}
          {puedeImportar && <button className="btn btn-sm" onClick={() => setImportar(true)}><FileSpreadsheet size={15} /> Importar</button>}
          {puedeEditar && (
            <button className="btn btn-sm btn-primary" onClick={() => setEditar({ ...VACIO, sede_id: Number(sedeActiva()) || user.sede_id || '' })}>
              <Plus size={15} /> Nuevo empleado
            </button>
          )}
        </div>

        <div className="tabla-wrap">
          <table className="tabla emp-tabla">
            <thead>
              <tr>
                <th className="emp-sel"><input type="checkbox" checked={todos} onChange={marcarTodos}
                  title="Elegir a todos los de la lista (para restablecer su contraseña o imprimir sus tarjetas)" aria-label="Elegir a todos" /></th>
                <Th k="nombre">Empleado</Th>
                {variasSedes && <Th k="sede" className="emp-opc">Sede</Th>}
                <Th k="tipo" className="emp-opc">Tipo</Th>
                <Th k="jefe">Jefe directo</Th>
                <Th k="antiguedad" className="emp-opc">Antigüedad</Th>
                <Th k="saldo" className="emp-opc">Saldo vacaciones</Th>
                <Th k="estado">Estado</Th>
              </tr>
            </thead>
            <tbody>
              {ordenada.map((u) => (
                <tr key={u.id} className={`emp-fila ${u.activo ? '' : 'inactivo'} ${ver === u.id ? 'elegido' : ''}`} onClick={() => setVer(ver === u.id ? null : u.id)}>
                  <td className="emp-sel" onClick={(e) => e.stopPropagation()}>
                    {u.activo && <input type="checkbox" checked={sel.has(u.id)} onChange={() => marcar(u.id)} aria-label={`Elegir a ${u.nombre}`} />}
                  </td>
                  <td>
                    <div className="persona">
                      <Avatar usuario={u} tam={36} />
                      <div className="emp-quien">
                        <b>{u.nombre} {u.microsoft_vinculado && <span className="chip-ms" title="Cuenta de Microsoft vinculada"><Cloud size={11} /></span>}</b>
                        <small>{[u.numero_empleado && `Nómina ${u.numero_empleado}`, u.puesto].filter(Boolean).join(' · ') || u.email || 'Sin datos'}</small>
                      </div>
                    </div>
                  </td>
                  {variasSedes && <td className="emp-opc">{u.sede_nombre || '—'}</td>}
                  <td className="emp-opc">
                    <span className={`emp-tipo r-${u.rol}`}>{u.tipo_usuario_nombre || ROLES[u.rol]}</span>
                    {u.es_jefe && <small className="emp-cargo">{u.total_a_cargo} a cargo</small>}
                  </td>
                  <td className="emp-jefe">{u.jefe_nombre || (u.jefes_grupo_nombres?.length ? u.jefes_grupo_nombres.join(', ') : <span className="muted">Sin jefe</span>)}</td>
                  <td className="emp-opc">{u.antiguedad_anios} año{u.antiguedad_anios === 1 ? '' : 's'}</td>
                  <td className="emp-opc emp-col-saldo"><SaldoCelda s={saldoTabla?.[u.id]} cargando={!saldoTabla} activo={u.activo} /></td>
                  <td><Estado u={u} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!lista.length && <div className="muted emp-vacio">No hay empleados con esos filtros.</div>}
        </div>
      </div>

      {elegido && (
        <DetalleEmpleado u={elegido} turnos={turnos} grupos={grupos} qrSede={qrSede} soySuper={soySuper} yo={user} editable={puedeEditar} puedePassword={puedeEditar && conPassword(elegido)}
          onClose={() => setVer(null)} onEditar={() => editarA(elegido)} onSaldos={() => setSaldos(elegido)} onQr={() => setQr(elegido)}
          onTarjeta={() => setTarjetaDe([elegido])} onCambio={cargar}
          onPassword={() => restablecer(elegido)} onDesactivar={() => desactivar(elegido)}
          onCalendario={() => navigate(`/empleados/${elegido.id}/vacaciones`)} />
      )}

      {editar && <FormEmpleado inicial={editar} turnos={turnos} grupos={grupos} estado={estado} soySuper={soySuper} sedes={user.sedes || []}
        onClose={() => setEditar(null)}
        onSaved={(creado) => { setEditar(null); cargar(); if (creado?.password_temporal) setTemporal(creado) }} />}
      {masivo && <RestablecerVarios usuarios={paraPassword} onClose={(hecho) => { setMasivo(false); if (hecho) { setSel(new Set()); cargar() } }} />}
      {tarjetas && <TarjetasEmpleados seleccionados={lista.filter((u) => sel.has(u.id))} lista={lista} onClose={() => setTarjetas(false)} />}
      {tarjetaDe && <TarjetasEmpleados seleccionados={tarjetaDe} lista={tarjetaDe} onClose={() => setTarjetaDe(null)} />}
      {temporal && <PasswordTemporal usuario={temporal} onClose={() => setTemporal(null)} />}
      {importar && <ImportarEmpleados onClose={() => setImportar(false)} onImportado={cargar} />}
      {organigrama && <SincronizarOrganigrama onClose={() => setOrganigrama(false)} onAplicado={cargar} />}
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

/** Estado de la cuenta: activo o inactivo, y si está bloqueada o con contraseña temporal. */
function Estado({ u }) {
  if (!u.activo) return <span className="pill emp-pill gris">Inactivo</span>
  if (u.bloqueado) return <span className="pill rechazado">Bloqueado</span>
  if (u.debe_cambiar_password) return <span className="pill solicitado" title="Aún no cambia su contraseña temporal">Contraseña temporal</span>
  return <span className="pill validado">Activo</span>
}

// Saldo en días de la jornada; si sobra una fracción, en días y horas. Con la política de horas activa, en horas
/** Saldo de vacaciones en la tabla: lo disponible de los periodos vigentes y, si hay, lo que está por vencer. */
function SaldoCelda({ s, cargando, activo }) {
  if (cargando) return <span className="muted">…</span>
  if (!s) return <span className="muted">—</span>
  const valor = s.enH ? s.horas : s.dias
  return (
    <div className="emp-saldo-cel" title={[s.detalle, !activo && 'Lo que le quedó a la fecha de su baja'].filter(Boolean).join(' · ') || undefined}>
      <b className={valor > 0 ? '' : 'cero'}>{cantSaldo(s.enH, s.horas, s.dias)}</b>
      {activo && s.porVencer > 0 && (
        <small className="emp-por-vencer"><TriangleAlert size={11} /> {cantSaldo(s.enH, s.porVencer, s.porVencer, true)} vence {fmtFecha(s.vence, false)}</small>
      )}
    </div>
  )
}

function enDias(horas, hd, enH = false) {
  if (enH) return `${num(horas)} h`
  if (!hd) return num(horas)
  const d = Math.floor((horas + 1e-6) / hd)
  const h = Math.round((horas - d * hd) * 100) / 100
  return h > 0.01 ? `${d} d ${num(h)} h` : `${d} d`
}

/**
 * Ficha del empleado elegido (a la derecha de la lista; en pantallas angostas, encima): quién es, todo lo que se le
 * puede hacer (editar, cambiar jefe, turno, grupo o jornada al momento, contraseña, QR, tarjeta, desactivar o
 * reactivar), su saldo de vacaciones por periodo y sus datos laborales y de contacto.
 */
function DetalleEmpleado({ u, turnos, grupos, qrSede, soySuper, yo, editable, puedePassword, onClose, onEditar, onSaldos, onQr, onTarjeta,
  onPassword, onDesactivar, onCalendario, onCambio }) {
  const [periodos, setPeriodos] = useState(null)
  const [jefes, setJefes] = useState([])
  const [areas, setAreas] = useState([])
  const [tiposEmp, setTiposEmp] = useState([])  // catálogo de tipos de empleado de su sede
  const [guardando, setGuardando] = useState(null)  // campo que se está guardando
  const [aviso, setAviso] = useState(null)          // { campo, ok, texto }
  useEffect(() => {
    let vivo = true  // al pasar rápido a otra persona, lo que llegue de la anterior no se muestra
    setPeriodos(null)
    setAviso(null)
    api('/periodos', { query: { usuario_id: u.id } }).then((p) => vivo && setPeriodos(p)).catch(() => vivo && setPeriodos([]))
    return () => { vivo = false }
  }, [u.id])
  useEffect(() => {
    let vivo = true
    setJefes([])
    setAreas([])
    setTiposEmp([])
    api('/jefes', { query: { sede_id: u.sede_id } }).then((js) => vivo && setJefes(js.filter((j) => j.id !== u.id))).catch(() => vivo && setJefes([]))
    if (editable && u.rol === 'planta') api('/areas').then((a) => vivo && setAreas(a)).catch(() => vivo && setAreas([]))
    api('/tipos-empleado', { query: { sede_id: u.sede_id } }).then((t) => vivo && setTiposEmp(t)).catch(() => vivo && setTiposEmp([]))
    return () => { vivo = false }
  }, [u.sede_id, u.id])

  const vigentes = (periodos || []).filter((p) => p.vigente).sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))
  const enHoras = vigentes.length ? vigentes[0].saldo_en_horas : u.saldo_en_horas
  const saldo = vigentes.reduce((t, x) => t + (enHoras ? x.horas_disponible : x.dias_disponible), 0)
  const porVencer = vigentes.slice(0, -1).find((x) => x.dias_disponible > 0)  // lo del periodo anterior se pierde al vencer
  const sub = [u.puesto, u.departamento].filter(Boolean).join(' · ')
  const dato = (t, v, ancho) => (v ? <div className={ancho ? 'da-ancho' : ''}><dt>{t}</dt><dd>{v}</dd></div> : null)
  // Tipo de empleado (Configuración → Tipos de empleado): los activos y el que ya tiene
  const tipoU = tiposEmp.find((t) => t.id === u.tipo_empleado_id)
  const TIPOS_EMPLEADO = tiposEmp.filter((t) => t.activo || t.id === u.tipo_empleado_id)
  const operativo = tipoU ? tipoU.operativo : u.rol === 'planta'
  // Operaciones: cualquier turno activo; administrativo: turnos fijos. Siempre aparece el que ya tiene
  const turnosSede = turnos.filter((t) => t.sede_id === u.sede_id
    && (t.id === u.turno_id || (t.activo !== false && (operativo || t.fijo))))
  const gruposSede = grupos.filter((g) => g.sede_id === u.sede_id)
  const turnoU = turnos.find((t) => t.id === u.turno_id)
  const turnoDelGrupo = u.rol === 'planta' && !!gruposSede.find((g) => g.id === u.grupo_id)?.turno_hoy_id
  const areasSede = areas.filter((a) => a.sede_id === u.sede_id)
  const esSuperOtro = u.rol === 'superadmin' && !soySuper
  const puedeActivar = editable && !esSuperOtro && u.id !== yo.id

  async function asignar(campo, valor) {
    setGuardando(campo)
    setAviso(null)
    try {
      await api(`/usuarios/${u.id}/asignar`, { method: 'POST', body: { [campo]: valor === '' ? null : Number(valor) } })
      setAviso({ campo, ok: true, texto: 'Guardado' })
      onCambio()
    } catch (e) {
      setAviso({ campo, ok: false, texto: e.message })
    } finally {
      setGuardando(null)
    }
  }
  async function reactivar() {
    if (!await confirmar(`¿Reactivar a ${u.nombre}? Podrá volver a iniciar sesión.`)) return
    try {
      await api(`/usuarios/${u.id}/asignar`, { method: 'POST', body: { activo: true } })
      onCambio()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
    }
  }

  // Un renglón de «Asignación»: etiqueta, su lista y si se guardó
  const campo = (k, label, valor, opciones, vacio, Icono, bloqueado = false) => (
    <label className="emp-asig">
      <span className="emp-asig-tit"><Icono size={14} /> {label}</span>
      <select value={valor ?? ''} disabled={!editable || !u.activo || guardando === k || bloqueado} onChange={(e) => asignar(k, e.target.value)}>
        {vacio && <option value="">{vacio}</option>}
        {opciones.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
      </select>
      {aviso?.campo === k && <small className={aviso.ok ? 'ok' : 'error'}>{aviso.ok ? <CircleCheck size={12} /> : <TriangleAlert size={12} />} {aviso.texto}</small>}
    </label>
  )
  // Un renglón de «Cuenta y acceso»: icono, qué hace y para qué
  const opcion = (Icono, titulo, desc, onClick, { rojo = false, verde = false, deshabilitada = false } = {}) => (
    <button type="button" className={`emp-opcion ${rojo ? 'rojo' : ''} ${verde ? 'verde' : ''}`} onClick={onClick} disabled={deshabilitada}>
      <span className="emp-opcion-ico"><Icono size={16} /></span>
      <span><b>{titulo}</b><small>{desc}</small></span>
      <ChevronRight size={15} className="emp-opcion-ir" />
    </button>
  )

  return (
    <>
      <div className="emp-velo" onClick={onClose} aria-hidden="true" />
      <aside className="card emp-detalle" aria-label={`Ficha de ${u.nombre}`}>
        <button className="icon-btn plain emp-cerrar" onClick={onClose} title="Cerrar"><X size={16} /></button>
        <div className="emp-det-cab">
          <Avatar usuario={u} tam={64} />
          <div className="emp-det-quien">
            <b>{u.nombre}</b>
            {sub && <span>{sub}</span>}
            <div className="emp-det-chips">
              {u.numero_empleado && <span><IdCard size={12} /> {u.numero_empleado}</span>}
              <span className={`emp-tipo r-${u.rol}`}>{u.tipo_usuario_nombre || ROLES[u.rol]}</span>
              {u.microsoft_vinculado && <span className="chip-ms"><Cloud size={11} /> Microsoft</span>}
              <Estado u={u} />
            </div>
          </div>
        </div>

        <div className="emp-acciones">
          {editable && <button className="btn btn-sm btn-primary" onClick={onEditar}><Pencil size={14} /> Editar datos</button>}
          <button className="btn btn-sm" onClick={onCalendario}><CalendarDays size={14} /> Calendario</button>
          {editable && <button className="btn btn-sm" onClick={onSaldos}><Scale size={14} /> Saldos y ajustes</button>}
        </div>

        <section className="emp-sec">
          <div className="emp-sec-tit"><SlidersHorizontal size={14} /> Asignación</div>
          <div className="emp-asigs">
            {['oficina', 'planta'].includes(u.rol) && campo('tipo_empleado_id', 'Tipo de empleado', u.tipo_empleado_id, TIPOS_EMPLEADO, u.tipo_empleado_id ? null : 'Sin tipo', IdCard)}
            {campo('jefe_id', 'Jefe directo', u.jefe_id, jefes, 'Sin jefe', UserRound)}
            {u.rol === 'planta' && campo('grupo_id', 'Grupo', u.grupo_id, gruposSede, 'Sin grupo', Users)}
            {campo('turno_id', 'Turno', u.turno_id, turnosSede, 'Sin turno', Clock, turnoDelGrupo)}
            {u.rol === 'planta' && (editable || u.subgrupo_id) && campo('subgrupo_id', 'Área', u.subgrupo_id,
              areasSede.length || !u.subgrupo_id ? areasSede : [{ id: u.subgrupo_id, nombre: u.subgrupo_nombre }], 'Sin área', Layers)}
            <div className="emp-asig">
              <span className="emp-asig-tit"><Briefcase size={14} /> Horas por jornada</span>
              <span className="emp-asig-valor" title="Las horas que trabaja por día; vienen de su turno">
                {turnoU ? `${turnoU.horas_jornada} h al día` : 'Sin turno'}</span>
            </div>
          </div>
          {!u.activo && <small className="muted">Está inactivo: reactívalo para cambiar su asignación.</small>}
        </section>

        <section className="emp-sec">
          <div className="emp-sec-tit"><ShieldCheck size={14} /> Cuenta y acceso</div>
          <div className="emp-opciones">
            {u.activo && puedePassword && opcion(KeyRound, 'Restablecer contraseña', 'Genera una temporal de 6 dígitos y cierra sus sesiones', onPassword)}
            {u.activo && !puedePassword && u.id !== yo.id && opcion(KeyRound, 'Restablecer contraseña', 'No aplica: entra con su cuenta de Microsoft', null, { deshabilitada: true })}
            {u.activo && qrSede && opcion(QrCode, 'QR para caseta', 'Con él caseta registra sus entradas y salidas', onQr)}
            {opcion(IdCard, 'Imprimir tarjeta', 'Gafete con foto, datos y QR', onTarjeta)}
            {u.activo && puedeActivar && opcion(UserX, 'Desactivar empleado', 'Ya no podrá iniciar sesión; se conserva su historial', onDesactivar, { rojo: true })}
            {!u.activo && puedeActivar && opcion(UserCheck, 'Reactivar empleado', 'Vuelve a poder iniciar sesión', reactivar, { verde: true })}
          </div>
        </section>

        <section className="emp-sec">
          <div className="emp-sec-tit"><IconoCategoria cat="vacaciones" size={14} /> Vacaciones</div>
          <div className="emp-saldo">
            <b>{periodos === null ? '…' : num(Math.round(saldo * 100) / 100)}</b>
            <span>{enHoras ? 'horas' : 'días'} disponibles</span>
            {porVencer && u.activo && <em><Hourglass size={12} /> {enHoras ? `${num(porVencer.horas_disponible)} h` : num(porVencer.dias_disponible)} vencen el {fmtFecha(porVencer.fecha_vencimiento, false)}</em>}
          </div>
          {periodos === null ? <div className="muted">Cargando…</div> : vigentes.map((x) => {
            const total = x.horas_total || 1
            const pct = (h) => `${Math.max(0, Math.min(100, (h / total) * 100))}%`
            const pend = x.horas_solicitado + x.horas_borrador
            return (
              <div key={x.id} className="fp-periodo">
                <div className="fp-per-cab">
                  <b>Periodo {x.numero}</b>
                  <small>vence {fmtFecha(x.fecha_vencimiento, false)}</small>
                </div>
                <div className="fp-barra" aria-hidden="true"><i style={{ width: pct(x.horas_validado) }} /><i className="pend" style={{ width: pct(pend) }} /></div>
                <div className="fp-nums">
                  <span><small>Le tocan</small>{enDias(x.horas_total, x.horas_por_dia, x.saldo_en_horas)}</span>
                  <span><small>Tomados</small>{enDias(x.horas_validado, x.horas_por_dia, x.saldo_en_horas)}</span>
                  <span><small>Por aprobar</small>{enDias(pend, x.horas_por_dia, x.saldo_en_horas)}</span>
                  <span className="fuerte"><small>Le quedan</small>{enDias(Math.max(x.horas_disponible, 0), x.horas_por_dia, x.saldo_en_horas)}</span>
                </div>
                <div className={`fp-bloque ${x.bloque_cumplido ? 'ok' : 'falta'}`}>
                  {x.bloque_cumplido ? <CircleCheck size={13} /> : <TriangleAlert size={13} />}
                  {x.bloque_cumplido ? `Periodo largo cumplido (${x.minimo_dias} días seguidos)` : `Le falta su periodo largo: ${x.minimo_dias} días seguidos`}
                </div>
              </div>
            )
          })}
          {periodos !== null && !vigentes.length && <div className="muted">Sin periodos vigentes.</div>}
        </section>

        <section className="emp-sec">
          <div className="emp-sec-tit"><Briefcase size={14} /> Datos laborales</div>
          <dl className="da-datos">
            {dato('Ingreso', u.fecha_ingreso && `${fmtFecha(u.fecha_ingreso, false)} · ${u.antiguedad_anios} año${u.antiguedad_anios === 1 ? '' : 's'}`)}
            {dato('Sede', u.sede_nombre)}
            {dato('Personas a cargo', u.es_jefe ? String(u.total_a_cargo) : null)}
            {dato('Jefes del grupo', !u.jefe_nombre && u.jefes_grupo_nombres?.length ? u.jefes_grupo_nombres.join(', ') : null, true)}
            {dato('Último acceso', u.ultimo_acceso && fmtFecha(u.ultimo_acceso))}
            {dato('Baja', !u.activo && u.fecha_baja && fmtFecha(u.fecha_baja, false))}
          </dl>
        </section>

        <section className="emp-sec">
          <div className="emp-sec-tit"><UserRound size={14} /> Contacto</div>
          <dl className="da-datos">
            {dato('Correo', u.email, true)}
            {dato('Correo personal', u.email_personal, true)}
            {dato('Teléfono', u.telefono)}
            {dato('Nacimiento', u.fecha_nacimiento && fmtFecha(u.fecha_nacimiento, false))}
            {dato('Dirección', u.direccion, true)}
            {dato('Contacto de emergencia', u.contacto_nombre && [u.contacto_nombre, u.contacto_telefono].filter(Boolean).join(' · '), true)}
          </dl>
          {!u.email && !u.email_personal && !u.telefono && !u.direccion && <div className="muted">Sin datos de contacto.</div>}
        </section>
      </aside>
    </>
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
    setForm((f) => ({ ...f, sede_id: nueva, turno_id: '', grupo_id: '', jefe_id: '', tipo_empleado_id: '' }))
  }
  const [error, setError] = useState('')
  const [departamentos, setDepartamentos] = useState([])
  useEffect(() => { api('/departamentos').then(setDepartamentos).catch(() => {}) }, [])
  // Tipos de usuario: los del sistema (su clave es el rol) y los creados por GH (se basan en un rol)
  const [tiposUsuario, setTiposUsuario] = useState([])
  useEffect(() => { api('/tipos-usuario').then((d) => setTiposUsuario(d.tipos || [])).catch(() => {}) }, [])
  const valorTipo = form.tipo_usuario_id ? `t${form.tipo_usuario_id}` : form.rol
  function cambiarTipoUsuario(e) {
    const v = e.target.value
    const t = v.startsWith('t') ? tiposUsuario.find((x) => `t${x.id}` === v) : null
    setForm((f) => ({ ...f, rol: t ? t.base : v, tipo_usuario_id: t ? t.id : '' }))
  }
  // Puestos ya registrados, para autocompletar (sin repetir mayúsculas/minúsculas)
  const [puestos, setPuestos] = useState([])
  useEffect(() => {
    api('/usuarios', { query: { saldo: false } }).then((us) => {
      const vistos = new Map()
      us.forEach((u) => { const t = (u.puesto || '').trim(); if (t && !vistos.has(t.toLowerCase())) vistos.set(t.toLowerCase(), t) })
      setPuestos([...vistos.values()].sort((a, b) => a.localeCompare(b, 'es')))
    }).catch(() => {})
  }, [])
  const [jefes, setJefes] = useState([])
  const [foto, setFoto] = useState(null)            // nueva foto (data URL) traída de Microsoft
  const [fotoEditada, setFotoEditada] = useState(false)  // la cambió alguien aquí: también va a su perfil de Microsoft
  const [quitarFoto, setQuitarFoto] = useState(false)
  const [ms, setMs] = useState({ buscando: false, error: '', resultado: null })
  const [registrando, setRegistrando] = useState(false)
  const [temporalJefe, setTemporalJefe] = useState(null) // jefe recién registrado: muestra su contraseña temporal
  useEffect(() => {
    if (!sedeId) return setJefes([])
    api('/jefes', { query: { sede_id: sedeId } }).then((js) => setJefes(js.filter((j) => j.id !== inicial.id))).catch(() => {})
  }, [sedeId])
  // Tipo de empleado (Configuración → Tipos de empleado). Operaciones (va en grupos): cualquier turno activo;
  // administrativo: un turno fijo (p. ej. Oficina)
  const [tiposEmp, setTiposEmp] = useState([])
  useEffect(() => {
    if (!sedeId) return setTiposEmp([])
    api('/tipos-empleado', { query: { sede_id: sedeId } }).then(setTiposEmp).catch(() => setTiposEmp([]))
  }, [sedeId])
  const turnoActual = turnos.find((x) => String(x.id) === String(form.turno_id))
  // En el alta se elige a fuerzas; al editar, si no tiene, el que le toca por su tipo de usuario
  const tipoSel = tiposEmp.find((x) => String(x.id) === String(form.tipo_empleado_id))
    || (inicial.id ? tiposEmp.find((x) => x.clave === (form.rol === 'planta' ? 'operaciones' : 'administrativo')) : null)
  const operativo = tipoSel ? tipoSel.operativo : form.rol === 'planta'
  const tiposEmpOpc = tiposEmp.filter((x) => x.activo || x.id === tipoSel?.id)
  const turnosTipo = turnos.filter((x) => x.activo !== false && (operativo || x.fijo))
  function cambiarTipoEmpleado(e) {
    const tipo = tiposEmp.find((x) => String(x.id) === e.target.value)
    if (!tipo) return
    const ciclo = tipo.operativo
    const vale = (x) => x && x.activo !== false && (ciclo || x.fijo)
    const t = vale(turnoActual) ? turnoActual : turnos.find((x) => vale(x) && (!ciclo || !x.fijo))
    setForm((f) => ({
      ...f, tipo_empleado_id: tipo.id, turno_id: t ? t.id : '', grupo_id: ciclo ? f.grupo_id : '',
      rol: f.tipo_usuario_id ? f.rol : ciclo && f.rol === 'oficina' ? 'planta' : (!ciclo && f.rol === 'planta' ? 'oficina' : f.rol),
    }))
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  // Operaciones: su área (es su departamento) y su grupo deciden quién lo aprueba y su turno
  const [areasSede, setAreasSede] = useState([])
  useEffect(() => {
    if (!sedeId) return setAreasSede([])
    api('/areas').then((as) => setAreasSede(as.filter((a) => a.sede_id === sedeId))).catch(() => setAreasSede([]))
  }, [sedeId])
  const ops = operativo && form.rol === 'planta'
  const areaSel = ops ? areasSede.find((a) => a.nombre === form.departamento) : null
  const grupoSel = ops ? grupos.find((g) => String(g.id) === String(form.grupo_id)) : null
  // Con grupo, lo aprueba el encargado de su área en ese grupo (sin área, los jefes del grupo)
  const encargados = !grupoSel ? null
    : areaSel ? ((areaSel.jefes_por_grupo || []).find((x) => x.grupo_id === grupoSel.id)?.jefes || []) : (grupoSel.jefes || [])
  const jefeActual = jefes.find((j) => String(j.id) === String(form.jefe_id))
  // Con un grupo que tiene horario, el turno no se elige: toma el que tiene el grupo en ese momento
  const turnoGrupo = form.rol === 'planta' ? grupos.find((g) => String(g.id) === String(form.grupo_id))?.turno_hoy_id ?? null : null
  const elegirGrupo = (e) => {
    const g = grupos.find((x) => String(x.id) === e.target.value)
    setForm({ ...form, grupo_id: e.target.value, turno_id: g?.turno_hoy_id ?? form.turno_id })
  }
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
      if (r.foto) { setFoto(r.foto); setFotoEditada(false); setQuitarFoto(false) }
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
        const n = await preguntar(e.message, { titulo: `Número de nómina de ${r.jefe.nombre}`, aceptar: 'Registrar' })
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
    const faltan = [!(form.nombre || '').trim() && 'Nombre completo', ['oficina', 'planta'].includes(form.rol) && !tipoSel && 'Tipo de empleado',
      !(form.numero_empleado || '').trim() && 'Número de nómina', !form.fecha_ingreso && 'Fecha de ingreso',
      !inicial.id && !operativo && !(form.email || '').trim() && 'Correo corporativo'].filter(Boolean)
    if (faltan.length) {
      setError(`Falta capturar: ${faltan.join(', ')}.`)
      return
    }
    const body = {
      ...form,
      turno_id: turnoGrupo || (form.turno_id ? Number(form.turno_id) : null),
      grupo_id: form.rol === 'planta' && form.grupo_id ? Number(form.grupo_id) : null,
      jefe_id: grupoSel ? null : form.jefe_id ? Number(form.jefe_id) : null,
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
      tipo_usuario_id: form.tipo_usuario_id ? Number(form.tipo_usuario_id) : null,
      tipo_empleado_id: ['oficina', 'planta'].includes(form.rol) && tipoSel ? tipoSel.id : null,
      sedes_admin: soySuper && form.rol === 'gerencia_gh' ? (form.sedes_admin || []).filter((x) => x !== sedeId) : (soySuper ? [] : null),
      password: null,
      microsoft_oid: form.microsoft_oid || null,
      foto: foto || null,
      quitar_foto: quitarFoto,
      foto_a_microsoft: !!foto && fotoEditada,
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
      <div className="ef">
      {/* Lo más importante primero: quién es y su trabajo */}
      <div className="ef-identidad">
        <FotoEmpleado src={fotoActual} nombre={form.nombre} deshabilitado={accesoProtegido}
          onCambio={(dataUrl) => { setFoto(dataUrl); setFotoEditada(true); setQuitarFoto(false) }}
          onQuitar={() => { setFoto(null); setFotoEditada(false); setQuitarFoto(true) }} />
        <div className="ef-identidad-campos">
          <div className="ef-identidad-arriba">
            <label className="campo ef-nombre">Nombre completo
              <input value={form.nombre} onChange={set('nombre')} placeholder="Nombre y apellidos" />
            </label>
            <label className={`ef-activo ${form.activo ? 'si' : ''}`}>
              <input type="checkbox" checked={form.activo} onChange={set('activo')} disabled={accesoProtegido} />
              <span>{form.activo ? 'Activo' : 'Inactivo'}</span>
            </label>
          </div>
          <div className="ef-fila3">
            <label className="campo">Tipo de empleado
              <select value={tipoSel?.id ?? ''} onChange={cambiarTipoEmpleado} disabled={!sedeId} className={tipoSel ? '' : 'falta'}>
                {!tipoSel && <option value="">Selecciona…</option>}
                {tiposEmpOpc.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
              </select>
            </label>
            <label className="campo">Número de nómina
              <input value={form.numero_empleado} onChange={set('numero_empleado')} placeholder="Ej. 2001" />
            </label>
            <label className="campo">Fecha de ingreso<input type="date" value={form.fecha_ingreso || ''} onChange={set('fecha_ingreso')} /></label>
          </div>
          {!operativo && (
            <div className="campo">
              <span>Correo corporativo</span>
              <div className="ms-buscar">
                <input type="email" value={form.email} onChange={set('email')} placeholder="nombre@o-tek.com" disabled={accesoProtegido}
                  onKeyDown={(e) => { if (e.key === 'Enter' && graph) { e.preventDefault(); buscarMicrosoft() } }} />
                <button className="btn ef-sincronizar" onClick={buscarMicrosoft} type="button"
                  disabled={!graph || ms.buscando || accesoProtegido || !(form.email || '').includes('@')}
                  title={graph ? 'Trae nombre, puesto, jefe, sede y foto desde Microsoft 365'
                    : 'La conexión con Microsoft (Graph) no está configurada en este servidor'}>
                  <RefreshCw size={15} className={ms.buscando ? 'girando' : ''} /> {ms.buscando ? 'Sincronizando…' : 'Sincronizar datos'}
                </button>
              </div>
            </div>
          )}
          <div className="ef-fila3">
            <label className="campo">Puesto<input value={form.puesto || ''} onChange={set('puesto')} placeholder="Ej. Supervisor de manufactura" list="ef-puestos" autoComplete="off" />
              <datalist id="ef-puestos">{puestos.map((x) => <option key={x} value={x} />)}</datalist></label>
            {ops ? (
              <label className="campo">Área
                <select value={areaSel ? areaSel.nombre : ''} className={areaSel ? '' : 'falta'}
                  onChange={(e) => setForm((f) => ({ ...f, departamento: e.target.value, ...(e.target.value ? {} : { grupo_id: '' }) }))}>
                  <option value="">{form.departamento && !areaSel ? `Sin área (antes: ${form.departamento})` : 'Sin área'}</option>
                  {areasSede.map((a) => <option key={a.id} value={a.nombre}>{a.nombre}</option>)}
                </select>
              </label>
            ) : (
              <label className="campo">Departamento
                <select value={departamentos.includes(form.departamento) ? form.departamento : ''} onChange={set('departamento')}>
                  <option value="">{form.departamento && !departamentos.includes(form.departamento) ? `Elige (antes: ${form.departamento})` : 'Selecciona…'}</option>
                  {departamentos.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </label>
            )}
            <label className="campo">Sede
              <select value={form.sede_id || ''} onChange={cambiarSede} disabled={!puedeCambiarSede}
                title={puedeCambiarSede ? undefined : 'Solo un super administrador puede cambiar a un empleado de sede.'}>
                <option value="">Selecciona…</option>
                {sedes.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
              </select>
            </label>
          </div>
          <div className="ef-fila3">
            {ops && (
              <label className="campo">Grupo
                <select value={form.grupo_id} onChange={elegirGrupo} disabled={!areaSel}>
                  <option value="">{areaSel ? 'Sin grupo' : 'Elige primero el área'}</option>
                  {grupos.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
                </select>
              </label>
            )}
            {encargados ? (
              <div className="campo"><span>{encargados.length > 1 ? 'Encargados (aprueban)' : 'Encargado (aprueba)'}</span>
                <div className={`ef-fijo ${encargados.length ? '' : 'vacio'}`} title={encargados.map((x) => x.nombre).join(', ') || undefined}>
                  <span>{encargados.length ? encargados.map((x) => x.nombre).join(', ') : 'Sin encargado'}</span></div>
              </div>
            ) : !operativo ? (
              <div className={`campo ${ops ? '' : 'ef-span2'}`}><span>Jefe directo (aprueba)</span>
                <div className={`ef-fijo ${jefeActual ? '' : 'vacio'}`} title="Se llena desde Microsoft al sincronizar">
                  <span>{jefeActual ? jefeActual.nombre : 'Sin jefe'}</span><Cloud size={12} className="ef-fijo-ico" /></div>
              </div>
            ) : (
              <label className="campo">Jefe directo (aprueba)
                <select value={form.jefe_id} onChange={set('jefe_id')}>
                  <option value="">Sin jefe</option>
                  {jefes.map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.puesto ? ` — ${x.puesto}` : ''}</option>)}
                </select>
              </label>
            )}
            {grupoSel ? (
              <div className="campo"><span>Turno (el de su grupo)</span>
                <div className="ef-fijo"><span>{turnos.find((t) => t.id === turnoGrupo)?.nombre || 'Hoy descansa'}</span></div>
              </div>
            ) : (
              <label className="campo">Turno
                <select value={form.turno_id} onChange={set('turno_id')}>
                  <option value="">Sin turno</option>
                  {(turnosTipo.some((t) => String(t.id) === String(form.turno_id)) || !form.turno_id ? turnosTipo : turnos)
                    .map((t) => <option key={t.id} value={t.id}>{t.nombre} ({t.hora_entrada.slice(0, 5)}-{t.hora_salida.slice(0, 5)} · {t.horas_jornada} h)</option>)}
                </select>
              </label>
            )}
          </div>
          {['medico', 'caseta'].includes(form.rol) && (
            <div className="alerta warn" style={{ margin: 0 }}>
              {form.rol === 'medico' ? 'El médico de planta' : 'El personal de caseta'} no pide vacaciones ni permisos en SIP-O: solo usa su apartado
              ({form.rol === 'medico' ? 'Consultas médicas' : 'Caseta'}).
            </div>
          )}
          {inicial.id && (
            <small className="ef-confirmo">
              {inicial.datos_confirmados
                ? `Confirmó sus datos personales el ${new Date(`${inicial.datos_confirmados.slice(0, 19)}Z`).toLocaleDateString('es-MX')}`
                : 'Aún no ha confirmado sus datos personales'}
            </small>
          )}
        </div>
      </div>

      {accesoProtegido && (
        <div className="alerta" style={{ margin: '10px 0 0' }}>
          Es un super administrador: puedes cambiar sus datos laborales y de vacaciones, pero su acceso (tipo de usuario, correos y si está activo) solo lo cambia otro super administrador.
        </div>
      )}
      {ms.error && <div className="alerta error" style={{ margin: '10px 0 0' }}>{ms.error}</div>}
      {r && (
        <div className="ms-resultado" style={{ marginTop: 10 }}>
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

      {/* Después, lo complementario: datos personales y contacto de emergencia */}
      <section className="ef-sec">
        <h4 className="ef-sec-tit"><span><UserRound size={14} /></span> Datos personales y contacto</h4>
        <div className="form-grid">
        <label className="campo">Fecha de nacimiento (cumpleaños)
          <input type="date" value={form.fecha_nacimiento || ''} onChange={set('fecha_nacimiento')} />
          <span className="muted" style={{ fontSize: 11 }}>En el calendario todos ven solo el día y el mes, nunca el año.</span>
        </label>
        <label className="campo">Teléfono<input type="tel" value={form.telefono || ''} onChange={set('telefono')} placeholder="Ej. 55 1234 5678" /></label>
        <label className="campo">Correo personal (opcional)
          <input type="email" value={form.email_personal || ''} onChange={set('email_personal')} placeholder="nombre@gmail.com" disabled={accesoProtegido} />
          <span className="muted" style={{ fontSize: 11 }}>También sirve para iniciar sesión, igual que el número de nómina.</span>
        </label>
        <label className="campo">Dirección<input value={form.direccion || ''} onChange={set('direccion')} placeholder="Calle, número, colonia, ciudad" /></label>
        <label className="campo">Contacto de emergencia (nombre)<input value={form.contacto_nombre || ''} onChange={set('contacto_nombre')} placeholder="Ej. María López (esposa)" /></label>
        <label className="campo">Número de contacto<input type="tel" value={form.contacto_telefono || ''} onChange={set('contacto_telefono')} placeholder="Ej. 55 8765 4321" /></label>
        </div>
      </section>

      {/* Al final: cuenta, acceso y permisos en el sistema */}
      <section className="ef-sec">
        <h4 className="ef-sec-tit"><span><KeyRound size={14} /></span> Cuenta y permisos</h4>
        <div className="form-grid">
        <label className="campo">Tipo de usuario
          <select value={valorTipo} onChange={cambiarTipoUsuario} disabled={accesoProtegido}>
            {Object.entries(ROLES).filter(([k]) => soySuper || accesoProtegido || k !== 'superadmin').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            {tiposUsuario.some((t) => !t.sistema) && (
              <optgroup label="Creados por GH">
                {tiposUsuario.filter((t) => !t.sistema).map((t) => <option key={t.id} value={`t${t.id}`}>{t.nombre}</option>)}
              </optgroup>
            )}
          </select>
          {form.rol === 'superadmin' && <span className="muted" style={{ fontSize: 11 }}>Acceso total, incluida la configuración de Microsoft.</span>}
          {form.rol === 'administrador' && <span className="muted" style={{ fontSize: 11 }}>Solo Ajustes de su sede: grupos, turnos, festivos y configuración. No ve empleados ni solicitudes de otros.</span>}
        </label>
        {soySuper && form.rol === 'gerencia_gh' && (
          <div className="campo full">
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
        )}
        </div>
      </section>
      </div>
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
  const cargar = () => api('/periodos', { query: { usuario_id: usuario.id } }).then(setPeriodos).catch((e) => avisar(e.message, { tipo: 'error' }))
  useEffect(() => { cargar() }, [])

  async function guardar() {
    try {
      await api(`/periodos/${edit.id}/ajuste`, { method: 'PUT', body: { ajuste_horas: Number(edit.ajuste_horas), nota_ajuste: edit.nota_ajuste, bloque_previo: !!edit.bloque_previo } })
      setEdit(null)
      cargar()
    } catch (e) {
      avisar(e.message, { tipo: 'error' })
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
                <td>{p.saldo_en_horas ? <>{num(p.horas_total)} h <span className="muted">({num(p.dias_total)} d)</span></>
                  : <>{num(p.dias_total)} d <span className="muted">({num(p.horas_total)} h)</span></>}</td>
                <td>{cantSaldo(p.saldo_en_horas, p.horas_validado + p.horas_solicitado + p.horas_borrador, p.dias_validado + p.dias_solicitado + p.dias_borrador, true)}</td>
                <td><b>{cantSaldo(p.saldo_en_horas, p.horas_disponible, p.dias_disponible, true)}</b></td>
                <td style={{ color: p.dias_perdidos > 0 ? 'var(--danger)' : undefined }}>{p.dias_perdidos > 0 ? cantSaldo(p.saldo_en_horas, p.horas_perdidas, p.dias_perdidos, true) : '—'}</td>
                <td style={{ color: p.vigente || p.futuro ? '' : 'var(--danger)' }}>{fmtFecha(p.fecha_vencimiento, false)}</td>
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
    if (!await confirmar(`¿Restablecer la contraseña de ${usuarios.length} empleado(s)? Sus contraseñas actuales dejarán de funcionar y se cerrarán sus sesiones.`, { peligro: true })) return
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
