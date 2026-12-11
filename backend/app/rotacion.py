"""Rotación de turnos entre grupos y aviso semanal por correo.

Con la rotación activa, cada grupo participante cambia de turno cada `semanas` semanas a partir de
`fecha_inicio`, siguiendo el orden de `turnos_orden` y empezando en su `rotacion_turno_inicial_id`.
El turno vigente se copia a `Usuario.turno_id` (sincronización diaria) para que el resto del sistema
(permisos, avisos a caseta, jornada) use siempre el turno actual.

Los grupos que no rotan pueden tener un `turno_fijo_id`: sus integrantes quedan siempre en ese turno, con la
rotación activa o desactivada (p. ej. el Grupo C siempre de día mientras A y B rotan entre día y noche).

Con la rotación desactivada, los integrantes de los grupos sin turno fijo pasan al `turno_unico_id`.
"""
import html
import logging
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import correo, reglas
from .database import SessionLocal
from .models import Grupo, NotificacionCorreo, RotacionTurnos, Sede, Turno, Usuario, correo_contacto
from .security import ahora
from .sedes import ahora_en

log = logging.getLogger("sip.rotacion")
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]


def config(db: Session, sede_id: int | None) -> RotacionTurnos:
    """Configuración de rotación de la sede (se crea desactivada la primera vez)."""
    cfg = db.scalar(select(RotacionTurnos).where(RotacionTurnos.sede_id == sede_id))
    if cfg is None:
        cfg = RotacionTurnos(sede_id=sede_id, activo=False, semanas=1, turnos_orden="", aviso_activo=False, aviso_hora=12)
        db.add(cfg)
        db.commit()
    return cfg


def orden(cfg: RotacionTurnos) -> list[int]:
    return [int(x) for x in (cfg.turnos_orden or "").split(",") if x.strip().isdigit()]


def numero_periodo(cfg: RotacionTurnos, fecha: date) -> int:
    return (fecha - cfg.fecha_inicio).days // (7 * max(cfg.semanas, 1))


def inicio_periodo(cfg: RotacionTurnos, fecha: date) -> date:
    return cfg.fecha_inicio + timedelta(days=numero_periodo(cfg, fecha) * 7 * max(cfg.semanas, 1))


def turno_de_grupo(cfg: RotacionTurnos, grupo: Grupo, fecha: date) -> int | None:
    """Id del turno que le toca al grupo en la fecha (o None si no rota)."""
    ids = orden(cfg)
    if not (cfg.activo and cfg.fecha_inicio and grupo.en_rotacion and ids and grupo.rotacion_turno_inicial_id in ids):
        return None
    return ids[(ids.index(grupo.rotacion_turno_inicial_id) + numero_periodo(cfg, fecha)) % len(ids)]


def rota(cfg: RotacionTurnos, grupo: Grupo) -> bool:
    return bool(cfg.activo and grupo.en_rotacion)


def turno_rol(grupo: Grupo, fecha: date, patron=None, cambios=None) -> int:
    """Rol por patrón: turno (id) que el grupo trabaja ese día, con los cambios hechos a mano (0 = descansa)."""
    cambios = grupo.cambios_rol() if cambios is None else cambios
    if fecha in cambios:
        return cambios[fecha]
    patron = reglas.parse_patron(grupo.patron_turnos) if patron is None else patron
    return reglas.turno_patron(patron, grupo.fecha_inicio_ciclo, fecha) if grupo.fecha_inicio_ciclo else 0


def turno_patron(grupo: Grupo, fecha: date) -> int | None:
    """Rol por patrón: el turno del día; si ese día descansa, el de su siguiente día de trabajo."""
    patron = reglas.parse_patron(grupo.patron_turnos)
    if not patron or not grupo.fecha_inicio_ciclo or not any(patron):
        return None
    cambios = grupo.cambios_rol()
    for i in range(len(patron) + 7):
        tid = turno_rol(grupo, fecha + timedelta(days=i), patron, cambios)
        if tid:
            return tid
    return None


def turno_asignado(cfg: RotacionTurnos, grupo: Grupo, fecha: date) -> int | None:
    """Turno que le corresponde al grupo: el de su semana en Rol de turnos; si no la tiene, el de su rol por patrón,
    el de la rotación si rota o su turno fijo."""
    if (semana := grupo.semana_rol(fecha)) is not None and semana.turno_id:
        return semana.turno_id
    if grupo.tipo_ciclo == "patron":
        return turno_patron(grupo, fecha) or grupo.turno_fijo_id
    if rota(cfg, grupo):
        return turno_de_grupo(cfg, grupo, fecha)
    return grupo.turno_fijo_id


def turno_de_area(grupo: Grupo, subgrupo_id: int | None, fecha: date) -> int | None:
    """Turno del área dentro del grupo en esa semana (Rol de turnos por área), si lo tiene."""
    s = grupo.semana_area(subgrupo_id, fecha)
    return s.turno_id if s is not None else None


def turno_grupo(db: Session, grupo: Grupo, fecha: date | None = None, excepto: int | None = None,
                subgrupo_id: int | None = None) -> int | None:
    """Horario que tiene el grupo en la fecha: el de su rol, su rotación o su turno fijo; si el grupo no lo define,
    el turno que comparten todos sus integrantes activos (sin contar a `excepto`). None: el grupo no tiene uno solo.
    Con `subgrupo_id`, primero el del área dentro del grupo si esa semana tiene uno."""
    if tid := turno_de_area(grupo, subgrupo_id, fecha or date.today()):
        return tid
    tid = turno_asignado(config(db, grupo.sede_id), grupo, fecha or date.today())
    if tid:
        return tid
    q = (select(Usuario.turno_id).where(Usuario.grupo_id == grupo.id, Usuario.activo.is_(True), Usuario.turno_id.is_not(None))
         .distinct())
    if excepto:
        q = q.where(Usuario.id != excepto)
    ids = db.scalars(q).all()
    return ids[0] if len(ids) == 1 else None


def turno_efectivo(db: Session, usuario: Usuario, fecha: date) -> Turno | None:
    cfg = config(db, usuario.sede_id)
    if usuario.grupo is not None:
        tid = turno_de_area(usuario.grupo, usuario.subgrupo_id, fecha) or turno_asignado(cfg, usuario.grupo, fecha)
        if tid:
            return db.get(Turno, tid)
    return usuario.turno


def sincronizar(db: Session, sede_id: int | None, hoy: date | None = None) -> int:
    """Copia a cada integrante de la sede el turno que le toca hoy. Devuelve cuántos usuarios cambiaron."""
    hoy = hoy or date.today()
    cfg = config(db, sede_id)
    cambios = 0
    for g in db.scalars(select(Grupo).where(Grupo.sede_id == sede_id)):
        tid_grupo = turno_asignado(cfg, g, hoy)  # grupos que rotan y grupos con turno fijo
        for u in db.scalars(select(Usuario).where(Usuario.grupo_id == g.id, Usuario.activo.is_(True))):
            tid = turno_de_area(g, u.subgrupo_id, hoy) or tid_grupo  # su área en el grupo puede tener otro
            if tid and u.turno_id != tid:
                u.turno_id = tid
                cambios += 1
    cfg.ultima_sincronizacion = hoy
    db.commit()
    return cambios


def aplicar_turno_unico(db: Session, turno_id: int, grupo_ids: list[int]) -> int:
    """Al desactivar la rotación: los integrantes de los grupos sin turno fijo quedan en un solo turno."""
    cambios = 0
    sin_fijo = select(Grupo.id).where(Grupo.id.in_(grupo_ids), Grupo.turno_fijo_id.is_(None))
    for u in db.scalars(select(Usuario).where(Usuario.grupo_id.in_(sin_fijo), Usuario.activo.is_(True))):
        if u.turno_id != turno_id:
            u.turno_id = turno_id
            cambios += 1
    db.commit()
    return cambios


def proximo_lunes(hoy: date) -> date:
    return hoy + timedelta(days=(7 - hoy.weekday()) % 7 or 7)


def semanas_de(db: Session, usuario: Usuario, desde: date, n: int = 6) -> list[dict]:
    """Turno por semana (lunes a domingo) a partir del lunes de `desde`."""
    lunes = desde - timedelta(days=desde.weekday())
    res = []
    for i in range(n):
        ini = lunes + timedelta(weeks=i)
        t = turno_efectivo(db, usuario, ini)
        res.append({"desde": ini, "hasta": ini + timedelta(days=6), "turno": _turno_dict(t)})
    return res


def _turno_dict(t: Turno | None) -> dict | None:
    if not t:
        return None
    from .horarios import resumen
    return {"id": t.id, "nombre": t.nombre, "hora_entrada": t.hora_entrada.strftime("%H:%M"),
            "hora_salida": t.hora_salida.strftime("%H:%M"), "horas_jornada": t.horas_jornada, "resumen": resumen(t)}


# ---------------- Aviso semanal por correo ----------------
def _mensaje(usuario: Usuario, actual: dict | None, siguiente: dict | None, lunes: date) -> tuple[str, str, str]:
    def txt(t):
        return f"{t['nombre']} ({t['hora_entrada']} - {t['hora_salida']})" if t else "Sin turno asignado"
    cambia = (actual or {}).get("id") != (siguiente or {}).get("id")
    asunto = f"Tu turno de la próxima semana: {siguiente['nombre'] if siguiente else 'sin turno'} (desde el {lunes:%d/%m})"
    filas = [("Empleado", usuario.nombre), ("No. de nómina", usuario.numero_empleado),
             ("Grupo", usuario.grupo.nombre if usuario.grupo else ""),
             ("Esta semana", txt(actual)),
             (f"Próxima semana ({lunes:%d/%m} al {lunes + timedelta(days=6):%d/%m})", txt(siguiente))]
    nota = ("Hay CAMBIO de turno a partir del lunes." if cambia else "Continúas en el mismo turno.") + \
           " Puedes consultar tus próximos turnos en el sistema de vacaciones y permisos."
    color = "#e67e22" if cambia else "#1f4a86"
    cuerpo = correo._plantilla("CAMBIO DE TURNO" if cambia else "TURNO DE LA PRÓXIMA SEMANA", color, filas, nota)
    cuerpo = cuerpo.replace("SIP-O · AVISO A CASETA", "SIP-O · AVISO DE TURNO")
    texto = f"{asunto}\n\n" + "\n".join(f"{k}: {v}" for k, v in filas if v) + f"\n\n{nota}\n"
    return asunto, cuerpo, texto


def enviar_avisos(db: Session, sede_id: int | None, hoy: date | None = None) -> dict:
    """Envía a cada integrante de los grupos en rotación de la sede su turno de la próxima semana."""
    hoy = hoy or date.today()
    cfg = config(db, sede_id)
    if not cfg.activo:
        return {"enviados": 0, "errores": 0, "omitidos": 0, "motivo": "La rotación de turnos está desactivada."}
    ccfg = correo.config_sede(db, db.get(Sede, sede_id) if sede_id else None)
    lunes = proximo_lunes(hoy)
    enviados = errores = omitidos = 0
    grupos = [g.id for g in db.scalars(select(Grupo).where(Grupo.en_rotacion.is_(True), Grupo.sede_id == sede_id))]
    for u in db.scalars(select(Usuario).where(Usuario.grupo_id.in_(grupos), Usuario.activo.is_(True)).order_by(Usuario.nombre)):
        destino = correo_contacto(u)  # planta: correo personal
        if not destino or not correo.EMAIL.match(destino):
            omitidos += 1
            continue
        actual = _turno_dict(turno_efectivo(db, u, hoy))
        siguiente = _turno_dict(turno_efectivo(db, u, lunes))
        asunto, cuerpo, texto = _mensaje(u, actual, siguiente, lunes)
        n = NotificacionCorreo(fecha=ahora(), evento="turno_semanal", sede_id=sede_id, destinatarios=destino,
                               asunto=asunto[:255])
        db.add(n)
        db.commit()
        correo._registrar_y_enviar(db, n, ccfg, cuerpo, texto)
        if n.estado == "enviado":
            enviados += 1
        else:
            errores += 1
    return {"enviados": enviados, "errores": errores, "omitidos": omitidos, "semana": lunes}


# ---------------- Tarea programada ----------------
def tarea_programada(ahora_local: datetime | None = None):
    """Se ejecuta periódicamente para cada sede (con su zona horaria): sincroniza turnos una vez al día y envía
    el aviso de los viernes."""
    with SessionLocal() as db:
        for sede in db.scalars(select(Sede).where(Sede.activa.is_(True))).all():
            local = ahora_local or ahora_en(sede)
            hoy = local.date()
            cfg = config(db, sede.id)
            if cfg.ultima_sincronizacion != hoy:
                cambios = sincronizar(db, sede.id, hoy)
                if cambios:
                    log.info("Rotación de turnos (%s): %s usuario(s) cambiaron de turno", sede.nombre, cambios)
            if (cfg.activo and cfg.aviso_activo and hoy.weekday() == 4 and local.hour >= cfg.aviso_hora
                    and cfg.ultimo_aviso != hoy):
                cfg.ultimo_aviso = hoy  # se marca antes de enviar para no duplicar
                db.commit()
                res = enviar_avisos(db, sede.id, hoy)
                log.info("Aviso semanal de turnos (%s): %s", sede.nombre, res)


def describir(cfg: RotacionTurnos, turnos: dict[int, str]) -> str:
    if not cfg.activo:
        return "Rotación desactivada"
    nombres = " → ".join(turnos.get(i, "?") for i in orden(cfg))
    dia = DIAS[cfg.fecha_inicio.weekday()] if cfg.fecha_inicio else "?"
    cada = "cada semana" if cfg.semanas == 1 else f"cada {cfg.semanas} semanas"
    return html.escape(f"{nombres}, {cada}, cambio los {dia}")
