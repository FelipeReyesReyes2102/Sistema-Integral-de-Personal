"""Reporte del equipo por mes o por año: vacaciones, home office, permisos, incapacidades, consultas, retardos,
salidas temprano y tiempo después de su hora (de su entrada y salida del día). El PDF lo arma el navegador."""
from __future__ import annotations

from datetime import date

from sqlalchemy.orm import Session

from . import asistencia
from .models import Usuario

CAMPOS = [
    ("nombre", "Empleado"), ("numero_empleado", "Nómina"), ("puesto", "Puesto"), ("grupo", "Grupo"),
    ("vacaciones_dias", "Vacaciones (días aprobados)"), ("vacaciones_pendientes", "Vacaciones por aprobar (días)"),
    ("home_office_dias", "Home office (días)"),
    ("permisos", "Permisos"), ("permisos_horas", "Permisos (horas)"),
    ("incapacidad_dias", "Incapacidad (días)"), ("consultas", "Consultas médicas"),
    ("retardos", "Retardos"), ("retardos_sin_permiso", "Retardos sin permiso o fuera de lo autorizado"),
    ("retardos_min", "Tiempo de retardos (min)"),
    ("salidas_temprano", "Salidas temprano"), ("salidas_temprano_min", "Tiempo de salidas temprano (min)"),
    ("salidas_despues", "Salidas después de su hora"), ("salidas_despues_min", "Tiempo después de su hora (min)"),
    ("balance_min", "Balance (min): positivo le debemos, negativo nos debe"),
]
# Lo que cuenta como permiso en el reporte (la llegada tarde y la salida temprana van en retardos y salidas)
NO_PERMISO = {"home_office", "llegada_tarde", "salida_temprana", "consulta_medica", "salida_equipo"}


def fila(db: Session, u: Usuario, desde: date, hasta: date, dias_asis: dict | None = None) -> dict:
    """Totales de una persona en el rango. `dias_asis`: su asistencia ya calculada (para no repetirla)."""
    from .routers.calendario import _consultas, _dias_vacaciones, _incapacidades, _permisos_por_dia
    r = {"usuario_id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado, "puesto": u.puesto,
         "grupo": u.grupo.nombre if u.grupo else None}
    vac = _dias_vacaciones(db, u, desde, hasta).values()
    r["vacaciones_dias"] = sum(1 for v in vac if v["estado"] == "validado")
    r["vacaciones_pendientes"] = sum(1 for v in vac if v["estado"] == "solicitado")
    pms = [p for p in _permisos_por_dia(db, u, desde, hasta) if p["estado"] == "validado"]
    r["home_office_dias"] = sum(1 for p in pms if p["cat"] == "home_office")
    otros = {p["id"]: p for p in pms if p["cat"] not in NO_PERMISO}
    r["permisos"] = len(otros)
    from .models import Permiso
    r["permisos_horas"] = round(sum(db.get(Permiso, i).horas or 0 for i in otros), 2)
    r["incapacidad_dias"] = sum(1 for i in _incapacidades(db, u, desde, hasta) if i["estado"] == "validado")
    r["consultas"] = len(_consultas(db, u, desde, hasta, False))
    ret = tem = des = 0
    ret_rojo = ret_min = tem_min = des_min = 0
    for x in (dias_asis if dias_asis is not None else asistencia.dias(db, u, desde, hasta)).values():
        e, s = x["entrada"], x["salida"]
        if e and e["incidencia"]:
            ret += 1
            ret_min += max(e["minutos"] or 0, 0)
            ret_rojo += e["semaforo"] == "rojo" or e["resultado"] == "acceso_caseta"  # sin permiso del jefe
        if s and s["incidencia"]:
            if s["resultado"] == "despues":
                des += 1
                des_min += max(s["minutos"] or 0, 0)
            else:
                tem += 1
                tem_min += max(-(s["minutos"] or 0), 0)
    r.update(retardos=ret, retardos_sin_permiso=ret_rojo, retardos_min=ret_min, salidas_temprano=tem,
             salidas_temprano_min=tem_min, salidas_despues=des, salidas_despues_min=des_min,
             # Balance de tiempo: lo que se quedó después de su hora menos lo que llegó tarde o salió antes
             balance_min=des_min - ret_min - tem_min)
    return r


def totales(filas: list[dict]) -> dict:
    return {k: round(sum(f[k] or 0 for f in filas), 2) for k, _ in CAMPOS[4:]}


_CAMPOS_LADO = ("hora", "real", "resultado", "semaforo", "minutos", "turno", "autorizado", "tipo_nombre", "estado_permiso",
                "origen", "motivo", "acceso_caseta", "acceso_caseta_por", "motivo_general")


def incidencias(dias_asis: dict) -> list[dict]:
    """Los días con la entrada o la salida fuera de lo normal (retardo, salida temprano, después de su hora…)."""
    res = []
    for d, x in sorted(dias_asis.items()):
        e, s = x["entrada"], x["salida"]
        if (e and e["incidencia"]) or (s and s["incidencia"]):
            res.append({"fecha": d.isoformat(), "horario": x["horario"],
                        "entrada": {k: e.get(k) for k in _CAMPOS_LADO} if e else None,
                        "salida": {k: s.get(k) for k in _CAMPOS_LADO} if s else None})
    return res


_CARGO = {"jefe": "jefe inmediato", "jefe_del_jefe": "jefe del jefe inmediato", "gh": "Gestión Humana",
          "gh_elegido": "Gestión Humana", "ti": "TI"}


def _autorizo(s) -> str:
    """Quién la autorizó (jefe y GH si son distintos); si está pendiente, a quién le toca."""
    pasos = getattr(s, "pasos", None) or []
    if pasos:  # cadena de aprobación: cada paso aprobado y, si falta, el paso actual
        hechos = [f"{p.decidido_por.nombre} ({_CARGO.get(p.aprobador, p.etiqueta)})"
                  for p in pasos if p.estado == "aprobado" and p.decidido_por]
        actual = next((p for p in pasos if p.estado == "pendiente"), None)
        if s.estado == "solicitado" and actual is not None:
            hechos.append(f"pendiente de {_CARGO.get(actual.aprobador, actual.etiqueta)}")
        texto = " · ".join(dict.fromkeys(hechos))
        if texto:
            return texto[0].upper() + texto[1:]
    jefe = s.aprobado_jefe.nombre if s.aprobado_jefe else None
    gh = s.revisado_por.nombre if s.revisado_por else None
    if s.estado == "validado":
        return f"{jefe} (jefe inmediato) · {gh} (Gestión Humana)" if jefe and gh and jefe != gh else gh or jefe or "Administración"
    if jefe:
        return f"{jefe} (jefe inmediato) · pendiente de Gestión Humana"
    return f"Pendiente de {s.aprobador.nombre}" if s.aprobador else "Pendiente de autorización"


def solicitudes(db: Session, u: Usuario, desde: date, hasta: date) -> dict:
    """El registro de vacaciones, home office y permisos (aprobados o por aprobar) que tocan el rango, para el PDF."""
    from sqlalchemy import func, select

    from . import tipos_permiso
    from .models import Permiso, SolicitudVacaciones
    from .routers.calendario import _permisos_por_dia
    vac = db.scalars(select(SolicitudVacaciones).where(
        SolicitudVacaciones.usuario_id == u.id, SolicitudVacaciones.estado.in_(("solicitado", "validado")),
        SolicitudVacaciones.fecha_inicio <= hasta, SolicitudVacaciones.fecha_fin >= desde)
        .order_by(SolicitudVacaciones.fecha_inicio))
    vacaciones = [{"desde": s.fecha_inicio.isoformat(), "hasta": s.fecha_fin.isoformat(), "dias": s.dias_habiles,
                   "por_horas": s.por_horas, "horas": s.horas, "periodo": s.periodo.nombre if s.periodo else None,
                   "estado": s.estado, "autorizo": _autorizo(s), "comentario": s.comentario} for s in vac]
    # Días de cada permiso dentro del rango (el home office se cuenta por días laborales)
    dias: dict[int, int] = {}
    for p in _permisos_por_dia(db, u, desde, hasta):
        dias[p["id"]] = dias.get(p["id"], 0) + 1
    home, otros = [], []
    for p in db.scalars(select(Permiso).where(
            Permiso.usuario_id == u.id, Permiso.estado.in_(("solicitado", "validado")), Permiso.id.in_(list(dias) or [-1]),
            Permiso.fecha <= hasta, func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= desde).order_by(Permiso.fecha)):
        cat = tipos_permiso.categoria(p.tipo)
        x = {"desde": p.fecha.isoformat(), "hasta": (p.fecha_fin or p.fecha).isoformat(), "dias": dias.get(p.id, 0),
             "estado": p.estado, "autorizo": _autorizo(p), "motivo": p.motivo}
        if cat == "home_office":
            home.append(x)
        elif cat not in NO_PERMISO:
            por_dias = tipos_permiso.por_dias(db, u.sede_id, p.tipo)
            otros.append({**x, "tipo": tipos_permiso.nombre(db, u.sede_id, p.tipo), "por_dias": por_dias, "horas": p.horas,
                          "horario": None if por_dias else f"{p.hora_inicio:%H:%M}–{p.hora_fin:%H:%M}"})
    # Días que le restan: la suma de sus periodos vigentes con saldo (como «días disponibles» en su calendario)
    from .services import saldo_periodo
    restan = sum(s.dias_disponible for p in u.periodos if (s := saldo_periodo(db, p)).vigente and s.horas_disponible > 0)
    return {"vacaciones": vacaciones, "home_office": home, "permisos_registro": otros, "vacaciones_restantes": round(restan, 2)}
