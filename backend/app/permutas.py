"""Permuta de día (1 a 1): trabajar un día que no le toca a cambio de descansar un día laborable.

- Los días a trabajar son días que, según su turno o el Rol de turnos, **no** le tocan (nunca festivos); se trabajan con
  el horario de su turno para ese día de la semana.
- Por cada día a trabajar elige en la misma solicitud qué día laborable descansa o lo deja **a su saldo de permuta**
  (un conteo aparte de sus vacaciones) para elegirlo después, antes del vencimiento que pone su jefe al aprobar.
- Lo aprueban su jefe y luego GH. Ya validada, su calendario cambia: el día trabajado cuenta como laborable y el de
  descanso como descanso (vacaciones, permisos y asistencia lo toman en cuenta).
"""
from __future__ import annotations

from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import horarios
from .models import (
    CANCELADO, ESTADOS_ACTIVOS, RECHAZADO, SOLICITADO, VALIDADO, Permiso, PermutaDia, SolicitudVacaciones, Usuario,
)

TIPO = "permuta"
VENCE_DEFECTO = 90        # días después del día trabajado, si el jefe no pone otro vencimiento
MAX_DIAS = 10             # días (a trabajar + a descansar) por solicitud
HORIZONTE = 120           # hasta cuántos días adelante se puede pedir


def vence(f: PermutaDia) -> date:
    return f.vencimiento or f.fecha_trabajo + timedelta(days=VENCE_DEFECTO)


def _descanso_activo(f: PermutaDia) -> bool:
    return bool(f.fecha_descanso and f.descanso_permiso is not None and f.descanso_permiso.estado in ESTADOS_ACTIVOS)


def cambios_de(db: Session, usuario_id: int) -> dict[date, int]:
    """Días que la permuta validada cambia en su calendario: {fecha: 1 (trabaja) | 0 (descansa)}."""
    cambios: dict[date, int] = {}
    trab = select(PermutaDia.fecha_trabajo).join(Permiso, Permiso.id == PermutaDia.permiso_id).where(
        PermutaDia.usuario_id == usuario_id, Permiso.estado == VALIDADO)
    for (d,) in db.execute(trab):
        cambios[d] = 1
    desc = select(PermutaDia.fecha_descanso).join(Permiso, Permiso.id == PermutaDia.descanso_permiso_id).where(
        PermutaDia.usuario_id == usuario_id, PermutaDia.fecha_descanso.is_not(None), Permiso.estado == VALIDADO)
    for (d,) in db.execute(desc):
        cambios[d] = 0
    return cambios


def filas_de(db: Session, usuario_id: int) -> list[PermutaDia]:
    return list(db.scalars(select(PermutaDia).where(PermutaDia.usuario_id == usuario_id)
                           .order_by(PermutaDia.fecha_trabajo, PermutaDia.id)))


def estado_fila(f: PermutaDia, hoy: date) -> str:
    """Cómo va cada día a trabajar: por_aprobar, rechazado, por_trabajar, pendiente (descanso por aprobar), usado,
    disponible (en su saldo) o vencido."""
    e = f.permiso.estado
    if e in (RECHAZADO, CANCELADO):
        return "rechazado" if e == RECHAZADO else "cancelado"
    if e != VALIDADO:
        return "por_aprobar"
    if _descanso_activo(f):
        return "usado" if f.descanso_permiso.estado == VALIDADO else "pendiente"
    if f.fecha_trabajo > hoy:
        return "por_trabajar"
    return "vencido" if vence(f) < hoy else "disponible"


def saldo(db: Session, u: Usuario, hoy: date) -> dict:
    """Saldo de permuta (aparte de las vacaciones): días ganados al trabajar y aún sin descansar."""
    cuenta = {k: 0 for k in ("por_aprobar", "por_trabajar", "pendiente", "usado", "disponible", "vencido")}
    filas, proximo = [], None
    for f in filas_de(db, u.id):
        st = estado_fila(f, hoy)
        if st in cuenta:
            cuenta[st] += 1
        if st == "disponible" and (proximo is None or vence(f) < proximo):
            proximo = vence(f)
        if st not in ("rechazado", "cancelado"):
            filas.append({"id": f.id, "permiso_id": f.permiso_id, "fecha_trabajo": f.fecha_trabajo,
                          "fecha_descanso": f.fecha_descanso if _descanso_activo(f) else None,
                          "vencimiento": vence(f), "vencimiento_jefe": f.vencimiento is not None, "estado": st})
    return {**cuenta, "proximo_vencimiento": proximo, "dias": filas}


def disponibles(db: Session, u: Usuario, hoy: date) -> list[PermutaDia]:
    """Días ganados que puede descansar (ya trabajados, sin descanso y sin vencer), primero los que vencen antes."""
    return sorted((f for f in filas_de(db, u.id) if estado_fila(f, hoy) == "disponible"), key=vence)


def de_solicitud(db: Session, p: Permiso) -> tuple[list[PermutaDia], list[PermutaDia]]:
    """(días a trabajar pedidos en esta solicitud, días de su saldo que descansa en esta solicitud)."""
    trabajo = list(db.scalars(select(PermutaDia).where(PermutaDia.permiso_id == p.id).order_by(PermutaDia.fecha_trabajo)))
    saldo_ = list(db.scalars(select(PermutaDia).where(PermutaDia.descanso_permiso_id == p.id,
                                                      PermutaDia.permiso_id != p.id).order_by(PermutaDia.fecha_descanso)))
    return trabajo, saldo_


def _hhmm(h: dict | None) -> str | None:
    return f"{h['entrada']:%H:%M}–{h['salida']:%H:%M}" if h else None


def detalle(db: Session, p: Permiso) -> list[dict]:
    """Los días de la solicitud para mostrarla (aprobación, detalle, Teams)."""
    trabajo, saldo_ = de_solicitud(db, p)
    u = p.usuario
    out = []
    for f in trabajo:
        desc = f.fecha_descanso if f.descanso_permiso_id == p.id else None
        out.append({"tipo": "trabajo", "fecha": f.fecha_trabajo, "horario": _hhmm(horarios.horario_de(u.turno, f.fecha_trabajo)),
                    "descanso": desc, "a_saldo": desc is None, "vencimiento": vence(f) if desc is None else None,
                    "vencimiento_jefe": f.vencimiento is not None})
    for f in saldo_:
        out.append({"tipo": "saldo", "fecha": f.fecha_descanso, "trabajado": f.fecha_trabajo, "vencimiento": vence(f)})
    return out


def texto(db: Session, p: Permiso) -> list[str]:
    """Renglones para la tarjeta de Teams y los correos."""
    f = lambda d: d.strftime("%d/%m/%Y") if d else ""  # noqa: E731
    lineas = []
    for x in detalle(db, p):
        if x["tipo"] == "trabajo":
            cambio = f"descansa el {f(x['descanso'])}" if x["descanso"] else "el descanso va a su saldo de permuta"
            lineas.append(f"Trabaja el {f(x['fecha'])} ({x['horario'] or 'sin horario'}) · {cambio}")
        else:
            lineas.append(f"Descansa el {f(x['fecha'])} con su saldo (día trabajado el {f(x['trabajado'])})")
    return lineas


def _ocupado(db: Session, u: Usuario, d: date, excluir_permiso: int | None = None) -> str | None:
    """¿Ese día ya tiene vacaciones, otro permiso por días o una permuta activa?"""
    if db.scalar(select(SolicitudVacaciones.id).where(
            SolicitudVacaciones.usuario_id == u.id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS),
            SolicitudVacaciones.fecha_inicio <= d, SolicitudVacaciones.fecha_fin >= d).limit(1)):
        return "ya tiene vacaciones"
    activos = select(Permiso.id).where(Permiso.estado.in_(ESTADOS_ACTIVOS))
    if excluir_permiso:
        activos = activos.where(Permiso.id != excluir_permiso)
    if db.scalar(select(PermutaDia.id).where(PermutaDia.usuario_id == u.id, PermutaDia.fecha_trabajo == d,
                                             PermutaDia.permiso_id.in_(activos)).limit(1)):
        return "ya tiene una permuta para trabajarlo"
    if db.scalar(select(PermutaDia.id).where(PermutaDia.usuario_id == u.id, PermutaDia.fecha_descanso == d,
                                             PermutaDia.descanso_permiso_id.in_(activos)).limit(1)):
        return "ya tiene una permuta para descansarlo"
    otro = db.scalar(select(Permiso).where(
        Permiso.usuario_id == u.id, Permiso.estado.in_(ESTADOS_ACTIVOS), Permiso.tipo != TIPO,
        Permiso.fecha <= d, func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= d).limit(1))
    if otro is not None:
        from . import tipos_permiso
        return f"ya tiene {tipos_permiso.nombre(db, u.sede_id, otro.tipo).lower()}"
    return None


def dias(db: Session, u: Usuario, desde: date, hasta: date) -> list[dict]:
    """Para el formulario: cada día con si le toca trabajar, si es festivo, su horario y si ya está ocupado."""
    from .services import ciclo_de, festivos_de
    ciclo, fest = ciclo_de(u), festivos_de(db, u, desde, hasta)
    out, d = [], desde
    while d <= hasta:
        out.append({"fecha": d, "laborable": ciclo.es_laboral(d), "festivo": d in fest,
                    "horario": _hhmm(horarios.horario_de(u.turno, d)), "ocupado": _ocupado(db, u, d)})
        d += timedelta(days=1)
    return out


def crear(db: Session, empleado: Usuario, actor: Usuario, trabajos: list[tuple[date, date | None]],
          usar_saldo: list[date], motivo: str, aprobador_id: int | None, es_gh: bool) -> Permiso:
    """Valida y crea la solicitud de permuta (queda por aprobar de su jefe y luego GH)."""
    from . import flujos
    from .sedes import hoy_de
    from .services import ciclo_de, festivos_de

    motivo = " ".join((motivo or "").split())
    if len(motivo) < 5:
        raise HTTPException(422, "Escribe el motivo de la permuta.")
    if not trabajos and not usar_saldo:
        raise HTTPException(422, "Elige al menos un día a trabajar o un día de tu saldo para descansar.")
    descansos = [d for _, d in trabajos if d] + list(usar_saldo)
    todas = [t for t, _ in trabajos] + descansos
    if len(todas) > MAX_DIAS * 2 or len(trabajos) + len(usar_saldo) > MAX_DIAS:
        raise HTTPException(422, f"Puedes pedir máximo {MAX_DIAS} días de permuta por solicitud.")
    if len(set(todas)) != len(todas):
        raise HTTPException(422, "Repetiste un día: cada día solo puede estar una vez en la permuta.")
    if empleado.turno is None:
        raise HTTPException(422, "No tienes turno asignado; pide a GH que te asigne uno para poder hacer una permuta.")
    hoy = hoy_de(empleado)
    if not es_gh and min(todas) < hoy:
        raise HTTPException(422, "No puedes elegir días que ya pasaron.")
    if max(todas) > hoy + timedelta(days=HORIZONTE):
        raise HTTPException(422, f"Solo puedes programar permutas en los próximos {HORIZONTE} días.")
    ciclo, fest = ciclo_de(empleado), festivos_de(db, empleado, min(todas), max(todas))
    f = lambda d: d.strftime("%d/%m/%Y")  # noqa: E731
    for t, _ in trabajos:
        if t in fest:
            raise HTTPException(422, f"El {f(t)} es festivo; no se puede elegir para la permuta.")
        if ciclo.es_laboral(t):
            raise HTTPException(422, f"El {f(t)} ya te toca trabajar; para trabajar elige un día que no te toque.")
        if horarios.horario_de(empleado.turno, t) is None:
            raise HTTPException(422, f"Tu turno no tiene horario para el {f(t)}.")
        if (motivo_ocupado := _ocupado(db, empleado, t)):
            raise HTTPException(422, f"El {f(t)} {motivo_ocupado}.")
    for d in descansos:
        if d in fest:
            raise HTTPException(422, f"El {f(d)} es festivo; no se puede elegir para la permuta.")
        if not ciclo.es_laboral(d):
            raise HTTPException(422, f"El {f(d)} no te toca trabajar; para descansar elige un día laborable.")
        if (motivo_ocupado := _ocupado(db, empleado, d)):
            raise HTTPException(422, f"El {f(d)} {motivo_ocupado}.")

    # Días del saldo: primero los que vencen antes, y el descanso tiene que ser antes de su vencimiento
    asignados: list[tuple[PermutaDia, date]] = []
    if usar_saldo:
        libres = disponibles(db, empleado, hoy)
        if len(libres) < len(usar_saldo):
            raise HTTPException(422, f"Solo tienes {len(libres)} día(s) disponible(s) en tu saldo de permuta.")
        for d in sorted(usar_saldo):
            fila = next((x for x in libres if vence(x) >= d), None)
            if fila is None:
                raise HTTPException(422, f"El {f(d)} es después del vencimiento de tus días de permuta disponibles.")
            libres.remove(fila)
            asignados.append((fila, d))

    t = empleado.turno
    p = Permiso(usuario_id=empleado.id, tipo=TIPO, fecha=min(todas), fecha_fin=max(todas),
                hora_inicio=t.hora_entrada, hora_fin=t.hora_salida, horas=0.0, motivo=motivo,
                departamento=empleado.departamento, aprobador_id=aprobador_id, estado=SOLICITADO)
    db.add(p)
    db.flush()
    for trabajo, descanso in trabajos:
        db.add(PermutaDia(usuario_id=empleado.id, permiso_id=p.id, fecha_trabajo=trabajo, fecha_descanso=descanso,
                          descanso_permiso_id=p.id if descanso else None))
    for fila, d in asignados:
        fila.fecha_descanso, fila.descanso_permiso_id = d, p.id
    db.flush()
    flujos.iniciar(db, p)
    return p


def poner_vencimiento(db: Session, p: Permiso, vencimiento: date) -> int:
    """El jefe (o GH) pone hasta cuándo puede descansar los días que esta solicitud manda a su saldo."""
    filas = [f for f in db.scalars(select(PermutaDia).where(PermutaDia.permiso_id == p.id)) if not _descanso_activo(f)]
    if not filas:
        return 0
    ultimo = max(f.fecha_trabajo for f in filas)
    if vencimiento < ultimo:
        raise HTTPException(422, f"El vencimiento no puede ser antes del último día a trabajar ({ultimo:%d/%m/%Y}).")
    for f in filas:
        f.vencimiento = vencimiento
    return len(filas)
