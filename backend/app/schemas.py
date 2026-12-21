from datetime import date, datetime, time
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .departamentos import catalogo as catalogo_departamentos, normalizar as normalizar_departamento


def _departamento_valido(v: str | None) -> str | None:
    """Acepta solo departamentos del catálogo (corrige mayúsculas, acentos y nombres anteriores)."""
    if v is None or not v.strip():
        return None
    d = normalizar_departamento(v)
    if d is None:
        raise ValueError(f"no es válido; elige uno de: {', '.join(catalogo_departamentos())}")
    return d

Rol = Literal["superadmin", "gerencia_gh", "admin", "administrador", "oficina", "planta", "medico", "caseta"]
TipoPermiso = Literal["llegada_tarde", "salida_temprana", "salida_intermedia", "consulta_medica", "home_office"]
TipoNomina = Literal["con_goce", "sin_goce", "reposicion"]
Firma = Annotated[str, Field(max_length=400_000, pattern=r"^data:image/png;base64,[A-Za-z0-9+/=]+$")]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Auth ----------
class LoginIn(BaseModel):
    """Se puede entrar con el correo o con el número de nómina (`usuario`)."""
    usuario: str | None = None
    email: str | None = None  # compatibilidad: antes solo se aceptaba el correo
    password: str


class CambioPassword(BaseModel):
    actual: str
    nueva: str = Field(min_length=8, max_length=128)

    @field_validator("nueva")
    @classmethod
    def _segura(cls, v: str) -> str:
        if not any(c.isalpha() for c in v) or not any(c.isdigit() for c in v):
            raise ValueError("La contraseña debe tener al menos 8 caracteres e incluir letras y números")
        return v


# ---------- Turnos / Grupos ----------
class TurnoDiaIO(ORM):
    dia: int = Field(ge=0, le=6)  # 0 = lunes ... 6 = domingo
    hora_entrada: time
    hora_salida: time


class HorarioEspecialIO(ORM):
    id: int | None = None
    nombre: str = Field(min_length=2, max_length=80)
    fecha_inicio: date
    fecha_fin: date | None = None
    dias: list[int] = [4]
    cada_semanas: int = Field(1, ge=1, le=8)
    hora_entrada: time
    hora_salida: time
    activo: bool = True

    @field_validator("dias", mode="before")
    @classmethod
    def _dias(cls, v):
        if isinstance(v, str):
            return [int(x) for x in v.split(",") if x.strip().isdigit()]
        return v


class TurnoIn(BaseModel):
    nombre: str
    hora_entrada: time
    hora_salida: time
    horas_jornada: int = Field(12, ge=1, le=24)
    descripcion: str | None = None
    activo: bool = True
    en_rol: bool = True                         # se asigna a los grupos en Rol de turnos
    fijo: bool = False                          # mismos días cada semana (Oficina) o variable (producción)
    dias_fijos: list[int] = []                  # días que trabaja un turno fijo (0 = lunes)
    horas_semana: float | None = Field(None, gt=0, le=168)  # fijo: horas por semana; variable: mínimo por semana
    # Reglas de vacaciones de quien tiene este turno
    bloque_minimo: int = Field(6, ge=1, le=30)           # días seguidos que se toman al menos una vez por periodo
    descuento: Literal["horas", "dias"] | None = None    # cómo se lleva el saldo; None = como la sede
    por_horas: bool = False                              # se pueden pedir horas sueltas
    minimo_horas: int = Field(1, ge=1, le=24)

    @field_validator("dias_fijos", mode="before")
    @classmethod
    def _dias_fijos(cls, v):
        if isinstance(v, str):
            return [int(x) for x in v.split(",") if x.strip()]
        return v or []
    dias: list[TurnoDiaIO] = []                 # horario distinto por día (opcional)
    especiales: list[HorarioEspecialIO] = []    # p. ej. Short Friday


class TurnoOut(TurnoIn, ORM):
    id: int
    sede_id: int | None = None
    sede_nombre: str | None = None
    resumen: str | None = None
    empleados: int = 0   # activos con este turno (un día de vacaciones les descuenta sus horas)


class GrupoIn(BaseModel):
    nombre: str
    descripcion: str | None = None
    tipo_ciclo: Literal["semanal", "rotativo", "patron"] = "rotativo"
    dias_semana: str = "0,1,2,3,4"
    patron: list[int] = Field(default_factory=list, max_length=84)  # rol por patrón: turno de cada día (0 = descanso)
    dias_trabajo: int = Field(4, ge=1, le=30)
    dias_descanso: int = Field(4, ge=0, le=30)
    fecha_inicio_ciclo: date | None = None
    color: str = "#1976d2"
    activo: bool = True


class JefeGrupoOut(ORM):
    id: int
    nombre: str


class SubgrupoIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=80)


class SubgrupoOut(ORM):
    """Área de la sede con sus jefes y cuántos integrantes tiene de cada grupo."""
    id: int
    nombre: str
    sede_id: int | None = None
    sede_nombre: str | None = None
    jefes: list[JefeGrupoOut] = []
    total_miembros: int = 0
    por_grupo: dict[str, int] = {}   # {"Grupo A": 7, "Sin grupo": 2}
    # Jefes del área dentro de cada grupo: [{grupo_id, grupo, color, empleados, jefes: [{id, nombre}]}]
    jefes_por_grupo: list[dict] = []


class GrupoOut(GrupoIn, ORM):
    turno_hoy_id: int | None = None  # horario que tiene hoy (el turno de quien entra al grupo)
    id: int
    sede_id: int | None = None
    sede_nombre: str | None = None
    total_miembros: int = 0
    areas: list[dict] = []           # cuántos integrantes activos hay de cada área: {subgrupo_id, nombre, total}
    jefes: list[JefeGrupoOut] = []   # cualquiera aprueba a los integrantes sin área y los ve en Mi equipo


class AsignarJefes(BaseModel):
    usuario_ids: list[int]


class AsignarMiembros(BaseModel):
    usuario_ids: list[int]
    turno_id: int | None = None  # opcional: asigna también el turno a todos


# ---------- Usuarios ----------
class UsuarioBase(BaseModel):
    numero_empleado: str
    nombre: str
    sede_id: int | None = None          # por defecto la sede activa del administrador
    tipo_jornada_id: int | None = None  # por defecto la jornada de su sede según su tipo de usuario
    tipo_empleado_id: int | None = None  # por defecto Operaciones si es de planta; si no, Administrativo
    email: str | None = None            # correo corporativo (solo oficinas)
    email_personal: str | None = None
    rol: Rol = "oficina"
    fecha_ingreso: date
    fecha_nacimiento: date | None = None
    puesto: str | None = None
    departamento: str | None = None
    turno_id: int | None = None
    grupo_id: int | None = None
    jefe_id: int | None = None
    es_jefe: bool = False
    puede_consultas: bool = False   # además del médico: puede registrar consultas e incapacidades
    puede_ti: bool = False          # TI: revisa las salidas de equipo de cómputo de su sede
    tipo_usuario_id: int | None = None  # tipo creado por GH; vacío = el del sistema de su rol
    activo: bool = True
    direccion: str | None = Field(None, max_length=255)
    telefono: str | None = Field(None, max_length=30)
    contacto_nombre: str | None = Field(None, max_length=150)     # contacto de emergencia
    contacto_telefono: str | None = Field(None, max_length=30)


class UsuarioIn(UsuarioBase):
    @field_validator("numero_empleado", "nombre")
    @classmethod
    def _sin_vacios(cls, v: str) -> str:
        v = (v or "").strip()
        if not v:
            raise ValueError("es obligatorio")
        return v

    @field_validator("departamento")
    @classmethod
    def _depto(cls, v: str | None) -> str | None:
        return _departamento_valido(v)

    # Opcional: sin contraseña el usuario solo podrá entrar con Microsoft
    password: str | None = Field(None, min_length=6)
    microsoft_oid: str | None = Field(None, max_length=64)
    foto: Annotated[str, Field(max_length=700_000, pattern=r"^data:image/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$")] | None = None
    quitar_foto: bool = False
    foto_a_microsoft: bool = False  # la foto la cambió alguien en SIP-O (no viene de Microsoft)
    # Opcional: días de vacaciones disponibles hoy. Se llenan primero en el periodo actual (hasta sus días de ley)
    # y el resto en el periodo anterior.
    dias_disponibles: float | None = Field(None, ge=0, le=400)
    # Solo super administrador: sedes adicionales que administra un administrador
    sedes_admin: list[int] | None = None


class UsuarioOut(UsuarioBase, ORM):
    id: int
    sede_nombre: str | None = None
    sedes_admin: list[int] = []
    tipo_jornada_nombre: str | None = None
    tipo_usuario_nombre: str | None = None
    tipo_empleado: str | None = None      # clave de su tipo de empleado (operaciones, administrativo u otro)
    tipo_empleado_id: int | None = None
    tipo_empleado_nombre: str | None = None
    saldo_en_horas: bool = False          # política de horas activa: ve horas disponibles en lugar de días
    fecha_baja: date | None = None
    # Saldo de vacaciones (solo en la lista de empleados); si está inactivo, el que le quedó al darse de baja
    saldo_dias: float | None = None
    saldo_horas: float | None = None      # el mismo saldo en horas (para quien lo ve en horas)
    saldo_detalle: str | None = None
    dias_por_vencer: float | None = None
    horas_por_vencer: float | None = None
    fecha_por_vencer: date | None = None
    turno_nombre: str | None = None
    grupo_nombre: str | None = None
    grupo_color: str | None = None
    turno_hoy: str | None = None          # de planta: el turno que tiene hoy según el rol de su grupo o de su área («Noche 19:00–07:00»)
    jefe_nombre: str | None = None
    jefes_grupo: list[int] = []          # jefes de su área o grupo de planta (también aprueban sus solicitudes)
    jefes_grupo_nombres: list[str] = []
    subgrupo_id: int | None = None       # su área (independiente del grupo; se asigna desde Grupos → Áreas)
    subgrupo_nombre: str | None = None
    antiguedad_anios: int = 0
    total_a_cargo: int = 0
    tiene_foto: bool = False
    foto_v: str | None = None
    microsoft_vinculado: bool = False
    ultimo_acceso: datetime | None = None
    debe_cambiar_password: bool = False
    bloqueado: bool = False
    datos_confirmados: datetime | None = None
    # Solo se llena al crear el usuario o al restablecer su contraseña: se muestra una sola vez
    password_temporal: str | None = None
    password_temporal_expira: datetime | None = None


class MeOut(UsuarioOut):
    """Respuesta de /api/auth/me: solo información segura del usuario autenticado."""
    authenticated: bool = True
    display_name: str
    role: str
    auth_method: str | None = None
    permissions: list[str] = []
    puede_usar_password: bool = True
    sedes: list[dict] = []   # sedes que puede consultar (selector del menú)
    ver_cumpleanos: bool = True       # preferencias del calendario
    ver_aniversarios: bool = True
    debe_confirmar_datos: bool = False      # cada 6 meses: confirmar o actualizar datos personales
    proxima_confirmacion: datetime | None = None


class MisDatosIn(BaseModel):
    """Datos personales que cada usuario puede actualizar (al guardarlos se reinicia el conteo de 6 meses)."""
    email_personal: str | None = Field(None, max_length=150)
    fecha_nacimiento: date | None = None
    telefono: str | None = Field(None, max_length=30)
    direccion: str | None = Field(None, max_length=255)
    contacto_nombre: str | None = Field(None, max_length=150)
    contacto_telefono: str | None = Field(None, max_length=30)


class JefeOut(ORM):
    id: int
    nombre: str
    sede_id: int | None = None
    email: str | None = None
    puesto: str | None
    departamento: str | None
    rol: str


class MiembroEquipoOut(BaseModel):
    usuario: UsuarioOut
    periodo_actual: str | None = None
    vence: date | None = None
    dias_total: float = 0
    dias_tomados: float = 0       # validado
    dias_solicitados: float = 0   # solicitado + borrador
    dias_restantes: float = 0
    dias_restantes_vigentes: float = 0  # suma de todos los periodos vigentes
    # Los mismos saldos en horas (con la política de horas activa se muestran así)
    horas_total: float = 0
    horas_tomados: float = 0
    horas_solicitados: float = 0
    horas_restantes: float = 0
    horas_restantes_vigentes: float = 0
    horas_por_vencer: float = 0
    dias_perdidos: float = 0            # días que perdió por periodos vencidos
    dias_por_vencer: float = 0          # saldo de un periodo anterior que vence pronto
    fecha_por_vencer: date | None = None
    pendientes_por_aprobar: int = 0
    proximas_vacaciones: date | None = None
    de_vacaciones_hoy: bool = False
    # Del año consultado (`anio`): permisos (sin home office) y home office, por aprobar y tomados (días)
    permisos_por_aprobar: int = 0
    permisos_tomados: int = 0
    home_office_por_aprobar: int = 0
    home_office_tomados: int = 0


class EmpleadoMicrosoftOut(BaseModel):
    """Datos de un empleado obtenidos de Microsoft Graph para prellenar el alta."""
    oid: str
    nombre: str | None = None
    email: str
    puesto: str | None = None
    departamento: str | None = None
    numero_empleado: str | None = None
    fecha_ingreso: date | None = None
    cuenta_habilitada: bool = True
    jefe: dict | None = None
    jefe_id: int | None = None          # jefe local que coincide con el manager de Microsoft
    jefe_registrado_id: int | None = None  # el manager existe en SIP-O aunque aún no esté marcado como jefe
    ubicacion: str | None = None        # "Ubicación del trabajo" (officeLocation) de Microsoft
    sede_id: int | None = None          # sede que corresponde a esa ubicación
    sede_nombre: str | None = None
    tiene_reportes: bool = False        # tiene personas a cargo en Microsoft: se sugiere marcarlo como jefe
    foto: str | None = None             # data URL
    ya_registrado_id: int | None = None


class RegistrarJefeIn(BaseModel):
    """Alta (o marcado como jefe) del jefe que Microsoft indica para un empleado."""
    email: str
    sede_id: int | None = None  # el jefe debe ser de la misma sede que el empleado
    numero_empleado: str | None = None  # obligatorio solo si Microsoft no tiene el employeeId


# ---------- Festivos / reglas ----------
class FestivoIn(BaseModel):
    fecha: date
    nombre: str
    aplica_a: Literal["todos", "oficina", "planta"] = "todos"


class FestivoOut(FestivoIn, ORM):
    id: int
    sede_id: int | None = None
    sede_nombre: str | None = None


class ReglaIn(BaseModel):
    anios_desde: int = Field(ge=1)
    anios_hasta: int = Field(ge=1)
    dias: int = Field(ge=1)


class ReglaOut(ReglaIn, ORM):
    id: int


# ---------- Periodos ----------
class PeriodoOut(ORM):
    id: int
    usuario_id: int
    numero: int
    nombre: str
    fecha_inicio: date
    fecha_vencimiento: date
    dias_ley: int
    horas_otorgadas: float
    horas_por_dia: int
    ajuste_horas: float
    nota_ajuste: str | None
    bloque_previo: bool = False
    # saldos (horas)
    horas_total: float = 0
    horas_borrador: float = 0
    horas_solicitado: float = 0
    horas_validado: float = 0
    horas_disponible: float = 0
    # saldos (días según la categoría del empleado)
    dias_total: float = 0
    dias_borrador: float = 0
    dias_solicitado: float = 0
    dias_validado: float = 0
    dias_disponible: float = 0
    # días no usados que se perdieron porque el periodo venció (18 meses)
    horas_perdidas: float = 0
    dias_perdidos: float = 0
    # regla del bloque: al menos una vez por periodo `minimo_dias` días seguidos
    minimo_dias: int = 6
    bloque_cumplido: bool = False
    vigente: bool = True
    futuro: bool = False  # aún no empieza: solo guarda los días que se adelantaron
    saldo_en_horas: bool = False  # le aplica una política de horas activa: su saldo se muestra en horas


class AjustePeriodo(BaseModel):
    ajuste_horas: float
    nota_ajuste: str | None = None
    bloque_previo: bool | None = None   # ya tomó sus días seguidos fuera de SIP-O (None = no cambiar)


# ---------- Vacaciones ----------
class VacacionesIn(BaseModel):
    periodo_id: int | None = None  # None = modo general: primero los días del periodo más antiguo
    fecha_inicio: date
    fecha_fin: date
    comentario: str | None = None
    enviar: bool = False
    aprobador_id: int | None = None  # jefe que aprobará; por defecto el jefe directo
    firma: Firma | None = None       # obligatoria al enviar
    usuario_id: int | None = None  # solo admin: crear a nombre de otro empleado
    horas: float | None = Field(None, gt=0, le=24)  # vacaciones por horas (un solo día)
    cuenta_como_bloque: bool = False  # solo GH: cuenta como el periodo de días seguidos del empleado
    desviacion: Literal["adelanto", "periodo_corto"] | None = None  # excepción: la aprueban su jefe y GH
    aprobador_gh_id: int | None = None  # con excepción: quién de GH la autoriza


class CalculoIn(BaseModel):
    periodo_id: int | None = None  # None = modo general
    fecha_inicio: date
    fecha_fin: date
    usuario_id: int | None = None
    excluir_id: int | None = None
    horas: float | None = Field(None, gt=0, le=24)
    cuenta_como_bloque: bool = False
    desviacion: Literal["adelanto", "periodo_corto"] | None = None


class DiasLaboralesIn(BaseModel):
    fecha_inicio: date
    fecha_fin: date
    usuario_id: int | None = None


class DiaExcluido(BaseModel):
    fecha: date
    motivo: str


class DiasLaboralesOut(BaseModel):
    """Días que se descuentan de un rango (sin depender de un periodo de vacaciones)."""
    dias_habiles: int
    horas: float
    horas_por_dia: int
    fechas: list[date]
    excluidos: list[DiaExcluido]


class TramoPeriodo(BaseModel):
    """Parte de una solicitud en modo general que se descuenta de un periodo."""
    periodo_id: int
    periodo_nombre: str
    fecha_inicio: date
    fecha_fin: date
    dias: int


class CalculoOut(BaseModel):
    dias_habiles: int
    horas: float
    errores: list[str]
    advertencias: list[str]
    fechas: list[date]
    horas_disponible: float
    dias_disponible: float
    minimo_dias: int
    reparto: list[TramoPeriodo] = []  # modo general: de qué periodo sale cada parte
    # Vacaciones por horas según la jornada del empleado
    permite_horas: bool = False
    horas_dia: int = 8
    minimo_horas: int = 1
    horas_sueltas: float = 0  # horas del saldo que no completan un día: siempre se pueden usar por horas
    solo_sueltas: bool = False  # la jornada no permite horas: solo se pueden usar las horas sueltas
    # Con errores: excepciones con las que sí se puede pedir (la autorizan su jefe y GH)
    desviaciones: list[str] = []
    flujo_excepcion: str = ""      # quién autoriza una excepción (p. ej. «Jefe directo → GH que elige el empleado»)
    pide_gh_excepcion: bool = True  # el flujo de excepciones tiene el paso «GH que elige el empleado»


class PasoOut(ORM):
    orden: int
    etiqueta: str
    estado: str
    aprobador_nombre: str | None = None
    decidido_por_nombre: str | None = None
    fecha: datetime | None = None
    comentario: str | None = None
    canal: str | None = None


class VacacionesOut(ORM):
    id: int
    usuario_id: int
    usuario_nombre: str | None = None
    periodo_id: int
    periodo_nombre: str | None = None
    fecha_inicio: date
    fecha_fin: date
    dias_habiles: int
    horas: float
    estado: str
    comentario: str | None
    motivo_rechazo: str | None
    aprobador_id: int | None = None
    aprobador_nombre: str | None = None
    tiene_firma: bool = False
    revisado_por_nombre: str | None = None
    fecha_revision: datetime | None
    creado: datetime | None
    por_horas: bool = False
    planeada: bool = False
    cuenta_como_bloque: bool = False
    desviacion: str | None = None
    aprobador_gh_id: int | None = None
    aprobador_gh_nombre: str | None = None
    aprobado_jefe_nombre: str | None = None
    fecha_aprobado_jefe: datetime | None = None
    falta_gh: bool = False
    cancelacion_solicitada: datetime | None = None   # pidió cancelar una solicitud ya aprobada
    cancelacion_aprobador_id: int | None = None
    cancelacion_aprobador_nombre: str | None = None
    cancelacion_motivo: str | None = None
    pasos: list[PasoOut] = []           # cadena de aprobación (vacía = regla anterior)
    paso_actual: str | None = None


class CancelarIn(BaseModel):
    """Cancelar una solicitud ya aprobada: quién autoriza (vacío = quien la tenía asignada) y por qué."""
    aprobador_id: int | None = None
    motivo: str | None = Field(default=None, max_length=500)


class TipoPermisoIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)
    modalidad: Literal["horas", "dias"] = "horas"
    pide_nomina: bool = True
    limite_cantidad: float | None = Field(None, gt=0, le=2000)
    limite_unidad: Literal["dias", "horas"] = "dias"
    limite_periodo: Literal["mes", "anio"] | None = None
    max_dias_solicitud: int | None = Field(None, ge=1, le=365)
    color: str = Field("#6d4c41", pattern=r"^#[0-9a-fA-F]{6}$")
    activo: bool = True
    flujo_id: int | None = None   # cadena de aprobación; vacío = como la sede


class TipoPermisoOut(TipoPermisoIn, ORM):
    id: int
    clave: str
    base: bool
    en_uso: int = 0
    flujo_nombre: str | None = None
    flujo_proceso: bool = False  # home office: lo aprueba el flujo de su proceso


# ---------- Cadenas de aprobación ----------
class FlujoPasoIn(BaseModel):
    aprobador: Literal["jefe", "jefe_del_jefe", "gh", "gh_elegido", "ti", "usuario"]
    usuario_id: int | None = None
    teams: bool = True
    si_falta: Literal["omitir", "bloquear"] = "omitir"


class FlujoIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)
    activo: bool = True
    pasos: list[FlujoPasoIn] = Field(min_length=1, max_length=8)
    tipos_ids: list[int] | None = None  # tipos de permiso ligados (vacío = ninguno; None = sin cambios)


class FlujoPasoOut(FlujoPasoIn):
    etiqueta: str


class FlujoOut(BaseModel):
    id: int
    nombre: str
    activo: bool
    pasos: list[FlujoPasoOut]
    tipos: list[str] = []       # tipos de permiso que lo usan
    tipos_ids: list[int] = []
    resumen: str = ""
    proceso: str | None = None          # flujo de un proceso: se edita pero no se desactiva ni se borra
    proceso_nombre: str | None = None
    proceso_descripcion: str | None = None


class RechazoIn(BaseModel):
    motivo: str | None = Field(default=None, max_length=500)


class MotivoRechazoIn(BaseModel):
    motivo: str = Field(min_length=1, max_length=500)


# ---------- Permisos ----------
class PermisoIn(BaseModel):
    tipo: str = Field(min_length=2, max_length=30, pattern=r"^[a-z0-9_]+$")
    fecha: date
    fecha_fin: date | None = None       # solo home office
    hora_inicio: time | None = None     # obligatorias salvo en home office
    hora_fin: time | None = None
    motivo: str | None = None
    departamento: str | None = None
    tipo_nomina: TipoNomina | None = None
    firma: Firma | None = None
    enviar: bool = False
    aprobador_id: int | None = None
    usuario_id: int | None = None

    @field_validator("departamento")
    @classmethod
    def _depto(cls, v: str | None) -> str | None:
        return _departamento_valido(v)


class PermisoOut(ORM):
    id: int
    usuario_id: int
    usuario_nombre: str | None = None
    tipo: str
    registrado_por_nombre: str | None = None   # retardo registrado en caseta
    tipo_nombre: str | None = None
    por_dias: bool = False
    fecha: date
    fecha_fin: date | None = None
    dias: int | None = None             # home office: días laborales del rango
    hora_inicio: time
    hora_fin: time
    horas: float
    motivo: str | None
    observaciones: str | None
    departamento: str | None = None
    tipo_nomina: str | None = None
    estado: str
    motivo_rechazo: str | None
    motivo_rechazo_pendiente: bool = False
    aprobador_id: int | None = None
    aprobador_nombre: str | None = None
    tiene_firma: bool = False
    revisado_por_nombre: str | None = None
    fecha_revision: datetime | None
    creado: datetime | None
    aprobado_jefe_nombre: str | None = None
    fecha_aprobado_jefe: datetime | None = None
    falta_gh: bool = False
    pasos: list[PasoOut] = []           # cadena de aprobación (vacía = flujo de la sede)
    paso_actual: str | None = None
    lote: int | None = None
    lote_fechas: list[date] = []  # días del lote (solo en el principal)
    permuta: list[dict] = []      # permuta de día: días a trabajar y a descansar (ver permutas.detalle)
    cancelacion_solicitada: datetime | None = None   # pidió cancelar una solicitud ya aprobada
    cancelacion_aprobador_id: int | None = None
    cancelacion_aprobador_nombre: str | None = None
    cancelacion_motivo: str | None = None


class ValidarPermisoIn(BaseModel):
    observaciones: str | None = None
    # Retardos registrados en caseta: el jefe indica cómo se considera el tiempo en nómina al validar
    tipo_nomina: Literal["con_goce", "sin_goce", "reposicion"] | None = None
    # Permuta de día: hasta cuándo puede descansar los días que van a su saldo (lo pone su jefe)
    vencimiento: date | None = None




# ---------- Consultas médicas ----------
class MedicamentoIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=150)
    dosis: str | None = Field(None, max_length=100)
    frecuencia: str | None = Field(None, max_length=100)
    duracion: str | None = Field(None, max_length=100)


class MedicamentoOut(MedicamentoIn, ORM):
    id: int


class IncapacidadIn(BaseModel):
    fecha_inicio: date
    fecha_fin: date
    tipo: Literal["enfermedad_general", "riesgo_trabajo", "maternidad", "otro"] = "enfermedad_general"
    folio: str | None = Field(None, max_length=40)
    observaciones: str | None = Field(None, max_length=500)


class IncapacidadOut(ORM):
    """Lo que ven el jefe y GH: sin información clínica."""
    id: int
    consulta_id: int
    usuario_id: int
    usuario_nombre: str | None = None
    usuario_numero: str | None = None
    usuario_departamento: str | None = None
    medico_nombre: str | None = None
    aprobador_id: int | None = None
    aprobador_nombre: str | None = None
    fecha_inicio: date
    fecha_fin: date
    dias: int
    tipo: str
    folio: str | None = None
    observaciones: str | None = None
    estado: str
    revisado_por_nombre: str | None = None
    fecha_revision: datetime | None = None
    motivo_rechazo: str | None = None
    creado: datetime | None = None
    fecha_inicio_original: date | None = None   # fechas del servicio médico si el jefe las ajustó
    fecha_fin_original: date | None = None
    dias_original: int | None = None
    nota_revision: str | None = None


class ValidarIncapacidadIn(BaseModel):
    """Al validar, el jefe puede ajustar los días de la incapacidad (con un comentario)."""
    fecha_inicio: date | None = None
    fecha_fin: date | None = None
    comentario: str | None = Field(None, max_length=500)


class ConsultaIn(BaseModel):
    paciente_id: int
    fecha: date
    hora_inicio: time
    hora_fin: time | None = None
    sintomas: str = Field(min_length=3)
    diagnostico: str | None = None
    indicaciones: str | None = None
    resultado: Literal["regresa_labores", "envia_casa", "referido"] = "regresa_labores"
    medicamentos: list[MedicamentoIn] = []
    incapacidad: IncapacidadIn | None = None


class ConsultaResumenOut(ORM):
    """Lo que ven el jefe y el administrador: que hubo consulta, sin información clínica."""
    id: int
    paciente_id: int
    paciente_nombre: str | None = None
    fecha: date
    hora_inicio: time
    hora_fin: time | None
    medico_nombre: str | None = None
    detalle_clinico: bool = False
    incapacidad: IncapacidadOut | None = None


class ConsultaOut(ConsultaResumenOut):
    """Detalle completo: solo el médico y el propio paciente."""
    paciente_numero: str | None = None
    paciente_rol: str | None = None
    paciente_departamento: str | None = None
    sintomas: str | None = None
    diagnostico: str | None = None
    indicaciones: str | None = None
    resultado: str | None = None
    medicamentos: list[MedicamentoOut] = []
    creado: datetime | None = None
    detalle_clinico: bool = True
    reservado: bool = False  # vista de GH / super admin: solo fecha, paciente y medicamento


class PacienteOut(ORM):
    id: int
    numero_empleado: str
    nombre: str
    rol: str
    puesto: str | None
    departamento: str | None
    tiene_foto: bool = False
    sede_nombre: str | None = None
    email: str | None = None
    telefono: str | None = None
    contacto_nombre: str | None = None
    contacto_telefono: str | None = None


# ---------- Sedes ----------
class SedeIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=120)
    ubicacion_microsoft: str | None = Field(None, max_length=200)
    zona_horaria: str = "America/Mexico_City"
    activa: bool = True


class SedeOut(SedeIn, ORM):
    id: int
    empleados: int = 0


# ---------- Política de la sede y tipos de jornada ----------
TipoPermisoSolicitable = Literal["llegada_tarde", "salida_temprana", "salida_intermedia", "home_office"]


class LimiteJornada(BaseModel):
    desde: date
    horas: int = Field(ge=1, le=84)


class PoliticaIn(BaseModel):
    meses_vigencia: int = Field(18, ge=1, le=60)
    equivalencia_horas: bool = True
    dias_anticipacion: int = Field(0, ge=0, le=90)
    # Compatibilidad: si se envían, activan/desactivan los tipos base (la gestión completa está en /tipos-permiso)
    tipos_permiso: list[str] | None = None
    home_office_max_dias: int | None = Field(None, ge=1, le=365)
    modulo_consultas: bool = True
    modulo_cumpleanos: bool = True
    generacion_dias: Literal["aniversario", "calendario", "mensual"] = "aniversario"
    aprobacion_gh_vacaciones: bool = False
    aprobacion_gh_permisos: bool = False
    caseta_qr: bool | None = None  # registro con QR del empleado en caseta; sin enviar, no cambia
    # Tolerancias de caseta (minutos); sin enviar, no cambian
    tol_salida_antes: int | None = Field(None, ge=0, le=240)
    tol_llegada_despues: int | None = Field(None, ge=0, le=240)
    tol_regreso_despues: int | None = Field(None, ge=0, le=240)
    jornada_maxima: list[LimiteJornada] | None = None  # sin enviar, no cambia


class PoliticaHorasIn(BaseModel):
    """Política de conversión por horas de un tipo de empleado."""
    nombre: str = Field(min_length=2, max_length=120)
    activa: bool
    horas_por_dia: int = Field(8, ge=1, le=24)   # cada día de la tabla equivale a N horas
    por_horas: bool = False                      # también se pueden tomar horas sueltas
    minimo_horas: int = Field(1, ge=1, le=24)
    descripcion: str | None = Field(None, max_length=500)


class JornadaIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)
    horas_dia: int = Field(8, ge=1, le=24)
    bloque_minimo: int = Field(6, ge=1, le=30)
    usa_ciclo_grupo: bool = False
    activo: bool = True
    descuento: Literal["horas", "dias"] | None = None  # None = como la sede
    por_horas: bool = False
    minimo_horas: int = Field(1, ge=1, le=24)


class JornadaOut(JornadaIn, ORM):
    id: int
    sede_id: int
    empleados: int = 0
    # Las horas de un día salen del turno de cada quien: [{nombre, horas, empleados}]; `sin_turno` usan horas_dia
    turnos: list[dict] = []
    sin_turno: int = 0
    horas_turno: int | None = None   # las horas que descuenta un día a la mayoría de sus empleados


# ---------- Salida de equipos de cómputo (F-630-03) ----------
class SalidaEquipoIn(BaseModel):
    tipo_equipo: Literal["laptop", "escritorio"] = "laptop"
    marca: str = Field(min_length=1, max_length=80)
    modelo: str = Field(min_length=1, max_length=80)
    serie: str = Field(min_length=2, max_length=80)
    accesorios: str | None = Field(None, max_length=255)
    justificacion: str = Field(min_length=3, max_length=2000)
    fecha_inicio: date
    fecha_fin: date
    detalles: str | None = Field(None, max_length=2000)
    aprobador_id: int | None = None
    usuario_id: int | None = None   # GH puede capturarla a nombre de un empleado
    firma: str | None = Field(None, max_length=400_000)
    enviar: bool = False


class SalidaEquipoOut(ORM):
    id: int
    usuario_id: int
    usuario_nombre: str | None = None
    usuario_numero: str | None = None
    usuario_departamento: str | None = None
    usuario_puesto: str | None = None
    tiene_foto: bool = False
    tipo_equipo: str
    marca: str
    modelo: str
    serie: str
    accesorios: str | None = None
    justificacion: str
    fecha_inicio: date
    fecha_fin: date
    detalles: str | None = None
    estado: str
    aprobador_id: int | None = None
    aprobador_nombre: str | None = None
    revisado_por_nombre: str | None = None
    fecha_revision: datetime | None = None
    motivo_rechazo: str | None = None
    ti_estado: str | None = None
    ti_por_nombre: str | None = None
    ti_fecha: datetime | None = None
    ti_nota: str | None = None
    salida_registrada: datetime | None = None
    salida_por_nombre: str | None = None
    regreso_registrado: datetime | None = None
    regreso_por_nombre: str | None = None
    tiene_firma: bool = False
    tiene_firma_ti: bool = False
    creado: datetime | None = None
    situacion: str = ""            # resumen legible del estado (para listas)
    puede_salir: bool = False      # autorizada por el jefe, sin rechazo de TI y dentro del plazo


class RevisionTIIn(BaseModel):
    nota: str | None = Field(None, max_length=1000)
    firma: str | None = Field(None, max_length=400_000)


class MotivoIn(BaseModel):
    motivo: str = Field(min_length=3, max_length=1000)
