import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ImageUp, Minus, Plus, Trash2 } from 'lucide-react'
import Avatar from './Avatar'
import Modal from './Modal'

const VISOR = 260   // tamaño del recuadro donde se ajusta la foto (px)
const SALIDA = 400  // tamaño de la foto que se guarda (px)

/** Foto del empleado: se arrastra desde el escritorio (o se elige) y se ajusta antes de usarla. */
export default function FotoEmpleado({ src, nombre, onCambio, onQuitar, deshabilitado }) {
  const [archivo, setArchivo] = useState(null) // data URL de la imagen por ajustar
  const [encima, setEncima] = useState(false)
  const [error, setError] = useState('')
  const input = useRef(null)

  function leer(f) {
    setError('')
    if (!f) return
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(f.type)) return setError('Usa una imagen JPG, PNG o WebP.')
    if (f.size > 15 * 1024 * 1024) return setError('La imagen pesa más de 15 MB.')
    const lector = new FileReader()
    lector.onload = () => setArchivo(lector.result)
    lector.readAsDataURL(f)
  }

  const soltar = (e) => {
    e.preventDefault()
    setEncima(false)
    if (!deshabilitado) leer(e.dataTransfer.files?.[0])
  }

  return (
    <div className="ef-foto">
      <button type="button" className={`ef-foto-zona ${encima ? 'encima' : ''}`} disabled={deshabilitado}
        onClick={() => input.current?.click()} title="Arrastra una foto aquí o da clic para elegirla"
        onDragOver={(e) => { e.preventDefault(); setEncima(true) }} onDragLeave={() => setEncima(false)} onDrop={soltar}>
        <Avatar usuario={{ nombre }} src={src} tam={104} />
        <span className="ef-foto-cam"><Camera size={15} /></span>
      </button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
        onChange={(e) => { leer(e.target.files?.[0]); e.target.value = '' }} />
      <div className="ef-foto-acciones">
        <button type="button" className="ef-foto-btn" disabled={deshabilitado} onClick={() => input.current?.click()}>
          <ImageUp size={13} /> {src ? 'Cambiar' : 'Subir foto'}
        </button>
        {src && !deshabilitado && (
          <button type="button" className="ef-foto-btn rojo" onClick={onQuitar} title="Quitar foto"><Trash2 size={13} /></button>
        )}
      </div>
      {error && <small className="ef-foto-error">{error}</small>}
      {archivo && (
        <AjustarFoto imagen={archivo} onCancelar={() => setArchivo(null)}
          onAplicar={(dataUrl) => { setArchivo(null); onCambio(dataUrl) }} />
      )}
    </div>
  )
}

/** Recorte cuadrado: arrastrar para mover y el control (o la rueda del mouse) para acercar. */
function AjustarFoto({ imagen, onAplicar, onCancelar }) {
  const [img, setImg] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const arrastre = useRef(null)

  useEffect(() => {
    const i = new Image()
    i.onload = () => {
      setImg(i)
      const s = Math.max(VISOR / i.width, VISOR / i.height)
      setPos({ x: (VISOR - i.width * s) / 2, y: (VISOR - i.height * s) / 2 })
    }
    i.src = imagen
  }, [imagen])

  const base = img ? Math.max(VISOR / img.width, VISOR / img.height) : 1
  const escala = base * zoom
  const ancho = img ? img.width * escala : 0
  const alto = img ? img.height * escala : 0
  const limitar = (p, w = ancho, h = alto) => ({
    x: Math.min(0, Math.max(VISOR - w, p.x)), y: Math.min(0, Math.max(VISOR - h, p.y)),
  })

  function cambiarZoom(z) {
    if (!img) return
    const nuevo = Math.min(4, Math.max(1, z))
    // Acerca sobre el centro del recuadro
    const cx = (VISOR / 2 - pos.x) / escala
    const cy = (VISOR / 2 - pos.y) / escala
    const s = base * nuevo
    setZoom(nuevo)
    setPos(limitar({ x: VISOR / 2 - cx * s, y: VISOR / 2 - cy * s }, img.width * s, img.height * s))
  }

  const bajar = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    arrastre.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }
  }
  const mover = (e) => {
    if (arrastre.current) setPos(limitar({ x: e.clientX - arrastre.current.x, y: e.clientY - arrastre.current.y }))
  }
  const soltar = () => { arrastre.current = null }

  function aplicar() {
    const k = SALIDA / VISOR
    const c = document.createElement('canvas')
    c.width = c.height = SALIDA
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, SALIDA, SALIDA)
    ctx.drawImage(img, pos.x * k, pos.y * k, ancho * k, alto * k)
    onAplicar(c.toDataURL('image/jpeg', 0.88))
  }

  return (
    <Modal titulo="Ajustar foto" onClose={onCancelar}
      pie={<><button className="btn" onClick={onCancelar}>Cancelar</button>
        <button className="btn btn-primary" onClick={aplicar} disabled={!img}><Check size={15} /> Usar foto</button></>}>
      <div className="ef-ajuste">
        <div className="ef-ajuste-visor" style={{ width: VISOR, height: VISOR }}
          onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}
          onWheel={(e) => cambiarZoom(zoom - e.deltaY / 500)}>
          {img && <img src={imagen} alt="" draggable={false}
            style={{ left: pos.x, top: pos.y, width: ancho, height: alto }} />}
          <span className="ef-ajuste-guia" />
        </div>
        <div className="ef-ajuste-zoom">
          <button type="button" className="icon-btn plain" onClick={() => cambiarZoom(zoom - 0.2)} aria-label="Alejar"><Minus size={15} /></button>
          <input type="range" min="1" max="4" step="0.01" value={zoom} onChange={(e) => cambiarZoom(Number(e.target.value))} aria-label="Acercar" />
          <button type="button" className="icon-btn plain" onClick={() => cambiarZoom(zoom + 0.2)} aria-label="Acercar"><Plus size={15} /></button>
        </div>
      </div>
    </Modal>
  )
}
