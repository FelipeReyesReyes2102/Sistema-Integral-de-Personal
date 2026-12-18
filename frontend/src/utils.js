export const ESTADOS = {
  borrador: 'Borrador',
  solicitado: 'Solicitado',
  validado: 'Validado',
  rechazado: 'Rechazado',
  cancelado: 'Cancelado',
}

export const TIPOS_PERMISO = {
  llegada_tarde: 'Llegada tarde',
  salida_temprana: 'Salida temprana',
  salida_intermedia: 'Salida durante la jornada',
  consulta_medica: 'Consulta médico de planta',
  home_office: 'Home office',
}

export const TIPOS_NOMINA = {
  con_goce: 'Con goce de sueldo',
  sin_goce: 'Sin goce de sueldo',
  reposicion: 'Reposición de tiempo',
}

export const ROLES = {
  superadmin: 'Super administrador', gerencia_gh: 'Gerencia GH', admin: 'GH', administrador: 'Administrador', oficina: 'Oficinas', planta: 'Planta',
  medico: 'Médico de planta', caseta: 'Caseta',
}

/** ¿Tiene alguna de estas funciones? (Configuración → Tipos de usuario; el servidor manda la lista completa) */
export const puede = (u, ...funciones) => funciones.some((f) => (u?.permissions || []).includes(f))
/** Funciones de cada pestaña de Configuración */
// Rol de trabajo (Mi personal): el rol de turnos, los grupos y las áreas
export const ROL_TRABAJO_PESTANAS = { rol: ['configuracion.rol'], grupos: ['configuracion.grupos'], areas: ['configuracion.grupos'] }
export const puedeRolTrabajo = (u) => puede(u, 'configuracion.rol', 'configuracion.grupos')
export const CONFIG_PESTANAS = {
  turnos: ['configuracion.turnos'], tipos_empleado: ['configuracion.tipos_empleado'], festivos: ['configuracion.festivos'],
  antiguedad: ['configuracion.vacaciones'], politica: ['configuracion.vacaciones'],
  permisos: ['configuracion.permisos'], flujos: ['configuracion.permisos'], departamentos: ['configuracion.departamentos'],
  correo: ['configuracion.correo'], reglas: ['configuracion.vacaciones'], tipos: ['seguridad.tipos'],
}
export const puedeConfig = (u) => puede(u, ...new Set(Object.values(CONFIG_PESTANAS).flat()))

/** GH, Gerencia GH o super administrador (el super administrador tiene acceso a todo). */
export const esAdmin = (u) => ['admin', 'gerencia_gh', 'superadmin'].includes(u?.rol)
export const esSuperAdmin = (u) => u?.rol === 'superadmin'
/** Puede cambiar los Ajustes de su sede: GH, Gerencia GH, super administrador y Administrador. */
export const esConfig = (u) => esAdmin(u) || u?.rol === 'administrador'
/** Médico de planta o usuario al que GH le permitió registrar consultas médicas. */
export const esMedico = (u) => u?.rol === 'medico' || !!u?.puede_consultas
/** Personal de caseta (y GH): permisos validados del día y registro de retardos. */
export const esCaseta = (u) => u?.rol === 'caseta' || esAdmin(u)
/** Salida de equipo de cómputo (F-630-03, revisión de TI y caseta): apagada; ahora es el permiso «Salida de equipo».
 *  Para reactivarla, poner true (y HABILITADO en backend/app/equipos.py). */
export const SALIDAS_EQUIPO = false
/** Caseta: pestaña «Equipos» (códigos de barras de equipos) y apartado «Proveedores y visitas», ocultos por ahora.
 *  Para mostrarlos otra vez, poner true. Los datos y el backend no cambian. */
export const CASETA_EQUIPOS = false
export const CASETA_VISITAS = false

/** TI (y GH / super administrador): revisión de las salidas de equipo de cómputo. */
export const esTI = (u) => SALIDAS_EQUIPO && (!!u?.puede_ti || u?.rol === 'superadmin')  // GH sin la casilla de TI no ve todas las salidas
/** El médico de planta y caseta no piden vacaciones ni permisos: solo usan su apartado. */
/** Texto de un cumpleaños o aniversario del calendario. */
export const textoCumple = (c) => (c.tipo === 'aniversario'
  ? `${nombreCorto(c.nombre)} · ${c.anios} año${c.anios === 1 ? '' : 's'} en la empresa`
  : c.propio ? '¡Tu cumpleaños!' : nombreCorto(c.nombre))

/** Última vez que la persona abrió «Mis solicitudes» (hora del servidor), para avisar de cambios. */
const claveVistas = (u) => `sip-solicitudes-vistas-${u?.id}`
export const vistasDesde = (u) => { try { return localStorage.getItem(claveVistas(u)) || '' } catch { return '' } }
export const marcarVistas = (u, ahora) => { try { if (ahora) localStorage.setItem(claveVistas(u), ahora) } catch { /* sin almacenamiento */ } }
export const sinVacaciones = (u) => !puede(u, 'calendario.propio', 'solicitudes.ver')
/** Pantalla de inicio de cada tipo de usuario. */
export const inicioDe = (u) => {
  if (u?.rol === 'medico' && puede(u, 'consultas.registrar')) return '/consultas'
  if (u?.rol === 'caseta' && puede(u, 'caseta.usar')) return '/caseta'
  // El primer módulo al que puede ingresar su tipo de usuario
  const opciones = [
    ['/', 'calendario.propio'], ['/mis-solicitudes', 'solicitudes.ver'], ['/aprobaciones', 'aprobaciones.sede'],
    ['/equipo', 'calendario.general'], ['/empleados', 'empleados.ver'], ['/consultas', 'consultas.registrar'],
    ['/caseta', 'caseta.usar'], ['/bitacora', 'bitacora.ver'],
  ]
  const hallada = opciones.find(([, f]) => puede(u, f))
  if (hallada) return hallada[0]
  if (u?.es_jefe) return '/aprobaciones'
  return puedeConfig(u) ? '/configuracion' : '/sin-acceso'
}

// Permisos que el empleado puede pedir (las consultas médicas las registra el médico)
export const TIPOS_PERMISO_SOLICITABLES = {
  llegada_tarde: 'Llegada tarde',
  salida_temprana: 'Salida temprana',
  salida_intermedia: 'Salida durante la jornada',
  home_office: 'Home office',
}

// Categorías de eventos del calendario (mismo color en todas las vistas)
/** Categorías del calendario que son permisos (para filtrar «permisos» como grupo). */
export const CATS_PERMISO = ['home_office', 'llegada_tarde', 'salida_temprana', 'salida_intermedia', 'otro_permiso']
// "Permiso" para el empleado: todo lo que pide como permiso salvo home office y la consulta con el médico de planta
// (llegar tarde, salir temprano, no asistir a planta y los tipos que agregue la sede)
// (la salida de equipo se pide como permiso, pero no cuenta como permiso)
export const esPermisoCat = (cat) => !!cat && !['home_office', 'consulta_medica', 'consulta', 'vacaciones', 'incapacidad',
  'equipo', 'salida_equipo', 'salida_de_equipo'].includes(cat)
export const PERMISO_CAPA = { label: 'Permisos', color: '#8b5a2b' }

// Excepciones a las reglas de vacaciones que el empleado puede pedir: se autorizan hasta que aprueban su jefe y GH
export const DESVIACIONES = {
  adelanto: { nombre: 'Adelanto de vacaciones', opcion: 'Pedir adelanto de días',
    detalle: () => 'Los días que te faltan salen de tu siguiente periodo.' },
  periodo_corto: { nombre: 'Periodo largo más corto', opcion: 'Tomarlos como tu periodo largo',
    detalle: (minimo) => `Con menos de ${minimo} días seguidos.` },
}

export const CATEGORIAS = {
  vacaciones: { label: 'Vacaciones', color: '#2f6db5' },
  home_office: { label: 'Home office', color: '#7c3aed' },
  llegada_tarde: { label: 'Llegada tarde', color: '#d97706' },
  salida_tarde: { label: 'Salida tarde', color: '#4d7c0f' },
  entrada: { label: 'Entrada', color: '#0891b2' },
  salida: { label: 'Salida', color: '#4338ca' },
  salida_temprana: { label: 'Salida temprana', color: '#e67e22' },
  salida_intermedia: { label: 'Salida durante la jornada', color: '#c2185b' },
  otro_permiso: { label: 'Otros permisos', color: '#6d4c41' },
  consulta: { label: 'Consulta médica', color: '#00897b' },
  consulta_medica: { label: 'Consulta médica (permiso)', color: '#00897b' },
  incapacidad: { label: 'Incapacidad', color: '#b23c17' },
  hora_extra: { label: 'Horas extra', color: '#0369a1' },
  equipo: { label: 'Salida de equipo', color: '#455a64' },
  salida_equipo: { label: 'Salida de equipo', color: '#546e7a' },
  festivo: { label: 'Festivo', color: '#e53935' },
  cumpleanos: { label: 'Cumpleaños y aniversarios', color: '#ec407a' },
  aniversario: { label: 'Aniversario', color: '#c99a06' },
}

/** Nombre visible del tipo de un permiso (los agregados por la sede traen su nombre del backend). */
export const nombreTipo = (p) => p?.tipo_nombre || TIPOS_PERMISO[p?.tipo] || p?.tipo || ''

/** "2 día(s) por mes", "8 h por año", "3 día(s) en total". */
export function textoLimite(t) {
  if (!t?.limite_cantidad) return 'Sin límite'
  const unidad = t.limite_unidad === 'horas' ? 'h' : t.modalidad === 'horas' ? 'permiso(s)' : 'día(s)'
  const periodo = { mes: 'por mes', anio: 'por año' }[t.limite_periodo] || 'en total'
  return `${Number(t.limite_cantidad).toLocaleString('es-MX')} ${unidad} ${periodo}`
}

/** Estilo de un evento según su estado: validado = sólido, solicitado = tenue, borrador = contorno. */
// Vacaciones de otro periodo (no el que está en curso): azul marino casi negro
export const AZUL_OTRO_PERIODO = '#132042'

export function estiloEvento(cat, estado, colorPropio) {
  const color = colorPropio || CATEGORIAS[cat]?.color || '#888'
  if (estado === 'borrador') return { background: '#fff', color, boxShadow: `inset 0 0 0 1.5px ${color}` }
  if (estado === 'solicitado') return { background: `${color}38`, color: '#1d2433', boxShadow: `inset 0 0 0 1px ${color}80` }
  return { background: color, color: '#fff' }
}

/** Colores por estado para el calendario de Mis vacaciones: pendiente en naranja fuerte y aprobado en verde. */
/** Solo el primer nombre y el primer apellido: "Jose Antonio Lanuza Razo" → "Jose Lanuza". */
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'san', 'van', 'von'])
export function nombreCorto(nombre) {
  const p = String(nombre || '').trim().split(/\s+/).filter(Boolean)
  if (p.length <= 2) return p.join(' ')
  // Se asume que los dos últimos bloques son los apellidos; las partículas (de, la, del…) van con el apellido
  let i = p.length - 2
  while (i > 1 && PARTICULAS.has(p[i - 1].toLowerCase())) i -= 1
  const paterno = p.slice(i, p.length - 1)
  return [p[0], ...paterno].join(' ')
}

export function estiloEstado(cat, estado) {
  if (estado === 'solicitado') return { background: '#ea580c', color: '#fff', boxShadow: '0 1px 2px rgba(234, 88, 12, .35)' }
  if (estado === 'validado') return { background: '#16a34a', color: '#fff' }
  return estiloEvento(cat, estado)
}

/** Eventos de un día a partir de la respuesta de /api/calendario, agrupados por fecha. */
export function eventosPorFecha(datos) {
  const mapa = {}
  const agregar = (f, e) => (mapa[f] ||= []).push(e)
  // Vacaciones: {fecha: {...}} de una persona, o [{fecha, usuario_id, ...}] de todo un equipo
  const vacs = Array.isArray(datos?.vacaciones) ? datos.vacaciones.map((v) => [v.fecha, v]) : Object.entries(datos?.vacaciones || {})
  for (const [f, v] of vacs) agregar(f, { cat: 'vacaciones', estado: v.estado, id: v.id, anterior: !!v.anterior, periodo: v.periodo, usuario_id: v.usuario_id })
  // Con `asistencia` (Calendario general) la llegada tarde y la salida temprana van en su entrada y su salida del día,
  // no con los permisos
  const conAsistencia = Array.isArray(datos?.asistencia)
  for (const p of datos?.permisos || []) {
    const cat = p.cat || (p.tipo === 'salida_de_equipo' ? 'salida_equipo' : p.tipo)
    if (cat === 'salida_equipo') continue  // la salida de equipo ya no se usa: no se muestra
    if (conAsistencia && ['llegada_tarde', 'salida_temprana'].includes(cat)) continue
    agregar(p.fecha, { cat, tipo_nombre: p.tipo_nombre, estado: p.estado, id: p.id, hora_inicio: p.hora_inicio, hora_fin: p.hora_fin,
      permiso: esPermisoCat(cat), usuario_id: p.usuario_id })
  }
  // Entrada y salida de cada día (registros de caseta, llegadas tarde, salidas temprano y tarde) con su semáforo
  for (const a of datos?.asistencia || []) {
    agregar(a.fecha, { ...a, cat: a.lado, estado: 'registrada', usuario_id: a.usuario_id })
  }
  for (const i of datos?.incapacidades || []) agregar(i.fecha, { cat: 'incapacidad', estado: i.estado, id: i.id, usuario_id: i.usuario_id })
  // Horas de más autorizadas: hora extra (pago) o tiempo por tiempo (repone horas que debe)
  for (const x of datos?.horas_extra || []) {
    agregar(x.fecha, { cat: 'hora_extra', estado: 'registrada', tipo_nombre: x.destino === 'tiempo' ? 'Tiempo por tiempo' : 'Horas extra',
      destino: x.destino, horas: x.horas, confirmada: x.confirmada, hora_inicio: x.hora_inicio, hora_fin: x.hora_fin, usuario_id: x.usuario_id })
  }
  for (const c of datos?.consultas || []) {
    agregar(c.fecha, { cat: 'consulta', estado: 'registrada', id: c.id, hora_inicio: c.hora_inicio, hora_fin: c.hora_fin, usuario_id: c.usuario_id })
  }
  return mapa
}

/** Minutos entre dos horas "HH:MM" (si cruza la medianoche, al día siguiente). */
export function minutosEntre(a, b) {
  if (!a || !b) return 0
  const [h1, m1] = a.split(':').map(Number)
  const [h2, m2] = b.split(':').map(Number)
  const d = h2 * 60 + m2 - (h1 * 60 + m1)
  return d < 0 ? d + 1440 : d
}

/** 25 -> "25 min", 75 -> "1 h 15 min", 120 -> "2 h". */
export function fmtMinutos(m) {
  const n = Math.round(m || 0)
  if (n < 60) return `${n} min`
  return n % 60 ? `${Math.floor(n / 60)} h ${n % 60} min` : `${n / 60} h`
}

/** Minutos de una llegada tarde (de su entrada a la llegada) o de una salida tarde (de su salida a la hora en que salió). */
export const minutosTarde = (e) => (e.cat === 'salida_tarde' ? e.minutos || minutosEntre(e.hora_inicio, e.hora_fin) : minutosEntre(e.hora_inicio, e.hora_fin))

// Semáforo de la entrada y salida del día: cumplió (verde), por revisar (ámbar) o fuera de su horario (rojo)
export const SEMAFORO = { verde: '#16a34a', ambar: '#f59e0b', rojo: '#dc2626' }
export const RESULTADOS_ASISTENCIA = {
  entrada: {
    a_tiempo: 'A tiempo', tarde_con_permiso: 'Llegó tarde con permiso', pendiente: 'Llegada tarde por aprobar',
    sin_registro: 'Llegada tarde sin registro de caseta', fuera: 'Llegó después de lo autorizado', retardo: 'Retardo sin permiso',
    denegado: 'Se le negó el ingreso por retardo', acceso_caseta: 'Retardo, caseta lo dejó entrar',
    motivo_general: 'Llegó tarde por motivo general (sin retardo)',
  },
  salida: {
    a_tiempo: 'A tiempo', despues: 'Salió después de su hora', temprano_con_permiso: 'Salió temprano con permiso',
    pendiente: 'Salida temprana por aprobar', sin_registro: 'Salida temprana sin registro de caseta',
    fuera: 'Salió antes de lo autorizado', temprano: 'Salió temprano sin permiso',
  },
}

/** "08:50 · Retardo sin permiso (20 min tarde)". */
export function textoAsistencia(e) {
  const m = e.resultado === 'a_tiempo' || e.minutos == null ? ''
    : e.lado === 'entrada' ? (e.minutos > 0 ? ` (${fmtMinutos(e.minutos)} tarde)` : '')
      : e.minutos > 0 ? ` (${fmtMinutos(e.minutos)} después)` : e.minutos < 0 ? ` (${fmtMinutos(-e.minutos)} antes)` : ''
  return `${e.hora || '—'} · ${RESULTADOS_ASISTENCIA[e.lado]?.[e.resultado] || ''}${m}`
}

/** Horario de un evento para el detalle de un día: en la entrada y salida, su hora y cómo fue. */
export function horaEvento(e) {
  if (e.lado) return textoAsistencia(e)
  if (e.cat === 'llegada_tarde' && e.hora_inicio && e.hora_fin) return `Entrada ${e.hora_inicio} · llegó ${e.hora_fin} (${fmtMinutos(minutosTarde(e))})`
  if (e.cat === 'salida_tarde') return `Salida ${e.hora_inicio} · salió ${e.hora_fin} (${fmtMinutos(minutosTarde(e))})`
  return e.hora_inicio && e.cat !== 'home_office' ? e.hora_inicio : null
}

/** "1990-05-14" -> "14 de mayo" (los cumpleaños nunca muestran el año). */
export function diaMes(iso) {
  if (!iso) return ''
  return parseISO(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })
}

export const TIPOS_INCAPACIDAD = {
  enfermedad_general: 'Enfermedad general',
  riesgo_trabajo: 'Riesgo de trabajo',
  maternidad: 'Maternidad',
  otro: 'Otro',
}

export const ESTADOS_INCAPACIDAD = { solicitado: 'Por validar', validado: 'Validada', rechazado: 'Rechazada' }

export const RESULTADOS_CONSULTA = {
  regresa_labores: 'Regresa a sus labores',
  envia_casa: 'Se envía a casa',
  referido: 'Referido a clínica / IMSS',
}

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre',
  'Octubre', 'Noviembre', 'Diciembre']

export const DIAS_SEMANA = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa', 'Do']

/** "2024-08-12" -> Date local (sin desfase de zona horaria) */
export function parseISO(iso) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function toISO(date) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
}

export function fmtFecha(iso, conDia = true) {
  if (!iso) return ''
  const d = parseISO(iso)
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yy = String(d.getFullYear()).slice(-2)
  const dia = d.toLocaleDateString('es-MX', { weekday: 'short' }).replace('.', '')
  return conDia ? `${dia} ${dd}/${mm}/${yy}` : `${dd}/${mm}/${d.getFullYear()}`
}

export const hhmm = (t) => (t ? t.slice(0, 5) : '')

export function num(n, dec = 2) {
  if (n === null || n === undefined) return '0'
  return Number(Number(n).toFixed(dec)).toString()
}

export function horasEntre(ini, fin) {
  if (!ini || !fin) return 0
  const [h1, m1] = ini.split(':').map(Number)
  const [h2, m2] = fin.split(':').map(Number)
  let mins = h2 * 60 + m2 - (h1 * 60 + m1)
  if (mins <= 0) mins += 24 * 60
  return Math.round((mins / 60) * 100) / 100
}

export const hoyISO = () => toISO(new Date())

/** Datos de un empleado en un renglón; omite los que no llegan (caseta no recibe nómina, puesto ni departamento). */
export const datosEmp = (...partes) => partes.filter(Boolean).join(' · ')
export const noEmp = (n) => (n ? `No. ${n}` : null)

/** ¿Su saldo se muestra en horas? Solo si le aplica una política de horas activa (lo dice el empleado o sus periodos). */
export function enHoras(usuario, periodos) {
  if (periodos?.length) return !!periodos[0].saldo_en_horas
  return !!usuario?.saldo_en_horas
}

/** Una cantidad del saldo en su unidad: «96 h» con la política de horas activa, «12 día(s)» si no. */
export function cantSaldo(enH, horas, dias, corto = false) {
  return enH ? `${num(horas)} h` : `${num(dias)} ${corto ? 'd' : 'día(s)'}`
}
