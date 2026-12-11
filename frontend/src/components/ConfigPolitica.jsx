import { useEffect, useState } from 'react'
import { Hourglass, ListChecks, Pencil, Plus, Save, Scale, Trash2, X } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { fmtFecha, hoyISO, num, textoLimite } from '../utils'
import { confirmar } from './Dialogos'

const GENERACION = {
  aniversario: 'Al cumplir cada año de servicio (aniversario)',
  calendario: 'Cada 1 de enero (año calendario; el primero proporcional)',
  mensual: 'Mes a mes durante el año de servicio (proporcional)',
}
/** Jornada máxima semanal vigente en una fecha: el último cambio que ya empezó. */
export const jornadaMaximaEn = (limites, iso) => (limites || []).filter((l) => l.desde <= iso).at(-1)?.horas
/** El siguiente cambio de jornada máxima después de una fecha (p. ej. 46 h desde 2027). */
export const proximaJornadaMaxima = (limites, iso) => (limites || []).find((l) => l.desde > iso)

const DIAS_CORTOS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
const diasTxt = (d) => (d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1)
  ? `${DIAS_CORTOS[d[0]]}–${DIAS_CORTOS[d[d.length - 1]]}` : d.map((x) => DIAS_CORTOS[x]).join(', '))

/** Política de horas activa que le toca a un turno (fijo = administrativo; variable = operaciones), o undefined. */
const politicaDe = (pol, t) => (pol.politicas_horas || []).find((p) => p.activa && p.tipo_empleado === (t.fijo ? 'administrativo' : 'operaciones'))

/** Resumen en una línea de cómo se calcula el saldo con la política (activa o no). */
function resumenPolitica(p, año1) {
  const j = p.turnos[0]
  if (!p.activa) {
    return <>Cada día de la tabla es un día de su jornada (año 1 = <b>{año1} días</b>) y ven su saldo en <b>días</b>.</>
  }
  return <>
    1 día de la tabla = <b>{p.horas_por_dia} h</b>; cada día de descanso descuenta las horas por jornada de su turno
    {j ? <> ({j.nombre}: {j.horas_dia} h). Año 1 = {año1} × {p.horas_por_dia} = <b>{año1 * p.horas_por_dia} h</b> ({num((año1 * p.horas_por_dia) / j.horas_dia)} jornadas)</> : null}.
    {' '}{p.por_horas ? <>Se pueden tomar horas sueltas desde <b>{p.minimo_horas} h</b>.</> : <>Se toma por jornada completa.</>}
    {' '}Ven su saldo en <b>horas</b>.
  </>
}

/** Políticas de conversión por horas de la sede: activas primero; se editan, activan o desactivan. */
function PoliticasHoras({ pol, año1, recargar, setMsg }) {
  const { recargar: recargarSesion } = useAuth()
  const [edit, setEdit] = useState(null)
  const lista = pol.politicas_horas || []
  const activas = lista.filter((p) => p.activa)
  const inactivas = lista.filter((p) => !p.activa)

  async function guardar(p, cambios) {
    setMsg(null)
    const body = { nombre: p.nombre, activa: p.activa, horas_por_dia: Number(p.horas_por_dia), por_horas: !!p.por_horas,
      minimo_horas: Number(p.minimo_horas) || 1, descripcion: p.descripcion || null, ...cambios }
    try {
      await api(`/politicas-horas/${p.id}`, { method: 'PUT', body })
      setEdit(null)
      recargar()
      recargarSesion?.()
      return true
    } catch (e) {
      setMsg({ ok: false, t: e.message })
      return false
    }
  }

  async function alternar(p) {
    const activar = !p.activa
    const pregunta = activar
      ? `¿Activar «${p.nombre}»? ${p.empleados} empleado(s) de ${p.tipo_empleado_nombre.toLowerCase()} verán su saldo en horas (días de la tabla × ${p.horas_por_dia} h).`
      : `¿Desactivar «${p.nombre}»? ${p.empleados} empleado(s) de ${p.tipo_empleado_nombre.toLowerCase()} verán su saldo en días: cada día de la tabla será un día de su jornada.`
    if (await confirmar(pregunta)) guardar(p, { activa: activar })
  }

  const setE = (k) => (e) => setEdit({ ...edit, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  const tarjeta = (p) => (
    <div key={p.id} className={`ph-tarjeta ${p.activa ? 'activa' : ''}`}>
      <div className="ph-cab">
        <span className="ph-icono"><Hourglass size={16} /></span>
        <div className="ph-nombre">
          <b>{p.nombre}</b>
          <small>{p.tipo_empleado_nombre} · {p.empleados} empleado(s){p.turnos.length ? ` · ${p.turnos.map((j) => j.nombre).join(', ')}` : ''}</small>
        </div>
        <button type="button" role="switch" aria-checked={p.activa} className={`tu-switch ${p.activa ? 'si' : ''}`}
          onClick={() => alternar(p)} title={p.activa ? 'Desactivar la política' : 'Activar la política'}>
          <span className="tu-switch-txt">Activa</span>
          <span className="tu-switch-pista"><span /></span>
          <b>{p.activa ? 'Sí' : 'No'}</b>
        </button>
        <button className="icon-btn" title="Editar" onClick={() => setEdit(edit?.id === p.id ? null : { ...p })}><Pencil size={14} /></button>
      </div>
      <p className="ph-resumen">{resumenPolitica(p, año1)}</p>
      {p.descripcion && <p className="ph-desc">{p.descripcion}</p>}
      {edit?.id === p.id && (
        <div className="ph-editor">
          <label className="campo full">Nombre
            <input value={edit.nombre} maxLength={120} onChange={setE('nombre')} />
          </label>
          <label className="campo">1 día de la tabla equivale a (horas)
            <input type="number" min={1} max={24} value={edit.horas_por_dia} onChange={setE('horas_por_dia')} />
          </label>
          <label className="campo">Cómo se toman
            <select value={edit.por_horas ? 'horas' : 'jornada'} onChange={(e) => setEdit({ ...edit, por_horas: e.target.value === 'horas' })}>
              <option value="jornada">Por jornada completa</option>
              <option value="horas">Por jornada o por horas sueltas</option>
            </select>
          </label>
          {edit.por_horas && (
            <label className="campo">Mínimo de horas por solicitud
              <input type="number" min={1} max={24} value={edit.minimo_horas} onChange={setE('minimo_horas')} />
            </label>
          )}
          <label className="campo full">Descripción
            <textarea rows={2} maxLength={500} value={edit.descripcion || ''} onChange={setE('descripcion')} />
          </label>
          <div className="fila full">
            <div className="espacio" />
            <button className="btn btn-sm" onClick={() => setEdit(null)}><X size={14} /> Cancelar</button>
            <button className="btn btn-sm btn-primary" onClick={() => guardar(edit)}><Save size={14} /> Guardar</button>
          </div>
        </div>
      )}
    </div>
  )

  return (
    <section className="ph">
      <h4 className="ph-tit">Políticas de conversión por horas</h4>
      <div className="ph-grupo-tit">Activas · {activas.length}</div>
      {activas.length ? <div className="ph-lista">{activas.map(tarjeta)}</div> : <p className="muted ph-vacio">Ninguna activa: todos ven su saldo en días.</p>}
      {inactivas.length > 0 && <>
        <div className="ph-grupo-tit">Desactivadas · {inactivas.length}</div>
        <div className="ph-lista">{inactivas.map(tarjeta)}</div>
      </>}
    </section>
  )
}

/**
 * Política de vacaciones y permisos de la sede activa y las reglas vigentes que resultan.
 * `seccion` elige la parte que se muestra: 'politica', 'jornada_maxima' (va en Turnos) o 'reglas'.
 */
export default function ConfigPolitica({ seccion = 'politica' }) {
  const [pol, setPol] = useState(null)
  const [form, setForm] = useState(null)
  const [msg, setMsg] = useState(null)
  const [limites, setLimites] = useState(null) // jornada máxima semanal en edición

  const aplicar = (p) => {
    setPol(p)
    setLimites(null)
    const { meses_vigencia, equivalencia_horas, dias_anticipacion, modulo_consultas, modulo_cumpleanos,
      generacion_dias, aprobacion_gh_vacaciones, aprobacion_gh_permisos, caseta_qr, tol_salida_antes, tol_llegada_despues, tol_regreso_despues } = p
    setForm({ meses_vigencia, equivalencia_horas, dias_anticipacion, modulo_consultas, modulo_cumpleanos,
      generacion_dias, aprobacion_gh_vacaciones, aprobacion_gh_permisos, caseta_qr, tol_salida_antes, tol_llegada_despues, tol_regreso_despues })
  }
  const cargar = () => api('/politica').then(aplicar).catch((e) => setMsg({ ok: false, t: e.message }))
  useEffect(() => {
    cargar()
    window.addEventListener('politica:refrescar', cargar)  // al cambiar los tipos de permiso
    return () => window.removeEventListener('politica:refrescar', cargar)
  }, [])
  if (!pol || !form) return <div className="card">{msg ? <div className="alerta error">{msg.t}</div> : 'Cargando…'}</div>

  const set = (k, conv = (v) => v) => (e) => setForm({ ...form, [k]: conv(e.target.type === 'checkbox' ? e.target.checked : e.target.value) })

  async function guardar(extra = {}) {
    setMsg(null)
    try {
      aplicar(await api('/politica', { method: 'PUT', body: {
        ...extra, ...form, meses_vigencia: Number(form.meses_vigencia), dias_anticipacion: Number(form.dias_anticipacion),
        tol_salida_antes: Number(form.tol_salida_antes), tol_llegada_despues: Number(form.tol_llegada_despues),
        tol_regreso_despues: Number(form.tol_regreso_despues),
      } }))
      setMsg({ ok: true, t: `Política de ${pol.sede_nombre} guardada. Los saldos se recalculan automáticamente.` })
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  const año1 = pol.tabla[0]?.dias ?? 12

  return (
    <div className="card">
      {seccion === 'politica' && <>
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><Scale size={18} /> Política de vacaciones y permisos · {pol.sede_nombre}</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Las vacaciones se cuentan en <b>días hábiles</b>: no cuentan fines de semana, descansos del ciclo ni festivos de la sede.
      </p>
      <PoliticasHoras pol={pol} año1={año1} recargar={cargar} setMsg={setMsg} />

      <div className="pol-grid">
        <label className="campo">Vigencia de los días (meses)
          <input type="number" min={1} max={60} value={form.meses_vigencia} onChange={set('meses_vigencia')} />
          <span className="muted" style={{ fontSize: 11 }}>Después se pierden los días no usados.</span>
        </label>
        <label className="campo">Anticipación para pedir vacaciones (días)
          <input type="number" min={0} max={90} value={form.dias_anticipacion} onChange={set('dias_anticipacion')} />
        </label>
        <label className="campo full">Cuándo se generan los días
          <select value={form.generacion_dias} onChange={set('generacion_dias')}>
            {Object.entries(GENERACION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <span className="muted" style={{ fontSize: 11 }}>Si a alguien se le planean vacaciones sin saldo, se le descuentan de los próximos días que se generen.</span>
        </label>
        <div className="campo full">
          <span>Aprobación</span>
          <label className="checkbox"><input type="checkbox" checked={form.aprobacion_gh_vacaciones} onChange={set('aprobacion_gh_vacaciones')} /> Vacaciones: primero el jefe y después GH</label>
          <label className="checkbox"><input type="checkbox" checked={form.aprobacion_gh_permisos} onChange={set('aprobacion_gh_permisos')} /> Permisos: primero el jefe y después GH</label>
          <span className="muted" style={{ fontSize: 11 }}>Sin marcar, basta con la aprobación del jefe. GH siempre puede validar directamente.</span>
        </div>
        <div className="campo">
          <span>Módulos</span>
          <label className="checkbox"><input type="checkbox" checked={form.modulo_consultas} onChange={set('modulo_consultas')} /> Servicio médico (consultas)</label>
          <label className="checkbox"><input type="checkbox" checked={form.modulo_cumpleanos} onChange={set('modulo_cumpleanos')} /> Cumpleaños en el calendario</label>
        </div>
        <div className="campo full">
          <span>Caseta</span>
          <label className="checkbox"><input type="checkbox" checked={!!form.caseta_qr} onChange={set('caseta_qr')} /> Registrar entradas y salidas con el QR del empleado</label>
          <span className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
            Desactivado: caseta toca el permiso en su lista para registrar que la persona lo usó (salida, regreso o entrada) y no se muestran los QR.
          </span>
          <span>Tolerancias de caseta (minutos)</span>
          <div className="pol-grid">
            <label className="campo">Salir antes de la hora autorizada
              <input type="number" min={0} max={240} value={form.tol_salida_antes} onChange={set('tol_salida_antes')} />
              <span className="muted" style={{ fontSize: 11 }}>Salida temprana o durante la jornada.</span>
            </label>
            <label className="campo">Entrar después de la hora autorizada
              <input type="number" min={0} max={240} value={form.tol_llegada_despues} onChange={set('tol_llegada_despues')} />
              <span className="muted" style={{ fontSize: 11 }}>Llegada tarde; después se pide ingreso por retardo.</span>
            </label>
            <label className="campo">Regresar después de la hora autorizada
              <input type="number" min={0} max={240} value={form.tol_regreso_despues} onChange={set('tol_regreso_despues')} />
              <span className="muted" style={{ fontSize: 11 }}>Salida durante la jornada; después queda marcado como regreso tarde.</span>
            </label>
          </div>
        </div>
      </div>
      <div className="fila" style={{ marginTop: 10 }}>
        <div className="espacio" />
        <button className="btn btn-primary" onClick={guardar}><Save size={15} /> Guardar política</button>
      </div>
      </>}

      {seccion === 'jornada_maxima' && <>
      <h4 className="fila" style={{ gap: 6, margin: '0 0 4px' }}><Hourglass size={15} /> Jornada máxima semanal · {pol.sede_nombre}</h4>
      <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>Horas de trabajo por semana que permite la ley; Rol de turnos no deja asignar una semana que pase de ellas.</p>
      {limites ? (
        <div className="jmax-lista">
          {limites.map((l, i) => (
            <div key={i} className="fila jmax-fila">
              <span>Desde</span>
              <input type="date" value={l.desde} onChange={(e) => setLimites(limites.map((x, k) => (k === i ? { ...x, desde: e.target.value } : x)))} />
              <input type="number" min={1} max={84} value={l.horas} onChange={(e) => setLimites(limites.map((x, k) => (k === i ? { ...x, horas: e.target.value } : x)))} />
              <span>h por semana</span>
              <button className="icon-btn rojo" title="Quitar" disabled={limites.length === 1} onClick={() => setLimites(limites.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
          <div className="fila" style={{ gap: 8, marginTop: 6 }}>
            <button className="btn btn-sm" onClick={() => setLimites([...limites, { desde: hoyISO(), horas: limites.at(-1)?.horas ?? 48 }])}><Plus size={14} /> Agregar cambio</button>
            <div className="espacio" />
            <button className="btn btn-sm" onClick={() => setLimites(null)}>Cancelar</button>
            <button className="btn btn-sm btn-primary" disabled={limites.some((l) => !l.desde || !(Number(l.horas) > 0))}
              onClick={() => guardar({ jornada_maxima: limites.map((l) => ({ desde: l.desde, horas: Number(l.horas) })) })}>
              <Save size={14} /> Guardar</button>
          </div>
        </div>
      ) : (
        <div className="fila jmax-actual">
          {(() => {
            const hoy = hoyISO()
            const vigente = pol.jornada_maxima.findLastIndex((l) => l.desde <= hoy)
            return pol.jornada_maxima.slice(Math.max(vigente, 0)).map((l) => (
              <span key={l.desde} className={`chip ${l.desde <= hoy ? 'chip-activo' : ''}`}>
                <b>{l.horas} h</b> {l.desde <= hoy ? 'vigente' : `desde ${fmtFecha(l.desde, false)}`}
              </span>
            ))
          })()}
          <button className="icon-btn" title="Editar jornada máxima" onClick={() => setLimites(pol.jornada_maxima.map((l) => ({ ...l })))}><Pencil size={14} /></button>
        </div>
      )}
      </>}
      {msg && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}

      {seccion === 'reglas' && <>
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><ListChecks size={18} /> Reglas vigentes · {pol.sede_nombre}</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Resumen de cómo se aplican la tabla, la política y los turnos.</p>
      <ul className="reglas-vigentes">
        {pol.turnos.map((j) => (
          <li key={j.id}>
            <b>Turno {j.nombre}:</b> 1 día = <b>{j.horas_dia} h</b>; días hábiles {j.fijo ? (j.dias_fijos.length ? diasTxt(j.dias_fijos) : 'de lunes a viernes') : 'según Rol de turnos de su grupo'}.
            {' '}Año 1 = {politicaDe(pol, j)
              ? <>{año1} × {politicaDe(pol, j).horas_por_dia} h = <b>{año1 * politicaDe(pol, j).horas_por_dia} h</b> ({num((año1 * politicaDe(pol, j).horas_por_dia) / j.horas_dia)} jornadas; ve su saldo en horas)</>
              : <b>{año1} días</b>}.
            {' '}Bloque obligatorio: al menos una vez por periodo <b>{j.bloque_minimo} días seguidos</b>.
          </li>
        ))}
        <li>Los días se generan {pol.generacion_dias === 'calendario' ? 'cada 1 de enero (el primer año, proporcional a los meses trabajados)'
          : pol.generacion_dias === 'mensual' ? 'mes a mes durante cada año de servicio' : 'al cumplir cada año de servicio'} según la tabla de antigüedad{pol.tabla_propia ? ' de la sede' : ' (heredada de la sede principal)'} y se pierden a los <b>{pol.meses_vigencia} meses</b>.</li>
        <li>Mientras no se haya solicitado el bloque obligatorio, no se pueden pedir días sueltos que dejen el saldo por debajo de él.</li>
        <li>Caseta: {pol.caseta_qr ? 'registra entradas y salidas con el QR del empleado' : 'registra el uso del permiso con un toque (QR desactivado)'}. Puede salir hasta <b>{pol.tol_salida_antes} min</b> antes de la hora autorizada; la llegada tarde vale hasta <b>{pol.tol_llegada_despues} min</b> después y el regreso se marca tarde pasados <b>{pol.tol_regreso_despues} min</b>.</li>
        <li>Jornada máxima: <b>{jornadaMaximaEn(pol.jornada_maxima, hoyISO())} h por semana</b>{proximaJornadaMaxima(pol.jornada_maxima, hoyISO())
          && <>; a partir del {fmtFecha(proximaJornadaMaxima(pol.jornada_maxima, hoyISO()).desde, false)}, <b>{proximaJornadaMaxima(pol.jornada_maxima, hoyISO()).horas} h</b></>}.</li>
        {pol.dias_anticipacion > 0 && <li>Las vacaciones se piden con al menos <b>{pol.dias_anticipacion} día(s)</b> de anticipación.</li>}
        <li>Permisos habilitados: {pol.permisos_tipos?.length ? pol.permisos_tipos.map((t) => `${t.nombre}${t.limite_cantidad ? ` (${textoLimite(t)})` : ''}`).join(', ') : 'ninguno'}.</li>
        <li>Estados: Borrador → Solicitado → {pol.aprobacion_gh_vacaciones ? 'Aprobado por el jefe → ' : ''}Validado / Rechazado. Borrador y Solicitado ya apartan saldo.</li>
        {pol.turnos.some((j) => j.por_horas) && <li>Vacaciones por horas: {pol.turnos.filter((j) => j.por_horas).map((j) => `${j.nombre} (mín. ${j.minimo_horas} h)`).join(', ')}.</li>}
      </ul>
      </>}
    </div>
  )
}
