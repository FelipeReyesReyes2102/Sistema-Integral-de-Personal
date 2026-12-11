"""Cancelaciones por autorizar: el empleado pidió cancelar vacaciones o un permiso (p. ej. home office) ya aprobado."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import cancelaciones
from ..database import get_db
from ..accesos import puede
from ..models import VALIDADO, Permiso, SolicitudVacaciones, Usuario
from ..security import get_current_user
from ..sedes import Alcance, alcance

router = APIRouter(prefix="/api/cancelaciones", tags=["cancelaciones"])

MODELOS = {"vacaciones": SolicitudVacaciones, "permisos": Permiso}


def _por_autorizar(db: Session, user: Usuario, alc: Alcance | None, modelo):
    """Las que me tocan (o, si soy administrador, las de mis sedes); nunca las mías."""
    quien = modelo.cancelacion_aprobador_id == user.id
    if puede(user, "aprobaciones.sede") and alc is not None:
        quien = or_(quien, modelo.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))))
    return list(db.scalars(select(modelo).where(
        modelo.estado == VALIDADO, modelo.cancelacion_solicitada.is_not(None), modelo.usuario_id != user.id, quien,
    ).order_by(modelo.cancelacion_solicitada)))


def contar(db: Session, user: Usuario, alc: Alcance | None = None) -> int:
    return sum(len(_por_autorizar(db, user, alc, m)) for m in MODELOS.values())


@router.get("")
def listar(db: Session = Depends(get_db), user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    res = []
    for tipo, modelo in MODELOS.items():
        for s in _por_autorizar(db, user, alc, modelo):
            es_vac = tipo == "vacaciones"
            res.append({
                "tipo": tipo, "id": s.id, "usuario_id": s.usuario_id,
                "usuario_nombre": s.usuario.nombre if s.usuario else None,
                "evento": "Vacaciones" if es_vac else ("Home office" if s.tipo == "home_office" else "Permiso"),
                "fecha_inicio": (s.fecha_inicio if es_vac else s.fecha).isoformat(),
                "fecha_fin": (s.fecha_fin if es_vac else (s.fecha_fin or s.fecha)).isoformat(),
                "motivo_original": s.comentario if es_vac else s.motivo,
                "motivo": s.cancelacion_motivo,
                "solicitada": s.cancelacion_solicitada.isoformat(timespec="minutes"),
                "aprobador_nombre": s.cancelacion_aprobador.nombre if s.cancelacion_aprobador else None,
            })
    return sorted(res, key=lambda x: x["solicitada"])


def _obtener(db: Session, tipo: str, sid: int):
    modelo = MODELOS.get(tipo)
    s = db.get(modelo, sid) if modelo else None
    if not s:
        raise HTTPException(404, "Solicitud no encontrada")
    return s


@router.post("/{tipo}/{sid}/autorizar")
def autorizar(tipo: str, sid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    s = _obtener(db, tipo, sid)
    cancelaciones.autorizar(s, user)
    db.commit()
    return {"ok": True, "estado": s.estado}


@router.post("/{tipo}/{sid}/rechazar")
def rechazar(tipo: str, sid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """El autorizador la rechaza o el empleado la retira: la solicitud sigue aprobada."""
    s = _obtener(db, tipo, sid)
    cancelaciones.rechazar(s, user)
    db.commit()
    return {"ok": True, "estado": s.estado}
