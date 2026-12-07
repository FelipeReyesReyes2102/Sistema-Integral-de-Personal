from calendar import monthrange
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import reglas
from .. import tipos_permiso
from ..database import get_db
from ..models import (
    ESTADOS_ACTIVOS, PERMISO_HOME_OFFICE, RECHAZADO, ROL_ADMIN, ROL_MEDICO, SOLICITADO, TIPOS_PERMISO, VALIDADO, ConsultaMedica, Festivo, Incapacidad, Permiso,
    SolicitudVacaciones, Usuario,
)
from ..models import ROLES_ADMIN, es_admin, es_medico  # noqa: F401
from ..security import get_current_user, require_admin, require_jefe
from ..sedes import Alcance, admin_permite, alcance
from ..services import ciclo_de, consulta_festivos, del_grupo, empleado_visible, festivos_de

router = APIRouter(prefix="/api", tags=["calendario y resumen"])


def _dias_vacaciones(db: Session, u: Usuario, desde: date, hasta: date) -> dict[str, dict]:
    """Días laborales cubiertos por solicitudes activas -> {fecha: {estado, id}}."""
    ciclo = ciclo_de(u)
    fest = festivos_de(db, u, desde - timedelta(days=60), hasta + timedelta(days=60))
    res: dict[str, dict] = {}
    q = select(SolicitudVacaciones).where(
        SolicitudVacaciones.usuario_id == u.id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS),
        SolicitudVacaciones.fecha_inicio <= hasta, SolicitudVacaciones.fecha_fin >= desde,
    )
    for s in db.scalars(q):
        for d in reglas.dias_laborales(max(s.fecha_inicio, desde), min(s.fecha_fin, hasta), ciclo, fest):
            res[d.isoformat()] = {"estado": s.estado, "id": s.id}
    return res


def _permisos_por_dia(db: Session, u: Usuario, desde: date, hasta: date) -> list[dict]:
    """Permisos activos; el home office se expande a cada día laboral de su rango."""
    ciclo = ciclo_de(u)
    fest = festivos_de(db, u, desde, hasta)
    res = []
    q = select(Permiso).where(
        Permiso.usuario_id == u.id, Permiso.estado.in_(ESTADOS_ACTIVOS),
        Permiso.fecha <= hasta, func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= desde)
    for p in db.scalars(q):
        base = {"tipo": p.tipo, "estado": p.estado, "id": p.id, "tipo_nombre": tipos_permiso.nombre(db, u.sede_id, p.tipo),
                "cat": tipos_permiso.categoria(p.tipo),
                "hora_inicio": p.hora_inicio.strftime("%H:%M"), "hora_fin": p.hora_fin.strftime("%H:%M")}
        if tipos_permiso.por_dias(db, u.sede_id, p.tipo):
            for d in reglas.dias_laborales(max(p.fecha, desde), min(p.fecha_fin or p.fecha, hasta), ciclo, fest):
                res.append({**base, "fecha": d.isoformat()})
        elif desde <= p.fecha <= hasta:
            res.append({**base, "fecha": p.fecha.isoformat()})
    return res


def _consultas(db: Session, u: Usuario, desde: date, hasta: date, con_detalle: bool) -> list[dict]:
    q = select(ConsultaMedica).where(ConsultaMedica.paciente_id == u.id, ConsultaMedica.fecha >= desde,
                                     ConsultaMedica.fecha <= hasta)
    return [{"fecha": c.fecha.isoformat(), "id": c.id if con_detalle else None,
             "hora_inicio": c.hora_inicio.strftime("%H:%M"),
             "hora_fin": c.hora_fin.strftime("%H:%M") if c.hora_fin else None} for c in db.scalars(q)]


def _incapacidades(db: Session, u: Usuario, desde: date, hasta: date) -> list[dict]:
    """Un evento por día de cada incapacidad pendiente o validada."""
    q = select(Incapacidad).where(Incapacidad.usuario_id == u.id, Incapacidad.estado.in_((SOLICITADO, VALIDADO)),
                                  Incapacidad.fecha_inicio <= hasta, Incapacidad.fecha_fin >= desde)
    res = []
    for i in db.scalars(q):
        d = max(i.fecha_inicio, desde)
        while d <= min(i.fecha_fin, hasta):
            res.append({"fecha": d.isoformat(), "id": i.id, "estado": i.estado})
            d += timedelta(days=1)
    return res


def _fecha_en(anio: int, d: date) -> date:
    return date(anio, d.month, 28 if (d.month, d.day) == (2, 29) and monthrange(anio, 2)[1] == 28 else d.day)


def _cumpleanos(db: Session, anio: int, yo: Usuario, con_cumpleanos: bool) -> list[dict]:
    """Cumpleaños y aniversarios en la empresa del personal activo de mi sede. Los míos siempre se ven; los de los
    demás, según mis preferencias (puedo ocultarlos de mi calendario). Del cumpleaños solo día y mes: nunca el año
    de nacimiento ni la edad."""
    res = []
    if con_cumpleanos and yo.fecha_nacimiento:
        res.append({"fecha": _fecha_en(anio, yo.fecha_nacimiento).isoformat(), "tipo": "cumpleanos", "nombre": yo.nombre,
                    "usuario_id": yo.id, "tiene_foto": yo.foto_tipo is not None, "puesto": yo.puesto, "propio": True})
    if not (yo.ver_cumpleanos or yo.ver_aniversarios):
        return res
    personas = db.scalars(select(Usuario).where(Usuario.activo.is_(True), Usuario.sede_id == yo.sede_id, Usuario.id != yo.id))
    for u in personas:
        base = {"nombre": u.nombre, "usuario_id": u.id, "tiene_foto": u.foto_tipo is not None, "puesto": u.puesto, "propio": False}
        if con_cumpleanos and yo.ver_cumpleanos and u.fecha_nacimiento:
            res.append({**base, "fecha": _fecha_en(anio, u.fecha_nacimiento).isoformat(), "tipo": "cumpleanos"})
        if yo.ver_aniversarios and u.fecha_ingreso and u.fecha_ingreso.year < anio:
            res.append({**base, "fecha": _fecha_en(anio, u.fecha_ingreso).isoformat(), "tipo": "aniversario",
                        "anios": anio - u.fecha_ingreso.year})
    return sorted(res, key=lambda c: (c["fecha"], c["nombre"]))


def _calendario_de_personas(db: Session, user: Usuario, anio: int, miembros: list[Usuario], jefe: int | None = None,
                            con_salud: bool = False, detalle_clinico: bool = False) -> dict:
    """Calendario del año de varias personas para verlas en el mismo calendario de «Mis vacaciones»: vacaciones,
    permisos y home office (y con `con_salud`, consultas e incapacidades), su cumpleaños (solo día y mes) y su
    aniversario, sus días de descanso según su turno y los festivos de su sede. Los descansos y festivos generales
    son los de quien consulta."""
    desde, hasta = date(anio, 1, 1), date(anio, 12, 31)
    ciclo = ciclo_de(user)
    no_laborables, d = [], desde
    while d <= hasta:
        if not ciclo.es_laboral(d):
            no_laborables.append(d.isoformat())
        d += timedelta(days=1)
    personas, vacaciones, permisos, consultas, incapacidades, cumpleanos = [], [], [], [], [], []
    con_cumpleanos = user.sede is None or user.sede.modulo_cumpleanos
    festivos_sede: dict[int | None, list[dict]] = {}
    for u in miembros:
        # Su cumpleaños (solo día y mes, nunca el año ni la edad) y su aniversario en la empresa
        if con_cumpleanos and u.fecha_nacimiento:
            cumpleanos.append({"fecha": _fecha_en(anio, u.fecha_nacimiento).isoformat(), "tipo": "cumpleanos",
                               "usuario_id": u.id, "nombre": u.nombre})
        if u.fecha_ingreso and u.fecha_ingreso.year < anio:
            cumpleanos.append({"fecha": _fecha_en(anio, u.fecha_ingreso).isoformat(), "tipo": "aniversario",
                               "usuario_id": u.id, "nombre": u.nombre, "anios": anio - u.fecha_ingreso.year})
        # Sus días de descanso (cada quien con su turno o ciclo) y los festivos de su sede
        ciclo_u, descansos, d = ciclo_de(u), [], desde
        while d <= hasta:
            if not ciclo_u.es_laboral(d):
                descansos.append(d.isoformat())
            d += timedelta(days=1)
        if u.sede_id not in festivos_sede:
            festivos_sede[u.sede_id] = [{"fecha": f.fecha.isoformat(), "nombre": f.nombre}
                                        for f in db.scalars(consulta_festivos(u, desde, hasta))]
        personas.append({"id": u.id, "nombre": u.nombre, "tiene_foto": u.foto_tipo is not None, "puesto": u.puesto,
                         "rol": u.rol, "grupo": u.grupo.nombre if u.grupo else None,
                         "no_laborables": descansos, "festivos": festivos_sede[u.sede_id], "es_jefe": u.id == jefe})
        for f, v in _dias_vacaciones(db, u, desde, hasta).items():
            vacaciones.append({"fecha": f, "usuario_id": u.id, **v})
        for pm in _permisos_por_dia(db, u, desde, hasta):
            permisos.append({**pm, "usuario_id": u.id})
        if con_salud:
            for c in _consultas(db, u, desde, hasta, detalle_clinico):  # el jefe solo ve que hubo consulta y su horario
                consultas.append({**c, "usuario_id": u.id})
            for inc in _incapacidades(db, u, desde, hasta):
                incapacidades.append({**inc, "usuario_id": u.id})
    return {
        "anio": anio,
        "festivos": [{"fecha": f.fecha.isoformat(), "nombre": f.nombre} for f in db.scalars(consulta_festivos(user, desde, hasta))],
        "no_laborables": no_laborables,
        "personas": personas,
        "vacaciones": vacaciones,
        "permisos": permisos,
        "consultas": consultas,
        "incapacidades": incapacidades,
        "cumpleanos": cumpleanos,
    }


@router.get("/calendario/mi-equipo")
def calendario_mi_equipo(anio: int, jefe_id: int | None = None, db: Session = Depends(get_db),
                         user: Usuario = Depends(require_jefe)):
    """Todo mi equipo en el calendario de «Mis vacaciones»: el jefe primero, con sus propios días, y su personal."""
    jefe = user.id
    if jefe_id and es_admin(user) and (j := db.get(Usuario, jefe_id)) and admin_permite(user, j.sede_id):
        jefe = jefe_id
    a_cargo = or_(Usuario.jefe_id == jefe, Usuario.id.in_(del_grupo(jefe)))
    miembros = [db.get(Usuario, jefe)] + [u for u in db.scalars(
        select(Usuario).where(a_cargo, Usuario.activo.is_(True)).order_by(Usuario.nombre)) if u.id != jefe]
    return _calendario_de_personas(db, user, anio, miembros, jefe=jefe)


@router.get("/calendario/general")
def calendario_general(anio: int, grupo_id: int | None = None, rol: str | None = None, q: str | None = None,
                       todos: bool = False,
                       db: Session = Depends(get_db), user: Usuario = Depends(require_jefe), alc: Alcance = Depends(alcance)):
    """Calendario general del año (mismo diseño que «Mis vacaciones»). Por omisión, el equipo de quien consulta (él
    primero); con `todos`, GH, Gerencia GH y el super administrador ven a todo el personal de sus sedes. Incluye
    consultas e incapacidades (sin detalle clínico salvo para GH)."""
    admin = es_admin(user)
    todos = todos and admin
    alcance_personal = alc.filtro(Usuario.sede_id) if todos else or_(Usuario.jefe_id == user.id, Usuario.id.in_(del_grupo(user.id)))
    stmt = select(Usuario).where(Usuario.activo.is_(True), alcance_personal).order_by(Usuario.nombre)
    if grupo_id:
        stmt = stmt.where(Usuario.grupo_id == grupo_id)
    if rol:
        stmt = stmt.where(Usuario.rol == rol)
    if q:
        stmt = stmt.where(Usuario.nombre.ilike(f"%{q.strip()}%"))
    miembros = list(db.scalars(stmt))
    jefe = None
    if not todos and not (grupo_id or rol or q):
        jefe = user.id  # el jefe va primero, como en «Todo mi equipo»
        miembros = [user] + [u for u in miembros if u.id != user.id]
    datos = _calendario_de_personas(db, user, anio, miembros, jefe=jefe, con_salud=True, detalle_clinico=admin)
    datos["solo_equipo"] = not todos
    return datos


@router.get("/calendario")
def calendario(anio: int, usuario_id: int | None = None, db: Session = Depends(get_db),
               user: Usuario = Depends(get_current_user)):
    u = empleado_visible(db, user, usuario_id)
    desde, hasta = date(anio, 1, 1), date(anio, 12, 31)
    ciclo = ciclo_de(u)
    cat = reglas.categoria(u.rol)
    festivos = db.scalars(consulta_festivos(u, desde, hasta)).all()
    no_laborables, d = [], desde
    while d <= hasta:
        if not ciclo.es_laboral(d):
            no_laborables.append(d.isoformat())
        d += timedelta(days=1)
    detalle_clinico = u.id == user.id or es_medico(user) or es_admin(user)  # el jefe solo ve que hubo consulta
    return {
        "anio": anio,
        "festivos": [{"fecha": f.fecha.isoformat(), "nombre": f.nombre} for f in festivos],
        "no_laborables": no_laborables,
        "vacaciones": _dias_vacaciones(db, u, desde, hasta),
        "permisos": _permisos_por_dia(db, u, desde, hasta),
        "consultas": _consultas(db, u, desde, hasta, detalle_clinico),
        "incapacidades": _incapacidades(db, u, desde, hasta),
        # Cumpleaños y aniversarios: solo en el calendario propio (en el de otra persona no se muestran)
        "cumpleanos": _cumpleanos(db, anio, u, u.sede is None or u.sede.modulo_cumpleanos) if u.id == user.id else [],
    }


@router.get("/calendario/equipo")
def calendario_equipo(anio: int, mes: int, grupo_id: int | None = None, rol: str | None = None, q: str | None = None,
                      db: Session = Depends(get_db), user: Usuario = Depends(require_jefe), alc: Alcance = Depends(alcance)):
    """Vista mensual del personal con todos sus eventos por día: vacaciones, permisos, home office, consultas e
    incapacidades (más festivos y descansos). GH y Gerencia GH ven a todo el personal de sus sedes; un jefe, solo a
    su equipo (su personal directo y los integrantes de los grupos o áreas donde es jefe)."""
    desde = date(anio, mes, 1)
    hasta = date(anio, mes, monthrange(anio, mes)[1])
    admin = es_admin(user)
    alcance_personal = alc.filtro(Usuario.sede_id) if admin else or_(Usuario.jefe_id == user.id, Usuario.id.in_(del_grupo(user.id)))
    stmt = select(Usuario).where(Usuario.activo.is_(True), alcance_personal).order_by(Usuario.nombre)
    if grupo_id:
        stmt = stmt.where(Usuario.grupo_id == grupo_id)
    if rol:
        stmt = stmt.where(Usuario.rol == rol)
    if q:
        stmt = stmt.where(Usuario.nombre.ilike(f"%{q.strip()}%"))
    empleados = []
    totales = {"vacaciones": 0, "permiso": 0, "home_office": 0, "consulta": 0, "incapacidad": 0}
    for u in db.scalars(stmt):
        ciclo = ciclo_de(u)
        fest = {f.fecha: f.nombre for f in db.scalars(consulta_festivos(u, desde, hasta))}
        dias: dict[str, dict] = {}
        d = desde
        while d <= hasta:
            base = "festivo" if d in fest else ("descanso" if not ciclo.es_laboral(d) else None)
            dias[d.isoformat()] = {"base": base, "festivo": fest.get(d), "eventos": []}
            d += timedelta(days=1)
        for f, v in _dias_vacaciones(db, u, desde, hasta).items():
            dias[f]["eventos"].append({"cat": "vacaciones", "estado": v["estado"], "id": v["id"]})
            totales["vacaciones"] += 1
        for p in _permisos_por_dia(db, u, desde, hasta):
            cat = p["cat"]
            dias[p["fecha"]]["eventos"].append({"cat": cat, "estado": p["estado"], "id": p["id"],
                                                 "hora_inicio": p["hora_inicio"], "hora_fin": p["hora_fin"]})
            totales["home_office" if cat == "home_office" else "permiso"] += 1
        for c in _consultas(db, u, desde, hasta, con_detalle=admin):  # el jefe ve solo que hubo consulta y su horario
            dias[c["fecha"]]["eventos"].append({"cat": "consulta", "estado": "registrada", "id": c["id"],
                                                 "hora_inicio": c["hora_inicio"], "hora_fin": c["hora_fin"]})
            totales["consulta"] += 1
        for i in _incapacidades(db, u, desde, hasta):
            dias[i["fecha"]]["eventos"].append({"cat": "incapacidad", "estado": i["estado"], "id": i["id"]})
            totales["incapacidad"] += 1
        empleados.append({
            "id": u.id, "nombre": u.nombre, "rol": u.rol, "numero_empleado": u.numero_empleado,
            "sede": u.sede.nombre if u.sede else None,
            "tiene_foto": u.foto_tipo is not None, "puesto": u.puesto,
            "grupo": u.grupo.nombre if u.grupo else None, "grupo_color": u.grupo.color if u.grupo else None,
            "turno": u.turno.nombre if u.turno else None, "dias": dias,
        })
    return {"anio": anio, "mes": mes, "total_dias": hasta.day, "empleados": empleados, "totales": totales,
            "solo_equipo": not admin}


@router.get("/resumen/permisos")
def resumen_permisos(anio: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Horas solicitadas / validadas por tipo de permiso (tarjeta "Mis ausencias")."""
    anio = anio or date.today().year
    rows = db.execute(
        select(Permiso.tipo, Permiso.estado, func.coalesce(func.sum(Permiso.horas), 0), func.count(Permiso.id))
        .where(Permiso.usuario_id == user.id, Permiso.fecha >= date(anio, 1, 1), Permiso.fecha <= date(anio, 12, 31))
        .group_by(Permiso.tipo, Permiso.estado)
    ).all()
    por_tipo = {t: {"borrador": 0.0, "solicitado": 0.0, "validado": 0.0, "eventos": 0}
                for t in [*TIPOS_PERMISO, tipos_permiso.OTRO]}
    for tipo, estado, horas, n in rows:
        tipo = tipos_permiso.categoria(tipo)
        if tipo in por_tipo and estado in por_tipo[tipo]:
            por_tipo[tipo][estado] += float(horas)
            por_tipo[tipo]["eventos"] += n
    return {
        "anio": anio,
        "total_solicitado": sum(v["solicitado"] for v in por_tipo.values()),
        "total_validado": sum(v["validado"] for v in por_tipo.values()),
        "por_tipo": por_tipo,
    }


@router.get("/pendientes")
def pendientes(vistas_desde: datetime | None = None, db: Session = Depends(get_db),
               user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    """Solicitudes por aprobar: las asignadas a mí como jefe y, si soy administrador, todas las de mis sedes.
    Con `vistas_desde`, además `mis_cambios`: cuántas de mis propias solicitudes se aprobaron, rechazaron o aprobó
    el jefe desde entonces (un permiso de varios días cuenta una vez). `ahora` es la hora del servidor para guardarla
    como la última vez que las vi."""
    def contar(modelo, extra=()):
        q = select(func.count(modelo.id)).where(modelo.estado == SOLICITADO, *extra)
        return db.scalar(q) or 0

    mias = (or_(SolicitudVacaciones.aprobador_id == user.id, SolicitudVacaciones.usuario_id.in_(del_grupo(user.id))),
            SolicitudVacaciones.usuario_id != user.id,
            SolicitudVacaciones.aprobado_jefe_id.is_(None))
    from .. import flujos
    mias_p = (Permiso.usuario_id != user.id, flujos.asignados(user, solo_pendientes=True))
    mias_i = (or_(Incapacidad.aprobador_id == user.id, Incapacidad.usuario_id.in_(del_grupo(user.id))),
              Incapacidad.usuario_id != user.id)
    res = {"vacaciones": contar(SolicitudVacaciones, mias), "permisos": contar(Permiso, mias_p),
           "incapacidades": contar(Incapacidad, mias_i), "ahora": datetime.now().isoformat(timespec="seconds")}
    if vistas_desde:
        desde = vistas_desde.replace(tzinfo=None)
        def cambios(modelo, clave):
            cambio = [modelo.fecha_revision > desde]
            if hasattr(modelo, "fecha_aprobado_jefe"):
                cambio.append(modelo.fecha_aprobado_jefe > desde)
            return db.scalar(select(func.count(func.distinct(clave))).where(modelo.usuario_id == user.id, or_(*cambio))) or 0
        res["mis_cambios"] = (cambios(SolicitudVacaciones, SolicitudVacaciones.id)
                              + cambios(Permiso, func.coalesce(Permiso.lote, Permiso.id))
                              + cambios(Incapacidad, Incapacidad.id))
    # Accesos negados en Teams sin motivo: el jefe debe capturarlo en SIP-O
    res["motivos_pendientes"] = db.scalar(select(func.count(Permiso.id)).where(
        Permiso.estado == RECHAZADO, Permiso.motivo_rechazo_pendiente.is_(True), Permiso.revisado_por_id == user.id)) or 0
    from .equipos import pendientes as pendientes_equipos
    res.update(pendientes_equipos(db, user))
    # Cancelaciones de solicitudes ya aprobadas que me toca autorizar
    from .cancelaciones import contar as contar_cancelaciones
    res["cancelaciones"] = contar_cancelaciones(db, user, alc if es_admin(user) else None)
    res["total"] = (res["vacaciones"] + res["permisos"] + res["incapacidades"] + res["equipos"] + res["motivos_pendientes"]
                    + res["cancelaciones"])
    if es_admin(user):
        de_sede = lambda m: (m.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))),)  # noqa: E731
        res["todas_vacaciones"] = contar(SolicitudVacaciones, de_sede(SolicitudVacaciones))
        res["todas_permisos"] = contar(Permiso, de_sede(Permiso))
        res["todas_incapacidades"] = contar(Incapacidad, de_sede(Incapacidad))
        res["todas"] = res["todas_vacaciones"] + res["todas_permisos"] + res["todas_incapacidades"]
        from .equipos import pendientes as _pend_eq
        res["todas"] += _pend_eq(db, user).get("todas_equipos", 0) + res["cancelaciones"]
    return res


@router.get("/admin/estadisticas")
def estadisticas(db: Session = Depends(get_db), _=Depends(require_admin), alc: Alcance = Depends(alcance)):
    hoy = date.today()
    por_rol = dict(db.execute(select(Usuario.rol, func.count(Usuario.id))
                              .where(Usuario.activo.is_(True), alc.filtro(Usuario.sede_id)).group_by(Usuario.rol)).all())
    de_vacaciones = db.scalar(select(func.count(func.distinct(SolicitudVacaciones.usuario_id))).where(
        SolicitudVacaciones.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))),
        SolicitudVacaciones.estado == VALIDADO, SolicitudVacaciones.fecha_inicio <= hoy,
        SolicitudVacaciones.fecha_fin >= hoy)) or 0
    return {"empleados_por_rol": por_rol, "de_vacaciones_hoy": de_vacaciones}
