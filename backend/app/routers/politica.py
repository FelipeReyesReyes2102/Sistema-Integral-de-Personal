"""Política de vacaciones y permisos de cada sede.

La configura el GH de la sede (o la Gerencia GH / super administrador en las sedes que gestionan). Todos los
empleados pueden consultar la política de su sede (para saber qué permisos y módulos tienen habilitados).
"""
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from .. import reglas, tipos_permiso
from ..models import TIPOS_EMPLEADO, TIPOS_PERMISO_SOLICITABLES, PoliticaHoras, Sede, Turno, Usuario
from ..schemas import PoliticaHorasIn, PoliticaIn
from ..security import auditar, get_current_user, require_permiso

require_config = require_permiso("configuracion.vacaciones")  # Configuración → Reglas de vacaciones
from ..sedes import Alcance, alcance, crear_politicas_horas, crear_tipos_empleado, gestiona
from ..services import empleado_visible, reglas_de_sede, tipo_empleado

router = APIRouter(prefix="/api", tags=["política de la sede"])


def _politica_horas_out(db: Session, p: PoliticaHoras) -> dict:
    """Sus empleados (los de ese tipo de empleado) y los turnos que tienen, con las horas de su jornada."""
    usuarios = [u for u in db.scalars(select(Usuario).where(Usuario.sede_id == p.sede_id, Usuario.activo.is_(True),
                                                             Usuario.rol.in_(("oficina", "planta"))))
                if tipo_empleado(u) == p.tipo_empleado]
    vistos = {}
    for u in usuarios:
        if u.turno is not None:
            vistos.setdefault(u.turno.id, {"nombre": u.turno.nombre, "horas_dia": u.turno.horas_jornada})
    turnos = sorted(vistos.values(), key=lambda t: t["nombre"])
    tipo = next((t for t in db.get(Sede, p.sede_id).tipos_empleado if t.clave == p.tipo_empleado), None)
    return {"id": p.id, "tipo_empleado": p.tipo_empleado,
            "tipo_empleado_nombre": tipo.nombre if tipo else TIPOS_EMPLEADO.get(p.tipo_empleado, p.tipo_empleado),
            "nombre": p.nombre, "activa": p.activa, "horas_por_dia": p.horas_por_dia, "por_horas": p.por_horas,
            "minimo_horas": p.minimo_horas, "descripcion": p.descripcion, "empleados": len(usuarios), "turnos": turnos,
            "actualizado": p.actualizado.isoformat() if p.actualizado else None}


def _politicas_horas(db: Session, sede: Sede) -> list[dict]:
    """Una por tipo de empleado activo del catálogo, en su orden."""
    crear_tipos_empleado(db, sede)
    crear_politicas_horas(db, sede)
    orden = [t.clave for t in sede.tipos_empleado if t.activo]
    return [_politica_horas_out(db, p) for p in sorted((p for p in sede.politicas_horas if p.tipo_empleado in orden),
                                                        key=lambda p: orden.index(p.tipo_empleado))]


def _politica(db: Session, sede: Sede) -> dict:
    usan = dict(db.execute(select(Usuario.turno_id, func.count(Usuario.id)).where(Usuario.activo.is_(True))
                           .group_by(Usuario.turno_id)).all())
    turnos = [{"id": t.id, "nombre": t.nombre, "horas_dia": t.horas_jornada, "fijo": t.fijo,
               "dias_fijos": [int(d) for d in (t.dias_fijos or "").split(",") if d], "bloque_minimo": t.bloque_minimo,
               "descuento": t.descuento, "por_horas": t.por_horas, "minimo_horas": t.minimo_horas,
               "empleados": usan.get(t.id, 0)}
              for t in db.scalars(select(Turno).where(Turno.sede_id == sede.id, Turno.activo.is_(True)).order_by(Turno.id))]
    filas, propia = reglas_de_sede(db, sede.id)
    return {
        "sede_id": sede.id, "sede_nombre": sede.nombre, "zona_horaria": sede.zona_horaria,
        "meses_vigencia": sede.meses_vigencia, "equivalencia_horas": sede.equivalencia_horas,
        "dias_anticipacion": sede.dias_anticipacion,
        "tipos_permiso": [t.clave for t in tipos_permiso.de_sede(db, sede.id, solo_activos=True)],
        "permisos_tipos": [{"clave": t.clave, "nombre": t.nombre, "modalidad": t.modalidad, "pide_nomina": t.pide_nomina,
                            "limite_cantidad": t.limite_cantidad, "limite_unidad": t.limite_unidad,
                            "limite_periodo": t.limite_periodo, "max_dias_solicitud": t.max_dias_solicitud,
                            "color": t.color, "base": t.base} for t in tipos_permiso.de_sede(db, sede.id, solo_activos=True)],
        "home_office_max_dias": sede.home_office_max_dias,
        "modulo_consultas": sede.modulo_consultas, "modulo_cumpleanos": sede.modulo_cumpleanos,
        "generacion_dias": sede.generacion_dias or "aniversario",
        "aprobacion_gh_vacaciones": sede.aprobacion_gh_vacaciones, "aprobacion_gh_permisos": sede.aprobacion_gh_permisos,
        "caseta_activo": sede.caseta_activo,
        "caseta_qr": sede.caseta_qr, "tol_salida_antes": sede.tol_salida_antes, "tol_llegada_despues": sede.tol_llegada_despues,
        "tol_regreso_despues": sede.tol_regreso_despues,
        "turnos": turnos,
        "jornada_maxima": [{"desde": d.isoformat(), "horas": h} for d, h in reglas.parse_jornada_maxima(sede.jornada_maxima)],
        "politicas_horas": _politicas_horas(db, sede),
        "tabla_propia": propia, "tabla": [{"anios_desde": r.anios_desde, "anios_hasta": r.anios_hasta, "dias": r.dias}
                                          for r in filas],
    }


def _sede(db: Session, sede_id: int | None) -> Sede:
    sede = db.get(Sede, sede_id) if sede_id else None
    if sede is None:
        raise HTTPException(404, "Sede no encontrada")
    return sede


@router.get("/politica")
def obtener(usuario_id: int | None = None, sede_id: int | None = None, db: Session = Depends(get_db),
            user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    """Política de la sede activa; con `usuario_id`, la de la sede de ese empleado (si lo puede consultar); con
    `sede_id`, la de una de las sedes que administra."""
    if sede_id and alc.permite(sede_id) or (sede_id and gestiona(user, sede_id, "configuracion.vacaciones", "empleados.ver")):
        return _politica(db, _sede(db, sede_id))
    if usuario_id:
        return _politica(db, _sede(db, empleado_visible(db, user, usuario_id).sede_id))
    return _politica(db, _sede(db, alc.defecto))


@router.put("/politica")
def guardar(data: PoliticaIn, request: Request, db: Session = Depends(get_db), admin: Usuario = Depends(require_config),
            alc: Alcance = Depends(alcance)):
    sede = _sede(db, alc.defecto)
    sede.meses_vigencia, sede.equivalencia_horas = data.meses_vigencia, data.equivalencia_horas
    sede.dias_anticipacion = data.dias_anticipacion
    tipos = tipos_permiso.de_sede(db, sede.id)
    if data.tipos_permiso is not None:  # compatibilidad: activa o desactiva los tipos base
        for t in tipos:
            if t.base:
                t.activo = t.clave in data.tipos_permiso
    if data.home_office_max_dias:
        for t in tipos:
            if t.clave == "home_office":
                t.max_dias_solicitud = data.home_office_max_dias
    tipos_permiso.sincronizar_sede(db, sede)
    sede.modulo_consultas, sede.modulo_cumpleanos = data.modulo_consultas, data.modulo_cumpleanos
    sede.generacion_dias = data.generacion_dias
    from .. import flujos
    if data.aprobacion_gh_vacaciones != sede.aprobacion_gh_vacaciones:  # los flujos de los procesos siguen la casilla
        flujos.ajustar_gh(db, sede.id, "vacaciones", data.aprobacion_gh_vacaciones)
    if data.aprobacion_gh_permisos != sede.aprobacion_gh_permisos:
        flujos.ajustar_gh(db, sede.id, flujos.HOME_OFFICE, data.aprobacion_gh_permisos)
    sede.aprobacion_gh_vacaciones, sede.aprobacion_gh_permisos = data.aprobacion_gh_vacaciones, data.aprobacion_gh_permisos
    for campo in ("caseta_qr", "tol_salida_antes", "tol_llegada_despues", "tol_regreso_despues"):
        if getattr(data, campo) is not None:
            setattr(sede, campo, getattr(data, campo))
    if data.jornada_maxima is not None:
        limites = sorted({l.desde: l.horas for l in data.jornada_maxima}.items())
        sede.jornada_maxima = ";".join(f"{d.isoformat()}:{h}" for d, h in limites) or None
    auditar(db, "politica_sede", actor_id=admin.id,
            detalle=f"{sede.nombre}: vigencia {data.meses_vigencia} meses · anticipación {data.dias_anticipacion} d · "
                    f"permisos {sede.tipos_permiso or 'ninguno'} · "
                    f"QR en caseta {'activo' if sede.caseta_qr else 'desactivado'} · tolerancias caseta: salida {sede.tol_salida_antes} min antes, llegada {sede.tol_llegada_despues} min, "
                    f"regreso {sede.tol_regreso_despues} min · jornada máxima "
                    + ", ".join(f"{h} h desde {d:%d/%m/%Y}" for d, h in reglas.parse_jornada_maxima(sede.jornada_maxima)),
                    request=request)
    db.commit()
    return _politica(db, sede)


@router.get("/politicas-horas")
def listar_politicas_horas(db: Session = Depends(get_db), _=Depends(require_config), alc: Alcance = Depends(alcance)):
    return _politicas_horas(db, _sede(db, alc.defecto))


@router.put("/politicas-horas/{pid}")
def editar_politica_horas(pid: int, data: PoliticaHorasIn, request: Request, db: Session = Depends(get_db),
                          admin: Usuario = Depends(require_config), alc: Alcance = Depends(alcance)):
    """Edita, activa o desactiva una política de conversión por horas. Los saldos se recalculan al consultarlos."""
    p = db.get(PoliticaHoras, pid)
    if not p or not alc.permite(p.sede_id):
        raise HTTPException(404, "Política no encontrada")
    antes = p.activa
    for k, v in data.model_dump().items():
        setattr(p, k, v.strip() if isinstance(v, str) else v)
    if not p.descripcion:
        p.descripcion = None
    estado = "activada" if p.activa and not antes else "desactivada" if antes and not p.activa else "editada"
    auditar(db, "politica_horas", actor_id=admin.id,
            detalle=f"{db.get(Sede, p.sede_id).nombre} · {p.nombre} {estado}: 1 día = {p.horas_por_dia} h"
                    f"{f' · horas sueltas desde {p.minimo_horas} h' if p.por_horas else ' · por jornada completa'}",
            request=request)
    db.commit()
    return _politica_horas_out(db, p)


def _commit(db: Session):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Ya existe uno con ese nombre en la sede.")
