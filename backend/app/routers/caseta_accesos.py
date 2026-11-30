"""Pestaña Accesos de Caseta: ingresos y salidas de empleados, proveedores y visitas, y el conteo de personas en planta.

- Empleados: por escaneo de su QR o buscando su nombre. Caseta elige si es ingreso o salida; SIP-O revisa su permiso
  por horas y su horario de hoy y deja la nota (salida antes de su hora sin permiso, llegada tarde, regreso…). El
  movimiento siempre se guarda (movimientos_caseta, clase "persona").
- Proveedores y visitas: un grupo por empresa con el motivo, a quién visitan y los nombres de las personas. Cada
  persona puede salir y regresar por separado; el grupo sigue vigente mientras quede alguien dentro.
- Personas en planta: los empleados que deben estar según su turno de este momento (con su ciclo de trabajo y los
  festivos), menos quienes están de vacaciones, incapacitados, con permiso de día, fuera por un permiso por horas o
  que registraron su salida en caseta; más los proveedores y visitas dentro.
- Cada registro guarda a la persona de caseta que lo hizo (la que tocó su nombre al iniciar su turno).
"""
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import horarios
from ..database import get_db
from ..models import SOLICITADO, TIPO_RETARDO, VALIDADO, MovimientoCaseta, Permiso, MovimientoVisita, Usuario, VisitaCaseta, VisitaPersona
from ..security import ahora, auditar
from ..sedes import ahora_en
from .caseta import _persona, _sedes, require_caseta
from .caseta_registro import (
    DOBLE_ESCANEO, QR_APAGADO, TOLERANCIA_DEFECTO, _empleado_visible, _es_salida, _fila_mov, _guardar, _hhmm,
    _permisos_por_horas, leer_qr, qr_activo,
)

router = APIRouter(prefix="/api/caseta", tags=["caseta accesos"])
VENTANA = timedelta(hours=24)   # un ingreso más antiguo ya no cuenta como "dentro" (turnos que cruzan la medianoche)


def _local(sede) -> datetime:
    return ahora_en(sede).replace(second=0, microsecond=0, tzinfo=None)


def _sedes_de(db: Session, user: Usuario) -> list[int]:
    return [x for x in _sedes(db, user) if x is not None] or [-1]


# ---------------- Empleados ----------------
class AccesoEmpleadoIn(BaseModel):
    tipo: str = Field(pattern="^(entrada|salida)$")
    codigo: str | None = Field(None, max_length=200)    # QR del empleado
    usuario_id: int | None = None                        # elegido en la búsqueda por nombre


def _ultimo_mov(db: Session, u: Usuario, ahora_local: datetime) -> MovimientoCaseta | None:
    m = db.scalar(select(MovimientoCaseta).where(MovimientoCaseta.clase == "persona", MovimientoCaseta.usuario_id == u.id,
                                                 MovimientoCaseta.fecha >= ahora_local.date() - timedelta(days=1))
                  .order_by(MovimientoCaseta.fecha.desc(), MovimientoCaseta.hora.desc(), MovimientoCaseta.id.desc()))
    return m if m and ahora_local - datetime.combine(m.fecha, m.hora) <= VENTANA else None


def decidir_acceso(db: Session, u: Usuario, ahora_local: datetime, tipo: str):
    """(permiso, válido, texto) de un ingreso o salida elegido por caseta, según sus permisos y su horario de hoy."""
    dia = ahora_local.date()

    def dt(t: time) -> datetime:
        return datetime.combine(dia, t)

    def tol(campo: str) -> timedelta:
        v = getattr(u.sede, campo, None) if u.sede else None
        return timedelta(minutes=TOLERANCIA_DEFECTO if v is None else v)

    permisos = _permisos_por_horas(db, u, dia)
    usados = {m.permiso_id for m in db.scalars(select(MovimientoCaseta).where(
        MovimientoCaseta.clase == "persona", MovimientoCaseta.usuario_id == u.id, MovimientoCaseta.fecha == dia,
        MovimientoCaseta.con_permiso.is_(True), MovimientoCaseta.permiso_id.is_not(None)))}
    h = horarios.horario_de(u.turno, dia)
    diurno = bool(h and h["entrada"] and h["salida"] and h["salida"] > h["entrada"])  # los nocturnos no se revisan

    if tipo == "salida":
        salidas = [p for p in permisos if _es_salida(p) and p.id not in usados]
        if salidas:
            p = min(salidas, key=lambda x: abs(dt(x.hora_inicio) - ahora_local))
            if ahora_local >= dt(p.hora_inicio) - tol("tol_salida_antes"):
                if p.tipo == "salida_intermedia":
                    return p, True, f"Salida autorizada. Debe regresar a las {_hhmm(p.hora_fin)}."
                return p, True, "Salida autorizada."
            if not diurno or ahora_local < dt(h["salida"]) - tol("tol_salida_antes"):
                return p, False, f"Su permiso es para salir a las {_hhmm(p.hora_inicio)}; todavía no es hora."
        if diurno and dt(h["entrada"]) <= ahora_local < dt(h["salida"]) - tol("tol_salida_antes"):
            return None, False, (f"Sale antes de su hora de salida ({_hhmm(h['salida'])}) y no tiene un permiso de "
                                 "salida aprobado para esta hora.")
        return None, True, "Salida registrada (fin de jornada)." if diurno else "Salida registrada."

    # Ingreso
    ultimo = _ultimo_mov(db, u, ahora_local)
    if ultimo and ultimo.tipo == "salida" and ultimo.permiso_id and ultimo.con_permiso:
        p = ultimo.permiso
        tarde = p and p.tipo == "salida_intermedia" and ahora_local > dt(p.hora_fin) + tol("tol_regreso_despues")
        return p, True, (f"Regreso registrado, después de la hora autorizada ({_hhmm(p.hora_fin)})." if tarde
                         else "Regreso registrado.")
    entradas = [p for p in permisos if not _es_salida(p) and p.id not in usados]
    if entradas:
        p = entradas[0]
        if ahora_local > dt(p.hora_fin) + tol("tol_llegada_despues"):
            return p, False, (f"Su llegada tarde estaba autorizada hasta las {_hhmm(p.hora_fin)}; llegó después. "
                              "Solicita su ingreso por retardo.")
        return p, True, f"Llegada tarde autorizada (entrada a las {_hhmm(p.hora_fin)})."
    if diurno and dt(h["entrada"]) + tol("tol_llegada_despues") < ahora_local < dt(h["salida"]):
        return None, False, (f"Llegó después de su hora de entrada ({_hhmm(h['entrada'])}) y no tiene permiso de "
                             "llegada tarde. Solicita su ingreso por retardo.")
    return None, True, "Ingreso registrado."


@router.post("/accesos/empleado", status_code=201)
def acceso_empleado(data: AccesoEmpleadoIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    if data.codigo:
        uid = leer_qr(db, data.codigo)
        if uid is None:
            raise HTTPException(422, "El código no es un QR de empleado de SIP-O.")
    elif data.usuario_id:
        uid = data.usuario_id
    else:
        raise HTTPException(422, "Escanea el QR o elige a la persona.")
    u = _empleado_visible(db, user, uid)
    if data.codigo and not qr_activo(u):
        raise HTTPException(422, QR_APAGADO)
    ahora_local = _local(u.sede)
    previo = db.scalar(select(MovimientoCaseta).where(
        MovimientoCaseta.clase == "persona", MovimientoCaseta.usuario_id == u.id).order_by(MovimientoCaseta.id.desc()))
    if (previo and previo.tipo == data.tipo and previo.fecha == ahora_local.date()
            and abs(datetime.combine(previo.fecha, previo.hora) - ahora_local) <= DOBLE_ESCANEO):
        return {**_fila_mov(db, previo), "mensaje": previo.detalle, "repetido": True}
    permiso, valido, texto = decidir_acceso(db, u, ahora_local, data.tipo)
    m = _guardar(db, user, sede_id=u.sede_id, clase="persona", tipo=data.tipo, usuario_id=u.id,
                 permiso_id=permiso.id if permiso else None, con_permiso=valido, detalle=texto,
                 fecha=ahora_local.date(), hora=ahora_local.time())
    return {**_fila_mov(db, m), "mensaje": texto, "repetido": False}


# ---------------- Proveedores y visitas ----------------
def _nombres(v: list[str]) -> list[str]:
    limpios = [" ".join(n.split()) for n in v if n and n.strip()]
    if any(len(n) > 150 for n in limpios):
        raise ValueError("Cada nombre puede tener hasta 150 caracteres.")
    return limpios


class VisitaIn(BaseModel):
    tipo: str = Field(pattern="^(proveedor|visita)$")
    empresa: str = Field(min_length=2, max_length=150)
    motivo: str = Field(min_length=3, max_length=300)
    visita_a: str | None = Field(None, max_length=150)
    personas: list[str] = Field(min_length=1, max_length=100)

    _limpiar = field_validator("personas")(lambda cls, v: _nombres(v))


class PersonasIn(BaseModel):
    persona_ids: list[int] = Field(default_factory=list, max_length=200)
    nuevos: list[str] = Field(default_factory=list, max_length=100)   # solo en entrada: se suman al grupo

    _limpiar = field_validator("nuevos")(lambda cls, v: _nombres(v))


def _fila_visita(db: Session, v: VisitaCaseta) -> dict:
    movs = {m.persona_id: m for m in db.scalars(select(MovimientoVisita).where(MovimientoVisita.visita_id == v.id)
                                               .order_by(MovimientoVisita.id))}
    primero = db.scalar(select(MovimientoVisita).where(MovimientoVisita.visita_id == v.id).order_by(MovimientoVisita.id))
    return {
        "id": v.id, "tipo": v.tipo, "empresa": v.empresa, "motivo": v.motivo, "visita_a": v.visita_a,
        "fecha": primero.fecha.isoformat() if primero else None, "hora": _hhmm(primero.hora) if primero else None,
        "registrado_por": v.registrado_por.nombre if v.registrado_por else None, "vigente": v.cerrada is None,
        "dentro": sum(1 for p in v.personas if p.dentro), "total": len(v.personas),
        "personas": [{"id": p.id, "nombre": p.nombre, "dentro": p.dentro,
                      "ultimo": {"tipo": movs[p.id].tipo, "hora": _hhmm(movs[p.id].hora),
                                 "registrado_por": movs[p.id].registrado_por.nombre if movs[p.id].registrado_por else None}
                      if p.id in movs else None} for p in v.personas],
    }


def _visita(db: Session, user: Usuario, vid: int) -> VisitaCaseta:
    v = db.get(VisitaCaseta, vid)
    if not v or v.sede_id not in _sedes_de(db, user):
        raise HTTPException(404, "Registro de visita no encontrado en tu sede.")
    return v


def _mover(db: Session, user: Usuario, v: VisitaCaseta, personas: list[VisitaPersona], tipo: str):
    t = _local(user.sede)
    for p in personas:
        p.dentro = tipo == "entrada"
        db.add(MovimientoVisita(visita_id=v.id, persona_id=p.id, tipo=tipo, fecha=t.date(), hora=t.time(),
                                registrado_por_id=user.id, creado=ahora()))
    v.cerrada = None if any(p.dentro for p in v.personas) else ahora()


@router.get("/visitas")
def visitas(db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Grupos vigentes (alguien dentro) y los que cerraron en las últimas 24 h (para registrar regresos)."""
    q = select(VisitaCaseta).where(VisitaCaseta.sede_id.in_(_sedes_de(db, user)),
                                   (VisitaCaseta.cerrada.is_(None)) | (VisitaCaseta.cerrada >= ahora() - VENTANA))
    return [_fila_visita(db, v) for v in db.scalars(q.order_by(VisitaCaseta.empresa, VisitaCaseta.id))]


@router.get("/visitas/empresas")
def empresas(q: str = "", db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Empresas registradas antes en la sede, para escribirlas rápido."""
    s = select(VisitaCaseta.empresa, func.max(VisitaCaseta.id)).where(VisitaCaseta.sede_id.in_(_sedes_de(db, user)))
    if q.strip():
        s = s.where(func.lower(VisitaCaseta.empresa).contains(q.strip().lower()))
    filas = db.execute(s.group_by(VisitaCaseta.empresa).order_by(func.max(VisitaCaseta.id).desc()).limit(30)).all()
    return [f[0] for f in filas]


@router.post("/visitas", status_code=201)
def nueva_visita(data: VisitaIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    if not data.personas:
        raise HTTPException(422, "Escribe el nombre de al menos una persona.")
    v = VisitaCaseta(sede_id=user.sede_id, tipo=data.tipo, empresa=" ".join(data.empresa.split()),
                     motivo=" ".join(data.motivo.split()), visita_a=(" ".join((data.visita_a or "").split()) or None),
                     registrado_por_id=user.id, creado=ahora())
    v.personas = [VisitaPersona(nombre=n, dentro=True) for n in data.personas]
    db.add(v)
    db.flush()
    _mover(db, user, v, v.personas, "entrada")
    auditar(db, f"caseta_{data.tipo}_entrada", actor_id=user.id, detalle=f"{v.empresa} · {len(v.personas)} persona(s)")
    db.commit()
    return _fila_visita(db, v)


@router.post("/visitas/{vid}/salida")
def salida_visita(vid: int, data: PersonasIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    v = _visita(db, user, vid)
    elegidas = [p for p in v.personas if p.id in set(data.persona_ids) and p.dentro]
    if not elegidas:
        raise HTTPException(422, "Elige a las personas que salen.")
    _mover(db, user, v, elegidas, "salida")
    auditar(db, f"caseta_{v.tipo}_salida", actor_id=user.id,
            detalle=f"{v.empresa} · salen {len(elegidas)} · quedan {sum(1 for p in v.personas if p.dentro)}")
    db.commit()
    return _fila_visita(db, v)


@router.post("/visitas/{vid}/entrada")
def entrada_visita(vid: int, data: PersonasIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Regresan personas que habían salido y/o se suman personas nuevas al mismo grupo."""
    v = _visita(db, user, vid)
    regresan = [p for p in v.personas if p.id in set(data.persona_ids) and not p.dentro]
    nuevas = [VisitaPersona(nombre=n, dentro=True) for n in data.nuevos]
    if not regresan and not nuevas:
        raise HTTPException(422, "Elige a las personas que regresan o escribe los nombres de las que se suman.")
    v.personas.extend(nuevas)
    db.flush()
    _mover(db, user, v, regresan + nuevas, "entrada")
    auditar(db, f"caseta_{v.tipo}_entrada", actor_id=user.id,
            detalle=f"{v.empresa} · regresan {len(regresan)} · nuevas {len(nuevas)}")
    db.commit()
    return _fila_visita(db, v)


# ---------------- Personas en planta ----------------
MOTIVOS = {"vacaciones": "Vacaciones", "incapacidad": "Incapacidad", "permiso_dia": "Permiso de día",
           "permiso": "Fuera por permiso", "salio": "Registró su salida"}


def _turno_actual(u: Usuario, ahora_local: datetime, ciclo, festivos) -> tuple[date, datetime] | None:
    """(día del turno, hora de inicio) si `ahora` cae dentro de su jornada de hoy o de la de ayer (turno nocturno)."""
    for d in (ahora_local.date(), ahora_local.date() - timedelta(days=1)):
        h = horarios.horario_de(u.turno, d)
        if not h or not h["entrada"] or not h["salida"]:
            continue
        ini = datetime.combine(d, h["entrada"])
        fin = datetime.combine(d, h["salida"])
        if fin <= ini:
            fin += timedelta(days=1)
        if ini <= ahora_local < fin and ciclo.es_laboral(d) and d not in festivos:
            return d, ini
    return None


def plantilla_esperada(db: Session, sedes: list[int], ahora_local: datetime) -> dict:
    """Empleados que deben estar en planta ahora según su turno, menos vacaciones, incapacidades, permisos de día y
    quienes están fuera por un permiso por horas (o registraron su salida en caseta)."""
    from .. import tipos_permiso
    from ..models import ROL_CASETA, Incapacidad, SolicitudVacaciones
    from ..services import ciclo_de, consulta_festivos, jornada_de
    usuarios = db.scalars(select(Usuario).where(Usuario.sede_id.in_(sedes), Usuario.activo.is_(True),
                                                Usuario.turno_id.is_not(None), Usuario.rol != ROL_CASETA)).all()
    ayer = ahora_local.date() - timedelta(days=1)
    festivos_cache: dict = {}
    en_turno: dict[int, tuple[Usuario, date, datetime]] = {}
    for u in usuarios:
        clave = (u.sede_id, jornada_de(u).categoria)
        if clave not in festivos_cache:
            festivos_cache[clave] = {f.fecha for f in db.scalars(consulta_festivos(u, ayer, ahora_local.date()))}
        t = _turno_actual(u, ahora_local, ciclo_de(u), festivos_cache[clave])
        if t:
            en_turno[u.id] = (u, *t)
    ids = list(en_turno) or [-1]
    fuera: dict[int, tuple[str, str | None]] = {}

    def cubre(ini: date, fin: date | None, d: date) -> bool:
        return ini <= d <= (fin or ini)

    for v in db.scalars(select(SolicitudVacaciones).where(
            SolicitudVacaciones.usuario_id.in_(ids), SolicitudVacaciones.estado == VALIDADO,
            SolicitudVacaciones.por_horas.is_(False), SolicitudVacaciones.fecha_fin >= ayer)):
        if cubre(v.fecha_inicio, v.fecha_fin, en_turno[v.usuario_id][1]):
            fuera.setdefault(v.usuario_id, ("vacaciones", None))
    for i in db.scalars(select(Incapacidad).where(
            Incapacidad.usuario_id.in_(ids), Incapacidad.estado.in_((SOLICITADO, VALIDADO)), Incapacidad.fecha_fin >= ayer)):
        if cubre(i.fecha_inicio, i.fecha_fin, en_turno[i.usuario_id][1]):
            fuera.setdefault(i.usuario_id, ("incapacidad", None))
    # Último movimiento en caseta de cada uno desde que empezó su turno
    ultimo: dict[int, MovimientoCaseta] = {}
    for m in db.scalars(select(MovimientoCaseta).where(
            MovimientoCaseta.clase == "persona", MovimientoCaseta.usuario_id.in_(ids), MovimientoCaseta.fecha >= ayer)
            .order_by(MovimientoCaseta.fecha, MovimientoCaseta.hora, MovimientoCaseta.id)):
        if datetime.combine(m.fecha, m.hora) >= en_turno[m.usuario_id][2]:
            ultimo[m.usuario_id] = m
    for p in db.scalars(select(Permiso).where(Permiso.usuario_id.in_(ids), Permiso.estado == VALIDADO,
                                              func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= ayer)):
        u, d, _ini = en_turno[p.usuario_id]
        if p.usuario_id in fuera or not cubre(p.fecha, p.fecha_fin, d):
            continue
        nombre = tipos_permiso.nombre(db, u.sede_id, p.tipo)
        if tipos_permiso.por_dias(db, u.sede_id, p.tipo):
            fuera[p.usuario_id] = ("permiso_dia", nombre)
            continue
        if not p.hora_inicio or not p.hora_fin:
            continue
        a, b = datetime.combine(d, p.hora_inicio), datetime.combine(d, p.hora_fin)
        m = ultimo.get(p.usuario_id)
        if p.tipo == TIPO_RETARDO:       # todavía no llega y no ha registrado su entrada
            if ahora_local < b and not (m and m.tipo == "entrada"):
                fuera[p.usuario_id] = ("permiso", f"{nombre} hasta {_hhmm(p.hora_fin)}")
        elif p.tipo == "salida_intermedia":
            regreso = m and m.tipo == "entrada" and datetime.combine(m.fecha, m.hora) >= a
            if a <= ahora_local < b and not regreso:
                fuera[p.usuario_id] = ("permiso", f"{nombre} {_hhmm(p.hora_inicio)}–{_hhmm(p.hora_fin)}")
        elif ahora_local >= a:           # salida temprana u otros permisos que terminan su jornada
            fuera[p.usuario_id] = ("permiso", f"{nombre} desde {_hhmm(p.hora_inicio)}")
    for uid, m in ultimo.items():        # salió por caseta (con o sin permiso) y no ha regresado
        if uid not in fuera and m.tipo == "salida":
            fuera[uid] = ("salio", f"a las {_hhmm(m.hora)}")
    conteo = {k: 0 for k in MOTIVOS}
    for motivo, _ in fuera.values():
        conteo[motivo] += 1
    lista = sorted(fuera.items(), key=lambda x: (x[1][0], en_turno[x[0]][0].nombre))
    return {
        "en_turno": len(en_turno), "fuera": conteo, "esperados": len(en_turno) - len(fuera),
        "ausentes": [{**_persona(en_turno[uid][0]), "motivo": MOTIVOS[mot], "detalle": det} for uid, (mot, det) in lista],
    }


@router.get("/accesos/resumen")
def resumen(db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Personas que debe haber en planta: empleados en turno (menos los que están fuera) más proveedores y visitas."""
    ahora_local = _local(user.sede)
    sedes = _sedes_de(db, user)
    p = plantilla_esperada(db, sedes, ahora_local)
    vigentes = list(db.scalars(select(VisitaCaseta).where(VisitaCaseta.sede_id.in_(sedes), VisitaCaseta.cerrada.is_(None))))
    visitantes = sum(1 for v in vigentes for x in v.personas if x.dentro)
    return {"empleados": p["esperados"], "en_turno": p["en_turno"], "fuera": p["fuera"], "ausentes": p["ausentes"],
            "visitantes": visitantes, "empresas": len(vigentes), "total": p["esperados"] + visitantes,
            "hora": _hhmm(ahora_local.time())}
