import { useState } from 'react'

/** Foto del usuario (de Microsoft o SharePoint) o sus iniciales si no tiene o no se pudo cargar. */
export default function Avatar({ usuario, tam = 32, src }) {
  const [fallo, setFallo] = useState('')
  const iniciales = (usuario?.nombre || '?').split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()
  const estilo = { width: tam, height: tam, fontSize: Math.round(tam * 0.38) }
  const imagen = src || (usuario?.tiene_foto ? urlFoto(usuario) : null)
  return imagen && fallo !== imagen
    ? <img className="avatar-img" style={estilo} src={imagen} alt={usuario?.nombre || ''} onError={() => setFallo(imagen)} />
    : <span className="avatar-ini" style={estilo} aria-hidden="true">{iniciales}</span>
}

/** Dirección de la foto. `v` cambia cuando se guarda una foto nueva, para no mostrar la que el navegador ya tenía. */
export function urlFoto(usuario) {
  return `/api/usuarios/${usuario.id}/foto?v=${usuario.foto_v || 2}`
}
