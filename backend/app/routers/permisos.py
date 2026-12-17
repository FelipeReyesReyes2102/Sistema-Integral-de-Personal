"""Permisos de llegada tarde, salida temprana, salida durante la jornada y home office."""
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, object_session

from .. import cancelaciones, correo, flujos, horarios, lotes, permutas, reglas, tipos_permiso
from ..database import get_db
from ..models import (
    BORRADOR, CANCELADO, ESTADOS_ACTIVOS, PERMISO_CONSULTA_MEDICA, PERMISO_HOME_OFFICE, RECHAZADO, ROL_ADMIN,
    SOLICITADO, VALIDADO, Permiso, SolicitudVacaciones, Usuario,
)
from ..models import ROLES_ADMIN, es_admin, solicita_vacaciones  # noqa: F401
from ..schemas import CancelarIn, MotivoRechazoIn, PasoOut, PermisoIn, PermisoOut, RechazoIn, ValidarPermisoIn
from ..security import get_current_user
from ..accesos import puede
from ..sedes import Alcance, alcance, gestiona, hoy_de

GH_SEDE = "aprobaciones.sede"  # ver, capturar y resolver los permisos de toda la sede (Configuración → Tipos de usuario)
from ..services import (
    es_jefe_de,
    MOTIVO_MIN, aprobar, ciclo_de, empleado_visible, festivos_de, jornada_de, motivo_rechazo_obligatorio, puede_revisar,
    resolver_aprobador,
)

router = APIRouter(prefix="/api/permisos", tags=["permisos"])


def _out(p: Permiso) -> PermisoOut:
    o = PermisoOut.model_validate(p)
    o.usuario_nombre = p.usuario.nombre if p.usuario else None
    o.aprobador_nombre = p.aprobador.nombre if p.aprobador else None
    o.revisado_por_nombre = p.revisado_por.nombre if p.revisado_por else None
    o.tiene_firma = bool(p.firma)
    o.registrado_por_nombre = p.registrado_por.nombre if p.registrado_por else None
    db = object_session(p)
    sede_id = p.usuario.sede_id if p.usuario else None
    o.tipo_nombre = tipos_permiso.nombre(db, sede_id, p.tipo)
    o.por_dias = tipos_permiso.por_dias(db, sede_id, p.tipo)
    if p.tipo == permutas.TIPO and p.usuario:
        o.permuta = permutas.detalle(db, p)
        o.dias = sum(1 for x in o.permuta if x["tipo"] == "trabajo")
    elif o.por_dias and p.usuario:
        fin = p.fecha_fin or p.fecha
        o.dias = len(reglas.dias_laborales(p.fecha, fin, ciclo_de(p.usuario), festivos_de(db, p.usuario, p.fecha, fin)))
    o.aprobado_jefe_nombre = p.aprobado_jefe.nombre if p.aprobado_jefe else None
    if p.lote and p.lote == p.id:
        o.lote_fechas = lotes.fechas(db, p)
    o.falta_gh = p.estado == SOLICITADO and (p.aprobado_jefe_id is not None if not p.pasos else flujos.falta_gh(p))
    if p.pasos and (j := flujos.aprobo_jefe(p)) is not None:
        o.aprobado_jefe_nombre = j.nombre
    o.pasos = [PasoOut(orden=x.orden, etiqueta=x.etiqueta, estado=x.estado, comentario=x.comentario, canal=x.canal,
                       fecha=x.fecha, decidido_por_nombre=x.decidido_por.nombre if x.decidido_por else None,
                       aprobador_nombre=x.usuario.nombre if x.usuario else None) for x in p.pasos]
    paso = flujos.actual(p) if p.estado == SOLICITADO else None
    o.paso_actual = paso.etiqueta if paso else None
    o.cancelacion_aprobador_nombre = p.cancelacion_aprobador.nombre if p.cancelacion_aprobador else None
    return o


def _validar_envio(motivo, tipo_nomina, firma, pide_nomina: bool = True):
    nomina = tipo_nomina if pide_nomina else "n/a"  # p. ej. home office no es ausencia
    faltan = [n for n, v in (("motivo", motivo), ("cómo se considera el tiempo en nómina", nomina),
                             ("firma", firma)) if not v]
    if faltan:
        raise HTTPException(422, f"Para enviar el permiso falta: {', '.join(faltan)}.")


def _por_dias(db: Session, data: PermisoIn, empleado: Usuario, actor: Usuario, excluir_id: int | None, cfg) -> dict:
    """Permiso por días (home office u otro): rango de días laborales; no descuenta vacaciones."""
    fin = data.fecha_fin or data.fecha
    if fin < data.fecha:
        raise HTTPException(422, f"La fecha final de {cfg.nombre} no puede ser anterior a la inicial.")
    maximo = cfg.max_dias_solicitud or 31
    if (fin - data.fecha).days > maximo - 1:
        raise HTTPException(422, f"{cfg.nombre} puede solicitarse por máximo {maximo} días naturales a la vez.")
    if not puede(actor, GH_SEDE) and data.fecha < hoy_de(empleado):
        raise HTTPException(422, f"No es posible solicitar {cfg.nombre.lower()} en fechas pasadas.")
    festivos = festivos_de(db, empleado, data.fecha, fin)
    if extremos := reglas.extremos_no_laborales(data.fecha, fin, ciclo_de(empleado), festivos):
        raise HTTPException(422, " ".join(extremos))
    dias = reglas.dias_laborales(data.fecha, fin, ciclo_de(empleado), festivos)
    if not dias:
        raise HTTPException(422, "El rango no contiene días laborales.")
    choca_vac = db.scalar(select(SolicitudVacaciones.id).where(
        SolicitudVacaciones.usuario_id == empleado.id, SolicitudVacaciones.estado.in_(ESTADOS_ACTIVOS),
        SolicitudVacaciones.fecha_inicio <= fin, SolicitudVacaciones.fecha_fin >= data.fecha).limit(1))
    if choca_vac:
        raise HTTPException(422, "Ya tienes vacaciones en esas fechas.")
    q = select(Permiso.id).where(
        Permiso.usuario_id == empleado.id, Permiso.tipo == cfg.clave, Permiso.estado.in_(ESTADOS_ACTIVOS),
        Permiso.fecha <= fin, func.coalesce(Permiso.fecha_fin, Permiso.fecha) >= data.fecha)
    if excluir_id:
        q = q.where(Permiso.id != excluir_id)
    if db.scalar(q.limit(1)):
        raise HTTPException(422, f"Ya tienes {cfg.nombre.lower()} solicitado en alguno de esos días.")
    tipos_permiso.validar_limite(db, empleado, cfg, data.fecha, fin, 0.0, len(dias), excluir_id)
    t = empleado.turno
    return {"horas": 0.0, "fecha_fin": fin,
            "hora_inicio": data.hora_inicio or (t.hora_entrada if t else time(8)),
            "hora_fin": data.hora_fin or (t.hora_salida if t else time(17))}


def _tipo_habilitado(db: Session, empleado: Usuario, tipo: str):
    """Cada sede decide qué tipos de permiso usa (los base y los que agregue GH)."""
    if tipo == PERMISO_CONSULTA_MEDICA:
        raise HTTPException(422, "Las consultas médicas ya no se solicitan: las registra el médico de planta.")
    cfg = tipos_permiso.obtener(db, empleado.sede_id, tipo)
    if cfg is None or not cfg.activo:
        raise HTTPException(422, "Ese tipo de permiso no está habilitado en tu sede.")
    return cfg


def _preparar(db: Session, data: PermisoIn, empleado: Usuario, actor: Usuario, excluir_id: int | None = None) -> dict:
    if data.tipo == permutas.TIPO:
        raise HTTPException(422, "La permuta de día se pide desde su propio formulario (Permuta).")
    cfg = _tipo_habilitado(db, empleado, data.tipo)
    if cfg.modalidad == "dias":
        return {**_por_dias(db, data, empleado, actor, excluir_id, cfg), "cfg": cfg}
    if not data.hora_inicio or not data.hora_fin:
        raise HTTPException(422, "Indica el horario del permiso.")
    horas = _validar(data, empleado, actor)
    tipos_permiso.validar_limite(db, empleado, cfg, data.fecha, None, horas, 1, excluir_id)
    return {"horas": horas, "fecha_fin": None, "hora_inicio": data.hora_inicio, "hora_fin": data.hora_fin, "cfg": cfg}


def _validar(data: PermisoIn, empleado: Usuario, actor: Usuario) -> float:
    if data.tipo == PERMISO_CONSULTA_MEDICA:
        raise HTTPException(422, "Las consultas médicas ya no se solicitan: las registra el médico de planta.")
    horas = reglas.horas_permiso(data.hora_inicio, data.hora_fin)
    horario = horarios.horario_de(empleado.turno, data.fecha)
    jornada = max(horario["horas"], empleado.turno.horas_jornada) if horario else jornada_de(empleado).horas_dia
    if horas > jornada:
        raise HTTPException(422, f"El permiso ({horas:g} h) excede la jornada de {jornada} h.")
    if not puede(actor, GH_SEDE) and data.fecha < hoy_de(empleado) and data.tipo != PERMISO_CONSULTA_MEDICA:
        raise HTTPException(422, "No es posible registrar permisos en fechas pasadas.")
    return horas


@router.get("", response_model=list[PermisoOut])
def listar(estado: str | None = None, tipo: str | None = None, usuario_id: int | None = None, todos: bool = False,
           por_aprobar: bool = False, anio: int | None = None,
           db: Session = Depends(get_db), user: Usuario = Depends(get_current_user), alc: Alcance = Depends(alcance)):
    q = select(Permiso).order_by(Permiso.fecha.desc(), Permiso.hora_inicio.desc())
    if todos and puede(user, GH_SEDE):
        q = q.where(Permiso.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))))
    elif por_aprobar:
        # Las que me tocan como jefe o en el paso actual de su cadena (con estado "solicitado", solo las pendientes)
        q = q.where(Permiso.usuario_id != user.id, flujos.asignados(user, solo_pendientes=estado == SOLICITADO))
    else:
        q = q.where(Permiso.usuario_id == empleado_visible(db, user, usuario_id).id)
    if estado:
        q = q.where(Permiso.estado == estado)
    if tipo:
        q = q.where(Permiso.tipo == tipo)
    if anio:
        q = q.where(Permiso.fecha >= date(anio, 1, 1), Permiso.fecha <= date(anio, 12, 31))
    return [_out(p) for p in db.scalars(q)]


def _empleado_para(db: Session, data: PermisoIn, user: Usuario) -> Usuario:
    empleado = user
    if data.usuario_id and data.usuario_id != user.id:
        if not puede(user, GH_SEDE):
            raise HTTPException(403, "No autorizado")
        empleado = db.get(Usuario, data.usuario_id) or _404()
        if not gestiona(user, empleado.sede_id, GH_SEDE):
            _404()
    if not puede(empleado, "solicitudes.permisos"):
        if not solicita_vacaciones(empleado):
            raise HTTPException(403, "El médico de planta y el personal de caseta no solicitan permisos en el sistema.")
        raise HTTPException(403, "Este tipo de usuario no puede pedir permisos ni home office en el sistema.")
    return empleado


def _crear_uno(db: Session, data: PermisoIn, empleado: Usuario, user: Usuario, aprobador_id: int | None,
               lote: int | None = None) -> Permiso:
    v = _preparar(db, data, empleado, user)
    if data.enviar:
        _validar_envio(data.motivo, data.tipo_nomina, data.firma, v["cfg"].pide_nomina)
    p = Permiso(usuario_id=empleado.id, tipo=data.tipo, fecha=data.fecha, fecha_fin=v["fecha_fin"],
                hora_inicio=v["hora_inicio"], hora_fin=v["hora_fin"], horas=v["horas"], motivo=data.motivo,
                aprobador_id=aprobador_id,
                departamento=data.departamento or empleado.departamento, tipo_nomina=data.tipo_nomina,
                firma=data.firma, estado=SOLICITADO if data.enviar else BORRADOR, lote=lote)
    db.add(p)
    db.flush()  # para que el límite del tipo cuente este permiso al validar el siguiente día
    if p.estado == SOLICITADO:
        flujos.iniciar(db, p)
    return p


@router.post("", response_model=PermisoOut, status_code=201)
def crear(data: PermisoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    empleado = _empleado_para(db, data, user)
    _tipo_habilitado(db, empleado, data.tipo)
    aprobador_id = resolver_aprobador(db, empleado, data.aprobador_id)
    p = _crear_uno(db, data, empleado, user, aprobador_id)
    db.commit()
    return _out(p)


MAX_DIAS_VARIOS = 31


@router.post("/varios", response_model=list[PermisoOut], status_code=201)
def crear_varios(data: PermisoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Permiso por horas en varios días (de `fecha` a `fecha_fin`): crea uno por cada día laboral del empleado, con el
    mismo horario. Si alguno no es válido no se crea ninguno."""
    empleado = _empleado_para(db, data, user)
    cfg = _tipo_habilitado(db, empleado, data.tipo)
    fin = data.fecha_fin or data.fecha
    if cfg.modalidad == "dias":
        raise HTTPException(422, f"{cfg.nombre} ya se solicita por rango de días.")
    if fin < data.fecha:
        raise HTTPException(422, "La fecha final no puede ser anterior a la inicial.")
    if (fin - data.fecha).days > MAX_DIAS_VARIOS - 1:
        raise HTTPException(422, f"Puedes pedir el mismo permiso para máximo {MAX_DIAS_VARIOS} días naturales a la vez.")
    festivos = festivos_de(db, empleado, data.fecha, fin)
    if extremos := reglas.extremos_no_laborales(data.fecha, fin, ciclo_de(empleado), festivos):
        raise HTTPException(422, " ".join(extremos))
    dias = reglas.dias_laborales(data.fecha, fin, ciclo_de(empleado), festivos)
    if not dias:
        raise HTTPException(422, "El rango no contiene días laborales.")
    aprobador_id = resolver_aprobador(db, empleado, data.aprobador_id)
    creados = []
    for d in dias:
        try:
            lote = creados[0].id if creados and data.enviar and len(dias) > 1 else None
            creados.append(_crear_uno(db, data.model_copy(update={"fecha": d, "fecha_fin": None}), empleado, user,
                                      aprobador_id, lote))
            if lote is None and data.enviar and len(dias) > 1:
                creados[0].lote = creados[0].id  # el primer día es el principal del lote
        except HTTPException as e:
            db.rollback()
            raise HTTPException(e.status_code, f"{d:%d/%m/%Y}: {e.detail}")
    db.commit()
    return [_out(p) for p in creados]


def _obtener(db: Session, pid: int, user: Usuario) -> Permiso:
    p = db.get(Permiso, pid)
    visible = p and (p.usuario_id == user.id or gestiona(user, p.usuario.sede_id, GH_SEDE, "empleados.ver")
                     or p.aprobador_id == user.id or es_jefe_de(user, p.usuario, ver=True) or flujos.participa(user, p))
    if not visible:
        _404()
    return p


def _es_dueno_o_admin(p: Permiso, user: Usuario):
    if p.usuario_id != user.id and not puede(user, GH_SEDE):
        raise HTTPException(403, "Solo el solicitante puede modificar este permiso")


@router.put("/{pid}", response_model=PermisoOut)
def editar(pid: int, data: PermisoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    p = _obtener(db, pid, user)
    _es_dueno_o_admin(p, user)
    if p.estado != BORRADOR:
        raise HTTPException(400, "Solo se pueden editar permisos en borrador")
    p.aprobador_id = resolver_aprobador(db, p.usuario, data.aprobador_id)
    v = _preparar(db, data, p.usuario, user, excluir_id=p.id)
    p.tipo, p.fecha, p.motivo = data.tipo, data.fecha, data.motivo
    p.fecha_fin, p.hora_inicio, p.hora_fin, p.horas = v["fecha_fin"], v["hora_inicio"], v["hora_fin"], v["horas"]
    p.departamento = data.departamento or p.departamento
    p.tipo_nomina = data.tipo_nomina
    if data.firma:
        p.firma = data.firma
    if data.enviar:
        _validar_envio(p.motivo, p.tipo_nomina, p.firma, v["cfg"].pide_nomina)
        p.estado = SOLICITADO
        flujos.iniciar(db, p)
    db.commit()
    return _out(p)


@router.post("/{pid}/enviar", response_model=PermisoOut)
def enviar(pid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    p = _obtener(db, pid, user)
    _es_dueno_o_admin(p, user)
    if p.estado != BORRADOR:
        raise HTTPException(400, "El permiso ya fue enviado")
    cfg = tipos_permiso.obtener(db, p.usuario.sede_id, p.tipo)
    _validar_envio(p.motivo, p.tipo_nomina, p.firma, cfg.pide_nomina if cfg else True)
    p.aprobador_id = resolver_aprobador(db, p.usuario, p.aprobador_id)
    p.estado = SOLICITADO
    flujos.iniciar(db, p)
    db.commit()
    return _out(p)


def _sin_motivo(user: Usuario, alc: Alcance):
    """Accesos negados en Teams sin motivo que el usuario debe completar (los suyos; GH/administración, los de sus sedes)."""
    q = select(Permiso).where(Permiso.estado == RECHAZADO, Permiso.motivo_rechazo_pendiente.is_(True))
    if puede(user, GH_SEDE):
        return q.where((Permiso.revisado_por_id == user.id)
                       | Permiso.usuario_id.in_(select(Usuario.id).where(alc.filtro(Usuario.sede_id))))
    return q.where(Permiso.revisado_por_id == user.id)


@router.get("/motivos-pendientes", response_model=list[PermisoOut])
def motivos_pendientes(db: Session = Depends(get_db), user: Usuario = Depends(get_current_user),
                       alc: Alcance = Depends(alcance)):
    return [_out(p) for p in db.scalars(_sin_motivo(user, alc).order_by(Permiso.fecha.desc()))]


@router.post("/{pid}/motivo-rechazo", response_model=PermisoOut)
def capturar_motivo(pid: int, data: MotivoRechazoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user),
                    alc: Alcance = Depends(alcance)):
    """Completa el motivo de un acceso negado desde Teams sin comentario."""
    p = db.scalar(_sin_motivo(user, alc).where(Permiso.id == pid))
    if p is None:
        raise HTTPException(404, "No tienes pendiente el motivo de este rechazo.")
    p.motivo_rechazo, p.motivo_rechazo_pendiente = _motivo(p, data.motivo), False
    db.commit()
    return _out(p)


@router.get("/uso")
def uso(tipo: str, fecha: date, usuario_id: int | None = None, excluir_id: int | None = None,
        db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Cuánto lleva usado el empleado del límite del tipo (en el mes o año de la fecha)."""
    u = empleado_visible(db, user, usuario_id)
    t = tipos_permiso.obtener(db, u.sede_id, tipo)
    if not t:
        _404()
    return tipos_permiso.uso(db, u, t, fecha, excluir_id)


@router.get("/{pid}", response_model=PermisoOut)
def detalle(pid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    return _out(_obtener(db, pid, user))


@router.get("/{pid}/firma")
def firma(pid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    return {"firma": _obtener(db, pid, user).firma}


@router.post("/{pid}/cancelar", response_model=PermisoOut)
def cancelar(pid: int, tareas: BackgroundTasks, data: CancelarIn | None = None, db: Session = Depends(get_db),
             user: Usuario = Depends(get_current_user)):
    p = _obtener(db, pid, user)
    # Ya aprobado y propio: se pide la cancelación y la autoriza su aprobador (o un sustituto)
    if p.usuario_id == user.id and p.estado == VALIDADO:
        if (p.fecha_fin or p.fecha) < hoy_de(p.usuario):
            raise HTTPException(400, "Este permiso ya pasó; ya no se puede cancelar")
        cancelaciones.solicitar(db, p, user, data.aprobador_id if data else None, data.motivo if data else None)
        db.commit()
        return _out(p)
    if p.usuario_id == user.id or puede(user, GH_SEDE):
        permitido = {BORRADOR, SOLICITADO} | ({VALIDADO} if puede(user, GH_SEDE) else set())
    elif puede_revisar(user, p):
        permitido = {VALIDADO}
    else:
        raise HTTPException(403, "No autorizado")
    if p.estado not in permitido:
        raise HTTPException(400, "Este permiso ya no se puede cancelar")
    estaba_autorizado = p.estado == VALIDADO
    p.estado = CANCELADO
    db.commit()
    if estaba_autorizado:  # caseta ya había sido avisada: avisar la cancelación
        tareas.add_task(correo.notificar_permiso, p.id, "permiso_cancelado")
    return _out(p)


@router.delete("/{pid}", status_code=204)
def eliminar(pid: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    p = _obtener(db, pid, user)
    _es_dueno_o_admin(p, user)
    if p.estado != BORRADOR:
        raise HTTPException(400, "Solo se pueden eliminar borradores")
    db.delete(p)
    db.commit()


def _revisable(db: Session, pid: int, user: Usuario) -> Permiso:
    p = _obtener(db, pid, user)
    if not puede_revisar(user, p):
        if p.pasos and p.estado == SOLICITADO:
            flujos.no_le_toca(p, user, flujos.actual(p))  # p. ej. «Ya la aprobaste; falta: GH de la sede.»
        raise HTTPException(403, "Este permiso no te toca aprobarlo (o ya lo aprobaste y sigue en otro paso).")
    if p.estado != SOLICITADO:
        raise HTTPException(400, "Solo se pueden revisar permisos pendientes")
    return p


@router.post("/{pid}/validar", response_model=PermisoOut)
def validar(pid: int, tareas: BackgroundTasks, data: ValidarPermisoIn | None = None, db: Session = Depends(get_db),
            user: Usuario = Depends(get_current_user)):
    p = _revisable(db, pid, user)
    if data and data.tipo_nomina:
        p.tipo_nomina = data.tipo_nomina
    if p.registrado_por_id and not p.tipo_nomina:
        raise HTTPException(422, "Indica cómo se considera el tiempo del retardo en nómina para validarlo.")
    if p.tipo == permutas.TIPO and data and data.vencimiento:
        permutas.poner_vencimiento(db, p, data.vencimiento)
    antes = lotes.punto(p)
    final = aprobar(p, user)
    if data and data.observaciones:
        p.observaciones = data.observaciones
    otros = lotes.aprobar(p, antes, user, observaciones=data.observaciones if data else None)  # demás días del lote
    db.commit()
    # Aviso a caseta en segundo plano (solo al quedar validado): si el correo falla, la autorización no se afecta
    if final:
        tareas.add_task(correo.notificar_permiso, p.id, "permiso_autorizado")
    for pid in otros:
        tareas.add_task(correo.notificar_permiso, pid, "permiso_autorizado")
    return _out(p)


def _motivo(p: Permiso, motivo: str | None) -> str | None:
    texto = (motivo or "").strip() or None
    if motivo_rechazo_obligatorio(p) and len(texto or "") < MOTIVO_MIN:
        raise HTTPException(422, f"Escribe el motivo por el que se niega el acceso (mínimo {MOTIVO_MIN} caracteres).")
    return texto


@router.post("/{pid}/rechazar", response_model=PermisoOut)
def rechazar(pid: int, data: RechazoIn, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    p = _revisable(db, pid, user)
    antes = lotes.punto(p)
    flujos.rechazar(p, user, "sip", data.motivo)
    p.estado, p.motivo_rechazo, p.motivo_rechazo_pendiente = RECHAZADO, _motivo(p, data.motivo), False
    p.revisado_por_id, p.fecha_revision = user.id, datetime.now()
    lotes.rechazar(p, antes, user, "sip", data.motivo)
    db.commit()
    return _out(p)


def _404():
    raise HTTPException(404, "Permiso no encontrado")
