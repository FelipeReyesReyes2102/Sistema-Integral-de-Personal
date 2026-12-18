"""Pestaña Accesos de Caseta: ingresos y salidas de empleados, proveedores y visitas, y el conteo de personas en planta.

- Empleados: por escaneo de su QR o buscando su nombre. Caseta elige si es ingreso o salida; SIP-O revisa su permiso
  por horas y su horario de hoy y deja la nota (salida antes de su hora sin permiso, llegada tarde, regreso…). El
  movimiento siempre se guarda (movimientos_caseta, clase "persona").
- Proveedores y visitas: un grupo por empresa con el motivo, a quién visitan y los nombres de las personas. Cada
  persona puede salir y regresar por separado; el grupo sigue vigente mientras quede alguien dentro.
- Personas en planta: empleados cuyo último movimiento de las últimas 24 h es un ingreso, más las visitas dentro.
  Un ingreso sin permiso (llegada tarde) no cuenta hasta que se autoriza su ingreso por retardo; mientras, aparece
  como pendiente.
- Cada registro guarda a la persona de caseta que lo hizo (la que tocó su nombre al iniciar su turno).
- Un ingreso que no procede (llegada tarde sin permiso) tiene dos caminos: pedir la aprobación del jefe (solicitud de
  ingreso por retardo) o que caseta lo deje entrar escribiendo por qué; esa justificación se ve en su entrada del día.
"""
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import horarios
from ..database import get_db
from ..models import RECHAZADO, ROL_PLANTA, SOLICITADO, TIPO_RETARDO, VALIDADO, MovimientoCaseta, Permiso, MovimientoVisita, Usuario, VisitaCaseta, VisitaPersona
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
    justificacion: str | None = Field(None, max_length=500)  # ingreso sin permiso que caseta deja pasar: por qué
    # Llegada tarde por un motivo general que afectó a muchos (lo activa caseta): entra sin retardo y sin solicitud
    motivo_general: str | None = Field(None, max_length=200)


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
        if p.registrado_por_id:  # ingreso por retardo que caseta solicitó y el jefe (o GH) ya autorizó
            return p, True, f"Ingreso por retardo autorizado (llegó a las {_hhmm(p.hora_fin)})."
        if ahora_local > dt(p.hora_fin) + tol("tol_llegada_despues"):
            return p, False, (f"Su llegada tarde estaba autorizada hasta las {_hhmm(p.hora_fin)}; llegó después. "
                              "Solicita su ingreso por retardo.")
        return p, True, f"Llegada tarde autorizada (entrada a las {_hhmm(p.hora_fin)})."
    espera = db.scalar(select(Permiso.id).where(Permiso.usuario_id == u.id, Permiso.tipo == TIPO_RETARDO,
                                                Permiso.fecha == dia, Permiso.estado == SOLICITADO).limit(1))
    if espera:
        return None, False, "Su solicitud de ingreso por retardo está esperando autorización del jefe o de GH."
    if diurno and dt(h["entrada"]) + tol("tol_llegada_despues") < ahora_local < dt(h["salida"]):
        return None, False, (f"Llegó después de su hora de entrada ({_hhmm(h['entrada'])}) y no tiene permiso de "
                             "llegada tarde. Solicita su ingreso por retardo.")
    return None, True, "Ingreso registrado."


def _persona_de(db: Session, user: Usuario, data: AccesoEmpleadoIn) -> Usuario:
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
    return u


def _revision(db: Session, u: Usuario, permiso, valido: bool, texto: str, tipo: str) -> dict:
    p = permiso
    from .. import tipos_permiso
    return {"tipo": tipo, "con_permiso": valido, "mensaje": texto, "usuario_id": u.id,
            # Una entrada que no procede la puede dejar pasar caseta con una justificación (salvo si ya hay una
            # solicitud de ingreso por retardo esperando al jefe)
            "puede_justificar": tipo == "entrada" and not valido and "esperando autorización" not in texto,
            "permiso": {"id": p.id, "tipo": p.tipo, "tipo_nombre": tipos_permiso.nombre(db, u.sede_id, p.tipo),
                        "hora_inicio": _hhmm(p.hora_inicio), "hora_fin": _hhmm(p.hora_fin)} if p else None}


@router.post("/accesos/empleado/revisar")
def revisar_acceso(data: AccesoEmpleadoIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Antes de registrar: si el ingreso o la salida procede (permiso y horario de hoy). No guarda nada."""
    u = _persona_de(db, user, data)
    permiso, valido, texto = decidir_acceso(db, u, _local(u.sede), data.tipo)
    return _revision(db, u, permiso, valido, texto, data.tipo)


@router.post("/accesos/empleado", status_code=201)
def acceso_empleado(data: AccesoEmpleadoIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Registra el ingreso o la salida solo si procede: los intentos sin permiso no se guardan (para entrar tarde
    se envía la solicitud de ingreso por retardo y, ya autorizada, se registra su ingreso)."""
    u = _persona_de(db, user, data)
    ahora_local = _local(u.sede)
    previo = db.scalar(select(MovimientoCaseta).where(
        MovimientoCaseta.clase == "persona", MovimientoCaseta.usuario_id == u.id).order_by(MovimientoCaseta.id.desc()))
    if (previo and previo.tipo == data.tipo and previo.con_permiso and previo.fecha == ahora_local.date()
            and abs(datetime.combine(previo.fecha, previo.hora) - ahora_local) <= DOBLE_ESCANEO):
        return {**_fila_mov(db, previo), "mensaje": previo.detalle, "repetido": True}
    permiso, valido, texto = decidir_acceso(db, u, ahora_local, data.tipo)
    justificacion = " ".join((data.justificacion or "").split())
    general = " ".join((data.motivo_general or "").split())
    if not valido and data.tipo == "entrada" and general:
        if "esperando autorización" in texto:
            raise HTTPException(422, texto)
        if len(general) < 3:
            raise HTTPException(422, "Elige el motivo general de la llegada tarde.")
        texto = f"Llegada tarde por motivo general: {general}. Ingreso sin retardo."
        m = _guardar(db, user, sede_id=u.sede_id, clase="persona", tipo="entrada", usuario_id=u.id, permiso_id=None,
                     con_permiso=True, detalle=texto, fecha=ahora_local.date(), hora=ahora_local.time(),
                     motivo_general=general)
        auditar(db, "ingreso_motivo_general", usuario_id=u.id, actor_id=user.id,
                detalle=f"movimiento {m.id} · {m.fecha:%d/%m/%Y} {m.hora:%H:%M} · {general}")
        db.commit()
        return {**_fila_mov(db, m), "mensaje": texto, "repetido": False}
    if not valido:
        if data.tipo != "entrada" or not justificacion:
            raise HTTPException(422, texto)
        if "esperando autorización" in texto:
            raise HTTPException(422, texto)
        if len(justificacion) < 5:
            raise HTTPException(422, "Escribe por qué lo dejas entrar.")
        texto = f"Ingreso sin permiso autorizado por caseta. Motivo: {justificacion}"
    else:
        justificacion = None
    m = _guardar(db, user, sede_id=u.sede_id, clase="persona", tipo=data.tipo, usuario_id=u.id,
                 permiso_id=permiso.id if permiso else None, con_permiso=True, detalle=texto,
                 fecha=ahora_local.date(), hora=ahora_local.time(), justificacion=justificacion)
    if justificacion:
        auditar(db, "ingreso_autorizado_caseta", usuario_id=u.id, actor_id=user.id,
                detalle=f"movimiento {m.id} · {m.fecha:%d/%m/%Y} {m.hora:%H:%M} · {justificacion}")
        db.commit()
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
    definitiva: bool = False   # solo en salida: ya no regresan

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
        "regresan": sum(1 for p in v.personas if not p.dentro and not p.definitiva),
        "personas": [{"id": p.id, "nombre": p.nombre, "dentro": p.dentro, "definitiva": p.definitiva,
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


@router.get("/visitas/visitados")
def visitados(q: str = "", db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Sugerencias para «A quién visitan»: empleados de la sede (por nombre) y lo que se escribió en visitas anteriores.

    Al personal de caseta solo le llega el nombre corto (primer nombre y primer apellido)."""
    from ..busqueda import buscar_usuarios
    from ..models import ROL_CASETA
    from ..vista_caseta import nombre_corto
    texto = q.strip()
    sugerencias: list[str] = []
    if len(texto) >= 2:
        for u in buscar_usuarios(db, _sedes_de(db, user), texto, limite=10, solo_nombre=True):
            if u.rol != ROL_CASETA:
                sugerencias.append(nombre_corto(u.nombre) if user.rol == ROL_CASETA else u.nombre)
    s = select(VisitaCaseta.visita_a, func.max(VisitaCaseta.id)).where(
        VisitaCaseta.sede_id.in_(_sedes_de(db, user)), VisitaCaseta.visita_a.is_not(None))
    if texto:
        s = s.where(func.lower(VisitaCaseta.visita_a).contains(texto.lower()))
    for (v, _) in db.execute(s.group_by(VisitaCaseta.visita_a).order_by(func.max(VisitaCaseta.id).desc()).limit(10)):
        sugerencias.append(v)
    return list(dict.fromkeys(sugerencias))[:15]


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
    for p in elegidas:
        p.definitiva = data.definitiva
    auditar(db, f"caseta_{v.tipo}_salida", actor_id=user.id,
            detalle=f"{v.empresa} · salen {len(elegidas)}{' (definitiva)' if data.definitiva else ''}"
                    f" · quedan {sum(1 for p in v.personas if p.dentro)}")
    db.commit()
    return _fila_visita(db, v)


@router.post("/visitas/{vid}/no-regresan")
def no_regresan(vid: int, data: PersonasIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Quienes salieron por un rato ya no van a regresar: su salida pasa a ser definitiva."""
    v = _visita(db, user, vid)
    elegidas = [p for p in v.personas if p.id in set(data.persona_ids) and not p.dentro and not p.definitiva]
    if not elegidas:
        raise HTTPException(422, "Elige a las personas que ya no regresan.")
    for p in elegidas:
        p.definitiva = True
    auditar(db, f"caseta_{v.tipo}_salida_definitiva", actor_id=user.id, detalle=f"{v.empresa} · {len(elegidas)} ya no regresan")
    db.commit()
    return _fila_visita(db, v)


@router.post("/visitas/{vid}/entrada")
def entrada_visita(vid: int, data: PersonasIn, db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    """Regresan personas que habían salido y/o se suman personas nuevas al mismo grupo."""
    v = _visita(db, user, vid)
    regresan = [p for p in v.personas if p.id in set(data.persona_ids) and not p.dentro and not p.definitiva]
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
def grupo_de(u: Usuario) -> str | None:
    if u.rol == ROL_PLANTA:
        return u.subgrupo.nombre if u.subgrupo else None
    return u.departamento


def en_planta(db: Session, sedes: list[int], ahora_local: datetime):
    """Empleados dentro (último movimiento de las últimas 24 h es un ingreso, con permiso o retardo autorizado) y los
    que entraron tarde sin permiso y esperan autorización: [(movimiento, estado)]. También lo usa el pase de evacuación."""
    movs = db.scalars(select(MovimientoCaseta).where(
        MovimientoCaseta.clase == "persona", MovimientoCaseta.sede_id.in_(sedes),
        MovimientoCaseta.fecha >= ahora_local.date() - timedelta(days=1))
        .order_by(MovimientoCaseta.fecha, MovimientoCaseta.hora, MovimientoCaseta.id))
    ultimo: dict[int, MovimientoCaseta] = {}
    for m in movs:
        if m.usuario_id:
            ultimo[m.usuario_id] = m
    entradas = [m for m in ultimo.values() if m.tipo == "entrada" and m.usuario and m.usuario.activo
                and ahora_local - datetime.combine(m.fecha, m.hora) <= VENTANA]
    # Un ingreso sin permiso (llegó tarde) no cuenta en planta hasta que se autoriza su ingreso por retardo
    sin_permiso = [m for m in entradas if not m.con_permiso]
    estados = {}
    if sin_permiso:
        for p in db.scalars(select(Permiso).where(
                Permiso.usuario_id.in_([m.usuario_id for m in sin_permiso]), Permiso.tipo == TIPO_RETARDO,
                Permiso.fecha >= ahora_local.date() - timedelta(days=1)).order_by(Permiso.id)):
            estados[(p.usuario_id, p.fecha)] = p.estado
    dentro, pendientes = [], []
    for m in entradas:
        estado = VALIDADO if m.con_permiso else estados.get((m.usuario_id, m.fecha))
        if estado == VALIDADO:
            dentro.append(m)
        elif estado != RECHAZADO:
            pendientes.append((m, "esperando" if estado == SOLICITADO else "sin_solicitud"))
    dentro.sort(key=lambda m: m.usuario.nombre)
    pendientes.sort(key=lambda x: x[0].usuario.nombre)
    return dentro, pendientes


@router.get("/accesos/resumen")
def resumen(db: Session = Depends(get_db), user: Usuario = Depends(require_caseta)):
    ahora_local = _local(user.sede)
    sedes = _sedes_de(db, user)
    dentro, pendientes = en_planta(db, sedes, ahora_local)
    vigentes = list(db.scalars(select(VisitaCaseta).where(VisitaCaseta.sede_id.in_(sedes), VisitaCaseta.cerrada.is_(None))))
    visitantes = sum(1 for v in vigentes for p in v.personas if p.dentro)
    return {
        "empleados": len(dentro), "visitantes": visitantes, "total": len(dentro) + visitantes,
        "empresas": len(vigentes),
        # Para buscar en la lista: operaciones (planta) por su área y administrativos por su departamento. «grupo»
        # es solo ese nombre (caseta sigue sin recibir puesto, nómina ni el campo departamento; ver vista_caseta.py)
        "empleados_dentro": [{**_persona(m.usuario), "desde": _hhmm(m.hora), "desde_fecha": m.fecha.isoformat(),
                              "operaciones": m.usuario.rol == ROL_PLANTA, "grupo": grupo_de(m.usuario)}
                             for m in dentro],
        # Llegaron tarde sin permiso: no cuentan hasta que se autorice su ingreso (esperando = ya se solicitó)
        "pendientes": [{**_persona(m.usuario), "desde": _hhmm(m.hora), "estado": estado} for m, estado in pendientes],
    }
