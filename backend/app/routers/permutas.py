"""Permuta de día: formulario (días que le tocan o no), saldo aparte de vacaciones, solicitud y vencimiento.

La solicitud se guarda como un permiso de tipo «permuta», así que se aprueba, se cancela y llega a Teams como los
demás permisos (su jefe y luego GH). Las reglas están en app/permutas.py.
"""
from datetime import date, timedelta
from types import SimpleNamespace

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import permutas, tipos_permiso
from ..accesos import puede
from ..database import get_db
from ..models import VALIDADO, Permiso, Usuario
from ..security import auditar, get_current_user
from ..sedes import gestiona, hoy_de
from ..services import empleado_visible, es_jefe_de, resolver_aprobador
from .permisos import GH_SEDE, _empleado_para, _out

router = APIRouter(prefix="/api/permutas", tags=["permutas"])


class DiaTrabajoIn(BaseModel):
    fecha: date                       # día que no le toca y trabajará
    descanso: date | None = None      # día laborable que descansará a cambio (vacío: va a su saldo)


class PermutaIn(BaseModel):
    usuario_id: int | None = None     # GH puede capturarla por alguien de su sede
    trabajos: list[DiaTrabajoIn] = Field(default_factory=list, max_length=permutas.MAX_DIAS)
    usar_saldo: list[date] = Field(default_factory=list, max_length=permutas.MAX_DIAS)  # descansos con su saldo
    motivo: str = Field(max_length=500)
    aprobador_id: int | None = None


class VencimientoIn(BaseModel):
    vencimiento: date


def _habilitada(db: Session, u: Usuario):
    t = tipos_permiso.obtener(db, u.sede_id, permutas.TIPO)
    if t is None or not t.activo:
        raise HTTPException(422, "La permuta de día no está habilitada en tu sede.")


@router.get("/dias")
def dias(desde: date, hasta: date, usuario_id: int | None = None, db: Session = Depends(get_db),
         user: Usuario = Depends(get_current_user)):
    """Días del rango para elegir en el formulario: si le toca trabajar, festivo, horario de su turno y si ya está ocupado."""
    u = empleado_visible(db, user, usuario_id)
    if hasta < desde or (hasta - desde).days > 92:
        raise HTTPException(422, "Rango de fechas inválido (máximo 3 meses).")
    return permutas.dias(db, u, desde, hasta)


@router.get("/saldo")
def saldo(usuario_id: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Saldo de permuta (aparte de las vacaciones) y cómo va cada día a trabajar."""
    u = empleado_visible(db, user, usuario_id)
    t = tipos_permiso.obtener(db, u.sede_id, permutas.TIPO)
    return {**permutas.saldo(db, u, hoy_de(u)), "habilitada": bool(t and t.activo), "max_dias": permutas.MAX_DIAS,
            "horizonte": permutas.HORIZONTE, "vence_defecto": permutas.VENCE_DEFECTO}


@router.post("", status_code=201)
def crear(data: PermutaIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    empleado = _empleado_para(db, SimpleNamespace(usuario_id=data.usuario_id), user)
    _habilitada(db, empleado)
    aprobador_id = resolver_aprobador(db, empleado, data.aprobador_id)
    p = permutas.crear(db, empleado, user, [(t.fecha, t.descanso) for t in data.trabajos], data.usar_saldo,
                       data.motivo, aprobador_id, es_gh=puede(user, GH_SEDE))
    db.commit()
    return _out(p)


@router.put("/{pid}/vencimiento")
def vencimiento(pid: int, data: VencimientoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Su jefe (o GH) cambia hasta cuándo puede descansar los días de esta permuta que fueron a su saldo."""
    p = db.get(Permiso, pid)
    if p is None or p.tipo != permutas.TIPO:
        raise HTTPException(404, "Permuta no encontrada")
    if p.usuario_id == user.id or not (p.aprobador_id == user.id or es_jefe_de(user, p.usuario)
                                      or gestiona(user, p.usuario.sede_id, GH_SEDE)):
        raise HTTPException(403, "Solo su jefe o GH pueden cambiar el vencimiento.")
    if p.estado not in (VALIDADO, "solicitado"):
        raise HTTPException(400, "Solo se cambia el vencimiento de una permuta por aprobar o aprobada.")
    if data.vencimiento < hoy_de(p.usuario) - timedelta(days=1):
        raise HTTPException(422, "El vencimiento no puede ser una fecha pasada.")
    n = permutas.poner_vencimiento(db, p, data.vencimiento)
    if not n:
        raise HTTPException(422, "Esta permuta no tiene días en el saldo (todos tienen su día de descanso).")
    auditar(db, "permuta_vencimiento", usuario_id=p.usuario_id, actor_id=user.id,
            detalle=f"permiso {p.id} · vence {data.vencimiento:%d/%m/%Y} · {n} día(s)")
    db.commit()
    return _out(p)
