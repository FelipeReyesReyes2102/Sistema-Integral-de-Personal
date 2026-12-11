"""Configuración → Tipos de usuario: qué puede hacer cada tipo en cada módulo, y tipos nuevos creados por GH."""
import re
import unicodedata

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import accesos
from ..database import get_db
from ..models import ROL_SUPERADMIN, TipoUsuario, Usuario
from ..security import auditar, get_current_user, require_permiso

router = APIRouter(prefix="/api/tipos-usuario", tags=["tipos de usuario"])


class TipoUsuarioIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=80)
    base: str | None = None              # solo al crear: tipo del sistema en el que se basa
    permisos: list[str] = []
    descripcion: str | None = Field(None, max_length=255)


def _usuarios(db: Session, t: TipoUsuario) -> int:
    q = select(func.count()).select_from(Usuario).where(Usuario.activo.is_(True))
    q = q.where(Usuario.rol == t.clave, Usuario.tipo_usuario_id.is_(None)) if t.sistema else q.where(Usuario.tipo_usuario_id == t.id)
    return db.scalar(q) or 0


def _out(db: Session, t: TipoUsuario) -> dict:
    fijo = t.clave == ROL_SUPERADMIN
    return {
        "id": t.id, "clave": t.clave, "nombre": t.nombre, "base": t.base, "base_nombre": accesos.NOMBRES_BASE.get(t.base),
        "sistema": t.sistema, "fijo": fijo, "descripcion": t.descripcion or next(
            (d for k, _, d in accesos.TIPOS_SISTEMA if k == t.clave), None),
        "permisos": sorted(accesos.DEL_SUPERADMIN) if fijo else sorted(accesos.leer(t.permisos)),
        "usuarios": _usuarios(db, t),
    }


def _ordenados(db: Session) -> list[TipoUsuario]:
    orden = {k: i for i, (k, _, _) in enumerate(accesos.TIPOS_SISTEMA)}
    return sorted(db.scalars(select(TipoUsuario)), key=lambda t: (not t.sistema, orden.get(t.clave, 99), t.nombre.lower()))


@router.get("")
def listar(db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Tipos de usuario (para el alta de empleados) y, a quien puede editarlos, el catálogo de módulos."""
    accesos.sembrar(db)
    res = {"tipos": [_out(db, t) for t in _ordenados(db)], "puede_editar": accesos.puede(user, "seguridad.tipos")}
    res["modulos"] = [{"clave": m["clave"], "nombre": m["nombre"], "menu": m.get("menu"), "acceso": m["acceso"],
                       "al_activar": m.get("al_activar") or [], "nota": m.get("nota"),
                       "funciones": [{"clave": c, "nombre": n, "descripcion": d} for c, n, d in m["funciones"]]}
                      for m in accesos.MODULOS]
    res["fijos"] = accesos.MODULOS_FIJOS
    res["bases"] = [{"clave": k, "nombre": n} for k, n, _ in accesos.TIPOS_SISTEMA if k != ROL_SUPERADMIN]
    return res


def _clave_nueva(db: Session, nombre: str) -> str:
    base = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode().lower()
    base = re.sub(r"[^a-z0-9]+", "_", base).strip("_")[:30] or "tipo"
    clave, n = f"t_{base}", 2
    while db.scalar(select(TipoUsuario.id).where(TipoUsuario.clave == clave)):
        clave, n = f"t_{base}_{n}", n + 1
    return clave


def _validar(db: Session, data: TipoUsuarioIn, propio: int | None = None) -> str:
    nombre = " ".join(data.nombre.split())
    if not nombre:
        raise HTTPException(422, "Escribe el nombre del tipo de usuario")
    otro = db.scalar(select(TipoUsuario).where(func.lower(TipoUsuario.nombre) == nombre.lower()))
    if otro and otro.id != propio:
        raise HTTPException(409, f"Ya existe el tipo de usuario «{otro.nombre}»")
    desconocidas = [p for p in data.permisos if p not in accesos.TODAS]
    if desconocidas:
        raise HTTPException(422, f"Funciones desconocidas: {', '.join(desconocidas)}")
    return nombre


def _proteger_propio(user: Usuario, t: TipoUsuario, permisos: set[str]):
    """Nadie se quita a sí mismo el acceso a esta pantalla (se quedaría sin poder corregirlo)."""
    mio = user.tipo_usuario_id == t.id or (t.sistema and user.tipo_usuario_id is None and user.rol == t.clave)
    if mio and user.rol != ROL_SUPERADMIN and "seguridad.tipos" not in permisos:
        raise HTTPException(409, "No puedes quitarle a tu propio tipo de usuario el permiso de editar tipos de usuario.")


@router.post("", status_code=201)
def crear(data: TipoUsuarioIn, db: Session = Depends(get_db), user: Usuario = Depends(require_permiso("seguridad.tipos"))):
    accesos.sembrar(db)
    nombre = _validar(db, data)
    if data.base not in accesos.NOMBRES_BASE or data.base == ROL_SUPERADMIN:
        raise HTTPException(422, "Elige en qué tipo del sistema se basa")
    t = TipoUsuario(clave=_clave_nueva(db, nombre), nombre=nombre, base=data.base, sistema=False,
                    permisos=accesos.texto(data.permisos), descripcion=(data.descripcion or "").strip() or None)
    db.add(t)
    auditar(db, "tipo_usuario_creado", actor_id=user.id, detalle=f"{nombre} (basado en {accesos.NOMBRES_BASE[data.base]})")
    db.commit()
    return _out(db, t)


@router.put("/{tid}")
def editar(tid: int, data: TipoUsuarioIn, db: Session = Depends(get_db), user: Usuario = Depends(require_permiso("seguridad.tipos"))):
    t = db.get(TipoUsuario, tid)
    if not t:
        raise HTTPException(404, "Tipo de usuario no encontrado")
    if t.clave == ROL_SUPERADMIN:
        raise HTTPException(409, "El super administrador siempre tiene todos los permisos: no se edita.")
    nombre = _validar(db, data, t.id)
    nuevos = accesos.leer(accesos.texto(data.permisos))
    _proteger_propio(user, t, nuevos)
    antes = accesos.leer(t.permisos)
    cambios = [f"+{p}" for p in accesos.FUNCIONES if p in nuevos - antes] + [f"-{p}" for p in accesos.FUNCIONES if p in antes - nuevos]
    if nombre != t.nombre:
        cambios.insert(0, f"nombre: {t.nombre} → {nombre}")
    t.nombre, t.permisos = nombre, accesos.texto(nuevos)
    if not t.sistema:
        t.descripcion = (data.descripcion or "").strip() or None
    if cambios:
        auditar(db, "tipo_usuario_editado", actor_id=user.id, detalle=f"{t.nombre}: " + ", ".join(cambios))
    db.commit()
    return _out(db, t)


@router.delete("/{tid}", status_code=204)
def borrar(tid: int, db: Session = Depends(get_db), user: Usuario = Depends(require_permiso("seguridad.tipos"))):
    t = db.get(TipoUsuario, tid)
    if not t:
        raise HTTPException(404, "Tipo de usuario no encontrado")
    if t.sistema:
        raise HTTPException(409, "Los tipos del sistema no se eliminan; puedes cambiar sus permisos.")
    if db.scalar(select(func.count()).select_from(Usuario).where(Usuario.tipo_usuario_id == t.id)):
        raise HTTPException(409, f"«{t.nombre}» tiene empleados asignados: cámbialos de tipo antes de eliminarlo.")
    auditar(db, "tipo_usuario_eliminado", actor_id=user.id, detalle=t.nombre)
    db.delete(t)
    db.commit()
