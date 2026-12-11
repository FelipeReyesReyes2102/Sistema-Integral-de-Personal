"""Horas extra y tiempo por tiempo.

- El jefe pide horas de más para una o varias personas a su cargo (fecha, horario, motivo y destino):
  «pago» = hora extra para nómina; «tiempo» = tiempo por tiempo, que paga horas que la persona debe.
- GH de la sede las autoriza o las rechaza (si las pide GH, quedan autorizadas).
- Pasado el día, el jefe confirma las horas reales: si fueron menos, cuenta lo real; nunca más de lo autorizado (lo de
  más va en otra solicitud). Sin confirmar, no cuenta.
- La deuda de horas nace de los permisos validados como «Reposición de tiempo» (por horas: sus horas; por días: las
  horas de su jornada en cada día laboral) y baja con cada tiempo por tiempo confirmado.
- La hora extra (pago) se clasifica según la Ley Federal del Trabajo: dobles hasta 3 h al día, 3 días y 9 h por
  semana; lo que pase de ahí, triples.
"""
from datetime import date, time, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import excel, reglas
from ..accesos import puede
from ..database import get_db
from ..models import VALIDADO, HoraExtra, Permiso, Usuario
from ..security import ahora, auditar, get_current_user
from ..sedes import Alcance, alcance, gestiona, hoy_de
from ..services import ciclo_de, del_grupo, empleado_visible, festivos_de, jornada_de

router = APIRouter(prefix="/api/horas-extra", tags=["horas extra"])

PEDIR, APROBAR, REPORTE, DEUDA = "horas_extra.pedir", "horas_extra.aprobar", "horas_extra.reporte", "horas_extra.deuda"
SOLICITADO, AUTORIZADO, RECHAZADO, CANCELADO = "solicitado", "autorizado", "rechazado", "cancelado"
MAX_HORAS = 12
DOBLES_DIA, DIAS_SEMANA, DOBLES_SEMANA = 3, 3, 9


def _a_cargo(jefe_id: int):
    """Su personal directo y los integrantes de los grupos de planta o áreas donde es jefe."""
    return or_(Usuario.jefe_id == jefe_id, Usuario.id.in_(del_grupo(jefe_id, ver=True)))


def _puede_pedir(user: Usuario) -> bool:
    return bool(user.es_jefe) or puede(user, PEDIR, APROBAR)


def _es_de_su_personal(db: Session, user: Usuario, emp: Usuario) -> bool:
    return db.scalar(select(Usuario.id).where(Usuario.id == emp.id, _a_cargo(user.id))) is not None


def _puede_pedir_para(db: Session, user: Usuario, emp: Usuario) -> bool:
    if emp.id == user.id or not emp.activo:
        return False
    return gestiona(user, emp.sede_id, APROBAR) or (_puede_pedir(user) and _es_de_su_personal(db, user, emp))


# ---------------- Deuda de horas (tiempo por tiempo) ----------------

def _horas_permiso(db: Session, p: Permiso) -> float:
    """Horas que deja a deber un permiso de reposición: por horas, las suyas; por días, la jornada de cada día laboral."""
    if p.fecha_fin:
        u = p.usuario
        dias = reglas.dias_laborales(p.fecha, p.fecha_fin, ciclo_de(u), festivos_de(db, u, p.fecha, p.fecha_fin))
        por_dia = (u.turno.horas_jornada if u.turno else None) or jornada_de(u).horas_dia
        return round(len(dias) * por_dia, 2)
    return round(p.horas or 0, 2)


def _reposiciones(db: Session, usuario_ids) -> list[Permiso]:
    return list(db.scalars(select(Permiso).where(
        Permiso.usuario_id.in_(usuario_ids), Permiso.estado == VALIDADO, Permiso.tipo_nomina == "reposicion")
        .order_by(Permiso.fecha)))


def deudas(db: Session, usuario_ids: list[int]) -> dict[int, dict]:
    """Por persona: horas generadas, pagadas (tiempo por tiempo confirmado), pendientes (pedidas sin confirmar),
    lo que debe y lo que todavía se puede pedir como tiempo por tiempo."""
    res = {i: {"generada": 0.0, "pagada": 0.0, "pendiente": 0.0} for i in usuario_ids}
    if not usuario_ids:
        return {}
    for p in _reposiciones(db, usuario_ids):
        res[p.usuario_id]["generada"] += _horas_permiso(db, p)
    q = select(HoraExtra).where(HoraExtra.usuario_id.in_(usuario_ids), HoraExtra.destino == "tiempo",
                                HoraExtra.estado.in_((SOLICITADO, AUTORIZADO)))
    for h in db.scalars(q):
        if h.horas_reales is not None:
            res[h.usuario_id]["pagada"] += h.horas_reales
        else:
            res[h.usuario_id]["pendiente"] += h.horas
    for d in res.values():
        d["debe"] = round(max(0.0, d["generada"] - d["pagada"]), 2)
        d["disponible"] = round(max(0.0, d["debe"] - d["pendiente"]), 2)
        for k in ("generada", "pagada", "pendiente"):
            d[k] = round(d[k], 2)
    return res


# ---------------- Clasificación de la Ley Federal del Trabajo ----------------

def _lunes(d: date) -> date:
    return d - timedelta(days=d.weekday())


def clasificar(dias: list[tuple[date, float]]) -> dict[date, dict]:
    """Horas extra pagadas de una persona por día → dobles y triples. Por semana: hasta 3 h al día en los primeros
    3 días con horas extra, sin pasar de 9 h, son dobles; lo demás, triples (y se marca que pasa del límite)."""
    res, semanas = {}, {}
    for d, h in sorted(dias):
        s = semanas.setdefault(_lunes(d), {"dias": 0, "dobles": 0.0})
        if h <= 0:
            continue
        s["dias"] += 1
        dobles = min(h, DOBLES_DIA, DOBLES_SEMANA - s["dobles"]) if s["dias"] <= DIAS_SEMANA else 0.0
        dobles = max(0.0, dobles)
        s["dobles"] += dobles
        res[d] = {"horas": round(h, 2), "dobles": round(dobles, 2), "triples": round(h - dobles, 2),
                  "excede": h > DOBLES_DIA or s["dias"] > DIAS_SEMANA or h - dobles > 0}
    return res


# ---------------- Salida ----------------

def _hora(t: time) -> str:
    return t.strftime("%H:%M")


def _situacion(h: HoraExtra, hoy: date) -> str:
    if h.estado == SOLICITADO:
        return "por_aprobar"
    if h.estado == AUTORIZADO:
        if h.horas_reales is not None:
            return "confirmada"
        return "por_confirmar" if h.fecha <= hoy else "autorizada"
    return h.estado  # rechazado | cancelado


def _out(db: Session, h: HoraExtra, user: Usuario) -> dict:
    u = h.usuario
    hoy = hoy_de(u)
    sit = _situacion(h, hoy)
    gh = gestiona(user, h.sede_id, APROBAR)
    suyo = h.solicitado_por_id == user.id or _es_de_su_personal(db, user, u)
    return {
        "id": h.id, "lote": h.lote, "fecha": h.fecha.isoformat(), "hora_inicio": _hora(h.hora_inicio),
        "hora_fin": _hora(h.hora_fin), "horas": h.horas, "horas_reales": h.horas_reales, "destino": h.destino,
        "motivo": h.motivo, "estado": h.estado, "situacion": sit, "motivo_rechazo": h.motivo_rechazo,
        "usuario": {"id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado, "puesto": u.puesto,
                    "grupo": u.grupo.nombre if u.grupo else None},
        "solicitado_por": h.solicitado_por.nombre if h.solicitado_por else None,
        "revisado_por": h.revisado_por.nombre if h.revisado_por else None,
        "confirmado_por": h.confirmado_por.nombre if h.confirmado_por else None,
        "puede_autorizar": sit == "por_aprobar" and gh and u.id != user.id,
        "puede_confirmar": sit == "por_confirmar" and (gh or suyo) and u.id != user.id,
        "puede_cancelar": sit in ("por_aprobar", "autorizada", "por_confirmar") and (gh or h.solicitado_por_id == user.id),
    }


# ---------------- Personas ----------------

@router.get("/personas")
def personas(todos: bool = False, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user),
             alc: Alcance = Depends(alcance)):
    """A quién puede pedirle horas: su personal; GH, con `todos`, cualquiera de la sede. Con lo que debe cada uno."""
    if not (_puede_pedir(user) or puede(user, DEUDA)):
        raise HTTPException(403, "Solo los jefes pueden pedir horas extra")
    q = select(Usuario).where(Usuario.activo.is_(True), Usuario.id != user.id)
    if todos and puede(user, APROBAR, DEUDA):
        q = q.where(alc.filtro(Usuario.sede_id))
    else:
        q = q.where(_a_cargo(user.id))
    gente = list(db.scalars(q.order_by(Usuario.nombre)))
    debe = deudas(db, [u.id for u in gente])
    return [{"id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado, "puesto": u.puesto,
             "grupo": u.grupo.nombre if u.grupo else None, "debe": debe[u.id]["debe"],
             "disponible": debe[u.id]["disponible"]} for u in gente]


# ---------------- Solicitudes ----------------

class HoraExtraIn(BaseModel):
    usuarios: list[int] = Field(min_length=1, max_length=60)
    fecha: date
    hora_inicio: time
    hora_fin: time
    destino: Literal["pago", "tiempo"]
    motivo: str = Field(min_length=3, max_length=500)


@router.post("")
def pedir(data: HoraExtraIn, request: Request, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    if not _puede_pedir(user):
        raise HTTPException(403, "Solo los jefes pueden pedir horas extra")
    horas = reglas.horas_permiso(data.hora_inicio, data.hora_fin)
    if horas > MAX_HORAS:
        raise HTTPException(422, f"Son {horas:g} h: no se pueden pedir más de {MAX_HORAS} h de más en un día")
    ids = list(dict.fromkeys(data.usuarios))
    gente = [db.get(Usuario, i) for i in ids]
    if any(u is None for u in gente):
        raise HTTPException(404, "Empleado no encontrado")
    debe = deudas(db, ids) if data.destino == "tiempo" else {}
    nuevas = []
    for u in gente:
        if not _puede_pedir_para(db, user, u):
            raise HTTPException(403, f"{u.nombre} no es parte de tu personal")
        gh = gestiona(user, u.sede_id, APROBAR)
        if data.fecha < hoy_de(u) and not gh:
            raise HTTPException(422, "Las horas extra se piden antes: la fecha ya pasó")
        if data.destino == "tiempo" and debe[u.id]["disponible"] < horas:
            d = debe[u.id]
            raise HTTPException(422, f"{u.nombre} debe {d['disponible']:g} h por reponer"
                                     f"{' (contando lo ya pedido)' if d['pendiente'] else ''}: no se pueden pedir {horas:g} h de tiempo por tiempo")
        choca = db.scalar(select(HoraExtra.id).where(
            HoraExtra.usuario_id == u.id, HoraExtra.fecha == data.fecha, HoraExtra.estado.in_((SOLICITADO, AUTORIZADO))).limit(1))
        if choca:
            raise HTTPException(422, f"{u.nombre} ya tiene horas de más pedidas ese día")
        h = HoraExtra(usuario_id=u.id, sede_id=u.sede_id, fecha=data.fecha, hora_inicio=data.hora_inicio,
                      hora_fin=data.hora_fin, horas=horas, destino=data.destino, motivo=data.motivo.strip(),
                      estado=AUTORIZADO if gh else SOLICITADO, solicitado_por_id=user.id)
        if gh:  # GH de la sede la pide: queda autorizada
            h.revisado_por_id, h.fecha_revision = user.id, ahora()
        db.add(h)
        nuevas.append(h)
    db.flush()
    for h in nuevas:
        h.lote = nuevas[0].id if len(nuevas) > 1 else None
        auditar(db, "horas_extra_pedidas", usuario_id=h.usuario_id, actor_id=user.id, request=request,
                detalle=f"{h.fecha} {_hora(h.hora_inicio)}–{_hora(h.hora_fin)} ({h.horas:g} h, {h.destino})")
    db.commit()
    return [_out(db, h, user) for h in nuevas]


def _visibles(db: Session, user: Usuario, alc: Alcance):
    cond = [HoraExtra.solicitado_por_id == user.id, HoraExtra.usuario_id.in_(select(Usuario.id).where(_a_cargo(user.id)))]
    if puede(user, APROBAR, REPORTE):
        cond.append(alc.filtro(HoraExtra.sede_id))
    return or_(*cond)


@router.get("")
def listar(vista: Literal["por_aprobar", "por_confirmar", "todas"] = "todas", desde: date | None = None,
           hasta: date | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user),
           alc: Alcance = Depends(alcance)):
    q = select(HoraExtra)
    if vista == "por_aprobar":
        if not puede(user, APROBAR):
            return []
        q = q.where(HoraExtra.estado == SOLICITADO, alc.filtro(HoraExtra.sede_id))
    else:
        q = q.where(_visibles(db, user, alc))
        if vista == "por_confirmar":
            q = q.where(HoraExtra.estado == AUTORIZADO, HoraExtra.horas_reales.is_(None), HoraExtra.fecha <= date.today() + timedelta(days=1))
        else:
            hoy = date.today()
            desde = desde or hoy.replace(day=1) - timedelta(days=31)
            hasta = hasta or hoy + timedelta(days=62)
            q = q.where(HoraExtra.fecha >= desde, HoraExtra.fecha <= hasta)
    regs = [_out(db, h, user) for h in db.scalars(q.order_by(HoraExtra.fecha.desc(), HoraExtra.id.desc()).limit(500))]
    if vista == "por_confirmar":  # la fecha de la sede de cada persona decide si ya pasó el día
        regs = [r for r in regs if r["situacion"] == "por_confirmar"]
    return regs


@router.get("/conteo")
def conteo(db: Session = Depends(get_db), user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    return contar(db, user, alc)


def contar(db: Session, user: Usuario, alc: Alcance) -> dict:
    """Para los avisos del menú: por autorizar (GH) y por confirmar (jefe)."""
    por_aprobar = db.scalar(select(func.count(HoraExtra.id)).where(
        HoraExtra.estado == SOLICITADO, alc.filtro(HoraExtra.sede_id))) if puede(user, APROBAR) else 0
    por_confirmar = sum(1 for h in db.scalars(select(HoraExtra).where(
        HoraExtra.estado == AUTORIZADO, HoraExtra.horas_reales.is_(None), HoraExtra.fecha <= date.today() + timedelta(days=1),
        or_(HoraExtra.solicitado_por_id == user.id, HoraExtra.usuario_id.in_(select(Usuario.id).where(_a_cargo(user.id))))))
        if h.fecha <= hoy_de(h.usuario))
    return {"por_aprobar": por_aprobar or 0, "por_confirmar": por_confirmar}


def _obtener(db: Session, hid: int) -> HoraExtra:
    h = db.get(HoraExtra, hid)
    if h is None:
        raise HTTPException(404, "No se encontró la solicitud de horas extra")
    return h


class RechazoIn(BaseModel):
    motivo: str = Field(min_length=3, max_length=500)


@router.post("/{hid}/autorizar")
def autorizar(hid: int, request: Request, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    h = _obtener(db, hid)
    if not gestiona(user, h.sede_id, APROBAR) or h.usuario_id == user.id:
        raise HTTPException(403, "Solo Gestión Humana de la sede autoriza horas extra")
    if h.estado != SOLICITADO:
        raise HTTPException(409, "Esa solicitud ya no está por autorizar")
    if h.destino == "tiempo":  # la deuda pudo cambiar desde que se pidió
        d = deudas(db, [h.usuario_id])[h.usuario_id]
        if d["debe"] - d["pendiente"] < -1e-9:
            raise HTTPException(422, f"{h.usuario.nombre} ya solo debe {d['debe']:g} h: no alcanza para {h.horas:g} h de tiempo por tiempo")
    h.estado, h.revisado_por_id, h.fecha_revision = AUTORIZADO, user.id, ahora()
    auditar(db, "horas_extra_autorizadas", usuario_id=h.usuario_id, actor_id=user.id, request=request, detalle=f"{h.fecha} {h.horas:g} h")
    db.commit()
    return _out(db, h, user)


@router.post("/{hid}/rechazar")
def rechazar(hid: int, data: RechazoIn, request: Request, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    h = _obtener(db, hid)
    if not gestiona(user, h.sede_id, APROBAR) or h.usuario_id == user.id:
        raise HTTPException(403, "Solo Gestión Humana de la sede autoriza horas extra")
    if h.estado != SOLICITADO:
        raise HTTPException(409, "Esa solicitud ya no está por autorizar")
    h.estado, h.revisado_por_id, h.fecha_revision, h.motivo_rechazo = RECHAZADO, user.id, ahora(), data.motivo.strip()
    auditar(db, "horas_extra_rechazadas", usuario_id=h.usuario_id, actor_id=user.id, request=request, detalle=data.motivo[:200])
    db.commit()
    return _out(db, h, user)


class ConfirmarIn(BaseModel):
    horas_reales: float = Field(ge=0, le=MAX_HORAS)


@router.post("/{hid}/confirmar")
def confirmar(hid: int, data: ConfirmarIn, request: Request, db: Session = Depends(get_db),
              user: Usuario = Depends(get_current_user)):
    h = _obtener(db, hid)
    if not _out(db, h, user)["puede_confirmar"]:
        if h.estado == AUTORIZADO and h.horas_reales is None and h.fecha > hoy_de(h.usuario):
            raise HTTPException(422, "Las horas reales se confirman cuando ya pasó el día")
        raise HTTPException(403, "No puedes confirmar esta solicitud")
    reales = round(data.horas_reales * 4) / 4  # cuartos de hora
    if reales > h.horas:
        raise HTTPException(422, f"Se autorizaron {h.horas:g} h: no se pueden confirmar más. Lo de más va en otra solicitud.")
    h.horas_reales, h.confirmado_por_id, h.fecha_confirmacion = reales, user.id, ahora()
    auditar(db, "horas_extra_confirmadas", usuario_id=h.usuario_id, actor_id=user.id, request=request,
            detalle=f"{h.fecha} {reales:g} de {h.horas:g} h ({h.destino})")
    db.commit()
    return _out(db, h, user)


@router.post("/{hid}/cancelar")
def cancelar(hid: int, request: Request, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    h = _obtener(db, hid)
    if not _out(db, h, user)["puede_cancelar"]:
        raise HTTPException(403, "No puedes cancelar esta solicitud")
    h.estado = CANCELADO
    auditar(db, "horas_extra_canceladas", usuario_id=h.usuario_id, actor_id=user.id, request=request, detalle=f"{h.fecha} {h.horas:g} h")
    db.commit()
    return _out(db, h, user)


# ---------------- Deuda de una persona ----------------

@router.get("/deuda")
def deuda(usuario_id: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Lo que debe la persona y su detalle: qué permisos la generaron y con qué tiempo por tiempo se pagó."""
    emp = db.get(Usuario, usuario_id) if usuario_id else user
    if emp is None:
        raise HTTPException(404, "Empleado no encontrado")
    if emp.id != user.id and not gestiona(user, emp.sede_id, DEUDA):
        emp = empleado_visible(db, user, emp.id)
    movs = [{"fecha": p.fecha.isoformat(), "fecha_fin": p.fecha_fin.isoformat() if p.fecha_fin else None,
             "tipo": "permiso", "horas": _horas_permiso(db, p), "permiso_id": p.id, "permiso": p.tipo}
            for p in _reposiciones(db, [emp.id])]
    for h in db.scalars(select(HoraExtra).where(HoraExtra.usuario_id == emp.id, HoraExtra.destino == "tiempo",
                                                HoraExtra.estado.in_((SOLICITADO, AUTORIZADO)))):
        movs.append({"fecha": h.fecha.isoformat(), "tipo": "reposicion" if h.horas_reales is not None else "pendiente",
                     "horas": h.horas_reales if h.horas_reales is not None else h.horas, "id": h.id,
                     "hora_inicio": _hora(h.hora_inicio), "hora_fin": _hora(h.hora_fin)})
    from .. import tipos_permiso
    for m in movs:
        if m["tipo"] == "permiso":
            m["nombre"] = tipos_permiso.nombre(db, emp.sede_id, m.pop("permiso"))
    movs.sort(key=lambda m: m["fecha"])
    return {"usuario_id": emp.id, **deudas(db, [emp.id])[emp.id], "movimientos": movs}


# ---------------- Reporte ----------------

def _reporte(db: Session, desde: date, hasta: date, alc: Alcance) -> list[dict]:
    """Por persona: horas extra pagadas confirmadas (dobles y triples) y tiempo por tiempo confirmado en el rango.
    La clasificación toma la semana completa aunque el rango la corte."""
    regs = list(db.scalars(select(HoraExtra).where(
        HoraExtra.estado == AUTORIZADO, HoraExtra.horas_reales > 0, alc.filtro(HoraExtra.sede_id),
        HoraExtra.fecha >= _lunes(desde), HoraExtra.fecha <= hasta)))
    por_persona: dict[int, list[HoraExtra]] = {}
    for h in regs:
        por_persona.setdefault(h.usuario_id, []).append(h)
    filas = []
    for uid, hs in por_persona.items():
        pago = clasificar([(h.fecha, h.horas_reales) for h in hs if h.destino == "pago"])
        dias = []
        for h in sorted(hs, key=lambda x: x.fecha):
            if not desde <= h.fecha <= hasta:
                continue
            c = pago.get(h.fecha, {}) if h.destino == "pago" else {}
            dias.append({"fecha": h.fecha.isoformat(), "destino": h.destino, "horas": h.horas_reales,
                         "hora_inicio": _hora(h.hora_inicio), "hora_fin": _hora(h.hora_fin), "motivo": h.motivo,
                         "dobles": c.get("dobles", 0.0), "triples": c.get("triples", 0.0), "excede": c.get("excede", False)})
        if not dias:
            continue
        u = hs[0].usuario
        suma = lambda k, dest=None: round(sum(d[k] for d in dias if dest is None or d["destino"] == dest), 2)  # noqa: E731
        filas.append({"usuario_id": uid, "nombre": u.nombre, "numero_empleado": u.numero_empleado,
                      "grupo": u.grupo.nombre if u.grupo else None,
                      "extra": suma("horas", "pago"), "dobles": suma("dobles"), "triples": suma("triples"),
                      "tiempo": suma("horas", "tiempo"), "excede": any(d["excede"] for d in dias), "dias": dias})
    filas.sort(key=lambda f: f["nombre"])
    return filas


@router.get("/reporte")
def reporte(desde: date, hasta: date, formato: Literal["json", "xlsx"] = "json", db: Session = Depends(get_db),
            user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    if not puede(user, REPORTE):
        raise HTTPException(403, "No tienes acceso al reporte de horas extra")
    if hasta < desde or (hasta - desde).days > 400:
        raise HTTPException(422, "Elige un rango de hasta un año")
    filas = _reporte(db, desde, hasta, alc)
    if formato == "json":
        return {"desde": desde.isoformat(), "hasta": hasta.isoformat(), "filas": filas}
    resumen = [["Nómina", "Empleado", "Grupo", "Horas extra (pago)", "Dobles", "Triples", "Tiempo por tiempo (h)",
                "Pasa del límite de la ley"]]
    resumen += [[f["numero_empleado"], f["nombre"], f["grupo"], f["extra"], f["dobles"], f["triples"], f["tiempo"],
                 "Sí" if f["excede"] else ""] for f in filas]
    detalle = [["Nómina", "Empleado", "Fecha", "Horario", "Destino", "Horas", "Dobles", "Triples", "Motivo"]]
    detalle += [[f["numero_empleado"], f["nombre"], d["fecha"], f"{d['hora_inicio']}–{d['hora_fin']}",
                 "Hora extra" if d["destino"] == "pago" else "Tiempo por tiempo", d["horas"], d["dobles"], d["triples"],
                 d["motivo"]] for f in filas for d in f["dias"]]
    contenido = excel.xlsx([("Resumen", resumen, [12, 36, 14, 18, 10, 10, 20, 22]),
                            ("Detalle", detalle, [12, 36, 12, 14, 18, 8, 8, 8, 50])])
    nombre = f"horas-extra_{desde.isoformat()}_{hasta.isoformat()}.xlsx"
    return Response(contenido, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{nombre}"'})


def para_calendario(db: Session, usuario_id: int, desde: date, hasta: date) -> list[dict]:
    """Horas de más autorizadas de una persona (las confirmadas con sus horas reales; las de 0 h no se muestran)."""
    res = []
    for h in db.scalars(select(HoraExtra).where(
            HoraExtra.usuario_id == usuario_id, HoraExtra.estado == AUTORIZADO,
            HoraExtra.fecha >= desde, HoraExtra.fecha <= hasta).order_by(HoraExtra.fecha)):
        if h.horas_reales == 0:
            continue
        res.append({"fecha": h.fecha.isoformat(), "destino": h.destino,
                    "horas": h.horas_reales if h.horas_reales is not None else h.horas,
                    "confirmada": h.horas_reales is not None, "hora_inicio": _hora(h.hora_inicio), "hora_fin": _hora(h.hora_fin)})
    return res
