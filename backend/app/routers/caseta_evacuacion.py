"""Pase de lista de evacuación (por sede).

- Caseta o GH lo inician: se toma la foto de quién estaba en planta según los registros de caseta (empleados dentro y
  quienes llegaron tarde y esperaban autorización). Proveedores y visitas no se incluyen por ahora.
- En el punto de reunión se marca a cada persona «a salvo» desde varios celulares a la vez (caseta, GH y los jefes de
  la sede); se puede agregar a mano a alguien que no aparezca.
- Al cerrarlo queda la hora y, en la bitácora, quién lo inició, quién lo cerró y quiénes faltaban.
"""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..accesos import puede
from ..database import get_db
from ..models import Evacuacion, EvacuacionPersona, Usuario
from ..security import ahora, auditar, get_current_user
from .caseta import _sedes
from .caseta_accesos import _hhmm, _local, en_planta, grupo_de

router = APIRouter(prefix="/api/caseta/evacuacion", tags=["caseta evacuación"])


def _es_caseta(user: Usuario) -> bool:
    return puede(user, "caseta.usar")


def require_evacuacion(user: Usuario = Depends(get_current_user)) -> Usuario:
    if not (_es_caseta(user) or user.es_jefe):
        raise HTTPException(403, "Solo caseta, GH y los jefes pueden usar el pase de lista de evacuación.")
    return user


def _sedes_evac(db: Session, user: Usuario) -> set[int]:
    sedes = _sedes(db, user) if _es_caseta(user) else {user.sede_id}
    return {s for s in sedes if s is not None}


def _activa(db: Session, sedes: set[int]) -> Evacuacion | None:
    if not sedes:
        return None
    return db.scalars(select(Evacuacion).where(Evacuacion.sede_id.in_(sedes), Evacuacion.cerrada.is_(None))
                      .order_by(Evacuacion.iniciada.desc())).first()


def _evacuacion(db: Session, user: Usuario, evac_id: int) -> Evacuacion:
    e = db.get(Evacuacion, evac_id)
    if not e or e.sede_id not in _sedes_evac(db, user):
        raise HTTPException(404, "No se encontró el pase de lista.")
    return e


def _hora(dt, sede) -> str | None:
    if not dt:
        return None
    from ..sedes import ahora_en  # misma zona que el resto de caseta
    desfase = ahora_en(sede).replace(tzinfo=None) - ahora()
    return (dt + desfase).strftime("%H:%M")


def _fecha(dt, sede) -> str | None:
    if not dt:
        return None
    from ..sedes import ahora_en
    return (dt + (ahora_en(sede).replace(tzinfo=None) - ahora())).date().isoformat()


def _out(e: Evacuacion) -> dict:
    personas = [{
        "id": p.id, "usuario_id": p.usuario_id, "nombre": p.nombre, "grupo": p.grupo, "operaciones": p.operaciones,
        "origen": p.origen, "desde": p.desde, "a_salvo": _hora(p.a_salvo, e.sede),
        "marcado_por": p.marcado_por.nombre if p.marcado_por else None,
        "tiene_foto": bool(p.usuario and p.usuario.foto_tipo is not None),
    } for p in e.personas]
    return {
        "id": e.id, "sede_nombre": e.sede.nombre if e.sede else None, "motivo": e.motivo,
        "fecha": _fecha(e.iniciada, e.sede), "cerrada_por": e.cerrada_por.nombre if e.cerrada_por else None,
        "iniciada": _hora(e.iniciada, e.sede), "iniciada_por": e.iniciada_por.nombre if e.iniciada_por else None,
        "cerrada": _hora(e.cerrada, e.sede), "total": len(personas),
        "a_salvo": sum(1 for p in personas if p["a_salvo"]), "personas": personas,
    }


@router.get("")
def estado(db: Session = Depends(get_db), user: Usuario = Depends(require_evacuacion)):
    """El pase de lista en curso de la sede (o nada) y si esta persona puede iniciarlo o cerrarlo."""
    e = _activa(db, _sedes_evac(db, user))
    return {"activa": _out(e) if e else None, "puede_iniciar": _es_caseta(user)}


@router.get("/historial")
def historial(db: Session = Depends(get_db), user: Usuario = Depends(require_evacuacion)):
    """Pases de lista ya cerrados de la sede (los 20 más recientes), con quién quedó a salvo y quién faltó."""
    if not _es_caseta(user):
        raise HTTPException(403, "El historial lo consultan caseta y GH.")
    sedes = _sedes_evac(db, user)
    return [_out(e) for e in db.scalars(select(Evacuacion).where(Evacuacion.sede_id.in_(sedes or {-1}),
                                                                 Evacuacion.cerrada.is_not(None))
                                        .order_by(Evacuacion.iniciada.desc()).limit(20))]


class IniciarIn(BaseModel):
    motivo: str = Field("simulacro", pattern="^(simulacro|emergencia)$")


@router.post("", status_code=201)
def iniciar(data: IniciarIn, request: Request, db: Session = Depends(get_db), user: Usuario = Depends(require_evacuacion)):
    if not _es_caseta(user):
        raise HTTPException(403, "El pase de lista lo inician caseta o GH.")
    if not user.sede_id:
        raise HTTPException(400, "Tu usuario no tiene sede.")
    if _activa(db, {user.sede_id}):
        raise HTTPException(409, "Ya hay un pase de lista en curso en esta sede.")
    e = Evacuacion(sede_id=user.sede_id, motivo=data.motivo, iniciada=ahora(), iniciada_por_id=user.id)
    dentro, pendientes = en_planta(db, [user.sede_id], _local(user.sede))
    for m, origen in [(m, "dentro") for m in dentro] + [(m, "retardo") for m, _ in pendientes]:
        u = m.usuario
        e.personas.append(EvacuacionPersona(usuario_id=u.id, nombre=u.nombre, grupo=grupo_de(u),
                                            operaciones=u.rol == "planta", origen=origen, desde=_hhmm(m.hora)))
    db.add(e)
    db.flush()
    auditar(db, "evacuacion_iniciada", actor_id=user.id,
            detalle=f"{data.motivo} · {len(e.personas)} personas en planta", request=request)
    db.commit()
    db.refresh(e)
    return _out(e)


class MarcarIn(BaseModel):
    persona_id: int
    a_salvo: bool = True


@router.post("/{evac_id}/marcar")
def marcar(evac_id: int, data: MarcarIn, db: Session = Depends(get_db), user: Usuario = Depends(require_evacuacion)):
    e = _evacuacion(db, user, evac_id)
    if e.cerrada:
        raise HTTPException(409, "Este pase de lista ya se cerró.")
    p = next((x for x in e.personas if x.id == data.persona_id), None)
    if not p:
        raise HTTPException(404, "Esa persona no está en el pase de lista.")
    if data.a_salvo and not p.a_salvo:
        p.a_salvo, p.marcado_por_id = ahora(), user.id
    elif not data.a_salvo:
        p.a_salvo, p.marcado_por_id = None, None
    db.commit()
    db.refresh(e)
    return _out(e)


class AgregarIn(BaseModel):
    nombre: str | None = Field(None, max_length=150)
    usuario_id: int | None = None


@router.post("/{evac_id}/agregar")
def agregar(evac_id: int, data: AgregarIn, db: Session = Depends(get_db), user: Usuario = Depends(require_evacuacion)):
    """Alguien que estaba en planta y no aparece (no registró su ingreso): se agrega y queda a salvo."""
    e = _evacuacion(db, user, evac_id)
    if e.cerrada:
        raise HTTPException(409, "Este pase de lista ya se cerró.")
    u = db.get(Usuario, data.usuario_id) if data.usuario_id else None
    if data.usuario_id and (not u or u.sede_id != e.sede_id):
        raise HTTPException(404, "No se encontró a esa persona en la sede.")
    if u and any(p.usuario_id == u.id for p in e.personas):
        raise HTTPException(409, f"{u.nombre} ya está en la lista.")
    nombre = u.nombre if u else " ".join((data.nombre or "").split())
    if len(nombre) < 3:
        raise HTTPException(422, "Escribe el nombre de la persona.")
    e.personas.append(EvacuacionPersona(usuario_id=u.id if u else None, nombre=nombre, grupo=grupo_de(u) if u else None,
                                        operaciones=bool(u and u.rol == "planta"), origen="manual",
                                        a_salvo=ahora(), marcado_por_id=user.id))
    db.commit()
    db.refresh(e)
    return _out(e)


@router.post("/{evac_id}/cerrar")
def cerrar(evac_id: int, request: Request, db: Session = Depends(get_db), user: Usuario = Depends(require_evacuacion)):
    if not _es_caseta(user):
        raise HTTPException(403, "El pase de lista lo cierran caseta o GH.")
    e = _evacuacion(db, user, evac_id)
    if e.cerrada:
        raise HTTPException(409, "Este pase de lista ya se cerró.")
    e.cerrada, e.cerrada_por_id = ahora(), user.id
    faltan = [p.nombre for p in e.personas if not p.a_salvo]
    auditar(db, "evacuacion_cerrada", actor_id=user.id,
            detalle=f"{len(e.personas) - len(faltan)} de {len(e.personas)} a salvo"
                    + (f" · faltaban: {', '.join(faltan)}" if faltan else ""), request=request)
    db.commit()
    db.refresh(e)
    return _out(e)
