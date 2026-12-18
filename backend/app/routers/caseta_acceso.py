"""Acceso a la app de Caseta sin contraseña desde dispositivos autorizados.

- GH registra en Configuración → Caseta al personal de caseta de su sede (solo el nombre) y autoriza cada teléfono
  o tablet de caseta con un código de un solo uso (válido 15 minutos).
- El dispositivo autorizado guarda una cookie HttpOnly de larga duración. Al abrir la app, muestra el personal de
  caseta de su sede; la persona toca su nombre y queda una sesión a su nombre (los registros quedan con su nombre).
- Sin el dispositivo autorizado no se ve la lista ni se puede entrar sin contraseña. Revocar el dispositivo cierra
  las sesiones abiertas desde él.
"""
import hashlib
import re
import secrets
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models import ROL_CASETA, DispositivoCaseta, Sede, Sesion, Usuario
from ..security import ahora, auditar, cerrar_sesion, crear_sesion, password_inutilizable, puede_usar_password, require_permiso

require_correo = require_permiso("configuracion.correo")  # Configuración → Correo y caseta
from ..sedes import Alcance, alcance

router = APIRouter(tags=["caseta acceso"])

COOKIE = "sip_caseta_dispositivo"
RUTA_COOKIE = "/api/caseta-acceso"
DIAS_COOKIE = 400
MINUTOS_CODIGO = 15
ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # sin 0/O ni 1/I


def _hash(valor: str) -> str:
    return hashlib.sha256(valor.encode()).hexdigest()


def _normalizar_codigo(codigo: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (codigo or "").upper())


def _nuevo_codigo(d: DispositivoCaseta) -> str:
    codigo = "".join(secrets.choice(ALFABETO) for _ in range(8))
    d.codigo_hash, d.codigo_expira = _hash(codigo), ahora() + timedelta(minutes=MINUTOS_CODIGO)
    return f"{codigo[:4]}-{codigo[4:]}"


def _dispositivo(request: Request, db: Session) -> DispositivoCaseta | None:
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    return db.scalar(select(DispositivoCaseta).where(DispositivoCaseta.token_hash == _hash(token)))


def _personal(db: Session, sede_id: int, solo_activos: bool = True):
    q = select(Usuario).where(Usuario.rol == ROL_CASETA, Usuario.sede_id == sede_id)
    if solo_activos:
        q = q.where(Usuario.activo.is_(True))
    return db.scalars(q.order_by(Usuario.nombre)).all()


# ---------------- Dispositivo (sin sesión) ----------------
class ActivarIn(BaseModel):
    codigo: str = Field(min_length=4, max_length=20)


class EntrarIn(BaseModel):
    usuario_id: int


@router.get("/api/caseta-acceso/estado")
def estado(request: Request, db: Session = Depends(get_db)):
    """Si este dispositivo está autorizado: su sede y el personal de caseta para elegir. Si no, nada."""
    d = _dispositivo(request, db)
    if not d:
        return {"dispositivo": None, "personal": []}
    return {"dispositivo": {"nombre": d.nombre, "sede_nombre": d.sede.nombre if d.sede else None},
            "personal": [{"id": u.id, "nombre": u.nombre} for u in _personal(db, d.sede_id)]}


@router.post("/api/caseta-acceso/activar")
def activar(data: ActivarIn, request: Request, response: Response, db: Session = Depends(get_db)):
    codigo = _normalizar_codigo(data.codigo)
    d = db.scalar(select(DispositivoCaseta).where(DispositivoCaseta.codigo_hash == _hash(codigo))) if codigo else None
    if not d or not d.codigo_expira or d.codigo_expira < ahora():
        auditar(db, "caseta_dispositivo_codigo_invalido", request=request)
        db.commit()
        raise HTTPException(400, "El código no es válido o ya venció. Pide a GH uno nuevo (Configuración → Correo y caseta).")
    token = secrets.token_urlsafe(32)
    d.token_hash, d.codigo_hash, d.codigo_expira, d.activado = _hash(token), None, None, ahora()
    db.execute(delete(Sesion).where(Sesion.dispositivo_id == d.id))  # si se reactiva, se cierran las sesiones previas
    auditar(db, "caseta_dispositivo_activado", detalle=f"{d.nombre} · {d.sede.nombre if d.sede else ''}", request=request)
    db.commit()
    response.set_cookie(COOKIE, token, max_age=DIAS_COOKIE * 86400, httponly=True, secure=settings.session_cookie_secure,
                        samesite="lax", path=RUTA_COOKIE)
    return estado_de(d, db)


def estado_de(d: DispositivoCaseta, db: Session) -> dict:
    return {"dispositivo": {"nombre": d.nombre, "sede_nombre": d.sede.nombre if d.sede else None},
            "personal": [{"id": u.id, "nombre": u.nombre} for u in _personal(db, d.sede_id)]}


@router.post("/api/caseta-acceso/entrar")
def entrar(data: EntrarIn, request: Request, response: Response, db: Session = Depends(get_db)):
    """La persona de caseta toca su nombre en un dispositivo autorizado: sesión a su nombre, sin contraseña."""
    from .auth import me_out
    d = _dispositivo(request, db)
    if not d:
        raise HTTPException(401, "Este dispositivo no está autorizado para caseta. Pide a GH un código de activación.")
    u = db.get(Usuario, data.usuario_id)
    if not u or not u.activo or u.rol != ROL_CASETA or u.sede_id != d.sede_id:
        raise HTTPException(403, "Esa persona no está registrada como personal de caseta de esta sede.")
    d.ultimo_uso = ahora()
    # Cambio de usuario desde el menú de la app: se cierra la sesión de quien estaba antes en este dispositivo
    previa = cerrar_sesion(request, db)
    if previa and previa.usuario_id != u.id:
        auditar(db, "logout", usuario_id=previa.usuario_id, detalle=f"cambio de usuario en caseta · {d.nombre}", request=request)
    sesion = crear_sesion(db, response, u, "dispositivo", request)
    sesion.dispositivo_id = d.id
    auditar(db, "login", usuario_id=u.id, detalle=f"caseta · {d.nombre}", request=request)
    db.commit()
    return me_out(u, "dispositivo")


# ---------------- Configuración de GH (por sede) ----------------
class PersonalIn(BaseModel):
    nombre: str = Field(min_length=3, max_length=150)
    numero_empleado: str | None = Field(None, max_length=30)


class PersonalEditIn(BaseModel):
    nombre: str | None = Field(None, min_length=3, max_length=150)
    activo: bool | None = None


class DispositivoIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)


def _sede(db: Session, alc: Alcance) -> Sede:
    if not alc.defecto:
        raise HTTPException(400, "Elige una sede.")
    return db.get(Sede, alc.defecto)


def _config(db: Session, sede: Sede) -> dict:
    t = ahora()
    return {
        "sede_id": sede.id, "sede_nombre": sede.nombre,
        "personal": [{"id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado, "activo": u.activo,
                      "con_password": puede_usar_password(u) and not u.password_hash.startswith("!")}
                     for u in _personal(db, sede.id, solo_activos=False)],
        "dispositivos": [{"id": d.id, "nombre": d.nombre, "activado": d.activado, "ultimo_uso": d.ultimo_uso,
                          "codigo_vigente": bool(d.codigo_hash and d.codigo_expira and d.codigo_expira > t),
                          "codigo_expira": d.codigo_expira}
                         for d in db.scalars(select(DispositivoCaseta).where(DispositivoCaseta.sede_id == sede.id)
                                             .order_by(DispositivoCaseta.nombre))],
    }


@router.get("/api/admin/caseta")
def ver_config(db: Session = Depends(get_db), _=Depends(require_correo), alc: Alcance = Depends(alcance)):
    return _config(db, _sede(db, alc))


def _nomina_libre(db: Session, sede_id: int) -> str:
    n = db.scalar(select(func.count()).select_from(Usuario).where(Usuario.rol == ROL_CASETA)) or 0
    while True:
        n += 1
        nomina = f"CAS-{sede_id}-{n}"
        if not db.scalar(select(Usuario.id).where(func.lower(Usuario.numero_empleado) == nomina.lower())):
            return nomina


@router.post("/api/admin/caseta/personal")
def agregar_personal(data: PersonalIn, request: Request, db: Session = Depends(get_db),
                     admin: Usuario = Depends(require_correo), alc: Alcance = Depends(alcance)):
    sede = _sede(db, alc)
    nombre = " ".join(data.nombre.split())
    nomina = (data.numero_empleado or "").strip() or _nomina_libre(db, sede.id)
    if db.scalar(select(Usuario.id).where(func.lower(Usuario.numero_empleado) == nomina.lower())):
        raise HTTPException(409, f"Ya existe un usuario con el número {nomina}.")
    u = Usuario(numero_empleado=nomina, nombre=nombre, rol=ROL_CASETA, sede_id=sede.id, fecha_ingreso=date.today(),
                password_hash=password_inutilizable(), activo=True, datos_confirmados=ahora())
    db.add(u)
    db.flush()
    auditar(db, "usuario_creado", usuario_id=u.id, actor_id=admin.id, detalle=f"personal de caseta · {sede.nombre}",
            request=request)
    db.commit()
    return _config(db, sede)


@router.put("/api/admin/caseta/personal/{usuario_id}")
def editar_personal(usuario_id: int, data: PersonalEditIn, request: Request, db: Session = Depends(get_db),
                    admin: Usuario = Depends(require_correo), alc: Alcance = Depends(alcance)):
    sede = _sede(db, alc)
    u = db.get(Usuario, usuario_id)
    if not u or u.rol != ROL_CASETA or u.sede_id != sede.id:
        raise HTTPException(404, "No es personal de caseta de esta sede.")
    if data.nombre:
        u.nombre = " ".join(data.nombre.split())
    if data.activo is not None and data.activo != u.activo:
        u.activo = data.activo
        if not u.activo:
            db.execute(delete(Sesion).where(Sesion.usuario_id == u.id))
    auditar(db, "usuario_editado", usuario_id=u.id, actor_id=admin.id, detalle="personal de caseta", request=request)
    db.commit()
    return _config(db, sede)


@router.post("/api/admin/caseta/dispositivos")
def agregar_dispositivo(data: DispositivoIn, request: Request, db: Session = Depends(get_db),
                        admin: Usuario = Depends(require_correo), alc: Alcance = Depends(alcance)):
    sede = _sede(db, alc)
    d = DispositivoCaseta(sede_id=sede.id, nombre=" ".join(data.nombre.split()), creado=ahora(), creado_por_id=admin.id)
    codigo = _nuevo_codigo(d)
    db.add(d)
    db.flush()
    auditar(db, "caseta_dispositivo_creado", actor_id=admin.id, detalle=f"{d.nombre} · {sede.nombre}", request=request)
    db.commit()
    return {**_config(db, sede), "codigo": codigo, "codigo_para": d.id}


@router.post("/api/admin/caseta/dispositivos/{dispositivo_id}/codigo")
def nuevo_codigo(dispositivo_id: int, request: Request, db: Session = Depends(get_db),
                 admin: Usuario = Depends(require_correo), alc: Alcance = Depends(alcance)):
    """Código nuevo para activar (o volver a activar) el dispositivo; el anterior deja de servir."""
    sede = _sede(db, alc)
    d = db.get(DispositivoCaseta, dispositivo_id)
    if not d or d.sede_id != sede.id:
        raise HTTPException(404, "Dispositivo no encontrado.")
    codigo = _nuevo_codigo(d)
    auditar(db, "caseta_dispositivo_codigo", actor_id=admin.id, detalle=d.nombre, request=request)
    db.commit()
    return {**_config(db, sede), "codigo": codigo, "codigo_para": d.id}


@router.delete("/api/admin/caseta/dispositivos/{dispositivo_id}")
def revocar_dispositivo(dispositivo_id: int, request: Request, db: Session = Depends(get_db),
                        admin: Usuario = Depends(require_correo), alc: Alcance = Depends(alcance)):
    """Quita la autorización: el dispositivo vuelve a pedir código y se cierran sus sesiones abiertas."""
    sede = _sede(db, alc)
    d = db.get(DispositivoCaseta, dispositivo_id)
    if not d or d.sede_id != sede.id:
        raise HTTPException(404, "Dispositivo no encontrado.")
    db.execute(delete(Sesion).where(Sesion.dispositivo_id == d.id))
    auditar(db, "caseta_dispositivo_revocado", actor_id=admin.id, detalle=f"{d.nombre} · {sede.nombre}", request=request)
    db.delete(d)
    db.commit()
    return _config(db, sede)
