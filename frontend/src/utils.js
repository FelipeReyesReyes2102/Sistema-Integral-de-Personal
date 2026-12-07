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
export const sinVacaciones = (u) => ['medico', 'caseta'].includes(u?.rol)
/** Pantalla de inicio de cada tipo de usuario. */
export const inicioDe = (u) => (u?.rol === 'medico' ? '/consultas' : u?.rol === 'caseta' ? '/caseta' : '/')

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

export const CATEGORIAS = {
  vacaciones: { label: 'Vacaciones', color: '#2f6db5' },
  home_office: { label: 'Home office', color: '#7c3aed' },
  llegada_tarde: { label: 'Llegada tarde', color: '#8e44ad' },
  salida_temprana: { label: 'Salida temprana', color: '#e67e22' },
  salida_intermedia: { label: 'Salida durante la jornada', color: '#c2185b' },
  otro_permiso: { label: 'Otros permisos', color: '#6d4c41' },
  consulta: { label: 'Consulta médica', color: '#00897b' },
  consulta_medica: { label: 'Consulta médica (permiso)', color: '#00897b' },
  incapacidad: { label: 'Incapacidad', color: '#b23c17' },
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
export function estiloEvento(cat, estado) {
  const color = CATEGORIAS[cat]?.color || '#888'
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
  for (const [f, v] of vacs) agregar(f, { cat: 'vacaciones', estado: v.estado, id: v.id, anterior: !!v.anterior, usuario_id: v.usuario_id })
  for (const p of datos?.permisos || []) {
    const cat = p.cat || (p.tipo === 'salida_de_equipo' ? 'salida_equipo' : p.tipo)
    agregar(p.fecha, { cat, tipo_nombre: p.tipo_nombre, estado: p.estado, id: p.id, hora_inicio: p.hora_inicio, hora_fin: p.hora_fin,
      permiso: esPermisoCat(cat), usuario_id: p.usuario_id })
  }
  for (const i of datos?.incapacidades || []) agregar(i.fecha, { cat: 'incapacidad', estado: i.estado, id: i.id, usuario_id: i.usuario_id })
  for (const c of datos?.consultas || []) {
    agregar(c.fecha, { cat: 'consulta', estado: 'registrada', id: c.id, hora_inicio: c.hora_inicio, hora_fin: c.hora_fin, usuario_id: c.usuario_id })
  }
  return mapa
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
