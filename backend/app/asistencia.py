"""Entrada y salida de cada día: a qué hora entró y salió (registros de caseta), contra su horario y sus permisos.

Para cada día se toma su primera entrada y su última salida registradas en caseta (sin contar las de una salida durante
la jornada), su permiso de llegada tarde o de salida temprana y la salida tarde que registró caseta. Con su horario del
turno y las tolerancias de la sede se valida cada lado en semáforo:

Entrada
- «a_tiempo» (verde): llegó a su hora (no es incidencia).
- «tarde_con_permiso» (verde): llegó tarde con permiso autorizado y dentro de lo autorizado.
- «pendiente» (ámbar): su permiso está por aprobar.  «sin_registro» (ámbar): tiene permiso pero caseta no registró su hora.
- «fuera» (rojo): llegó después de lo autorizado.  «retardo» (rojo): llegó tarde sin permiso.
- «denegado» (rojo): caseta pidió su ingreso por retardo y se lo negaron.
- «motivo_general» (verde): llegó tarde por un motivo general que registró caseta (tráfico, transporte…); no es retardo.

Salida
- «a_tiempo» (verde): salió a su hora.  «despues» (verde): salió después de su hora.
- «temprano_con_permiso» (verde): salió antes con permiso y no antes de lo autorizado.
- «pendiente» / «sin_registro» (ámbar), «fuera» (rojo, salió antes de lo autorizado), «temprano» (rojo, sin permiso).
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import horarios, tipos_permiso
from .models import ESTADOS_ACTIVOS, RECHAZADO, SOLICITADO, TIPO_RETARDO, MovimientoCaseta, Permiso, SalidaTarde, Usuario

TOLERANCIA_DEFECTO = 15  # minutos (como en caseta)
SALIDA_TEMPRANA = "salida_temprana"
TIPOS_PAREJA = (TIPO_RETARDO, SALIDA_TEMPRANA)
# Salir después de su hora es incidencia pasados estos minutos (salida 17:00: después de las 17:30); antes es normal
DESPUES_MIN = 30
SEMAFORO = {"a_tiempo": "verde", "tarde_con_permiso": "verde", "temprano_con_permiso": "verde", "despues": "verde",
            "motivo_general": "verde",
            "pendiente": "ambar", "sin_registro": "ambar", "acceso_caseta": "ambar",
            "fuera": "rojo", "retardo": "rojo", "temprano": "rojo", "denegado": "rojo"}


def _tol(u: Usuario, campo: str) -> timedelta:
    v = getattr(u.sede, campo, None) if u.sede else None
    return timedelta(minutes=TOLERANCIA_DEFECTO if v is None else v)


def _hhmm(t: time | None) -> str | None:
    return t.strftime("%H:%M") if t else None


def _min(a: time | None, b: time | None) -> int | None:
    """Minutos de a hasta b (positivo si b es después)."""
    if a is None or b is None:
        return None
    return int((datetime.combine(date.min, b) - datetime.combine(date.min, a)).total_seconds() // 60)


def _base_permiso(db: Session, p: Permiso) -> dict:
    entrada = p.tipo == TIPO_RETARDO
    return {"tipo": p.tipo, "id": p.id, "permiso_id": p.id, "tipo_nombre": tipos_permiso.nombre(db, p.usuario.sede_id, p.tipo),
            "estado_permiso": p.estado, "origen": "caseta" if p.registrado_por_id else "solicitud",
            # Llegada tarde: puede llegar hasta hora_fin; salida temprana: puede salir desde hora_inicio
            "autorizado": _hhmm(p.hora_fin if entrada else p.hora_inicio),
            "autorizo": p.revisado_por.nombre if p.revisado_por else None,
            "aprobador": p.aprobador.nombre if p.aprobador else None,
            "registrado_por": p.registrado_por.nombre if p.registrado_por else None,
            "tipo_nomina": p.tipo_nomina, "motivo": p.motivo, "motivo_rechazo": p.motivo_rechazo}


def _cerrar(out: dict, resultado: str, turno: time | None) -> dict:
    out["resultado"], out["semaforo"] = resultado, SEMAFORO[resultado]
    out["incidencia"] = resultado not in ("a_tiempo", "motivo_general")  # el motivo general no cuenta como retardo
    out["turno"] = _hhmm(turno)
    real = datetime.strptime(out["real"], "%H:%M").time() if out.get("real") else None
    out["minutos"] = _min(turno, real or (datetime.strptime(out["autorizado"], "%H:%M").time() if out.get("autorizado") else None))
    out["hora"] = out.get("real") or out.get("autorizado")
    return out


def _con_caseta(out: dict, m: MovimientoCaseta | None) -> dict:
    """Ingreso sin permiso que caseta dejó pasar: quién y por qué."""
    if m and m.justificacion:
        out["acceso_caseta"] = m.justificacion
        out["acceso_caseta_por"] = m.registrado_por.nombre if m.registrado_por else None
    return out


def _entrada(db: Session, u: Usuario, dia: date, turno: time | None, p: Permiso | None, movs: list[MovimientoCaseta]) -> dict | None:
    libre = next((m for m in movs if m.tipo == "entrada"), None)
    caseta = next((m for m in movs if m.tipo == "entrada" and m.justificacion), None)
    if p:
        out = {"lado": "entrada", **_base_permiso(db, p), "real": None, "real_fuente": None}
        if p.registrado_por_id:  # retardo de caseta: la hora real es la de su llegada
            out["real"], out["real_fuente"] = _hhmm(p.hora_fin), "caseta"
        else:
            m = next((m for m in movs if m.permiso_id == p.id and m.tipo == "entrada"), None) or libre
            if m:
                out["real"], out["real_fuente"], out["movimiento_id"] = _hhmm(m.hora), "caseta", m.id
        if p.estado == RECHAZADO:
            r = "denegado"
        elif p.estado == SOLICITADO:
            r = "pendiente"
        elif not out["real"]:
            r = "sin_registro"
        else:
            real = datetime.strptime(out["real"], "%H:%M").time()
            r = "fuera" if datetime.combine(dia, real) > datetime.combine(dia, p.hora_fin) + _tol(u, "tol_llegada_despues") else "tarde_con_permiso"
        return _cerrar(_con_caseta(out, caseta), r, turno)
    if libre:
        out = {"lado": "entrada", "tipo": "entrada", "id": libre.id, "movimiento_id": libre.id, "real": _hhmm(libre.hora),
               "real_fuente": "caseta", "registrado_por": libre.registrado_por.nombre if libre.registrado_por else None}
        tarde = turno and datetime.combine(dia, libre.hora) > datetime.combine(dia, turno) + _tol(u, "tol_llegada_despues")
        # Retardo sin permiso que caseta dejó pasar con su justificación: queda por revisar (ámbar)
        r = ("acceso_caseta" if libre.justificacion else "retardo") if tarde else "a_tiempo"
        if tarde and libre.motivo_general:
            r, out["motivo_general"] = "motivo_general", libre.motivo_general
        return _cerrar(_con_caseta(out, libre), r, turno)
    return None


def _salida(db: Session, u: Usuario, dia: date, turno: time | None, p: Permiso | None, st: SalidaTarde | None,
            movs: list[MovimientoCaseta]) -> dict | None:
    libre = next((m for m in reversed(movs) if m.tipo == "salida"), None)
    if p:
        out = {"lado": "salida", **_base_permiso(db, p), "real": None, "real_fuente": None}
        m = next((m for m in movs if m.permiso_id == p.id and m.tipo == "salida"), None) or libre
        if m:
            out["real"], out["real_fuente"], out["movimiento_id"] = _hhmm(m.hora), "caseta", m.id
        if p.estado == SOLICITADO:
            r = "pendiente"
        elif not m:
            r = "sin_registro"
        else:
            r = "fuera" if datetime.combine(dia, m.hora) < datetime.combine(dia, p.hora_inicio) - _tol(u, "tol_salida_antes") else "temprano_con_permiso"
        return _cerrar(out, r, turno)
    if st:
        out = {"lado": "salida", "tipo": "salida_tarde", "id": st.id, "salida_tarde_id": st.id, "real": _hhmm(st.hora_salida),
               "real_fuente": "caseta", "motivo": st.motivo, "registrado_por": st.registrado_por.nombre if st.registrado_por else None}
        return _cerrar(out, "despues" if st.minutos > DESPUES_MIN else "a_tiempo", st.hora_turno)
    if libre:
        out = {"lado": "salida", "tipo": "salida", "id": libre.id, "movimiento_id": libre.id, "real": _hhmm(libre.hora),
               "real_fuente": "caseta", "registrado_por": libre.registrado_por.nombre if libre.registrado_por else None}
        r = "a_tiempo"
        if turno:
            real, fin = datetime.combine(dia, libre.hora), datetime.combine(dia, turno)
            if real < fin - _tol(u, "tol_salida_antes"):
                r = "temprano"
            elif real > fin + timedelta(minutes=DESPUES_MIN):
                r = "despues"
        return _cerrar(out, r, turno)
    return None


def turno_del_dia(db: Session, u: Usuario):
    """Función fecha -> turno que la persona tenía ese día. De planta: el de su grupo (o su área) en el Rol de turnos de
    esa semana; `u.turno` es solo el de hoy (la rotación lo copia cada día), así que un día pasado se evalúa con el
    horario que de verdad tenía. Sin grupo o sin rol esa semana: su turno."""
    if u.grupo is None:
        return lambda d: u.turno
    from . import rotacion
    from .models import RotacionTurnos, Turno
    # La configuración de rotación de la sede, leída una sola vez y sin crearla (esto solo consulta)
    cfg = db.scalar(select(RotacionTurnos).where(RotacionTurnos.sede_id == u.sede_id)) or RotacionTurnos(
        sede_id=u.sede_id, activo=False, semanas=1, turnos_orden="")

    def turno(d: date):
        tid = rotacion.turno_de_area(u.grupo, u.subgrupo_id, d) or rotacion.turno_asignado(cfg, u.grupo, d)
        return (db.get(Turno, tid) if tid else None) or u.turno
    return turno


def dias(db: Session, u: Usuario, desde: date, hasta: date) -> dict[date, dict]:
    """Entrada y salida de cada día del rango que tiene algo: registros de caseta, permisos o salida tarde."""
    permisos = [p for p in db.scalars(select(Permiso).where(
        Permiso.usuario_id == u.id, Permiso.tipo.in_(TIPOS_PAREJA), Permiso.fecha >= desde, Permiso.fecha <= hasta))
        if p.estado in ESTADOS_ACTIVOS or (p.estado == RECHAZADO and p.tipo == TIPO_RETARDO and p.registrado_por_id)]
    llegadas = {p.fecha: p for p in sorted(permisos, key=lambda p: p.estado == RECHAZADO, reverse=True) if p.tipo == TIPO_RETARDO}
    tempranas = {p.fecha: p for p in permisos if p.tipo == SALIDA_TEMPRANA}
    tardes = {s.fecha: s for s in db.scalars(select(SalidaTarde).where(
        SalidaTarde.usuario_id == u.id, SalidaTarde.cancelado.is_(False), SalidaTarde.fecha >= desde, SalidaTarde.fecha <= hasta))}
    movs: dict[date, list[MovimientoCaseta]] = defaultdict(list)
    for m in db.scalars(select(MovimientoCaseta).where(
            MovimientoCaseta.clase == "persona", MovimientoCaseta.usuario_id == u.id,
            MovimientoCaseta.fecha >= desde, MovimientoCaseta.fecha <= hasta).order_by(MovimientoCaseta.hora, MovimientoCaseta.id)):
        # Los de una salida durante la jornada (salir y regresar) no son su entrada ni su salida del día
        if m.permiso_id and m.permiso and m.permiso.tipo not in TIPOS_PAREJA:
            continue
        movs[m.fecha].append(m)
    res = {}
    turno_en = turno_del_dia(db, u)
    for d in sorted(set(llegadas) | set(tempranas) | set(tardes) | set(movs)):
        h = horarios.horario_de(turno_en(d), d)
        e = _entrada(db, u, d, h["entrada"] if h else None, llegadas.get(d), movs.get(d, []))
        s = _salida(db, u, d, h["salida"] if h else None, tempranas.get(d), tardes.get(d), movs.get(d, []))
        if e or s:
            res[d] = {"horario": {"entrada": _hhmm(h["entrada"]), "salida": _hhmm(h["salida"])} if h else None,
                      "entrada": e, "salida": s}
    return res


CAMPOS_CALENDARIO = ("lado", "tipo", "id", "semaforo", "resultado", "incidencia", "hora", "real", "autorizado", "turno", "minutos")


def para_calendario(db: Session, u: Usuario, desde: date, hasta: date) -> list[dict]:
    """Lo mínimo de cada entrada y salida para pintar el calendario (el detalle se pide por día)."""
    res = []
    for d, x in dias(db, u, desde, hasta).items():
        for lado in ("entrada", "salida"):
            if x[lado]:
                res.append({"fecha": d.isoformat(), **{k: x[lado].get(k) for k in CAMPOS_CALENDARIO}})
    return res


def del_dia(db: Session, u: Usuario, dia: date) -> dict:
    """Entrada y salida de una persona en un día, con su horario y la validación de cada una."""
    x = dias(db, u, dia, dia).get(dia)
    t = turno_del_dia(db, u)(dia)
    h = horarios.horario_de(t, dia)
    return {"fecha": dia.isoformat(), "usuario_id": u.id, "nombre": u.nombre, "puesto": u.puesto,
            "tiene_foto": u.foto_tipo is not None, "turno": t.nombre if t else None,
            "horario": {"entrada": _hhmm(h["entrada"]), "salida": _hhmm(h["salida"])} if h else None,
            "entrada": x["entrada"] if x else None, "salida": x["salida"] if x else None}
