"""API externa de solo lectura para otras aplicaciones de O-tek.

- Autenticación con clave de API (encabezado `Authorization: Bearer <clave>` o `X-API-Key: <clave>`). Las claves las
  crea y revoca un super administrador en /api/claves-api; solo se guarda su SHA-256.
- Una clave con sede solo ve al personal de esa sede.
- Devuelve los empleados con sus días de vacaciones (mismo cálculo que SIP-O), su cumpleaños (solo día y mes, nunca el
  año, igual que el calendario) y su aniversario en la empresa. Si la sede tiene apagado el módulo de cumpleaños, no se
  envía el cumpleaños.
- No devuelve datos de contacto, dirección, teléfonos, fotos ni contraseñas.
"""
import hashlib
import hmac
import secrets
from calendar import monthrange
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..database import get_db
from ..models import ROL_CASETA, ClaveApi, Sede, Usuario
from ..security import ahora, auditar, require_superadmin
from ..services import saldo_periodo, sincronizar_periodos

router = APIRouter(tags=["api externa"])
PREFIJO = "sipo_"


def huella(clave: str) -> str:
    return hashlib.sha256(clave.encode()).hexdigest()


# ---------------- Autenticación con clave ----------------
def clave_api(request: Request, db: Session = Depends(get_db)) -> ClaveApi:
    valor = request.headers.get("x-api-key", "").strip()
    auth = request.headers.get("authorization", "")
    if not valor and auth[:7].lower() == "bearer ":
        valor = auth[7:].strip()
    if not valor.startswith(PREFIJO) or len(valor) > 200:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Clave de API inválida o ausente",
                            headers={"WWW-Authenticate": "Bearer"})
    h = huella(valor)
    c = db.scalar(select(ClaveApi).where(ClaveApi.huella == h))
    if not c or not hmac.compare_digest(c.huella, h) or not c.activa or (c.sede is not None and not c.sede.activa):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Clave de API inválida o revocada",
                            headers={"WWW-Authenticate": "Bearer"})
    t = ahora()
    if c.ultimo_uso is None or (t - c.ultimo_uso).total_seconds() > 300:
        c.ultimo_uso = t
        db.commit()
    return c


# ---------------- Cálculos ----------------
def _en(anio: int, d: date) -> date:
    """La fecha `d` en el año `anio` (el 29 de febrero pasa al 28 en años no bisiestos)."""
    return date(anio, d.month, 28 if (d.month, d.day) == (2, 29) and monthrange(anio, 2)[1] == 28 else d.day)


def _proximo(d: date, hoy: date) -> date:
    f = _en(hoy.year, d)
    return f if f >= hoy else _en(hoy.year + 1, d)


def _anios(desde: date, hasta: date) -> int:
    return hasta.year - desde.year - ((hasta.month, hasta.day) < (desde.month, desde.day))


def _con_cumpleanos(u: Usuario) -> bool:
    return bool(u.fecha_nacimiento) and (u.sede is None or u.sede.modulo_cumpleanos)


def _vacaciones(db: Session, u: Usuario) -> dict:
    saldos = [saldo_periodo(db, p) for p in sincronizar_periodos(db, u)]
    vigentes = [s for s in saldos if s.vigente]
    anteriores = [s for s in vigentes[:-1] if s.dias_disponible > 0]
    return {
        "dias_disponibles": round(sum(s.dias_disponible for s in vigentes), 2),
        "por_vencer": ({"dias": anteriores[0].dias_disponible, "fecha": anteriores[0].fecha_vencimiento.isoformat()}
                       if anteriores else None),
        "periodos": [{
            "periodo": s.nombre, "numero": s.numero,
            "fecha_inicio": s.fecha_inicio.isoformat(), "fecha_vencimiento": s.fecha_vencimiento.isoformat(),
            "vigente": s.vigente, "dias_ley": s.dias_ley, "dias_total": s.dias_total,
            "dias_aprobados": s.dias_validado, "dias_por_aprobar": s.dias_solicitado, "dias_borrador": s.dias_borrador,
            "dias_disponibles": s.dias_disponible, "dias_perdidos": s.dias_perdidos,
        } for s in reversed(saldos)],
    }


def _empleado(db: Session, u: Usuario, hoy: date, con_vacaciones: bool) -> dict:
    d = {
        "id": u.id, "numero_empleado": u.numero_empleado, "nombre": u.nombre, "email": u.email,
        "puesto": u.puesto, "departamento": u.departamento, "activo": u.activo,
        "sede": {"id": u.sede.id, "nombre": u.sede.nombre} if u.sede else None,
        "fecha_ingreso": u.fecha_ingreso.isoformat() if u.fecha_ingreso else None,
        "antiguedad_anios": _anios(u.fecha_ingreso, hoy) if u.fecha_ingreso else None,
        "cumpleanos": None, "aniversario": None,
    }
    if _con_cumpleanos(u):
        d["cumpleanos"] = {"dia": u.fecha_nacimiento.day, "mes": u.fecha_nacimiento.month,
                           "proximo": _proximo(u.fecha_nacimiento, hoy).isoformat()}
    if u.fecha_ingreso:
        prox = _proximo(u.fecha_ingreso, hoy)
        if prox.year == u.fecha_ingreso.year:  # ingresó este año: su primer aniversario es el año próximo
            prox = _en(prox.year + 1, u.fecha_ingreso)
        d["aniversario"] = {"proximo": prox.isoformat(), "anios_que_cumple": prox.year - u.fecha_ingreso.year}
    if con_vacaciones:
        d["vacaciones"] = _vacaciones(db, u)
    return d


def _consulta(clave: ClaveApi, sede_id: int | None, incluir_inactivos: bool):
    if clave.sede_id and sede_id and sede_id != clave.sede_id:
        raise HTTPException(403, "Esta clave solo puede consultar su propia sede.")
    q = (select(Usuario).options(selectinload(Usuario.sede), selectinload(Usuario.periodos))
         .where(Usuario.rol != ROL_CASETA))
    sede = clave.sede_id or sede_id
    if sede:
        q = q.where(Usuario.sede_id == sede)
    if not incluir_inactivos:
        q = q.where(Usuario.activo.is_(True))
    return q


# ---------------- Endpoints externos ----------------
@router.get("/api/externa/v1/empleados")
def empleados(
    sede_id: int | None = None,
    q: str | None = Query(None, max_length=100, description="Busca en nombre, número de empleado o correo"),
    incluir_inactivos: bool = False,
    vacaciones: bool = Query(True, description="false para no calcular saldos (respuesta más rápida)"),
    pagina: int = Query(1, ge=1),
    por_pagina: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db), clave: ClaveApi = Depends(clave_api),
):
    """Empleados registrados con sus días de vacaciones, cumpleaños (día y mes) y aniversario en la empresa."""
    consulta = _consulta(clave, sede_id, incluir_inactivos)
    if q and q.strip():
        t = f"%{q.strip().lower()}%"
        consulta = consulta.where(or_(func.lower(Usuario.nombre).like(t), func.lower(Usuario.numero_empleado).like(t),
                                      func.lower(Usuario.email).like(t)))
    total = db.scalar(select(func.count()).select_from(consulta.order_by(None).subquery()))
    filas = db.scalars(consulta.order_by(Usuario.nombre, Usuario.id).offset((pagina - 1) * por_pagina).limit(por_pagina)).all()
    hoy = date.today()
    return {"total": total, "pagina": pagina, "por_pagina": por_pagina, "fecha": hoy.isoformat(),
            "empleados": [_empleado(db, u, hoy, vacaciones) for u in filas]}


@router.get("/api/externa/v1/empleados/{numero_empleado}")
def empleado(numero_empleado: str, db: Session = Depends(get_db), clave: ClaveApi = Depends(clave_api)):
    """Un empleado por su número de empleado (activo o inactivo)."""
    u = db.scalar(_consulta(clave, None, True).where(Usuario.numero_empleado == numero_empleado.strip()))
    if not u:
        raise HTTPException(404, "No existe un empleado con ese número.")
    return _empleado(db, u, date.today(), True)


@router.get("/api/externa/v1/celebraciones")
def celebraciones(
    desde: date | None = None, hasta: date | None = None, sede_id: int | None = None,
    tipo: str | None = Query(None, pattern="^(cumpleanos|aniversario)$"),
    db: Session = Depends(get_db), clave: ClaveApi = Depends(clave_api),
):
    """Cumpleaños y aniversarios del personal activo entre dos fechas (por omisión, los próximos 30 días)."""
    desde = desde or date.today()
    hasta = hasta or desde + timedelta(days=30)
    if hasta < desde:
        raise HTTPException(422, "«hasta» debe ser igual o posterior a «desde».")
    if (hasta - desde).days > 366:
        raise HTTPException(422, "El rango no puede ser mayor a un año.")
    res = []
    for u in db.scalars(_consulta(clave, sede_id, False)):
        base = {"numero_empleado": u.numero_empleado, "nombre": u.nombre, "email": u.email, "puesto": u.puesto,
                "departamento": u.departamento, "sede": u.sede.nombre if u.sede else None}
        for anio in range(desde.year, hasta.year + 1):
            if tipo in (None, "cumpleanos") and _con_cumpleanos(u):
                f = _en(anio, u.fecha_nacimiento)
                if desde <= f <= hasta:
                    res.append({**base, "fecha": f.isoformat(), "tipo": "cumpleanos"})
            if tipo in (None, "aniversario") and u.fecha_ingreso and u.fecha_ingreso.year < anio:
                f = _en(anio, u.fecha_ingreso)
                if desde <= f <= hasta:
                    res.append({**base, "fecha": f.isoformat(), "tipo": "aniversario", "anios": anio - u.fecha_ingreso.year})
    res.sort(key=lambda x: (x["fecha"], x["tipo"], x["nombre"]))
    return {"desde": desde.isoformat(), "hasta": hasta.isoformat(), "celebraciones": res}


# ---------------- Administración de claves (super administrador) ----------------
class ClaveIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=100)
    sede_id: int | None = None


def _clave_out(c: ClaveApi) -> dict:
    return {"id": c.id, "nombre": c.nombre, "prefijo": c.prefijo, "sede_id": c.sede_id,
            "sede": c.sede.nombre if c.sede else None, "activa": c.activa,
            "creada": c.creada.isoformat() if c.creada else None,
            "ultimo_uso": c.ultimo_uso.isoformat() if c.ultimo_uso else None,
            "revocada": c.revocada.isoformat() if c.revocada else None}


@router.get("/api/claves-api")
def listar_claves(db: Session = Depends(get_db), _=Depends(require_superadmin)):
    return [_clave_out(c) for c in db.scalars(select(ClaveApi).order_by(ClaveApi.activa.desc(), ClaveApi.creada.desc()))]


@router.post("/api/claves-api", status_code=201)
def crear_clave(data: ClaveIn, request: Request, db: Session = Depends(get_db),
                admin: Usuario = Depends(require_superadmin)):
    if data.sede_id is not None and not db.get(Sede, data.sede_id):
        raise HTTPException(422, "La sede no existe.")
    valor = PREFIJO + secrets.token_urlsafe(32)
    c = ClaveApi(nombre=data.nombre.strip(), prefijo=valor[:12], huella=huella(valor), sede_id=data.sede_id,
                 activa=True, creada=ahora(), creada_por_id=admin.id)
    db.add(c)
    db.flush()
    auditar(db, "clave_api_creada", actor_id=admin.id, request=request,
            detalle=f"{c.nombre} ({c.prefijo}…){' · sede ' + str(c.sede_id) if c.sede_id else ' · todas las sedes'}")
    db.commit()
    db.refresh(c)
    return {**_clave_out(c), "clave": valor}  # única vez que se devuelve el valor completo


@router.delete("/api/claves-api/{clave_id}")
def revocar_clave(clave_id: int, request: Request, db: Session = Depends(get_db),
                  admin: Usuario = Depends(require_superadmin)):
    c = db.get(ClaveApi, clave_id)
    if not c:
        raise HTTPException(404, "La clave no existe.")
    if c.activa:
        c.activa, c.revocada = False, ahora()
        auditar(db, "clave_api_revocada", actor_id=admin.id, detalle=f"{c.nombre} ({c.prefijo}…)", request=request)
        db.commit()
    return _clave_out(c)
