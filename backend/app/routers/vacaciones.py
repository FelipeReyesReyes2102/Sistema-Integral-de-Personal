from datetime import date, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from .. import cancelaciones, flujos, reglas, vacaciones_avisos
from ..database import get_db
from ..models import (
    BORRADOR, CANCELADO, DESVIACION_ADELANTO, DESVIACION_PERIODO_CORTO, DESVIACIONES, RECHAZADO, ROL_ADMIN, SOLICITADO,
    VALIDADO, PeriodoVacaciones, SolicitudVacaciones, Usuario,
)
from ..models import ROLES_ADMIN, es_admin, solicita_vacaciones  # noqa: F401
from ..models import Festivo
from ..schemas import (
    CalculoIn, CalculoOut, CancelarIn, DiaExcluido, DiasLaboralesIn, DiasLaboralesOut, RechazoIn,
    TramoPeriodo, VacacionesIn,
    VacacionesOut,
)
from ..security import get_current_user
from ..accesos import puede
from ..sedes import Alcance, alcance, gestiona, hoy_de

GH_SEDE = "aprobaciones.sede"  # ver, capturar y resolver las vacaciones de toda la sede (Configuración → Tipos de usuario)
from ..services import (
    del_grupo, es_jefe_de,
    aprobar, ciclo_de, consulta_festivos, jornada_de, empleado_visible, festivos_de, hay_traslape, puede_revisar, resolver_aprobador, saldo_periodo,
    sincronizar_periodos, tiene_bloque_minimo, datos_adelanto, periodo_adelanto, aprobadores_gh,
)

router = APIRouter(prefix="/api/vacaciones", tags=["vacaciones"])


def _out(s: SolicitudVacaciones) -> VacacionesOut:
    o = VacacionesOut.model_validate(s)
    o.usuario_nombre = s.usuario.nombre if s.usuario else None
    o.periodo_nombre = s.periodo.nombre if s.periodo else None
    o.aprobador_nombre = s.aprobador.nombre if s.aprobador else None
    o.revisado_por_nombre = s.revisado_por.nombre if s.revisado_por else None
    o.tiene_firma = bool(s.firma)
    o.aprobado_jefe_nombre = s.aprobado_jefe.nombre if s.aprobado_jefe else None
    o.aprobador_gh_nombre = s.aprobador_gh.nombre if s.aprobador_gh else None
    o.falta_gh = s.estado == SOLICITADO and (s.aprobado_jefe_id is not None if not s.pasos else flujos.falta_gh(s))
    if s.pasos and (j := flujos.aprobo_jefe(s)) is not None:
        o.aprobado_jefe_nombre = j.nombre
    o.cancelacion_aprobador_nombre = s.cancelacion_aprobador.nombre if s.cancelacion_aprobador else None
    o.pasos = flujos.pasos_out(s)
    paso = flujos.actual(s) if s.estado == SOLICITADO else None
    o.paso_actual = paso.etiqueta if paso else None
    return o


FALTA_FIRMA = "Firma la solicitud para poder enviarla."


def _choca_home_office(db: Session, usuario_id: int, inicio: date, fin: date) -> bool:
    """Un día con home office vigente no puede ser también de vacaciones."""
    from sqlalchemy import func
    from ..models import ESTADOS_ACTIVOS, PERMISO_HOME_OFFICE, Permiso
    return db.scalar(select(Permiso.id).where(
        Permiso.usuario_id == usuario_id, Permiso.tipo == PERMISO_HOME_OFFICE, Permiso.estado.in_(ESTADOS_ACTIVOS),
        Permiso.fecha <= fin, func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= inicio).limit(1)) is not None


def _destino(db: Session, user: Usuario, usuario_id: int | None) -> Usuario:
    """Para crear solicitudes: el propio usuario, o cualquiera si es administrador."""
    u = user
    if usuario_id and usuario_id != user.id:
        if not puede(user, GH_SEDE):
            raise HTTPException(403, "Solo el administrador puede capturar solicitudes de otros empleados")
        u = db.get(Usuario, usuario_id)
        if not u or not gestiona(user, u.sede_id, GH_SEDE):
            raise HTTPException(404, "Empleado no encontrado")
    if not puede(u, "solicitudes.vacaciones"):
        if not solicita_vacaciones(u):
            raise HTTPException(403, "El médico de planta y el personal de caseta no solicitan vacaciones en el sistema.")
        raise HTTPException(403, "Este tipo de usuario no puede pedir vacaciones en el sistema.")
    return u


def _bloque(actor: Usuario, pedido: bool) -> bool:
    """La casilla «cuenta como su periodo de días seguidos» solo la usa GH."""
    if pedido and not puede(actor, GH_SEDE):
        raise HTTPException(403, "Solo GH puede marcar una solicitud como el periodo de días seguidos.")
    return pedido


def _calcular(db: Session, empleado: Usuario, actor: Usuario, periodo_id: int, inicio: date, fin: date,
              excluir_id: int | None = None, horas: float | None = None, bloque: bool = False):
    sincronizar_periodos(db, empleado)
    periodo = db.get(PeriodoVacaciones, periodo_id)
    if not periodo or periodo.usuario_id != empleado.id:
        raise HTTPException(404, "Periodo no encontrado para este empleado")
    saldo = saldo_periodo(db, periodo, excluir_id=excluir_id, aplicar_vencimiento=not puede(actor, GH_SEDE))
    jornada = jornada_de(empleado)
    if horas:
        res = _validar_horas(db, empleado, actor, jornada, periodo, saldo, inicio, fin, horas, bloque)
        if hay_traslape(db, empleado.id, inicio, inicio, excluir_id):
            res.errores.append("Ya tienes otra solicitud de vacaciones ese día.")
        return periodo, saldo, res
    res = reglas.validar_vacaciones(
        cat=jornada.categoria, horas_dia=jornada.horas_dia, bloque_minimo=jornada.bloque_minimo,
        dias_anticipacion=empleado.sede.dias_anticipacion if empleado.sede else 0,
        inicio=inicio, fin=fin, ciclo=ciclo_de(empleado),
        festivos=festivos_de(db, empleado, inicio, fin),
        horas_disponibles=saldo.horas_disponible,
        periodo_inicio=periodo.fecha_inicio, periodo_vencimiento=periodo.fecha_vencimiento,
        hoy=hoy_de(empleado), permitir_pasado=puede(actor, GH_SEDE),
        # Ya tiene su bloque, o esta solicitud lo completa junto con otras que quedan seguidas
        tiene_bloque=saldo.bloque_cumplido or bloque or (
            fin >= inicio and tiene_bloque_minimo(db, periodo.id, saldo.minimo_dias, excluir_id, nueva=(inicio, fin))),
    )
    if fin >= inicio and hay_traslape(db, empleado.id, inicio, fin, excluir_id):
        res.errores.append("Ya tienes otra solicitud de vacaciones que se cruza con esas fechas.")
    if fin >= inicio and _choca_home_office(db, empleado.id, inicio, fin):
        res.errores.append("Ya tienes home office en alguno de esos días; cancélalo antes de pedir vacaciones.")
    if fin >= inicio:
        res.errores[:0] = reglas.extremos_no_laborales(inicio, fin, ciclo_de(empleado), festivos_de(db, empleado, inicio, fin))
    if jornada.usa_ciclo_grupo and empleado.grupo is None:
        res.advertencias.append("No tienes grupo asignado; se calcularon días de lunes a viernes.")
    return periodo, saldo, res


def _validar_horas(db, empleado, actor, jornada, periodo, saldo, inicio, fin, horas, bloque=False):
    sueltas = reglas.horas_sueltas(saldo.horas_disponible, jornada.horas_dia)
    if not jornada.por_horas and horas > sueltas + 1e-9:
        msg = f"La jornada {jornada.nombre} no permite vacaciones por horas"
        msg += f"; solo puedes usar por horas tus {sueltas:g} h sueltas." if sueltas else "."
        return reglas.ResultadoValidacion(0, 0, [msg], [], [])
    if fin != inicio:
        return reglas.ResultadoValidacion(0, 0, ["Las vacaciones por horas son de un solo día."], [], [])
    return reglas.validar_por_horas(
        fecha=inicio, horas=horas, horas_dia=jornada.horas_dia,
        minimo_horas=jornada.minimo_horas if jornada.por_horas else min(1, sueltas),
        bloque_minimo=jornada.bloque_minimo, ciclo=ciclo_de(empleado), festivos=festivos_de(db, empleado, inicio, inicio),
        horas_disponibles=saldo.horas_disponible, periodo_inicio=periodo.fecha_inicio,
        periodo_vencimiento=periodo.fecha_vencimiento, hoy=hoy_de(empleado), permitir_pasado=puede(actor, GH_SEDE),
        tiene_bloque=saldo.bloque_cumplido or bloque,
        dias_anticipacion=empleado.sede.dias_anticipacion if empleado.sede else 0)


def _general_horas(db: Session, empleado: Usuario, actor: Usuario, fecha: date, horas: float, excluir_id: int | None,
                   bloque: bool = False):
    """Por horas en modo general: del periodo vigente más antiguo que tenga saldo suficiente."""
    sincronizar_periodos(db, empleado)
    periodos = db.scalars(select(PeriodoVacaciones).where(
        PeriodoVacaciones.usuario_id == empleado.id, PeriodoVacaciones.fecha_inicio <= fecha,
        PeriodoVacaciones.fecha_vencimiento >= fecha).order_by(PeriodoVacaciones.fecha_inicio)).all()
    total = sum(max(saldo_periodo(db, p, excluir_id=excluir_id).horas_disponible, 0) for p in periodos)
    hd = jornada_de(empleado).horas_dia
    if jornada_de(empleado).por_horas:
        cabe = lambda d: d >= horas - 1e-9
    else:  # sin vacaciones por horas: solo de las horas sueltas de un periodo
        cabe = lambda d: reglas.horas_sueltas(d, hd) >= horas - 1e-9
    candidato = next((p for p in periodos if cabe(saldo_periodo(db, p, excluir_id=excluir_id).horas_disponible)), None)
    if candidato is None:
        candidato = periodos[-1] if periodos else None
    if candidato is None:
        return [], reglas.ResultadoValidacion(0, horas, ["No tienes un periodo de vacaciones vigente en esa fecha."], [], []), 0.0
    p, _, res = _calcular(db, empleado, actor, candidato.id, fecha, fecha, excluir_id, horas, bloque)
    return [(p, fecha, fecha, res)], res, total


class _PeriodoPorCrear:
    """Su siguiente periodo cuando todavía no está guardado: se guarda al crear la solicitud del adelanto."""
    id = 0

    def __init__(self, pc: reglas.PeriodoCalc):
        self.numero, self.fecha_inicio, self.fecha_vencimiento = pc.numero, pc.fecha_inicio, pc.fecha_vencimiento

    @property
    def nombre(self) -> str:
        return f"Periodo {self.fecha_inicio.year}"


def _es_adelanto(p, empleado: Usuario) -> bool:
    return isinstance(p, _PeriodoPorCrear) or p.fecha_inicio > hoy_de(empleado)


def _validar_adelanto(db: Session, empleado: Usuario, actor: Usuario, desde: date, hasta: date,
                      excluir_id: int | None) -> reglas.ResultadoValidacion:
    """Días adelantados de su siguiente periodo: solo las reglas de fechas (el saldo lo autorizan su jefe y GH)."""
    hoy, hd = hoy_de(empleado), jornada_de(empleado).horas_dia
    fechas = reglas.dias_laborales(desde, hasta, ciclo_de(empleado), festivos_de(db, empleado, desde, hasta))
    errores = []
    anticipacion = empleado.sede.dias_anticipacion if empleado.sede else 0
    if not puede(actor, GH_SEDE):
        if desde < hoy:
            errores.append("No es posible solicitar vacaciones en fechas pasadas.")
        elif anticipacion and desde < hoy + timedelta(days=anticipacion):
            errores.append(f"Las vacaciones se solicitan con al menos {anticipacion} día(s) de anticipación "
                           f"(a partir del {hoy + timedelta(days=anticipacion):%d/%m/%Y}).")
    if hay_traslape(db, empleado.id, desde, hasta, excluir_id):
        errores.append("Ya tienes otra solicitud de vacaciones que se cruza con esas fechas.")
    if _choca_home_office(db, empleado.id, desde, hasta):
        errores.append("Ya tienes home office en alguno de esos días; cancélalo antes de pedir vacaciones.")
    return reglas.ResultadoValidacion(len(fechas), float(len(fechas) * hd), errores, [], fechas)


def _general(db: Session, empleado: Usuario, actor: Usuario, inicio: date, fin: date, excluir_id: int | None = None,
             bloque: bool = False, adelanto: bool = False):
    """Modo general: reparte los días laborales del rango entre los periodos vigentes, primero el más antiguo
    (para no perder días al cumplir 18 meses). Devuelve los tramos [(periodo, desde, hasta, resultado)], el
    resultado global y el saldo total. Con `adelanto`, los días que ya no alcanzan salen de su siguiente periodo."""
    sincronizar_periodos(db, empleado)
    hd = jornada_de(empleado).horas_dia
    if fin < inicio:
        return [], reglas.ResultadoValidacion(0, 0, ["La fecha final no puede ser anterior a la inicial."], [], []), 0.0
    fechas = reglas.dias_laborales(inicio, fin, ciclo_de(empleado), festivos_de(db, empleado, inicio, fin))
    # Solo los periodos vigentes en alguna fecha del rango (el administrador puede capturar fechas pasadas)
    periodos = db.scalars(select(PeriodoVacaciones).where(
        PeriodoVacaciones.usuario_id == empleado.id, PeriodoVacaciones.fecha_vencimiento >= inicio,
        PeriodoVacaciones.fecha_inicio <= fin).order_by(PeriodoVacaciones.fecha_inicio)).all()
    capacidad, horas_total = {}, 0.0
    for p in periodos:
        disp = saldo_periodo(db, p, excluir_id=excluir_id, aplicar_vencimiento=not puede(actor, GH_SEDE)).horas_disponible
        if disp > 0:
            capacidad[p.id] = int(disp // hd + 1e-9)
            horas_total += disp
    disponibles = sum(capacidad.values())
    sig, cap_sig = None, 0
    if adelanto:
        futuro, pc, cap_horas = datos_adelanto(db, empleado, excluir_id)
        sig, cap_sig = futuro or _PeriodoPorCrear(pc), int(cap_horas // hd + 1e-9)
    puede_adelantar = cap_sig

    # Cada día laboral se toma del periodo más antiguo que tenga saldo y esté vigente en esa fecha
    tramos: list[list] = []
    sin_saldo = 0
    for d in fechas:
        p = next((p for p in periodos if capacidad.get(p.id, 0) > 0 and p.fecha_inicio <= d <= p.fecha_vencimiento), None)
        if p is not None:
            capacidad[p.id] -= 1
        elif cap_sig > 0:
            p, cap_sig = sig, cap_sig - 1
        else:
            sin_saldo += 1
            continue
        if tramos and tramos[-1][0] is p:
            tramos[-1][2] = d
        else:
            tramos.append([p, d, d])

    errores, advertencias, resultado = [], [], []
    errores += reglas.extremos_no_laborales(inicio, fin, ciclo_de(empleado), festivos_de(db, empleado, inicio, fin))
    if not fechas:
        errores.append("El rango seleccionado no contiene días laborales.")
    elif sin_saldo:
        msg = (f"Saldo insuficiente: solicitas {len(fechas)} día(s) y tienes {disponibles} día(s) "
               "disponibles entre tus periodos vigentes.")
        if adelanto:
            msg += f" De tu {sig.nombre} puedes adelantar como máximo {puede_adelantar} día(s)."
        errores.append(msg)
    else:
        varios = len(tramos) > 1
        for p, desde, hasta in tramos:
            if p is sig:
                res = _validar_adelanto(db, empleado, actor, desde, hasta, excluir_id)
            else:
                _, _, res = _calcular(db, empleado, actor, p.id, desde, hasta, excluir_id, bloque=bloque)
            pref = f"{p.nombre}: " if varios else ""
            errores += [pref + e for e in res.errores]
            advertencias += [pref + a for a in res.advertencias]
            resultado.append((p, desde, hasta, res))
    if not fechas or sin_saldo:
        if not puede(actor, GH_SEDE) and inicio < hoy_de(empleado):
            errores.append("No es posible solicitar vacaciones en fechas pasadas.")
        if fin >= inicio and hay_traslape(db, empleado.id, inicio, fin, excluir_id):
            errores.append("Ya tienes otra solicitud de vacaciones que se cruza con esas fechas.")
    total = reglas.ResultadoValidacion(len(fechas), float(len(fechas) * hd), list(dict.fromkeys(errores)),
                                       list(dict.fromkeys(advertencias)), fechas)
    return resultado, total, horas_total


def _crear_solicitudes(db: Session, empleado: Usuario, data: VacacionesIn, tramos, aprobador_id: int | None,
                       existente: SolicitudVacaciones | None = None, desviacion: str | None = None
                       ) -> list[SolicitudVacaciones]:
    """Una solicitud por tramo; si son varias se marcan como "Parte i de n" en el comentario. Todas llevan la
    excepción (`desviacion`) si se pidió con una."""
    creadas = []
    for i, (p, desde, hasta, res) in enumerate(tramos):
        if isinstance(p, _PeriodoPorCrear):
            p = periodo_adelanto(db, empleado)
        comentario = data.comentario
        if len(tramos) > 1:
            comentario = f"[Parte {i + 1} de {len(tramos)}] {data.comentario or ''}".strip()
        s = existente if (i == 0 and existente) else SolicitudVacaciones(usuario_id=empleado.id)
        s.periodo_id, s.fecha_inicio, s.fecha_fin = p.id, desde, hasta
        s.dias_habiles, s.horas, s.comentario, s.aprobador_id = res.dias_habiles, res.horas, comentario, aprobador_id
        s.por_horas = bool(data.horas)
        s.cuenta_como_bloque = data.cuenta_como_bloque
        s.desviacion = desviacion
        s.aprobador_gh_id = data.aprobador_gh_id if desviacion else None
        if data.firma:
            s.firma = data.firma
        s.estado = SOLICITADO if data.enviar else BORRADOR
        if s.id is None:
            db.add(s)
        creadas.append(s)
    for s in creadas:  # enviadas: se copian los pasos del flujo de su proceso
        if s.estado == SOLICITADO:
            db.flush()
            flujos.iniciar(db, s)
    return creadas


def _tramos(db: Session, empleado: Usuario, actor: Usuario, data: VacacionesIn | CalculoIn, excluir_id: int | None,
            bloque: bool, desviacion: str | None = None):
    """Valida la solicitud por periodo o en modo general. Devuelve (tramos, resultado, horas disponibles).
    El adelanto siempre va en modo general: primero se usa todo el saldo y lo que falta sale del siguiente periodo."""
    corto = bloque or desviacion == DESVIACION_PERIODO_CORTO
    if data.periodo_id is None or desviacion == DESVIACION_ADELANTO:
        if data.horas:
            return _general_horas(db, empleado, actor, data.fecha_inicio, data.horas, excluir_id, corto)
        return _general(db, empleado, actor, data.fecha_inicio, data.fecha_fin, excluir_id, corto,
                        adelanto=desviacion == DESVIACION_ADELANTO)
    periodo, saldo, res = _calcular(db, empleado, actor, data.periodo_id, data.fecha_inicio, data.fecha_fin, excluir_id,
                                    data.horas, corto)
    return [(periodo, data.fecha_inicio, data.fecha_fin, res)], res, saldo.horas_disponible


def _validar_gh(db: Session, empleado: Usuario, data: VacacionesIn, desviacion: str | None):
    """Con excepción, quien la autoriza en GH: una persona de GH de su sede (si la sede no tiene, cualquier GH)."""
    if not desviacion or not flujos.pide_gh_elegido(db, empleado.sede_id):
        return
    opciones = {u.id for u in aprobadores_gh(db, empleado.sede_id)}
    if opciones and data.aprobador_gh_id not in opciones:
        raise HTTPException(422, "Elige a la persona de GH que autoriza la excepción.")


def _validar(db: Session, empleado: Usuario, actor: Usuario, data: VacacionesIn | CalculoIn, excluir_id: int | None,
             bloque: bool):
    """Con una excepción pedida, primero se valida sin ella: si no hace falta, la solicitud va normal.
    Devuelve (tramos, resultado, horas disponibles, excepción que se usó)."""
    desviacion = data.desviacion if not data.horas else None
    tramos, res, horas = _tramos(db, empleado, actor, data, excluir_id, bloque)
    if res.ok or not desviacion:
        return tramos, res, horas, None
    tramos, res, horas = _tramos(db, empleado, actor, data, excluir_id, bloque, desviacion)
    return tramos, res, horas, desviacion


@router.post("/dias-laborales", response_model=DiasLaboralesOut)
def dias_laborales(data: DiasLaboralesIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Cuenta los días a disfrutar de un rango: excluye fines de semana (o descansos del ciclo de planta) y festivos."""
    empleado = _destino(db, user, data.usuario_id)
    if data.fecha_fin < data.fecha_inicio:
        raise HTTPException(422, "La fecha final no puede ser anterior a la inicial.")
    if (data.fecha_fin - data.fecha_inicio).days > 366:
        raise HTTPException(422, "El rango no puede ser mayor a un año.")
    ciclo = ciclo_de(empleado)
    nombres = {f.fecha: f.nombre for f in db.scalars(consulta_festivos(empleado, data.fecha_inicio, data.fecha_fin))}
    fechas = reglas.dias_laborales(data.fecha_inicio, data.fecha_fin, ciclo, set(nombres))
    excluidos, d = [], data.fecha_inicio
    laborales = set(fechas)
    while d <= data.fecha_fin:
        if d not in laborales:
            if d in nombres:
                motivo = f"Festivo: {nombres[d]}"
            elif ciclo.tipo == "semanal" and d.weekday() >= 5:
                motivo = "Fin de semana"
            else:
                motivo = "Día de descanso"
            excluidos.append(DiaExcluido(fecha=d, motivo=motivo))
        d += timedelta(days=1)
    hd = jornada_de(empleado).horas_dia
    return DiasLaboralesOut(dias_habiles=len(fechas), horas=float(len(fechas) * hd), horas_por_dia=hd,
                            fechas=fechas, excluidos=excluidos)


def _horas_sueltas(db: Session, empleado: Usuario, periodo_id: int | None, fecha: date, excluir_id: int | None) -> float:
    """Las horas que no completan un día en el periodo elegido (o el mayor de los vigentes en esa fecha)."""
    hd = jornada_de(empleado).horas_dia
    q = select(PeriodoVacaciones).where(PeriodoVacaciones.usuario_id == empleado.id)
    q = q.where(PeriodoVacaciones.id == periodo_id) if periodo_id else         q.where(PeriodoVacaciones.fecha_inicio <= fecha, PeriodoVacaciones.fecha_vencimiento >= fecha)
    return max((reglas.horas_sueltas(saldo_periodo(db, p, excluir_id=excluir_id).horas_disponible, hd)
                for p in db.scalars(q)), default=0.0)


@router.post("/calcular", response_model=CalculoOut)
def calcular(data: CalculoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Vista previa: días laborales, horas y reglas incumplidas, sin guardar. Si no se puede, `desviaciones` dice con
    qué excepción sí (la autorizan su jefe y GH)."""
    empleado = _destino(db, user, data.usuario_id)
    bloque = _bloque(user, data.cuenta_como_bloque)
    jornada = jornada_de(empleado)
    extra = dict(permite_horas=jornada.por_horas, horas_dia=jornada.horas_dia, minimo_horas=jornada.minimo_horas,
                 horas_sueltas=_horas_sueltas(db, empleado, data.periodo_id, data.fecha_inicio, data.excluir_id))
    if extra["horas_sueltas"] and not jornada.por_horas:
        extra.update(permite_horas=True, minimo_horas=1, solo_sueltas=True)
    tramos, res, horas_disp, desviacion = _validar(db, empleado, user, data, data.excluir_id, bloque)
    if data.horas and data.periodo_id is None and data.fecha_fin != data.fecha_inicio:
        res.errores.append("Las vacaciones por horas son de un solo día.")
    posibles = []
    if res.errores and not data.horas and not desviacion:
        for d in DESVIACIONES:
            if d == DESVIACION_PERIODO_CORTO and bloque:
                continue
            t2, r2, _ = _tramos(db, empleado, user, data, data.excluir_id, bloque, d)
            if r2.ok and (d != DESVIACION_ADELANTO or any(_es_adelanto(p, empleado) for p, *_ in t2)):
                posibles.append(d)
    if posibles or desviacion:  # quién autoriza la excepción, según el flujo de la sede
        f = flujos.flujo_de_proceso(db, empleado.sede_id, "vacaciones_excepcion")
        extra.update(flujo_excepcion=flujos.resumen(f), pide_gh_excepcion=flujos.pide_gh_elegido(db, empleado.sede_id))
    return CalculoOut(**extra,
        dias_habiles=res.dias_habiles, horas=res.horas, errores=res.errores, advertencias=res.advertencias,
        fechas=res.fechas, horas_disponible=horas_disp, dias_disponible=round(horas_disp / jornada.horas_dia, 2),
        minimo_dias=jornada.bloque_minimo, desviaciones=posibles,
        reparto=[TramoPeriodo(periodo_id=p.id, periodo_nombre=f"{p.nombre} (adelanto)" if _es_adelanto(p, empleado)
                              else p.nombre, fecha_inicio=a, fecha_fin=b, dias=r.dias_habiles)
                 for p, a, b, r in tramos] if data.periodo_id is None or len(tramos) > 1 else [],
    )


@router.get("", response_model=list[VacacionesOut])
def listar(estado: str | None = None, usuario_id: int | None = None, todos: bool = False,
           por_aprobar: bool = False, periodo_id: int | None = None,
           db: Session = Depends(get_db), user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    """
    - Sin parámetros: mis solicitudes.
    - `usuario_id`: solicitudes de un subordinado (jefe) o de cualquiera (administrador).
    - `por_aprobar=true`: solicitudes donde soy el jefe aprobador.
    - `todos=true`: todas (solo administrador).
    """
    q = select(SolicitudVacaciones).order_by(SolicitudVacaciones.fecha_inicio.desc())
    if todos and puede(user, GH_SEDE):
        q = q.where(SolicitudVacaciones.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))))
    elif por_aprobar:
        # Sin cadena: las de su jefe asignado (o de su grupo); con cadena: las que tienen el paso actual a su cargo
        q = q.where(SolicitudVacaciones.usuario_id != user.id,
                    flujos.asignados(user, solo_pendientes=estado == SOLICITADO, modelo=SolicitudVacaciones))
    else:
        q = q.where(SolicitudVacaciones.usuario_id == empleado_visible(db, user, usuario_id).id)
    if estado:
        q = q.where(SolicitudVacaciones.estado == estado)
    if periodo_id:
        q = q.where(SolicitudVacaciones.periodo_id == periodo_id)
    return [_out(s) for s in db.scalars(q)]


@router.post("", response_model=VacacionesOut, status_code=201)
def crear(data: VacacionesIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    empleado = _destino(db, user, data.usuario_id)
    bloque = _bloque(user, data.cuenta_como_bloque)
    aprobador_id = resolver_aprobador(db, empleado, data.aprobador_id)
    if data.enviar and not data.firma:
        raise HTTPException(422, FALTA_FIRMA)
    tramos, res, _, desviacion = _validar(db, empleado, user, data, None, bloque)
    if not res.ok:
        raise HTTPException(422, " ".join(res.errores))
    _validar_gh(db, empleado, data, desviacion)
    creadas = _crear_solicitudes(db, empleado, data, tramos, aprobador_id, desviacion=desviacion)
    db.commit()
    return _out(creadas[0])


def _obtener(db: Session, sid: int, user: Usuario) -> SolicitudVacaciones:
    s = db.get(SolicitudVacaciones, sid)
    visible = s and (s.usuario_id == user.id or gestiona(user, s.usuario.sede_id, GH_SEDE, "empleados.ver")
                     or s.aprobador_id == user.id or es_jefe_de(user, s.usuario, ver=True) or flujos.participa(user, s))
    if not visible:
        raise HTTPException(404, "Solicitud no encontrada")
    return s


def _es_dueno_o_admin(s: SolicitudVacaciones, user: Usuario):
    # GH solo de las sedes que gestiona (si además es jefe de alguien de otra sede, ahí no edita como GH)
    if s.usuario_id != user.id and not gestiona(user, s.usuario.sede_id, GH_SEDE):
        raise HTTPException(403, "Solo el solicitante puede modificar esta solicitud")


@router.put("/{sid}", response_model=VacacionesOut)
def editar(sid: int, data: VacacionesIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    s = _obtener(db, sid, user)
    _es_dueno_o_admin(s, user)
    if s.estado != BORRADOR:
        raise HTTPException(400, "Solo se pueden editar solicitudes en borrador")
    aprobador_id = resolver_aprobador(db, s.usuario, data.aprobador_id)
    # Solo GH cambia la casilla; si la edita el empleado, se conserva la que puso GH
    bloque = _bloque(user, data.cuenta_como_bloque) if puede(user, GH_SEDE) else s.cuenta_como_bloque
    data.cuenta_como_bloque = bloque
    if data.enviar and not (data.firma or s.firma):
        raise HTTPException(422, FALTA_FIRMA)
    data.desviacion = data.desviacion or s.desviacion  # la excepción se conserva mientras siga haciendo falta
    data.aprobador_gh_id = data.aprobador_gh_id or s.aprobador_gh_id
    tramos, res, _, desviacion = _validar(db, s.usuario, user, data, s.id, bloque)
    if not res.ok:
        raise HTTPException(422, " ".join(res.errores))
    _validar_gh(db, s.usuario, data, desviacion)
    if not data.firma and s.firma:
        data.firma = s.firma
    _crear_solicitudes(db, s.usuario, data, tramos, aprobador_id, existente=s, desviacion=desviacion)
    db.commit()
    return _out(s)


@router.post("/{sid}/enviar", response_model=VacacionesOut)
def enviar(sid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    s = _obtener(db, sid, user)
    _es_dueno_o_admin(s, user)
    if s.estado != BORRADOR:
        raise HTTPException(400, "La solicitud ya fue enviada")
    if not s.firma:
        raise HTTPException(422, "Abre la solicitud y fírmala para poder enviarla.")
    s.aprobador_id = resolver_aprobador(db, s.usuario, s.aprobador_id)
    if s.desviacion == DESVIACION_ADELANTO and _es_adelanto(s.periodo, s.usuario):
        res = _validar_adelanto(db, s.usuario, user, s.fecha_inicio, s.fecha_fin, s.id)
    else:
        _, _, res = _calcular(db, s.usuario, user, s.periodo_id, s.fecha_inicio, s.fecha_fin, s.id,
                              s.horas if s.por_horas else None,
                              s.cuenta_como_bloque or s.desviacion == DESVIACION_PERIODO_CORTO)
    if not res.ok:
        raise HTTPException(422, " ".join(res.errores))
    s.estado = SOLICITADO
    flujos.iniciar(db, s)
    db.commit()
    return _out(s)


@router.get("/{sid}", response_model=VacacionesOut)
def detalle(sid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    return _out(_obtener(db, sid, user))


@router.get("/{sid}/firma")
def firma(sid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    return {"firma": _obtener(db, sid, user).firma}


@router.post("/{sid}/cancelar", response_model=VacacionesOut)
def cancelar(sid: int, tareas: BackgroundTasks, data: CancelarIn | None = None, db: Session = Depends(get_db),
             user: Usuario = Depends(get_current_user)):
    s = _obtener(db, sid, user)
    propia = s.usuario_id == user.id
    # Ya aprobada y propia: se pide la cancelación y la autoriza su aprobador (o un sustituto)
    if propia and s.estado == VALIDADO:
        if s.fecha_inicio <= hoy_de(s.usuario):
            raise HTTPException(400, "Estas vacaciones ya empezaron; para cancelarlas contacta a tu jefe o a GH")
        cancelaciones.solicitar(db, s, user, data.aprobador_id if data else None, data.motivo if data else None)
        db.commit()
        return _out(s)
    gh = gestiona(user, s.usuario.sede_id, GH_SEDE)  # GH de la sede de esa persona
    if propia or gh:
        permitido = {BORRADOR, SOLICITADO}
        # GH cancela aprobadas; el empleado también, mientras todavía no empiecen
        if gh or (propia and s.fecha_inicio > hoy_de(s.usuario)):
            permitido.add(VALIDADO)
    elif puede_revisar(user, s):
        permitido = {VALIDADO}  # el jefe puede revertir una aprobación suya
    else:
        raise HTTPException(403, "No autorizado")
    if s.estado not in permitido:
        if propia and s.estado == VALIDADO:
            raise HTTPException(400, "Estas vacaciones ya empezaron; para cancelarlas contacta a tu jefe o a GH")
        raise HTTPException(400, "Esta solicitud ya no se puede cancelar; contacta a tu jefe o al administrador")
    # Si ya la había aprobado el jefe (o GH), se les avisa que el empleado la canceló
    avisar = propia and (s.estado == VALIDADO or s.aprobado_jefe_id is not None
                         or any(p.estado == flujos.APROBADO for p in s.pasos))
    s.estado = CANCELADO
    db.commit()
    if avisar:
        tareas.add_task(vacaciones_avisos.notificar_cancelacion, s.id)
    return _out(s)


@router.delete("/{sid}", status_code=204)
def eliminar(sid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    s = _obtener(db, sid, user)
    _es_dueno_o_admin(s, user)
    if s.estado != BORRADOR:
        raise HTTPException(400, "Solo se pueden eliminar borradores; usa cancelar")
    db.delete(s)
    db.commit()


def _revisable(db: Session, sid: int, user: Usuario) -> SolicitudVacaciones:
    s = _obtener(db, sid, user)
    if not puede_revisar(user, s):
        if s.pasos and s.estado == SOLICITADO:
            flujos.no_le_toca(s, user, flujos.actual(s))  # p. ej. «Ya la aprobaste; falta: GH de la sede.»
        raise HTTPException(403, "Solo el jefe asignado o el administrador puede aprobar esta solicitud")
    if s.estado != SOLICITADO:
        raise HTTPException(400, "Solo se pueden revisar solicitudes pendientes")
    return s


@router.post("/{sid}/validar", response_model=VacacionesOut)
def validar(sid: int, tareas: BackgroundTasks, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    s = _revisable(db, sid, user)
    final = aprobar(s, user)
    db.commit()
    if final:  # quedó validada (no solo aprobada por el jefe en espera de GH): se avisa al empleado
        tareas.add_task(vacaciones_avisos.notificar_validacion, s.id)
    return _out(s)


@router.post("/{sid}/rechazar", response_model=VacacionesOut)
def rechazar(sid: int, data: RechazoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    s = _revisable(db, sid, user)
    flujos.rechazar(s, user, "sip", data.motivo)
    s.estado, s.motivo_rechazo = RECHAZADO, data.motivo
    s.revisado_por_id, s.fecha_revision = user.id, datetime.now()
    db.commit()
    return _out(s)

