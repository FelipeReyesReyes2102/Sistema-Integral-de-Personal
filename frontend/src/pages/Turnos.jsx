import { useEffect, useState } from 'react'
import { CalendarCheck, CalendarRange, Pencil, Plus, Plane, Trash2 } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import ConfigPolitica from '../components/ConfigPolitica'
import Modal from '../components/Modal'
import SedeActual from '../components/SedeActual'
import { hhmm, puede } from '../utils'
import { confirmar, avisar } from '../components/Dialogos'

const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const DIAS_CORTOS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
// fijo: null hasta que se elige si es fijo o variable
const VACIO = { nombre: '', hora_entrada: '07:00', hora_salida: '19:00', horas_jornada: 12, descripcion: '', activo: true,
  fijo: null, dias_fijos: [], horas_semana: '', dias: [], especiales: [],
  bloque_minimo: 6, descuento: '', por_horas: false, minimo_horas: 1 }

// "L–V", "L, X, V"…
function diasTxt(dias) {
  const d = [...dias].sort((a, b) => a - b)
  if (d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1)) return `${DIAS_CORTOS[d[0]]}–${DIAS_CORTOS[d[d.length - 1]]}`
  return d.map((x) => DIAS_CORTOS[x]).join(', ')
}
const horasTxt = (h) => `${Number(h).toLocaleString('es-MX', { maximumFractionDigits: 1 })} h`

export default function Turnos() {
  const { user } = useAuth()
  const [lista, setLista] = useState([])
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const cargar = () => api('/turnos').then(setLista)
  useEffect(() => { cargar() }, [])

  const abrir = (t) => {
    setError('')
    setForm({
      ...t, hora_entrada: hhmm(t.hora_entrada), hora_salida: hhmm(t.hora_salida), horas_semana: t.horas_semana ?? '', descuento: t.descuento || '',
      dias: (t.dias || []).map((d) => ({ ...d, hora_entrada: hhmm(d.hora_entrada), hora_salida: hhmm(d.hora_salida) })),
      especiales: (t.especiales || []).map((e) => ({ ...e, hora_entrada: hhmm(e.hora_entrada), hora_salida: hhmm(e.hora_salida) })),
    })
  }
  const nuevo = () => { setError(''); setForm(VACIO) }

  async function guardar() {
    setError('')
    const faltan = [
      !form.nombre.trim() && 'el nombre',
      form.fijo === null && 'si es turno fijo o variable',
      form.fijo && !form.dias_fijos.length && 'los días que trabaja',
      form.fijo !== null && !(Number(form.horas_semana) > 0) && 'las horas a trabajar por semana',
      !(Number(form.horas_jornada) > 0) && 'las horas máximas por día',
      !(Number(form.bloque_minimo) > 0) && 'el bloque mínimo de vacaciones',
    ].filter(Boolean)
    if (faltan.length) {
      const lista = faltan.length > 1 ? `${faltan.slice(0, -1).join(', ')} y ${faltan[faltan.length - 1]}` : faltan[0]
      setError(`Te falta ${lista}.`)
      return
    }
    // Un turno fijo (Oficina) no se asigna en Rol de turnos; de uno variable se pregunta al crearlo
    let enRol = form.en_rol
    if (form.fijo) enRol = false
    else if (!form.id) {
      enRol = await confirmar('Así podrás asignarlo a los grupos cada semana.',
        { titulo: `¿«${form.nombre.trim()}» se ve en Rol de turnos?`, aceptar: 'Sí, que se vea', cancelar: 'No' })
    }
    const body = {
      ...form, nombre: form.nombre.trim(), horas_jornada: Number(form.horas_jornada), horas_semana: Number(form.horas_semana),
      bloque_minimo: Number(form.bloque_minimo), descuento: form.descuento || null, minimo_horas: Number(form.minimo_horas) || 1,
      en_rol: enRol,
      dias_fijos: form.fijo ? form.dias_fijos : [],
      dias: form.fijo ? form.dias.filter((d) => form.dias_fijos.includes(d.dia)) : [],
      especiales: form.especiales.map((e) => ({ ...e, fecha_fin: e.fecha_fin || null })),
    }
    try {
      if (form.id) await api(`/turnos/${form.id}`, { method: 'PUT', body })
      else await api('/turnos', { method: 'POST', body })
      setForm(null)
      cargar()
    } catch (e) {
      setError(e.message)
    }
  }

  async function borrar(t) {
    if (!await confirmar(`¿Eliminar el turno ${t.nombre}? Los empleados quedarán sin turno.`, { peligro: true })) return
    await api(`/turnos/${t.id}`, { method: 'DELETE' }).catch((e) => avisar(e.message, { tipo: 'error' }))
    cargar()
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const toggleDiaFijo = (i) => setForm({
    ...form,
    dias_fijos: form.dias_fijos.includes(i) ? form.dias_fijos.filter((d) => d !== i) : [...form.dias_fijos, i].sort((a, b) => a - b),
  })

  // Horario por día: si el día no tiene horario propio, usa el general
  const delDia = (i) => form.dias.find((d) => d.dia === i)
  const togglePropio = (i) => setForm({
    ...form,
    dias: delDia(i) ? form.dias.filter((d) => d.dia !== i)
      : [...form.dias, { dia: i, hora_entrada: form.hora_entrada, hora_salida: form.hora_salida }].sort((a, b) => a.dia - b.dia),
  })
  const setDia = (i, k) => (e) => setForm({ ...form, dias: form.dias.map((d) => (d.dia === i ? { ...d, [k]: e.target.value } : d)) })
  // Ejemplo de la oficina: lunes a jueves 8:30–17:30 y viernes 8:30–15:00
  const plantillaOficina = () => setForm({
    ...form, dias_fijos: [0, 1, 2, 3, 4],
    dias: [0, 1, 2, 3].map((dia) => ({ dia, hora_entrada: '08:30', hora_salida: '17:30' })).concat({ dia: 4, hora_entrada: '08:30', hora_salida: '15:00' }),
  })

  return (
    <>
    <SedeActual que="Los turnos nuevos" />
    <div className="card">
      <div className="fila" style={{ marginBottom: 14 }}>
        <div className="muted">Define los horarios. Se usan para prellenar permisos y limitar su duración a la jornada de ese día.</div>
        <div className="espacio" />
        <button className="btn btn-primary" onClick={nuevo}><Plus size={16} /> Nuevo turno</button>
      </div>
      <div className="tabla-wrap">
        <table className="tabla">
          <thead><tr><th>Turno</th><th>Horario</th><th>Por día</th><th>Por semana</th><th>Vacaciones</th><th /></tr></thead>
          <tbody>
            {lista.map((t) => (
              <tr key={t.id}>
                <td style={{ opacity: t.activo ? 1 : 0.6 }}><b>{t.nombre}</b>{!t.activo && <span className="turno-tipo"> Inactivo</span>}{t.sede_nombre && <div className="muted" style={{ fontSize: 11 }}>{t.sede_nombre}</div>}
                  {t.descripcion && <div className="muted" style={{ fontSize: 11 }}>{t.descripcion}</div>}</td>
                <td>{t.resumen || `${hhmm(t.hora_entrada)}–${hhmm(t.hora_salida)}`}
                  {t.dias?.length > 0 && <div className="muted" style={{ fontSize: 11 }}>General: {hhmm(t.hora_entrada)}–{hhmm(t.hora_salida)}</div>}</td>
                <td>Máx. {t.horas_jornada} h
                  {t.empleados > 0 && <div className="muted" style={{ fontSize: 11 }}>{t.empleados} persona(s)</div>}</td>
                <td>
                  {t.fijo ? (
                    <><span className="turno-tipo fijo">Fijo</span> {diasTxt(t.dias_fijos)}
                      <div className="muted" style={{ fontSize: 11 }}>{t.horas_semana ? `${horasTxt(t.horas_semana)} a trabajar` : 'Sin horas por semana'}</div></>
                  ) : (
                    <><span className="turno-tipo">Variable</span> según el rol
                      <div className="muted" style={{ fontSize: 11 }}>{t.horas_semana ? `${horasTxt(t.horas_semana)} a trabajar` : 'Sin horas por semana'}</div></>
                  )}
                </td>
                <td>1 día = {t.horas_jornada} h
                  <div className="muted" style={{ fontSize: 11 }}>Bloque de {t.bloque_minimo} días{t.por_horas ? ` · por horas desde ${t.minimo_horas} h` : ''}</div></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="icon-btn" onClick={() => abrir(t)}><Pencil size={16} /></button>{' '}
                  <button className="icon-btn rojo" onClick={() => borrar(t)}><Trash2 size={16} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {form && (
        <Modal titulo={form.id ? 'Editar turno' : 'Nuevo turno'} onClose={() => setForm(null)} ancho
          pie={<><button className="btn" onClick={() => setForm(null)}>Cancelar</button><button className="btn btn-primary" onClick={guardar}>Guardar</button></>}>
          <div className="form-grid">
            <label className="campo full">Nombre<input value={form.nombre} onChange={set('nombre')} /></label>
          </div>

          <div className="turno-tipos" role="radiogroup" aria-label="¿Es turno fijo?">
            <span className="turno-tipos-q">¿Es turno fijo?</span>
            <button type="button" role="radio" aria-checked={form.fijo === true} className={`turno-tipo-op ${form.fijo === true ? 'on' : ''}`}
              onClick={() => setForm({ ...form, fijo: true, bloque_minimo: form.id ? form.bloque_minimo : 6 })}>
              <CalendarCheck size={20} />
              <span><b>Sí, días fijos</b><small>Trabaja los mismos días cada semana, como Oficina.</small></span>
            </button>
            <button type="button" role="radio" aria-checked={form.fijo === false} className={`turno-tipo-op ${form.fijo === false ? 'on' : ''}`}
              onClick={() => setForm({ ...form, fijo: false, bloque_minimo: form.id ? form.bloque_minimo : 4 })}>
              <CalendarRange size={20} />
              <span><b>No, variable</b><small>Días y horario según el rol, como Producción.</small></span>
            </button>
          </div>

          {form.fijo !== null && (
            <div className="form-grid">
              {form.fijo && (
                <div className="campo full">Días que trabaja
                  <div className="fila" style={{ gap: 6 }}>
                    {DIAS_CORTOS.map((c, i) => (
                      <button key={i} type="button" title={DIAS[i]} className={`dia-chip ${form.dias_fijos.includes(i) ? 'on' : ''}`}
                        onClick={() => toggleDiaFijo(i)}>{c}</button>
                    ))}
                  </div>
                </div>
              )}
              <label className="campo">Entrada (horario general)<input type="time" value={form.hora_entrada} onChange={set('hora_entrada')} /></label>
              <label className="campo">Salida (horario general)<input type="time" value={form.hora_salida} onChange={set('hora_salida')} /></label>
              <label className="campo">Horas máximas por día<input type="number" min={1} max={24} value={form.horas_jornada} onChange={set('horas_jornada')} />
                <span className="muted" style={{ fontSize: 11 }}>Las que pasen son horas extra. Un día de vacaciones descuenta estas horas.</span></label>
              <label className="campo">Horas a trabajar por semana
                <input type="number" min={1} max={168} step={0.5} value={form.horas_semana} onChange={set('horas_semana')} />
                <span className="muted" style={{ fontSize: 11 }}>{form.fijo ? 'Las que pasen son horas extra.' : 'Rol de turnos no deja asignar una semana con menos.'}</span></label>
              <label className="campo full">Descripción<input value={form.descripcion || ''} onChange={set('descripcion')} /></label>
              <label className="checkbox"><input type="checkbox" checked={form.activo} onChange={set('activo')} /> Activo</label>
              {form.id && !form.fijo && <label className="checkbox"><input type="checkbox" checked={form.en_rol} onChange={set('en_rol')} /> Se ve en Rol de turnos</label>}
            </div>
          )}

          {form.fijo && form.dias_fijos.length > 0 && (
            <div className="turno-sec">
              <div className="fila">
                <b>Horario por día</b>
                <span className="muted" style={{ fontSize: 12 }}>Los días sin horario propio usan el general.</span>
                <div className="espacio" />
                <button className="btn btn-sm" onClick={plantillaOficina} title="Lunes a jueves 8:30–17:30 y viernes 8:30–15:00">Oficina L–J / V corto</button>
              </div>
              <div className="turno-dias">
                {form.dias_fijos.map((i) => {
                  const d = delDia(i)
                  return (
                    <div key={i} className={`turno-dia ${d ? 'propio' : ''}`}>
                      <label className="checkbox"><input type="checkbox" checked={!!d} onChange={() => togglePropio(i)} /> {DIAS[i]}</label>
                      {d ? (
                        <span className="fila" style={{ gap: 6 }}>
                          <input type="time" value={d.hora_entrada} onChange={setDia(i, 'hora_entrada')} aria-label={`Entrada ${DIAS[i]}`} />
                          <span>a</span>
                          <input type="time" value={d.hora_salida} onChange={setDia(i, 'hora_salida')} aria-label={`Salida ${DIAS[i]}`} />
                        </span>
                      ) : <span className="muted">General · {form.hora_entrada} a {form.hora_salida}</span>}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          {form.fijo !== null && (
            <div className="turno-sec">
              <div className="fila"><b><Plane size={15} style={{ verticalAlign: -2 }} /> Vacaciones</b>
                <span className="muted" style={{ fontSize: 12 }}>Reglas para quien tiene este turno.</span></div>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <label className="campo">Bloque mínimo (días seguidos)
                  <input type="number" min={1} max={30} value={form.bloque_minimo} onChange={set('bloque_minimo')} />
                  <span className="muted" style={{ fontSize: 11 }}>Se toman al menos una vez por periodo.</span></label>
                <label className="campo">Saldo en
                  <select value={form.descuento} onChange={set('descuento')}>
                    <option value="">Lo que diga la política de la sede</option>
                    <option value="horas">Horas</option>
                    <option value="dias">Días</option>
                  </select></label>
                <label className="checkbox"><input type="checkbox" checked={form.por_horas} onChange={set('por_horas')} /> Se pueden pedir por horas</label>
                {form.por_horas && <label className="campo">Mínimo de horas por solicitud
                  <input type="number" min={1} max={23} value={form.minimo_horas} onChange={set('minimo_horas')} /></label>}
              </div>
            </div>
          )}
          {error && <div className="alerta error">{error}</div>}
        </Modal>
      )}
    </div>
    {puede(user, 'configuracion.vacaciones') && <ConfigPolitica seccion="jornada_maxima" />}
    </>
  )
}
