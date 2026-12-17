"""Catálogo de tipos de empleado de cada sede (Configuración → Tipos de empleado).

Administrativo y Operaciones vienen de base y no se borran. Cada tipo tiene su política de conversión por horas
(Configuración → Política), que se crea al crear el tipo. Operativo = personal de planta: va en grupos y su turno y
sus días se asignan en Rol de turnos.
"""
import re
import unicodedata

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import PoliticaHoras, Sede, TipoEmpleado, Usuario
from ..security import auditar, get_current_user, require_permiso
from ..sedes import Alcance, alcance, crear_politicas_horas, crear_tipos_empleado, gestiona
from ..services import tipo_empleado

router = APIRouter(prefix="/api", tags=["tipos de empleado"])
require_tipos = require_permiso("configuracion.tipos_empleado")


class TipoEmpleadoIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)
    descripcion: str | None = Field(None, max_length=255)
    operativo: bool = False
    activo: bool = True


def _clave(nombre: str) -> str:
    s = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")[:40] or "tipo"


def _empleados(db: Session, sede_id: int) -> dict[str, int]:
    """Empleados activos de la sede por clave de tipo (con el tipo guardado o el que se deduce de su turno)."""
    cuenta: dict[str, int] = {}
    for u in db.scalars(select(Usuario).where(Usuario.sede_id == sede_id, Usuario.activo.is_(True),
                                              Usuario.rol.in_(("oficina", "planta")))):
        c = tipo_empleado(u)
        cuenta[c] = cuenta.get(c, 0) + 1
    return cuenta


def _out(t: TipoEmpleado, empleados: dict[str, int], politicas: dict[str, PoliticaHoras]) -> dict:
    p = politicas.get(t.clave)
    return {"id": t.id, "sede_id": t.sede_id, "clave": t.clave, "nombre": t.nombre, "descripcion": t.descripcion,
            "operativo": t.operativo, "activo": t.activo, "base": t.base, "empleados": empleados.get(t.clave, 0),
            "politica_horas": {"activa": p.activa, "horas_por_dia": p.horas_por_dia, "por_horas": p.por_horas,
                               "minimo_horas": p.minimo_horas} if p else None}


def _sede(db: Session, sede_id: int | None) -> Sede:
    sede = db.get(Sede, sede_id) if sede_id else None
    if sede is None:
        raise HTTPException(404, "Sede no encontrada")
    crear_tipos_empleado(db, sede)
    crear_politicas_horas(db, sede)
    return sede


def _listar(db: Session, sede: Sede) -> list[dict]:
    empleados = _empleados(db, sede.id)
    politicas = {p.tipo_empleado: p for p in sede.politicas_horas}
    return [_out(t, empleados, politicas) for t in sede.tipos_empleado]


@router.get("/tipos-empleado")
def listar(sede_id: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user),
           alc: Alcance = Depends(alcance)):
    """Los de la sede activa; con `sede_id`, los de esa sede si está en su alcance (p. ej. para la ficha)."""
    if sede_id and (alc.permite(sede_id) or gestiona(user, sede_id, "empleados.ver", "configuracion.tipos_empleado")):
        return _listar(db, _sede(db, sede_id))
    return _listar(db, _sede(db, alc.defecto or user.sede_id))


def _guardar(db: Session, t: TipoEmpleado, data: TipoEmpleadoIn):
    t.nombre, t.operativo, t.activo = data.nombre.strip(), data.operativo, data.activo
    t.descripcion = (data.descripcion or "").strip() or None
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Ya existe un tipo de empleado con ese nombre en la sede.")


@router.post("/tipos-empleado", status_code=201)
def crear(data: TipoEmpleadoIn, request: Request, db: Session = Depends(get_db), admin: Usuario = Depends(require_tipos),
          alc: Alcance = Depends(alcance)):
    sede = _sede(db, alc.defecto)
    usadas = {t.clave for t in sede.tipos_empleado}
    clave, n = _clave(data.nombre), 2
    base = clave
    while clave in usadas:
        clave, n = f"{base[:36]}_{n}", n + 1
    t = TipoEmpleado(sede_id=sede.id, clave=clave)
    db.add(t)
    _guardar(db, t, data)
    db.refresh(sede)
    crear_politicas_horas(db, sede)  # su política de conversión por horas (inactiva: saldo en días)
    auditar(db, "tipo_empleado_creado", actor_id=admin.id, detalle=f"{sede.nombre} · {t.nombre}", request=request)
    db.commit()
    return next(x for x in _listar(db, sede) if x["id"] == t.id)


@router.put("/tipos-empleado/{tid}")
def editar(tid: int, data: TipoEmpleadoIn, request: Request, db: Session = Depends(get_db),
           admin: Usuario = Depends(require_tipos), alc: Alcance = Depends(alcance)):
    t = db.get(TipoEmpleado, tid)
    if not t or not alc.permite(t.sede_id):
        raise HTTPException(404, "Tipo de empleado no encontrado")
    if t.base and data.operativo != t.operativo:
        raise HTTPException(422, f"{t.nombre} es un tipo base: no se cambia si va en grupos y Rol de turnos.")
    if t.base and not data.activo:
        raise HTTPException(422, f"{t.nombre} es un tipo base: no se desactiva.")
    _guardar(db, t, data)
    auditar(db, "tipo_empleado_editado", actor_id=admin.id, detalle=t.nombre, request=request)
    db.commit()
    sede = db.get(Sede, t.sede_id)
    return next(x for x in _listar(db, sede) if x["id"] == t.id)


@router.delete("/tipos-empleado/{tid}", status_code=204)
def borrar(tid: int, request: Request, db: Session = Depends(get_db), admin: Usuario = Depends(require_tipos),
           alc: Alcance = Depends(alcance)):
    t = db.get(TipoEmpleado, tid)
    if not t or not alc.permite(t.sede_id):
        raise HTTPException(404, "Tipo de empleado no encontrado")
    if t.base:
        raise HTTPException(400, f"{t.nombre} es un tipo base y no se puede eliminar.")
    en_uso = db.scalar(select(Usuario.id).where(Usuario.tipo_empleado_id == t.id).limit(1))
    if en_uso:
        raise HTTPException(400, "Hay empleados con este tipo: cámbiales el tipo o desactívalo.")
    for p in db.scalars(select(PoliticaHoras).where(PoliticaHoras.sede_id == t.sede_id, PoliticaHoras.tipo_empleado == t.clave)):
        db.delete(p)
    auditar(db, "tipo_empleado_borrado", actor_id=admin.id, detalle=t.nombre, request=request)
    db.delete(t)
    db.commit()
