import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, CalendarRange, Check, ChevronLeft, ChevronRight, CircleCheck, Clock, LayoutGrid, LogOut, Rows3 } from 'lucide-react'
import { EscenaAniversario, EscenaAnioNuevo, EscenaDescanso, EscenaHomeOffice, EscenaNavidad, EscenaPermiso, EscenaPlaya } from './IlustracionesDia'
import IconoCategoria from './IconoCategoria'
import { AZUL_OTRO_PERIODO, CATEGORIAS, DIAS_SEMANA, ESTADOS, MESES, eventosPorFecha, estiloEstado, estiloEvento, fmtFecha, hoyISO, nombreCorto, parseISO, textoCumple, toISO, PERMISO_CAPA } from '../utils'

// Nombre y la inicial del apellido: «Ana López Ruiz» → «Ana L.»
const nombreEquipo = (n) => { const [a, b] = nombreCorto(n || '').split(' '); return b ? `${a} ${b[0]}.` : a || '' }

const PRIORIDAD = ['incapacidad', 'vacaciones', 'home_office', 'otro_permiso', 'salida_intermedia', 'salida_temprana', 'llegada_tarde', 'consulta', 'consulta_medica', 'hora_extra']

/**
 * Calendario interactivo.
 * - Clic izquierdo: selecciona el rango para una nueva solicitud (`onSeleccion`). Si el día no se puede
 *   seleccionar (pasado, fuera del saldo o solo consulta) y tiene eventos, abre sus detalles.
 * - Clic derecho: abre la ventana del día con sus eventos y cumpleaños (`onDia`).
 * - `foco`: muestra solo una categoría (se elige en la leyenda o en el panel de registros).
 * - Los días anteriores a hoy no se pueden seleccionar: solo se consultan (historial).
 * - Fines de semana, días de descanso y festivos no se pueden elegir como inicio ni fin (el rango sí los cruza).
 * - `franjas`: [{desde, hasta, color, nombre}] fondo claro de cada periodo vacacional, para ver dónde cambia.
 * - `turnoDe(fecha)`: {nombre, clase, horario} del turno que le toca ese día según el rol de su grupo (vista por mes).
 * - `maxDias`: días laborales disponibles; al elegir el segundo día no se puede pasar de ese límite.
 * - `fechaMax`: último día que se puede seleccionar (vencimiento del periodo: aniversario + 18 meses).
 * - `foco`: categoría resaltada (sus días palpitan y el resto se atenúa).
 * - `aniversario`: {fecha, titulo} aniversario de ingreso del empleado en el año (siempre resaltado).
 * - `vistaInicial`: 'anio' (por defecto) o 'mes'.
 * - `bajoBarra`: contenido que se muestra entre la barra de navegación y el calendario (p. ej. filtros).
 * - `personas`: {id: persona} calendario de todo un equipo: cada evento lleva `usuario_id`; en el mes se ven los nombres
 *   (con el color de lo que pidió) y en el año puntos de color.
 * - `vistaGeneral({anio, mes, escala, irMes})`: si se da, agrega el botón «General» (personas en filas). Se combina con
 *   Año / Mes: por mes, una columna por día; por año, una columna por mes. `irMes(m)` abre ese mes.
 * - `soloGeneral`: solo la vista General (sin el botón «Calendario»).
 * - `arrastrar`: clic en un día lo selecciona (otro clic lo desmarca), arrastrar elige varios días y al pasar el
 *   mouse sobre un día se muestran sus eventos. Clic derecho sigue abriendo la ventana del día.
 */
export default function YearCalendar({ anio, onAnio, datos, seleccion, onSeleccion, onDia, foco, onFoco, franjas = [],
  maxDias = null, fechaMax = null, compacto = false, aniversario = null, vistaInicial = 'anio', bajoBarra = null, enBarra = null, arrastrar = false,
  onVista, irA = null, personas = null, vistaGeneral = null, soloGeneral = false, turnoDe = null }) {
  const equipo = !!personas
  const [vista, setVista] = useState(vistaInicial)
  const [mes, setMes] = useState(new Date().getMonth())
  // Avisa qué se está viendo (año completo o un mes) para que la página cuente solo eso
  const [general, setGeneral] = useState(soloGeneral) // vista General: personas en filas (por año o por mes)
  useEffect(() => { onVista?.({ vista, mes, general }) }, [vista, mes, general])
  // Animaciones: de año a mes se acerca, de mes a año se aleja, al cambiar de mes (o año) se desliza hacia ese lado
  // y al aplicar o quitar un filtro se desvanece suavemente
  const previo = useRef({ vista, mes, anio, foco, general, t: 0 })
  const [anim, setAnim] = useState({ key: 0, clase: '' })
  useLayoutEffect(() => {
    const p = previo.current
    const ahora = Date.now()
    let clase = ''
    if (p.vista !== vista) clase = vista === 'anio' ? 'a-alejar' : 'a-acercar'
    else if (vista === 'mes' && p.mes !== mes) {
      // Diciembre → enero (o al revés) cambia también el año: cuenta como avanzar (o regresar) un mes
      const delta = Math.abs(mes - p.mes) === 11 ? (mes === 0 ? 1 : -1) : mes - p.mes
      clase = delta > 0 ? 'a-siguiente' : 'a-anterior'
    } else if (p.anio !== anio && !(vista === 'mes' && ahora - p.t < 400)) clase = anio > p.anio ? 'a-siguiente' : 'a-anterior'
    else if (p.foco !== foco || p.general !== general) clase = 'a-filtro'
    previo.current = { vista, mes, anio, foco, general, t: clase ? ahora : p.t }
    if (clase) setAnim((a) => ({ key: a.key + 1, clase }))
  }, [vista, mes, anio, foco, general])

  // La página puede pedir ir a un mes o al año completo (p. ej. al filtrar desde la leyenda del saldo)
  useEffect(() => {
    if (!irA) return
    setVista(irA.vista)
    if (irA.mes != null) setMes(irA.mes)
  }, [irA])
  const [hover, setHover] = useState(null)
  const [arr, setArr] = useState(null) // {desde, hasta} mientras se arrastra el mouse para elegir días
  const arrRef = useRef(null)
  arrRef.current = arr
  const clicManejado = useRef(false) // el clic que sigue a soltar el mouse ya se procesó al terminar el arrastre
  const [pop, setPop] = useState(null) // eventos del día bajo el mouse: {f, r}
  const popTimer = useRef(null)
  const seleccionable = typeof onSeleccion === 'function'
  const hoy = hoyISO()

  const festivos = Object.fromEntries((datos?.festivos || []).map((f) => [f.fecha, f.nombre]))
  const cumples = {}
  for (const c of datos?.cumpleanos || []) (cumples[c.fecha] ||= []).push(c)
  const noLab = new Set(datos?.no_laborables || [])
  const todos = eventosPorFecha(datos)
  // foco: una categoría ("vacaciones") o una categoría con estado ("vacaciones:solicitado")
  const [focoCat, focoEstado] = (foco || '').split(':')
  // La entrada y salida a tiempo no se pintan (solo sus incidencias), salvo que se elija su capa
  const eventosDe = (f) => (todos[f] || []).filter((e) => (!foco ? !(e.lado && !e.incidencia)
    : (focoCat === e.cat || (focoCat === 'consulta' && e.cat === 'consulta_medica') || (focoCat === 'permisos' && e.permiso))
      && (!focoEstado || e.estado === focoEstado)))
  const anios = Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 4 + i)

  const pasado = (f) => f < hoy

  // Límite de la selección: desde el primer día elegido, hasta donde alcanzan los días disponibles
  const esLaboral = (f) => {
    if (f.slice(0, 4) === String(anio)) return !noLab.has(f) && !festivos[f]
    const dow = parseISO(f).getDay() // fuera del año cargado se aproxima con lunes a viernes
    return dow !== 0 && dow !== 6
  }
  let limites = null
  const ancla = arr?.desde || (seleccion?.inicio && !seleccion.fin ? seleccion.inicio : null)
  if (seleccionable && ancla && maxDias !== null) {
    const maximo = Math.max(0, Math.floor(maxDias + 1e-6))
    const caminar = (paso) => {
      const d = parseISO(ancla)
      let ultimo = ancla
      let n = 0
      for (let i = 0; i < 500; i++) {
        const f = toISO(d)
        if (pasado(f) || (fechaMax && f > fechaMax)) break
        if (esLaboral(f) && ++n > maximo) break
        ultimo = f
        d.setDate(d.getDate() + paso)
      }
      return ultimo
    }
    limites = [caminar(-1), caminar(1)]
  }
  // Fuera de lo seleccionable: fin de semana, descanso o festivo (una solicitud no empieza ni termina ahí), después del
  // vencimiento del periodo o, al elegir el último día, más allá del saldo
  const fueraRango = (f) => (seleccionable && !!fechaMax && f > fechaMax) || (!!limites && (f < limites[0] || f > limites[1]))
  const fuera = (f) => (seleccionable && !esLaboral(f)) || fueraRango(f)
  const resaltado = (f, evs) => !!foco && (evs.length > 0 || (foco === 'festivo' && !!festivos[f])
    || (foco === 'cumpleanos' && (cumples[f] || []).some((c) => c.tipo !== 'aniversario'))
    || (foco === 'aniversario' && ((cumples[f] || []).some((c) => c.tipo === 'aniversario') || aniversario?.fecha === f)))
  const franjaDe = (f) => franjas.find((x) => f >= x.desde && f <= x.hasta)
  const franjasDelAnio = franjas.filter((x) => x.desde <= `${anio}-12-31` && x.hasta >= `${anio}-01-01`)
  const hoverValido = hover && !pasado(hover) && !fuera(hover) ? hover : null
  let [ri, rf] = arr ? [arr.desde, arr.hasta]
    : [seleccion?.inicio, seleccion?.fin || (seleccion?.inicio && hoverValido) || seleccion?.inicio]
  if (ri && rf && rf < ri) [ri, rf] = [rf, ri]
  const enRango = (f) => ri && f >= ri && f <= rf

  function seleccionar(fecha) {
    if (!seleccionable || pasado(fecha) || fuera(fecha)) return
    if (!seleccion?.inicio || seleccion.fin) return onSeleccion({ inicio: fecha, fin: null })
    if (fecha === seleccion.inicio) return onSeleccion({ inicio: fecha, fin: fecha })
    const [a, b] = fecha < seleccion.inicio ? [fecha, seleccion.inicio] : [seleccion.inicio, fecha]
    onSeleccion({ inicio: a, fin: b })
  }

  const conInfo = (f) => eventosDe(f).length > 0 || !!festivos[f] || !!cumples[f] || aniversario?.fecha === f

  const elegible = (f) => seleccionable && !pasado(f) && !fuera(f)
  const marcado = (f) => !!seleccion?.inicio && f >= seleccion.inicio && f <= (seleccion.fin || seleccion.inicio)

  function clicDia(fecha) {
    if (arrastrar) {
      if (clicManejado.current) { clicManejado.current = false; return }
      // Pantallas táctiles (sin arrastre): un toque elige el día y otro toque lo desmarca
      if (elegible(fecha)) return onSeleccion(marcado(fecha) ? null : { inicio: fecha, fin: fecha })
      if (onDia && conInfo(fecha)) onDia(fecha)
      return
    }
    if (elegible(fecha)) return seleccionar(fecha)
    if (onDia && conInfo(fecha)) onDia(fecha)
  }

  // ---------- Arrastre con el mouse: clic = un día, arrastrar = varios; clic en un día marcado lo desmarca ----------
  function bajar(e, f) {
    if (!arrastrar) return
    clicManejado.current = false
    if (e.pointerType !== 'mouse' || e.button !== 0 || !elegible(f)) return
    e.preventDefault()
    ocultarPop()
    setArr({ desde: f, hasta: f })
  }
  function terminarArrastre() {
    const a = arrRef.current
    if (!a) return
    setArr(null)
    clicManejado.current = true
    setTimeout(() => { clicManejado.current = false }, 0)
    const [i, f] = a.desde <= a.hasta ? [a.desde, a.hasta] : [a.hasta, a.desde]
    if (i === f && marcado(i)) return onSeleccion(null)
    onSeleccion({ inicio: i, fin: f })
  }
  useEffect(() => {
    if (!arr) return
    const soltar = () => terminarArrastre()
    window.addEventListener('pointerup', soltar)
    return () => window.removeEventListener('pointerup', soltar)
  }, [!!arr, seleccion]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Eventos del día al pasar el mouse ----------
  function ocultarPop() {
    clearTimeout(popTimer.current)
    setPop(null)
  }
  function entrar(e, f) {
    setHover(f)
    if (!arrastrar) return
    if (arrRef.current) {
      if (elegible(f)) setArr((a) => (a ? { ...a, hasta: f } : a))
      return
    }
    clearTimeout(popTimer.current)
    if (!conInfo(f)) return setPop(null)
    const el = e.currentTarget
    popTimer.current = setTimeout(() => {
      const r = el.getBoundingClientRect()
      setPop({ f, r: { left: r.left, top: r.top, bottom: r.bottom, width: r.width } })
    }, 280)
  }
  useEffect(() => {
    if (!pop) return
    const cerrar = () => setPop(null)
    window.addEventListener('scroll', cerrar, true)
    window.addEventListener('wheel', cerrar)
    return () => { window.removeEventListener('scroll', cerrar, true); window.removeEventListener('wheel', cerrar) }
  }, [pop])
  useEffect(() => () => clearTimeout(popTimer.current), [])

  const etiquetaEvento = (e) => `${e.tipo_nombre && e.cat === 'otro_permiso' ? e.tipo_nombre : CATEGORIAS[e.cat]?.label}`

  function ventanita() {
    if (!pop) return null
    const { f, r } = pop
    const evs = eventosDe(f)
    const cs = cumples[f] || []
    const ancho = 290
    const left = Math.min(Math.max(8, r.left + r.width / 2 - ancho / 2), window.innerWidth - ancho - 8)
    const abajo = window.innerHeight - r.bottom > 240 || r.top < 240
    const estilo = abajo ? { left, top: r.bottom + 6, width: ancho } : { left, bottom: window.innerHeight - r.top + 6, width: ancho }
    return createPortal(
      <div className="cal-pop" style={estilo} role="tooltip">
        <div className="cal-pop-cab">{fmtFecha(f)}</div>
        <div className="cal-pop-cuerpo">
          {esAniversario(f) && <div className="cal-pop-fila aniv"><IconoCategoria cat="aniversario" size={14} /> <b>{aniversario.titulo}</b></div>}
          {festivos[f] && <div className="cal-pop-fila rojo"><IconoCategoria cat="festivo" size={14} /> <span><b>{festivos[f]}</b><small>Día festivo</small></span></div>}
          {noLab.has(f) && !festivos[f] && <div className="cal-pop-fila gris"><IconoCategoria cat="descanso" size={13} /> Día de descanso</div>}
          {evs.map((e, i) => (
            <div key={i} className="cal-pop-fila">
              <span className="cal-pop-ico" style={estiloEstado(e.cat, e.estado)}>
                {e.estado === 'solicitado' ? <Clock size={13} strokeWidth={2.4} />
                  : e.estado === 'validado' ? <CircleCheck size={13} strokeWidth={2.4} /> : <IconoCategoria cat={e.cat} size={13} />}
              </span>
              <span>
                <b>{equipo ? nombreCorto(personas[e.usuario_id]?.nombre || '') : etiquetaEvento(e)}</b>
                <small>{[equipo && etiquetaEvento(e), e.estado === 'solicitado' ? 'Pendiente · en espera de aprobación' : e.estado === 'validado' ? 'Aprobado'
                  : e.estado && e.estado !== 'registrada' && ESTADOS[e.estado],
                  e.hora_inicio && e.cat !== 'home_office' && e.hora_inicio].filter(Boolean).join(' · ')}</small>
              </span>
            </div>
          ))}
          {cs.length > 0 && (
            <div className="cal-pop-grupo">
              <div className="cal-pop-sec"><IconoCategoria cat="cumpleanos" size={12} /> Cumpleaños y aniversarios</div>
              {cs.map((c) => (
                <div key={`${c.tipo}-${c.usuario_id}`} className="cal-pop-fila">
                  <IconoCategoria cat={c.tipo === 'aniversario' ? 'aniversario' : 'cumpleanos'} size={13} />
                  <span><b>{nombreCorto(c.nombre)}</b><small>{c.tipo === 'aniversario' ? `${c.anios} año${c.anios === 1 ? '' : 's'} en la empresa` : c.propio ? '¡Tu cumpleaños!' : 'Cumpleaños'}</small></span>
                </div>
              ))}
            </div>
          )}
        </div>
        {onDia && <div className="cal-pop-pie">Clic derecho para ver los detalles</div>}
      </div>,
      document.body,
    )
  }

  function verDia(e, fecha) {
    if (!onDia) return
    e.preventDefault() // reemplaza el menú contextual del navegador
    onDia(fecha)
  }

  function diasDelMes(m) {
    const offset = (new Date(anio, m, 1).getDay() + 6) % 7
    const total = new Date(anio, m + 1, 0).getDate()
    return { offset, fechas: Array.from({ length: total }, (_, i) => toISO(new Date(anio, m, i + 1))) }
  }

  function irMes(delta) {
    let m = mes + delta
    if (m < 0) { m = 11; onAnio(anio - 1) }
    if (m > 11) { m = 0; onAnio(anio + 1) }
    setMes(m)
  }

  const principal = (evs) => [...evs].sort((a, b) => PRIORIDAD.indexOf(a.cat) - PRIORIDAD.indexOf(b.cat))[0]
  const miCumple = (f) => (cumples[f] || []).some((c) => c.propio && c.tipo !== 'aniversario')
  const esAniversario = (f) => aniversario?.fecha === f
  const titulo = (f, evs) => [
    esAniversario(f) && `🏅 ${aniversario.titulo}`,
    miCumple(f) && '🎂 ¡Tu cumpleaños!',
    (cumples[f] || []).some((c) => c.tipo !== 'aniversario' && !c.propio) && `🎂 Cumpleaños: ${cumples[f].filter((c) => c.tipo !== 'aniversario' && !c.propio).map((c) => nombreCorto(c.nombre)).join(', ')}`,
    (cumples[f] || []).some((c) => c.tipo === 'aniversario') && `🏅 Aniversario: ${cumples[f].filter((c) => c.tipo === 'aniversario').map(textoCumple).join(', ')}`,
    festivos[f] && `Festivo: ${festivos[f]}`,
    noLab.has(f) && 'Día de descanso',
    ...evs.map((e) => `${e.tipo_nombre && e.cat === 'otro_permiso' ? e.tipo_nombre : CATEGORIAS[e.cat]?.label}${e.estado && e.estado !== 'registrada' ? ` · ${ESTADOS[e.estado]}` : ''}${e.hora_inicio && e.cat !== 'home_office' ? ` · ${e.hora_inicio}` : ''}`),
  ].filter(Boolean).join('\n')

  // ---------- Celda pequeña (vista anual) ----------
  function dia(f) {
    const evs = eventosDe(f)
    const p = principal(evs)
    const clases = ['cd']
    if (noLab.has(f)) clases.push('cd-descanso')
    if (festivos[f]) clases.push('cd-festivo')
    if (f === hoy) clases.push('cd-hoy')
    // Mis vacaciones: los días que faltan del año en un tono vivo; los que ya pasaron, tenues
    if (arrastrar && f > hoy) clases.push('cd-falta')
    // Vacaciones de un periodo anterior al actual: en azul marino casi negro
    if (arrastrar && p?.cat === 'vacaciones' && p.anterior) clases.push('cd-anterior')
    if (equipo && evs.length) clases.push('cd-equipo')
    if (cumples[f]) clases.push('cd-cumple')
    if (miCumple(f)) clases.push('cd-mi-cumple')
    if (esAniversario(f)) clases.push('cd-aniversario')
    if (enRango(f)) clases.push(noLab.has(f) || festivos[f] ? 'cd-rango-excluido' : 'cd-rango')
    if (f === ri || f === rf) clases.push('cd-rango-ext')
    if (conInfo(f) || (seleccionable && !pasado(f) && !fuera(f))) clases.push('cd-clic')
    if (seleccionable && !pasado(f) && !esLaboral(f)) clases.push('cd-no-sel')
    if (seleccionable && pasado(f) && !evs.length) clases.push('cd-pasado')
    if (fueraRango(f) && !pasado(f)) clases.push('cd-fuera')
    if (resaltado(f, evs)) clases.push('cd-foco')
    else if (foco) clases.push('cd-atenuado')
    const fr = franjaDe(f)
    if (fr) clases.push('cd-franja')
    if (fr && fr.desde === f) clases.push('cd-franja-inicio')
    const estilo = p && !enRango(f) && !equipo
      ? estiloEvento(p.cat, p.estado, p.cat === 'vacaciones' && p.anterior ? AZUL_OTRO_PERIODO : undefined)
      : fr ? { '--franja': fr.color } : undefined
    // Mis vacaciones: un solo icono, el de lo propio (mi evento, mi aniversario o mi cumpleaños; si no, el festivo);
    // todo lo demás (otros eventos, cumpleaños y aniversarios del personal) va como puntos de color abajo del número
    const marcas = arrastrar ? [
      ...evs.map((e) => ({ k: `${e.cat}-${e.id}`, cat: e.permiso ? 'otro_permiso' : e.cat,
        color: e.permiso ? PERMISO_CAPA.color : CATEGORIAS[e.cat]?.color })),
      esAniversario(f) && { k: 'aniv', cat: 'aniversario', color: CATEGORIAS.aniversario.color },
      miCumple(f) && { k: 'cumple', cat: 'cumpleanos', color: CATEGORIAS.cumpleanos.color },
      festivos[f] && (!foco || focoCat === 'festivo') && { k: 'festivo', cat: 'festivo', color: CATEGORIAS.festivo.color },
    ].filter(Boolean) : []
    // Todo mi equipo: sin icono; un punto por cada tipo de ausencia del día (vacaciones, home office, permisos)
    const icono = equipo ? null : marcas[0]
    const otros = arrastrar ? (cumples[f] || []).filter((c) => !c.propio) : []
    const puntos = equipo ? [...new Map(marcas.map((m) => [m.color, m])).values()].filter((m) => m.k !== 'festivo').slice(0, 4) : [
      ...marcas.slice(1),
      otros.some((c) => c.tipo !== 'aniversario') && (!foco || focoCat === 'cumpleanos') && { k: 'o-cumple', color: CATEGORIAS.cumpleanos.color },
      otros.some((c) => c.tipo === 'aniversario') && (!foco || focoCat === 'aniversario') && { k: 'o-aniv', color: CATEGORIAS.aniversario.color },
    ].filter(Boolean).slice(0, 4)
    if (arrastrar) clases.push('cd-con-iconos')
    return (
      <button key={f} type="button" className={clases.join(' ')} style={estilo}
        title={arrastrar ? undefined : [fr && (fr.desde === f ? `Inicia el ${fr.nombre}` : fr.nombre), titulo(f, evs)].filter(Boolean).join('\n')}
        onClick={() => clicDia(f)} onContextMenu={(e) => { ocultarPop(); verDia(e, f) }} onPointerDown={(e) => bajar(e, f)}
        onMouseEnter={(e) => entrar(e, f)} onMouseLeave={arrastrar ? ocultarPop : undefined}>
        {Number(f.slice(8))}
        {icono && (
          <span className="cd-iconos" aria-hidden="true">
            <span className="cd-ico" style={{ background: icono.color }}>
              <IconoCategoria cat={icono.cat} size={8} strokeWidth={2.8} />
            </span>
          </span>
        )}
        {puntos.length > 0 && (
          <span className="cd-marcas" aria-hidden="true">
            {puntos.map((m) => <i key={m.k} style={{ background: m.color }} />)}
          </span>
        )}
        {!arrastrar && (esAniversario(f) || miCumple(f)) && (
          <span className={`cd-insignia ${esAniversario(f) ? 'aniv' : 'cumple'}`}>
            <IconoCategoria cat={esAniversario(f) ? 'aniversario' : 'cumpleanos'} size={9} strokeWidth={2.6} />
          </span>
        )}
        {!arrastrar && evs.length > 1 && (
          <span className="cd-puntos">
            {evs.slice(1, 4).map((e, i) => <i key={i} style={{ background: CATEGORIAS[e.cat]?.color }} />)}
          </span>
        )}
      </button>
    )
  }

  const nav = (
    <div className="cal-barra">
      {/* Tipo de calendario (si hay General) y luego la escala: por año o por mes */}
      {vistaGeneral && !soloGeneral && (
        <div className="cal-vistas cal-tipos">
          <button className={general ? '' : 'activo'} onClick={() => setGeneral(false)} aria-pressed={!general}><CalendarRange size={14} /> Calendario</button>
          <button className={general ? 'activo' : ''} onClick={() => setGeneral(true)} aria-pressed={general} title="Una fila por persona"><Rows3 size={14} /> General</button>
        </div>
      )}
      <div className="cal-vistas">
        <button className={vista === 'anio' ? 'activo' : ''} onClick={() => setVista('anio')}><LayoutGrid size={14} /> Año</button>
        <button className={vista === 'mes' ? 'activo' : ''} onClick={() => setVista('mes')}><CalendarDays size={14} /> Mes</button>
      </div>
      {/* Contenido extra en el mismo renglón que Año / Mes (p. ej. las capas en Mis vacaciones) */}
      {enBarra}
      <div className="espacio" />
      {vista === 'anio' ? (
        <div className="cal-nav">
          <button onClick={() => onAnio(anio - 1)} aria-label="Año anterior"><ChevronLeft size={16} /></button>
          <select value={anio} onChange={(e) => onAnio(Number(e.target.value))}>
            {anios.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <button onClick={() => onAnio(anio + 1)} aria-label="Año siguiente"><ChevronRight size={16} /></button>
        </div>
      ) : (
        <div className="cal-nav">
          <button onClick={() => irMes(-1)} aria-label="Mes anterior"><ChevronLeft size={16} /></button>
          <button className="zoom-titulo">{MESES[mes]} {anio}</button>
          <button onClick={() => irMes(1)} aria-label="Mes siguiente"><ChevronRight size={16} /></button>
        </div>
      )}
    </div>
  )

  return (
    <div className={`yc ${arrastrar ? 'arrastrable' : ''} ${arr ? 'arrastrando' : ''}`} onMouseLeave={() => setHover(null)}>
      {nav}
      {bajoBarra}
      {seleccionable && !compacto && (
        <div className="cal-tip">
          Clic izquierdo: seleccionar días para una solicitud · clic derecho: ver eventos y cumpleaños del día · clic en el nombre del mes para ampliarlo
        </div>
      )}

      <div key={anim.key} className={`cal-anim ${anim.clase}`}>
      {general && vistaGeneral ? vistaGeneral({ anio, mes, escala: vista, irMes: (m) => { setMes(m); setVista('mes') } }) : vista === 'anio' ? (
        <div className="cal-grid">
          {MESES.map((nombre, m) => {
            const { offset, fechas } = diasDelMes(m)
            return (
              <div className="mes" key={nombre}>
                <h4><button className="mes-titulo" onClick={() => { setMes(m); setVista('mes') }} title="Ampliar mes">{nombre}</button></h4>
                <div className="mes-grid">
                  {DIAS_SEMANA.map((d) => <div key={d} className="cab">{d}</div>)}
                  {Array.from({ length: offset }, (_, i) => <div key={`v${i}`} />)}
                  {fechas.map((f) => dia(f))}
                </div>
              </div>
            )
          })}
        </div>
      ) : (() => {
        const { offset, fechas } = diasDelMes(mes)
        return (
          <div className="zoom-grid">
            {DIAS_SEMANA.map((d) => <div key={d} className="zoom-cab">{d}</div>)}
            {Array.from({ length: offset }, (_, i) => <div key={`v${i}`} className="zoom-vacio" />)}
            {fechas.map((f) => {
              const evs = eventosDe(f)
              const clases = ['zoom-dia']
              if (seleccionable && !pasado(f) && !fuera(f)) clases.push('clic')
              if (seleccionable && !pasado(f) && !esLaboral(f)) clases.push('no-sel')
              if (seleccionable && pasado(f)) clases.push('pasado')
              if (fueraRango(f) && !pasado(f)) clases.push('fuera')
              if (resaltado(f, evs)) clases.push('foco')
              else if (foco) clases.push('atenuado')
              if (noLab.has(f)) clases.push('nolab')
              if (f === hoy) clases.push('hoy')
              if (enRango(f)) clases.push(noLab.has(f) || festivos[f] ? 'rango-excluido' : 'rango')
              if (f === ri || f === rf) clases.push('rango-ext')
              const fr = franjaDe(f)
              if (fr) clases.push('franja')
              // Mis vacaciones: el cuadro toma el color de vacaciones u home office (la etiqueta dice su estado); aprobado
              // lleva su diseño (playa o laptop). Los festivos llevan el suyo (confeti).
              const evVac = arrastrar && !equipo && evs.find((e) => e.cat === 'vacaciones')
              const evHO = !evVac && arrastrar && !equipo && evs.find((e) => e.cat === 'home_office')
              // Permisos (llegar tarde, salir temprano, no asistir…) también llevan su escena
              const evPerm = !evVac && !evHO && arrastrar && !equipo && evs.find((e) => e.permiso)
              const evCuadro = evVac || evHO || evPerm
              const aprobado = evCuadro?.estado === 'validado'
              const conIlustracion = !!evCuadro && ['solicitado', 'validado', 'borrador'].includes(evCuadro.estado)
              const fiesta = arrastrar && !evCuadro && !!festivos[f]
              if (evCuadro) clases.push(evVac ? 'con-vac' : evHO ? 'con-ho' : 'con-perm')
              if (aprobado) clases.push('aprobado')
              if (evVac?.anterior) clases.push('periodo-anterior')
              if (fiesta) clases.push('con-fest')
              const navidad = fiesta && (/navidad/i.test(festivos[f]) || f.slice(5) === '12-25')
              if (navidad) clases.push('con-navidad')
              const anioNuevo = fiesta && !navidad && (/a[ñn]o\s+nuevo/i.test(festivos[f]) || f.slice(5) === '01-01')
              if (anioNuevo) clases.push('con-anionuevo')
              const ho = !!evCuadro
              // Día de descanso sin nada más: escena de hamaca y la luna con el número
              // Mi aniversario en la empresa (sin vacaciones, permiso ni festivo ese día): medalla con los años cumplidos
              const aniv = arrastrar && !evCuadro && !festivos[f] && esAniversario(f)
              if (aniv) clases.push('con-aniv')
              const descanso = !aniv && arrastrar && noLab.has(f) && !evs.length && !festivos[f]
              if (descanso) clases.push('con-desc')
              return (
                <div key={f} className={clases.join(' ')} onClick={() => clicDia(f)}
                  onContextMenu={(e) => { ocultarPop(); verDia(e, f) }} onPointerDown={(e) => bajar(e, f)}
                  onMouseEnter={(e) => entrar(e, f)} onMouseLeave={arrastrar ? ocultarPop : undefined}
                  style={fr || ho ? { ...(fr ? { '--franja': fr.color } : {}), ...(ho ? { '--cuadro': CATEGORIAS[evCuadro.cat]?.color } : {}) } : undefined}
                  title={arrastrar ? undefined : fr?.nombre}>
                  <span className="zoom-num">{Number(f.slice(8))}</span>
                  {turnoDe && !noLab.has(f) && !evCuadro && !festivos[f] && (() => {
                    // Rol de turnos: qué turno me toca ese día
                    const t = turnoDe(f)
                    return t && <span className={`zoom-turno ${t.clase}`} title={t.horario}>{t.nombre}</span>
                  })()}
                  {conIlustracion && (
                    // Vacaciones (playa) y home office: la escena llena el cuadro; en gris mientras espera, a color al aprobarse
                    <span className={`zoom-fondo ${aprobado ? 'a-color' : 'en-gris'}`} aria-hidden="true">
                      {evVac ? <EscenaPlaya /> : evHO ? <EscenaHomeOffice /> : <EscenaPermiso />}
                    </span>
                  )}
                  {fiesta && navidad && (
                    <span className="zoom-fondo a-color" aria-hidden="true"><EscenaNavidad /></span>
                  )}
                  {descanso && (
                    <span className="zoom-fondo a-color" aria-hidden="true"><EscenaDescanso /></span>
                  )}
                  {anioNuevo && (
                    <span className="zoom-fondo a-color" aria-hidden="true"><EscenaAnioNuevo /></span>
                  )}
                  {aniv && (
                    <span className="zoom-fondo a-color" aria-hidden="true">
                      <EscenaAniversario anios={Number(/(\d+)\s*año/.exec(aniversario.titulo || '')?.[1]) || null} />
                    </span>
                  )}
                  {fiesta && !navidad && !anioNuevo && (
                    <span className="zoom-deco a-color" aria-hidden="true"><IconoCategoria cat="festivo" size={34} /></span>
                  )}
                  {conIlustracion && (
                    // Estatus en la esquina superior derecha: palomita verde si ya se autorizó, reloj si está en espera
                    <span className={`zoom-estado ${aprobado ? 'ok' : 'espera'}`} aria-hidden="true">
                      {aprobado ? <Check size={12} strokeWidth={3.4} /> : <Clock size={12} strokeWidth={3} />}
                    </span>
                  )}
                  {/* Mi aniversario: el inicio de periodo va en la franja de abajo, como en los demás días con escena */}
                  {aniv
                    ? <span className="zoom-chip base aniv-pie"><IconoCategoria cat="aniversario" size={11} /> <span className="zc-txt">{fr && fr.desde === f ? `Inicia ${fr.nombre}` : 'Aniversario'}</span></span>
                    : fr && fr.desde === f && <span className="zoom-chip franja-chip">Inicia {fr.nombre}</span>}
                  {arrastrar && (() => {
                    // Mis vacaciones: cumpleaños y aniversarios solo como iconos en la esquina (con cuántos hay);
                    // los nombres se ven al pasar el mouse o al elegir el día
                    const cs = cumples[f] || []
                    // Siempre se ven los dos; con el filtro de cumpleaños o de aniversarios el otro va más tenue
                    const nAniv = cs.filter((c) => c.tipo === 'aniversario').length + (esAniversario(f) ? 1 : 0)
                    const nCumple = cs.filter((c) => c.tipo !== 'aniversario').length
                    if (!nAniv && !nCumple) return null
                    return (
                      <span className="zoom-festejos" aria-label={[nCumple && `${nCumple} cumpleaños`, nAniv && `${nAniv} aniversario${nAniv === 1 ? '' : 's'}`].filter(Boolean).join(' y ')}>
                        {nCumple > 0 && <span className={`zf cumple ${focoCat === 'aniversario' ? 'tenue' : ''}`}><IconoCategoria cat="cumpleanos" size={13} />{nCumple > 1 && <b>{nCumple}</b>}</span>}
                        {nAniv > 0 && <span className={`zf aniv ${focoCat === 'cumpleanos' ? 'tenue' : ''}`}><IconoCategoria cat="aniversario" size={13} />{nAniv > 1 && <b>{nAniv}</b>}</span>}
                      </span>
                    )
                  })()}
                  {!arrastrar && esAniversario(f) && <span className="zoom-chip aniv"><IconoCategoria cat="aniversario" size={11} /> {aniversario.titulo}</span>}
                  {festivos[f] && <span className={`zoom-chip rojo ${fiesta ? 'base' : ''}`}><IconoCategoria cat="festivo" size={11} /> {festivos[f]}</span>}
                  {!arrastrar && (cumples[f] || []).map((c) => (
                    <span key={`${c.tipo}-${c.usuario_id}`} className={`zoom-chip ${c.tipo === 'aniversario' ? 'aniv' : 'cumple'}`}
                      title={c.tipo === 'aniversario' ? 'Aniversario en la empresa' : 'Cumpleaños'}>
                      <IconoCategoria cat={c.tipo === 'aniversario' ? 'aniversario' : 'cumpleanos'} size={11} /> {textoCumple(c)}
                    </span>
                  ))}
                  {noLab.has(f) && !evs.length && (descanso
                    ? <span className="zoom-chip gris base"><IconoCategoria cat="descanso" size={11} /> Descanso</span>
                    : <span className="zoom-chip gris">Descanso</span>)}
                  {equipo && (() => {
                    // Todo mi equipo: quién falta ese día, con el color de lo que pidió (punteado si está en espera)
                    const max = evs.length > 3 ? 2 : 3
                    return (
                      <>
                        {evs.slice(0, max).map((e, i) => (
                          <span key={i} className={`zoom-chip eq-chip ${e.estado === 'solicitado' ? 'en-espera' : ''}`}
                            style={{ '--c': e.permiso ? PERMISO_CAPA.color : CATEGORIAS[e.cat]?.color }}>
                            <IconoCategoria cat={e.permiso ? 'permisos' : e.cat} size={10} />
                            <span className="eq-chip-nom">{nombreEquipo(personas[e.usuario_id]?.nombre)}</span>
                            {e.estado === 'solicitado' && <Clock size={10} strokeWidth={2.8} />}
                          </span>
                        ))}
                        {evs.length > max && <span className="zoom-chip eq-mas">+{evs.length - max} más</span>}
                      </>
                    )
                  })()}
                  {!equipo && evs.map((e, i) => {
                    // Con arrastre (Mis vacaciones): pendiente en naranja con reloj y aprobado en verde con palomita
                    // En la franja de un permiso va el icono de permiso (la hojita)
                    // Llegar tarde y salir temprano: su icono en un circulito (reloj naranja, salida verde) para saber de qué es
                    const icono = e === evPerm && e.cat === 'llegada_tarde' ? <i className="zoom-tipo tarde"><Clock size={10} strokeWidth={2.8} /></i>
                      : e === evPerm && e.cat === 'salida_temprana' ? <i className="zoom-tipo salida"><LogOut size={10} strokeWidth={2.8} /></i>
                      : e === evCuadro ? <IconoCategoria cat={e === evPerm ? 'otro_permiso' : e.cat} size={12} />
                      : arrastrar && e.estado === 'solicitado' ? <Clock size={11} strokeWidth={2.6} />
                      : arrastrar && e.estado === 'validado' ? <CircleCheck size={11} strokeWidth={2.6} />
                      : <IconoCategoria cat={e.cat} size={11} />
                    const contenido = (
                      <>
                        {/* Mis vacaciones: los permisos solo dicen «Permiso» (sin el tipo ni la hora) */}
                        {icono} {arrastrar && e.permiso ? 'Permiso' : CATEGORIAS[e.cat]?.label || e.tipo_nombre}
                        {!(arrastrar && e.permiso) && e.hora_inicio && !['vacaciones', 'home_office'].includes(e.cat) ? ` · ${e.cat === 'salida_tarde' ? e.hora_fin : e.hora_inicio}` : ''}
                        {e.estado === 'solicitado' ? (arrastrar ? ' · En espera' : ' (pendiente)') : e.estado === 'borrador' ? ' (borrador)' : ''}
                      </>
                    )
                    // Con arrastre el clic es para elegir días: la etiqueta es solo informativa
                    return arrastrar
                      ? (
                        <span key={i} className={`zoom-chip evento ${e.estado === 'solicitado' ? 'en-espera' : ''} ${e === evCuadro ? 'base' : ''}`}
                          style={e === evCuadro ? { background: e.permiso ? PERMISO_CAPA.color : e.cat === 'vacaciones' && e.anterior ? AZUL_OTRO_PERIODO
                            : CATEGORIAS[e.cat]?.color, color: '#fff' } : estiloEstado(e.cat, e.estado)}>{contenido}</span>
                      )
                      : (
                        <button key={i} type="button" className="zoom-chip evento"
                          style={estiloEvento(e.cat, e.estado, e.cat === 'vacaciones' && e.anterior ? AZUL_OTRO_PERIODO : undefined)}
                          title="Ver detalles" onClick={(ev) => { ev.stopPropagation(); onDia?.(f) }}>{contenido}</button>
                      )
                  })}
                </div>
              )
            })}
          </div>
        )
      })()}
      </div>

      {!compacto && <div className="cal-leyenda">
        {Object.entries(CATEGORIAS).filter(([k]) => k !== 'consulta_medica' && k !== 'equipo').map(([k, c]) => (
          <button key={k} type="button" className={`ley-chip ${foco === k ? 'activo' : ''} ${foco && foco !== k ? 'apagado' : ''}`}
            onClick={() => onFoco?.(foco === k ? null : k)} disabled={!onFoco}>
            <i style={{ background: c.color }} /> {c.label}
          </button>
        ))}
        {franjasDelAnio.map((x) => (
          <span key={x.desde} className="ley-chip estatico ley-franja" style={{ '--franja': x.color }}
            title={`Del ${fmtFecha(x.desde, false)}${x.hasta < '9999' ? ` al ${fmtFecha(x.hasta, false)}` : ' en adelante'}`}>
            <i /> {x.nombre}
          </span>
        ))}
        <span className="ley-estados">
          <i style={estiloEvento('vacaciones', 'validado')}>A</i> Aprobado
          <i style={estiloEvento('vacaciones', 'solicitado')}>P</i> Pendiente
          <i style={estiloEvento('vacaciones', 'borrador')}>B</i> Borrador
        </span>
      </div>}
      {ventanita()}
    </div>
  )
}
