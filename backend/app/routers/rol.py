"""Rol de turnos por semana.

En el calendario de Configuración → Rol de turnos se asigna a cada grupo, semana por semana, el turno que trabaja y en
qué días (lunes a domingo); opcionalmente cambia de turno en automático cada N semanas (p. ej. Día → Noche) hasta una
fecha. Ninguna semana puede pasar de la jornada máxima de la sede (48 h; 46 h desde 2027): los festivos que caen en
un día de trabajo cuentan como trabajados (se pagan). Las semanas asignadas mandan en los días hábiles del grupo y en
el turno de sus integrantes; lo consultan el calendario general y cada operario en su propio calendario.

Un área dentro de un grupo (p. ej. Accesorios del Grupo A) puede tener su propio turno y días en una semana: sus
integrantes trabajan eso en lugar de lo del grupo; en las semanas sin asignar, siguen a su grupo.
"""
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import reglas, rotacion
from ..accesos import puede
from ..database import get_db
from ..models import Festivo, Grupo, RolSemana, RolSemanaArea, Sede, Subgrupo, Turno, Usuario
from ..security import auditar, get_current_user, require_permiso
from ..sedes import Alcance, alcance, hoy_de
from ..services import jornada_de

router = APIRouter(prefix="/api", tags=["rol de turnos"])
EDITAR = "configuracion.rol"
MAX_DIAS = 400
MAX_SEMANAS = 60


def _turno_out(t: Turno) -> dict:
    return {"id": t.id, "nombre": t.nombre, "hora_entrada": t.hora_entrada.strftime("%H:%M"),
            "hora_salida": t.hora_salida.strftime("%H:%M"), "horas_jornada": t.horas_jornada, "activo": t.activo,
            "en_rol": t.en_rol, "fijo": t.fijo, "horas_semana": t.horas_semana}


def _lunes(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _dias_txt(dias) -> str:
    return ",".join(str(x) for x in sorted(dias))


def _semana_out(s: RolSemana | RolSemanaArea) -> dict:
    return {"grupo_id": s.grupo_id, "subgrupo_id": getattr(s, "subgrupo_id", None), "lunes": s.lunes.isoformat(),
            "numero": s.lunes.isocalendar().week, "turno_id": s.turno_id,
            "dias": list(reglas.parse_dias_semana(s.dias)) if s.dias else []}


def _dias(g: Grupo, desde: date, hasta: date, subgrupo_id: int | None = None) -> dict[str, int]:
    """{fecha: turno_id} de las semanas asignadas del rango (0 = descansa); las fechas sin semana asignada no van.
    Con `subgrupo_id`, las del área dentro del grupo."""
    dias = {}
    for s in ([x for x in g.rol_areas if x.subgrupo_id == subgrupo_id] if subgrupo_id else g.rol_semanas):
        trabaja = set(reglas.parse_dias_semana(s.dias)) if s.dias else set()
        for i in range(7):
            d = s.lunes + timedelta(days=i)
            if desde <= d <= hasta:
                dias[d.isoformat()] = (s.turno_id or 0) if i in trabaja else 0
    return dias


def _festivos(db: Session, sede_id: int | None, desde: date, hasta: date) -> dict[date, str]:
    """Festivos de la sede que aplican a planta."""
    return {f.fecha: f.nombre for f in db.scalars(select(Festivo).where(
        Festivo.sede_id == sede_id, Festivo.fecha >= desde, Festivo.fecha <= hasta, Festivo.aplica_a.in_(["todos", "planta"])))}


def _rango(desde: date, hasta: date):
    if hasta < desde or (hasta - desde).days > MAX_DIAS:
        raise HTTPException(400, "Rango de fechas no válido")


@router.get("/rol")
def ver_rol(desde: date, hasta: date, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user),
            alc: Alcance = Depends(alcance)):
    """Semanas asignadas a los grupos de la sede (para Rol de turnos y el calendario general)."""
    if not (user.es_jefe or puede(user, EDITAR, "configuracion.grupos", "calendario.general")):
        raise HTTPException(403, "No tienes permiso para ver el rol de turnos")
    _rango(desde, hasta)
    sede = db.get(Sede, alc.defecto)
    grupos = list(db.scalars(select(Grupo).where(Grupo.sede_id == alc.defecto, Grupo.activo.is_(True)).order_by(Grupo.nombre)))
    turnos = db.scalars(select(Turno).where(Turno.sede_id == alc.defecto).order_by(Turno.id))
    ids = [g.id for g in grupos]
    semanas = db.scalars(select(RolSemana).where(RolSemana.grupo_id.in_(ids),
                                                 RolSemana.lunes >= _lunes(desde), RolSemana.lunes <= hasta)
                         .order_by(RolSemana.lunes, RolSemana.grupo_id))
    de_areas = db.scalars(select(RolSemanaArea).where(RolSemanaArea.grupo_id.in_(ids),
                                                      RolSemanaArea.lunes >= _lunes(desde), RolSemanaArea.lunes <= hasta)
                          .order_by(RolSemanaArea.lunes, RolSemanaArea.grupo_id, RolSemanaArea.subgrupo_id))
    areas = list(db.scalars(select(Subgrupo).where(Subgrupo.sede_id == alc.defecto).order_by(Subgrupo.nombre)))
    return {
        "turnos": [_turno_out(t) for t in turnos],
        "grupos": [{"id": g.id, "nombre": g.nombre, "color": g.color, "sede_id": g.sede_id,
                    "total_miembros": db.scalar(select(func.count(Usuario.id)).where(Usuario.grupo_id == g.id,
                                                                                     Usuario.activo.is_(True))) or 0,
                    "dias": _dias(g, desde, hasta), "cambios": [], "areas": _areas_grupo(db, g, areas, desde, hasta)}
                   for g in grupos],
        "areas": [{"id": a.id, "nombre": a.nombre} for a in areas],
        "semanas": [_semana_out(s) for s in [*semanas, *de_areas]],
        "festivos": [{"fecha": f.isoformat(), "nombre": n} for f, n in sorted(_festivos(db, alc.defecto, desde, hasta).items())],
        "jornada_maxima": [{"desde": d.isoformat(), "horas": h}
                           for d, h in reglas.parse_jornada_maxima(sede.jornada_maxima if sede else None)],
        "puede_editar": puede(user, EDITAR),
    }


def _areas_grupo(db: Session, g: Grupo, areas: list[Subgrupo], desde: date, hasta: date) -> list[dict]:
    """Áreas con integrantes en el grupo o con su propio rol en el rango (`dias` vacío: siguen a su grupo)."""
    cuenta = dict(db.execute(select(Usuario.subgrupo_id, func.count(Usuario.id)).where(
        Usuario.grupo_id == g.id, Usuario.activo.is_(True), Usuario.subgrupo_id.is_not(None)).group_by(Usuario.subgrupo_id)).all())
    con_rol = {s.subgrupo_id for s in g.rol_areas if _lunes(desde) <= s.lunes <= hasta}
    return [{"subgrupo_id": a.id, "nombre": a.nombre, "total_miembros": cuenta.get(a.id, 0),
             "dias": _dias(g, desde, hasta, a.id)} for a in areas if a.id in con_rol or cuenta.get(a.id)]


class Renglon(BaseModel):
    grupo_id: int
    subgrupo_id: int | None = None                   # área dentro del grupo (vacío: el grupo)


class AsignacionGrupo(Renglon):
    turno_id: int
    dias: list[int] = Field(min_length=1, max_length=7)   # 0 = lunes ... 6 = domingo

    @field_validator("dias")
    @classmethod
    def _dias_validos(cls, v: list[int]) -> list[int]:
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("días de la semana de 0 (lunes) a 6 (domingo)")
        return sorted(set(v))


class ModoSemanas(BaseModel):
    # semana: solo esa semana; repetir: igual cada semana; rotar: se pasan los turnos cada N semanas
    modo: Literal["semana", "repetir", "rotar"] = "semana"
    cada_semanas: int = Field(1, ge=1, le=12)
    hasta: date | None = None                        # con repetir o rotar; vacío = fin de año
    luego: list[int] = Field([], max_length=2)       # al rotar: horarios a los que pasan después (p. ej. todos en Día → Noche)


class ModoArea(ModoSemanas):
    subgrupo_id: int  # cómo siguen las semanas siguientes los horarios propios de esa área (sus grupos rotan entre sí)


class AsignarSemanas(BaseModel):
    desde: date                                      # cualquier día de la primera semana
    grupos: list[AsignacionGrupo] = Field([], max_length=60)   # grupos y áreas dentro de un grupo
    quitar: list[Renglon] = Field([], max_length=60)            # renglones que se quitan de esa semana
    # semana: solo esa semana; repetir: igual cada semana; rotar: los grupos se pasan los turnos cada N semanas
    modo: Literal["semana", "repetir", "rotar"] = "semana"
    cada_semanas: int = Field(1, ge=1, le=12)
    hasta: date | None = None                        # con repetir o rotar; vacío = fin de año
    luego: list[int] = Field([], max_length=2)       # al rotar: horarios a los que pasan después (p. ej. todos en Día → Noche)
    areas: list[ModoArea] = Field([], max_length=40)  # cada área con horario propio, con su propio modo
    reemplazar: bool = False                         # reemplaza lo que ya estaba asignado


def _clave(x) -> tuple[int, int | None]:
    return (x.grupo_id, x.subgrupo_id or None)


def _grupo_de(db: Session, grupo_id: int, alc: Alcance) -> Grupo:
    g = db.get(Grupo, grupo_id)
    if g is None or not alc.permite(g.sede_id) or not g.activo:
        raise HTTPException(404, "Grupo activo no encontrado")
    return g


def _area_de(db: Session, g: Grupo, subgrupo_id: int | None) -> Subgrupo | None:
    if not subgrupo_id:
        return None
    sg = db.get(Subgrupo, subgrupo_id)
    if sg is None or sg.sede_id != g.sede_id:
        raise HTTPException(404, "Área no encontrada en la sede del grupo")
    return sg


def _plan(db: Session, data: AsignarSemanas, alc: Alcance) -> tuple[dict[int, Grupo], list[dict], list[int]]:
    """Las semanas que resultan, renglón por renglón (grupos y áreas dentro de un grupo), con sus horas, festivos
    trabajados y lo que ya tenían."""
    claves = [_clave(x) for x in data.grupos] + [_clave(x) for x in data.quitar]
    if len(set(claves)) != len(claves):
        raise HTTPException(400, "Cada grupo o área va una sola vez")
    if not claves:
        raise HTTPException(400, "Asigna el horario de al menos un grupo o área")
    grupos, areas, turnos = {}, {}, {}
    for x in [*data.grupos, *data.quitar]:
        g = grupos.get(x.grupo_id) or _grupo_de(db, x.grupo_id, alc)
        grupos[g.id] = g
        if sg := _area_de(db, g, x.subgrupo_id):
            areas[sg.id] = sg
    if len({g.sede_id for g in grupos.values()}) > 1:
        raise HTTPException(400, "Los grupos deben ser de la misma sede")
    for x in data.grupos:
        g = grupos[x.grupo_id]
        t = db.get(Turno, x.turno_id)
        # Un grupo, con los horarios del rol; un área dentro del grupo, con cualquier turno activo (p. ej. Oficina)
        if t is None or t.sede_id != g.sede_id or not t.activo or (not x.subgrupo_id and not t.en_rol):
            nombre = f"{g.nombre} · {areas[x.subgrupo_id].nombre}" if x.subgrupo_id else g.nombre
            raise HTTPException(400, f"Elige para {nombre} un horario del rol de su sede")
        turnos[t.id] = t
    # Al rotar, cada grupo pasa al siguiente de los horarios elegidos (en el orden de los grupos) y luego vuelve al suyo.
    # Un área con su propio modo rota entre los horarios de sus grupos; sin modo propio, sigue el general y no rota.
    # «luego» suma al ciclo horarios que nadie tiene esta semana: todos en Día y la siguiente todos en Noche.
    sede = next(iter(grupos.values())).sede_id

    def ciclo_de(propios: list[int], m: ModoSemanas, de_area: bool) -> list[int]:
        if m.modo != "rotar":
            return propios
        for tid in m.luego:
            t = turnos.get(tid) or db.get(Turno, tid)
            if t is None or t.sede_id != sede or not t.activo or (not de_area and not t.en_rol):
                raise HTTPException(400, "Elige para la rotación un horario del rol de su sede")
            turnos[t.id] = t
        return list(dict.fromkeys([*propios, *m.luego]))

    orden = ciclo_de(list(dict.fromkeys(x.turno_id for x in data.grupos if not x.subgrupo_id)), data, False)
    if data.modo == "rotar" and not 2 <= len(orden) <= 3:
        raise HTTPException(400, "Para cambiar de turno elige de 2 a 3 horarios distintos entre los grupos")
    por_area = {a.subgrupo_id: a for a in data.areas}
    if len(por_area) != len(data.areas):
        raise HTTPException(400, "Cada área va una sola vez")
    orden_area = {sid: ciclo_de(list(dict.fromkeys(x.turno_id for x in data.grupos if x.subgrupo_id == sid)), a, True)
                  for sid, a in por_area.items()}
    for sid, a in por_area.items():
        if a.modo == "rotar" and not 2 <= len(orden_area[sid]) <= 3:
            nombre = areas[sid].nombre if sid in areas else "el área"
            raise HTTPException(400, f"Para que {nombre} cambie de turno elige de 2 a 3 horarios distintos entre sus grupos")
    inicio = _lunes(data.desde)

    def fin_de(m: ModoSemanas) -> date | None:
        if m.modo == "semana":
            return None
        fin = m.hasta or date(inicio.year, 12, 31)
        if fin < inicio:
            raise HTTPException(400, "La fecha final es anterior a la semana elegida")
        return fin
    fin_general = fin_de(data)
    fin_area = {sid: fin_de(a) for sid, a in por_area.items()}
    fines = [f for f in [fin_general, *fin_area.values()] if f]
    n = (max(fines) - inicio).days // 7 + 1 if fines else 1
    if n > MAX_SEMANAS:
        raise HTTPException(400, f"Asigna como máximo {MAX_SEMANAS} semanas a la vez")
    sede_id = next(iter(grupos.values())).sede_id
    sede = db.get(Sede, sede_id)
    limites = reglas.parse_jornada_maxima(sede.jornada_maxima if sede else None)
    festivos = _festivos(db, sede_id, inicio, inicio + timedelta(weeks=n))
    semanas = []
    for k in range(n):
        lunes = inicio + timedelta(weeks=k)
        maximo = reglas.jornada_maxima_en(limites, lunes)  # la vigente al empezar la semana
        filas = []
        for x in data.grupos:
            g, sid = grupos[x.grupo_id], x.subgrupo_id or None
            # Cada renglón sigue el modo de su área (si tiene) o el general, hasta su fecha final
            propio = por_area.get(sid) if sid else None
            m, fin = (propio, fin_area[sid]) if propio else (data, fin_general)
            if k and (fin is None or lunes > fin):
                continue
            ciclo = orden_area[sid] if propio else orden
            rota = m.modo == "rotar" and (propio is not None or not sid)
            tid = ciclo[(ciclo.index(x.turno_id) + k // m.cada_semanas) % len(ciclo)] if rota else x.turno_id
            horas = turnos[tid].horas_jornada * len(x.dias)   # un festivo en día de trabajo cuenta como trabajado
            # Turno variable (producción): sus horas por semana son el mínimo. Turno fijo (p. ej. Oficina): el máximo.
            fijo = turnos[tid].fijo and turnos[tid].horas_semana
            minimo = None if fijo else turnos[tid].horas_semana
            tope = min(v for v in (maximo, turnos[tid].horas_semana if fijo else None) if v) if (maximo or fijo) else None
            previa = g.semana_area(sid, lunes) if sid else g.semana_rol(lunes)
            filas.append({
                "grupo_id": g.id, "subgrupo_id": sid, "grupo": f"{g.nombre} · {areas[sid].nombre}" if sid else g.nombre,
                "turno_id": tid, "turno": turnos[tid].nombre, "dias": x.dias,
                "horas": horas, "tope": tope, "excede": bool(tope and horas > tope),
                "minimo": minimo, "falta": bool(minimo and horas < minimo),
                "festivos": [(lunes + timedelta(days=i)).isoformat() for i in x.dias if lunes + timedelta(days=i) in festivos],
                "existente": _semana_out(previa) if previa else None,
            })
        if not filas and k:  # nadie tiene horario esa semana
            continue
        semanas.append({
            "lunes": lunes.isoformat(), "domingo": (lunes + timedelta(days=6)).isoformat(), "numero": lunes.isocalendar().week,
            "maximo": maximo, "grupos": filas,
            "festivos": [{"fecha": (lunes + timedelta(days=i)).isoformat(), "nombre": festivos[lunes + timedelta(days=i)]}
                         for i in range(7) if lunes + timedelta(days=i) in festivos],
        })
    return grupos, semanas, orden


def _excesos(semanas: list[dict]) -> list[str]:
    return [f"semana {s['numero']}: {f['grupo']} {f['horas']} h de {_h(f['tope'])} h" for s in semanas for f in s["grupos"] if f["excede"]]


def _h(x: float) -> str:
    return f"{x:g}"


def _faltantes(semanas: list[dict]) -> list[str]:
    return [f"semana {s['numero']}: {f['grupo']} {f['horas']} h de {_h(f['minimo'])} h" for s in semanas for f in s["grupos"] if f["falta"]]


@router.post("/rol/semanas/vista")
def vista_semanas(data: AsignarSemanas, db: Session = Depends(get_db), _=Depends(require_permiso(EDITAR)),
                  alc: Alcance = Depends(alcance)):
    """Cómo quedarían las semanas, sin guardar nada."""
    _, semanas, orden = _plan(db, data, alc)
    return {"semanas": semanas, "orden": orden, "excede": _excesos(semanas), "falta": _faltantes(semanas)}


@router.post("/rol/semanas")
def asignar_semanas(data: AsignarSemanas, request: Request, db: Session = Depends(get_db),
                    user: Usuario = Depends(require_permiso(EDITAR)), alc: Alcance = Depends(alcance)):
    """Asigna a los grupos su horario y sus días en la semana; opcionalmente se repite igual o rota cada N semanas."""
    grupos, semanas, _ = _plan(db, data, alc)
    if excede := _excesos(semanas):
        raise HTTPException(422, "Pasa del máximo de horas por semana: " + "; ".join(excede[:6]))
    if falta := _faltantes(semanas):
        raise HTTPException(422, "No llega al mínimo de horas por semana: " + "; ".join(falta[:6]))
    choque = sorted({s["numero"] for s in semanas for f in s["grupos"]
                     if f["existente"] and (f["existente"]["turno_id"], f["existente"]["dias"]) != (f["turno_id"], f["dias"])})
    if choque and not data.reemplazar:
        raise HTTPException(409, f"Ya hay turnos asignados en la{'s semanas' if len(choque) > 1 else ' semana'} "
                                 f"{', '.join(str(n) for n in choque[:10])}{'…' if len(choque) > 10 else ''}")
    for s in semanas:
        lunes = date.fromisoformat(s["lunes"])
        for f in s["grupos"]:
            g, sid = grupos[f["grupo_id"]], f["subgrupo_id"]
            fila = g.semana_area(sid, lunes) if sid else g.semana_rol(lunes)
            if fila is not None:
                fila.turno_id, fila.dias = f["turno_id"], _dias_txt(f["dias"])
            elif sid:
                g.rol_areas.append(RolSemanaArea(subgrupo_id=sid, lunes=lunes, turno_id=f["turno_id"], dias=_dias_txt(f["dias"])))
            else:
                g.rol_semanas.append(RolSemana(lunes=lunes, turno_id=f["turno_id"], dias=_dias_txt(f["dias"])))
    # Renglones que se dejaron vacíos: se quitan de la semana elegida (el área vuelve a seguir a su grupo)
    primera, ultima = semanas[0], semanas[-1]
    quitados = []
    for x in data.quitar:
        g, sid = grupos[x.grupo_id], x.subgrupo_id or None
        fila = g.semana_area(sid, date.fromisoformat(primera["lunes"])) if sid else g.semana_rol(date.fromisoformat(primera["lunes"]))
        if fila is not None:
            (g.rol_areas if sid else g.rol_semanas).remove(fila)
            quitados.append(f"{g.nombre} · {db.get(Subgrupo, sid).nombre}" if sid else g.nombre)
    como = {"semana": "", "repetir": " · se repite igual", "rotar": f" · cambian de turno cada {data.cada_semanas} sem."}[data.modo]
    auditar(db, "rol_semana", actor_id=user.id, request=request,
            detalle=f"Semana {primera['numero']}" + (f" a {ultima['numero']}" if len(semanas) > 1 else "") + ": "
            + ", ".join([f"{f['grupo']} {f['turno']}" for f in primera["grupos"]] + [f"{q} sin asignar" for q in quitados]) + como)
    db.commit()
    if date.fromisoformat(primera["lunes"]) <= hoy_de(user) <= date.fromisoformat(ultima["domingo"]):
        rotacion.sincronizar(db, next(iter(grupos.values())).sede_id)  # los integrantes toman hoy el turno de la semana
    return {"semanas": len(semanas), "grupos": len(grupos)}


@router.delete("/rol/semanas/{lunes}", status_code=204)
def quitar_semana(lunes: date, request: Request, db: Session = Depends(get_db),
                  user: Usuario = Depends(require_permiso(EDITAR)), alc: Alcance = Depends(alcance)):
    """Quita los turnos asignados a los grupos de la sede (y a sus áreas) en esa semana."""
    filas = [*db.scalars(select(RolSemana).join(Grupo, Grupo.id == RolSemana.grupo_id)
                         .where(Grupo.sede_id == alc.defecto, RolSemana.lunes == _lunes(lunes))),
             *db.scalars(select(RolSemanaArea).join(Grupo, Grupo.id == RolSemanaArea.grupo_id)
                         .where(Grupo.sede_id == alc.defecto, RolSemanaArea.lunes == _lunes(lunes)))]
    if not filas:
        raise HTTPException(404, "Esa semana no está asignada")
    for f in filas:
        db.delete(f)
    auditar(db, "rol_semana", actor_id=user.id, detalle=f"Semana {_lunes(lunes).isocalendar().week}: sin asignar", request=request)
    db.commit()


@router.get("/rol/mio")
def mi_rol(anio: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """El rol de mi grupo en el año: qué turno trabajo o si descanso cada día (para mi calendario)."""
    g = user.grupo
    if g is None or not jornada_de(user).usa_ciclo_grupo:
        return {"grupo": None, "turnos": [], "dias": {}}
    if not 2000 <= anio <= 2100:
        raise HTTPException(400, "Año no válido")
    dias = _dias(g, date(anio, 1, 1), date(anio, 12, 31))
    if user.subgrupo_id:  # las semanas que su área tiene su propio rol dentro del grupo
        dias.update(_dias(g, date(anio, 1, 1), date(anio, 12, 31), user.subgrupo_id))
    turnos = db.scalars(select(Turno).where(Turno.sede_id == g.sede_id).order_by(Turno.id))  # colores como en el rol
    return {"grupo": {"id": g.id, "nombre": g.nombre, "color": g.color}, "turnos": [_turno_out(t) for t in turnos],
            "dias": dias, "cambios": []}
