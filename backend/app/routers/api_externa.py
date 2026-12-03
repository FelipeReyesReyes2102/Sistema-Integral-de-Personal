"""API externa de solo lectura para otras aplicaciones de O-tek.

- Autenticación con clave de API (encabezado `Authorization: Bearer <clave>` o `X-API-Key: <clave>`). Las claves las
  crea y revoca un super administrador en /api/claves-api; solo se guarda su SHA-256.
- Una clave con sede solo ve al personal de esa sede.
- Devuelve los empleados con sus días de vacaciones (mismo cálculo que SIP-O), su cumpleaños (solo día y mes, nunca el
  año, igual que el calendario) y su aniversario en la empresa. Si la sede tiene apagado el módulo de cumpleaños, no se
  envía el cumpleaños.
- No devuelve datos de contacto, dirección, teléfonos, fotos ni contraseñas.
- Estatus actual de las solicitudes de vacaciones y permisos (/solicitudes) y sus cambios en orden (/eventos, con
  cursor `despues_de`) para que la otra aplicación notifique. Los borradores y las consultas médicas no se publican.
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

from .. import flujos, tipos_permiso
from ..database import get_db
from ..models import (
    BORRADOR, CANCELADO, PERMISO_CONSULTA_MEDICA, RECHAZADO, ROL_CASETA, SOLICITADO, VALIDADO, ClaveApi,
    EventoSolicitud, Permiso, Sede, SolicitudVacaciones, Usuario,
)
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


# ---------------- Solicitudes y sus estatus ----------------
MODELOS = {"vacaciones": SolicitudVacaciones, "permiso": Permiso}


def _iso(v):
    return v.isoformat() if v else None


def _persona(u: Usuario | None) -> dict | None:
    return {"numero_empleado": u.numero_empleado, "nombre": u.nombre, "email": u.email} if u else None


def _quien(paso) -> str:
    return paso.usuario.nombre if paso.aprobador == "usuario" and paso.usuario else paso.etiqueta


def _etapa(tipo: str, s) -> tuple[str, str]:
    """(clave, texto) de en qué va la solicitud."""
    if s.estado == SOLICITADO:
        if tipo == "permiso" and s.pasos:
            paso = flujos.actual(s)
            if paso is not None:
                return "pendiente_paso", f"Pendiente de aprobación: {_quien(paso)}"
        if s.aprobado_jefe_id:
            return "pendiente_gh", "Aprobada por el jefe, pendiente de validación de GH"
        return "pendiente_jefe", "Pendiente de aprobación del jefe"
    return {BORRADOR: ("borrador", "Borrador (no enviada)"), VALIDADO: ("aprobada", "Aprobada"),
            RECHAZADO: ("rechazada", "Rechazada"), CANCELADO: ("cancelada", "Cancelada")}.get(s.estado, (s.estado, s.estado))


def _solicitud(db: Session, tipo: str, s) -> dict:
    u = s.usuario
    etapa, texto = _etapa(tipo, s)
    d = {
        "tipo": tipo, "id": s.id, "empleado": _persona(u), "sede": u.sede.nombre if u and u.sede else None,
        "estado": s.estado, "etapa": etapa, "etapa_texto": texto,
        "aprobador": s.aprobador.nombre if s.aprobador else None,
        "aprobada_por_jefe": s.aprobado_jefe.nombre if s.aprobado_jefe else None,
        "fecha_aprobada_jefe": _iso(s.fecha_aprobado_jefe),
        "revisada_por": s.revisado_por.nombre if s.revisado_por else None,
        "fecha_revision": _iso(s.fecha_revision),
        "motivo_rechazo": s.motivo_rechazo if s.estado == RECHAZADO else None,
        "creada": _iso(s.creado),
    }
    if tipo == "vacaciones":
        d.update(fecha_inicio=_iso(s.fecha_inicio), fecha_fin=_iso(s.fecha_fin), dias_habiles=s.dias_habiles,
                 horas=s.horas, por_horas=s.por_horas)
    else:
        d.update(tipo_permiso=s.tipo, tipo_permiso_nombre=tipos_permiso.nombre(db, u.sede_id if u else None, s.tipo),
                 fecha_inicio=_iso(s.fecha), fecha_fin=_iso(s.fecha_fin or s.fecha),
                 hora_inicio=s.hora_inicio.strftime("%H:%M") if s.hora_inicio else None,
                 hora_fin=s.hora_fin.strftime("%H:%M") if s.hora_fin else None, horas=s.horas,
                 pasos=[{"orden": p.orden, "aprobador": _quien(p), "estado": p.estado,
                         "decidido_por": p.decidido_por.nombre if p.decidido_por else None, "fecha": _iso(p.fecha)}
                        for p in s.pasos])
    return d


def _consulta_solicitudes(clave: ClaveApi, tipo: str, sede_id, estado, numero_empleado, desde, hasta, incluir_borradores):
    M = MODELOS[tipo]
    q = select(M).join(Usuario, Usuario.id == M.usuario_id)
    if tipo == "permiso":
        q = q.where(M.tipo != PERMISO_CONSULTA_MEDICA)
    if clave.sede_id and sede_id and sede_id != clave.sede_id:
        raise HTTPException(403, "Esta clave solo puede consultar su propia sede.")
    if clave.sede_id or sede_id:
        q = q.where(Usuario.sede_id == (clave.sede_id or sede_id))
    if estado:
        q = q.where(M.estado == estado)
    elif not incluir_borradores:
        q = q.where(M.estado != BORRADOR)
    if numero_empleado:
        q = q.where(Usuario.numero_empleado == numero_empleado.strip())
    inicio = M.fecha_inicio if tipo == "vacaciones" else M.fecha
    fin = M.fecha_fin if tipo == "vacaciones" else func.coalesce(M.fecha_fin, M.fecha)
    if desde:
        q = q.where(fin >= desde)
    if hasta:
        q = q.where(inicio <= hasta)
    return q


@router.get("/api/externa/v1/solicitudes")
def solicitudes(
    tipo: str | None = Query(None, pattern="^(vacaciones|permiso)$"),
    estado: str | None = Query(None, pattern="^(borrador|solicitado|validado|rechazado|cancelado)$"),
    numero_empleado: str | None = Query(None, max_length=30),
    desde: date | None = Query(None, description="Solicitudes cuyas fechas terminan en o después de este día"),
    hasta: date | None = Query(None, description="Solicitudes cuyas fechas empiezan en o antes de este día"),
    sede_id: int | None = None, incluir_borradores: bool = False,
    pagina: int = Query(1, ge=1), por_pagina: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db), clave: ClaveApi = Depends(clave_api),
):
    """Solicitudes de vacaciones y permisos con su estatus actual (las más recientes primero)."""
    filas = []
    for t in ([tipo] if tipo else list(MODELOS)):
        q = _consulta_solicitudes(clave, t, sede_id, estado, numero_empleado, desde, hasta, incluir_borradores)
        filas += [(t, s) for s in db.scalars(q)]
    filas.sort(key=lambda x: (x[1].creado, x[1].id), reverse=True)
    parte = filas[(pagina - 1) * por_pagina: pagina * por_pagina]
    return {"total": len(filas), "pagina": pagina, "por_pagina": por_pagina,
            "solicitudes": [_solicitud(db, t, s) for t, s in parte]}


@router.get("/api/externa/v1/solicitudes/{tipo}/{solicitud_id}")
def solicitud(tipo: str, solicitud_id: int, db: Session = Depends(get_db), clave: ClaveApi = Depends(clave_api)):
    """Estatus actual de una solicitud (tipo: vacaciones o permiso)."""
    M = MODELOS.get(tipo)
    s = db.get(M, solicitud_id) if M else None
    if (not s or (clave.sede_id and (s.usuario is None or s.usuario.sede_id != clave.sede_id))
            or (tipo == "permiso" and s.tipo == PERMISO_CONSULTA_MEDICA)):
        raise HTTPException(404, "No existe la solicitud.")
    return _solicitud(db, tipo, s)


@router.get("/api/externa/v1/eventos")
def eventos(
    despues_de: int = Query(0, ge=0, description="Último id de evento que ya procesaste (0 = desde el principio)"),
    limite: int = Query(100, ge=1, le=500),
    tipo: str | None = Query(None, pattern="^(vacaciones|permiso)$"),
    db: Session = Depends(get_db), clave: ClaveApi = Depends(clave_api),
):
    """Cambios de estatus en orden, para notificar. Guarda `ultimo_id` y vuelve a llamar con `despues_de=ultimo_id`."""
    q = select(EventoSolicitud).where(EventoSolicitud.id > despues_de)
    if clave.sede_id:
        q = q.where(EventoSolicitud.sede_id == clave.sede_id)
    if tipo:
        q = q.where(EventoSolicitud.tipo == tipo)
    filas = db.scalars(q.order_by(EventoSolicitud.id).limit(limite + 1)).all()
    hay_mas = len(filas) > limite
    filas = filas[:limite]
    ids_u = {e.usuario_id for e in filas if e.usuario_id}
    usuarios = {u.id: u for u in db.scalars(select(Usuario).where(Usuario.id.in_(ids_u)))} if ids_u else {}
    actuales = {}
    for t, M in MODELOS.items():
        ids = {e.solicitud_id for e in filas if e.tipo == t}
        if ids:
            actuales |= {(t, s.id): s for s in db.scalars(select(M).where(M.id.in_(ids)))}
    res = []
    for e in filas:
        s = actuales.get((e.tipo, e.solicitud_id))
        res.append({
            "id": e.id, "fecha": e.fecha.isoformat() + "Z", "tipo": e.tipo, "solicitud_id": e.solicitud_id,
            "evento": e.evento, "estado": e.estado, "estado_anterior": e.estado_anterior, "detalle": e.detalle,
            "empleado": _persona(usuarios.get(e.usuario_id)),
            "solicitud": _solicitud(db, e.tipo, s) if s is not None else None,
        })
    return {"eventos": res, "ultimo_id": filas[-1].id if filas else despues_de, "hay_mas": hay_mas}
