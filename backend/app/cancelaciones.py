"""Cancelación de vacaciones y home office (y demás permisos) pedida por el propio empleado.

- Pendiente (borrador o por aprobar): se cancela en el momento y deja de aparecerle al aprobador.
- Ya aprobada: el empleado pide la cancelación y la solicitud sigue aprobada hasta que la autorice quien la aprobó
  (o el autorizador sustituto que elija el empleado). Si la rechazan, la solicitud queda como estaba.
"""
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy.orm import Session

from .models import CANCELADO, VALIDADO, Usuario, es_admin
from .accesos import puede
from .sedes import gestiona
from .services import puede_revisar, resolver_aprobador


def solicitar(db: Session, s, user: Usuario, aprobador_id: int | None, motivo: str | None) -> None:
    """El empleado pide cancelar su solicitud ya aprobada: queda en espera de autorización."""
    if s.estado != VALIDADO:
        raise HTTPException(400, "Solo se pide autorización para cancelar solicitudes ya aprobadas.")
    if s.cancelacion_solicitada:
        raise HTTPException(400, "Ya pediste cancelar esta solicitud; espera a que la autoricen.")
    empleado = s.usuario
    # Por defecto la autoriza quien tenía asignada la solicitud (o quien la aprobó), nunca el propio empleado
    candidato = aprobador_id or next(
        (i for i in (s.aprobador_id, s.aprobado_jefe_id, s.revisado_por_id) if i and i != empleado.id), None)
    s.cancelacion_aprobador_id = resolver_aprobador(db, empleado, candidato)
    s.cancelacion_motivo = (motivo or "").strip() or None
    s.cancelacion_solicitada = datetime.now()
    s.cancelacion_autorizo_id = None
    s.fecha_cancelacion = None


def puede_autorizar(user: Usuario, s) -> bool:
    """Quien debe autorizar la cancelación, el jefe que puede revisar la solicitud o el administrador de su sede."""
    if s.usuario_id == user.id:
        return False
    if s.cancelacion_aprobador_id == user.id:
        return True
    if puede(user, "aprobaciones.sede"):
        return gestiona(user, s.usuario.sede_id if s.usuario else None, "aprobaciones.sede")
    return puede_revisar(user, s)


def autorizar(s, user: Usuario) -> None:
    if not s.cancelacion_solicitada or s.estado != VALIDADO:
        raise HTTPException(400, "Esta solicitud no tiene una cancelación por autorizar.")
    if not puede_autorizar(user, s):
        raise HTTPException(403, "No te toca autorizar esta cancelación.")
    s.estado = CANCELADO
    s.cancelacion_autorizo_id = user.id
    s.fecha_cancelacion = datetime.now()


def rechazar(s, user: Usuario) -> None:
    """El autorizador la rechaza o el propio empleado la retira: la solicitud sigue aprobada."""
    if not s.cancelacion_solicitada or s.estado != VALIDADO:
        raise HTTPException(400, "Esta solicitud no tiene una cancelación por autorizar.")
    if s.usuario_id != user.id and not puede_autorizar(user, s):
        raise HTTPException(403, "No te toca decidir esta cancelación.")
    s.cancelacion_solicitada = None
    s.cancelacion_aprobador_id = None
    s.cancelacion_motivo = None
