from calendar import monthrange
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from .. import asistencia, permutas, reglas
from .. import tipos_permiso
from ..database import get_db
from ..models import (
    ESTADOS_ACTIVOS, PERMISO_HOME_OFFICE, RECHAZADO, ROL_ADMIN, ROL_MEDICO, SOLICITADO, TIPOS_PERMISO, VALIDADO, ConsultaMedica, Festivo, Incapacidad, Permiso,
    PeriodoVacaciones, SolicitudVacaciones, Usuario,
)
from ..models import ROLES_ADMIN, es_admin, es_medico  # noqa: F401
from ..accesos import puede
from ..security import get_current_user, require_jefe_o, require_permiso
from ..sedes import Alcance, alcance, gestiona, hoy_de
from ..services import ciclo_de, consulta_festivos, del_grupo, empleado_visible, festivos_de, jornada_de
from .horas_extra import para_calendario as horas_extra_de

router = APIRouter(prefix="/api", tags=["calendario y resumen"])


def _dias_vacaciones(db: Session, u: Usuario, desde: date, hasta: date) -> dict[str, dict]:
    """Días laborales cubiertos por solicitudes activas -> {fecha: {estado, id, periodo, anterior}}.
    `anterior`: la solicitud es de otro periodo que no es el que está en curso (el último que ya empezó); el
    calendario la pinta en gris para distinguirla de las del periodo en curso."""
    ciclo = ciclo_de(u)
    periodos = {p.id: p for p in db.scalars(select(PeriodoVacaciones).where(PeriodoVacaciones.usuario_id == u.id))}
    hoy = hoy_de(u)
    en_curso = max((p for p in periodos.values() if p.fecha_inicio <= hoy), key=lambda p: p.fecha_inicio, default=None)
    fest = festivos_de(db, u, desde - timedelta(days=60), hasta + timedelta(days=60))
    res: dict[str, dict] = {}
    q = select(SolicitudVacaciones).where(
        SolicitudVacaciones.usuario_id == u.id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS),
        SolicitudVacaciones.fecha_inicio <= hasta, SolicitudVacaciones.fecha_fin >= desde,
    )
    for s in db.scalars(q):
        for d in reglas.dias_laborales(max(s.fecha_inicio, desde), min(s.fecha_fin, hasta), ciclo, fest):
            p = periodos.get(s.periodo_id)
            res[d.isoformat()] = {"estado": s.estado, "id": s.id, "periodo": p.numero if p else None,
                                  "anterior": bool(en_curso and p and p.id != en_curso.id)}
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
        if p.tipo == permutas.TIPO:  # permuta: el día que trabaja y el que descansa (no el rango)
            for x in permutas.detalle(db, p):
                d = x["fecha"]
                if not (d and desde <= d <= hasta):
                    continue
                if x["tipo"] == "trabajo":
                    res.append({**base, "fecha": d.isoformat(), "permuta": "trabajo",
                                "tipo_nombre": f"Permuta · trabaja {x['horario'] or ''}".strip()})
                    if x["descanso"] and desde <= x["descanso"] <= hasta:
                        res.append({**base, "fecha": x["descanso"].isoformat(), "permuta": "descanso",
                                    "tipo_nombre": f"Permuta · descansa (trabaja el {d:%d/%m})"})
                else:
                    res.append({**base, "fecha": d.isoformat(), "permuta": "descanso",
                                "tipo_nombre": f"Permuta · descansa (saldo del {x['trabajado']:%d/%m})"})
        elif tipos_permiso.por_dias(db, u.sede_id, p.tipo):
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


def _calendario_de_personas(db: Session, user: Usuario, anio: int, miembros: list[Usuario], **kw) -> dict:
    """Arma el calendario consultando los festivos de cada sede y categoría una sola vez (no por persona)."""
    db.info["festivos_cache"], db.info["tipos_cache"] = {}, {}
    try:
        return _armar_calendario(db, user, anio, miembros, **kw)
    finally:
        db.info.pop("festivos_cache", None)
        db.info.pop("tipos_cache", None)


def _armar_calendario(db: Session, user: Usuario, anio: int, miembros: list[Usuario], jefe: int | None = None,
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
    personas, vacaciones, permisos, consultas, incapacidades, cumpleanos, entradas_salidas = [], [], [], [], [], [], []
    horas_extra = []
    con_cumpleanos = user.sede is None or user.sede.modulo_cumpleanos
    festivos_sede: dict[tuple, list[dict]] = {}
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
        # Por sede y categoría: los festivos «solo planta» o «solo oficina» no son de todos los de la sede
        llave_fest = (u.sede_id, jornada_de(u).categoria)
        if llave_fest not in festivos_sede:
            festivos_sede[llave_fest] = [{"fecha": f.fecha.isoformat(), "nombre": f.nombre}
                                         for f in db.scalars(consulta_festivos(u, desde, hasta))]
        personas.append({"id": u.id, "nombre": u.nombre, "tiene_foto": u.foto_tipo is not None, "puesto": u.puesto, "departamento": u.departamento,
                         "rol": u.rol, "grupo": u.grupo.nombre if u.grupo else None, "grupo_id": u.grupo_id, "subgrupo_id": u.subgrupo_id,
                         "no_laborables": descansos, "festivos": festivos_sede[llave_fest], "es_jefe": u.id == jefe})
        for f, v in _dias_vacaciones(db, u, desde, hasta).items():
            vacaciones.append({"fecha": f, "usuario_id": u.id, **v})
        for pm in _permisos_por_dia(db, u, desde, hasta):
            permisos.append({**pm, "usuario_id": u.id})
        for he in horas_extra_de(db, u.id, desde, hasta):
            horas_extra.append({**he, "usuario_id": u.id})
        # Entrada y salida de cada día (caseta, llegadas tarde, salidas temprano y tarde) con su semáforo
        for a in asistencia.para_calendario(db, u, desde, hasta):
            entradas_salidas.append({**a, "usuario_id": u.id})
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
        "asistencia": entradas_salidas,
        "cumpleanos": cumpleanos,
        "horas_extra": horas_extra,
    }


@router.get("/calendario/mi-equipo")
def calendario_mi_equipo(anio: int, jefe_id: int | None = None, db: Session = Depends(get_db),
                         user: Usuario = Depends(require_jefe_o("calendario.general"))):
    """Todo mi equipo en el calendario de «Mis vacaciones»: el jefe primero, con sus propios días, y su personal."""
    jefe = user.id
    if jefe_id and (j := db.get(Usuario, jefe_id)) and gestiona(user, j.sede_id, "calendario.general"):
        jefe = jefe_id
    a_cargo = or_(Usuario.jefe_id == jefe, Usuario.id.in_(del_grupo(jefe, ver=True)))
    miembros = [db.get(Usuario, jefe)] + [u for u in db.scalars(
        select(Usuario).where(a_cargo, Usuario.activo.is_(True)).order_by(Usuario.nombre)) if u.id != jefe]
    return _calendario_de_personas(db, user, anio, miembros, jefe=jefe)


@router.get("/calendario/asistencia")
def calendario_asistencia(fecha: date, usuario_id: int | None = None, db: Session = Depends(get_db),
                          user: Usuario = Depends(get_current_user)):
    """Entrada y salida de una persona en un día: si llegó tarde o salió antes o después de su horario, con qué permiso,
    quién lo autorizó, la hora real de caseta y si cumplió."""
    return asistencia.del_dia(db, empleado_visible(db, user, usuario_id), fecha)


def _por_nombre_o_jefe(q: str):
    """Búsqueda del Calendario general: por el nombre de la persona o por el de su jefe (trae a su equipo)."""
    from sqlalchemy.orm import aliased
    patron = f"%{q.strip()}%"
    jefe = aliased(Usuario)
    return or_(Usuario.nombre.ilike(patron), Usuario.jefe_id.in_(select(jefe.id).where(jefe.nombre.ilike(patron))))


def _equipo_organigrama(db: Session, jefe_id: int) -> set[int]:
    """El jefe y todo su equipo según el organigrama (el jefe de cada quien viene de Microsoft): a quienes le
    reportan directo y, debajo de ellos, a sus equipos."""
    ids, nivel = {jefe_id}, {jefe_id}
    while nivel:
        nivel = set(db.scalars(select(Usuario.id).where(Usuario.activo.is_(True), Usuario.jefe_id.in_(nivel)))) - ids
        ids |= nivel
    return ids


def _reportes_directos(db: Session, jefe_id: int) -> set[int]:
    """El jefe y quienes le reportan directo (son a quienes les aprueba vacaciones y permisos)."""
    return {jefe_id} | set(db.scalars(select(Usuario.id).where(Usuario.activo.is_(True), Usuario.jefe_id == jefe_id)))


def _jefes_visibles(db: Session, user: Usuario, alc: Alcance) -> list[Usuario]:
    """Jefes que se pueden elegir en el Calendario general: GH y el super administrador, los de sus sedes; un jefe,
    él mismo y los jefes de su equipo."""
    con_equipo = select(Usuario.jefe_id).where(Usuario.activo.is_(True), Usuario.jefe_id.is_not(None))
    stmt = select(Usuario).where(Usuario.activo.is_(True), Usuario.id.in_(con_equipo)).order_by(Usuario.nombre)
    if puede(user, "calendario.general", "calendario.estadisticas"):
        stmt = stmt.where(alc.filtro(Usuario.sede_id))
    else:
        stmt = stmt.where(Usuario.id.in_(_equipo_organigrama(db, user.id)))
    return list(db.scalars(stmt))


def _miembros_general(db: Session, user: Usuario, alc: Alcance, grupo_id: int | None, rol: str | None, q: str | None,
                      todos: bool, jefe_id: int | None = None) -> tuple[list[Usuario], int | None]:
    """Personas del Calendario general: mi equipo (yo primero) o, con `todos` (GH), todo el personal de mis sedes.
    Con `jefe_id`, ese jefe y quienes le reportan directo (él primero)."""
    if jefe_id:
        if jefe_id not in {j.id for j in _jefes_visibles(db, user, alc)}:
            raise HTTPException(404, "Ese jefe no está en tu alcance")
        alcance_personal = Usuario.id.in_(_reportes_directos(db, jefe_id))
    else:
        alcance_personal = alc.filtro(Usuario.sede_id) if todos else or_(Usuario.jefe_id == user.id, Usuario.id.in_(del_grupo(user.id, ver=True)))
    stmt = select(Usuario).where(Usuario.activo.is_(True), alcance_personal).order_by(Usuario.nombre)
    if grupo_id:
        stmt = stmt.where(Usuario.grupo_id == grupo_id)
    if rol:
        stmt = stmt.where(Usuario.rol == rol)
    if q:
        stmt = stmt.where(_por_nombre_o_jefe(q))
    miembros = list(db.scalars(stmt))
    jefe = None
    if jefe_id:
        jefe = jefe_id  # el jefe elegido va primero
        miembros = sorted(miembros, key=lambda u: u.id != jefe_id)
    elif not todos and not (grupo_id or rol or q):
        jefe = user.id  # el jefe va primero, como en «Todo mi equipo»
        miembros = [user] + [u for u in miembros if u.id != user.id]
    return miembros, jefe


@router.get("/calendario/jefes")
def jefes_calendario(db: Session = Depends(get_db),
                     user: Usuario = Depends(require_jefe_o("calendario.general", "calendario.estadisticas")), alc: Alcance = Depends(alcance)):
    """Jefes para el filtro del Calendario general (al elegir uno se ve su equipo según el organigrama)."""
    return [{"id": j.id, "nombre": j.nombre, "puesto": j.puesto} for j in _jefes_visibles(db, user, alc)]


@router.get("/reportes/equipo")
def reporte_equipo(anio: int, mes: int | None = None, usuario_id: int | None = None, grupo_id: int | None = None,
                   rol: str | None = None, q: str | None = None, todos: bool = False, detalle: bool = False,
                   jefe_id: int | None = None,
                   db: Session = Depends(get_db), user: Usuario = Depends(require_jefe_o("calendario.estadisticas")),
                   alc: Alcance = Depends(alcance)):
    """Reporte por mes o por año de las personas del Calendario general (o de una sola): vacaciones, home office,
    permisos, incapacidades, consultas, retardos, salidas temprano y tiempo después de su hora. Con `detalle` trae
    además, por persona, los días con la entrada o la salida fuera de lo normal (para el PDF)."""
    from .. import reporte
    if mes is not None and not 1 <= mes <= 12:
        raise HTTPException(422, "Mes inválido")
    desde = date(anio, mes or 1, 1)
    hasta = date(anio, mes or 12, monthrange(anio, mes or 12)[1])
    miembros, _ = _miembros_general(db, user, alc, grupo_id, rol, q,
                                    todos and puede(user, "calendario.estadisticas"), jefe_id)
    if usuario_id:
        miembros = [u for u in miembros if u.id == usuario_id]
        if not miembros:
            raise HTTPException(404, "Esa persona no está en tu equipo")
    filas = []
    for u in miembros:
        dias_asis = asistencia.dias(db, u, desde, hasta)
        f = reporte.fila(db, u, desde, hasta, dias_asis)
        if detalle:
            f["incidencias"] = reporte.incidencias(dias_asis)
            f.update(reporte.solicitudes(db, u, desde, hasta))
        filas.append(f)
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
    periodo = f"{meses[mes - 1]} {anio}" if mes else str(anio)
    return {"periodo": periodo, "desde": desde.isoformat(), "hasta": hasta.isoformat(), "filas": filas,
            "totales": reporte.totales(filas)}


@router.get("/calendario/general")
def calendario_general(anio: int, grupo_id: int | None = None, rol: str | None = None, q: str | None = None,
                       todos: bool = False, jefe_id: int | None = None,
                       db: Session = Depends(get_db), user: Usuario = Depends(require_jefe_o("calendario.general")),
                       alc: Alcance = Depends(alcance)):
    """Calendario general del año (mismo diseño que «Mis vacaciones»). Por omisión, el equipo de quien consulta (él
    primero); con `todos`, GH, Gerencia GH y el super administrador ven a todo el personal de sus sedes. Incluye
    consultas e incapacidades (sin detalle clínico salvo para GH)."""
    todos = todos and puede(user, "calendario.general")
    miembros, jefe = _miembros_general(db, user, alc, grupo_id, rol, q, todos, jefe_id)
    datos = _calendario_de_personas(db, user, anio, miembros, jefe=jefe, con_salud=True,
                                    detalle_clinico=puede(user, "consultas.resumen"))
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
    # el jefe solo ve que hubo consulta
    detalle_clinico = u.id == user.id or puede(user, "consultas.registrar", "consultas.resumen")
    return {
        "anio": anio,
        "festivos": [{"fecha": f.fecha.isoformat(), "nombre": f.nombre} for f in festivos],
        "no_laborables": no_laborables,
        "vacaciones": _dias_vacaciones(db, u, desde, hasta),
        "permisos": _permisos_por_dia(db, u, desde, hasta),
        "consultas": _consultas(db, u, desde, hasta, detalle_clinico),
        "incapacidades": _incapacidades(db, u, desde, hasta),
        "horas_extra": horas_extra_de(db, u.id, desde, hasta),
        # Cumpleaños y aniversarios: solo en el calendario propio (en el de otra persona no se muestran)
        "cumpleanos": _cumpleanos(db, anio, u, u.sede is None or u.sede.modulo_cumpleanos) if u.id == user.id else [],
    }


@router.get("/calendario/equipo")
def calendario_equipo(anio: int, mes: int, grupo_id: int | None = None, rol: str | None = None, q: str | None = None,
                      db: Session = Depends(get_db), user: Usuario = Depends(require_jefe_o("calendario.general")),
                      alc: Alcance = Depends(alcance)):
    """Vista mensual del personal con todos sus eventos por día: vacaciones, permisos, home office, consultas e
    incapacidades (más festivos y descansos). GH y Gerencia GH ven a todo el personal de sus sedes; un jefe, solo a
    su equipo (su personal directo y los integrantes de los grupos o áreas donde es jefe)."""
    if not 1 <= mes <= 12:
        raise HTTPException(422, "Mes no válido")
    desde = date(anio, mes, 1)
    hasta = date(anio, mes, monthrange(anio, mes)[1])
    admin = puede(user, "calendario.general")
    alcance_personal = alc.filtro(Usuario.sede_id) if admin else or_(Usuario.jefe_id == user.id, Usuario.id.in_(del_grupo(user.id, ver=True)))
    stmt = select(Usuario).where(Usuario.activo.is_(True), alcance_personal).order_by(Usuario.nombre)
    if grupo_id:
        stmt = stmt.where(Usuario.grupo_id == grupo_id)
    if rol:
        stmt = stmt.where(Usuario.rol == rol)
    if q:
        stmt = stmt.where(_por_nombre_o_jefe(q))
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
        for c in _consultas(db, u, desde, hasta, con_detalle=puede(user, "consultas.resumen")):  # el jefe ve solo que hubo consulta y su horario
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

    from .. import flujos
    mias = (SolicitudVacaciones.usuario_id != user.id,
            flujos.asignados(user, solo_pendientes=True, modelo=SolicitudVacaciones))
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
    gh_sede = puede(user, "aprobaciones.sede")
    res["cancelaciones"] = contar_cancelaciones(db, user, alc if gh_sede else None)
    res["total"] = (res["vacaciones"] + res["permisos"] + res["incapacidades"] + res["equipos"] + res["motivos_pendientes"]
                    + res["cancelaciones"])
    # Horas extra por autorizar (GH) y por confirmar (jefe): su propio aviso en el menú
    from .horas_extra import contar as contar_horas_extra
    he = contar_horas_extra(db, user, alc)
    res["horas_extra"] = he["por_aprobar"] + he["por_confirmar"]
    if gh_sede:
        de_sede = lambda m: (m.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))),)  # noqa: E731
        res["todas_vacaciones"] = contar(SolicitudVacaciones, de_sede(SolicitudVacaciones))
        res["todas_permisos"] = contar(Permiso, de_sede(Permiso))
        res["todas_incapacidades"] = contar(Incapacidad, de_sede(Incapacidad))
        res["todas"] = res["todas_vacaciones"] + res["todas_permisos"] + res["todas_incapacidades"]
        from .equipos import pendientes as _pend_eq
        res["todas"] += _pend_eq(db, user).get("todas_equipos", 0) + res["cancelaciones"]
    return res


@router.get("/admin/estadisticas")
def estadisticas(db: Session = Depends(get_db), _=Depends(require_permiso("calendario.estadisticas")), alc: Alcance = Depends(alcance)):
    hoy = date.today()
    por_rol = dict(db.execute(select(Usuario.rol, func.count(Usuario.id))
                              .where(Usuario.activo.is_(True), alc.filtro(Usuario.sede_id)).group_by(Usuario.rol)).all())
    de_vacaciones = db.scalar(select(func.count(func.distinct(SolicitudVacaciones.usuario_id))).where(
        SolicitudVacaciones.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))),
        SolicitudVacaciones.estado == VALIDADO, SolicitudVacaciones.fecha_inicio <= hoy,
        SolicitudVacaciones.fecha_fin >= hoy)) or 0
    return {"empleados_por_rol": por_rol, "de_vacaciones_hoy": de_vacaciones}
