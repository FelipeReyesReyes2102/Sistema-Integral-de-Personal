import { useState } from 'react'
import { Cake, Cloud, Home, IdCard, Mail, Pencil, Phone, PhoneCall, UserRound, UsersRound } from 'lucide-react'
import { useAuth } from '../auth'
import { ROLES, fmtFecha } from '../utils'
import Avatar from './Avatar'
import Modal from './Modal'
import MisDatosForm from './MisDatosForm'
import QrEmpleado from './QrEmpleado'

// Un dato personal; si falta se ve «Sin capturar» para que la persona lo complete
function Dato({ icono: Icono, etiqueta, children, ancho }) {
  const vacio = children === null || children === undefined || children === '' || children === false
  return (
    <div className={`pf-dato ${ancho ? 'ancho' : ''}`}>
      <Icono size={15} aria-hidden="true" />
      <span><small>{etiqueta}</small>{vacio ? <em className="pf-vacio">Sin capturar</em> : children}</span>
    </div>
  )
}

/**
 * Mi información: los datos personales en una sola ventana (sin scroll), para que la persona revise que estén al día
 * y los corrija en «Editar mis datos». Ingreso, jefe y saldo ya se ven en Mi calendario; contraseña y salir, en el menú.
 */
export default function PerfilUsuario({ onClose }) {
  const { user } = useAuth()
  const [editar, setEditar] = useState(false)

  const rol = `${user.tipo_usuario_nombre || ROLES[user.rol] || user.rol}${user.es_jefe && !['admin', 'gerencia_gh', 'superadmin'].includes(user.rol) ? ' · Jefe' : ''}`

  if (editar) {
    return (
      <Modal titulo="Mis datos personales" onClose={() => setEditar(false)}>
        <MisDatosForm onGuardado={() => setEditar(false)}
          pieExtra={<button type="button" className="btn" onClick={() => setEditar(false)}>Cancelar</button>} />
      </Modal>
    )
  }

  return (
    <Modal titulo="Mi información" onClose={onClose} ancho
      pie={<button className="btn btn-primary" onClick={() => setEditar(true)}><Pencil size={15} /> Editar mis datos</button>}>
      <div className="pf">
        <div className="pf-principal">
          <div className="pf-cab">
            <Avatar usuario={user} tam={64} />
            <div>
              <div className="perfil-nombre">{user.nombre}</div>
              <div className="muted">{[user.puesto, user.departamento].filter(Boolean).join(' · ')}</div>
              <div className="fila" style={{ gap: 6, marginTop: 6 }}>
                <span className="chip">{rol}</span>
                {user.microsoft_vinculado && <span className="chip-ms"><Cloud size={11} /> Microsoft</span>}
              </div>
            </div>
          </div>
          <div className="pf-datos">
            <Dato icono={IdCard} etiqueta="Nómina">{user.numero_empleado}</Dato>
            <Dato icono={UserRound} etiqueta="Nombre completo">{user.nombre}</Dato>
            <Dato icono={Mail} etiqueta="Correo personal">{user.email_personal}</Dato>
            <Dato icono={Phone} etiqueta="Teléfono personal">{user.telefono}</Dato>
            <Dato icono={Cake} etiqueta="Fecha de nacimiento">{user.fecha_nacimiento && fmtFecha(user.fecha_nacimiento, false)}</Dato>
            <Dato icono={UsersRound} etiqueta="Persona de contacto">{user.contacto_nombre}</Dato>
            <Dato icono={PhoneCall} etiqueta="Teléfono de contacto">{user.contacto_telefono}</Dato>
            <Dato icono={Home} etiqueta="Dirección" ancho>{user.direccion}</Dato>
          </div>
        </div>
        {user.rol !== 'caseta' && (
          <div className="pf-qr">
            <QrEmpleado tam={150} encabezado={<div className="perfil-seccion">Mi QR para caseta</div>} />
          </div>
        )}
      </div>
    </Modal>
  )
}
