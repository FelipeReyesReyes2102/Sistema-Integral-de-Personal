/**
 * EL REPORTE DEL EQUIPO EN PDF (mismo estilo que el reporte de proyecto de OMNIS): de un mes o de todo el año, de las
 * personas del Calendario general (con sus mismos filtros) o de una sola.
 *
 * Lleva: encabezado con el logo, el periodo, cifras clave en tarjetas, las situaciones a revisar (retardos sin permiso,
 * salidas temprano, vacaciones por aprobar), el resumen por persona y el detalle de los días con la entrada o la salida
 * fuera de lo normal (con el semáforo de la pantalla). Las cifras son las mismas del reporte en pantalla.
 *
 * LA LIBRERÍA DE PDF (jsPDF) SE CARGA SOLO AL PEDIR EL REPORTE: no pesa en la carga normal de la aplicación.
 */
import { ESTADOS, RESULTADOS_ASISTENCIA, fmtMinutos, num } from '../utils'

// ---- medidas y colores -------------------------------------------------------------------------------------------
const ANCHO_PAGINA = 210
const ALTO_PAGINA = 297
const MARGEN = 14
const ANCHO = ANCHO_PAGINA - 2 * MARGEN     // 182 mm útiles
const Y_MAX = ALTO_PAGINA - 18              // por debajo de esto va el pie
const COLOR = {
  azul: [31, 74, 134], tinta: [29, 36, 51], gris: [100, 116, 139], suave: [248, 250, 252], linea: [226, 232, 240],
  azulSuave: [231, 238, 248], blanco: [255, 255, 255], tenue: [148, 163, 184],
}
const NIVELES = {
  rojo: { color: [185, 28, 28], fondo: [254, 236, 236] }, ambar: { color: [180, 83, 9], fondo: [254, 243, 226] },
  verde: { color: [21, 128, 61], fondo: [226, 244, 235] }, info: { color: COLOR.azul, fondo: COLOR.azulSuave },
}
// Colores de las capas del calendario
const CAPA = {
  vacaciones: [47, 109, 181], home_office: [124, 58, 237], permisos: [139, 90, 43], retardos: [217, 119, 6],
  temprano: [220, 38, 38], despues: [77, 124, 15],
}
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

// ---- utilidades --------------------------------------------------------------------------------------------------
const parse = (iso) => { const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number); return new Date(a, m - 1, d) }
const fecha = (iso) => { const d = parse(iso); return `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}` }
const diaCorto = (iso) => { const d = parse(iso); return `${DIAS[d.getDay()]} ${String(d.getDate()).padStart(2, '0')} ${MESES[d.getMonth()]}` }
const plural = (n, s, p = `${s}s`) => `${num(n, 1)} ${Number(n) === 1 ? s : p}`
const nombreCorto = (n = '') => n.split(' ').slice(0, 3).join(' ')

async function cargarLogo() {
  try {
    const blob = await (await fetch('/logo-otek.png')).blob()
    const dataUrl = await new Promise((ok) => { const l = new FileReader(); l.onload = () => ok(l.result); l.readAsDataURL(blob) })
    const medidas = await new Promise((ok) => {
      const img = new Image()
      img.onload = () => ok({ ancho: img.naturalWidth, alto: img.naturalHeight })
      img.onerror = () => ok(null)
      img.src = dataUrl
    })
    return medidas ? { dataUrl, ...medidas } : null
  } catch {
    return null
  }
}

// Cuánto antes o después de su horario (igual que el detalle de entrada y salida)
// Estatus en lenguaje corporativo
const ESTATUS = { validado: 'Autorizado', solicitado: 'Por autorizar', rechazado: 'No autorizado', cancelado: 'Cancelado', borrador: 'Borrador' }
const estatusTexto = (e) => ESTATUS[e] || ESTADOS[e] || e
// Resultado de la entrada y la salida en lenguaje formal (el de la pantalla es más coloquial)
const RESULTADO = {
  entrada: {
    a_tiempo: 'Puntual', tarde_con_permiso: 'Retardo autorizado', pendiente: 'Retardo en revisión',
    sin_registro: 'Retardo autorizado sin registro de acceso', fuera: 'Ingreso posterior al horario autorizado',
    retardo: 'Retardo sin autorización', denegado: 'Acceso no autorizado por retardo',
    acceso_caseta: 'Retardo con acceso autorizado por vigilancia',
    motivo_general: 'Llegada tarde justificada por motivo general',
  },
  salida: {
    a_tiempo: 'Puntual', despues: 'Salida posterior al horario', temprano_con_permiso: 'Salida anticipada autorizada',
    pendiente: 'Salida anticipada en revisión', sin_registro: 'Salida anticipada sin registro de acceso',
    fuera: 'Salida previa al horario autorizado', temprano: 'Salida anticipada sin autorización',
  },
}

function diferencia(lado, x) {
  if (!x?.minutos) return ''
  const m = fmtMinutos(Math.abs(x.minutos))
  return `${m} ${x.minutos > 0 ? 'posterior' : 'anterior'} a la hora de ${lado === 'entrada' ? 'entrada' : 'salida'}`
}

// ---- el reporte --------------------------------------------------------------------------------------------------
/**
 * `datos`: respuesta de /reportes/equipo con `detalle` (filas con sus incidencias). `alcance`: a quién incluye
 * («Mi equipo», «Todo el personal» o el nombre de la persona). `generadoPor`: quien lo emite.
 */
export async function descargarReporteEquipo({ datos, alcance, generadoPor, nombreArchivo }) {
  const { jsPDF } = await import('jspdf')
  const logo = await cargarLogo()
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  doc.setProperties({ title: `Reporte de asistencia del personal · ${datos.periodo}`, author: 'SIP · O-tek', creator: 'SIP' })
  armarPaginas(doc, datos, { alcance, generadoPor, logo })
  doc.save(nombreArchivo)
}

function armarPaginas(doc, d, { alcance, generadoPor, logo }) {
  const filas = d.filas
  const t = d.totales
  const periodo = d.periodo.charAt(0).toUpperCase() + d.periodo.slice(1)
  let y = 0

  // -- piezas básicas
  const texto = (s, x, yy, { tam = 8, negrita = false, color = COLOR.tinta, alinear = 'left' } = {}) => {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal')
    doc.setFontSize(tam)
    doc.setTextColor(...color)
    doc.text(String(s), x, yy, { align: alinear })
  }
  const lineasDe = (s, ancho, tam, negrita = false) => {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal')
    doc.setFontSize(tam)
    return doc.splitTextToSize(String(s), ancho)
  }
  const caja = (x, yy, w, h, { relleno = COLOR.suave, borde = COLOR.linea, radio = 1.6 } = {}) => {
    doc.setFillColor(...relleno)
    doc.setDrawColor(...borde)
    doc.setLineWidth(0.25)
    doc.roundedRect(x, yy, w, h, radio, radio, 'FD')
  }
  const dibujarLogo = (x, yy, alto) => {
    if (logo) { doc.addImage(logo.dataUrl, 'PNG', x, yy, alto * logo.ancho / logo.alto, alto); return }
    texto('O-tek', x, yy + alto * 0.8, { tam: alto * 2.4, negrita: true, color: COLOR.azul })
  }

  const encabezadoDePagina = () => {
    dibujarLogo(MARGEN, 8, 6.5)
    texto('REPORTE DE ASISTENCIA DEL PERSONAL', ANCHO_PAGINA - MARGEN, 11, { tam: 7, negrita: true, color: COLOR.azul, alinear: 'right' })
    texto(`${periodo} · ${alcance}`, ANCHO_PAGINA - MARGEN, 15.2, { tam: 7, color: COLOR.gris, alinear: 'right' })
    doc.setDrawColor(...COLOR.azul)
    doc.setLineWidth(0.5)
    doc.line(MARGEN, 18.5, ANCHO_PAGINA - MARGEN, 18.5)
  }
  const paginaNueva = () => { doc.addPage(); encabezadoDePagina(); y = 25 }
  const asegurar = (alto) => { if (y + alto > Y_MAX) paginaNueva() }

  const seccion = (titulo, nota = null, minimo = 40) => {
    asegurar(minimo)
    y += 4
    doc.setFillColor(...COLOR.azul)
    doc.rect(MARGEN, y - 3.6, 1.2, 4.6, 'F')
    texto(titulo.toUpperCase(), MARGEN + 3, y, { tam: 8.5, negrita: true, color: COLOR.azul })
    if (nota) texto(nota, ANCHO_PAGINA - MARGEN, y, { tam: 6.5, color: COLOR.gris, alinear: 'right' })
    y += 4.5
  }

  // -- tabla con encabezado que se repite en cada página; los renglones pueden ocupar más de una línea.
  // Un renglón con `titulo` es el nombre de una persona a todo lo ancho (sombreado).
  const tabla = ({ cols, filas: renglones, tam = 7 }) => {
    const salto = tam * 0.46
    const dibujarEncabezado = () => {
      doc.setFillColor(...COLOR.azulSuave)
      doc.rect(MARGEN, y, ANCHO, 6.4, 'F')
      let x = MARGEN
      for (const c of cols) {
        const tx = c.a === 'right' ? x + c.w - 1.5 : x + 1.5
        const l = lineasDe(c.t, c.w - 3, 6, true)
        l.slice(0, 2).forEach((ln, i) => texto(ln, tx, y + (l.length > 1 ? 2.6 : 4.2) + i * 2.5, { tam: 6, negrita: true, color: COLOR.azul, alinear: c.a === 'right' ? 'right' : 'left' }))
        x += c.w
      }
      y += 6.4
    }
    asegurar(20)
    dibujarEncabezado()
    renglones.forEach((fila) => {
      if (fila.titulo) {
        if (y + 6 + 7 > Y_MAX) { paginaNueva(); dibujarEncabezado() }
        doc.setFillColor(...COLOR.suave)
        doc.rect(MARGEN, y, ANCHO, 6, 'F')
        texto(fila.titulo, MARGEN + 1.5, y + 4.1, { tam: 7.4, negrita: true })
        if (fila.nota) texto(fila.nota, ANCHO_PAGINA - MARGEN - 1.5, y + 4.1, { tam: 6.4, color: COLOR.gris, alinear: 'right' })
        // Totales de la persona arriba, cada uno en su columna
        let xt = MARGEN
        cols.forEach((c, i) => {
          const v = fila.totales?.[i]
          if (v) texto(v, c.a === 'right' ? xt + c.w - 1.5 : xt + 1.5, y + 4.1, { tam: 7.4, negrita: true, color: COLOR.azul, alinear: c.a === 'right' ? 'right' : 'left' })
          xt += c.w
        })
        y += 6
        return
      }
      const celdas = fila.celdas.map((c) => (typeof c === 'object' && c !== null ? c : { t: c }))
      let alto = 0
      const preparadas = celdas.map((c, i) => {
        const col = cols[i]
        const l = col.envolver ? lineasDe(c.t ?? '', col.w - 3, tam, fila.grupo || c.negrita).slice(0, 3) : [String(c.t ?? '')]
        const subs = c.sub ? lineasDe(c.sub, col.w - 3, 5.8).slice(0, 2) : []
        alto = Math.max(alto, l.length * salto + subs.length * 2.6)
        return { l, c, subs }
      })
      alto = Math.max(alto + 2.6, 6)
      if (y + alto > Y_MAX) { paginaNueva(); dibujarEncabezado() }
      if (fila.grupo) { doc.setFillColor(...COLOR.azulSuave); doc.rect(MARGEN, y, ANCHO, alto, 'F') }
      let x = MARGEN
      preparadas.forEach(({ l, c, subs }, i) => {
        const col = cols[i]
        const tx = col.a === 'right' ? x + col.w - 1.5 : x + 1.5
        const al = col.a === 'right' ? 'right' : 'left'
        if (c.punto) { doc.setFillColor(...c.punto); doc.circle(x + 2.4, y + 2.9, 0.9, 'F') }
        const dx = c.punto ? 2.4 : 0
        l.forEach((ln, k) => texto(ln, tx + dx, y + 3.9 + k * salto, { tam, negrita: fila.grupo || c.negrita, color: c.color || COLOR.tinta, alinear: al }))
        subs.forEach((ln, k) => texto(ln, tx + dx, y + 3.9 + l.length * salto + k * 2.6, { tam: 5.8, color: c.colorSub || COLOR.gris, alinear: al }))
        x += col.w
      })
      doc.setDrawColor(...COLOR.linea)
      doc.setLineWidth(0.15)
      doc.line(MARGEN, y + alto, MARGEN + ANCHO, y + alto)
      y += alto
    })
    y += 1
  }

  // =========================================================== PÁGINA 1: título y cifras clave
  dibujarLogo(MARGEN, 10, 11)
  texto('REPORTE DE ASISTENCIA DEL PERSONAL', ANCHO_PAGINA - MARGEN, 13.5, { tam: 8, negrita: true, color: COLOR.azul, alinear: 'right' })
  texto(`Emitido el ${fecha(new Date().toISOString())}${generadoPor ? ` por ${generadoPor}` : ''}`, ANCHO_PAGINA - MARGEN, 18, { tam: 7, color: COLOR.gris, alinear: 'right' })
  texto('SIP · Sistema Integral de Personal', ANCHO_PAGINA - MARGEN, 22, { tam: 7, color: COLOR.gris, alinear: 'right' })
  doc.setDrawColor(...COLOR.azul)
  doc.setLineWidth(0.7)
  doc.line(MARGEN, 27, ANCHO_PAGINA - MARGEN, 27)
  y = 36
  texto(`Del ${fecha(d.desde)} al ${fecha(d.hasta)}`, MARGEN, y, { tam: 9, negrita: true, color: COLOR.azul })
  texto(periodo, MARGEN, y + 8, { tam: 18, negrita: true })
  y += 14
  // fichas: a quién incluye
  let xf = MARGEN
  const ficha = (s, nivel = 'info') => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    const w = doc.getTextWidth(s) + 6
    caja(xf, y - 3.8, w, 5.6, { relleno: NIVELES[nivel].fondo, borde: NIVELES[nivel].color, radio: 2.8 })
    texto(s, xf + 3, y, { tam: 7.5, negrita: true, color: NIVELES[nivel].color })
    xf += w + 2.5
  }
  ficha(alcance)
  ficha(filas.length === 1 ? '1 colaborador' : `${filas.length} colaboradores`)
  y += 6

  // -- cifras clave, una tarjeta por capa (con su color a la izquierda)
  const tarjetas = [
    { t: 'VACACIONES', v: num(t.vacaciones_dias || 0, 1), s: t.vacaciones_pendientes ? `+${num(t.vacaciones_pendientes, 1)} pendientes` : 'días autorizados', c: CAPA.vacaciones, cs: t.vacaciones_pendientes ? NIVELES.ambar.color : null },
    { t: 'TRABAJO REMOTO', v: num(t.home_office_dias || 0, 1), s: 'días', c: CAPA.home_office },
    { t: 'PERMISOS', v: num(t.permisos || 0, 0), s: t.permisos ? `${num(t.permisos_horas, 1)} h` : 'sin registros', c: CAPA.permisos },
    { t: 'RETARDOS', v: num(t.retardos || 0, 0), s: t.retardos_sin_permiso ? `${t.retardos_sin_permiso} sin autorización` : (t.retardos ? fmtMinutos(t.retardos_min) : 'sin registros'), c: CAPA.retardos, cs: t.retardos_sin_permiso ? NIVELES.rojo.color : null },
    { t: 'SALIDAS ANTICIPADAS', v: num(t.salidas_temprano || 0, 0), s: t.salidas_temprano ? fmtMinutos(t.salidas_temprano_min) : 'sin registros', c: CAPA.temprano, cs: t.salidas_temprano ? NIVELES.rojo.color : null },
    { t: 'TIEMPO EXTRA', v: num(t.salidas_despues || 0, 0), s: t.salidas_despues ? fmtMinutos(t.salidas_despues_min) : 'sin registros', c: CAPA.despues },
  ]
  const wT = (ANCHO - 5 * 2.6) / 6
  tarjetas.forEach((c, i) => {
    const x = MARGEN + i * (wT + 2.6)
    caja(x, y, wT, 19)
    doc.setFillColor(...c.c)
    doc.roundedRect(x, y, 1.4, 19, 0.7, 0.7, 'F')
    texto(c.t, x + 3.4, y + 5, { tam: 5.4, negrita: true, color: COLOR.gris })
    texto(c.v, x + 3.4, y + 11.6, { tam: 13, negrita: true })
    texto(c.s, x + 3.4, y + 16.2, { tam: 6, color: c.cs || COLOR.gris, negrita: Boolean(c.cs) })
  })
  y += 24

  // -- situaciones a revisar
  const lista = (xs, f) => {
    const nombres = xs.slice(0, 6).map(f).join(', ')
    return xs.length > 6 ? `${nombres} y ${xs.length - 6} más` : nombres
  }
  const alertas = []
  const sinPermiso = filas.filter((f) => f.retardos_sin_permiso > 0).sort((a, b) => b.retardos_sin_permiso - a.retardos_sin_permiso)
  if (sinPermiso.length) alertas.push(['rojo', `Retardos sin autorización o fuera del horario autorizado (${t.retardos_sin_permiso}): ${lista(sinPermiso, (f) => `${nombreCorto(f.nombre)} (${f.retardos_sin_permiso})`)}.`])
  const temprano = filas.filter((f) => f.salidas_temprano > 0).sort((a, b) => b.salidas_temprano - a.salidas_temprano)
  if (temprano.length) alertas.push(['rojo', `Salidas anticipadas (${t.salidas_temprano}, ${fmtMinutos(t.salidas_temprano_min)} en total): ${lista(temprano, (f) => `${nombreCorto(f.nombre)} (${f.salidas_temprano})`)}.`])
  const porAprobar = filas.filter((f) => f.vacaciones_pendientes > 0)
  if (porAprobar.length) alertas.push(['ambar', `${plural(t.vacaciones_pendientes, 'día')} de vacaciones pendientes de autorización: ${lista(porAprobar, (f) => nombreCorto(f.nombre))}.`])
  const conPermiso = (t.retardos || 0) - (t.retardos_sin_permiso || 0)
  if (conPermiso > 0) alertas.push(['info', `${conPermiso === 1 ? '1 retardo autorizado o en revisión' : `${conPermiso} retardos autorizados o en revisión`}.`])
  if (t.salidas_despues) alertas.push(['info', `Tiempo extra: ${t.salidas_despues === 1 ? '1 jornada' : `${t.salidas_despues} jornadas`} con salida posterior al horario, ${fmtMinutos(t.salidas_despues_min)} en total.`])
  if (!alertas.some(([n]) => n === 'rojo' || n === 'ambar')) alertas.unshift(['verde', 'Sin incidencias relevantes: asistencia conforme al horario o debidamente autorizada.'])
  const alturas = alertas.map(([, s]) => lineasDe(s, ANCHO - 14, 7.4).length * 3.5 + 1.6)
  const altoAlertas = 9 + alturas.reduce((a, b) => a + b, 0)
  const peor = alertas.some(([n]) => n === 'rojo') ? 'rojo' : alertas.some(([n]) => n === 'ambar') ? 'ambar' : 'verde'
  caja(MARGEN, y, ANCHO, altoAlertas, { relleno: NIVELES[peor].fondo, borde: NIVELES[peor].color })
  texto('SITUACIONES A REVISAR', MARGEN + 4, y + 5.2, { tam: 7.5, negrita: true, color: NIVELES[peor].color })
  let ya = y + 10
  alertas.forEach(([nivel, s], i) => {
    doc.setFillColor(...NIVELES[nivel].color)
    doc.circle(MARGEN + 5, ya - 0.9, 1, 'F')
    lineasDe(s, ANCHO - 14, 7.4).forEach((ln, k) => texto(ln, MARGEN + 8.5, ya + k * 3.5, { tam: 7.4 }))
    ya += alturas[i]
  })
  y += altoAlertas + 2

  // =========================================================== RESUMEN POR PERSONA
  const nada = { t: '—', color: COLOR.tenue }
  const celda = (n, sub, alerta = false, dec = 1) => (n ? { t: num(n, dec), sub, color: alerta ? NIVELES.rojo.color : null, colorSub: alerta ? NIVELES.rojo.color : null, negrita: alerta } : nada)
  // Balance de tiempo: después de su hora menos retardos y salidas temprano (verde a favor, rojo en contra)
  const balance = (m) => (!m ? nada
    : m > 0 ? { t: `+${fmtMinutos(m)}`, color: NIVELES.verde.color, negrita: true }
      : { t: `-${fmtMinutos(-m)}`, color: NIVELES.rojo.color, negrita: true })
  const renglon = (f, total = false) => ({
    grupo: total,
    celdas: [
      total ? { t: 'Total' } : { t: f.nombre, sub: [f.numero_empleado && `Nómina ${f.numero_empleado}`, f.puesto].filter(Boolean).join(' · ') },
      f.vacaciones_dias || f.vacaciones_pendientes
        ? { t: num(f.vacaciones_dias || 0, 1), sub: f.vacaciones_pendientes ? `+${num(f.vacaciones_pendientes, 1)} pendientes` : null, colorSub: f.vacaciones_pendientes ? NIVELES.ambar.color : null }
        : nada,
      celda(f.home_office_dias),
      celda(f.permisos, f.permisos ? `${num(f.permisos_horas, 1)} h` : null, false, 0),
      celda(f.retardos, f.retardos ? `${fmtMinutos(f.retardos_min)}${f.retardos_sin_permiso ? ` · ${f.retardos_sin_permiso} sin autorización` : ''}` : null, f.retardos_sin_permiso > 0, 0),
      celda(f.salidas_temprano, f.salidas_temprano ? fmtMinutos(f.salidas_temprano_min) : null, f.salidas_temprano > 0, 0),
      celda(f.salidas_despues, f.salidas_despues ? fmtMinutos(f.salidas_despues_min) : null, false, 0),
      balance(f.balance_min),
    ],
  })
  seccion('Resumen por colaborador', 'Balance de tiempo: tiempo extra menos retardos y salidas anticipadas')
  tabla({
    cols: [
      { t: 'Colaborador', w: 46, envolver: true }, { t: 'Vacaciones (días)', w: 18, a: 'right' }, { t: 'Trabajo remoto (días)', w: 16, a: 'right' },
      { t: 'Permisos', w: 16, a: 'right' }, { t: 'Retardos', w: 24, a: 'right', envolver: true },
      { t: 'Salidas anticipadas', w: 20, a: 'right' }, { t: 'Tiempo extra', w: 20, a: 'right' }, { t: 'Balance de tiempo', w: 22, a: 'right' },
    ],
    filas: [...filas.map((f) => renglon(f)), ...(filas.length > 1 ? [renglon(t, true)] : [])],
  })

  // =========================================================== ENTRADAS Y SALIDAS FUERA DE LO NORMAL
  const conDetalle = filas.filter((f) => f.incidencias?.length)
  seccion('Incidencias de asistencia', 'Verde: autorizado · Ámbar: en revisión · Rojo: sin autorización o fuera del horario autorizado', 30)
  if (!conDetalle.length) {
    caja(MARGEN, y, ANCHO, 9, { relleno: NIVELES.verde.fondo, borde: NIVELES.verde.color })
    texto('Sin incidencias de asistencia en el periodo.', MARGEN + 4, y + 5.8, { tam: 7.4, color: NIVELES.verde.color, negrita: true })
    y += 12
  } else {
    const lado = (nombre, x) => {
      if (!x) return { t: 'Sin registro de acceso', color: COLOR.tenue }
      const color = NIVELES[x.semaforo]?.color || COLOR.tinta
      const extra = [
        diferencia(nombre, x),
        x.tipo_nombre && `${x.tipo_nombre}${x.estado_permiso ? ` · ${estatusTexto(x.estado_permiso)}` : ''}`,
        x.acceso_caseta && `Acceso autorizado por vigilancia: ${x.acceso_caseta}`,
        x.motivo_general && `Motivo general: ${x.motivo_general}`,
      ].filter(Boolean).join(' · ')
      return { t: `${x.hora || '—'} · ${RESULTADO[nombre][x.resultado] || RESULTADOS_ASISTENCIA[nombre][x.resultado] || x.resultado}`, sub: extra || null, punto: color, color: x.semaforo === 'verde' ? COLOR.tinta : color }
    }
    tabla({
      cols: [{ t: 'Día', w: 22 }, { t: 'Horario', w: 22 }, { t: 'Entrada', w: 69, envolver: true }, { t: 'Salida', w: 69, envolver: true }],
      filas: conDetalle.flatMap((f) => [
        { titulo: f.nombre, nota: [f.numero_empleado && `Nómina ${f.numero_empleado}`, `${f.incidencias.length} ${f.incidencias.length === 1 ? 'día' : 'días'}`].filter(Boolean).join(' · ') },
        ...f.incidencias.map((x) => ({
          celdas: [
            { t: diaCorto(x.fecha) },
            x.horario ? { t: `${x.horario.entrada}–${x.horario.salida}` } : { t: 'Sin horario asignado', color: COLOR.tenue },
            lado('entrada', x.entrada && (x.entrada.resultado !== 'a_tiempo' ? x.entrada : { ...x.entrada, semaforo: 'verde' })),
            lado('salida', x.salida),
          ],
        })),
      ]),
    })
  }

  // =========================================================== VACACIONES, HOME OFFICE Y PERMISOS (su registro)
  const rango = (a, b) => (a === b ? diaCorto(a) : `${diaCorto(a)} – ${diaCorto(b)}`)
  const estatus = (e) => ({ t: estatusTexto(e), color: e === 'validado' ? NIVELES.verde.color : NIVELES.ambar.color, negrita: true })
  const registro = (titulo, nota, clave, cols, celdas, vacio, totales = () => null, notaPersona = () => null) => {
    const con = filas.filter((f) => f[clave]?.length)
    seccion(titulo, nota, 30)
    if (!con.length) {
      caja(MARGEN, y, ANCHO, 9)
      texto(vacio, MARGEN + 4, y + 5.8, { tam: 7.4, color: COLOR.gris })
      y += 12
      return
    }
    tabla({
      cols,
      filas: con.flatMap((f) => [
        { titulo: f.nombre, totales: totales(f[clave], f),
          nota: [f.numero_empleado && `Nómina ${f.numero_empleado}`, `${f[clave].length} ${f[clave].length === 1 ? 'registro' : 'registros'}`, notaPersona(f)].filter(Boolean).join(' · ') },
        ...f[clave].map((x) => ({ celdas: celdas(x) })),
      ]),
    })
  }
  registro('Vacaciones', 'Autorizadas y pendientes de autorización dentro del periodo', 'vacaciones',
    [{ t: 'Fechas', w: 44 }, { t: 'Días', w: 14, a: 'right' }, { t: 'Periodo', w: 24 }, { t: 'Estatus', w: 20 },
      { t: 'Autorizado por', w: 38, envolver: true }, { t: 'Observaciones', w: 42, envolver: true }],
    (x) => [{ t: rango(x.desde, x.hasta) }, { t: x.por_horas ? `${num(x.horas, 1)} h` : num(x.dias, 1), negrita: true },
      { t: x.periodo || '—' }, estatus(x.estado), { t: x.autorizo }, { t: x.comentario || '—', color: x.comentario ? null : COLOR.tenue }],
    'Sin vacaciones registradas en el periodo.',
    (xs) => [null, num(xs.filter((x) => !x.por_horas).reduce((s, x) => s + x.dias, 0), 1)],
    (f) => (f.vacaciones_restantes != null ? `Saldo disponible: ${plural(f.vacaciones_restantes, 'día')}` : null))
  registro('Trabajo remoto (home office)', 'Autorizado y pendiente de autorización; días hábiles dentro del periodo', 'home_office',
    [{ t: 'Fechas', w: 48 }, { t: 'Días', w: 14, a: 'right' }, { t: 'Estatus', w: 20 },
      { t: 'Autorizado por', w: 44, envolver: true }, { t: 'Justificación', w: 56, envolver: true }],
    (x) => [{ t: rango(x.desde, x.hasta) }, { t: num(x.dias, 1), negrita: true }, estatus(x.estado),
      { t: x.autorizo }, { t: x.motivo || '—', color: x.motivo ? null : COLOR.tenue }],
    'Sin trabajo remoto registrado en el periodo.',
    (xs) => [null, num(xs.reduce((s, x) => s + x.dias, 0), 1)])
  registro('Permisos', 'Los retardos y las salidas anticipadas se detallan en la sección Incidencias de asistencia', 'permisos_registro',
    [{ t: 'Tipo', w: 32, envolver: true }, { t: 'Fecha', w: 40, envolver: true }, { t: 'Duración', w: 16, a: 'right' },
      { t: 'Estatus', w: 18 }, { t: 'Autorizado por', w: 36, envolver: true }, { t: 'Justificación', w: 40, envolver: true }],
    (x) => [{ t: x.tipo, negrita: true }, { t: rango(x.desde, x.hasta), sub: x.horario },
      { t: x.por_dias ? plural(x.dias, 'día') : `${num(x.horas, 1)} h` }, estatus(x.estado),
      { t: x.autorizo }, { t: x.motivo || '—', color: x.motivo ? null : COLOR.tenue }],
    'Sin permisos registrados en el periodo.',
    (xs) => {
      const dias = xs.filter((x) => x.por_dias).reduce((s, x) => s + x.dias, 0)
      const horas = xs.filter((x) => !x.por_dias).reduce((s, x) => s + (x.horas || 0), 0)
      return [null, null, [dias && plural(dias, 'día'), horas && `${num(horas, 1)} h`].filter(Boolean).join(' · ')]
    })

  // -- pie de página en todas las hojas
  const total = doc.getNumberOfPages()
  for (let i = 1; i <= total; i += 1) {
    doc.setPage(i)
    doc.setDrawColor(...COLOR.linea)
    doc.setLineWidth(0.2)
    doc.line(MARGEN, ALTO_PAGINA - 12, ANCHO_PAGINA - MARGEN, ALTO_PAGINA - 12)
    texto('SIP · Sistema Integral de Personal · O-tek', MARGEN, ALTO_PAGINA - 8, { tam: 6.5, color: COLOR.gris })
    texto(`Reporte de asistencia del personal · ${periodo}`, ANCHO_PAGINA / 2, ALTO_PAGINA - 8, { tam: 6.5, color: COLOR.gris, alinear: 'center' })
    texto(`Página ${i} de ${total}`, ANCHO_PAGINA - MARGEN, ALTO_PAGINA - 8, { tam: 6.5, color: COLOR.gris, alinear: 'right' })
  }
}
