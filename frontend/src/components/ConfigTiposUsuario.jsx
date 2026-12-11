import { useEffect, useMemo, useState } from 'react'
import { Check, Lock, Plus, Save, Trash2, UserCog, Users } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { confirmar } from './Dialogos'

/** Configuración → Tipos de usuario: qué puede hacer cada tipo en cada módulo, y tipos nuevos. */
export default function ConfigTiposUsuario() {
  const { recargar } = useAuth()
  const [datos, setDatos] = useState(null)   // { tipos, modulos, bases, puede_editar }
  const [elegido, setElegido] = useState(null) // id del tipo, o 'nuevo'
  const [borrador, setBorrador] = useState(null) // { nombre, base, descripcion, permisos: Set }
  const [msg, setMsg] = useState(null)
  const [guardando, setGuardando] = useState(false)

  const cargar = (id) => api('/tipos-usuario').then((d) => {
    setDatos(d)
    const t = d.tipos.find((x) => x.id === id) || d.tipos[0]
    if (t) abrir(t)
  }).catch((e) => setMsg({ ok: false, t: e.message }))
  useEffect(() => { cargar() }, [])

  function abrir(t) {
    setElegido(t.id)
    setBorrador({ nombre: t.nombre, base: t.base, descripcion: t.descripcion || '', permisos: new Set(t.permisos) })
  }

  const tipo = datos?.tipos.find((t) => t.id === elegido)
  const nuevo = elegido === 'nuevo'
  const fijo = !!tipo?.fijo
  const editable = datos?.puede_editar && !fijo
  const cambiado = useMemo(() => {
    if (!borrador) return false
    if (nuevo) return true
    if (!tipo) return false
    const a = [...borrador.permisos].sort().join(','), b = [...tipo.permisos].sort().join(',')
    return a !== b || borrador.nombre.trim() !== tipo.nombre || (!tipo.sistema && (borrador.descripcion || '') !== (tipo.descripcion || ''))
  }, [borrador, tipo, nuevo])

  async function cambiarA(t) {
    if (cambiado && !await confirmar('Tienes cambios sin guardar. ¿Descartarlos?', { peligro: true })) return
    setMsg(null)
    abrir(t)
  }

  async function crearNuevo() {
    if (cambiado && !await confirmar('Tienes cambios sin guardar. ¿Descartarlos?', { peligro: true })) return
    setMsg(null)
    const base = datos.tipos.find((t) => t.clave === 'oficina') || datos.tipos.find((t) => !t.fijo)
    setElegido('nuevo')
    setBorrador({ nombre: '', base: base?.clave || 'oficina', descripcion: '', permisos: new Set(base?.permisos || []) })
  }

  // Al elegir en qué se basa, se copian los permisos de ese tipo como punto de partida
  function cambiarBase(clave) {
    const t = datos.tipos.find((x) => x.clave === clave)
    setBorrador((b) => ({ ...b, base: clave, permisos: new Set(t?.permisos || []) }))
  }

  // Una función del módulo da también el acceso a él
  const alternar = (m, f) => setBorrador((b) => {
    const p = new Set(b.permisos)
    if (p.has(f)) p.delete(f)
    else {
      p.add(f)
      if (m.acceso) p.add(m.acceso)
    }
    return { ...b, permisos: p }
  })

  // «Puede ingresar»: al quitarlo se quitan todas sus funciones; al darlo, solo lo mínimo
  const alternarModulo = (m) => setBorrador((b) => {
    const p = new Set(b.permisos)
    if (m.funciones.some((f) => p.has(f.clave))) m.funciones.forEach((f) => p.delete(f.clave))
    else (m.acceso ? [m.acceso] : m.al_activar).forEach((f) => p.add(f))
    return { ...b, permisos: p }
  })

  async function guardar() {
    setMsg(null)
    if (!borrador.nombre.trim()) return setMsg({ ok: false, t: 'Escribe el nombre del tipo de usuario.' })
    setGuardando(true)
    const body = { nombre: borrador.nombre.trim(), permisos: [...borrador.permisos], descripcion: borrador.descripcion || null }
    try {
      const t = nuevo
        ? await api('/tipos-usuario', { method: 'POST', body: { ...body, base: borrador.base } })
        : await api(`/tipos-usuario/${tipo.id}`, { method: 'PUT', body })
      await cargar(t.id)
      recargar?.()  // si cambió su propio tipo, el menú se actualiza
      setMsg({ ok: true, t: nuevo ? `Se creó «${t.nombre}». Ya lo puedes asignar en el alta o edición de empleados.` : `Se guardaron los permisos de «${t.nombre}».` })
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    } finally {
      setGuardando(false)
    }
  }

  async function borrar() {
    if (!await confirmar(`¿Eliminar el tipo de usuario «${tipo.nombre}»?`, { peligro: true })) return
    try {
      await api(`/tipos-usuario/${tipo.id}`, { method: 'DELETE' })
      setMsg({ ok: true, t: `Se eliminó «${tipo.nombre}».` })
      await cargar()
    } catch (e) {
      setMsg({ ok: false, t: e.message })
    }
  }

  if (!datos || !borrador) return <div className="card">{msg ? <div className="alerta error">{msg.t}</div> : 'Cargando…'}</div>

  const sistema = datos.tipos.filter((t) => t.sistema)
  const propios = datos.tipos.filter((t) => !t.sistema)
  const modulosDe = (permisos) => datos.modulos.filter((m) => m.funciones.some((f) => permisos.includes(f.clave))).length
  const boton = (t) => (
    <button key={t.id} type="button" className={`tu-tipo ${elegido === t.id ? 'elegido' : ''}`} onClick={() => cambiarA(t)}>
      <b>{t.nombre}{t.fijo && <Lock size={11} />}</b>
      <small><Users size={11} /> {t.usuarios} {t.usuarios === 1 ? 'persona' : 'personas'} · {t.fijo ? 'todos los módulos' : `${modulosDe(t.permisos)} ${modulosDe(t.permisos) === 1 ? 'módulo' : 'módulos'}`}</small>
      {!t.sistema && t.base_nombre && <small>Como {t.base_nombre}</small>}
    </button>
  )
  const bloqueado = !editable && !nuevo

  return (
    <div className="card tu">
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><UserCog size={18} /> Tipos de usuario y permisos</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Elige un tipo y marca a qué módulos entra y qué puede hacer en cada uno. Las casillas del empleado
        («Es jefe», «Puede registrar consultas médicas») se suman a los permisos de su tipo.
      </p>
      <div className="tu-cuerpo">
        <aside className="tu-lista">
          <div className="tu-grupo">Del sistema</div>
          {sistema.map(boton)}
          <div className="tu-grupo">Creados por GH</div>
          {propios.length ? propios.map(boton) : <span className="muted tu-vacio">Aún no hay.</span>}
          {datos.puede_editar && (
            <button type="button" className={`tu-tipo tu-agregar ${nuevo ? 'elegido' : ''}`} onClick={crearNuevo}><Plus size={14} /> Nuevo tipo de usuario</button>
          )}
        </aside>

        <section className="tu-editor">
          <div className="tu-cabecera">
            <label className="campo">Nombre
              <input value={borrador.nombre} onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })}
                disabled={!editable && !nuevo} maxLength={80} placeholder="Ej. Supervisor de planta" />
            </label>
            {nuevo ? (
              <label className="campo">Se comporta como
                <select value={borrador.base} onChange={(e) => cambiarBase(e.target.value)}>
                  {datos.bases.map((b) => <option key={b.clave} value={b.clave}>{b.nombre}</option>)}
                </select>
              </label>
            ) : (
              <div className="campo">
                <span>{tipo.sistema ? 'Tipo del sistema' : 'Se comporta como'}</span>
                <div className="tu-base">{tipo.sistema ? (tipo.descripcion || tipo.nombre) : tipo.base_nombre}</div>
              </div>
            )}
          </div>
          {nuevo && (
            <p className="muted tu-nota">«Se comporta como» define lo que no es un permiso: p. ej. Planta tiene grupo y turno, y Médico y
              Caseta no piden vacaciones. Empieza con sus permisos; cámbialos abajo.</p>
          )}
          {fijo && <div className="tu-fijo"><Lock size={14} /> El super administrador siempre tiene todos los permisos: no se edita.</div>}

          <div className="tu-modulos">
            {datos.modulos.map((m) => {
              const entra = m.funciones.some((f) => borrador.permisos.has(f.clave))
              const extras = m.funciones.filter((f) => f.clave !== m.acceso)
              return (
                <div key={m.clave} className={`tu-modulo ${entra ? 'con-acceso' : ''}`}>
                  <div className="tu-modulo-tit">
                    <div className="tu-modulo-nombre">
                      <b>{m.nombre}</b>
                      {m.menu && <small>Menú: {m.menu}</small>}
                    </div>
                    <button type="button" role="switch" aria-checked={entra} className={`tu-switch ${entra ? 'si' : ''}`}
                      disabled={bloqueado} onClick={() => alternarModulo(m)} title={entra ? 'Quitarle el acceso al módulo' : 'Darle acceso al módulo'}>
                      <span className="tu-switch-txt">Puede ingresar</span>
                      <span className="tu-switch-pista"><span /></span>
                      <b>{entra ? 'Sí' : 'No'}</b>
                    </button>
                  </div>
                  {m.nota && <p className="tu-modulo-nota">{m.nota}</p>}
                  {extras.length > 0 ? (
                    <div className="tu-funciones">
                      {extras.map((f) => (
                        <label key={f.clave} className={`tu-funcion ${m.acceso && !entra ? 'apagada' : ''}`}>
                          <input type="checkbox" checked={borrador.permisos.has(f.clave)} disabled={bloqueado} onChange={() => alternar(m, f.clave)} />
                          <span><b>{f.nombre}</b><small>{f.descripcion}</small></span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="tu-modulo-nota">{m.funciones[0]?.descripcion}</p>
                  )}
                </div>
              )
            })}
            {datos.fijos?.map((m) => (
              <div key={m.nombre} className={`tu-modulo fijo ${fijo ? 'con-acceso' : ''}`}>
                <div className="tu-modulo-tit">
                  <div className="tu-modulo-nombre"><b>{m.nombre}</b>{m.menu && <small>Menú: {m.menu}</small>}</div>
                  <span className={`tu-switch ${fijo ? 'si' : ''}`} aria-disabled="true">
                    <span className="tu-switch-txt">Puede ingresar</span>
                    <span className="tu-switch-pista"><span /></span>
                    <b>{fijo ? 'Sí' : 'No'}</b>
                  </span>
                </div>
                <p className="tu-modulo-nota"><Lock size={11} /> Solo el super administrador. {m.descripcion}</p>
              </div>
            ))}
          </div>

          {(editable || nuevo) && (
            <div className="fila tu-acciones">
              {!nuevo && !tipo.sistema && (
                <button className="btn btn-sm rojo" onClick={borrar} disabled={tipo.usuarios > 0}
                  title={tipo.usuarios > 0 ? 'Tiene empleados asignados: cámbialos de tipo antes de eliminarlo' : 'Eliminar este tipo'}>
                  <Trash2 size={14} /> Eliminar
                </button>
              )}
              <div className="espacio" />
              {cambiado && !nuevo && <button className="btn btn-sm" onClick={() => abrir(tipo)}>Descartar cambios</button>}
              {nuevo && <button className="btn btn-sm" onClick={() => abrir(datos.tipos[0])}>Cancelar</button>}
              <button className="btn btn-primary btn-sm" onClick={guardar} disabled={guardando || !cambiado}>
                {nuevo ? <><Check size={14} /> Crear tipo</> : <><Save size={14} /> Guardar permisos</>}
              </button>
            </div>
          )}
          {msg && <div className={`alerta ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}
        </section>
      </div>
    </div>
  )
}
