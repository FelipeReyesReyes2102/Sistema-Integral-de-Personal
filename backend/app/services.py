"""Servicios que combinan las reglas con la base de datos."""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, aliased, object_session

from . import reglas
from .config import settings
from .models import (
    BORRADOR, DESVIACION_PERIODO_CORTO, ESTADOS_ACTIVOS, ROL_ADMIN, ROL_GERENCIA_GH, ROL_SUPERADMIN, SOLICITADO, VALIDADO, AdminSede, Festivo, Permiso, PeriodoVacaciones,
    AreaGrupoJefe, GrupoJefe, ReglaAntiguedad, SolicitudVacaciones, SubgrupoJefe, Usuario,
)
from .models import ROLES_ADMIN, es_admin  # noqa: F401
from .models import TIPO_RETARDO as TIPO_RETARDO_SERV
from .schemas import PeriodoOut, UsuarioOut
from .accesos import puede
from .sedes import gestiona


def reglas_de_sede(db: Session, sede_id: int | None) -> tuple[list[ReglaAntiguedad], bool]:
    """Filas de la tabla de antigüedad de la sede y si son propias (False = usa la de la sede principal)."""
    propias = db.scalars(select(ReglaAntiguedad).where(ReglaAntiguedad.sede_id == sede_id)
                         .order_by(ReglaAntiguedad.anios_desde)).all() if sede_id else []
    if propias:
        return list(propias), True
    from .sedes import sede_principal
    return list(db.scalars(select(ReglaAntiguedad).where(ReglaAntiguedad.sede_id == sede_principal(db).id)
                           .order_by(ReglaAntiguedad.anios_desde))), False


def tabla_antiguedad(db: Session, sede_id: int | None = None) -> list[tuple[int, int, int]]:
    rows, _ = reglas_de_sede(db, sede_id)
    if not rows:
        return reglas.TABLA_ANTIGUEDAD_DEFAULT
    return [(r.anios_desde, r.anios_hasta, r.dias) for r in rows]


@dataclass(frozen=True)
class Jornada:
    """Parámetros de la jornada de un empleado (de su tipo de jornada o, si no tiene, de su categoría)."""
    nombre: str
    horas_dia: int
    bloque_minimo: int
    usa_ciclo_grupo: bool
    descuento: str | None = None   # horas | dias | None (lo que diga la sede)
    por_horas: bool = False
    minimo_horas: int = 1

    @property
    def categoria(self) -> str:
        """Para los festivos que aplican solo a oficinas o solo a planta."""
        return "planta" if self.usa_ciclo_grupo else "oficina"


def _jornada_base(usuario: Usuario) -> Jornada:
    """Todo sale de su turno: las horas de un día (Día o Noche 12 h, Oficina 8 h), los días hábiles (fijo: sus días;
    variable: los del grupo en Rol de turnos) y las reglas de vacaciones. Sin turno, las de su categoría."""
    turno = usuario.turno
    if turno is not None:
        return Jornada(turno.nombre, turno.horas_jornada or reglas.HORAS_DIA[reglas.categoria(usuario.rol)],
                       turno.bloque_minimo or 1, not turno.fijo, turno.descuento, bool(turno.por_horas),
                       turno.minimo_horas or 1)
    cat = reglas.categoria(usuario.rol)
    return Jornada("Planta" if cat == "planta" else "Oficina", reglas.HORAS_DIA[cat],
                   reglas.MIN_DIAS_SEGUIDOS[cat], cat == "planta")


def tipo_empleado(usuario: Usuario) -> str:
    """Clave de su tipo de empleado (catálogo); sin uno asignado, operaciones si su turno es variable (planta) y
    administrativo si es fijo."""
    if usuario.tipo_de_empleado is not None:
        return usuario.tipo_de_empleado.clave
    return "operaciones" if _jornada_base(usuario).usa_ciclo_grupo else "administrativo"


def politica_horas_de(usuario: Usuario):
    """La política de conversión por horas que le toca por su sede y tipo de empleado (activa o no), o None."""
    sede = usuario.sede
    if sede is None:
        return None
    tipo = tipo_empleado(usuario)
    return next((p for p in sede.politicas_horas if p.tipo_empleado == tipo), None)


def jornada_de(usuario: Usuario) -> Jornada:
    """Su jornada; con la política de horas activa, esta decide si se pueden tomar horas sueltas."""
    j = _jornada_base(usuario)
    p = politica_horas_de(usuario)
    if p is not None and p.activa and not j.descuento:
        j = replace(j, por_horas=bool(p.por_horas), minimo_horas=p.minimo_horas or 1)
    return j


def usa_horas(usuario: Usuario) -> bool:
    """¿El saldo se lleva en horas (días de la tabla × horas de la política, cada día descuenta las horas de su
    jornada) o en días completos? Lo decide la política de horas de su tipo de empleado; si la sede aún no la
    tiene, la equivalencia de la sede. Un tipo de jornada con «saldo en» fijo manda sobre ambas."""
    d = _jornada_base(usuario).descuento
    if d in ("horas", "dias"):
        return d == "horas"
    p = politica_horas_de(usuario)
    if p is not None:
        return bool(p.activa)
    return usuario.sede.equivalencia_horas if usuario.sede is not None else True


def saldo_en_horas(usuario: Usuario) -> bool:
    """El empleado ve su saldo en horas solo si le aplica una política de horas activa; si no, en días."""
    p = politica_horas_de(usuario)
    return bool(p is not None and p.activa and usa_horas(usuario))


def horas_de_tabla(usuario: Usuario, dias: int) -> float:
    """Horas que se otorgan por `dias` de la tabla: con la conversión, días × horas de la política (8 por ley);
    sin ella, días × horas de su jornada (cada día de la tabla es un día de descanso)."""
    if usa_horas(usuario):
        p = politica_horas_de(usuario)
        por_dia = p.horas_por_dia if p is not None and p.activa and p.horas_por_dia else reglas.HORAS_DIA_LEY
        return float(dias * por_dia)
    return float(dias * jornada_de(usuario).horas_dia)


def generacion(usuario: Usuario) -> str:
    g = usuario.sede.generacion_dias if usuario.sede is not None else None
    return g if g in reglas.GENERACIONES else "aniversario"


def meses_vigencia(usuario: Usuario) -> int:
    return usuario.sede.meses_vigencia if usuario.sede is not None and usuario.sede.meses_vigencia else \
        settings.meses_vigencia_periodo


def ciclo_semanas_sede(sede, respaldo: str | None = None) -> reglas.Ciclo:
    """Días base de la sede y sus semanas programadas (los usan todos los grupos «Por semanas»)."""
    base = (sede.dias_semana_base if sede is not None else None) or respaldo
    prog = {s.lunes: reglas.parse_dias_semana(s.dias) if s.dias else () for s in sede.semanas_programadas} if sede else {}
    return reglas.Ciclo(tipo="semanal", dias_semana=reglas.parse_dias_semana(base), programadas=prog)


def ciclo_de(usuario: Usuario) -> reglas.Ciclo:
    """Según su turno: fijo, sus días (p. ej. lunes a viernes); variable, el ciclo de su grupo en Rol de turnos.
    Las permutas validadas mandan: el día que trabaja por permuta es laborable y el que descansa, de descanso."""
    ciclo = _ciclo_turno(usuario)
    db = object_session(usuario)
    if db is not None and usuario.id is not None:
        from . import permutas
        if (cambios := permutas.cambios_de(db, usuario.id)):
            ciclo = replace(ciclo, cambios={**ciclo.cambios, **cambios})
    return ciclo


def _ciclo_turno(usuario: Usuario) -> reglas.Ciclo:
    g = usuario.grupo
    if jornada_de(usuario).usa_ciclo_grupo and g is not None:
        return ciclo_grupo(g, usuario.sede, usuario.subgrupo_id)
    t = usuario.turno
    if t is not None and t.fijo and t.dias_fijos:
        return reglas.Ciclo(dias_semana=reglas.parse_dias_semana(t.dias_fijos))
    return reglas.Ciclo()


def ciclo_grupo(g, sede=None, subgrupo_id: int | None = None) -> reglas.Ciclo:
    """Ciclo de días hábiles de un grupo de planta: las semanas asignadas en Rol de turnos y, en las que no, su ciclo.
    Con `subgrupo_id`, las semanas que su área tiene asignadas dentro del grupo mandan sobre las del grupo."""
    ciclo = _ciclo_base_grupo(g, sede)
    areas = [s for s in g.rol_areas if s.subgrupo_id == subgrupo_id] if subgrupo_id else []
    if g.rol_semanas or areas:
        ciclo.programadas = {**ciclo.programadas, **{s.lunes: reglas.parse_dias_semana(s.dias) if s.dias else ()
                                                      for s in [*g.rol_semanas, *areas]}}
        ciclo.cambios = {}  # el cambio día por día era del rol por patrón
    return ciclo


def _ciclo_base_grupo(g, sede=None) -> reglas.Ciclo:
    if g.tipo_ciclo == "semanal":  # «Por semanas»: la programación general de la sede
        return ciclo_semanas_sede(g.sede or sede, g.dias_semana)
    if g.tipo_ciclo == "patron":  # rol por patrón: trabaja los días con turno
        return reglas.Ciclo(tipo="patron", patron=reglas.parse_patron(g.patron_turnos), fecha_inicio=g.fecha_inicio_ciclo,
                            cambios=g.cambios_rol())
    return reglas.Ciclo(
        tipo=g.tipo_ciclo,
        dias_semana=reglas.parse_dias_semana(g.dias_semana),
        dias_trabajo=g.dias_trabajo,
        dias_descanso=g.dias_descanso,
        fecha_inicio=g.fecha_inicio_ciclo,
    )


def consulta_festivos(usuario: Usuario, desde: date, hasta: date):
    """Festivos de la sede del empleado que aplican a su categoría."""
    return select(Festivo).where(Festivo.fecha >= desde, Festivo.fecha <= hasta, Festivo.sede_id == usuario.sede_id,
                                 Festivo.aplica_a.in_(["todos", jornada_de(usuario).categoria]))


def festivos_de(db: Session, usuario: Usuario, desde: date, hasta: date) -> set[date]:
    # Mientras se arma un calendario de muchas personas (db.info["festivos_cache"]), los festivos de cada sede y
    # categoría se consultan una sola vez en lugar de una o dos veces por persona
    cache = db.info.get("festivos_cache")
    if cache is None:
        return {f.fecha for f in db.scalars(consulta_festivos(usuario, desde, hasta))}
    clave = (usuario.sede_id, jornada_de(usuario).categoria, desde, hasta)
    if clave not in cache:
        cache[clave] = {f.fecha for f in db.scalars(consulta_festivos(usuario, desde, hasta))}
    return set(cache[clave])


def sincronizar_periodos(db: Session, usuario: Usuario, hoy: date | None = None) -> list[PeriodoVacaciones]:
    """Crea los periodos que falten y recalcula días/horas según la tabla y la categoría actual. A quien está
    inactivo no se le generan periodos después de su baja."""
    hoy = hoy or date.today()
    if not usuario.activo and usuario.fecha_baja:
        hoy = min(hoy, usuario.fecha_baja)
    tabla = tabla_antiguedad(db, usuario.sede_id)
    jornada = jornada_de(usuario)
    existentes = {p.numero: p for p in usuario.periodos}
    cambios = False
    for pc in reglas.periodos_generados(usuario.fecha_ingreso, hoy, generacion(usuario), meses_vigencia(usuario),
                                        settings.vacaciones_al_cumplir_anio):
        dias = reglas.dias_por_antiguedad(pc.numero, tabla)
        horas = horas_de_tabla(usuario, dias)
        valores = dict(
            fecha_inicio=pc.fecha_inicio, fecha_vencimiento=pc.fecha_vencimiento, dias_ley=dias,
            horas_otorgadas=round(horas * pc.fraccion, 2), horas_por_dia=jornada.horas_dia,
        )
        p = existentes.get(pc.numero)
        if p is None:
            p = PeriodoVacaciones(usuario_id=usuario.id, numero=pc.numero, ajuste_horas=0, **valores)
            usuario.periodos.append(p)
            cambios = True
        else:
            for k, v in valores.items():
                if getattr(p, k) != v:
                    setattr(p, k, v)
                    cambios = True
    if cambios:
        db.commit()
    return sorted(usuario.periodos, key=lambda p: p.numero)


def asignar_dias_disponibles(db: Session, usuario: Usuario, dias: float, hoy: date | None = None) -> list[tuple[str, float]]:
    """Fija el saldo disponible del empleado: primero el periodo actual (hasta sus días de ley) y el resto en los
    anteriores que sigan vigentes. Ajusta `ajuste_horas` de cada periodo; no hace commit. Devuelve el reparto."""
    hoy = hoy or date.today()
    vigentes = sorted((p for p in sincronizar_periodos(db, usuario, hoy) if p.fecha_vencimiento >= hoy
                       and p.fecha_inicio <= hoy),  # los periodos futuros solo guardan saldo negativo planeado
                      key=lambda p: p.fecha_inicio, reverse=True)
    hd = jornada_de(usuario).horas_dia
    if dias > 0 and not vigentes:
        raise HTTPException(422, "El empleado aún no tiene periodos de vacaciones vigentes: el primero se genera al "
                                 "cumplir un año de servicio.")
    maximo = sum(p.horas_otorgadas for p in vigentes) / hd
    if dias > maximo + 1e-9:
        detalle = ", ".join(f"{p.nombre}: {p.horas_otorgadas / hd:g}" for p in vigentes)
        raise HTTPException(422, f"El empleado puede tener como máximo {maximo:g} día(s) disponibles ({detalle}).")
    restante, reparto = dias * hd, []
    for p in vigentes:
        objetivo = min(restante, p.horas_otorgadas)
        restante -= objetivo
        actual = saldo_periodo(db, p, hoy=hoy).horas_disponible
        p.ajuste_horas = round((p.ajuste_horas or 0) + objetivo - actual, 4)
        p.nota_ajuste = "Saldo capturado en el alta o edición del empleado"
        reparto.append((p.nombre, objetivo / hd))
    return reparto


def datos_adelanto(db: Session, usuario: Usuario, excluir_id: int | None = None, hoy: date | None = None
                   ) -> tuple[PeriodoVacaciones | None, reglas.PeriodoCalc, float]:
    """De dónde sale un adelanto: su siguiente periodo (el guardado que aún no empieza, o el que sigue al último).
    Devuelve (ese periodo si ya está guardado, sus fechas y número, horas que todavía se pueden adelantar)."""
    hoy = hoy or date.today()
    ps = sincronizar_periodos(db, usuario, hoy)
    futuro = next((p for p in ps if p.fecha_inicio > hoy), None)
    numero = futuro.numero if futuro else max((p.numero for p in ps), default=0) + 1
    pc = reglas.siguiente_periodo(usuario.fecha_ingreso, numero, generacion(usuario), meses_vigencia(usuario),
                                  settings.vacaciones_al_cumplir_anio)
    dias = reglas.dias_por_antiguedad(numero, tabla_antiguedad(db, usuario.sede_id))
    horas = horas_de_tabla(usuario, dias)
    adelantadas = sum(horas_por_estado(db, futuro.id, excluir_id).values()) if futuro else 0.0
    return futuro, pc, max(horas - adelantadas, 0.0)


def periodo_adelanto(db: Session, usuario: Usuario, hoy: date | None = None) -> PeriodoVacaciones:
    """Guarda (si falta) el siguiente periodo para descontar ahí un adelanto. Hasta que empiece no tiene días
    otorgados: su saldo negativo son los días adelantados; al llegar su fecha se le dan sus días de ley."""
    futuro, pc, _ = datos_adelanto(db, usuario, hoy=hoy)
    if futuro is not None:
        return futuro
    p = PeriodoVacaciones(
        usuario_id=usuario.id, numero=pc.numero, fecha_inicio=pc.fecha_inicio, fecha_vencimiento=pc.fecha_vencimiento,
        dias_ley=reglas.dias_por_antiguedad(pc.numero, tabla_antiguedad(db, usuario.sede_id)), horas_otorgadas=0.0,
        horas_por_dia=jornada_de(usuario).horas_dia, ajuste_horas=0)
    usuario.periodos.append(p)
    db.flush()
    return p


def horas_por_estado(db: Session, periodo_id: int, excluir_id: int | None = None) -> dict[str, float]:
    q = select(SolicitudVacaciones).where(
        SolicitudVacaciones.periodo_id == periodo_id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS)
    )
    res = {BORRADOR: 0.0, SOLICITADO: 0.0, VALIDADO: 0.0}
    for s in db.scalars(q):
        if s.id != excluir_id:
            res[s.estado] += s.horas
    return res


def tiene_bloque_minimo(db: Session, periodo_id: int, minimo: int, excluir_id: int | None = None,
                        nueva: tuple[date, date] | None = None) -> bool:
    """¿El periodo ya tiene su bloque de `minimo` días seguidos? Se reconoce solo, sin capturar nada:
    - una solicitud activa con `minimo` días o más, o que GH marcó como el bloque;
    - o varias solicitudes de días completos que quedan seguidas (entre ellas solo hay descansos o festivos) y
      suman `minimo` turnos o más. Cada solicitud cuenta los turnos que realmente se descontaron.
    `nueva`: fechas de una solicitud que se está pidiendo en este periodo; cuenta como si ya estuviera."""
    q = select(SolicitudVacaciones).where(
        SolicitudVacaciones.periodo_id == periodo_id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS))
    if excluir_id:
        q = q.where(SolicitudVacaciones.id != excluir_id)
    sols = db.scalars(q).all()
    if any(s.cuenta_como_bloque or s.desviacion == DESVIACION_PERIODO_CORTO or s.dias_habiles >= minimo for s in sols):
        return True
    periodo = db.get(PeriodoVacaciones, periodo_id)
    hd = periodo.horas_por_dia if periodo else 0
    if not periodo or not hd:
        return False
    usuario = periodo.usuario
    # Días completos: los turnos descontados (horas / horas por día) o los días hábiles, lo que sea mayor
    datos = [(s.fecha_inicio, s.fecha_fin, max(float(s.dias_habiles), s.horas / hd)) for s in sols
             if not s.por_horas and s.horas >= hd - 1e-6]
    ciclo = ciclo_de(usuario)
    if nueva:
        ini, fin = nueva
        n = len(reglas.dias_laborales(ini, fin, ciclo, festivos_de(db, usuario, ini, fin)))
        if n >= minimo:
            return True
        if n:
            datos.append((ini, fin, float(n)))
    if sum(t for _, _, t in datos) < minimo - 1e-6:
        return False
    desde = min(d[0] for d in datos) - timedelta(days=1)
    hasta = max(d[1] for d in datos) + timedelta(days=1)
    return reglas.forma_bloque(datos, minimo, ciclo, festivos_de(db, usuario, desde, hasta))


def saldo_periodo(db: Session, p: PeriodoVacaciones, excluir_id: int | None = None, hoy: date | None = None,
                  aplicar_vencimiento: bool = True) -> PeriodoOut:
    """Saldo del periodo. Si ya venció (18 meses), el saldo no usado se reporta como perdido.

    `aplicar_vencimiento=False` lo usa el administrador para capturar vacaciones históricas.
    """
    hoy = hoy or date.today()
    usados = horas_por_estado(db, p.id, excluir_id)
    total = p.horas_otorgadas + (p.ajuste_horas or 0)
    disp = total - sum(usados.values())
    perdidas = reglas.horas_perdidas(disp, p.fecha_vencimiento, hoy) if aplicar_vencimiento else 0.0
    disp -= perdidas
    hd = p.horas_por_dia
    out = PeriodoOut.model_validate(p)
    out.horas_total = total
    out.horas_borrador = usados[BORRADOR]
    out.horas_solicitado = usados[SOLICITADO]
    out.horas_validado = usados[VALIDADO]
    out.horas_disponible = disp
    out.dias_total = round(total / hd, 2)
    out.dias_borrador = round(usados[BORRADOR] / hd, 2)
    out.dias_solicitado = round(usados[SOLICITADO] / hd, 2)
    out.dias_validado = round(usados[VALIDADO] / hd, 2)
    out.dias_disponible = round(disp / hd, 2)
    out.horas_perdidas = perdidas
    out.dias_perdidos = round(perdidas / hd, 2)
    out.minimo_dias = jornada_de(p.usuario).bloque_minimo if p.usuario is not None else \
        reglas.MIN_DIAS_SEGUIDOS["planta" if hd == reglas.HORAS_DIA["planta"] else "oficina"]
    out.bloque_cumplido = bool(p.bloque_previo) or tiene_bloque_minimo(db, p.id, out.minimo_dias, excluir_id)
    out.saldo_en_horas = saldo_en_horas(p.usuario) if p.usuario is not None else False
    out.futuro = p.fecha_inicio > hoy  # guardado solo para un adelanto: aún no se puede usar
    out.vigente = p.fecha_vencimiento >= hoy and not out.futuro
    return out


def requiere_gh(registro) -> bool:
    """¿La sede del empleado pide que GH valide después del jefe? Las excepciones (adelanto, periodo corto) siempre."""
    if getattr(registro, "desviacion", None):
        return True
    if isinstance(registro, Permiso) and registro.tipo == "permuta":  # permuta de día: siempre su jefe y luego GH
        return True
    sede = registro.usuario.sede if registro.usuario is not None else None
    if sede is None:
        return False
    return bool(sede.aprobacion_gh_permisos if isinstance(registro, Permiso) else sede.aprobacion_gh_vacaciones)


def aprobar(registro, actor: Usuario, canal: str = "sip", comentario: str | None = None) -> bool:
    """Aprueba una solicitud de vacaciones o un permiso. Con dos niveles, la aprobación del jefe deja la solicitud
    pendiente de GH; con una cadena de aprobación, avanza al siguiente paso. Devuelve True si quedó validada."""
    from datetime import datetime as _dt
    if getattr(registro, "pasos", None):  # cadena de aprobación (flujo del proceso o del tipo de permiso)
        from . import flujos
        return flujos.aprobar(registro, actor, canal, comentario)
    gh_sede = puede(actor, "aprobaciones.sede")  # aprueba como GH (Configuración → Tipos de usuario)
    # Permuta de día: primero su jefe y después GH (si su jefe es de GH, basta él; un super administrador puede cubrir)
    if (isinstance(registro, Permiso) and registro.tipo == "permuta" and not registro.aprobado_jefe_id
            and registro.aprobador_id and actor.id != registro.aprobador_id and actor.rol != ROL_SUPERADMIN):
        raise HTTPException(400, "Es una permuta: primero la aprueba su jefe y después GH.")
    if requiere_gh(registro) and not gh_sede and not getattr(registro, "desviacion", None):
        if registro.aprobado_jefe_id:
            raise HTTPException(400, "Ya la aprobaste; falta la validación de GH.")
        registro.aprobado_jefe_id, registro.fecha_aprobado_jefe = actor.id, _dt.now()
        return False
    # Una excepción se autoriza hasta que aprueban los dos: primero su jefe y después la persona de GH que eligió
    # (si esa persona es su jefe, basta ella). Un super administrador puede cubrir a GH.
    if getattr(registro, "desviacion", None):
        gh = registro.aprobador_gh_id
        falta_jefe = not registro.aprobado_jefe_id and registro.aprobador_id is not None
        if falta_jefe and gh_sede and actor.id != registro.aprobador_id:
            raise HTTPException(400, "Es una excepción: primero la aprueba su jefe y después GH.")
        if falta_jefe and (not gh_sede or (gh and gh != actor.id)):
            registro.aprobado_jefe_id, registro.fecha_aprobado_jefe = actor.id, _dt.now()
            return False
        if not falta_jefe and not gh_sede:
            raise HTTPException(400, "Ya la aprobaste; falta la autorización de GH.")
        if not falta_jefe and gh and actor.id != gh and actor.rol != ROL_SUPERADMIN:
            nombre = registro.aprobador_gh.nombre if registro.aprobador_gh else "la persona de GH que se eligió"
            raise HTTPException(400, f"Esta excepción la autoriza {nombre}.")
    registro.estado, registro.revisado_por_id, registro.fecha_revision = VALIDADO, actor.id, _dt.now()
    return True


def usuario_out(u: Usuario) -> UsuarioOut:
    out = UsuarioOut.model_validate(u)
    out.turno_nombre = u.turno.nombre if u.turno else None
    out.sede_nombre = u.sede.nombre if u.sede else None
    out.tipo_jornada_nombre = jornada_de(u).nombre
    out.tipo_usuario_nombre = u.tipo_usuario.nombre if u.tipo_usuario else None
    out.tipo_empleado = tipo_empleado(u)
    out.tipo_empleado_nombre = u.tipo_de_empleado.nombre if u.tipo_de_empleado else \
        next((t.nombre for t in (u.sede.tipos_empleado if u.sede else []) if t.clave == out.tipo_empleado), None)
    out.saldo_en_horas = saldo_en_horas(u)
    out.grupo_nombre = u.grupo.nombre if u.grupo else None
    out.jefe_nombre = u.jefe.nombre if u.jefe else None
    out.tiene_foto = u.foto_tipo is not None
    # Cambia al guardar la ficha: la dirección de la foto cambia y el navegador no muestra la anterior
    out.foto_v = f"{u.actualizado:%y%m%d%H%M%S}" if u.foto_tipo and u.actualizado else None
    out.microsoft_vinculado = bool(u.microsoft_oid)
    out.bloqueado = bool(u.bloqueado_hasta and u.bloqueado_hasta > datetime.now(timezone.utc).replace(tzinfo=None))
    out.antiguedad_anios = reglas.anios_cumplidos(u.fecha_ingreso, date.today())
    db = object_session(u)
    if db is not None and u.grupo_id:
        out.jefes_grupo = jefes_de_grupo(db, u)  # se calcula una vez: los nombres salen de la misma lista
        out.jefes_grupo_nombres = [j.nombre for i in out.jefes_grupo if (j := db.get(Usuario, i)) and j.activo]
        out.subgrupo_nombre = u.subgrupo.nombre if u.subgrupo else None
    if db is not None and u.rol == ROL_GERENCIA_GH:
        out.sedes_admin = sorted(db.scalars(select(AdminSede.sede_id).where(AdminSede.usuario_id == u.id)))
    if db is not None and (u.es_jefe or puede(u, "aprobaciones.sede")):
        out.total_a_cargo = db.scalar(select(func.count(Usuario.id)).where(
            or_(Usuario.jefe_id == u.id, Usuario.id.in_(del_grupo(u.id, ver=True))), Usuario.activo.is_(True))) or 0
    return out


# ---------------- Jefes y permisos de acceso ----------------
def puede_aprobar(u: Usuario) -> bool:
    return u.activo and (u.es_jefe or puede(u, "aprobaciones.sede"))


def del_grupo(jefe_id: int, ver: bool = False):
    """Subconsulta: personal a cargo por grupo de planta (sin él mismo).

    - Jefe de un área dentro de un grupo (p. ej. Accesorios del Grupo A): los integrantes del área que son de ese grupo.
    - Jefe de toda el área: sus integrantes cuyo grupo no tiene jefe propio en el área; con `ver`, todos (Mi equipo y
      consultas: los ve aunque los aprueben los jefes de su grupo).
    - Jefe de un grupo: quienes no tienen área.
    """
    E, A, J = aliased(Usuario), aliased(AreaGrupoJefe), aliased(Usuario)
    propio = exists().where(AreaGrupoJefe.usuario_id == jefe_id, AreaGrupoJefe.subgrupo_id == E.subgrupo_id,
                            AreaGrupoJefe.grupo_id == E.grupo_id)
    general = E.subgrupo_id.in_(select(SubgrupoJefe.subgrupo_id).where(SubgrupoJefe.usuario_id == jefe_id))
    if not ver:  # su grupo ya tiene jefes propios en el área: lo atienden ellos
        general = and_(general, ~exists(select(A.usuario_id).join(J, J.id == A.usuario_id).where(
            A.subgrupo_id == E.subgrupo_id, A.grupo_id == E.grupo_id, J.activo.is_(True))))
    sin_area = and_(E.subgrupo_id.is_(None),
                    E.grupo_id.in_(select(GrupoJefe.grupo_id).where(GrupoJefe.usuario_id == jefe_id)))
    return select(E.id).where(E.id != jefe_id, or_(propio, general, sin_area))


def jefes_de_area_en_grupo(db: Session, subgrupo_id: int, grupo_id: int | None, activos: bool = False) -> list[int]:
    if not grupo_id:
        return []
    q = select(Usuario.id).join(AreaGrupoJefe, AreaGrupoJefe.usuario_id == Usuario.id).where(
        AreaGrupoJefe.subgrupo_id == subgrupo_id, AreaGrupoJefe.grupo_id == grupo_id)
    if activos:
        q = q.where(Usuario.activo.is_(True))
    return list(db.scalars(q.order_by(Usuario.nombre)))


def jefes_de_grupo(db: Session, empleado: Usuario, ver: bool = False) -> list[int]:
    """Jefes por grupo de planta que lo aprueban: si tiene área, los de su área en su grupo (p. ej. Accesorios del
    Grupo A) y, si esa combinación no tiene jefes activos, los de toda el área; sin área, los de su grupo.
    Con `ver`, también los de toda el área aunque su grupo tenga jefes propios (lo ven, no lo aprueban)."""
    if empleado.subgrupo_id:
        ids = jefes_de_area_en_grupo(db, empleado.subgrupo_id, empleado.grupo_id)
        if ver or not jefes_de_area_en_grupo(db, empleado.subgrupo_id, empleado.grupo_id, activos=True):
            ids += [i for i in db.scalars(select(Usuario.id).join(SubgrupoJefe, SubgrupoJefe.usuario_id == Usuario.id)
                    .where(SubgrupoJefe.subgrupo_id == empleado.subgrupo_id).order_by(Usuario.nombre)) if i not in ids]
    elif empleado.grupo_id:
        ids = list(db.scalars(select(Usuario.id).join(GrupoJefe, GrupoJefe.usuario_id == Usuario.id)
                              .where(GrupoJefe.grupo_id == empleado.grupo_id).order_by(Usuario.nombre)))
    else:
        return []
    return [i for i in ids if i != empleado.id]


def nombres_jefes_de_grupo(db: Session, empleado: Usuario) -> list[str]:
    """Nombres de los jefes activos de su área o grupo (para mostrarlos cuando no tiene jefe directo)."""
    return [j.nombre for i in jefes_de_grupo(db, empleado) if (j := db.get(Usuario, i)) and j.activo]


def es_jefe_de(actor: Usuario, empleado: Usuario | None, ver: bool = False) -> bool:
    """Jefe directo del empleado o jefe de su área / grupo de planta que lo aprueba. Con `ver`, también el jefe de toda
    su área cuando su grupo tiene jefes propios en ella (lo ve, pero no lo aprueba)."""
    if empleado is None or empleado.id == actor.id:
        return False
    if empleado.jefe_id == actor.id:
        return True
    db = object_session(empleado)
    return db is not None and actor.id in jefes_de_grupo(db, empleado, ver)


def puede_aprobar_a(jefe: Usuario, empleado_sede_id: int | None) -> bool:
    """Los jefes solo tienen a cargo personas de su propia sede (o de las sedes que administran)."""
    return puede_aprobar(jefe) and (jefe.sede_id == empleado_sede_id or gestiona(jefe, empleado_sede_id, "aprobaciones.sede"))


def empleado_visible(db: Session, actor: Usuario, usuario_id: int | None) -> Usuario:
    """El propio usuario, un subordinado directo (si es jefe) o cualquiera de sus sedes (si puede ver empleados o
    aprobar las solicitudes de la sede)."""
    if not usuario_id or usuario_id == actor.id:
        return actor
    emp = db.get(Usuario, usuario_id)
    if not emp:
        raise HTTPException(404, "Empleado no encontrado")
    if gestiona(actor, emp.sede_id, "empleados.ver", "aprobaciones.sede") or es_jefe_de(actor, emp, ver=True):
        return emp
    # También el jefe elegido como aprobador en alguna solicitud del empleado
    asignado = db.scalar(select(SolicitudVacaciones.id).where(
        SolicitudVacaciones.usuario_id == emp.id, SolicitudVacaciones.aprobador_id == actor.id).limit(1)) or \
        db.scalar(select(Permiso.id).where(Permiso.usuario_id == emp.id, Permiso.aprobador_id == actor.id).limit(1))
    if not asignado:
        raise HTTPException(403, "Solo puedes consultar al personal que tienes a cargo")
    return emp


def puede_revisar(actor: Usuario, solicitud) -> bool:
    """El administrador o el jefe asignado como aprobador (nunca su propia solicitud). Con cadena de aprobación:
    quien aprueba el paso actual."""
    if getattr(solicitud, "pasos", None):
        from . import flujos
        return flujos.gh_puede(actor, solicitud) or flujos.puede_decidir(actor, solicitud)
    if puede(actor, "aprobaciones.sede"):
        return gestiona(actor, solicitud.usuario.sede_id if solicitud.usuario else None, "aprobaciones.sede")
    return solicitud.usuario_id != actor.id and (solicitud.aprobador_id == actor.id or es_jefe_de(actor, solicitud.usuario))


def aprobadores_gh(db: Session, sede_id: int | None) -> list[Usuario]:
    """Personal de GH (departamento GH) que puede autorizar excepciones de vacaciones de una sede: administradores
    de esa sede o que la administran. Se elige por rol (GH, Gerencia GH, super administrador), no por la función
    «aprobaciones.sede» del tipo de usuario."""
    extra = select(AdminSede.usuario_id).where(AdminSede.sede_id == sede_id)
    return list(db.scalars(select(Usuario).where(
        Usuario.activo.is_(True), Usuario.departamento == "GH", Usuario.rol.in_(ROLES_ADMIN),
        or_(Usuario.sede_id == sede_id, Usuario.id.in_(extra))).order_by(Usuario.nombre)))


def resolver_aprobador(db: Session, empleado: Usuario, aprobador_id: int | None) -> int | None:
    """Valida el jefe elegido; si no se indica se usa el jefe directo del empleado."""
    if not aprobador_id and not empleado.jefe_id:  # sin jefe directo: el primer jefe activo de su área o grupo
        aprobador_id = next((i for i in jefes_de_grupo(db, empleado) if (j := db.get(Usuario, i)) and j.activo), None)
    aprobador_id = aprobador_id or empleado.jefe_id
    if not aprobador_id:
        if puede(empleado, "aprobaciones.sede"):
            return None  # un administrador puede quedar en la bandeja general
        raise HTTPException(422, "Selecciona al jefe que aprobará la solicitud.")
    if aprobador_id == empleado.id:
        raise HTTPException(422, "No puedes ser el aprobador de tu propia solicitud.")
    jefe = db.get(Usuario, aprobador_id)
    if not jefe or not puede_aprobar(jefe):
        raise HTTPException(422, "El jefe seleccionado no puede aprobar solicitudes.")
    if not puede_aprobar_a(jefe, empleado.sede_id):
        raise HTTPException(422, "El jefe seleccionado pertenece a otra sede.")
    return jefe.id


def hay_traslape(db: Session, usuario_id: int, inicio: date, fin: date, excluir_id: int | None) -> bool:
    q = select(SolicitudVacaciones.id).where(
        SolicitudVacaciones.usuario_id == usuario_id,
        SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS),
        SolicitudVacaciones.fecha_inicio <= fin,
        SolicitudVacaciones.fecha_fin >= inicio,
    )
    if excluir_id:
        q = q.where(SolicitudVacaciones.id != excluir_id)
    return db.scalar(q.limit(1)) is not None


MOTIVO_MIN = 5


def motivo_rechazo_obligatorio(p) -> bool:
    """Negar el acceso a planta por retardo exige escribir el motivo."""
    return getattr(p, "tipo", None) == TIPO_RETARDO_SERV


def aplicar_rechazo_teams(reg, comentario: str | None) -> bool:
    """Motivo de un rechazo llegado desde Teams. Devuelve True si queda pendiente de capturar en SIP-O
    (acceso por retardo negado sin comentario: Teams no permite exigirlo)."""
    comentario = (comentario or "").strip()
    if comentario:
        reg.motivo_rechazo = comentario
        if hasattr(reg, "motivo_rechazo_pendiente"):
            reg.motivo_rechazo_pendiente = False
        return False
    if motivo_rechazo_obligatorio(reg):
        reg.motivo_rechazo, reg.motivo_rechazo_pendiente = None, True
        return True
    reg.motivo_rechazo = "Rechazado desde Teams"
    return False



def _vacaciones_en(db: Session, sede_id: int | None, fechas: set[date]):
    """(solicitud, fecha, usuario) de las vacaciones por días activas de la sede que incluyen alguna de las fechas y en
    las que esa fecha es laborable para la persona (su turno o rol)."""
    if not fechas or sede_id is None:
        return []
    res = []
    q = select(SolicitudVacaciones).join(Usuario, SolicitudVacaciones.usuario_id == Usuario.id).where(
        Usuario.sede_id == sede_id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS),
        SolicitudVacaciones.por_horas.is_(False),
        SolicitudVacaciones.fecha_inicio <= max(fechas), SolicitudVacaciones.fecha_fin >= min(fechas))
    for s in db.scalars(q):
        ciclo = ciclo_de(s.usuario)
        for f in fechas:
            if s.fecha_inicio <= f <= s.fecha_fin and ciclo.es_laboral(f):
                res.append((s, f))
    return res


def festivos_antes(db: Session, sede_id: int | None, fechas: set[date]) -> dict:
    """Foto, antes de cambiar festivos, de si cada fecha era festivo para cada solicitud afectada."""
    return {(s.id, f): f in festivos_de(db, s.usuario, f, f) for s, f in _vacaciones_en(db, sede_id, fechas)}


def ajustar_vacaciones_por_festivos(db: Session, sede_id: int | None, fechas: set[date], antes: dict,
                                    actor_id: int | None = None) -> list[str]:
    """GH agregó, cambió o quitó festivos: las vacaciones por días que incluyen esas fechas dejan de descontar el día
    que ahora es festivo (o vuelven a descontar el que dejó de serlo), para que el saldo de cada persona quede bien.
    Las vacaciones por horas no se tocan. Devuelve una línea por solicitud ajustada (también va a la bitácora)."""
    from .security import auditar
    db.flush()
    delta: dict[int, int] = {}
    solicitudes = {}
    for s, f in _vacaciones_en(db, sede_id, fechas):
        ahora_es = f in festivos_de(db, s.usuario, f, f)
        antes_era = antes.get((s.id, f), ahora_es)
        if antes_era != ahora_es:
            delta[s.id] = delta.get(s.id, 0) + (-1 if ahora_es else 1)
            solicitudes[s.id] = s
    cambios = []
    for sid, d in delta.items():
        s = solicitudes[sid]
        if not d:
            continue
        # Solo se repone (o se vuelve a cobrar) el día del festivo, a las horas de la jornada de la persona;
        # el resto de la solicitud queda como estaba
        if s.dias_habiles + d < 0:
            continue
        antes_dh, antes_h = s.dias_habiles, s.horas
        s.dias_habiles += d
        s.horas = round(max(s.horas + d * jornada_de(s.usuario).horas_dia, 0.0), 2)
        linea = (f"{s.usuario.nombre} · solicitud {s.id} ({s.fecha_inicio:%d/%m/%Y}-{s.fecha_fin:%d/%m/%Y}): "
                 f"{antes_dh} d / {antes_h:g} h → {s.dias_habiles} d / {s.horas:g} h")
        cambios.append(linea)
        auditar(db, "vacaciones_ajuste_festivo", usuario_id=s.usuario_id, actor_id=actor_id, detalle=linea)
    return cambios
