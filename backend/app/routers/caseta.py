"""Caseta: permisos validados del día y registro de retardos.

- Los usuarios de caseta (y GH) ven los permisos validados del día de su sede: quién sale, entra tarde o sale y regresa,
  y quién está fuera todo el día (home office u otros permisos por días).
- Registran los retardos como solicitud de acceso a planta: se crea un permiso de llegada tarde "Solicitado" que
  autoriza el jefe inmediato en SIP-O o en Teams (lista de SharePoint con aprobación en Teams). Si el empleado no tiene
  jefe, o el jefe no está en planta, se asigna a GH de la sede. Caseta ve la respuesta casi en tiempo real.
"""
import threading
import time as _reloj
from calendar import monthrange
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..tipos_permiso import PERMUTA, SALIDA_EQUIPO
from .. import asistencia, correo, horarios, reglas, tipos_permiso
from ..busqueda import buscar_usuarios
from ..database import SessionLocal, get_db
from ..incapacidades import gh_de_sede
from ..models import (
    ROL_ADMIN, ROLES_ADMIN, EnvioSharePoint, MovimientoCaseta, ListaSharePoint, ROLES_SIN_VACACIONES, SalidaTarde, CANCELADO, ESTADOS_ACTIVOS, ROL_CASETA, SOLICITADO, TIPO_RETARDO, VALIDADO, NotificacionCorreo, Permiso, Usuario, es_admin,
)
from ..security import ahora, auditar, get_current_user
from ..sedes import ahora_en, sedes_visibles

from ..services import nombres_jefes_de_grupo  # noqa: E402

router = APIRouter(prefix="/api/caseta", tags=["caseta"])


def require_caseta(user: Usuario = Depends(get_current_user)) -> Usuario:
    """Función «caseta.usar» (Configuración → Tipos de usuario). Lo que VE el rol caseta lo sigue limitando el
    middleware de main.py y `solo_nombre`, por rol."""
    from ..accesos import puede
    if not puede(user, "caseta.usar"):
        raise HTTPException(403, "Solo el personal de caseta y GH pueden usar este apartado.")
    return user


def _sedes(db: Session, user: Usuario) -> set[int | None]:
    # Alcance por sedes (por rol, como en sedes.py): GH y Gerencia GH, sus sedes; los demás, la suya
    return {s.id for s in sedes_visibles(db, user)} | {user.sede_id} if es_admin(user) else {user.sede_id}


def _persona(u: Usuario) -> dict:
    return {"usuario_id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado, "puesto": u.puesto,
            "departamento": u.departamento, "tiene_foto": u.foto_tipo is not None, "rol": u.rol,
            "turno": u.turno.nombre if u.turno else None, "sede_nombre": u.sede.nombre if u.sede else None}


def _teams(db: Session, p: Permiso) -> dict | None:
    """Estado del envío a Teams (lista de SharePoint con aprobación en Teams de la sede), si está configurado."""
    from ..sharepoint import lista_de_permiso
    lista = lista_de_permiso(db, p, solo_teams=True)
    if lista is None:
        return None
    env = db.scalar(select(EnvioSharePoint).where(EnvioSharePoint.lista_id == lista.id, EnvioSharePoint.registro_id == p.id))
    if env is None:
        return {"estado": "pendiente", "nota": None}
    return {"estado": "enviado" if env.item_id else env.estado, "nota": env.error or env.decision_nota}


def _fila(db: Session, p: Permiso) -> dict:
    u = p.usuario
    por_dias = tipos_permiso.por_dias(db, u.sede_id, p.tipo)
    return {**_persona(u), "id": p.id, "tipo": p.tipo, "tipo_nombre": tipos_permiso.nombre(db, u.sede_id, p.tipo),
            "categoria": tipos_permiso.categoria(p.tipo), "por_dias": por_dias, "estado": p.estado,
            "fecha": p.fecha.isoformat(), "fecha_fin": (p.fecha_fin or p.fecha).isoformat(),
            "hora_inicio": None if por_dias else p.hora_inicio.strftime("%H:%M"),
            "hora_fin": None if por_dias else p.hora_fin.strftime("%H:%M"), "horas": p.horas,
            "motivo": p.motivo, "autorizo": p.revisado_por.nombre if p.revisado_por else None,
            "aprobador_nombre": p.aprobador.nombre if p.aprobador else None, "aprobador_id": p.aprobador_id,
            "va_a_gh": p.aprobador is None or (p.aprobador.rol in ROLES_ADMIN and p.aprobador_id != u.jefe_id),
            "registrado_por": p.registrado_por.nombre if p.registrado_por else None,
            "motivo_rechazo": p.motivo_rechazo, "motivo_pendiente": bool(p.motivo_rechazo_pendiente),
            "observaciones": p.observaciones,
            "fecha_revision": p.fecha_revision.isoformat() if p.fecha_revision else None,
            "creado": p.creado.isoformat() if p.creado else None,
            "teams": _teams(db, p) if p.registrado_por_id else None}


def pasos_permiso(p: Permiso) -> list[str]:
    """Movimientos que caseta registra con un permiso por horas: entrar (llegada tarde), salir (salida temprana)
    o salir y regresar (salida durante la jornada y los demás)."""
    if p.tipo == TIPO_RETARDO:
        return ["entrada"]
    if p.tipo == "salida_temprana":
        return ["salida"]
    return ["salida", "entrada"]


def movimientos_permiso(db: Session, p: Permiso, dia: date) -> list[MovimientoCaseta]:
    return list(db.scalars(select(MovimientoCaseta).where(
        MovimientoCaseta.clase == "persona", MovimientoCaseta.permiso_id == p.id, MovimientoCaseta.fecha == dia)
        .order_by(MovimientoCaseta.id)))


def uso_permiso(db: Session, p: Permiso, dia: date) -> dict:
    """Qué se ha registrado en caseta con el permiso hoy y cuál es el siguiente movimiento (None si ya se usó)."""
    movs = movimientos_permiso(db, p, dia)
    pasos = pasos_permiso(p)
    return {"movimientos": [{"id": m.id, "tipo": m.tipo, "hora": m.hora.strftime("%H:%M"), "detalle": m.detalle,
                             "registrado_por": m.registrado_por.nombre if m.registrado_por else None} for m in movs],
            "siguiente": pasos[len(movs)] if len(movs) < len(pasos) else None,
            "regreso": len(pasos) == 2}


@router.get("/hoy")
def hoy(fecha: date | None = None, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Permisos validados del día en la sede: por horas (con su horario) y por días (fuera de planta todo el día)."""
    dia = fecha or ahora_en(user.sede).date()
    usuarios = select(Usuario.id).where(Usuario.sede_id.in_([x for x in _sedes(db, user) if x is not None] or [-1]))
    q = select(Permiso).where(Permiso.estado == VALIDADO, Permiso.tipo.not_in((SALIDA_EQUIPO, PERMUTA)), Permiso.usuario_id.in_(usuarios), Permiso.fecha <= dia,
                              func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= dia)
    filas = []
    for p in db.scalars(q):
        f = _fila(db, p)
        if not f["por_dias"]:
            f["uso"] = uso_permiso(db, p, dia)
        filas.append(f)
    # Por la hora del movimiento en la puerta: la entrada en una llegada tarde, la salida en los demás
    por_horas = sorted([f for f in filas if not f["por_dias"]],
                       key=lambda f: ((f["hora_fin"] if f["tipo"] == TIPO_RETARDO else f["hora_inicio"]) or "", f["nombre"]))
    por_dias = sorted([f for f in filas if f["por_dias"]], key=lambda f: f["nombre"])
    return {"fecha": dia.isoformat(), "hora_local": ahora_en(user.sede).strftime("%H:%M"),
            "qr_activo": bool(user.sede and user.sede.caseta_qr), "por_horas": por_horas, "por_dias": por_dias}


VENTANA_PROXIMOS = timedelta(hours=48)


def hora_movimiento(p: Permiso) -> time:
    """Hora a la que caseta ve el movimiento: la entrada en una llegada tarde; la salida en los demás."""
    return p.hora_fin if p.tipo == TIPO_RETARDO else p.hora_inicio


def permisos_proximos(db: Session, user: Usuario) -> list[tuple[date, Permiso]]:
    """Permisos por horas validados de hoy y de las próximas 48 horas, por día y hora del movimiento.

    Hoy aparecen todos; pasado mañana solo los que caen dentro de las 48 horas desde ahora."""
    ahora_local = ahora_en(user.sede).replace(tzinfo=None, second=0, microsecond=0)
    hoy, limite = ahora_local.date(), ahora_local + VENTANA_PROXIMOS
    usuarios = select(Usuario.id).where(Usuario.sede_id.in_([x for x in _sedes(db, user) if x is not None] or [-1]))
    q = select(Permiso).where(Permiso.estado == VALIDADO, Permiso.tipo.not_in((SALIDA_EQUIPO, PERMUTA)), Permiso.usuario_id.in_(usuarios), Permiso.fecha <= limite.date(),
                              func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= hoy)
    res = []
    for p in db.scalars(q):
        if tipos_permiso.por_dias(db, p.usuario.sede_id, p.tipo):
            continue
        d, fin = max(p.fecha, hoy), min(p.fecha_fin or p.fecha, limite.date())
        while d <= fin:
            if d == hoy or datetime.combine(d, hora_movimiento(p)) <= limite:
                res.append((d, p))
            d += timedelta(days=1)
    res.sort(key=lambda x: (x[0], hora_movimiento(x[1]), x[1].usuario.nombre))
    return res


@router.get("/proximos")
def proximos(db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Permisos por horas validados de hoy y de las próximas 48 horas (sin permisos pasados ni de días completos)."""
    hoy = ahora_en(user.sede).date()
    por_dia: dict[date, list[dict]] = {}
    for d, p in permisos_proximos(db, user):
        por_dia.setdefault(d, []).append(_fila(db, p))
    return {"hoy": hoy.isoformat(), "dias": [{"fecha": d.isoformat(), "es_hoy": d == hoy, "permisos": f}
                                             for d, f in sorted(por_dia.items())]}


@router.get("/mes")
def mes(anio: int, mes: int, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Permisos validados de un mes en la sede, agrupados por día (los de varios días aparecen en cada día)."""
    if not 1 <= mes <= 12 or not 2000 <= anio <= 2100:
        raise HTTPException(422, "Mes no válido")
    desde, hasta = date(anio, mes, 1), date(anio, mes, monthrange(anio, mes)[1])
    usuarios = select(Usuario.id).where(Usuario.sede_id.in_([x for x in _sedes(db, user) if x is not None] or [-1]))
    q = select(Permiso).where(Permiso.estado == VALIDADO, Permiso.tipo.not_in((SALIDA_EQUIPO, PERMUTA)), Permiso.usuario_id.in_(usuarios), Permiso.fecha <= hasta,
                              func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= desde)
    por_dia: dict[date, list[dict]] = {}
    for p in db.scalars(q):
        fila = _fila(db, p)
        d, fin = max(p.fecha, desde), min(p.fecha_fin or p.fecha, hasta)
        while d <= fin:
            por_dia.setdefault(d, []).append(fila)
            d += timedelta(days=1)
    dias = [{"fecha": d.isoformat(),
             "permisos": sorted(f, key=lambda x: (x["por_dias"], (x["hora_fin"] if x["tipo"] == TIPO_RETARDO else x["hora_inicio"]) or "",
                                                  x["nombre"]))}
            for d, f in sorted(por_dia.items())]
    return {"anio": anio, "mes": mes, "hoy": ahora_en(user.sede).date().isoformat(), "dias": dias,
            "total": sum(len(d["permisos"]) for d in dias)}


@router.get("/empleados")
def empleados(q: str | None = None, con_permisos: bool = False, limite: int = 30, usuario_id: int | None = None, db: Session = Depends(get_db),
              user: Usuario = Depends(require_caseta)):
    """Buscador de empleados de la sede (sin acentos, por palabras, nombre/nómina/puesto/departamento/correo).

    Incluye su horario de entrada de hoy y su jefe. Con `con_permisos` agrega sus permisos del día (validados y
    pendientes) para la pestaña "Permisos de hoy"; ahí también puede buscarse uno mismo."""
    dia = ahora_en(user.sede).date()
    res = []
    if usuario_id:  # una persona ya identificada (p. ej. por su QR)
        u = db.get(Usuario, usuario_id)
        lista = [u] if u and u.activo and u.sede_id in _sedes(db, user) else []
    else:  # caseta solo busca por nombre: no debe poder relacionar nómina, puesto o correo con una persona
        lista = buscar_usuarios(db, _sedes(db, user), q, excluir_id=None if con_permisos else user.id,
                                limite=max(limite, 1) * 2, solo_nombre=user.rol == ROL_CASETA)
    for u in lista:
        if u.rol in ROLES_SIN_VACACIONES:  # médico y caseta no tienen permisos en el sistema
            continue
        h = horarios.horario_de(u.turno, dia)
        fila = {**_persona(u), "id": u.id, "entrada_hoy": h["entrada"].strftime("%H:%M") if h else None,
                "salida_hoy": h["salida"].strftime("%H:%M") if h else None,
                "jefe_nombre": u.jefe.nombre if u.jefe else (", ".join(nombres_jefes_de_grupo(db, u)) or None)}
        if con_permisos:
            q_p = select(Permiso).where(Permiso.usuario_id == u.id, Permiso.estado.in_((SOLICITADO, VALIDADO)), Permiso.tipo != PERMUTA,
                                        Permiso.fecha <= dia, func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= dia)
            fila["permisos_hoy"] = [_fila(db, p) for p in db.scalars(q_p.order_by(Permiso.hora_inicio))]
        res.append(fila)
        if len(res) >= limite:
            break
    return res


class RetardoIn(BaseModel):
    usuario_id: int
    hora_llegada: time | None = None   # sin hora: se toma la hora actual del servidor (la app no deja cambiarla)
    motivo: str | None = Field(None, max_length=500)
    enviar_gh: bool = False    # el jefe inmediato no está en planta: lo valida GH
    aprobador_id: int | None = None   # otro aprobador elegido por caseta (de la lista de /caseta/aprobadores)


class AprobadorIn(BaseModel):
    aprobador_id: int


def _jefe_directo(db: Session, emp: Usuario) -> Usuario | None:
    jefe = emp.jefe if emp.jefe and emp.jefe.activo and emp.jefe_id != emp.id else None
    if jefe is None:  # sin jefe directo: el primer jefe activo de su área o grupo de planta
        from ..services import jefes_de_grupo
        jefe = next((j for i in jefes_de_grupo(db, emp) if (j := db.get(Usuario, i)) and j.activo), None)
    return jefe


def aprobadores_retardo(db: Session, emp: Usuario) -> list[tuple[Usuario, str]]:
    """Quién puede autorizar el ingreso por retardo si no está su jefe directo: los jefes de su sede (jefes de alguien,
    de grupo o de área) y GH. Primero su jefe directo, luego los demás jefes y al final GH."""
    from ..models import AreaGrupoJefe, GrupoJefe, SubgrupoJefe
    ids = set(db.scalars(select(Usuario.jefe_id).where(Usuario.activo.is_(True), Usuario.jefe_id.is_not(None),
                                                     Usuario.sede_id == emp.sede_id)))
    for t in (GrupoJefe, SubgrupoJefe, AreaGrupoJefe):
        ids |= set(db.scalars(select(t.usuario_id)))
    directo = _jefe_directo(db, emp)
    gh = [u for u in gh_de_sede(db, emp.sede_id) if u.id != emp.id]
    jefes = [u for u in db.scalars(select(Usuario).where(Usuario.id.in_(ids or {-1}), Usuario.activo.is_(True),
                                                         Usuario.sede_id == emp.sede_id).order_by(Usuario.nombre))
             if u.id != emp.id and (directo is None or u.id != directo.id) and u not in gh
             and u.rol not in ROLES_SIN_VACACIONES]
    salida = [(directo, "Jefe directo")] if directo else []
    return salida + [(u, "Jefe") for u in jefes] + [(u, "GH") for u in gh if not directo or u.id != directo.id]


def _aprobador_elegido(db: Session, emp: Usuario, aprobador_id: int) -> tuple[Usuario, bool]:
    for u, etiqueta in aprobadores_retardo(db, emp):
        if u.id == aprobador_id:
            return u, etiqueta == "GH"
    raise HTTPException(422, "Esa persona no puede autorizar el ingreso de este empleado.")


def _correo_de(u: Usuario | None) -> str | None:
    return (u.email or u.email_personal) if u else None


def mensaje_retardo(p: Permiso) -> tuple[str, str, str]:
    u = p.usuario
    destino = "GH" if p.aprobador_id is None else "tu autorización"
    asunto = f"[SIP-O] Acceso a planta por retardo · {u.nombre} · {p.fecha:%d/%m/%Y} {p.hora_fin:%H:%M}"
    filas = [("Empleado", u.nombre), ("No. de nómina", u.numero_empleado), ("Departamento", u.departamento or ""),
             ("Fecha", f"{p.fecha:%d/%m/%Y}"), ("Hora de entrada", f"{p.hora_inicio:%H:%M}"),
             ("Hora de llegada", f"{p.hora_fin:%H:%M} ({p.horas:g} h de retardo)"), ("Motivo", p.motivo or ""),
             ("Registró en caseta", p.registrado_por.nombre if p.registrado_por else "")]
    nota = (f"La persona está en caseta esperando acceso a planta. Queda como permiso de llegada tarde pendiente de {destino}: "
            "autorízalo o recházalo en Teams o en SIP-O → Por aprobar → Permisos. Caseta ve tu respuesta al momento. "
            "Si niegas el acceso debes indicar el motivo: en SIP-O se pide al negar; si lo niegas en Teams, "
            "SIP-O te pedirá capturarlo después.")
    html_ = correo._plantilla("ACCESO A PLANTA POR RETARDO", "#a35d00", filas, nota, encabezado="SIP-O · CASETA")
    texto = "ACCESO A PLANTA POR RETARDO\n\n" + "\n".join(f"{k}: {v}" for k, v in filas if v) + f"\n\n{nota}\n"
    return asunto, html_, texto


def destinatarios_retardo(db: Session, p: Permiso) -> list[str]:
    personas = [p.aprobador] if p.aprobador is not None else gh_de_sede(db, p.usuario.sede_id)
    return list(dict.fromkeys(c for c in (_correo_de(x) for x in personas) if c))


def notificar_retardo(permiso_id: int):
    """Avisa por correo al jefe inmediato (o a GH) que hay un retardo por validar."""
    with SessionLocal() as db:
        p = db.get(Permiso, permiso_id)
        if not p or p.estado != SOLICITADO:
            return
        dest = destinatarios_retardo(db, p)
        if not dest:
            return
        sede = p.usuario.sede
        asunto, html_, texto = mensaje_retardo(p)
        notif = NotificacionCorreo(fecha=ahora(), evento="retardo_registrado", permiso_id=p.id,
                                   sede_id=sede.id if sede else None, destinatarios=", ".join(dest), asunto=asunto[:255])
        db.add(notif)
        db.commit()
        correo._registrar_y_enviar(db, notif, correo.config_sede(db, sede), html_, texto)


def pedir_motivo_rechazo(permiso_id: int):
    """Acceso negado en Teams sin comentario: pide a quien lo negó que capture el motivo en SIP-O."""
    with SessionLocal() as db:
        p = db.get(Permiso, permiso_id)
        if not p or not p.motivo_rechazo_pendiente:
            return
        dest = [c for c in (_correo_de(p.revisado_por),) if c]
        if not dest:
            return
        u, sede = p.usuario, p.usuario.sede
        asunto = f"[SIP-O] Falta el motivo: negaste el acceso a planta de {u.nombre} · {p.fecha:%d/%m/%Y}"
        filas = [("Empleado", u.nombre), ("No. de nómina", u.numero_empleado), ("Fecha", f"{p.fecha:%d/%m/%Y}"),
                 ("Hora de llegada", f"{p.hora_fin:%H:%M}"), ("Respuesta", "Acceso denegado en Teams")]
        nota = ("Negaste el acceso sin indicar el motivo y Teams no permite escribirlo. Captúralo en "
                "SIP-O → Por aprobar → Permisos → «Agregar motivo». Caseta y GH lo verán ahí.")
        html_ = correo._plantilla("FALTA EL MOTIVO DEL ACCESO DENEGADO", "#b42318", filas, nota, encabezado="SIP-O · CASETA")
        texto = "FALTA EL MOTIVO DEL ACCESO DENEGADO\n\n" + "\n".join(f"{k}: {v}" for k, v in filas if v) + f"\n\n{nota}\n"
        notif = NotificacionCorreo(fecha=ahora(), evento="acceso_negado_sin_motivo", permiso_id=p.id,
                                   sede_id=sede.id if sede else None, destinatarios=", ".join(dest), asunto=asunto[:255])
        db.add(notif)
        db.commit()
        correo._registrar_y_enviar(db, notif, correo.config_sede(db, sede), html_, texto)


@router.post("/retardos", status_code=201)
def registrar_retardo(data: RetardoIn, tareas: BackgroundTasks, db: Session = Depends(get_db),
                      user: Usuario = Depends(require_caseta)):
    emp = db.get(Usuario, data.usuario_id)
    if not emp or not emp.activo or emp.sede_id not in _sedes(db, user):
        raise HTTPException(404, "Empleado no encontrado en tu sede.")
    if emp.id == user.id:
        raise HTTPException(422, "No puedes registrar tu propio retardo.")
    if emp.rol in ROLES_SIN_VACACIONES:
        raise HTTPException(422, "Al médico de planta y al personal de caseta no se les registran retardos en el sistema.")
    dia = ahora_en(emp.sede).date()
    h = horarios.horario_de(emp.turno, dia)
    if not h:
        raise HTTPException(422, f"{emp.nombre} no tiene turno asignado: no se puede calcular el retardo. Pide a GH que le asigne uno.")
    entrada = h["entrada"]
    if data.hora_llegada is None:
        data.hora_llegada = ahora_en(emp.sede).time().replace(second=0, microsecond=0, tzinfo=None)
    if data.hora_llegada <= entrada:
        raise HTTPException(422, f"La hora de llegada ({data.hora_llegada:%H:%M}) no es posterior a su entrada de hoy ({entrada:%H:%M}).")
    duplicado = db.scalar(select(Permiso.id).where(
        Permiso.usuario_id == emp.id, Permiso.tipo == TIPO_RETARDO, Permiso.fecha == dia,
        Permiso.estado.in_(ESTADOS_ACTIVOS)).limit(1))
    if duplicado:
        raise HTTPException(409, f"{emp.nombre} ya tiene un permiso de llegada tarde hoy.")
    if data.aprobador_id:
        aprobador, a_gh = _aprobador_elegido(db, emp, data.aprobador_id)
    else:
        jefe = _jefe_directo(db, emp)
        a_gh = data.enviar_gh or jefe is None
        aprobador = _gh_aprobador(db, emp) if a_gh else jefe
    motivo = (data.motivo or "").strip()
    texto = (f"Acceso a planta por retardo (llegó {data.hora_llegada:%H:%M}, entrada {entrada:%H:%M}). "
             f"Registrado en caseta por {user.nombre}." + (f" Motivo: {motivo}" if motivo else ""))
    p = Permiso(usuario_id=emp.id, tipo=TIPO_RETARDO, fecha=dia, hora_inicio=entrada, hora_fin=data.hora_llegada,
                horas=reglas.horas_permiso(entrada, data.hora_llegada), motivo=texto, departamento=emp.departamento,
                aprobador_id=aprobador.id if aprobador else None, estado=SOLICITADO, registrado_por_id=user.id)
    db.add(p)
    db.flush()
    auditar(db, "retardo_registrado", usuario_id=emp.id, actor_id=user.id,
            detalle=f"permiso {p.id} · {dia:%d/%m/%Y} entrada {entrada:%H:%M} llegada {data.hora_llegada:%H:%M}"
                    f" · {'GH' if a_gh else 'jefe'} {aprobador.nombre if aprobador else ''}".rstrip())
    db.commit()
    tareas.add_task(notificar_retardo, p.id)
    return _fila(db, p)


def _gh_aprobador(db: Session, emp: Usuario) -> Usuario | None:
    """GH de la sede que recibe el retardo (en la app y en Teams) cuando no hay jefe o no está en planta."""
    candidatos = [u for u in gh_de_sede(db, emp.sede_id) if _correo_de(u) and u.id != emp.id]
    candidatos.sort(key=lambda u: (u.rol != ROL_ADMIN, u.nombre))
    return candidatos[0] if candidatos else None


_ultima_revision = [0.0]
_candado_revision = threading.Lock()


def _revisar_teams_pronto():
    """Lee las decisiones de Teams al momento (como máximo cada 15 s) para que caseta vea la respuesta del jefe."""
    if _reloj.monotonic() - _ultima_revision[0] < 15 or not _candado_revision.acquire(blocking=False):
        return
    try:
        _ultima_revision[0] = _reloj.monotonic()
        from .. import sharepoint
        sharepoint.revisar_decisiones()
    except Exception:  # noqa: BLE001 - nunca debe impedir mostrar la lista
        import logging
        logging.getLogger("sip.caseta").warning("No se pudieron revisar las decisiones de Teams", exc_info=True)
    finally:
        _candado_revision.release()


@router.get("/retardos")
def retardos(fecha: date | None = None, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Retardos registrados en caseta en el día, con su estado (esperando, autorizado o denegado)."""
    dia = fecha or ahora_en(user.sede).date()
    esperando = db.scalar(select(func.count(Permiso.id)).where(Permiso.registrado_por_id.is_not(None), Permiso.fecha == dia,
                                                                 Permiso.estado == SOLICITADO)) or 0
    if esperando:
        _revisar_teams_pronto()
        db.expire_all()
    usuarios = select(Usuario.id).where(Usuario.sede_id.in_([x for x in _sedes(db, user) if x is not None] or [-1]))
    q = (select(Permiso).where(Permiso.registrado_por_id.is_not(None), Permiso.fecha == dia, Permiso.usuario_id.in_(usuarios))
         .order_by(Permiso.hora_fin.desc()))
    return [_fila(db, p) for p in db.scalars(q)]


class SalidaTardeIn(BaseModel):
    usuario_id: int
    hora_salida: time | None = None   # sin hora: la hora actual de la sede (la app no deja cambiarla)
    motivo: str | None = Field(None, max_length=500)


def _fila_salida(s: SalidaTarde) -> dict:
    return {**_persona(s.usuario), "id": s.id, "fecha": s.fecha.isoformat(), "hora_turno": s.hora_turno.strftime("%H:%M"),
            "hora_salida": s.hora_salida.strftime("%H:%M"), "minutos": s.minutos, "motivo": s.motivo,
            "registrado_por": s.registrado_por.nombre if s.registrado_por else None}


def fin_de_turno(emp: Usuario, momento: datetime, turno_en=None) -> tuple[date, datetime] | None:
    """Día y hora de salida del turno que acaba de terminar (el de hoy o, si cruza la medianoche, el de ayer).
    `turno_en(fecha)`: el turno que tenía cada día (el de ayer puede ser otro si su grupo cambió de turno)."""
    mejor = None
    for d in (momento.date(), momento.date() - timedelta(days=1)):
        h = horarios.horario_de(turno_en(d) if turno_en else emp.turno, d)
        if not h:
            continue
        fin = datetime.combine(d, h["salida"])
        if h["salida"] <= h["entrada"]:
            fin += timedelta(days=1)
        if fin < momento and momento - fin <= timedelta(hours=12) and (mejor is None or fin > mejor[1]):
            mejor = (d, fin)
    return mejor


@router.post("/salidas-tarde", status_code=201)
def registrar_salida_tarde(data: SalidaTardeIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Caseta registra que el empleado sale después de su horario. Solo queda el registro: no se aprueba ni se avisa."""
    emp = db.get(Usuario, data.usuario_id)
    if not emp or not emp.activo or emp.sede_id not in _sedes(db, user):
        raise HTTPException(404, "Empleado no encontrado en tu sede.")
    if emp.id == user.id:
        raise HTTPException(422, "No puedes registrar tu propia salida tarde.")
    if emp.rol in ROLES_SIN_VACACIONES:
        raise HTTPException(422, "Al médico de planta y al personal de caseta no se les registran salidas tarde.")
    if not emp.turno:
        raise HTTPException(422, f"{emp.nombre} no tiene turno asignado: no se puede calcular la salida tarde. Pide a GH que le asigne uno.")
    momento = ahora_en(emp.sede).replace(second=0, microsecond=0, tzinfo=None)
    if data.hora_salida is not None:
        momento = datetime.combine(momento.date(), data.hora_salida.replace(second=0, microsecond=0, tzinfo=None))
    turno = fin_de_turno(emp, momento, asistencia.turno_del_dia(db, emp))
    if not turno:
        h = horarios.horario_de(emp.turno, momento.date())
        raise HTTPException(422, f"No es salida tarde: su salida de hoy es a las {h['salida']:%H:%M}." if h else
                            f"{emp.nombre} no tiene horario hoy.")
    dia, fin = turno
    previa = db.scalar(select(SalidaTarde).where(SalidaTarde.usuario_id == emp.id, SalidaTarde.fecha == dia,
                                                 SalidaTarde.cancelado.is_(False)).limit(1))
    if previa:
        raise HTTPException(409, f"{emp.nombre} ya tiene registrada su salida tarde de ese día ({previa.hora_salida:%H:%M}).")
    minutos = int((momento - fin).total_seconds() // 60)
    s = SalidaTarde(sede_id=emp.sede_id, usuario_id=emp.id, fecha=dia, hora_turno=fin.time(), hora_salida=momento.time(),
                    minutos=minutos, motivo=(data.motivo or "").strip() or None, registrado_por_id=user.id)
    db.add(s)
    db.flush()
    auditar(db, "salida_tarde_registrada", usuario_id=emp.id, actor_id=user.id,
            detalle=f"salida tarde {s.id} · {dia:%d/%m/%Y} salida {fin:%H:%M} salió {momento:%H:%M} ({minutos} min)")
    db.commit()
    return _fila_salida(s)


@router.get("/salidas-tarde")
def salidas_tarde(fecha: date | None = None, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Salidas tarde registradas en caseta en el día (incluye las del turno de ayer que terminó de madrugada)."""
    dia = fecha or ahora_en(user.sede).date()
    sedes = [x for x in _sedes(db, user) if x is not None] or [-1]
    q = (select(SalidaTarde).join(Usuario, Usuario.id == SalidaTarde.usuario_id)
         .where(SalidaTarde.cancelado.is_(False), SalidaTarde.fecha.in_((dia, dia - timedelta(days=1))),
                Usuario.sede_id.in_(sedes))
         .order_by(SalidaTarde.creado.desc(), SalidaTarde.id.desc()))
    return [_fila_salida(s) for s in db.scalars(q)
            if s.fecha == dia or (s.hora_salida < s.hora_turno)]  # de ayer, solo si salió ya de madrugada


@router.post("/salidas-tarde/{sid}/cancelar")
def cancelar_salida_tarde(sid: int, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Caseta corrige una salida tarde mal registrada."""
    s = db.get(SalidaTarde, sid)
    if not s or s.cancelado or s.usuario.sede_id not in _sedes(db, user):
        raise HTTPException(404, "Salida tarde no encontrada")
    s.cancelado = True
    auditar(db, "salida_tarde_cancelada", usuario_id=s.usuario_id, actor_id=user.id, detalle=f"salida tarde {s.id}")
    db.commit()
    return _fila_salida(s)


@router.get("/aprobadores")
def aprobadores(usuario_id: int, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """A quién se le puede pedir el ingreso por retardo de esta persona (si no está su jefe directo)."""
    emp = db.get(Usuario, usuario_id)
    if not emp or emp.sede_id not in _sedes(db, user):
        raise HTTPException(404, "Empleado no encontrado en tu sede.")
    return [{"id": u.id, "nombre": u.nombre, "puesto": u.puesto, "etiqueta": e, "con_correo": bool(_correo_de(u))}
            for u, e in aprobadores_retardo(db, emp)]


@router.post("/retardos/{pid}/aprobador")
def cambiar_aprobador(pid: int, data: AprobadorIn, tareas: BackgroundTasks, db: Session = Depends(get_db),
                      user: Usuario = Depends(require_caseta)):
    """No está su jefe directo: caseta pide el ingreso a otra persona. Se le avisa (correo y Teams) y la tarjeta de
    Teams anterior deja de servir."""
    from ..aprobacion_flujo import _tipo_de, canal_activo
    from ..models import SolicitudAprobacion
    import secrets
    p = db.get(Permiso, pid)
    if not p or p.registrado_por_id is None or p.usuario.sede_id not in _sedes(db, user):
        raise HTTPException(404, "Retardo no encontrado")
    if p.estado != SOLICITADO:
        raise HTTPException(400, "Solo se cambia el aprobador de un ingreso que sigue esperando autorización.")
    nuevo, _ = _aprobador_elegido(db, p.usuario, data.aprobador_id)
    if nuevo.id == p.aprobador_id:
        return _fila(db, p)
    anterior = p.aprobador.nombre if p.aprobador else "GH"
    p.aprobador = nuevo
    tipo = _tipo_de(p)
    s = db.scalar(select(SolicitudAprobacion).where(SolicitudAprobacion.tipo == tipo, SolicitudAprobacion.registro_id == p.id))
    if s is not None and canal_activo(db, p.usuario.sede_id, tipo):
        s.token, s.estado, s.intentos = secrets.token_urlsafe(24), "pendiente", 0
        s.error = s.decision_nota = s.enviado = s.resuelto = None
        db.info["aprobacion_cola"] = True
    auditar(db, "retardo_aprobador_cambiado", usuario_id=p.usuario_id, actor_id=user.id,
            detalle=f"permiso {p.id} · de {anterior} a {nuevo.nombre}")
    db.commit()
    tareas.add_task(notificar_retardo, p.id)
    return _fila(db, p)


@router.post("/retardos/{pid}/cancelar")
def cancelar_retardo(pid: int, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Caseta corrige un retardo mal registrado mientras sigue pendiente."""
    p = db.get(Permiso, pid)
    if not p or p.registrado_por_id is None or p.usuario.sede_id not in _sedes(db, user):
        raise HTTPException(404, "Retardo no encontrado")
    if p.estado != SOLICITADO:
        raise HTTPException(400, "Solo se cancelan retardos pendientes; uno ya revisado lo cancela el jefe o GH.")
    p.estado = CANCELADO
    auditar(db, "retardo_cancelado", usuario_id=p.usuario_id, actor_id=user.id, detalle=f"permiso {p.id}")
    db.commit()
    return _fila(db, p)

