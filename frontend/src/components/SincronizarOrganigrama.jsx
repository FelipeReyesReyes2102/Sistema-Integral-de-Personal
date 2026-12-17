import { useEffect, useState } from 'react'
import { ArrowRight, CircleCheck, Network, TriangleAlert } from 'lucide-react'
import { api } from '../api'
import Modal from './Modal'

const MAX = 8 // se listan los primeros; el resto como «y N más» (sin scroll)

/**
 * Jefe de cada persona desde el organigrama de Microsoft. Primero muestra qué cambiaría y, al confirmar, lo aplica.
 * Los operarios sin cuenta de Microsoft no se tocan (su jefe se captura a mano). La corrida automática de cada día
 * queda apagada hasta que se activa con la casilla del pie.
 */
export default function SincronizarOrganigrama({ onClose, onAplicado }) {
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(true)
  const [diario, setDiario] = useState(false)

  const correr = async (aplicar) => {
    setOcupado(true)
    setError('')
    try {
      const r = await api('/usuarios/organigrama', { method: 'POST', query: { aplicar } })
      setRes(r)
      setDiario(!!r.diario)
      if (aplicar) onAplicado?.()
    } catch (e) {
      setError(e.message)
    } finally {
      setOcupado(false)
    }
  }
  useEffect(() => { correr(false) }, [])

  const cambiarDiario = async (activo) => {
    setError('')
    try {
      const r = await api('/usuarios/organigrama/diario', { method: 'POST', query: { activo } })
      setDiario(!!r.diario)
    } catch (e) {
      setError(e.message)
    }
  }

  const lista = (xs, pinta) => (
    <>
      {xs.slice(0, MAX).map(pinta)}
      {xs.length > MAX && <li className="muted">y {xs.length - MAX} más</li>}
    </>
  )
  const hayCambios = res && (res.cambios.length > 0 || res.nuevos_jefes.length > 0)

  return (
    <Modal ancho titulo="Jefes desde el organigrama de Microsoft" onClose={onClose}
      pie={(
        <>
          {res && (
            <label className="checkbox org-diario">
              <input type="checkbox" checked={diario} onChange={(e) => cambiarDiario(e.target.checked)} /> Aplicar solo cada día
            </label>
          )}
          <button className="btn" onClick={onClose}>{res?.aplicado ? 'Listo' : 'Cancelar'}</button>
          {res && !res.aplicado && hayCambios && (
            <button className="btn btn-primary" disabled={ocupado} onClick={() => correr(true)}>
              <CircleCheck size={15} /> Aplicar {res.cambios.length} cambio{res.cambios.length === 1 ? '' : 's'}
            </button>
          )}
        </>
      )}>
      <div className="org">
        <p className="muted org-intro">
          <Network size={15} /> El jefe directo de quien tiene cuenta de Microsoft se toma de su organigrama. Los operarios sin cuenta conservan el jefe capturado a mano.
        </p>
        {error && <div className="alerta error">{error}</div>}
        {ocupado && !res && <div className="muted">Consultando a Microsoft…</div>}
        {res && (
          <>
            <div className="org-cifras">
              <span><b>{res.revisados}</b><small>con cuenta de Microsoft</small></span>
              <span className={res.cambios.length ? 'azul' : ''}><b>{res.cambios.length}</b><small>{res.aplicado ? 'jefes actualizados' : 'jefes por actualizar'}</small></span>
              <span><b>{res.nuevos_jefes.length}</b><small>{res.aplicado ? 'marcados como jefe' : 'por marcar como jefe'}</small></span>
              <span><b>{res.sin_cuenta}</b><small>sin cuenta (a mano)</small></span>
            </div>
            {res.aplicado && <div className="org-ok"><CircleCheck size={15} /> Cambios aplicados y registrados en la bitácora.</div>}
            {!hayCambios && <div className="org-ok"><CircleCheck size={15} /> Todo coincide con el organigrama de Microsoft.</div>}
            {res.cambios.length > 0 && (
              <section>
                <div className="emp-sec-tit">Cambio de jefe</div>
                <ul className="org-lista">
                  {lista(res.cambios, (c) => (
                    <li key={c.usuario_id}><b>{c.usuario}</b><span className="muted">{c.antes || 'Sin jefe'}</span><ArrowRight size={13} /><span>{c.despues}</span></li>
                  ))}
                </ul>
              </section>
            )}
            {res.nuevos_jefes.length > 0 && (
              <section>
                <div className="emp-sec-tit">Quedan como jefes (tienen gente a cargo en Microsoft)</div>
                <p className="org-nombres">{res.nuevos_jefes.join(', ')}</p>
              </section>
            )}
            {(res.jefe_fuera_de_sip.length > 0 || res.otra_sede.length > 0) && (
              <section>
                <div className="emp-sec-tit"><TriangleAlert size={13} /> No se cambian (revisar)</div>
                <ul className="org-lista">
                  {lista([...res.jefe_fuera_de_sip.map((x) => ({ ...x, por: 'su jefe no está en SIP-O' })),
                    ...res.otra_sede.map((x) => ({ ...x, por: 'su jefe es de otra sede' }))], (x) => (
                    <li key={`${x.usuario}-${x.jefe}`}><b>{x.usuario}</b><span className="muted">{x.jefe} · {x.por}</span></li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
