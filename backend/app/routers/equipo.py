"""Sección del jefe: lista de jefes aprobadores y personal a cargo con sus saldos."""
from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..departamentos import catalogo as catalogo_departamentos
from ..database import get_db
from ..models import PERMISO_HOME_OFFICE, ROL_ADMIN, SOLICITADO, VALIDADO, AdminSede, Permiso, SolicitudVacaciones, Usuario
from ..models import ROLES_ADMIN, es_admin  # noqa: F401
from ..schemas import JefeOut, MiembroEquipoOut
from ..security import get_current_user
from ..sedes import admin_permite, gestiona
from ..services import del_grupo, saldo_periodo, sincronizar_periodos, usuario_out

router = APIRouter(prefix="/api", tags=["jefes y equipo"])


@router.get("/jefes", response_model=list[JefeOut])
def jefes(sede_id: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Jefes y administradores que pueden aprobar a personal de una sede (por defecto la del usuario).

    Los jefes solo tienen a cargo personas de su propia sede; un administrador también aparece en las sedes
    adicionales que administra. La lista y el alcance por sede siguen siendo por rol (no por tipo de usuario)."""
    sede = sede_id if sede_id and admin_permite(user, sede_id) else user.sede_id
    admins_extra = select(AdminSede.usuario_id).where(AdminSede.sede_id == sede)
    q = (select(Usuario)
         .where(Usuario.activo.is_(True), or_(Usuario.es_jefe.is_(True), Usuario.rol.in_(ROLES_ADMIN)),
                or_(Usuario.sede_id == sede, Usuario.id.in_(admins_extra)))
         .order_by(Usuario.nombre))
    return db.scalars(q).all()


@router.get("/gh-aprobadores", response_model=list[JefeOut])
def gh_aprobadores(sede_id: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Personal de GH que puede autorizar una excepción de vacaciones (adelanto, periodo largo más corto)."""
    from ..services import aprobadores_gh
    return aprobadores_gh(db, sede_id if sede_id and admin_permite(user, sede_id) else user.sede_id)


@router.get("/departamentos", response_model=list[str])
def departamentos(user: Usuario = Depends(get_current_user)):
    """Catálogo de departamentos activos (formularios de empleados y permisos)."""
    return catalogo_departamentos()


@router.get("/equipo", response_model=list[MiembroEquipoOut])
def mi_equipo(jefe_id: int | None = None, anio: int | None = None, db: Session = Depends(get_db),
              user: Usuario = Depends(get_current_user)):
    """Personal a cargo del usuario (o de `jefe_id` si es administrador) con su saldo de vacaciones y, del año
    `anio` (por defecto el actual), cuántos permisos y home office tiene por aprobar y tomados."""
    jefe = user.id
    if jefe_id and (j := db.get(Usuario, jefe_id)) and gestiona(user, j.sede_id, "empleados.ver"):
        jefe = jefe_id
    hoy = date.today()
    anio = anio or hoy.year
    desde, hasta = date(anio, 1, 1), date(anio, 12, 31)
    res = []
    # Su personal directo y los integrantes de los grupos de planta donde es jefe
    a_cargo = or_(Usuario.jefe_id == jefe, Usuario.id.in_(del_grupo(jefe, ver=True)))
    for u in db.scalars(select(Usuario).where(a_cargo, Usuario.activo.is_(True)).order_by(Usuario.nombre)):
        saldos = [saldo_periodo(db, p) for p in sincronizar_periodos(db, u)]
        vigentes = [s for s in saldos if s.vigente]
        actual = vigentes[-1] if vigentes else (saldos[-1] if saldos else None)
        pendientes = (
            (db.scalar(select(func.count(SolicitudVacaciones.id)).where(
                SolicitudVacaciones.usuario_id == u.id, SolicitudVacaciones.estado == SOLICITADO)) or 0)
            + (db.scalar(select(func.count(Permiso.id)).where(
                Permiso.usuario_id == u.id, Permiso.estado == SOLICITADO)) or 0)
        )
        activas = select(SolicitudVacaciones).where(
            SolicitudVacaciones.usuario_id == u.id, SolicitudVacaciones.estado == VALIDADO,
            SolicitudVacaciones.fecha_fin >= hoy).order_by(SolicitudVacaciones.fecha_inicio)
        proxima = db.scalars(activas.limit(1)).first()
        m = MiembroEquipoOut(usuario=usuario_out(u), pendientes_por_aprobar=pendientes,
                             dias_restantes_vigentes=round(sum(s.dias_disponible for s in vigentes), 2),
                             horas_restantes_vigentes=round(sum(s.horas_disponible for s in vigentes), 2),
                             dias_perdidos=round(sum(s.dias_perdidos for s in saldos), 2))
        # Periodo anterior al actual que todavía tiene saldo: se perderá al cumplir 18 meses
        anteriores = [s for s in vigentes[:-1] if s.dias_disponible > 0]
        if anteriores:
            m.dias_por_vencer, m.fecha_por_vencer = anteriores[0].dias_disponible, anteriores[0].fecha_vencimiento
            m.horas_por_vencer = anteriores[0].horas_disponible
        if actual:
            m.periodo_actual, m.vence = actual.nombre, actual.fecha_vencimiento
            m.dias_total, m.dias_tomados = actual.dias_total, actual.dias_validado
            m.dias_solicitados = round(actual.dias_solicitado + actual.dias_borrador, 2)
            m.dias_restantes = actual.dias_disponible
            m.horas_total, m.horas_tomados = actual.horas_total, actual.horas_validado
            m.horas_solicitados = round(actual.horas_solicitado + actual.horas_borrador, 2)
            m.horas_restantes = actual.horas_disponible
        if proxima:
            m.proximas_vacaciones = proxima.fecha_inicio
            m.de_vacaciones_hoy = proxima.fecha_inicio <= hoy
        # Permisos y home office del año (cada renglón es un día; el home office de varios días va por lote)
        del_anio = select(Permiso.tipo, Permiso.estado).where(
            Permiso.usuario_id == u.id, Permiso.estado.in_((SOLICITADO, VALIDADO)),
            Permiso.fecha >= desde, Permiso.fecha <= hasta)
        for tipo, estado in db.execute(del_anio):
            if tipo == PERMISO_HOME_OFFICE:
                if estado == SOLICITADO:
                    m.home_office_por_aprobar += 1
                else:
                    m.home_office_tomados += 1
            elif tipo not in ("consulta_medica", "salida_de_equipo"):  # la salida de equipo no cuenta como permiso
                if estado == SOLICITADO:
                    m.permisos_por_aprobar += 1
                else:
                    m.permisos_tomados += 1
        res.append(m)
    return res
