import { useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import { esAdmin, TIPOS_NOMINA, TIPOS_PERMISO_SOLICITABLES, fmtFecha, hhmm, horasEntre, hoyISO, num, textoLimite } from '../utils'
import FormularioOtek, { Campo } from './FormularioOtek'
import SelectorJefe from './SelectorJefe'
import { avisar } from './Dialogos'

const HORARIO = {
  llegada_tarde: ['Hora de entrada del turno', 'Hora de llegada'],
  salida_temprana: ['Hora de salida', 'Hora de salida del turno'],
  salida_intermedia: ['Sale a las', 'Regresa a las'],
  consulta_medica: ['Sale a consulta', 'Regresa a las'],
}

// Título de la ventana según el tipo de permiso elegido
const TITULOS = {
  llegada_tarde: 'PERMISO DE LLEGADA TARDE',
  salida_temprana: 'PERMISO DE SALIDA TEMPRANA',
  salida_intermedia: 'PERMISO DE SALIDA DURANTE LA JORNADA',
  consulta_medica: 'CONSULTA CON MÉDICO DE PLANTA',
  home_office: 'SOLICITUD DE HOME OFFICE',
}

/** Permisos de salida o ingreso (formato O-tek): los tipos base y los que agregue GH en la sede (por horas o por días). */
export default function PermisoModal({ tipoInicial = '', fechaInicial, fechaFinInicial, usuario, permiso, onClose, onSaved,
  tipos: tiposProp = null, motivoInicial = '', fechaFija = false, horaElegida = '' }) {
  const [tiposSede, setTiposSede] = useState(tiposProp)
  const [uso, setUso] = useState(null)
  const [turno, setTurno] = useState(null)
  const [departamentos, setDepartamentos] = useState([])
  const [form, setForm] = useState({
    tipo: permiso?.tipo || tipoInicial,
    fecha: permiso?.fecha || fechaInicial || hoyISO(),
    fecha_fin: permiso?.fecha_fin || fechaFinInicial || fechaInicial || hoyISO(),
    hora_inicio: hhmm(permiso?.hora_inicio) || (tipoInicial === 'salida_temprana' ? horaElegida : ''),
    hora_fin: hhmm(permiso?.hora_fin) || (tipoInicial === 'llegada_tarde' ? horaElegida : ''),
    motivo: permiso?.motivo || motivoInicial,
    departamento: permiso?.departamento || usuario?.departamento || '',
    tipo_nomina: permiso?.tipo_nomina || '',
    aprobador_id: permiso?.aprobador_id || null,
  })
  const [firma, setFirma] = useState(null)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const { user } = useAuth()

  useEffect(() => {
    api('/departamentos').then((l) => {
      setDepartamentos(l)
      // Un departamento que ya no está en el catálogo se vuelve a elegir
      setForm((f) => (f.departamento && !l.includes(f.departamento) ? { ...f, departamento: '' } : f))
    }).catch(() => {})
  }, [usuario?.id])

  // Tipos de permiso de la sede (los base y los agregados por GH)
  useEffect(() => {
    if (tiposProp) { setTiposSede(tiposProp); return }
    api('/politica').then((p) => setTiposSede(p.permisos_tipos || null)).catch(() => setTiposSede(null))
  }, [tiposProp])

  // Horario del turno en la fecha del permiso (horario por día y horarios especiales como Short Friday)
  useEffect(() => {
    if (!form.fecha) return
    api('/turnos/horario', { query: { fecha: form.fecha, ...(usuario?.id ? { usuario_id: usuario.id } : {}) } })
      .then((h) => setTurno(h.turno ? { hora_entrada: h.entrada, hora_salida: h.salida, especial: h.especial } : null))
      .catch(() => setTurno(null))
  }, [usuario?.id, form.fecha])

  // Prellenar con el horario del turno según el tipo
  useEffect(() => {
    if (!turno || permiso) return
    // Conserva la hora que ya se indicó en el panel del calendario
    const propia = form.tipo === tipoInicial ? horaElegida : ''
    if (form.tipo === 'llegada_tarde') setForm((f) => ({ ...f, hora_inicio: hhmm(turno.hora_entrada), hora_fin: propia }))
    if (form.tipo === 'salida_temprana') setForm((f) => ({ ...f, hora_inicio: propia, hora_fin: hhmm(turno.hora_salida) }))
  }, [form.tipo, turno])

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const horas = horasEntre(form.hora_inicio, form.hora_fin)
  const requiereJefe = !esAdmin(usuario)
  const lista = tiposSede
    ? tiposSede.filter((t) => t.clave !== 'permuta').map((t) => [t.clave, t.nombre])  // la permuta tiene su formulario
    : Object.entries(TIPOS_PERMISO_SOLICITABLES)
  if (permiso && !lista.some(([k]) => k === permiso.tipo)) lista.push([permiso.tipo, permiso.tipo_nombre || permiso.tipo])
  const cfg = tiposSede?.find((t) => t.clave === form.tipo)
    || { clave: form.tipo, nombre: permiso?.tipo_nombre, modalidad: form.tipo === 'home_office' || permiso?.por_dias ? 'dias' : 'horas', pide_nomina: form.tipo !== 'home_office' }
  const esHO = cfg.modalidad === 'dias'  // por días (home office u otro tipo de la sede)
  const pideNomina = !esHO && cfg.pide_nomina !== false
  const completo = form.tipo && form.fecha && form.motivo.trim() && form.departamento && (!requiereJefe || form.aprobador_id)
    && (esHO ? form.fecha_fin >= form.fecha : form.hora_inicio && form.hora_fin && (!pideNomina || form.tipo_nomina))
  const naturales = form.fecha && form.fecha_fin ? Math.round((new Date(form.fecha_fin) - new Date(form.fecha)) / 864e5) + 1 : 0
  // Permiso por horas en varios días: al crear se puede indicar "hasta" y se genera uno por cada día laboral
  const varios = !fechaFija && !esHO && !permiso && form.fecha_fin > form.fecha

  // Cuánto lleva usado del límite del tipo (mes, año o en total)
  useEffect(() => {
    if (!cfg.limite_cantidad || !form.tipo || !form.fecha) { setUso(null); return }
    api('/permisos/uso', { query: { tipo: form.tipo, fecha: form.fecha, ...(usuario?.id ? { usuario_id: usuario.id } : {}),
      ...(permiso ? { excluir_id: permiso.id } : {}) } }).then(setUso).catch(() => setUso(null))
  }, [form.tipo, form.fecha, cfg.limite_cantidad, usuario?.id])

  async function guardar(enviar) {
    setError('')
    setGuardando(true)
    const body = {
      ...form, enviar, usuario_id: usuario?.id, firma,
      tipo_nomina: pideNomina ? form.tipo_nomina || null : null,
      fecha_fin: fechaFija ? (esHO ? form.fecha : null) : esHO || varios ? form.fecha_fin : null,
      hora_inicio: esHO ? null : form.hora_inicio || null,
      hora_fin: esHO ? null : form.hora_fin || null,
    }
    try {
      if (permiso) await api(`/permisos/${permiso.id}`, { method: 'PUT', body })
      else if (varios) {
        const r = await api('/permisos/varios', { method: 'POST', body })
        avisar(`Se ${r.length === 1 ? 'creó 1 permiso' : `crearon ${r.length} permisos`}, uno por cada día laboral del rango. Tu jefe los aprueba todos juntos.`, { tipo: 'exito', titulo: 'Permisos creados' })
      } else await api('/permisos', { method: 'POST', body })
      window.dispatchEvent(new Event('pendientes:refrescar'))
      onSaved()
    } catch (e) {
      setError(e.message)
    } finally {
      setGuardando(false)
    }
  }

  const etiquetas = HORARIO[form.tipo] || ['Hora inicio', 'Hora fin']

  const paraOtro = usuario && user && usuario.id !== user.id
  const titulo = TITULOS[form.tipo] || (cfg.nombre ? `PERMISO: ${cfg.nombre.toUpperCase()}` : 'PERMISO DE SALIDA O INGRESO')

  return (
    <FormularioOtek titulo={titulo.charAt(0) + titulo.slice(1).toLowerCase()} subtitulo={paraOtro ? `Para: ${usuario.nombre}` : null}
      onClose={onClose} onFirma={setFirma} enviando={guardando}
      enviarDeshabilitado={!completo || !firma} onEnviar={() => guardar(true)}
      pieExtra={
        <button className="btn btn-sm" disabled={!form.tipo || (!esHO && (!form.hora_inicio || !form.hora_fin)) || guardando}
          onClick={() => guardar(false)}>Guardar borrador</button>
      }>
      {fechaFija ? (
        // Tipo y día ya elegidos en el calendario: un permiso por día
        <Campo label="Día" full>
          <div className="fo-fijo">{fmtFecha(form.fecha)}</div>
        </Campo>
      ) : (<>
      <Campo label="Tipo de permiso" requerido full>
        <select value={form.tipo} onChange={set('tipo')}>
          <option value="">Selecciona…</option>
          {lista.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Campo>

      <Campo label={esHO || !permiso ? 'Desde' : 'Fecha'} requerido>
        <input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value, fecha_fin: form.fecha_fin < e.target.value ? e.target.value : form.fecha_fin })} />
      </Campo>
      {!esHO && !permiso && (
        <Campo label="Hasta" ayuda={varios ? `${naturales} día(s) naturales: se crea un permiso con el mismo horario por cada día laboral.`
          : 'Para varios días, elige el último día.'}>
          <input type="date" value={form.fecha_fin} min={form.fecha} onChange={set('fecha_fin')} />
        </Campo>
      )}
      </>)}
      {esHO ? (fechaFija ? null : (
        <Campo label="Hasta" requerido ayuda={naturales > 0 ? `${naturales} día(s) naturales; solo cuentan tus días laborales.` : null}>
          <input type="date" value={form.fecha_fin} min={form.fecha} onChange={set('fecha_fin')} />
        </Campo>
      )) : (
        <Campo label="Horario" requerido
          ayuda={turno ? `Horario ese día: ${hhmm(turno.hora_entrada)} - ${hhmm(turno.hora_salida)}${turno.especial ? ` (${turno.especial})` : ''}` : null}>
          <div className="fo-horas">
            <input type="time" value={form.hora_inicio} onChange={set('hora_inicio')} title={etiquetas[0]} aria-label={etiquetas[0]} />
            <span>a</span>
            <input type="time" value={form.hora_fin} onChange={set('hora_fin')} title={etiquetas[1]} aria-label={etiquetas[1]} />
            <b>{form.hora_inicio && form.hora_fin ? `${num(horas)} h` : ''}</b>
          </div>
        </Campo>
      )}

      <Campo label="Departamento" requerido full={!pideNomina}>
        <select value={form.departamento} onChange={set('departamento')}>
          <option value="">Selecciona…</option>
          {departamentos.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </Campo>
      {pideNomina && (
        <Campo label="Tiempo en nómina" requerido>
          <select value={form.tipo_nomina} onChange={set('tipo_nomina')}>
            <option value="">Selecciona…</option>
            {Object.entries(TIPOS_NOMINA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Campo>
      )}

      <Campo label={form.tipo === 'home_office' ? 'Actividades a realizar' : 'Motivo'} requerido full>
        <input value={form.motivo} onChange={set('motivo')} />
      </Campo>
      <Campo label="Jefe que aprueba" requerido={requiereJefe} full>
        <SelectorJefe empleado={usuario} value={form.aprobador_id}
          onChange={(v) => setForm((f) => ({ ...f, aprobador_id: v }))} />
      </Campo>

      <div className="full fo-mensajes">
        {esHO && <div className="fo-ayuda">{cfg.nombre || 'Este permiso'} no descuenta vacaciones; requiere la aprobación de tu jefe.
          {cfg.max_dias_solicitud ? ` Máximo ${cfg.max_dias_solicitud} día(s) naturales por solicitud.` : ''}</div>}
        {cfg.limite_cantidad && (
          <div className={`fo-ayuda ${uso && uso.usado >= uso.limite ? 'error-texto' : ''}`}>
            Límite: {textoLimite(cfg)}{uso ? ` · llevas ${num(uso.usado)}, te quedan ${num(Math.max(uso.limite - uso.usado, 0))}` : ''}.
          </div>
        )}
        {form.tipo && !esHO && <div className="fo-ayuda">{etiquetas[0]} → {etiquetas[1]}.</div>}
        {error && <div className="alerta error">{error}</div>}
        {completo && !firma && <div className="fo-ayuda">Firma en el recuadro de la derecha para enviar.</div>}
      </div>
    </FormularioOtek>
  )
}
