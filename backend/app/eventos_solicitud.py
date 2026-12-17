"""Registro de cambios de estatus de las solicitudes para la API externa (notificaciones en otra aplicación).

Escucha cada flush de SQLAlchemy y, por cada solicitud de vacaciones o permiso que cambió de estatus,
inserta una fila en `eventos_solicitud` en la misma transacción (si la operación se revierte, el evento también).
Los borradores no generan eventos: solo lo que el empleado envió de verdad. Las consultas médicas no se registran.
"""
from sqlalchemy import event, insert, inspect, select
from sqlalchemy.orm import Session

from .models import (
    BORRADOR, CANCELADO, PERMISO_CONSULTA_MEDICA, RECHAZADO, SOLICITADO, VALIDADO, EventoSolicitud, PasoSolicitud,
    Permiso, SolicitudVacaciones, Usuario,
)
from .security import ahora

TIPOS = {SolicitudVacaciones: "vacaciones", Permiso: "permiso"}
POR_ESTADO = {SOLICITADO: "enviada", VALIDADO: "aprobada", RECHAZADO: "rechazada", CANCELADO: "cancelada",
              BORRADOR: "regresada_a_borrador"}


def _tipo(obj) -> str | None:
    t = TIPOS.get(type(obj))
    if t == "permiso" and obj.tipo == PERMISO_CONSULTA_MEDICA:
        return None
    return t


def _cambio(obj, campo):
    """(antes, después) si el atributo cambió en este flush; si no, None."""
    h = inspect(obj).attrs[campo].history
    if not h.has_changes():
        return None
    antes = h.deleted[0] if h.deleted else None
    despues = h.added[0] if h.added else getattr(obj, campo)
    return (antes, despues) if antes != despues else None


def _registrar(session: Session, _ctx):
    filas, vistos = [], set()

    def agregar(obj, evento, estado, anterior=None, detalle=None):
        t = _tipo(obj)
        if t is None or (t, obj.id) in vistos:
            return
        vistos.add((t, obj.id))
        filas.append({"tipo": t, "solicitud_id": obj.id, "usuario_id": obj.usuario_id, "evento": evento,
                      "estado": estado, "estado_anterior": anterior, "detalle": (detalle or None) and detalle[:300]})

    for obj in session.new:
        if type(obj) in TIPOS and obj.estado != BORRADOR:
            agregar(obj, POR_ESTADO.get(obj.estado, obj.estado), obj.estado)

    for obj in session.dirty:
        if type(obj) in TIPOS:
            c = _cambio(obj, "estado")
            if c:
                anterior, nuevo = c
                evento = POR_ESTADO.get(nuevo, nuevo)
                if nuevo == SOLICITADO and anterior not in (None, BORRADOR):
                    evento = "reabierta"
                agregar(obj, evento, nuevo, anterior, obj.motivo_rechazo if nuevo == RECHAZADO else None)
                continue
            if obj.estado == BORRADOR:
                continue
            if (j := _cambio(obj, "aprobado_jefe_id")) and j[1] and obj.estado == SOLICITADO:
                agregar(obj, "aprobada_jefe", obj.estado, obj.estado)
        elif isinstance(obj, PasoSolicitud):
            reg = obj.__dict__.get("permiso") or obj.__dict__.get("vacacion")
            c = _cambio(obj, "estado")
            if reg is not None and c and c[1] == "aprobado" and reg.estado == SOLICITADO:
                agregar(reg, "paso_aprobado", SOLICITADO, SOLICITADO, obj.etiqueta)

    for obj in session.deleted:
        if type(obj) in TIPOS:
            estado = inspect(obj).attrs.estado.history
            original = (estado.deleted or estado.unchanged or [obj.estado])[0]
            if original != BORRADOR:
                agregar(obj, "eliminada", None, original)

    if not filas:
        return
    conn = session.connection()
    ids = {f["usuario_id"] for f in filas if f["usuario_id"]}
    sedes = dict(conn.execute(select(Usuario.id, Usuario.sede_id).where(Usuario.id.in_(ids))).all()) if ids else {}
    t = ahora()
    for f in filas:
        f["fecha"], f["sede_id"] = t, sedes.get(f["usuario_id"])
    conn.execute(insert(EventoSolicitud.__table__), filas)


def activar():
    event.listen(Session, "after_flush", _registrar)
