import hashlib
import re
import base64
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, selectinload

from ..departamentos import normalizar as normalizar_departamento
from .. import fotos, microsoft, rotacion
from ..config import settings
from ..database import get_db
from ..models import (
    ROL_ADMIN, ROL_GERENCIA_GH, ROL_OFICINA, ROL_PLANTA, ROL_SUPERADMIN, AdminSede, Grupo, PeriodoVacaciones, Sede,
    Subgrupo, TipoEmpleado, TipoJornada, TipoUsuario, Turno, Usuario,
)
from ..correo import EMAIL
from ..schemas import AjustePeriodo, EmpleadoMicrosoftOut, PeriodoOut, RegistrarJefeIn, UsuarioIn, UsuarioOut
from ..security import (
    ahora, asignar_password_temporal, auditar, get_current_user, hash_password, limpiar_sesiones_de,
    password_inutilizable, puede_usar_password, require_permiso,
)
from .. import accesos
from ..accesos import puede
from ..sedes import Alcance, alcance, crear_jornadas_base, crear_tipos_empleado, en_alcance, jornada_por_defecto, sede_por_ubicacion
from ..services import (
    asignar_dias_disponibles, empleado_visible, puede_aprobar, puede_aprobar_a, saldo_periodo, sincronizar_periodos,
    usuario_out,
)

TELEFONO = re.compile(r"^\+?[0-9 ()\-]{7,30}$")
router = APIRouter(prefix="/api", tags=["usuarios"])

# Funciones de Empleados (Configuración → Tipos de usuario). Pasada la función, las sedes se revisan con `en_alcance`.
require_admin = require_permiso("empleados.editar")
require_importar = require_permiso("empleados.importar")
# La lista también la usa quien arma los grupos de planta (sin datos personales ni saldo)
require_lista = require_permiso("empleados.ver", "configuracion.grupos")


@router.get("/usuarios", response_model=list[UsuarioOut])
def listar(q: str | None = None, rol: str | None = None, grupo_id: int | None = None, subgrupo_id: int | None = None,
           activos: bool | None = None, saldo: bool = True, db: Session = Depends(get_db),
           actor: Usuario = Depends(require_lista), alc: Alcance = Depends(alcance)):
    """Con `saldo=false` no calcula los días de vacaciones de cada uno (mucho más rápido; p. ej. el detalle de un grupo)."""
    stmt = select(Usuario).where(alc.filtro(Usuario.sede_id)).order_by(Usuario.nombre)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Usuario.nombre.ilike(like), Usuario.email.ilike(like), Usuario.email_personal.ilike(like),
                              Usuario.numero_empleado.ilike(like)))
    if rol:
        stmt = stmt.where(Usuario.rol == rol)
    if grupo_id:
        stmt = stmt.where(Usuario.grupo_id == grupo_id)
    if subgrupo_id:  # integrantes de un área (Configuración → Áreas)
        stmt = stmt.where(Usuario.subgrupo_id == subgrupo_id)
    if activos is not None:
        stmt = stmt.where(Usuario.activo == activos)
    if not puede(actor, "empleados.ver"):  # p. ej. Administrador: solo lo necesario para armar grupos, sin datos personales ni saldo
        return [_basico(u) for u in db.scalars(stmt)]
    if not saldo:
        return [usuario_out(u) for u in db.scalars(stmt)]
    # Los periodos de todos en una sola consulta (antes, una por persona)
    return [_con_saldo(db, u) for u in db.scalars(stmt.options(selectinload(Usuario.periodos)))]


def _basico(u: Usuario) -> UsuarioOut:
    out = usuario_out(u)
    for campo in ("email", "email_personal", "fecha_nacimiento", "direccion", "telefono", "contacto_nombre",
                  "contacto_telefono"):
        setattr(out, campo, None)
    return out


def _con_saldo(db: Session, u: Usuario) -> UsuarioOut:
    """Datos del empleado con sus días de vacaciones disponibles (periodos vigentes). Si está inactivo: los días
    que le quedaron el día de su baja."""
    out = usuario_out(u)
    corte = u.fecha_baja if not u.activo else None
    # Solo se calcula el saldo de los periodos vigentes a esa fecha (mismo criterio que PeriodoOut.vigente): los
    # vencidos o futuros no se suman y calcularlos costaba dos consultas por periodo
    al = corte or date.today()
    vigentes = [s for s in (saldo_periodo(db, p, hoy=corte) for p in sincronizar_periodos(db, u)
                            if p.fecha_inicio <= al <= p.fecha_vencimiento) if s.vigente]
    out.saldo_dias = round(sum(s.dias_disponible for s in vigentes), 2)
    out.saldo_horas = round(sum(s.horas_disponible for s in vigentes), 2)
    out.saldo_detalle = " · ".join(f"{s.nombre}: {s.horas_disponible:g} h" if out.saldo_en_horas
                                   else f"{s.nombre}: {s.dias_disponible:g} d" for s in reversed(vigentes)) or None
    # Días del periodo anterior que todavía no se usan: se pierden al vencer
    anteriores = [s for s in vigentes[:-1] if s.dias_disponible > 0] if u.activo else []
    if anteriores:
        out.dias_por_vencer, out.fecha_por_vencer = anteriores[0].dias_disponible, anteriores[0].fecha_vencimiento
        out.horas_por_vencer = anteriores[0].horas_disponible
    return out


@router.get("/usuarios/microsoft/buscar", response_model=EmpleadoMicrosoftOut)
def buscar_en_microsoft(email: str, request: Request, db: Session = Depends(get_db),
                        admin: Usuario = Depends(require_admin), alc: Alcance = Depends(alcance)):
    """Busca al empleado en Microsoft Entra ID (Graph) para prellenar el alta: datos, jefe y foto."""
    if not settings.graph_configurado:
        raise HTTPException(400, "La consulta a Microsoft no está configurada (MICROSOFT_GRAPH_ENABLED).")
    try:
        datos = microsoft.buscar_empleado(email)
    except microsoft.ErrorMicrosoft as e:
        raise HTTPException(e.status, e.mensaje)
    out = EmpleadoMicrosoftOut(**datos)
    # Solo se sugiere una sede existente: buscar no crea sedes (una ubicación distinta en Microsoft creaba sedes de más)
    sede = sede_por_ubicacion(db, datos.get("ubicacion"))
    if sede is not None and alc.permite(sede.id) or (sede is not None and en_alcance(admin, sede.id)):
        out.sede_id, out.sede_nombre = sede.id, sede.nombre
    elif sede is not None:
        out.sede_nombre = sede.nombre  # existe, pero no es una sede que este administrador maneje
    jefe = _jefe_local(db, datos.get("jefe"))
    if jefe:
        out.jefe_registrado_id = jefe.id
        sede_emp = out.sede_id or alc.defecto
        out.jefe_id = jefe.id if puede_aprobar_a(jefe, sede_emp) else None
    existente = db.scalar(select(Usuario).where(or_(Usuario.microsoft_oid == out.oid, func.lower(Usuario.email) == out.email)))
    out.ya_registrado_id = existente.id if existente else None
    return out


def _jefe_local(db: Session, jefe_ms: dict | None) -> Usuario | None:
    """Usuario de SIP-O que corresponde al jefe (manager) indicado por Microsoft, por Object ID o correo."""
    if not jefe_ms:
        return None
    condiciones = []
    if jefe_ms.get("oid"):
        condiciones.append(Usuario.microsoft_oid == jefe_ms["oid"])
    if jefe_ms.get("email"):
        condiciones.append(func.lower(Usuario.email) == jefe_ms["email"])
    return db.scalars(select(Usuario).where(or_(*condiciones))).first() if condiciones else None


def _turno_oficina(db: Session, sede_id: int | None) -> int | None:
    """Turno de oficina por omisión: el único turno activo de 8 horas, si solo hay uno."""
    ids = db.scalars(select(Turno.id).where(Turno.activo.is_(True), Turno.horas_jornada == 8,
                                            Turno.sede_id == sede_id)).all()
    return ids[0] if len(ids) == 1 else None


@router.post("/usuarios/organigrama")
def sincronizar_organigrama(aplicar: bool = False, db: Session = Depends(get_db),
                            admin: Usuario = Depends(require_importar)):
    """Jefe de cada persona desde el organigrama de Microsoft. Sin `aplicar` solo dice qué cambiaría; con `aplicar`,
    guarda los cambios. Los operarios sin cuenta de Microsoft no se tocan. `diario` dice si además se aplica solo
    cada día (apagado hasta que se activa)."""
    from .. import organigrama
    if not settings.graph_configurado:
        raise HTTPException(400, "La consulta a Microsoft no está configurada.")
    try:
        res = organigrama.sincronizar(db, aplicar=aplicar, actor_id=admin.id)
    except microsoft.ErrorMicrosoft as e:
        raise HTTPException(e.status, e.mensaje)
    res["diario"] = organigrama.diario_activo(db)
    return res


@router.post("/usuarios/organigrama/diario")
def organigrama_diario(activo: bool, db: Session = Depends(get_db), admin: Usuario = Depends(require_importar)):
    """Activa o apaga la corrida automática de cada día del organigrama de Microsoft."""
    from .. import organigrama
    return {"diario": organigrama.poner_diario(db, activo, actor_id=admin.id)}


@router.post("/usuarios/microsoft/registrar-jefe", response_model=UsuarioOut)
def registrar_jefe(data: RegistrarJefeIn, request: Request, db: Session = Depends(get_db),
                   admin: Usuario = Depends(require_admin), alc: Alcance = Depends(alcance)):
    """Da de alta desde Microsoft al jefe de un empleado (como oficinas y marcado como jefe), o marca como jefe
    a un usuario que ya existe. Si se crea, la respuesta trae su contraseña temporal (se muestra una sola vez)."""
    if not settings.graph_configurado:
        raise HTTPException(400, "La consulta a Microsoft no está configurada.")
    email = data.email.strip().lower()
    sede_id = data.sede_id or alc.defecto
    alc.exigir(sede_id)
    existente = db.scalar(select(Usuario).where(func.lower(Usuario.email) == email))
    datos = None
    if not existente:
        try:
            datos = microsoft.buscar_empleado(email)
        except microsoft.ErrorMicrosoft as e:
            raise HTTPException(e.status, e.mensaje)
        existente = _jefe_local(db, {"oid": datos["oid"], "email": datos["email"]})
    if existente:
        if not existente.activo:
            raise HTTPException(400, f"{existente.nombre} está registrado pero inactivo; actívalo primero.")
        if existente.rol == ROL_SUPERADMIN and admin.rol != ROL_SUPERADMIN:
            raise HTTPException(403, "Solo un super administrador puede modificar a otro super administrador.")
        if not puede_aprobar_a(existente, sede_id) and existente.sede_id != sede_id:
            raise HTTPException(422, f"{existente.nombre} pertenece a otra sede; los jefes solo pueden tener a cargo "
                                     "personal de su propia sede.")
        if not existente.es_jefe:
            existente.es_jefe = True
            auditar(db, "usuario_marcado_jefe", usuario_id=existente.id, actor_id=admin.id, request=request)
            db.commit()
        return usuario_out(existente)

    nomina = (data.numero_empleado or datos.get("numero_empleado") or "").strip()
    if not nomina:
        raise HTTPException(422, f"Microsoft no tiene el número de nómina de {datos.get('nombre') or email}; "
                                 "indícalo para registrarlo.")
    jefe_de_jefe = _jefe_local(db, datos.get("jefe"))
    u = Usuario(sede_id=sede_id, tipo_jornada_id=jornada_por_defecto(db, sede_id, ROL_OFICINA), numero_empleado=nomina, nombre=datos.get("nombre") or email, email=datos["email"], rol=ROL_OFICINA,
                fecha_ingreso=datos.get("fecha_ingreso") or date.today(), puesto=datos.get("puesto"),
                departamento=normalizar_departamento(datos.get("departamento")), es_jefe=True, activo=True, microsoft_oid=datos["oid"],
                jefe_id=jefe_de_jefe.id if jefe_de_jefe and puede_aprobar_a(jefe_de_jefe, sede_id) else None,
                turno_id=_turno_oficina(db, sede_id), password_hash=password_inutilizable())
    if datos.get("foto"):
        cabecera, contenido = datos["foto"].split(",", 1)
        u.foto, u.foto_tipo = base64.b64decode(contenido), cabecera[5:].split(";")[0]
    temporal = asignar_password_temporal(u) if puede_usar_password(u) else None
    db.add(u)
    _commit(db)
    auditar(db, "usuario_creado", usuario_id=u.id, actor_id=admin.id, detalle=f"{u.email} · jefe desde Microsoft",
            request=request)
    db.commit()
    fotos.tras_cambio(u)
    sincronizar_periodos(db, u)
    out = usuario_out(u)
    if temporal:
        out.password_temporal, out.password_temporal_expira = temporal, u.password_temporal_expira
    return out


@router.get("/usuarios/{usuario_id}/foto")
def foto(usuario_id: int, request: Request, db: Session = Depends(get_db), _=Depends(get_current_user)):
    u = db.get(Usuario, usuario_id)
    if not u or u.foto_tipo is None:
        raise HTTPException(404, "Sin foto")
    contenido = fotos.leer(db, u)
    if not contenido:
        raise HTTPException(404, "Sin foto")
    # El navegador la guarda, pero pregunta cada vez si cambió (ETag): así una foto nueva se ve de inmediato y,
    # si no cambió, solo recibe un 304 sin la imagen
    etag = '"' + hashlib.sha1(contenido).hexdigest()[:16] + '"'
    cab = {"Cache-Control": "private, no-cache", "ETag": etag}
    if etag in (request.headers.get("if-none-match") or ""):
        return Response(status_code=304, headers=cab)
    return Response(contenido, media_type=u.foto_tipo, headers=cab)


@router.get("/usuarios/{usuario_id}", response_model=UsuarioOut)
def obtener(usuario_id: int, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Quien ve empleados (o aprueba los de la sede): cualquiera de sus sedes. Jefe: solo su personal a cargo."""
    u = empleado_visible(db, user, usuario_id)
    out = usuario_out(u)
    if u.grupo is not None:  # su grupo y el turno que tiene hoy según el rol (solo en la ficha: en listas costaría una consulta por persona)
        from ..rotacion import turno_efectivo
        out.grupo_color = u.grupo.color
        t = turno_efectivo(db, u, date.today())
        out.turno_hoy = f"{t.nombre} {t.hora_entrada.strftime('%H:%M')}–{t.hora_salida.strftime('%H:%M')}" if t else None
    return out


@router.post("/usuarios", response_model=UsuarioOut, status_code=201)
def crear(data: UsuarioIn, request: Request, db: Session = Depends(get_db), admin: Usuario = Depends(require_admin),
          alc: Alcance = Depends(alcance)):
    _proteger_superadmin(db, admin, None, data)
    data.sede_id = data.sede_id or alc.defecto
    _validar_sede(db, admin, data.sede_id)
    _validar_jefe(db, data.jefe_id, None, data.sede_id)
    _validar_catalogos(db, data)
    _no_escalar(db, admin, None, data)
    _turno_del_grupo(db, data)
    valores = _limpiar(data)
    u = Usuario(**valores, password_hash=password_inutilizable())
    temporal = None
    if data.password:  # contraseña indicada por el administrador: también es temporal
        u.password_hash, u.debe_cambiar_password = hash_password(data.password), True
    elif puede_usar_password(u):
        temporal = asignar_password_temporal(u)  # 6 dígitos aleatorios; se cambia al primer inicio de sesión
    _aplicar_foto(u, data)
    _ligar_area(db, u)
    db.add(u)
    _commit(db)
    _guardar_sedes_admin(db, admin, u, data.sedes_admin)
    sincronizar_periodos(db, u)
    if data.dias_disponibles is not None:
        try:
            reparto = asignar_dias_disponibles(db, u, data.dias_disponibles)
        except HTTPException:
            db.rollback()
            db.delete(u)  # el saldo indicado no es válido: no se deja el alta a medias
            db.commit()
            raise
        auditar(db, "saldo_inicial", usuario_id=u.id, actor_id=admin.id,
                detalle=", ".join(f"{n}: {d:g} d" for n, d in reparto), request=request)
    auditar(db, "usuario_creado", usuario_id=u.id, actor_id=admin.id, detalle=f"{u.email or u.email_personal or u.numero_empleado} · {u.rol}", request=request)
    db.commit()
    _foto_a_microsoft(db, u, data, admin)
    fotos.tras_cambio(u)
    out = usuario_out(u)
    if temporal:
        out.password_temporal, out.password_temporal_expira = temporal, u.password_temporal_expira
    return out


@router.post("/usuarios/{usuario_id}/password-temporal", response_model=UsuarioOut)
def restablecer_password(usuario_id: int, request: Request, db: Session = Depends(get_db),
                         admin: Usuario = Depends(require_admin)):
    """Genera una nueva contraseña temporal de 6 dígitos (y desbloquea al usuario). Se muestra una sola vez."""
    u = _de_mis_sedes(db, admin, usuario_id)
    if u.rol == ROL_SUPERADMIN and admin.rol != ROL_SUPERADMIN:
        raise HTTPException(403, "Solo un super administrador puede restablecer la contraseña de otro super administrador.")
    if u.id == admin.id:
        raise HTTPException(400, "Para tu propia contraseña usa la opción Contraseña del menú.")
    if _cuenta_superior(admin, u):
        raise HTTPException(403, "No puedes restablecer la contraseña de alguien con permisos que tú no tienes.")
    temporal = asignar_password_temporal(u)
    limpiar_sesiones_de(db, u.id)
    auditar(db, "password_restablecida", usuario_id=u.id, actor_id=admin.id, request=request)
    db.commit()
    out = usuario_out(u)
    out.password_temporal, out.password_temporal_expira = temporal, u.password_temporal_expira
    return out


class RestablecerVariosIn(BaseModel):
    usuario_ids: list[int] = Field(min_length=1, max_length=500)
    password: str | None = Field(None, min_length=6, max_length=128)  # vacía: una temporal aleatoria para cada uno


@router.post("/usuarios/restablecer-passwords")
def restablecer_varios(data: RestablecerVariosIn, request: Request, db: Session = Depends(get_db),
                       admin: Usuario = Depends(require_admin)):
    """Restablece la contraseña de varios empleados: una temporal de 6 dígitos distinta para cada uno, o la misma
    contraseña indicada por el administrador. En ambos casos deben cambiarla al entrar. Se muestran una sola vez."""
    comun = (data.password or "").strip() or None
    if comun and comun != data.password:
        raise HTTPException(422, "La contraseña no debe empezar ni terminar con espacios.")
    resultados, omitidos = [], []
    for uid in dict.fromkeys(data.usuario_ids):
        u = db.get(Usuario, uid)
        if not u or not en_alcance(admin, u.sede_id):
            omitidos.append({"usuario_id": uid, "nombre": None, "motivo": "No encontrado en tus sedes"})
            continue
        motivo = ("Es tu propia cuenta: usa la opción Contraseña del menú" if u.id == admin.id
                  else "Solo un super administrador puede restablecer a otro super administrador"
                  if u.rol == ROL_SUPERADMIN and admin.rol != ROL_SUPERADMIN
                  else "Tiene permisos que tú no tienes" if _cuenta_superior(admin, u)
                  else "Está desactivado" if not u.activo
                  else "Su tipo de usuario entra solo con Microsoft" if not puede_usar_password(u) else None)
        if motivo:
            omitidos.append({"usuario_id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado, "motivo": motivo})
            continue
        if comun:
            u.password_hash, u.debe_cambiar_password = hash_password(comun), True
            u.password_temporal_expira, u.intentos_fallidos, u.bloqueado_hasta = None, 0, None
            valor = None
        else:
            valor = asignar_password_temporal(u)
        limpiar_sesiones_de(db, u.id)
        auditar(db, "password_restablecida", usuario_id=u.id, actor_id=admin.id,
                detalle="restablecimiento masivo" + (" · contraseña común" if comun else ""), request=request)
        resultados.append({"usuario_id": u.id, "nombre": u.nombre, "numero_empleado": u.numero_empleado,
                           "email": u.email, "email_personal": u.email_personal, "password_temporal": valor,
                           "expira": u.password_temporal_expira})
    db.commit()
    return {"restablecidos": resultados, "omitidos": omitidos, "password_comun": bool(comun)}


@router.put("/usuarios/{usuario_id}", response_model=UsuarioOut)
def editar(usuario_id: int, data: UsuarioIn, request: Request, db: Session = Depends(get_db),
           admin: Usuario = Depends(require_admin)):
    u = _de_mis_sedes(db, admin, usuario_id)
    _proteger_superadmin(db, admin, u, data)
    sede_anterior = u.sede_id
    data.sede_id = data.sede_id or u.sede_id
    if data.sede_id != u.sede_id:
        if admin.rol != ROL_SUPERADMIN:
            raise HTTPException(403, "Solo un super administrador puede cambiar a un empleado de sede.")
        _validar_sede(db, admin, data.sede_id)
        # Lo que pertenece a la sede anterior no se lleva a la nueva
        if data.jefe_id and (j := db.get(Usuario, data.jefe_id)) and not puede_aprobar_a(j, data.sede_id):
            data.jefe_id = None
        if data.turno_id and (t := db.get(Turno, data.turno_id)) and t.sede_id != data.sede_id:
            data.turno_id = None
        if data.grupo_id and (g := db.get(Grupo, data.grupo_id)) and g.sede_id != data.sede_id:
            data.grupo_id = None
    _validar_jefe(db, data.jefe_id, u.id, data.sede_id)
    _validar_catalogos(db, data, u)
    _no_escalar(db, admin, u, data)
    if data.password and _cuenta_superior(admin, u):
        raise HTTPException(403, "No puedes cambiar la contraseña de alguien con permisos que tú no tienes.")
    _turno_del_grupo(db, data, u.id)
    estaba_activo = u.activo
    antes = (u.departamento, u.rol, u.sede_id)
    valores = _limpiar(data)
    if not data.microsoft_oid:
        valores.pop("microsoft_oid", None)  # no desvincular por omisión
    for k, v in valores.items():
        setattr(u, k, v)
    # El área se vuelve a calcular solo si cambió su departamento, su tipo o su sede: a quien sacaron de un área no
    # se le regresa sola al corregirle otro dato (p. ej. el teléfono)
    if (u.departamento, u.rol, u.sede_id) != antes:
        _ligar_area(db, u)
    if data.password:  # contraseña indicada por el administrador: se debe cambiar al entrar
        u.password_hash, u.debe_cambiar_password = hash_password(data.password), True
        u.password_temporal_expira = None
    quitada = _aplicar_foto(u, data)
    if estaba_activo and not u.activo:
        u.fecha_baja = date.today()
        limpiar_sesiones_de(db, u.id)
    elif u.activo:
        u.fecha_baja = None
    if u.sede_id != sede_anterior:
        # Su personal a cargo se queda en la sede anterior: deja de reportarle
        for sub in db.scalars(select(Usuario).where(Usuario.jefe_id == u.id, Usuario.sede_id != u.sede_id)):
            sub.jefe_id = None
        anterior = db.get(Sede, sede_anterior) if sede_anterior else None
        auditar(db, "cambio_sede", usuario_id=u.id, actor_id=admin.id,
                detalle=f"{anterior.nombre if anterior else '—'} → {u.sede.nombre if u.sede else db.get(Sede, u.sede_id).nombre}",
                request=request)
    auditar(db, "usuario_editado", usuario_id=u.id, actor_id=admin.id,
            detalle=f"{u.email or u.email_personal or u.numero_empleado} · {u.rol}", request=request)
    _commit(db)
    _foto_a_microsoft(db, u, data, admin)
    fotos.tras_cambio(u, quitada)
    _guardar_sedes_admin(db, admin, u, data.sedes_admin)
    db.refresh(u)
    sincronizar_periodos(db, u)
    if data.dias_disponibles is not None:
        reparto = asignar_dias_disponibles(db, u, data.dias_disponibles)
        auditar(db, "saldo_ajustado", usuario_id=u.id, actor_id=admin.id,
                detalle=", ".join(f"{n}: {d:g} d" for n, d in reparto), request=request)
        db.commit()
    return usuario_out(u)


def _area_de(db: Session, data: UsuarioIn) -> int | None:
    """Área que tendrá (su departamento, si es un área de su sede), para tomar el turno de su área en el grupo."""
    if not data.departamento or not data.sede_id:
        return None
    return db.scalar(select(Subgrupo.id).where(Subgrupo.sede_id == data.sede_id, Subgrupo.nombre == data.departamento))


def _turno_del_grupo(db: Session, data: UsuarioIn, usuario_id: int | None = None) -> None:
    """Si va en un grupo que tiene horario, su turno es el del grupo (no se elige)."""
    if data.rol == ROL_PLANTA and data.grupo_id and (g := db.get(Grupo, data.grupo_id)):
        if tid := rotacion.turno_grupo(db, g, excepto=usuario_id, subgrupo_id=_area_de(db, data)):
            data.turno_id = tid


def _ligar_area(db: Session, u: Usuario) -> None:
    """El departamento de una persona de planta decide su área: si es un área de su sede, entra a ella; si no, sale."""
    sg = None
    if u.rol == ROL_PLANTA and u.departamento and u.sede_id:
        sg = db.scalar(select(Subgrupo).where(Subgrupo.sede_id == u.sede_id, Subgrupo.nombre == u.departamento))
    u.subgrupo_id = sg.id if sg else None


class AsignacionIn(BaseModel):
    """Cambio rápido desde la ficha del empleado: solo los campos que se envían (null quita el valor)."""
    turno_id: int | None = None
    grupo_id: int | None = None
    jefe_id: int | None = None
    tipo_jornada_id: int | None = None
    subgrupo_id: int | None = None  # área; también cambia su departamento
    # Administrativo: jornada de lunes a viernes; operaciones: según el rol de su grupo (como en el alta)
    tipo_empleado_id: int | None = None
    activo: bool | None = None  # True: reactivar (para desactivar está DELETE)


@router.post("/usuarios/{usuario_id}/asignar", response_model=UsuarioOut)
def asignar(usuario_id: int, data: AsignacionIn, request: Request, db: Session = Depends(get_db),
            admin: Usuario = Depends(require_admin)):
    """Turno, grupo, jefe directo o jornada de un empleado, o reactivarlo, sin abrir todo su formulario."""
    u = _de_mis_sedes(db, admin, usuario_id)
    if data.activo:  # reactivar a un super administrador solo lo hace otro super administrador
        _proteger_superadmin(db, admin, u, desactivar=True)
    cambios = []
    campos = data.model_fields_set
    if "turno_id" in campos:
        t = db.get(Turno, data.turno_id) if data.turno_id else None
        if data.turno_id and (not t or t.sede_id != u.sede_id):
            raise HTTPException(422, "El turno seleccionado pertenece a otra sede.")
        if u.grupo and "grupo_id" not in campos and (del_grupo := rotacion.turno_grupo(db, u.grupo, excepto=u.id, subgrupo_id=u.subgrupo_id)) \
                and del_grupo != data.turno_id:
            raise HTTPException(422, f"Su turno lo da su grupo ({u.grupo.nombre}). Cámbialo de grupo o ajusta el rol.")
        u.turno_id = data.turno_id
        cambios.append(f"turno: {t.nombre if t else 'sin turno'}")
    if "grupo_id" in campos:
        g = db.get(Grupo, data.grupo_id) if data.grupo_id else None
        if data.grupo_id and (not g or g.sede_id != u.sede_id):
            raise HTTPException(422, "El grupo seleccionado pertenece a otra sede.")
        if g and u.rol != ROL_PLANTA:
            raise HTTPException(422, "Solo el personal de planta va en un grupo.")
        u.grupo_id = data.grupo_id
        cambios.append(f"grupo: {g.nombre if g else 'sin grupo'}")
        if g and (tid := rotacion.turno_grupo(db, g, excepto=u.id, subgrupo_id=u.subgrupo_id)) and tid != u.turno_id:
            u.turno_id = tid  # toma el horario que tiene el grupo
            cambios.append(f"turno: {db.get(Turno, tid).nombre}")
    if "subgrupo_id" in campos:
        sg = db.get(Subgrupo, data.subgrupo_id) if data.subgrupo_id else None
        if data.subgrupo_id and (not sg or sg.sede_id != u.sede_id):
            raise HTTPException(422, "El área seleccionada pertenece a otra sede.")
        if sg and u.rol != ROL_PLANTA:
            raise HTTPException(422, "Solo el personal de planta va en un área.")
        u.subgrupo_id = sg.id if sg else None
        if sg:
            u.departamento = sg.nombre
        cambios.append(f"área: {sg.nombre if sg else 'sin área'}")
        # Su área en el grupo puede tener su propio rol de turnos
        if u.grupo and (tid := rotacion.turno_grupo(db, u.grupo, excepto=u.id, subgrupo_id=u.subgrupo_id)) and tid != u.turno_id:
            u.turno_id = tid
            cambios.append(f"turno: {db.get(Turno, tid).nombre}")
    if "jefe_id" in campos:
        _validar_jefe(db, data.jefe_id, u.id, u.sede_id)
        u.jefe_id = data.jefe_id
        cambios.append(f"jefe: {db.get(Usuario, data.jefe_id).nombre if data.jefe_id else 'sin jefe'}")
    if data.tipo_empleado_id:
        tipo = db.get(TipoEmpleado, data.tipo_empleado_id)
        if not tipo or tipo.sede_id != u.sede_id or not tipo.activo:
            raise HTTPException(422, "Elige un tipo de empleado activo de su sede.")
        u.tipo_empleado_id = tipo.id
        ciclo = tipo.operativo
        actual = db.get(Turno, u.turno_id) if u.turno_id else None
        # Operaciones (planta): cualquier turno activo; si no tiene, el de su grupo o uno variable.
        # Administrativo: un turno fijo (p. ej. Oficina)
        if not (actual and actual.activo and (ciclo or actual.fijo)):
            tid = rotacion.turno_grupo(db, u.grupo, excepto=u.id, subgrupo_id=u.subgrupo_id) if ciclo and u.grupo else None
            t = db.get(Turno, tid) if tid else db.scalar(
                select(Turno).where(Turno.sede_id == u.sede_id, Turno.activo.is_(True), Turno.fijo.is_(not ciclo))
                .order_by(Turno.id))
            if t is None:
                raise HTTPException(422, f"La sede no tiene un turno {'variable' if ciclo else 'fijo'} para ese tipo de empleado.")
            u.turno_id = t.id
            cambios.append(f"turno: {t.nombre}")
        if not u.tipo_usuario_id and u.rol in (ROL_OFICINA, ROL_PLANTA):
            u.rol = ROL_PLANTA if ciclo else ROL_OFICINA
        if u.rol != ROL_PLANTA:  # grupos y áreas solo son de planta
            u.grupo_id = u.subgrupo_id = None
        cambios.append(f"tipo de empleado: {tipo.nombre}")
    if "tipo_jornada_id" in campos:
        j = db.get(TipoJornada, data.tipo_jornada_id) if data.tipo_jornada_id else None
        if not j or j.sede_id != u.sede_id:
            raise HTTPException(422, "Elige una jornada de su sede.")
        u.tipo_jornada_id = j.id
        cambios.append(f"jornada: {j.nombre}")
    if data.activo and not u.activo:
        u.activo, u.fecha_baja = True, None
        cambios.append("reactivado")
    if cambios:
        auditar(db, "usuario_editado", usuario_id=u.id, actor_id=admin.id, detalle=" · ".join(cambios), request=request)
        _commit(db)
        db.refresh(u)
        if "tipo_jornada_id" in campos or "turno_id" in campos or data.tipo_empleado_id or "reactivado" in cambios                 or any(c.startswith("turno:") for c in cambios):
            sincronizar_periodos(db, u)
    return usuario_out(u)


@router.delete("/usuarios/{usuario_id}", status_code=204)
def desactivar(usuario_id: int, request: Request, db: Session = Depends(get_db), admin: Usuario = Depends(require_admin)):
    u = _de_mis_sedes(db, admin, usuario_id)
    if u.id == admin.id:
        raise HTTPException(400, "No puedes desactivar tu propio usuario")
    _proteger_superadmin(db, admin, u, desactivar=True)
    u.activo, u.fecha_baja = False, date.today()
    limpiar_sesiones_de(db, u.id)  # cierra sus sesiones abiertas
    auditar(db, "usuario_desactivado", usuario_id=u.id, actor_id=admin.id, request=request)
    db.commit()


@router.get("/periodos", response_model=list[PeriodoOut])
def periodos(usuario_id: int | None = None, db: Session = Depends(get_db), user: Usuario = Depends(get_current_user)):
    """Periodos y saldos del usuario actual, de su personal a cargo o de cualquiera (administrador)."""
    destino = empleado_visible(db, user, usuario_id)
    lista = sincronizar_periodos(db, destino)
    return [saldo_periodo(db, p) for p in reversed(lista)]


@router.put("/periodos/{periodo_id}/ajuste", response_model=PeriodoOut)
def ajustar_periodo(periodo_id: int, data: AjustePeriodo, db: Session = Depends(get_db),
                    admin: Usuario = Depends(require_admin)):
    p = db.get(PeriodoVacaciones, periodo_id)
    if not p or not en_alcance(admin, p.usuario.sede_id):
        raise HTTPException(404, "Periodo no encontrado")
    p.ajuste_horas = data.ajuste_horas
    p.nota_ajuste = data.nota_ajuste
    if data.bloque_previo is not None and data.bloque_previo != bool(p.bloque_previo):
        p.bloque_previo = data.bloque_previo
        auditar(db, "periodo_largo_previo", usuario_id=p.usuario_id, actor_id=admin.id,
                detalle=f"periodo {p.numero}: {'ya tomó' if data.bloque_previo else 'sin'} sus días seguidos fuera de SIP-O")
    db.commit()
    return saldo_periodo(db, p)


def _proteger_superadmin(db: Session, actor: Usuario, objetivo: Usuario | None, data: UsuarioIn | None = None,
                         desactivar: bool = False):
    """Solo un super administrador crea super administradores o cambia su acceso; siempre debe quedar uno activo.

    GH sí puede editar los datos laborales y de vacaciones de un super administrador de su sede (fecha de ingreso,
    jefe, turno, días disponibles…), pero no su tipo de usuario, correos, contraseña, cuenta de Microsoft ni si está activo.
    """
    toca_super = (objetivo is not None and objetivo.rol == ROL_SUPERADMIN) or (data is not None and data.rol == ROL_SUPERADMIN)
    if toca_super and actor.rol != ROL_SUPERADMIN:
        if objetivo is None or objetivo.rol != ROL_SUPERADMIN or data is None or desactivar:
            raise HTTPException(403, "Solo un super administrador puede crear, desactivar o modificar el acceso de otro super administrador.")
        mismo = lambda a, b: (a or "").strip().lower() == (b or "").strip().lower()  # noqa: E731
        protegidos = [nombre for nombre, cambia in (
            ("el tipo de usuario", data.rol != ROL_SUPERADMIN),
            ("si está activo", not data.activo),
            ("el correo corporativo", not mismo(data.email, objetivo.email)),
            ("el correo personal", not mismo(data.email_personal, objetivo.email_personal)),
            ("la contraseña", bool(data.password)),
            ("la cuenta de Microsoft", bool(data.microsoft_oid) and data.microsoft_oid != objetivo.microsoft_oid),
        ) if cambia]
        if protegidos:
            raise HTTPException(403, f"Solo un super administrador puede cambiar {', '.join(protegidos)} de un super administrador.")
        return
    if objetivo is not None and objetivo.rol == ROL_SUPERADMIN and objetivo.activo:
        pierde = desactivar or (data is not None and (data.rol != ROL_SUPERADMIN or not data.activo))
        if pierde:
            otros = db.scalar(select(func.count(Usuario.id)).where(
                Usuario.rol == ROL_SUPERADMIN, Usuario.activo.is_(True), Usuario.id != objetivo.id)) or 0
            if otros == 0:
                raise HTTPException(400, "Debe existir al menos un super administrador activo.")


def _funciones_del_tipo(db: Session, rol: str | None, tipo_usuario_id: int | None) -> set[str]:
    """Funciones que tendría una persona con ese rol / tipo de usuario (sin sus casillas personales)."""
    if rol == ROL_SUPERADMIN:
        return set(accesos.DEL_SUPERADMIN)
    tipo = db.get(TipoUsuario, tipo_usuario_id) if tipo_usuario_id else db.scalar(select(TipoUsuario).where(TipoUsuario.clave == rol, TipoUsuario.sistema.is_(True)))
    return accesos.leer(tipo.permisos) if tipo is not None else set(accesos.PERMISOS_INICIALES.get(rol, set()))


def _cuenta_superior(actor: Usuario, objetivo: Usuario) -> bool:
    """¿El empleado tiene funciones que quien lo edita no tiene? Entonces no se le puede poner contraseña (así un tipo
    de usuario con «Editar empleados» no puede tomar la cuenta de alguien de GH). La información clínica no cuenta."""
    return actor.rol != ROL_SUPERADMIN and bool(accesos.permisos(objetivo) - accesos.permisos(actor) - accesos.CLINICAS)


def _no_escalar(db: Session, actor: Usuario, objetivo: Usuario | None, data: UsuarioIn):
    """Quien da de alta o edita empleados no puede asignar un tipo de usuario con funciones que él no tiene (así,
    dar «Editar empleados» a un tipo no permite volverse GH). La información clínica no cuenta: depende de la casilla
    personal y GH siempre ha podido dar de alta al médico de planta."""
    if actor.rol == ROL_SUPERADMIN:
        return
    if objetivo is not None and (objetivo.rol, objetivo.tipo_usuario_id) == (data.rol, data.tipo_usuario_id):
        return  # no cambia su tipo de usuario
    extra = _funciones_del_tipo(db, data.rol, data.tipo_usuario_id) - accesos.permisos(actor) - accesos.CLINICAS
    if extra:
        raise HTTPException(403, "No puedes asignar un tipo de usuario con permisos que tú no tienes.")


def _validar_jefe(db: Session, jefe_id: int | None, usuario_id: int | None, sede_id: int | None):
    if not jefe_id:
        return
    if jefe_id == usuario_id:
        raise HTTPException(400, "Un empleado no puede ser su propio jefe")
    jefe = db.get(Usuario, jefe_id)
    if not jefe or not puede_aprobar(jefe):
        raise HTTPException(400, "El jefe seleccionado debe estar activo y marcado como jefe")
    if not puede_aprobar_a(jefe, sede_id):
        raise HTTPException(400, "El jefe debe pertenecer a la misma sede que el empleado.")


def _validar_sede(db: Session, admin: Usuario, sede_id: int | None):
    sede = db.get(Sede, sede_id) if sede_id else None
    if sede is None:
        raise HTTPException(422, "Selecciona la sede del empleado.")
    if not en_alcance(admin, sede.id):
        raise HTTPException(403, "No puedes registrar empleados en esa sede.")
    if not sede.activa:
        raise HTTPException(422, f"La sede {sede.nombre} está inactiva.")


def _validar_catalogos(db: Session, data: UsuarioIn, actual: Usuario | None = None):
    """El turno, el grupo y la jornada deben ser de la sede del empleado."""
    # Tipo de usuario creado por GH: la persona se comporta como el tipo del sistema en el que se basa
    if data.tipo_usuario_id:
        tipo = db.get(TipoUsuario, data.tipo_usuario_id)
        if not tipo or tipo.sistema:
            data.tipo_usuario_id = None
        else:
            data.rol = tipo.base
    if data.tipo_jornada_id and (j := db.get(TipoJornada, data.tipo_jornada_id)) and j.sede_id != data.sede_id:
        data.tipo_jornada_id = None
    if not data.tipo_jornada_id:
        data.tipo_jornada_id = jornada_por_defecto(db, data.sede_id, data.rol)
    if data.turno_id and (t := db.get(Turno, data.turno_id)) and t.sede_id != data.sede_id:
        raise HTTPException(422, "El turno seleccionado pertenece a otra sede.")
    if data.tipo_empleado_id and (te := db.get(TipoEmpleado, data.tipo_empleado_id)) and te.sede_id != data.sede_id:
        data.tipo_empleado_id = None
    if not data.tipo_empleado_id and actual and actual.tipo_empleado_id and actual.sede_id == data.sede_id:
        data.tipo_empleado_id = actual.tipo_empleado_id  # al editar sin indicarlo se conserva
    if not data.tipo_empleado_id and data.rol in (ROL_OFICINA, ROL_PLANTA) and (sede := db.get(Sede, data.sede_id)):
        crear_tipos_empleado(db, sede)
        clave = "operaciones" if data.rol == ROL_PLANTA else "administrativo"
        data.tipo_empleado_id = next((x.id for x in sede.tipos_empleado if x.clave == clave), None)
    if data.grupo_id and (g := db.get(Grupo, data.grupo_id)) and g.sede_id != data.sede_id:
        raise HTTPException(422, "El grupo seleccionado pertenece a otra sede.")


def _de_mis_sedes(db: Session, admin: Usuario, usuario_id: int) -> Usuario:
    u = db.get(Usuario, usuario_id)
    if not u or not en_alcance(admin, u.sede_id):
        raise HTTPException(404, "Usuario no encontrado")
    return u


def _guardar_sedes_admin(db: Session, actor: Usuario, u: Usuario, sedes: list[int] | None):
    """Sedes adicionales que gestiona una Gerencia GH (solo lo define un super administrador)."""
    if actor.rol != ROL_SUPERADMIN:
        return
    if sedes is None:
        if u.rol == ROL_GERENCIA_GH:
            return
        sedes = []  # dejó de ser Gerencia GH: ya no gestiona otras sedes
    nuevas = {s for s in sedes if s != u.sede_id and db.get(Sede, s)} if u.rol == ROL_GERENCIA_GH else set()
    actuales = {a.sede_id: a for a in db.scalars(select(AdminSede).where(AdminSede.usuario_id == u.id))}
    for sid, fila in actuales.items():
        if sid not in nuevas:
            db.delete(fila)
    for sid in nuevas - set(actuales):
        db.add(AdminSede(usuario_id=u.id, sede_id=sid))
    db.commit()


def _foto_a_microsoft(db: Session, u: Usuario, data: UsuarioIn, actor: Usuario):
    """Si la foto la cambió alguien en SIP-O (no es la que se trajo de Microsoft), también va a su perfil de Microsoft.
    Se toman los bytes antes de que la foto se mueva a SharePoint."""
    if data.foto and data.foto_a_microsoft and u.foto and u.foto_tipo:
        fotos.enviar_a_microsoft(db, u, bytes(u.foto), u.foto_tipo, actor.id)


def _aplicar_foto(u: Usuario, data: UsuarioIn):
    """La foto nueva se guarda primero en la base; tras guardar al empleado se sube a SharePoint (fotos.tras_cambio).
    Devuelve el archivo de SharePoint de la foto quitada, para enviarlo a la papelera después de guardar."""
    if data.quitar_foto:
        return fotos.quitar(u)
    if data.foto:
        cabecera, contenido = data.foto.split(",", 1)
        u.foto = base64.b64decode(contenido)
        u.foto_tipo = cabecera[5:].split(";")[0]
    return None


def _limpiar(data: UsuarioIn) -> dict:
    valores = data.model_dump(exclude={"password", "foto", "quitar_foto", "foto_a_microsoft", "dias_disponibles", "sedes_admin"})
    corporativo = (valores.get("email") or "").strip().lower() or None
    personal = (valores.get("email_personal") or "").strip().lower() or None
    # El correo corporativo es opcional para cualquier tipo de usuario (p. ej. supervisores de planta lo tienen);
    # sin correo entran con su nómina y contraseña
    for etiqueta, valor in (("corporativo", corporativo), ("personal", personal)):
        if valor and not EMAIL.match(valor):
            raise HTTPException(422, f"El correo {etiqueta} no es válido.")
    if corporativo and personal and corporativo == personal:
        raise HTTPException(422, "El correo personal debe ser distinto del corporativo.")
    valores["email"], valores["email_personal"] = corporativo, personal
    valores["microsoft_oid"] = (valores.get("microsoft_oid") or "").strip() or None
    for k in ("direccion", "telefono", "contacto_nombre", "contacto_telefono"):
        valores[k] = (valores.get(k) or "").strip() or None
    for etiqueta, k in (("teléfono", "telefono"), ("número de contacto", "contacto_telefono")):
        if valores[k] and not TELEFONO.match(valores[k]):
            raise HTTPException(422, f"El {etiqueta} no es válido: usa solo números, espacios, guiones, paréntesis o +.")
    if data.rol == "medico":
        valores["puede_consultas"] = False  # el médico ya registra consultas por su rol
    if data.rol != ROL_PLANTA:  # grupos y turnos solo aplican a planta
        valores["grupo_id"] = None
    return valores


def _commit(db: Session):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Ya existe un usuario con ese correo (corporativo o personal), número de nómina o cuenta de Microsoft")


def _no_existe():
    raise HTTPException(404, "Usuario no encontrado")
