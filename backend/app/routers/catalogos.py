"""Catálogos administrables: turnos, grupos, festivos y tabla de antigüedad."""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from .. import horarios, reglas
from ..models import ROL_PLANTA, AreaGrupoJefe, Departamento, Festivo, Permiso, Grupo, GrupoJefe, HorarioEspecial, Subgrupo, SubgrupoJefe, ReglaAntiguedad, Sede, SemanaSede, Turno, TurnoDia, Usuario
from ..schemas import (
    AsignarJefes, AsignarMiembros, FestivoIn, FestivoOut, GrupoIn, GrupoOut, ReglaIn, ReglaOut, SubgrupoIn, SubgrupoOut,
    TurnoIn, TurnoOut,
)
from ..security import auditar, get_current_user, require_permiso, require_superadmin
from .. import departamentos as deptos
from ..sedes import Alcance, alcance, sede_principal
from ..services import ajustar_vacaciones_por_festivos, festivos_antes, puede_aprobar_a, reglas_de_sede

# Cada sección de Ajustes se protege con su función (Configuración → Tipos de usuario)
require_turnos = require_permiso("configuracion.turnos")
require_grupos = require_permiso("configuracion.grupos")
require_festivos = require_permiso("configuracion.festivos")
require_vacaciones = require_permiso("configuracion.vacaciones")
require_departamentos = require_permiso("configuracion.departamentos")

router = APIRouter(prefix="/api", tags=["catálogos"])


def _commit(db: Session, msg: str = "Ya existe un registro con ese nombre"):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, msg)


# ---------------- Turnos ----------------
@router.get("/turnos", response_model=list[TurnoOut])
def listar_turnos(db: Session = Depends(get_db), alc: Alcance = Depends(alcance)):
    usan = dict(db.execute(select(Usuario.turno_id, func.count(Usuario.id)).where(Usuario.activo.is_(True))
                           .group_by(Usuario.turno_id)).all())
    res = []
    for t in db.scalars(select(Turno).where(alc.filtro(Turno.sede_id)).order_by(Turno.nombre)):
        o = _turno_out(t)
        o.empleados = usan.get(t.id, 0)
        res.append(o)
    return res


def _turno_out(t: Turno) -> TurnoOut:
    o = TurnoOut.model_validate(t)
    o.resumen = horarios.resumen(t)
    return o


def _aplicar_turno(t: Turno, data: TurnoIn):
    """Datos generales, horario por día y horarios especiales (se reemplazan completos)."""
    for k, v in data.model_dump(exclude={"dias", "especiales", "dias_fijos"}).items():
        setattr(t, k, v)
    dias_fijos = sorted({d for d in data.dias_fijos if 0 <= d <= 6})
    if data.fijo and not dias_fijos:
        raise HTTPException(422, "Elige los días que trabaja este turno fijo.")
    if data.fijo and not data.horas_semana:
        raise HTTPException(422, "Captura cuántas horas a la semana se trabajan en este turno.")
    t.dias_fijos = ",".join(map(str, dias_fijos)) if data.fijo else None
    dias = {d.dia: d for d in data.dias}
    for d in dias.values():
        if d.hora_entrada == d.hora_salida:
            raise HTTPException(422, f"El horario del {horarios.DIAS_CORTOS[d.dia]} no puede empezar y terminar a la misma hora.")
    # Se actualizan en su lugar: reemplazar las filas chocaría con la llave única (turno, día) al guardar
    actuales = {d.dia: d for d in t.dias}
    nuevos = []
    for d in sorted(dias.values(), key=lambda x: x.dia):
        fila = actuales.get(d.dia) or TurnoDia(dia=d.dia)
        fila.hora_entrada, fila.hora_salida = d.hora_entrada, d.hora_salida
        nuevos.append(fila)
    t.dias = nuevos
    previos = {e.id: e for e in t.especiales}
    especiales = []
    for e in data.especiales:
        if e.fecha_fin and e.fecha_fin < e.fecha_inicio:
            raise HTTPException(422, f"{e.nombre}: la fecha final no puede ser anterior a la inicial.")
        if not e.dias:
            raise HTTPException(422, f"{e.nombre}: elige al menos un día de la semana.")
        fila = previos.get(e.id) if e.id else None
        fila = fila or HorarioEspecial()
        fila.nombre, fila.fecha_inicio, fila.fecha_fin = e.nombre.strip(), e.fecha_inicio, e.fecha_fin
        fila.dias = ",".join(str(d) for d in sorted(set(e.dias)) if 0 <= d <= 6)
        fila.cada_semanas, fila.hora_entrada, fila.hora_salida, fila.activo = e.cada_semanas, e.hora_entrada, e.hora_salida, e.activo
        especiales.append(fila)
    t.especiales = especiales


@router.post("/turnos", response_model=TurnoOut, status_code=201)
def crear_turno(data: TurnoIn, db: Session = Depends(get_db), _=Depends(require_turnos), alc: Alcance = Depends(alcance)):
    t = Turno(sede_id=alc.defecto)
    _aplicar_turno(t, data)
    db.add(t)
    _commit(db)
    return _turno_out(t)


@router.put("/turnos/{turno_id}", response_model=TurnoOut)
def editar_turno(turno_id: int, data: TurnoIn, db: Session = Depends(get_db), _=Depends(require_turnos),
                 alc: Alcance = Depends(alcance)):
    t = _de_sede(db.get(Turno, turno_id), alc, "Turno")
    _aplicar_turno(t, data)
    _commit(db)
    return _turno_out(t)


@router.delete("/turnos/{turno_id}", status_code=204)
def borrar_turno(turno_id: int, db: Session = Depends(get_db), _=Depends(require_turnos),
                 alc: Alcance = Depends(alcance)):
    t = _de_sede(db.get(Turno, turno_id), alc, "Turno")
    db.delete(t)
    db.commit()


# ---------------- Grupos ----------------
def _grupo_out(db: Session, g: Grupo) -> GrupoOut:
    out = GrupoOut.model_validate(g)
    out.total_miembros = db.scalar(select(func.count(Usuario.id)).where(Usuario.grupo_id == g.id)) or 0
    out.areas = [{"subgrupo_id": sid, "nombre": nombre or "Sin área", "total": n} for sid, nombre, n in db.execute(
        select(Usuario.subgrupo_id, Subgrupo.nombre, func.count(Usuario.id)).outerjoin(Subgrupo, Subgrupo.id == Usuario.subgrupo_id)
        .where(Usuario.grupo_id == g.id, Usuario.activo.is_(True)).group_by(Usuario.subgrupo_id, Subgrupo.nombre)
        .order_by(func.count(Usuario.id).desc(), Subgrupo.nombre))]
    out.patron = list(reglas.parse_patron(g.patron_turnos))
    from .. import rotacion
    out.turno_hoy_id = rotacion.turno_grupo(db, g)
    return out


def _guardar_grupo(db: Session, g: Grupo, data: GrupoIn, solo_enviados: bool = False):
    """Con `solo_enviados` cambia solo lo que se mandó: el formulario de grupos manda nombre, descripción, color y
    activo, y el ciclo que ya tenía el grupo (respaldo para las semanas sin asignar en Rol de turnos) se conserva."""
    for k, v in data.model_dump(exclude={"patron"}, exclude_unset=solo_enviados).items():
        setattr(g, k, v)
    if data.tipo_ciclo == "patron" and "tipo_ciclo" in data.model_fields_set:
        g.patron_turnos = ",".join(str(x) for x in data.patron)


@router.get("/grupos", response_model=list[GrupoOut])
def listar_grupos(db: Session = Depends(get_db), alc: Alcance = Depends(alcance)):
    return [_grupo_out(db, g) for g in db.scalars(select(Grupo).where(alc.filtro(Grupo.sede_id)).order_by(Grupo.nombre))]


@router.post("/grupos", response_model=GrupoOut, status_code=201)
def crear_grupo(data: GrupoIn, db: Session = Depends(get_db), _=Depends(require_grupos), alc: Alcance = Depends(alcance)):
    if "tipo_ciclo" not in data.model_fields_set:
        data.tipo_ciclo = "semanal"  # sus días de cada semana se asignan en Rol de turnos
    _validar_grupo(data, db, alc.defecto)
    g = Grupo(sede_id=alc.defecto)
    _guardar_grupo(db, g, data)
    db.add(g)
    _commit(db)
    return _grupo_out(db, g)


@router.put("/grupos/{grupo_id}", response_model=GrupoOut)
def editar_grupo(grupo_id: int, data: GrupoIn, db: Session = Depends(get_db), _=Depends(require_grupos),
                 alc: Alcance = Depends(alcance)):
    g = _de_sede(db.get(Grupo, grupo_id), alc, "Grupo")
    if "tipo_ciclo" in data.model_fields_set:
        _validar_grupo(data, db, g.sede_id)
    _guardar_grupo(db, g, data, solo_enviados=True)
    _commit(db)
    from .. import rotacion
    rotacion.sincronizar(db, g.sede_id)  # con rol por patrón, sus integrantes toman el turno de hoy
    return _grupo_out(db, g)


class SemanaIn(BaseModel):
    lunes: date
    dias: list[int] = Field(default_factory=list, max_length=7)


class SemanasIn(BaseModel):
    anio: int = Field(ge=2000, le=2100)
    semanas: list[SemanaIn] = Field(max_length=60)
    dias_base: list[int] | None = Field(None, max_length=7)   # días de las semanas sin cambios (ciclo semanal)


def _semanas_del_anio(anio: int) -> list[date]:
    """Lunes de cada semana cuyo lunes cae en el año."""
    d = date(anio, 1, 1)
    d += timedelta(days=(7 - d.weekday()) % 7)
    res = []
    while d.year == anio:
        res.append(d)
        d += timedelta(days=7)
    return res


def _sede_activa(db: Session, alc: Alcance) -> Sede:
    if not alc.defecto:
        raise HTTPException(400, "Elige una sede.")
    return db.get(Sede, alc.defecto)


def _base(sede: Sede) -> list[int]:
    return [int(x) for x in (sede.dias_semana_base or "0,1,2,3,4").split(",") if x]


@router.get("/semanas-programadas")
def semanas_sede(anio: int, db: Session = Depends(get_db), _=Depends(require_grupos), alc: Alcance = Depends(alcance)):
    """Programación de semanas de la sede (la usan todos sus grupos «Por semanas»): cada semana del año con sus días."""
    sede = _sede_activa(db, alc)
    base = _base(sede)
    prog = {s.lunes: s for s in sede.semanas_programadas}
    res = []
    for lunes in _semanas_del_anio(anio):
        p = prog.get(lunes)
        res.append({"lunes": lunes.isoformat(), "domingo": (lunes + timedelta(days=6)).isoformat(),
                    "dias": [int(x) for x in p.dias.split(",") if x] if p else base, "ciclo": base,
                    "programada": p is not None})
    grupos = [g.nombre for g in db.scalars(select(Grupo).where(Grupo.sede_id == sede.id, Grupo.tipo_ciclo == "semanal",
                                                              Grupo.activo.is_(True)).order_by(Grupo.nombre))]
    return {"anio": anio, "sede_nombre": sede.nombre, "dias_base": base, "semanas": res, "grupos": grupos}


@router.put("/semanas-programadas")
def programar_semanas_sede(data: SemanasIn, db: Session = Depends(get_db), admin: Usuario = Depends(require_grupos),
                           alc: Alcance = Depends(alcance)):
    """Guarda los días base y las semanas del año; las semanas iguales a la base no se guardan (usan la base)."""
    sede = _sede_activa(db, alc)
    validos = set(_semanas_del_anio(data.anio))
    if data.dias_base is not None:
        nueva = sorted({d for d in data.dias_base if 0 <= d <= 6})
        if not nueva:
            raise HTTPException(422, "Elige al menos un día base de trabajo.")
        sede.dias_semana_base = ",".join(map(str, nueva))
    base = _base(sede)
    prog = {s.lunes: s for s in sede.semanas_programadas}
    cambios = 0
    for s in data.semanas:
        if s.lunes not in validos:
            raise HTTPException(422, f"{s.lunes} no es el lunes de una semana de {data.anio}.")
        dias = sorted({d for d in s.dias if 0 <= d <= 6})
        actual = prog.get(s.lunes)
        if dias == base:
            if actual:
                sede.semanas_programadas.remove(actual)
                cambios += 1
        elif actual:
            if actual.dias != ",".join(map(str, dias)):
                actual.dias = ",".join(map(str, dias))
                cambios += 1
        else:
            sede.semanas_programadas.append(SemanaSede(lunes=s.lunes, dias=",".join(map(str, dias))))
            cambios += 1
    auditar(db, "semanas_programadas", actor_id=admin.id, detalle=f"{sede.nombre} · {data.anio} · {cambios} semana(s) cambiadas"
            + (f" · base {sede.dias_semana_base}" if data.dias_base is not None else ""))
    db.commit()
    return semanas_sede(data.anio, db, admin, alc)


@router.delete("/grupos/{grupo_id}", status_code=204)
def borrar_grupo(grupo_id: int, db: Session = Depends(get_db), _=Depends(require_grupos),
                 alc: Alcance = Depends(alcance)):
    g = _de_sede(db.get(Grupo, grupo_id), alc, "Grupo")
    for u in db.scalars(select(Usuario).where(Usuario.grupo_id == g.id)):
        u.grupo_id = None  # conservan su área
    db.delete(g)
    db.commit()


@router.put("/grupos/{grupo_id}/miembros", response_model=GrupoOut)
def asignar_miembros(grupo_id: int, data: AsignarMiembros, db: Session = Depends(get_db), _=Depends(require_grupos),
                     alc: Alcance = Depends(alcance)):
    """Reemplaza la lista de miembros del grupo (solo empleados de planta de la misma sede)."""
    g = _de_sede(db.get(Grupo, grupo_id), alc, "Grupo")
    if data.turno_id is not None and ((t := db.get(Turno, data.turno_id)) is None or t.sede_id != g.sede_id):
        raise HTTPException(404, "Turno no encontrado en la sede del grupo")
    nuevos = db.scalars(select(Usuario).where(Usuario.id.in_(data.usuario_ids))).all() if data.usuario_ids else []
    otra_sede = [u.nombre for u in nuevos if u.sede_id != g.sede_id]
    if otra_sede:
        raise HTTPException(400, f"Solo se pueden asignar empleados de la sede del grupo: {', '.join(otra_sede)}")
    no_planta = [u.nombre for u in nuevos if u.rol != ROL_PLANTA]
    if no_planta:
        raise HTTPException(400, f"Solo se pueden asignar empleados de planta: {', '.join(no_planta)}")
    for u in db.scalars(select(Usuario).where(Usuario.grupo_id == g.id)):
        if u.id not in data.usuario_ids:
            u.grupo_id = None  # conserva su área
    for u in nuevos:
        u.grupo_id = g.id
        if data.turno_id is not None:
            u.turno_id = data.turno_id
    db.commit()
    from .. import rotacion
    rotacion.sincronizar(db, g.sede_id)  # los nuevos integrantes toman el turno de la rotación o el turno fijo del grupo
    return _grupo_out(db, g)


@router.delete("/grupos/{grupo_id}/miembros/{usuario_id}", response_model=GrupoOut)
def quitar_miembro(grupo_id: int, usuario_id: int, db: Session = Depends(get_db), admin: Usuario = Depends(require_grupos),
                   alc: Alcance = Depends(alcance)):
    """Saca a una persona del grupo (conserva su área)."""
    g = _de_sede(db.get(Grupo, grupo_id), alc, "Grupo")
    u = db.get(Usuario, usuario_id)
    if not u or u.grupo_id != g.id:
        raise HTTPException(404, "Esa persona no está en el grupo")
    u.grupo_id = None
    auditar(db, "grupo_quitar_miembro", usuario_id=u.id, actor_id=admin.id, detalle=f"{u.nombre} sale de {g.nombre}")
    db.commit()
    from .. import rotacion
    rotacion.sincronizar(db, g.sede_id)
    return _grupo_out(db, g)


@router.put("/grupos/{grupo_id}/jefes", response_model=GrupoOut)
def asignar_jefes(grupo_id: int, data: AsignarJefes, db: Session = Depends(get_db), admin: Usuario = Depends(require_grupos),
                  alc: Alcance = Depends(alcance)):
    """Reemplaza los jefes del grupo: cualquiera de ellos ve a los integrantes en Mi equipo y aprueba sus solicitudes."""
    g = _de_sede(db.get(Grupo, grupo_id), alc, "Grupo")
    jefes = _jefes_validos(db, data.usuario_ids, g.sede_id)
    db.execute(GrupoJefe.__table__.delete().where(GrupoJefe.grupo_id == g.id))
    for j in jefes:
        db.add(GrupoJefe(grupo_id=g.id, usuario_id=j.id))
    auditar(db, "grupo_jefes", actor_id=admin.id, detalle=f"{g.nombre}: {', '.join(j.nombre for j in jefes) or 'sin jefes'}")
    db.commit()
    db.refresh(g)
    return _grupo_out(db, g)


def _jefes_validos(db: Session, ids: list[int], sede_id: int | None) -> list[Usuario]:
    ids = list(dict.fromkeys(ids))
    jefes = db.scalars(select(Usuario).where(Usuario.id.in_(ids))).all() if ids else []
    if len(jefes) != len(ids):
        raise HTTPException(404, "Alguno de los jefes no existe")
    malos = [j.nombre for j in jefes if not puede_aprobar_a(j, sede_id)]
    if malos:
        raise HTTPException(400, f"Solo pueden ser jefes personas activas marcadas como jefe en la sede: {', '.join(malos)}")
    return jefes


# ---------------- Áreas de la sede (independientes de los grupos) ----------------
def _subgrupo(db: Session, subgrupo_id: int, alc: Alcance) -> Subgrupo:
    return _de_sede(db.get(Subgrupo, subgrupo_id), alc, "Área")


def _area_out(db: Session, sg: Subgrupo) -> SubgrupoOut:
    out = SubgrupoOut.model_validate(sg)
    out.sede_nombre = sg.sede.nombre if sg.sede else None
    filas = db.execute(select(Grupo.nombre, func.count(Usuario.id)).select_from(Usuario)
                       .outerjoin(Grupo, Grupo.id == Usuario.grupo_id)
                       .where(Usuario.subgrupo_id == sg.id, Usuario.activo.is_(True)).group_by(Grupo.nombre)).all()
    out.por_grupo = {(n or "Sin grupo"): c for n, c in sorted(filas, key=lambda f: (f[0] is None, f[0] or ""))}
    out.total_miembros = sum(out.por_grupo.values())
    out.jefes_por_grupo = _jefes_por_grupo(db, sg)
    return out


def _jefes_area_grupo(db: Session, sg_id: int, g_id: int) -> list[dict]:
    return [{"id": j.id, "nombre": j.nombre} for j in db.scalars(
        select(Usuario).join(AreaGrupoJefe, AreaGrupoJefe.usuario_id == Usuario.id)
        .where(AreaGrupoJefe.subgrupo_id == sg_id, AreaGrupoJefe.grupo_id == g_id).order_by(Usuario.nombre))]


def _jefes_por_grupo(db: Session, sg: Subgrupo) -> list[dict]:
    """Por cada grupo con integrantes del área (o con jefes propios en ella): sus jefes del área en ese grupo."""
    cuenta = dict(db.execute(select(Usuario.grupo_id, func.count(Usuario.id)).where(
        Usuario.subgrupo_id == sg.id, Usuario.activo.is_(True), Usuario.grupo_id.is_not(None)).group_by(Usuario.grupo_id)).all())
    con_jefes = set(db.scalars(select(AreaGrupoJefe.grupo_id).where(AreaGrupoJefe.subgrupo_id == sg.id)))
    grupos = db.scalars(select(Grupo).where(Grupo.id.in_(set(cuenta) | con_jefes)).order_by(Grupo.nombre)) if cuenta or con_jefes else []
    return [{"grupo_id": g.id, "grupo": g.nombre, "color": g.color, "empleados": cuenta.get(g.id, 0),
             "jefes": _jefes_area_grupo(db, sg.id, g.id)} for g in grupos]


def _jefes_area_de_grupo(db: Session, g: Grupo) -> list[dict]:
    """Áreas con integrantes en el grupo (o con jefes propios en él): sus jefes en el grupo y los de toda el área."""
    cuenta = dict(db.execute(select(Usuario.subgrupo_id, func.count(Usuario.id)).where(
        Usuario.grupo_id == g.id, Usuario.activo.is_(True), Usuario.subgrupo_id.is_not(None)).group_by(Usuario.subgrupo_id)).all())
    con_jefes = set(db.scalars(select(AreaGrupoJefe.subgrupo_id).where(AreaGrupoJefe.grupo_id == g.id)))
    ids = set(cuenta) | con_jefes
    areas = db.scalars(select(Subgrupo).where(Subgrupo.id.in_(ids)).order_by(Subgrupo.nombre)) if ids else []
    return [{"subgrupo_id": sg.id, "area": sg.nombre, "empleados": cuenta.get(sg.id, 0),
             "jefes": _jefes_area_grupo(db, sg.id, g.id),
             "jefes_area": [{"id": j.id, "nombre": j.nombre} for j in sg.jefes]} for sg in areas]


@router.get("/grupos/{grupo_id}/jefes-area")
def jefes_area_de_grupo(grupo_id: int, db: Session = Depends(get_db), alc: Alcance = Depends(alcance)):
    """Jefes por área del grupo (p. ej. Accesorios del Grupo A)."""
    return _jefes_area_de_grupo(db, _de_sede(db.get(Grupo, grupo_id), alc, "Grupo"))


@router.put("/grupos/{grupo_id}/areas/{subgrupo_id}/jefes")
def asignar_jefes_area_grupo(grupo_id: int, subgrupo_id: int, data: AsignarJefes, db: Session = Depends(get_db),
                             admin: Usuario = Depends(require_grupos), alc: Alcance = Depends(alcance)):
    """Reemplaza los jefes del área dentro del grupo: atienden solo a los integrantes del área que son del grupo. Sin
    ninguno, a esos integrantes los atienden los jefes de toda el área."""
    g = _de_sede(db.get(Grupo, grupo_id), alc, "Grupo")
    sg = _subgrupo(db, subgrupo_id, alc)
    if sg.sede_id != g.sede_id:
        raise HTTPException(422, "El área y el grupo son de sedes distintas.")
    jefes = _jefes_validos(db, data.usuario_ids, g.sede_id)
    db.execute(AreaGrupoJefe.__table__.delete().where(AreaGrupoJefe.grupo_id == g.id, AreaGrupoJefe.subgrupo_id == sg.id))
    for j in jefes:
        db.add(AreaGrupoJefe(subgrupo_id=sg.id, grupo_id=g.id, usuario_id=j.id))
    auditar(db, "area_grupo_jefes", actor_id=admin.id,
            detalle=f"{sg.nombre} del {g.nombre}: {', '.join(j.nombre for j in jefes) or 'sin jefes'}")
    db.commit()
    return _jefes_area_de_grupo(db, g)


def _areas(db: Session, alc: Alcance) -> list[SubgrupoOut]:
    return [_area_out(db, sg) for sg in db.scalars(select(Subgrupo).where(alc.filtro(Subgrupo.sede_id)).order_by(Subgrupo.nombre))]


def _nombre_area(db: Session, nombre: str, sede_id: int | None, propio: int | None = None) -> str:
    """El área es un departamento del catálogo (si falta, se agrega) y no se repite en la sede."""
    nombre = deptos.asegurar(db, nombre)
    otra = db.scalar(select(Subgrupo.id).where(Subgrupo.sede_id == sede_id, Subgrupo.nombre == nombre))
    if otra and otra != propio:
        raise HTTPException(409, f"Ya existe el área {nombre} en la sede")
    return nombre


@router.get("/areas", response_model=list[SubgrupoOut])
def listar_areas(db: Session = Depends(get_db), _=Depends(require_permiso("configuracion.grupos", "empleados.editar")),
                 alc: Alcance = Depends(alcance)):
    return _areas(db, alc)


@router.post("/areas", response_model=SubgrupoOut, status_code=201)
def crear_area(data: SubgrupoIn, db: Session = Depends(get_db), admin: Usuario = Depends(require_grupos),
               alc: Alcance = Depends(alcance)):
    sg = Subgrupo(sede_id=alc.defecto, nombre=_nombre_area(db, data.nombre, alc.defecto))
    db.add(sg)
    auditar(db, "area_creada", actor_id=admin.id, detalle=sg.nombre)
    db.commit()
    return _area_out(db, sg)


@router.put("/subgrupos/{subgrupo_id}", response_model=SubgrupoOut)
def renombrar_subgrupo(subgrupo_id: int, data: SubgrupoIn, db: Session = Depends(get_db), admin: Usuario = Depends(require_grupos),
                       alc: Alcance = Depends(alcance)):
    """Cambia el departamento del área; sus integrantes pasan a ese departamento."""
    sg = _subgrupo(db, subgrupo_id, alc)
    nombre = _nombre_area(db, data.nombre, sg.sede_id, sg.id)
    if nombre != sg.nombre:
        auditar(db, "area_renombrada", actor_id=admin.id, detalle=f"{sg.nombre} → {nombre}")
        sg.nombre = nombre
        for u in db.scalars(select(Usuario).where(Usuario.subgrupo_id == sg.id)):
            u.departamento = nombre
    db.commit()
    return _area_out(db, sg)


@router.delete("/subgrupos/{subgrupo_id}", status_code=204)
def borrar_subgrupo(subgrupo_id: int, db: Session = Depends(get_db), admin: Usuario = Depends(require_grupos),
                    alc: Alcance = Depends(alcance)):
    """Sus integrantes conservan su grupo (y su departamento); quedan a cargo de los jefes del grupo."""
    sg = _subgrupo(db, subgrupo_id, alc)
    for u in db.scalars(select(Usuario).where(Usuario.subgrupo_id == sg.id)):
        u.subgrupo_id = None
    auditar(db, "area_eliminada", actor_id=admin.id, detalle=sg.nombre)
    db.delete(sg)
    db.commit()


@router.put("/subgrupos/{subgrupo_id}/jefes", response_model=SubgrupoOut)
def asignar_jefes_subgrupo(subgrupo_id: int, data: AsignarJefes, db: Session = Depends(get_db),
                           admin: Usuario = Depends(require_grupos), alc: Alcance = Depends(alcance)):
    sg = _subgrupo(db, subgrupo_id, alc)
    jefes = _jefes_validos(db, data.usuario_ids, sg.sede_id)
    db.execute(SubgrupoJefe.__table__.delete().where(SubgrupoJefe.subgrupo_id == sg.id))
    for j in jefes:
        db.add(SubgrupoJefe(subgrupo_id=sg.id, usuario_id=j.id))
    auditar(db, "area_jefes", actor_id=admin.id,
            detalle=f"{sg.nombre}: {', '.join(j.nombre for j in jefes) or 'sin jefes'}")
    db.commit()
    db.refresh(sg)
    return _area_out(db, sg)


@router.put("/subgrupos/{subgrupo_id}/miembros", response_model=SubgrupoOut)
def asignar_miembros_subgrupo(subgrupo_id: int, data: AsignarMiembros, db: Session = Depends(get_db),
                              admin: Usuario = Depends(require_grupos), alc: Alcance = Depends(alcance)):
    """Reemplaza los integrantes del área (personal de planta de la sede, de cualquier grupo o sin grupo). Conservan su
    grupo; toman el departamento del área. Quien se quita del área queda sin área."""
    sg = _subgrupo(db, subgrupo_id, alc)
    nuevos = db.scalars(select(Usuario).where(Usuario.id.in_(data.usuario_ids))).all() if data.usuario_ids else []
    otra_sede = [u.nombre for u in nuevos if u.sede_id != sg.sede_id]
    if otra_sede:
        raise HTTPException(400, f"Solo empleados de la sede del área: {', '.join(otra_sede)}")
    no_planta = [u.nombre for u in nuevos if u.rol != ROL_PLANTA]
    if no_planta:
        raise HTTPException(400, f"Solo se pueden asignar empleados de planta: {', '.join(no_planta)}")
    for u in db.scalars(select(Usuario).where(Usuario.subgrupo_id == sg.id)):
        if u.id not in data.usuario_ids:
            u.subgrupo_id = None
    for u in nuevos:
        u.subgrupo_id, u.departamento = sg.id, sg.nombre
    auditar(db, "area_integrantes", actor_id=admin.id, detalle=f"{sg.nombre}: {len(nuevos)} integrante(s)")
    db.commit()
    return _area_out(db, sg)


@router.post("/subgrupos/{subgrupo_id}/miembros/agregar", response_model=SubgrupoOut)
def agregar_miembros_subgrupo(subgrupo_id: int, data: AsignarMiembros, db: Session = Depends(get_db),
                              admin: Usuario = Depends(require_grupos), alc: Alcance = Depends(alcance)):
    """Agrega personas al área sin tocar a los que ya están (si estaban en otra área, se cambian a esta)."""
    sg = _subgrupo(db, subgrupo_id, alc)
    nuevos = db.scalars(select(Usuario).where(Usuario.id.in_(data.usuario_ids))).all() if data.usuario_ids else []
    if not nuevos:
        raise HTTPException(400, "Elige al menos a una persona")
    if otra_sede := [u.nombre for u in nuevos if u.sede_id != sg.sede_id]:
        raise HTTPException(400, f"Solo empleados de la sede del área: {', '.join(otra_sede)}")
    if no_planta := [u.nombre for u in nuevos if u.rol != ROL_PLANTA]:
        raise HTTPException(400, f"Solo se pueden asignar empleados de planta: {', '.join(no_planta)}")
    for u in nuevos:
        u.subgrupo_id, u.departamento = sg.id, sg.nombre
        auditar(db, "area_agregar_miembro", usuario_id=u.id, actor_id=admin.id, detalle=f"{u.nombre} entra a {sg.nombre}")
    db.commit()
    return _area_out(db, sg)


@router.delete("/subgrupos/{subgrupo_id}/miembros/{usuario_id}", response_model=SubgrupoOut)
def quitar_miembro_subgrupo(subgrupo_id: int, usuario_id: int, db: Session = Depends(get_db),
                            admin: Usuario = Depends(require_grupos), alc: Alcance = Depends(alcance)):
    """Saca a una persona del área (conserva su grupo y queda sin área)."""
    sg = _subgrupo(db, subgrupo_id, alc)
    u = db.get(Usuario, usuario_id)
    if not u or u.subgrupo_id != sg.id:
        raise HTTPException(404, "Esa persona no está en el área")
    u.subgrupo_id = None
    auditar(db, "area_quitar_miembro", usuario_id=u.id, actor_id=admin.id, detalle=f"{u.nombre} sale de {sg.nombre}")
    db.commit()
    return _area_out(db, sg)


def _validar_grupo(data: GrupoIn, db: Session | None = None, sede_id: int | None = None):
    if data.tipo_ciclo == "rotativo" and not data.fecha_inicio_ciclo:
        raise HTTPException(400, "Un ciclo rotativo requiere la fecha de inicio del ciclo")
    if data.tipo_ciclo == "patron":
        if not data.fecha_inicio_ciclo or data.fecha_inicio_ciclo.weekday() != 0:
            raise HTTPException(400, "El rol por patrón empieza un lunes: elige la fecha de inicio")
        if not data.patron or len(data.patron) % 7:
            raise HTTPException(400, "El rol por patrón se captura por semanas completas (de lunes a domingo)")
        if not any(data.patron):
            raise HTTPException(400, "El rol por patrón necesita al menos un día de trabajo")
        if db is not None:
            validos = set(db.scalars(select(Turno.id).where(Turno.sede_id == sede_id)))
            if any(x and x not in validos for x in data.patron):
                raise HTTPException(400, "El rol por patrón usa turnos que no son de la sede del grupo")
    if data.tipo_ciclo == "semanal" and not data.dias_semana.strip():
        raise HTTPException(400, "Selecciona al menos un día de la semana")



# ---------------- Festivos ----------------
@router.get("/festivos", response_model=list[FestivoOut])
def listar_festivos(anio: int | None = None, db: Session = Depends(get_db), alc: Alcance = Depends(alcance)):
    q = select(Festivo).where(alc.filtro(Festivo.sede_id)).order_by(Festivo.fecha)
    if anio:
        q = q.where(func.extract("year", Festivo.fecha) == anio)
    return db.scalars(q).all()


@router.post("/festivos", response_model=FestivoOut, status_code=201)
def crear_festivo(data: FestivoIn, db: Session = Depends(get_db), actor: Usuario = Depends(require_festivos),
                  alc: Alcance = Depends(alcance)):
    antes = festivos_antes(db, alc.defecto, {data.fecha})
    f = Festivo(**data.model_dump(), sede_id=alc.defecto)
    db.add(f)
    # Quien ya tenía vacaciones ese día deja de gastarlo (se le regresa a su saldo)
    ajustar_vacaciones_por_festivos(db, alc.defecto, {data.fecha}, antes, actor_id=getattr(actor, "id", None))
    db.commit()
    return f


@router.put("/festivos/{festivo_id}", response_model=FestivoOut)
def editar_festivo(festivo_id: int, data: FestivoIn, db: Session = Depends(get_db), actor: Usuario = Depends(require_festivos),
                   alc: Alcance = Depends(alcance)):
    f = _de_sede(db.get(Festivo, festivo_id), alc, "Festivo")
    fechas = {f.fecha, data.fecha}
    antes = festivos_antes(db, f.sede_id, fechas)
    for k, v in data.model_dump().items():
        setattr(f, k, v)
    ajustar_vacaciones_por_festivos(db, f.sede_id, fechas, antes, actor_id=getattr(actor, "id", None))
    db.commit()
    return f


@router.delete("/festivos/{festivo_id}", status_code=204)
def borrar_festivo(festivo_id: int, db: Session = Depends(get_db), actor: Usuario = Depends(require_festivos),
                   alc: Alcance = Depends(alcance)):
    f = _de_sede(db.get(Festivo, festivo_id), alc, "Festivo")
    sede_id, fechas = f.sede_id, {f.fecha}
    antes = festivos_antes(db, sede_id, fechas)
    db.delete(f)
    # Quien tenía vacaciones ese día vuelve a gastarlo (ya no es festivo)
    ajustar_vacaciones_por_festivos(db, sede_id, fechas, antes, actor_id=getattr(actor, "id", None))
    db.commit()


# ---------------- Tabla de antigüedad ----------------
def _tabla(db: Session, sede_id: int) -> dict:
    filas, propia = reglas_de_sede(db, sede_id)
    sede = db.get(Sede, sede_id)
    return {"sede_id": sede_id, "sede_nombre": sede.nombre if sede else None, "propia": propia,
            "principal": sede_principal(db).nombre, "reglas": [ReglaOut.model_validate(r) for r in filas]}


@router.get("/reglas-antiguedad")
def listar_reglas(db: Session = Depends(get_db), alc: Alcance = Depends(alcance)):
    """Tabla de días por antigüedad de la sede activa (o la de la sede principal si no tiene una propia)."""
    return _tabla(db, alc.defecto)


@router.delete("/reglas-antiguedad")
def usar_tabla_principal(db: Session = Depends(get_db), _=Depends(require_vacaciones), alc: Alcance = Depends(alcance)):
    """La sede deja de tener tabla propia y vuelve a usar la de la sede principal."""
    if alc.defecto == sede_principal(db).id:
        raise HTTPException(400, "La sede principal siempre tiene su propia tabla.")
    for r in db.scalars(select(ReglaAntiguedad).where(ReglaAntiguedad.sede_id == alc.defecto)):
        db.delete(r)
    db.commit()
    return _tabla(db, alc.defecto)


@router.put("/reglas-antiguedad")
def reemplazar_reglas(data: list[ReglaIn], db: Session = Depends(get_db), _=Depends(require_vacaciones),
                      alc: Alcance = Depends(alcance)):
    """Reemplaza la tabla de días por antigüedad de la sede activa."""
    sede_id = alc.defecto
    if not data:
        raise HTTPException(400, "La tabla debe tener al menos un rango.")
    orden = sorted(data, key=lambda r: r.anios_desde)
    for i, r in enumerate(orden):
        if r.anios_hasta < r.anios_desde:
            raise HTTPException(400, f"Rango inválido {r.anios_desde}-{r.anios_hasta}")
        if i and r.anios_desde <= orden[i - 1].anios_hasta:
            raise HTTPException(400, "Los rangos de años no deben traslaparse")
    for r in db.scalars(select(ReglaAntiguedad).where(ReglaAntiguedad.sede_id == sede_id)):
        db.delete(r)
    db.flush()
    for r in orden:
        db.add(ReglaAntiguedad(**r.model_dump(), sede_id=sede_id))
    db.commit()
    return _tabla(db, sede_id)


def _404(nombre: str):
    raise HTTPException(404, f"{nombre} no encontrado")


def _de_sede(obj, alc: Alcance, nombre: str):
    """El registro debe existir y pertenecer a una sede que el usuario administra."""
    if obj is None or not alc.permite(obj.sede_id):
        _404(nombre)
    return obj


# ---------- Departamentos (catálogo común a todas las sedes) ----------
class DepartamentoIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    activo: bool = True


def _uso_departamento(db: Session, nombre: str) -> tuple[int, int]:
    """Empleados activos y permisos que tienen ese departamento."""
    empleados = db.scalar(select(func.count()).select_from(Usuario)
                          .where(Usuario.departamento == nombre, Usuario.activo.is_(True))) or 0
    permisos = db.scalar(select(func.count()).select_from(Permiso).where(Permiso.departamento == nombre)) or 0
    return empleados, permisos


def _areas_de(db: Session, nombre: str) -> list[str]:
    """Sedes que tienen un área con ese departamento."""
    return [s or "Sin sede" for s in db.scalars(select(Sede.nombre).select_from(Subgrupo).outerjoin(Sede, Sede.id == Subgrupo.sede_id)
                                                 .where(Subgrupo.nombre == nombre).order_by(Sede.nombre))]


def _departamento_out(db: Session, d: Departamento) -> dict:
    empleados, permisos = _uso_departamento(db, d.nombre)
    return {"id": d.id, "nombre": d.nombre, "activo": d.activo, "empleados": empleados, "permisos": permisos,
            "areas": _areas_de(db, d.nombre)}


def _nombre_libre(db: Session, nombre: str, propio: int | None = None) -> str:
    nombre = " ".join(nombre.split())
    if not nombre:
        raise HTTPException(422, "Escribe el nombre del departamento")
    for d in db.scalars(select(Departamento)):
        if d.id != propio and deptos.clave(d.nombre) == deptos.clave(nombre):
            raise HTTPException(409, f"Ya existe el departamento «{d.nombre}»")
    return nombre


@router.get("/departamentos/catalogo")
def catalogo_departamentos(db: Session = Depends(get_db), _=Depends(require_departamentos)):
    """Catálogo completo (activos y desactivados) con cuántos empleados y permisos usan cada departamento."""
    deptos.sembrar(db)
    filas = sorted(db.scalars(select(Departamento)), key=lambda d: deptos.clave(d.nombre))
    return [_departamento_out(db, d) for d in filas]


@router.post("/departamentos", status_code=201)
def crear_departamento(data: DepartamentoIn, db: Session = Depends(get_db), user: Usuario = Depends(require_departamentos)):
    deptos.sembrar(db)
    d = Departamento(nombre=_nombre_libre(db, data.nombre), activo=data.activo)
    db.add(d)
    auditar(db, "departamento_creado", actor_id=user.id, detalle=d.nombre)
    _commit(db, "Ya existe un departamento con ese nombre")
    deptos.invalidar()
    return _departamento_out(db, d)


@router.put("/departamentos/{depto_id}")
def editar_departamento(depto_id: int, data: DepartamentoIn, db: Session = Depends(get_db),
                        user: Usuario = Depends(require_departamentos)):
    """Renombrar (los empleados y permisos que lo tienen pasan al nombre nuevo) o activar / desactivar."""
    d = db.get(Departamento, depto_id)
    if not d:
        raise HTTPException(404, "Departamento no encontrado")
    nombre = _nombre_libre(db, data.nombre, d.id)
    if nombre != d.nombre:
        for modelo in (Usuario, Permiso):
            db.query(modelo).filter(modelo.departamento == d.nombre).update(
                {modelo.departamento: nombre}, synchronize_session=False)
        # Las áreas de los grupos con ese departamento también cambian de nombre
        db.query(Subgrupo).filter(Subgrupo.nombre == d.nombre).update({Subgrupo.nombre: nombre}, synchronize_session=False)
        auditar(db, "departamento_renombrado", actor_id=user.id, detalle=f"{d.nombre} → {nombre}")
        d.nombre = nombre
    if data.activo != d.activo:
        auditar(db, "departamento_activado" if data.activo else "departamento_desactivado", actor_id=user.id, detalle=d.nombre)
        d.activo = data.activo
    _commit(db, "Ya existe un departamento con ese nombre")
    deptos.invalidar()
    return _departamento_out(db, d)


@router.delete("/departamentos/{depto_id}", status_code=204)
def borrar_departamento(depto_id: int, db: Session = Depends(get_db), user: Usuario = Depends(require_departamentos)):
    """Solo si nadie lo usa; si ya tiene empleados o permisos, se desactiva en su lugar."""
    d = db.get(Departamento, depto_id)
    if not d:
        raise HTTPException(404, "Departamento no encontrado")
    empleados, permisos = _uso_departamento(db, d.nombre)
    antiguos = db.scalar(select(func.count()).select_from(Usuario).where(Usuario.departamento == d.nombre)) or 0
    if empleados or permisos or antiguos:
        raise HTTPException(409, f"«{d.nombre}» ya tiene empleados o permisos registrados: desactívalo en lugar de eliminarlo.")
    if _areas_de(db, d.nombre):
        raise HTTPException(409, f"«{d.nombre}» es un área de {', '.join(_areas_de(db, d.nombre))}: quita el área antes de eliminarlo.")
    if db.scalar(select(func.count()).select_from(Departamento)) <= 1:
        raise HTTPException(409, "Debe quedar al menos un departamento")
    auditar(db, "departamento_eliminado", actor_id=user.id, detalle=d.nombre)
    db.delete(d)
    db.commit()
    deptos.invalidar()
