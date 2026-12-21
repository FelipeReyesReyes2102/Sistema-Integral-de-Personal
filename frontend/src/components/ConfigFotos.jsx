import { useEffect, useState } from 'react'
import { ExternalLink, Image, Link2, RefreshCw, Unplug, UploadCloud, UserRoundCog } from 'lucide-react'
import { api } from '../api'
import { confirmar } from './Dialogos'

/** Super administrador: biblioteca de SharePoint donde se guardan las fotos de los empleados. */
export default function ConfigFotos() {
  const [d, setD] = useState(null)
  const [url, setUrl] = useState('')
  const [carpeta, setCarpeta] = useState('')
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState('')
  const [perfil, setPerfil] = useState(null)  // enviar a Microsoft las fotos que se cambian en SIP-O

  useEffect(() => {
    api('/fotos-sharepoint').then((r) => { setD(r); setUrl(r.url || '') }).catch((e) => setError(e.message))
    api('/fotos-sharepoint/perfil-microsoft').then(setPerfil).catch(() => {})
  }, [])

  async function activarPerfil(activo) {
    setOcupado('perfil'); setError(''); setAviso('')
    try {
      const r = await api('/fotos-sharepoint/perfil-microsoft', { method: 'PUT', body: { activo } })
      setPerfil(r)
      setAviso(activo ? 'Las fotos que se cambien en SIP-O también se pondrán en el perfil de Microsoft.' : 'Ya no se envían las fotos a Microsoft.')
    } catch (e) { setError(e.message) } finally { setOcupado('') }
  }

  async function ejecutar(clave, fn, mensaje) {
    setOcupado(clave); setError(''); setAviso('')
    try {
      const r = await fn()
      setD(r)
      setAviso(typeof mensaje === 'function' ? mensaje(r) : mensaje)
    } catch (e) { setError(e.message) } finally { setOcupado('') }
  }

  if (!d) return <div className="card">{error ? <div className="alerta error">{error}</div> : 'Cargando…'}</div>
  const conectar = () => ejecutar('conectar', () => api('/fotos-sharepoint/conectar', { method: 'PUT', body: { url, carpeta: carpeta || null } }),
    (r) => `Biblioteca conectada: ${r.drive_nombre} / ${r.carpeta}.`)
  const activar = (activo) => ejecutar('activo', () => api('/fotos-sharepoint/activo', { method: 'PUT', body: { activo } }),
    activo ? 'Las fotos nuevas se guardarán en SharePoint.' : 'Pausado: las fotos nuevas se guardan en el servidor.')
  const mover = async () => {
    if (!await confirmar(`Se subirán ${d.en_servidor} fotos a SharePoint. Cada foto se borra del servidor solo cuando SharePoint confirma que la recibió completa. ¿Continuar?`)) return
    ejecutar('mover', () => api('/fotos-sharepoint/mover', { method: 'POST' }),
      (r) => `${r.movidas} fotos movidas a SharePoint.${r.pendientes ? ` ${r.pendientes} siguen en el servidor.` : ''}${r.errores?.length ? ' Errores: ' + r.errores.join(' · ') : ''}`)
  }
  async function actualizarMicrosoft() {
    if (!await confirmar('Se volverá a traer de Microsoft la foto de cada empleado activo con cuenta de Microsoft, en la mayor resolución disponible (432×432). Las que no cambiaron no se tocan y a quien no tenga foto en Microsoft se le conserva la actual. ¿Continuar?')) return
    setOcupado('microsoft'); setError(''); setAviso('')
    const suma = { revisadas: 0, actualizadas: 0, sin_foto: 0, iguales: 0, errores: [] }
    try {
      let desde = 0
      for (;;) {
        const r = await api('/fotos-sharepoint/actualizar-microsoft', { method: 'POST', body: { desde } })
        for (const k of ['revisadas', 'actualizadas', 'sin_foto', 'iguales']) suma[k] += r[k]
        suma.errores.push(...r.errores)
        setD(r)
        setAviso(`Revisando… ${suma.revisadas} de ${r.total}`)
        if (!r.siguiente) break
        desde = r.siguiente
      }
      setAviso(`${suma.actualizadas} fotos actualizadas · ${suma.iguales} sin cambios · ${suma.sin_foto} sin foto en Microsoft (de ${suma.revisadas} revisadas).`)
      if (suma.errores.length) setError(suma.errores.slice(0, 5).join(' · '))
    } catch (e) {
      setError(e.message + (suma.revisadas ? ` (se alcanzaron a revisar ${suma.revisadas}; ${suma.actualizadas} actualizadas)` : ''))
    } finally { setOcupado('') }
  }
  const desconectar = async () => {
    if (!await confirmar('Las fotos nuevas volverán a guardarse en el servidor. Las que ya están en SharePoint se seguirán leyendo de ahí. ¿Desconectar?', { peligro: true })) return
    ejecutar('desconectar', () => api('/fotos-sharepoint', { method: 'DELETE' }), 'Biblioteca desconectada.')
  }

  return (
    <div className="card">
      <h3 className="fila" style={{ gap: 8, marginBottom: 6 }}><Image size={18} /> Fotos de los empleados en SharePoint</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Las fotos se guardan en una biblioteca de documentos de SharePoint como «nómina - nombre.jpg» y el servidor solo
        conserva la referencia. Para mostrarlas en SIP-O (caseta, perfil y tarjetas), el servidor las lee de SharePoint.
        Si Microsoft no responde al guardar una foto, se queda en el servidor hasta moverla. Quitar una foto la envía a la
        papelera de reciclaje del sitio. Requiere el permiso de aplicación <b>Sites.ReadWrite.All</b> (o Sites.Selected con
        escritura en el sitio).
      </p>

      <div className="fila" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="campo" style={{ flex: '1 1 380px' }}>URL de la biblioteca o carpeta, o cuenta de OneDrive
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="ti.mexico@o-tek.com  o  https://empresa.sharepoint.com/sites/GH/Documentos compartidos" />
        </label>
        <label className="campo" style={{ flex: '0 1 220px' }}>Carpeta (opcional)
          <input value={carpeta} onChange={(e) => setCarpeta(e.target.value)} placeholder={d.carpeta || 'Fotos SIP-O'} />
        </label>
        <button className="btn btn-primary" onClick={conectar} disabled={!url.trim() || !!ocupado}>
          <Link2 size={16} /> {ocupado === 'conectar' ? 'Conectando…' : d.conectada ? 'Volver a conectar' : 'Conectar'}
        </button>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
        Escribe una cuenta (por ejemplo ti.mexico@o-tek.com) para guardarlas en el OneDrive de esa cuenta, o pega la dirección
        de una biblioteca o carpeta de SharePoint. Si no indicas carpeta, se crea «Fotos SIP-O».
      </p>

      {d.conectada && (
        <div className="card" style={{ marginTop: 14, background: 'var(--fondo-suave, #f6f8fb)' }}>
          <div className="fila" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <div>
              <b>{d.sitio_nombre}</b> · {d.drive_nombre} / {d.carpeta}
              {d.web_url && <a href={d.web_url} target="_blank" rel="noreferrer" style={{ marginLeft: 8, fontSize: 13 }}>Abrir <ExternalLink size={12} /></a>}
              <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                {d.en_sharepoint} fotos en SharePoint · {d.en_servidor} en el servidor
              </div>
            </div>
            <label className="checkbox">
              <input type="checkbox" checked={d.activo} disabled={!!ocupado} onChange={(e) => activar(e.target.checked)} />
              Guardar las fotos nuevas en SharePoint
            </label>
          </div>
          <div className="fila" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button className="btn" onClick={mover} disabled={!d.activo || !d.en_servidor || !!ocupado}
              title={d.activo ? '' : 'Activa primero «Guardar las fotos nuevas en SharePoint»'}>
              <UploadCloud size={16} /> {ocupado === 'mover' ? 'Moviendo…' : `Mover a SharePoint las ${d.en_servidor} fotos del servidor`}
            </button>
            <button className="btn" onClick={desconectar} disabled={!!ocupado}><Unplug size={16} /> Desconectar</button>
          </div>
          {d.en_servidor > 0 && d.activo && (
            <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
              Antes de mover las fotos existentes, conviene tener un respaldo reciente de la base de datos.
            </p>
          )}
        </div>
      )}
      <h4 className="fila" style={{ gap: 8, margin: '20px 0 4px' }}><RefreshCw size={16} /> Fotos de Microsoft en mayor resolución</h4>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Las fotos que se trajeron antes de Microsoft son de 96×96 y se ven pixeladas en la tarjeta impresa. Esto las vuelve a
        traer en 432×432. {d.conectada && d.activo ? 'Se guardan directamente en SharePoint (la anterior queda como versión del archivo).' : 'Se guardan en el servidor (o en SharePoint si lo activas antes).'}
      </p>
      <button className="btn" onClick={actualizarMicrosoft} disabled={!!ocupado}>
        <RefreshCw size={16} /> {ocupado === 'microsoft' ? 'Actualizando…' : 'Actualizar fotos desde Microsoft'}
      </button>
      {perfil && (<>
        <h4 className="fila" style={{ gap: 8, margin: '20px 0 4px' }}><UserRoundCog size={16} /> Foto de perfil en Microsoft (Outlook y Teams)</h4>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Cuando alguien cambia o ajusta la foto de un empleado en SIP-O, también se pone como su foto de perfil de Microsoft.
          Las fotos que SIP-O trae de Microsoft no se vuelven a enviar. Si Microsoft no la acepta, la foto se queda igual en
          SIP-O y el motivo queda en la bitácora. Requiere el permiso de aplicación <b>ProfilePhoto.ReadWrite.All</b> con
          consentimiento de administrador.
        </p>
        <label className="checkbox">
          <input type="checkbox" checked={perfil.activo} disabled={!!ocupado || !perfil.graph} onChange={(e) => activarPerfil(e.target.checked)} />
          Enviar al perfil de Microsoft las fotos que se cambien en SIP-O
        </label>
        <div className={`alerta ${perfil.permiso ? 'ok' : 'warn'}`} style={{ marginTop: 8, fontSize: 13 }}>
          {!perfil.graph ? 'La consulta a Microsoft (Graph) está apagada en Conexión con Microsoft.'
            : perfil.permiso ? 'Permiso ProfilePhoto.ReadWrite.All concedido.'
              : perfil.permiso === false ? 'Falta conceder el permiso ProfilePhoto.ReadWrite.All en Microsoft Entra ID; mientras tanto Microsoft rechazará las fotos.'
                : 'No se pudo consultar a Microsoft si el permiso está concedido.'}
        </div>
      </>)}
      {aviso && <div className="alerta ok" style={{ marginTop: 10 }}>{aviso}</div>}
      {error && <div className="alerta error" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  )
}
