from datetime import date, datetime, time, timedelta

from sqlalchemy import (
    Boolean, Date, DateTime, Float, ForeignKey, Integer, LargeBinary, String, Text, Time, UniqueConstraint, false,
    func, true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .cifrado import TextoCifrado
from .database import Base

# Roles
ROL_ADMIN = "admin"
ROL_ADMINISTRADOR = "administrador"  # solo Ajustes de su sede (grupos, turnos, festivos y configuración)
ROL_OFICINA = "oficina"
ROL_PLANTA = "planta"
ROL_MEDICO = "medico"  # médico de planta: registra consultas; para vacaciones se rige como oficinas
ROL_SUPERADMIN = "superadmin"  # todo lo del administrador + configuración de Microsoft y gestión de super admins
# "admin" se muestra como GH (Gestión Humana): administra solo su sede.
ROL_GERENCIA_GH = "gerencia_gh"  # Gerencia GH: mismos accesos que GH en las sedes que le asigne un super administrador
ROL_CASETA = "caseta"  # vigilancia: ve los permisos validados del día y registra retardos; vacaciones como oficinas
ROL_TI = "ti"  # ya no es un tipo de usuario: TI es la casilla "puede_ti" (los usuarios con este rol se convierten)
ROLES = (ROL_SUPERADMIN, ROL_GERENCIA_GH, ROL_ADMIN, ROL_ADMINISTRADOR, ROL_OFICINA, ROL_PLANTA, ROL_MEDICO, ROL_CASETA)
ROLES_ADMIN = (ROL_ADMIN, ROL_GERENCIA_GH, ROL_SUPERADMIN)


def correo_contacto(usuario) -> str | None:
    """Correo para avisos personales: el corporativo y, si no tiene, el personal."""
    return (usuario.email or usuario.email_personal) if usuario is not None else None


def es_configurador(usuario) -> bool:
    """Puede cambiar los Ajustes de su sede: GH, Gerencia GH, super administrador y Administrador."""
    return usuario is not None and (usuario.rol in ROLES_ADMIN or usuario.rol == ROL_ADMINISTRADOR)


def es_admin(usuario) -> bool:
    """Administrador o super administrador."""
    return usuario is not None and usuario.rol in ROLES_ADMIN


ROLES_SIN_VACACIONES = (ROL_MEDICO, ROL_CASETA)  # solo usan su apartado (servicio médico / caseta)


def solicita_vacaciones(usuario) -> bool:
    """El médico de planta y caseta no piden vacaciones ni permisos en el sistema."""
    return usuario is not None and usuario.rol not in ROLES_SIN_VACACIONES


def es_ti(usuario) -> bool:
    """Usuario con permiso de TI (o super administrador): ve y revisa todas las salidas de equipo de su sede.
    GH sin la casilla de TI solo las ve como jefe, igual que cualquier jefe."""
    return usuario is not None and (bool(getattr(usuario, "puede_ti", False)) or usuario.rol == ROL_SUPERADMIN)


def es_medico(usuario) -> bool:
    """Médico de planta o usuario al que GH le permitió registrar consultas médicas. Solo ellos (y el paciente) ven la
    información clínica; GH y el super administrador ven fecha, paciente y medicamento."""
    return usuario is not None and (usuario.rol == ROL_MEDICO or bool(getattr(usuario, "puede_consultas", False)))

# Estados de solicitudes (vacaciones y permisos)
BORRADOR = "borrador"
SOLICITADO = "solicitado"
VALIDADO = "validado"
RECHAZADO = "rechazado"
CANCELADO = "cancelado"
ESTADOS = (BORRADOR, SOLICITADO, VALIDADO, RECHAZADO, CANCELADO)
ESTADOS_ACTIVOS = (BORRADOR, SOLICITADO, VALIDADO)  # consumen saldo

# Excepciones a las reglas de vacaciones: el empleado las pide y se autorizan hasta que aprueban su jefe y GH
DESVIACION_ADELANTO = "adelanto"          # sin saldo suficiente: los días que faltan salen de su siguiente periodo
DESVIACION_PERIODO_CORTO = "periodo_corto"  # su periodo largo con menos días seguidos que el mínimo
DESVIACIONES = (DESVIACION_ADELANTO, DESVIACION_PERIODO_CORTO)

# Tipos de permiso
PERMISO_LLEGADA_TARDE = "llegada_tarde"
PERMISO_SALIDA_TEMPRANA = "salida_temprana"
PERMISO_SALIDA_INTERMEDIA = "salida_intermedia"
PERMISO_CONSULTA_MEDICA = "consulta_medica"  # histórico: ahora las consultas las registra el médico
TIPO_RETARDO = "llegada_tarde"  # acceso a planta por retardo, registrado en caseta
PERMISO_HOME_OFFICE = "home_office"  # trabajo remoto por días (no es ausencia)
TIPOS_PERMISO = (
    PERMISO_LLEGADA_TARDE, PERMISO_SALIDA_TEMPRANA, PERMISO_SALIDA_INTERMEDIA, PERMISO_CONSULTA_MEDICA,
    PERMISO_HOME_OFFICE,
)

# Permisos que el empleado puede solicitar
TIPOS_PERMISO_SOLICITABLES = (PERMISO_LLEGADA_TARDE, PERMISO_SALIDA_TEMPRANA, PERMISO_SALIDA_INTERMEDIA,
                              PERMISO_HOME_OFFICE)

# Resultado de una consulta médica
RESULTADOS_CONSULTA = ("regresa_labores", "envia_casa", "referido")

# Cómo se considera el tiempo de un permiso en nómina
TIPOS_NOMINA = ("con_goce", "sin_goce", "reposicion")

# Ciclos de grupo
CICLO_SEMANAL = "semanal"     # días fijos de la semana (dias_semana)
CICLO_ROTATIVO = "rotativo"   # N días trabajo x M días descanso desde fecha_inicio_ciclo


ZONA_HORARIA_DEFECTO = "America/Mexico_City"


class TipoUsuario(Base):
    """Tipo de usuario con sus permisos por módulo (Configuración → Tipos de usuario). Los del sistema tienen como
    clave el rol (oficina, planta…); los que crea GH se basan en uno de ellos (`base`), que define su comportamiento."""
    __tablename__ = "tipos_usuario"

    id: Mapped[int] = mapped_column(primary_key=True)
    clave: Mapped[str] = mapped_column(String(40), unique=True)
    nombre: Mapped[str] = mapped_column(String(80), unique=True)
    base: Mapped[str] = mapped_column(String(20))          # rol del sistema en el que se basa
    sistema: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    permisos: Mapped[str] = mapped_column(Text, default="")  # funciones permitidas, separadas por coma
    descripcion: Mapped[str | None] = mapped_column(String(255))


class Departamento(Base):
    """Catálogo de departamentos (común a todas las sedes). Los desactivados ya no se ofrecen en los formularios,
    pero los empleados y permisos que ya lo tienen lo conservan."""
    __tablename__ = "departamentos"

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(120), unique=True)
    activo: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())


class Sede(Base):
    """Sede (ubicación de trabajo). Cada sede tiene su personal, catálogos, festivos, caseta y zona horaria."""
    __tablename__ = "sedes"

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(120), unique=True)
    # "Ubicación del trabajo" (officeLocation) de Microsoft Entra ID con la que se asocia a los empleados
    ubicacion_microsoft: Mapped[str | None] = mapped_column(String(200), unique=True)
    zona_horaria: Mapped[str] = mapped_column(String(60), default=ZONA_HORARIA_DEFECTO)
    activa: Mapped[bool] = mapped_column(Boolean, default=True)
    # Programación de semanas de la sede (la usan todos sus grupos «Por semanas»): días base de cada semana
    # ("0,1,2,3" = lunes a jueves) y, en semanas_programadas, las semanas que son distintas
    dias_semana_base: Mapped[str | None] = mapped_column(String(20))
    semanas_programadas: Mapped[list["SemanaSede"]] = relationship(cascade="all, delete-orphan", lazy="selectin",
                                                                   order_by="SemanaSede.lunes")
    # Políticas de conversión por horas de la sede (una por tipo de empleado)
    politicas_horas: Mapped[list["PoliticaHoras"]] = relationship(cascade="all, delete-orphan", lazy="selectin",
                                                                  order_by="PoliticaHoras.id")
    tipos_empleado: Mapped[list["TipoEmpleado"]] = relationship(cascade="all, delete-orphan", lazy="selectin",
                                                                order_by="TipoEmpleado.id")
    # Avisos a caseta de esta sede (el servidor de correo es común a todas)
    caseta_activo: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    caseta_destinatarios: Mapped[str] = mapped_column(Text, default="")
    caseta_tipos: Mapped[str] = mapped_column(String(200), default="llegada_tarde,salida_temprana,salida_intermedia")
    # Correo con el que la sede envía sus avisos (la configura su GH). Vacío = usa la configuración general.
    correo_metodo: Mapped[str | None] = mapped_column(String(10))          # smtp | graph
    correo_remitente: Mapped[str | None] = mapped_column(String(200))
    correo_remitente_nombre: Mapped[str | None] = mapped_column(String(200))
    smtp_host: Mapped[str | None] = mapped_column(String(200))
    smtp_puerto: Mapped[int | None] = mapped_column(Integer)
    smtp_seguridad: Mapped[str | None] = mapped_column(String(12))
    smtp_usuario: Mapped[str | None] = mapped_column(String(200))
    smtp_password: Mapped[str | None] = mapped_column(Text)  # cifrada
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    # ---- Política de vacaciones y permisos de la sede (la configura su GH) ----
    meses_vigencia: Mapped[int] = mapped_column(Integer, default=18, server_default="18")  # luego se pierden los días
    # True: se otorgan las horas de la tabla × 8 h y cada jornada las consume según sus horas (México);
    # False: cada día de la tabla es un día de la jornada del empleado (p. ej. 15 días hábiles para todos)
    equivalencia_horas: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    dias_anticipacion: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # para pedir vacaciones
    tipos_permiso: Mapped[str] = mapped_column(
        String(200), default="llegada_tarde,salida_temprana,salida_intermedia,home_office",
        server_default="llegada_tarde,salida_temprana,salida_intermedia,home_office")
    home_office_max_dias: Mapped[int] = mapped_column(Integer, default=31, server_default="31")
    modulo_consultas: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    modulo_cumpleanos: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    # Cuándo se generan los días: aniversario (al cumplir cada año), calendario (cada 1 de enero, el primero
    # proporcional a lo trabajado en el año de ingreso) o mensual (se acumulan mes a mes durante el año de servicio)
    generacion_dias: Mapped[str] = mapped_column(String(12), default="aniversario", server_default="aniversario")
    # Aprobación en dos niveles: primero el jefe y después GH
    aprobacion_gh_vacaciones: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    aprobacion_gh_permisos: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Tolerancias de caseta al escanear el QR (minutos): salir antes de la hora autorizada, entrar después de la
    # hora autorizada en una llegada tarde y regresar después de la hora autorizada en una salida durante la jornada
    # Registro de entradas y salidas con el QR del empleado. Apagado: caseta registra el uso del permiso con un clic
    caseta_qr: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    tol_salida_antes: Mapped[int] = mapped_column(Integer, default=15, server_default="15")
    tol_llegada_despues: Mapped[int] = mapped_column(Integer, default=15, server_default="15")
    tol_regreso_despues: Mapped[int] = mapped_column(Integer, default=15, server_default="15")
    # Jornada máxima semanal y desde cuándo rige cada una ("2000-01-01:48;2027-01-01:46"); vacío = la de la ley
    jornada_maxima: Mapped[str | None] = mapped_column(String(300))


class TipoJornada(Base):
    """Tipo de jornada de una sede: horas por día, bloque mínimo de vacaciones y cómo se cuentan los días hábiles."""
    __tablename__ = "tipos_jornada"
    __table_args__ = (UniqueConstraint("sede_id", "nombre", name="uq_jornadas_sede_nombre"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))
    horas_dia: Mapped[int] = mapped_column(Integer, default=8)
    bloque_minimo: Mapped[int] = mapped_column(Integer, default=6)  # días seguidos que se toman al menos una vez
    # False: lunes a viernes; True: según el ciclo del grupo del empleado (p. ej. 4×4)
    usa_ciclo_grupo: Mapped[bool] = mapped_column(Boolean, default=False)
    # Cómo se lleva el saldo: "horas" (tabla × 8 h y cada día descuenta las horas de la jornada), "dias" (cada día de
    # la tabla es un día de esta jornada) o vacío = lo que diga la política de la sede
    descuento: Mapped[str | None] = mapped_column(String(10))
    # Vacaciones por horas (p. ej. 4 h de una jornada de 12 h), con un mínimo de horas por solicitud
    por_horas: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    minimo_horas: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    activo: Mapped[bool] = mapped_column(Boolean, default=True)


TIPOS_EMPLEADO = {"operaciones": "Operaciones", "administrativo": "Administrativo"}


class TipoEmpleado(Base):
    """Tipo de empleado de una sede (catálogo). Administrativo y Operaciones vienen de base; GH puede crear más.
    Cada uno tiene su política de conversión por horas (politicas_horas.tipo_empleado = clave)."""
    __tablename__ = "tipos_empleado"
    __table_args__ = (UniqueConstraint("sede_id", "clave", name="uq_tipos_empleado_sede_clave"),
                      UniqueConstraint("sede_id", "nombre", name="uq_tipos_empleado_sede_nombre"))

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    clave: Mapped[str] = mapped_column(String(40))
    nombre: Mapped[str] = mapped_column(String(80))
    descripcion: Mapped[str | None] = mapped_column(String(255))
    # Operativo: personal de planta (va en grupos y su turno y días se asignan en Rol de turnos)
    operativo: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    activo: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())

    @property
    def base(self) -> bool:
        return self.clave in TIPOS_EMPLEADO


class PoliticaHoras(Base):
    """Política de conversión por horas de una sede para un tipo de empleado.

    Activa: los días de la tabla se convierten a horas (días × `horas_por_dia`) y cada día de descanso descuenta
    las horas de la jornada del empleado; el empleado ve su saldo en horas. Inactiva: cada día de la tabla es un
    día de su jornada (como lo marca el Art. 76 LFT) y ve su saldo en días."""
    __tablename__ = "politicas_horas"
    __table_args__ = (UniqueConstraint("sede_id", "tipo_empleado", name="uq_politicas_horas_sede_tipo"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    tipo_empleado: Mapped[str] = mapped_column(String(20))  # operaciones | administrativo
    nombre: Mapped[str] = mapped_column(String(120))
    activa: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    horas_por_dia: Mapped[int] = mapped_column(Integer, default=8, server_default="8")  # 1 día de la tabla = N h
    # Cómo se toman: por jornada completa o también por horas sueltas (con un mínimo por solicitud)
    por_horas: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    minimo_horas: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    descripcion: Mapped[str | None] = mapped_column(Text)
    actualizado: Mapped[datetime | None] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())


class AdminSede(Base):
    """Sedes adicionales que puede administrar un administrador (además de la suya)."""
    __tablename__ = "admin_sedes"

    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), primary_key=True)


class Turno(Base):
    __tablename__ = "turnos"
    __table_args__ = (UniqueConstraint("sede_id", "nombre", name="uq_turnos_sede_nombre"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))
    hora_entrada: Mapped[time] = mapped_column(Time)
    hora_salida: Mapped[time] = mapped_column(Time)
    horas_jornada: Mapped[int] = mapped_column(Integer, default=12)
    descripcion: Mapped[str | None] = mapped_column(String(255))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    # Se puede asignar a los grupos en Rol de turnos (Oficina no)
    en_rol: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    # Fijo: trabaja los mismos días cada semana (p. ej. Oficina) y tiene horas por semana.
    # Variable (producción): días y horario según el rol; horas_semana es el mínimo por semana.
    fijo: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    dias_fijos: Mapped[str | None] = mapped_column(String(20))     # "0,1,2,3,4" (0 = lunes)
    horas_semana: Mapped[float | None] = mapped_column(Float)
    # Reglas de vacaciones (antes en el tipo de jornada): bloque obligatorio, cómo se lleva el saldo y horas sueltas
    bloque_minimo: Mapped[int] = mapped_column(Integer, default=6, server_default="6")
    descuento: Mapped[str | None] = mapped_column(String(10))   # horas | dias | None = lo que diga la sede
    por_horas: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    minimo_horas: Mapped[int] = mapped_column(Integer, default=1, server_default="1")

    sede: Mapped[Sede | None] = relationship()
    # Horario distinto por día de la semana (si no hay, aplica el horario general)
    dias: Mapped[list["TurnoDia"]] = relationship(cascade="all, delete-orphan", order_by="TurnoDia.dia")
    # Horarios especiales por temporada o semanas alternas (p. ej. "Short Friday"); tienen prioridad
    especiales: Mapped[list["HorarioEspecial"]] = relationship(cascade="all, delete-orphan",
                                                                order_by="HorarioEspecial.fecha_inicio")

    @property
    def sede_nombre(self) -> str | None:
        return self.sede.nombre if self.sede else None


class TurnoDia(Base):
    """Horario de un turno para un día de la semana (0 = lunes ... 6 = domingo)."""
    __tablename__ = "turnos_dias"
    __table_args__ = (UniqueConstraint("turno_id", "dia", name="uq_turnos_dias"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    turno_id: Mapped[int] = mapped_column(ForeignKey("turnos.id", ondelete="CASCADE"), index=True)
    dia: Mapped[int] = mapped_column(Integer)
    hora_entrada: Mapped[time] = mapped_column(Time)
    hora_salida: Mapped[time] = mapped_column(Time)


class HorarioEspecial(Base):
    """Horario que reemplaza al normal en ciertos días de un rango de fechas, opcionalmente cada N semanas
    (p. ej. "Short Friday": viernes de 8:30 a 15:00 cada 2 semanas durante el verano)."""
    __tablename__ = "horarios_especiales"

    id: Mapped[int] = mapped_column(primary_key=True)
    turno_id: Mapped[int] = mapped_column(ForeignKey("turnos.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))
    fecha_inicio: Mapped[date] = mapped_column(Date)
    fecha_fin: Mapped[date | None] = mapped_column(Date)  # vacío = sin fecha de fin
    dias: Mapped[str] = mapped_column(String(20), default="4")  # días de la semana: "4" = viernes
    cada_semanas: Mapped[int] = mapped_column(Integer, default=1)  # 1 = todas las semanas, 2 = una sí y una no
    hora_entrada: Mapped[time] = mapped_column(Time)
    hora_salida: Mapped[time] = mapped_column(Time)
    activo: Mapped[bool] = mapped_column(Boolean, default=True)


class SemanaSede(Base):
    """Días de trabajo de una semana concreta (lunes a domingo) en la sede, programados por GH una sola vez.

    Los toman todos los grupos «Por semanas» de la sede; las semanas sin programar usan los días base."""
    __tablename__ = "semanas_sede"
    __table_args__ = (UniqueConstraint("sede_id", "lunes", name="uq_semana_sede"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    lunes: Mapped[date] = mapped_column(Date)
    dias: Mapped[str] = mapped_column(String(20), default="")   # "0,1,2,3" (0 = lunes); vacío = no se trabaja


class GrupoSemana(Base):
    """Sin uso: la programación por grupo se movió a la sede (SemanaSede). Se conserva la tabla con sus datos."""
    __tablename__ = "grupos_semanas"
    __table_args__ = (UniqueConstraint("grupo_id", "lunes", name="uq_grupo_semana"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id", ondelete="CASCADE"), index=True)
    lunes: Mapped[date] = mapped_column(Date)
    dias: Mapped[str] = mapped_column(String(20), default="")   # "0,1,2,3" (0 = lunes); vacío = no trabaja


class Grupo(Base):
    __tablename__ = "grupos"
    __table_args__ = (UniqueConstraint("sede_id", "nombre", name="uq_grupos_sede_nombre"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))
    descripcion: Mapped[str | None] = mapped_column(String(255))
    tipo_ciclo: Mapped[str] = mapped_column(String(20), default=CICLO_ROTATIVO)
    # semanal: "0,1,2,3" (0 = lunes ... 6 = domingo)
    dias_semana: Mapped[str] = mapped_column(String(20), default="0,1,2,3,4")
    # rotativo
    dias_trabajo: Mapped[int] = mapped_column(Integer, default=4)
    dias_descanso: Mapped[int] = mapped_column(Integer, default=4)
    fecha_inicio_ciclo: Mapped[date | None] = mapped_column(Date)
    # Sin uso (lo reemplazó «Programar semanas del año», tabla grupos_semanas); se conserva la columna en la base
    patron_semanas: Mapped[str | None] = mapped_column(String(200))
    # Rol por patrón (tipo_ciclo "patron"): turno de cada día del ciclo a partir de fecha_inicio_ciclo (un lunes),
    # separado por comas; 0 = descanso. P. ej. 42 días (6 semanas) con Día / Noche / Descanso, como el rol de Tuberías
    patron_turnos: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(9), default="#1976d2")
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    # Rotación de turnos: si participa y con qué turno empieza el primer periodo
    en_rotacion: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    rotacion_turno_inicial_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))
    # Turno fijo: si el grupo no rota, todos sus integrantes quedan siempre en este turno (con o sin rotación activa)
    turno_fijo_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))

    miembros: Mapped[list["Usuario"]] = relationship(back_populates="grupo")
    sede: Mapped[Sede | None] = relationship()

    # Jefes del grupo: cualquiera de ellos ve a los integrantes en Mi equipo y aprueba sus solicitudes
    jefes: Mapped[list["Usuario"]] = relationship(secondary="grupos_jefes", order_by="Usuario.nombre", viewonly=True)
    # Rol de turnos: días que se cambiaron a mano sobre el patrón (necesidades de producción)
    rol_cambios: Mapped[list["RolCambio"]] = relationship(cascade="all, delete-orphan", viewonly=False)
    # Rol de turnos por semana: qué turno y qué días trabaja el grupo cada semana
    rol_semanas: Mapped[list["RolSemana"]] = relationship(cascade="all, delete-orphan", order_by="RolSemana.lunes")
    # Rol de turnos de un área dentro del grupo (p. ej. Accesorios del Grupo A solo de día): manda sobre el del grupo
    rol_areas: Mapped[list["RolSemanaArea"]] = relationship(cascade="all, delete-orphan", order_by="RolSemanaArea.lunes")

    @property
    def sede_nombre(self) -> str | None:
        return self.sede.nombre if self.sede else None

    def cambios_rol(self) -> dict:
        """{fecha: turno_id} de los días cambiados a mano (0 = descanso)."""
        return {c.fecha: c.turno_id or 0 for c in self.rol_cambios}

    def semana_rol(self, fecha: date) -> "RolSemana | None":
        """La asignación de la semana (lunes a domingo) que incluye la fecha."""
        lunes = fecha - timedelta(days=fecha.weekday())
        return next((s for s in self.rol_semanas if s.lunes == lunes), None)

    def semana_area(self, subgrupo_id: int | None, fecha: date) -> "RolSemanaArea | None":
        """La asignación de la semana de un área del grupo (sus integrantes trabajan eso en lugar de lo del grupo)."""
        if not subgrupo_id:
            return None
        lunes = fecha - timedelta(days=fecha.weekday())
        return next((s for s in self.rol_areas if s.lunes == lunes and s.subgrupo_id == subgrupo_id), None)


class RolCambio(Base):
    """Un día del rol por patrón que se cambió a mano: ese día el grupo trabaja otro turno o descansa."""
    __tablename__ = "rol_cambios"
    __table_args__ = (UniqueConstraint("grupo_id", "fecha", name="uq_rol_cambio_grupo_fecha"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id", ondelete="CASCADE"), index=True)
    fecha: Mapped[date] = mapped_column(Date)
    turno_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))  # vacío = descansa


class RolSemana(Base):
    """Rol de turnos: en la semana que empieza en `lunes`, el grupo trabaja `turno_id` los días `dias`."""
    __tablename__ = "rol_semanas"
    __table_args__ = (UniqueConstraint("grupo_id", "lunes", name="uq_rol_semana_grupo_lunes"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id", ondelete="CASCADE"), index=True)
    lunes: Mapped[date] = mapped_column(Date, index=True)
    turno_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))
    dias: Mapped[str] = mapped_column(String(20), default="")  # "0,1,2,3" (0 = lunes)


class RolSemanaArea(Base):
    """Rol de turnos de un área dentro de un grupo: en la semana que empieza en `lunes`, los integrantes del área que son
    del grupo trabajan `turno_id` los días `dias` (en lugar de lo del grupo). Sin fila esa semana, siguen a su grupo."""
    __tablename__ = "rol_semanas_area"
    __table_args__ = (UniqueConstraint("grupo_id", "subgrupo_id", "lunes", name="uq_rol_semana_area"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id", ondelete="CASCADE"), index=True)
    subgrupo_id: Mapped[int] = mapped_column(ForeignKey("subgrupos.id", ondelete="CASCADE"), index=True)
    lunes: Mapped[date] = mapped_column(Date, index=True)
    turno_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))
    dias: Mapped[str] = mapped_column(String(20), default="")  # "0,1,2,3" (0 = lunes)


class GrupoJefe(Base):
    __tablename__ = "grupos_jefes"

    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id", ondelete="CASCADE"), primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True, index=True)


class Subgrupo(Base):
    """Área de la sede (p. ej. Tuberías, Calidad, AMP): es un departamento del catálogo con sus propios jefes.
    Es independiente del grupo: cada persona tiene un grupo (su rol de turnos) y un área. A los integrantes de un área
    los atienden los jefes del área; los jefes del grupo, a quienes no tienen área."""
    __tablename__ = "subgrupos"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    # Antes el área iba dentro de un grupo; ya no se usa (queda vacío)
    grupo_id: Mapped[int | None] = mapped_column(ForeignKey("grupos.id", ondelete="SET NULL"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))

    sede: Mapped[Sede | None] = relationship()
    jefes: Mapped[list["Usuario"]] = relationship(secondary="subgrupos_jefes", order_by="Usuario.nombre", viewonly=True)


class SubgrupoJefe(Base):
    __tablename__ = "subgrupos_jefes"

    subgrupo_id: Mapped[int] = mapped_column(ForeignKey("subgrupos.id", ondelete="CASCADE"), primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True, index=True)


class AreaGrupoJefe(Base):
    """Jefe de un área dentro de un grupo (p. ej. Accesorios del Grupo A): atiende solo a los integrantes del área que
    son de ese grupo. Si la combinación no tiene jefe, los atienden los jefes de toda el área (subgrupos_jefes)."""
    __tablename__ = "areas_grupo_jefes"

    subgrupo_id: Mapped[int] = mapped_column(ForeignKey("subgrupos.id", ondelete="CASCADE"), primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id", ondelete="CASCADE"), primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True, index=True)


class Usuario(Base):
    __tablename__ = "usuarios"

    id: Mapped[int] = mapped_column(primary_key=True)
    numero_empleado: Mapped[str] = mapped_column(String(30), unique=True)
    nombre: Mapped[str] = mapped_column(String(150))
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    tipo_jornada_id: Mapped[int | None] = mapped_column(ForeignKey("tipos_jornada.id", ondelete="SET NULL"))
    tipo_empleado_id: Mapped[int | None] = mapped_column(ForeignKey("tipos_empleado.id", ondelete="SET NULL"))
    # Correo corporativo (solo personal de oficinas: oficina, admin, super admin y médico); planta no tiene
    email: Mapped[str | None] = mapped_column(String(150), unique=True, index=True)
    email_personal: Mapped[str | None] = mapped_column(String(150), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    rol: Mapped[str] = mapped_column(String(20), default=ROL_OFICINA)
    # Tipo de usuario creado por GH (sus permisos); vacío = el tipo del sistema de su rol
    tipo_usuario_id: Mapped[int | None] = mapped_column(ForeignKey("tipos_usuario.id", ondelete="SET NULL"))
    fecha_ingreso: Mapped[date] = mapped_column(Date)
    # Día en que se desactivó: su saldo de vacaciones se queda como estaba ese día (no se le generan más periodos)
    fecha_baja: Mapped[date | None] = mapped_column(Date)
    fecha_nacimiento: Mapped[date | None] = mapped_column(Date)  # en el calendario solo se muestra día y mes
    puesto: Mapped[str | None] = mapped_column(String(120))
    departamento: Mapped[str | None] = mapped_column(String(120))
    turno_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))
    grupo_id: Mapped[int | None] = mapped_column(ForeignKey("grupos.id", ondelete="SET NULL"))
    subgrupo_id: Mapped[int | None] = mapped_column(ForeignKey("subgrupos.id", ondelete="SET NULL"), index=True)  # área
    # Jefe directo (aprobador por defecto) y si este usuario puede aprobar solicitudes de su equipo
    jefe_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    es_jefe: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Además del médico de planta, GH puede permitir a otros usuarios registrar consultas (e incapacidades)
    puede_consultas: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Permiso de TI: revisa (sella o rechaza) las salidas de equipo de cómputo de su sede
    puede_ti: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Preferencias del calendario: ver los cumpleaños y aniversarios de las personas que lo autorizaron
    ver_cumpleanos: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    ver_aniversarios: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    # Datos de contacto
    direccion: Mapped[str | None] = mapped_column(String(255))
    telefono: Mapped[str | None] = mapped_column(String(30))
    contacto_nombre: Mapped[str | None] = mapped_column(String(150))      # contacto de emergencia
    contacto_telefono: Mapped[str | None] = mapped_column(String(30))
    # Vínculo con Microsoft Entra ID y foto de perfil (obtenida de Microsoft Graph)
    microsoft_oid: Mapped[str | None] = mapped_column(String(64), unique=True, index=True)
    foto: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    foto_tipo: Mapped[str | None] = mapped_column(String(40))
    # Con la biblioteca de fotos en SharePoint: "<biblioteca>|<archivo>" y `foto` queda vacía (ver fotos.py)
    foto_ref: Mapped[str | None] = mapped_column(String(300))
    foto_huella: Mapped[str | None] = mapped_column(String(20))
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    actualizado: Mapped[datetime | None] = mapped_column(DateTime, onupdate=func.now())
    ultimo_acceso: Mapped[datetime | None] = mapped_column(DateTime)
    # Última vez que el usuario confirmó o actualizó sus datos personales (cada 6 meses se le vuelve a pedir)
    datos_confirmados: Mapped[datetime | None] = mapped_column(DateTime)
    # Contraseña temporal (6 dígitos) que se debe cambiar en el primer inicio de sesión
    debe_cambiar_password: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    password_temporal_expira: Mapped[datetime | None] = mapped_column(DateTime)
    # Protección contra intentos de adivinar la contraseña
    intentos_fallidos: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    bloqueado_hasta: Mapped[datetime | None] = mapped_column(DateTime)

    turno: Mapped[Turno | None] = relationship()
    grupo: Mapped[Grupo | None] = relationship(back_populates="miembros")
    subgrupo: Mapped["Subgrupo | None"] = relationship()
    sede: Mapped[Sede | None] = relationship()
    tipo_jornada: Mapped[TipoJornada | None] = relationship()
    tipo_de_empleado: Mapped["TipoEmpleado | None"] = relationship()
    tipo_usuario: Mapped["TipoUsuario | None"] = relationship(lazy="joined")
    jefe: Mapped["Usuario | None"] = relationship(remote_side="Usuario.id", foreign_keys=[jefe_id])
    periodos: Mapped[list["PeriodoVacaciones"]] = relationship(
        back_populates="usuario", cascade="all, delete-orphan", order_by="PeriodoVacaciones.numero"
    )


class ReglaAntiguedad(Base):
    """Tabla de días de vacaciones por años de servicio de una sede (editable por su administrador).

    Una sede sin filas propias usa la tabla de la sede principal (México)."""
    __tablename__ = "reglas_antiguedad"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    anios_desde: Mapped[int] = mapped_column(Integer)
    anios_hasta: Mapped[int] = mapped_column(Integer)
    dias: Mapped[int] = mapped_column(Integer)


class Festivo(Base):
    __tablename__ = "festivos"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)  # cada sede tiene sus festivos
    fecha: Mapped[date] = mapped_column(Date, index=True)
    nombre: Mapped[str] = mapped_column(String(120))
    # "todos" | "oficina" | "planta"
    aplica_a: Mapped[str] = mapped_column(String(20), default="todos")

    sede: Mapped[Sede | None] = relationship()

    @property
    def sede_nombre(self) -> str | None:
        return self.sede.nombre if self.sede else None


class PeriodoVacaciones(Base):
    __tablename__ = "periodos_vacaciones"
    __table_args__ = (UniqueConstraint("usuario_id", "numero"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    numero: Mapped[int] = mapped_column(Integer)  # año de servicio
    fecha_inicio: Mapped[date] = mapped_column(Date)
    fecha_vencimiento: Mapped[date] = mapped_column(Date)
    dias_ley: Mapped[int] = mapped_column(Integer)          # días de 8 h según tabla
    horas_otorgadas: Mapped[float] = mapped_column(Float)   # dias_ley * 8
    horas_por_dia: Mapped[int] = mapped_column(Integer)     # 8 oficina / 12 planta
    ajuste_horas: Mapped[float] = mapped_column(Float, default=0)
    nota_ajuste: Mapped[str | None] = mapped_column(String(255))
    # GH marca que en este periodo ya tomó sus días seguidos fuera de SIP-O (p. ej. antes de usarlo): ya no se le exigen
    bloque_previo: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())

    usuario: Mapped[Usuario] = relationship(back_populates="periodos")

    @property
    def nombre(self) -> str:
        return f"Periodo {self.fecha_inicio.year}"


class SolicitudVacaciones(Base):
    __tablename__ = "solicitudes_vacaciones"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    periodo_id: Mapped[int] = mapped_column(ForeignKey("periodos_vacaciones.id", ondelete="CASCADE"))
    fecha_inicio: Mapped[date] = mapped_column(Date)
    fecha_fin: Mapped[date] = mapped_column(Date)
    dias_habiles: Mapped[int] = mapped_column(Integer)
    horas: Mapped[float] = mapped_column(Float)
    por_horas: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # parte de una jornada
    planeada: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())   # la programó GH
    # GH la marca como el periodo de días seguidos del empleado (p. ej. los tomó antes de usar SIP-O): ya no se le
    # exige el bloque mínimo en ese periodo
    cuenta_como_bloque: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Excepción pedida por el empleado (DESVIACIONES): la aprueban su jefe y después GH
    desviacion: Mapped[str | None] = mapped_column(String(20))
    # Quién de GH autoriza la excepción (la elige el empleado al pedirla)
    aprobador_gh_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    estado: Mapped[str] = mapped_column(String(20), default=BORRADOR, index=True)
    comentario: Mapped[str | None] = mapped_column(Text)
    motivo_rechazo: Mapped[str | None] = mapped_column(Text)
    firma: Mapped[str | None] = mapped_column(Text)  # imagen PNG en data URL
    aprobador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    # Dos niveles: el jefe aprueba (queda pendiente de GH) y GH valida
    aprobado_jefe_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_aprobado_jefe: Mapped[datetime | None] = mapped_column(DateTime)
    revisado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_revision: Mapped[datetime | None] = mapped_column(DateTime)
    # Cancelación de una solicitud ya aprobada: el empleado la pide y la autoriza su aprobador (o un sustituto)
    cancelacion_solicitada: Mapped[datetime | None] = mapped_column(DateTime)
    cancelacion_aprobador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    cancelacion_motivo: Mapped[str | None] = mapped_column(Text)
    cancelacion_autorizo_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_cancelacion: Mapped[datetime | None] = mapped_column(DateTime)
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    actualizado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    usuario: Mapped[Usuario] = relationship(foreign_keys=[usuario_id])
    periodo: Mapped[PeriodoVacaciones] = relationship()
    aprobador: Mapped[Usuario | None] = relationship(foreign_keys=[aprobador_id])
    revisado_por: Mapped[Usuario | None] = relationship(foreign_keys=[revisado_por_id])
    aprobado_jefe: Mapped[Usuario | None] = relationship(foreign_keys=[aprobado_jefe_id])
    aprobador_gh: Mapped[Usuario | None] = relationship(foreign_keys=[aprobador_gh_id])
    cancelacion_aprobador: Mapped[Usuario | None] = relationship(foreign_keys=[cancelacion_aprobador_id])
    # Pasos del flujo del proceso (Solicitar vacaciones o Excepciones) copiados al enviarse; vacío = regla anterior
    pasos: Mapped[list["PasoSolicitud"]] = relationship(order_by="PasoSolicitud.orden", cascade="all, delete-orphan",
                                                        back_populates="vacacion")


class TipoPermisoSede(Base):
    """Tipo de permiso de una sede (los 4 base y los que agregue GH), con su límite por mes, año o sin límite."""
    __tablename__ = "tipos_permiso"
    __table_args__ = (UniqueConstraint("sede_id", "clave", name="uq_tipos_permiso_sede_clave"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    clave: Mapped[str] = mapped_column(String(30))
    nombre: Mapped[str] = mapped_column(String(80))
    modalidad: Mapped[str] = mapped_column(String(10), default="horas")  # horas (un día con horario) | dias (rango)
    pide_nomina: Mapped[bool] = mapped_column(Boolean, default=True)    # con goce / sin goce / reposición
    limite_cantidad: Mapped[float | None] = mapped_column(Float)        # vacío = sin límite
    limite_unidad: Mapped[str] = mapped_column(String(10), default="dias")   # dias | horas
    limite_periodo: Mapped[str | None] = mapped_column(String(10))      # mes | anio | vacío = en total
    max_dias_solicitud: Mapped[int | None] = mapped_column(Integer)     # por días: máximo de días naturales por solicitud
    color: Mapped[str] = mapped_column(String(9), default="#6d4c41")
    base: Mapped[bool] = mapped_column(Boolean, default=False)          # los 4 tipos originales: no se borran
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    orden: Mapped[int] = mapped_column(Integer, default=100)
    # Cadena de aprobación del tipo; vacío = como la sede (jefe, o jefe y después GH)
    flujo_id: Mapped[int | None] = mapped_column(ForeignKey("flujos_aprobacion.id", ondelete="SET NULL"))


class Permiso(Base):
    """Permisos de llegada tarde, salida temprana, salida intermedia y consulta con el médico de planta."""
    __tablename__ = "permisos"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    # Permiso de varios días pedido junto: id del permiso principal (el primer día); se aprueba una sola vez
    lote: Mapped[int | None] = mapped_column(Integer, index=True)
    tipo: Mapped[str] = mapped_column(String(30))
    fecha: Mapped[date] = mapped_column(Date, index=True)
    fecha_fin: Mapped[date | None] = mapped_column(Date)  # home office: último día del rango
    hora_inicio: Mapped[time] = mapped_column(Time)
    hora_fin: Mapped[time] = mapped_column(Time)
    horas: Mapped[float] = mapped_column(Float)
    motivo: Mapped[str | None] = mapped_column(Text)
    observaciones: Mapped[str | None] = mapped_column(Text)  # p. ej. notas del médico de planta
    departamento: Mapped[str | None] = mapped_column(String(120))
    tipo_nomina: Mapped[str | None] = mapped_column(String(30))  # cómo se considera el tiempo en nómina
    firma: Mapped[str | None] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(String(20), default=BORRADOR, index=True)
    motivo_rechazo: Mapped[str | None] = mapped_column(Text)
    # Acceso por retardo negado en Teams sin comentario: el jefe debe capturar el motivo en SIP-O
    motivo_rechazo_pendiente: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    aprobador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    # Dos niveles: el jefe aprueba (queda pendiente de GH) y GH valida
    aprobado_jefe_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_aprobado_jefe: Mapped[datetime | None] = mapped_column(DateTime)
    revisado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_revision: Mapped[datetime | None] = mapped_column(DateTime)
    # Retardo registrado por caseta (el empleado no lo solicitó ni lo firmó)
    registrado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    # Cancelación de una solicitud ya aprobada: el empleado la pide y la autoriza su aprobador (o un sustituto)
    cancelacion_solicitada: Mapped[datetime | None] = mapped_column(DateTime)
    cancelacion_aprobador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    cancelacion_motivo: Mapped[str | None] = mapped_column(Text)
    cancelacion_autorizo_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_cancelacion: Mapped[datetime | None] = mapped_column(DateTime)
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    usuario: Mapped[Usuario] = relationship(foreign_keys=[usuario_id])
    registrado_por: Mapped[Usuario | None] = relationship(foreign_keys=[registrado_por_id])
    aprobador: Mapped[Usuario | None] = relationship(foreign_keys=[aprobador_id])
    revisado_por: Mapped[Usuario | None] = relationship(foreign_keys=[revisado_por_id])
    aprobado_jefe: Mapped[Usuario | None] = relationship(foreign_keys=[aprobado_jefe_id])
    cancelacion_aprobador: Mapped[Usuario | None] = relationship(foreign_keys=[cancelacion_aprobador_id])
    # Pasos de la cadena de aprobación copiados al enviarse (vacío = flujo de la sede)
    pasos: Mapped[list["PasoSolicitud"]] = relationship(order_by="PasoSolicitud.orden", cascade="all, delete-orphan",
                                                        back_populates="permiso")


class DispositivoCaseta(Base):
    """Teléfono o tablet de caseta autorizado por GH: en él el personal de caseta de la sede entra tocando su nombre.

    GH lo da de alta y obtiene un código de un solo uso (15 min); al capturarlo en el dispositivo, este recibe una
    cookie de larga duración. Solo se guardan los hashes del código y del token."""
    __tablename__ = "dispositivos_caseta"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))
    token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    codigo_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    codigo_expira: Mapped[datetime | None] = mapped_column(DateTime)
    creado: Mapped[datetime] = mapped_column(DateTime)
    creado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    activado: Mapped[datetime | None] = mapped_column(DateTime)
    ultimo_uso: Mapped[datetime | None] = mapped_column(DateTime)

    sede: Mapped["Sede"] = relationship()


class Sesion(Base):
    """Sesión del navegador. La cookie guarda un token aleatorio; aquí solo su hash SHA-256."""
    __tablename__ = "sesiones"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # sha256(token)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    metodo: Mapped[str] = mapped_column(String(20))  # password | microsoft | dispositivo
    # Sesión abierta tocando el nombre en un dispositivo de caseta autorizado (se cierra si se revoca el dispositivo)
    dispositivo_id: Mapped[int | None] = mapped_column(ForeignKey("dispositivos_caseta.id", ondelete="CASCADE"), index=True)
    csrf: Mapped[str] = mapped_column(String(64))
    creado: Mapped[datetime] = mapped_column(DateTime)
    expira: Mapped[datetime] = mapped_column(DateTime, index=True)
    ultimo_uso: Mapped[datetime] = mapped_column(DateTime)
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(255))

    usuario: Mapped[Usuario] = relationship()


class FlujoOAuth(Base):
    """Estado temporal del inicio de sesión con Microsoft (state, nonce y PKCE), de un solo uso."""
    __tablename__ = "flujos_oauth"

    state: Mapped[str] = mapped_column(String(64), primary_key=True)
    nonce: Mapped[str] = mapped_column(String(64))
    code_verifier: Mapped[str] = mapped_column(String(128))
    siguiente: Mapped[str] = mapped_column(String(255), default="/")
    creado: Mapped[datetime] = mapped_column(DateTime, index=True)


class Auditoria(Base):
    """Bitácora de accesos y cambios relevantes (sin tokens ni secretos)."""
    __tablename__ = "auditoria"

    id: Mapped[int] = mapped_column(primary_key=True)
    fecha: Mapped[datetime] = mapped_column(DateTime, index=True)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    evento: Mapped[str] = mapped_column(String(50), index=True)
    detalle: Mapped[str | None] = mapped_column(Text)
    ip: Mapped[str | None] = mapped_column(String(64))


class Bitacora(Base):
    """Bitácora de cambios hechos por los usuarios (configuración y vacaciones). La llena app/bitacora.py."""
    __tablename__ = "bitacora"

    id: Mapped[int] = mapped_column(primary_key=True)
    fecha: Mapped[datetime] = mapped_column(DateTime, index=True)
    seccion: Mapped[str] = mapped_column(String(20), index=True)   # configuracion | vacaciones
    accion: Mapped[str] = mapped_column(String(20))                # crear | editar | estado | eliminar
    entidad: Mapped[str] = mapped_column(String(60))               # Turno, Festivo, Solicitud de vacaciones...
    entidad_id: Mapped[str | None] = mapped_column(String(40))
    descripcion: Mapped[str] = mapped_column(String(255), default="")
    # Sin llave foránea: la historia se conserva aunque se elimine la sede o el usuario
    sede_id: Mapped[int | None] = mapped_column(Integer, index=True)
    sede_nombre: Mapped[str | None] = mapped_column(String(120))
    actor_id: Mapped[int | None] = mapped_column(Integer, index=True)
    actor_nombre: Mapped[str | None] = mapped_column(String(120))
    ip: Mapped[str | None] = mapped_column(String(64))
    cambios: Mapped[str] = mapped_column(Text, default="[]")       # JSON: [{campo, antes, despues}]


class ListaSharePoint(Base):
    """Lista de SharePoint a la que se envían las solicitudes de una sede (una para vacaciones y otra para permisos)."""
    __tablename__ = "sharepoint_listas"
    __table_args__ = (UniqueConstraint("sede_id", "tipo", name="uq_sharepoint_sede_tipo"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    tipo: Mapped[str] = mapped_column(String(20))  # vacaciones | permisos | equipos
    url: Mapped[str] = mapped_column(Text)
    sitio_id: Mapped[str] = mapped_column(String(300))
    sitio_nombre: Mapped[str | None] = mapped_column(String(200))
    lista_id: Mapped[str] = mapped_column(String(80))
    lista_nombre: Mapped[str | None] = mapped_column(String(200))
    columnas: Mapped[str] = mapped_column(Text, default="[]")  # columnas editables leídas de la lista (JSON)
    mapeo: Mapped[str] = mapped_column(Text, default="{}")     # {columna de la lista: dato de SIP-O}
    valores: Mapped[str] = mapped_column(Text, default="{}")   # {columna: {valor de SIP-O: opción de la lista}}
    activo: Mapped[bool] = mapped_column(Boolean, default=False)
    actualizado: Mapped[datetime | None] = mapped_column(DateTime)
    actualizado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    # Aprobación en Teams: un flujo de Power Automate pide la aprobación al jefe y escribe la decisión en la lista;
    # SIP-O la lee y la aplica. Columnas de la lista que escribe el flujo (SIP-O no las llena):
    aprobacion_teams: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    col_decision: Mapped[str | None] = mapped_column(String(120))    # "Approve" / "Reject" (resultado del flujo)
    val_aprobado: Mapped[str | None] = mapped_column(String(120))
    val_rechazado: Mapped[str | None] = mapped_column(String(120))
    col_comentario: Mapped[str | None] = mapped_column(String(120))  # comentarios del jefe
    col_respondio: Mapped[str | None] = mapped_column(String(120))   # correo de quien respondió
    cuenta_flujo: Mapped[str | None] = mapped_column(String(200))    # cuenta con la que corre el flujo (verificación)

    sede: Mapped[Sede] = relationship()


class EnvioSharePoint(Base):
    """Cola de envío a SharePoint: un renglón por solicitud y lista, con el id del elemento creado en la lista."""
    __tablename__ = "sharepoint_envios"
    __table_args__ = (UniqueConstraint("lista_id", "registro_id", name="uq_sharepoint_envio"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    lista_id: Mapped[int] = mapped_column(ForeignKey("sharepoint_listas.id", ondelete="CASCADE"), index=True)
    registro_id: Mapped[int] = mapped_column(Integer, index=True)  # id de la solicitud de vacaciones o del permiso
    item_id: Mapped[str | None] = mapped_column(String(40))
    estado: Mapped[str] = mapped_column(String(12), default="pendiente", index=True)  # pendiente | enviado | error
    intentos: Mapped[int] = mapped_column(Integer, default=0)
    eliminado: Mapped[bool] = mapped_column(Boolean, default=False)
    error: Mapped[str | None] = mapped_column(Text)
    actualizado: Mapped[datetime | None] = mapped_column(DateTime)
    enviado: Mapped[datetime | None] = mapped_column(DateTime)
    decision_nota: Mapped[str | None] = mapped_column(Text)  # p. ej. por qué se ignoró una decisión de Teams
    # Cadena de aprobación: al pasar a otro paso que va a Teams se vacían las columnas de decisión del elemento
    limpiar_decision: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())

    lista: Mapped[ListaSharePoint] = relationship()


class CanalAprobacion(Base):
    """Aprobación en Teams por un flujo de Power Automate con disparador HTTP (una configuración por sede)."""
    __tablename__ = "aprobacion_flujo"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), unique=True)
    activo: Mapped[bool] = mapped_column(Boolean, default=False)
    tipos: Mapped[str] = mapped_column(String(40), default="vacaciones,permisos")
    flujo_url: Mapped[str | None] = mapped_column(Text)  # cifrada: quien la tenga puede iniciar aprobaciones
    # Flujo de avisos (otro disparador HTTP): manda un mensaje de Teams al empleado, p. ej. vacaciones validadas
    aviso_url: Mapped[str | None] = mapped_column(Text)  # cifrada
    lista_url: Mapped[str | None] = mapped_column(Text)  # lista "Decisiones SIP-O" donde el flujo deja la respuesta
    sitio_id: Mapped[str | None] = mapped_column(String(300))
    lista_id: Mapped[str | None] = mapped_column(String(80))
    lista_nombre: Mapped[str | None] = mapped_column(String(200))
    cuenta_flujo: Mapped[str | None] = mapped_column(String(200))
    actualizado: Mapped[datetime | None] = mapped_column(DateTime)
    actualizado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))

    sede: Mapped[Sede] = relationship()


class SolicitudAprobacion(Base):
    """Cada solicitud enviada al flujo de aprobación (con su token de un solo uso)."""
    __tablename__ = "aprobacion_flujo_envios"
    __table_args__ = (UniqueConstraint("tipo", "registro_id", name="uq_aprobacion_flujo_registro"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(Integer, index=True)
    tipo: Mapped[str] = mapped_column(String(20))  # vacaciones | permisos | equipos
    registro_id: Mapped[int] = mapped_column(Integer)
    token: Mapped[str] = mapped_column(String(64), unique=True)
    estado: Mapped[str] = mapped_column(String(12), default="pendiente", index=True)  # pendiente|enviada|resuelta|cerrada|error
    intentos: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)
    decision_nota: Mapped[str | None] = mapped_column(Text)
    creado: Mapped[datetime | None] = mapped_column(DateTime)
    enviado: Mapped[datetime | None] = mapped_column(DateTime)
    resuelto: Mapped[datetime | None] = mapped_column(DateTime)
    actualizado: Mapped[datetime | None] = mapped_column(DateTime)
    paso: Mapped[int | None] = mapped_column(Integer)  # cadena de aprobación: paso al que corresponde la tarjeta


class ConfiguracionApp(Base):
    """Valores de configuración editables desde la pantalla de Configuración (tienen prioridad sobre .env).

    Los secretos se guardan cifrados (Fernet, llave derivada de SECRET_KEY) y nunca se devuelven al navegador.
    """
    __tablename__ = "configuracion"

    clave: Mapped[str] = mapped_column(String(80), primary_key=True)
    valor: Mapped[str | None] = mapped_column(Text)
    cifrado: Mapped[bool] = mapped_column(Boolean, default=False)
    actualizado: Mapped[datetime] = mapped_column(DateTime)
    actualizado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))


class ConsultaMedica(Base):
    """Consulta registrada por el médico de planta. Datos clínicos: solo médico y paciente."""
    __tablename__ = "consultas_medicas"

    id: Mapped[int] = mapped_column(primary_key=True)
    paciente_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    medico_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha: Mapped[date] = mapped_column(Date, index=True)
    hora_inicio: Mapped[time] = mapped_column(Time)
    hora_fin: Mapped[time | None] = mapped_column(Time)
    # Información clínica cifrada en la base de datos (ver app/cifrado.py)
    sintomas: Mapped[str] = mapped_column(TextoCifrado)
    diagnostico: Mapped[str | None] = mapped_column(TextoCifrado)
    indicaciones: Mapped[str | None] = mapped_column(TextoCifrado)
    resultado: Mapped[str] = mapped_column(String(30), default="regresa_labores")
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    actualizado: Mapped[datetime | None] = mapped_column(DateTime, onupdate=func.now())

    paciente: Mapped[Usuario] = relationship(foreign_keys=[paciente_id])
    medico: Mapped[Usuario | None] = relationship(foreign_keys=[medico_id])
    medicamentos: Mapped[list["MedicamentoRecetado"]] = relationship(
        back_populates="consulta", cascade="all, delete-orphan", order_by="MedicamentoRecetado.id")
    incapacidad: Mapped["Incapacidad | None"] = relationship(back_populates="consulta", cascade="all, delete-orphan",
                                                             uselist=False)


TIPOS_INCAPACIDAD = ("enfermedad_general", "riesgo_trabajo", "maternidad", "otro")


class Incapacidad(Base):
    """Incapacidad generada en una consulta médica; la valida el jefe del empleado y se notifica a GH.

    El jefe y GH ven fechas, días, tipo y folio, nunca la información clínica de la consulta."""
    __tablename__ = "incapacidades"

    id: Mapped[int] = mapped_column(primary_key=True)
    consulta_id: Mapped[int] = mapped_column(ForeignKey("consultas_medicas.id", ondelete="CASCADE"), unique=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    medico_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    aprobador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    fecha_inicio: Mapped[date] = mapped_column(Date, index=True)
    fecha_fin: Mapped[date] = mapped_column(Date)
    dias: Mapped[int] = mapped_column(Integer, default=1)                 # días naturales
    tipo: Mapped[str] = mapped_column(String(30), default="enfermedad_general")
    folio: Mapped[str | None] = mapped_column(String(40))                  # p. ej. folio del IMSS
    observaciones: Mapped[str | None] = mapped_column(String(500))         # visible para el jefe y GH
    estado: Mapped[str] = mapped_column(String(20), default=SOLICITADO, index=True)
    revisado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_revision: Mapped[datetime | None] = mapped_column(DateTime)
    motivo_rechazo: Mapped[str | None] = mapped_column(Text)
    # Si el jefe ajusta los días al validarla, se guardan las fechas que había registrado el servicio médico
    fecha_inicio_original: Mapped[date | None] = mapped_column(Date)
    fecha_fin_original: Mapped[date | None] = mapped_column(Date)
    nota_revision: Mapped[str | None] = mapped_column(String(500))
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    consulta: Mapped["ConsultaMedica"] = relationship(back_populates="incapacidad")
    usuario: Mapped[Usuario] = relationship(foreign_keys=[usuario_id])
    medico: Mapped[Usuario | None] = relationship(foreign_keys=[medico_id])
    aprobador: Mapped[Usuario | None] = relationship(foreign_keys=[aprobador_id])
    revisado_por: Mapped[Usuario | None] = relationship(foreign_keys=[revisado_por_id])


class MedicamentoRecetado(Base):
    __tablename__ = "medicamentos_recetados"

    id: Mapped[int] = mapped_column(primary_key=True)
    consulta_id: Mapped[int] = mapped_column(ForeignKey("consultas_medicas.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(150))
    dosis: Mapped[str | None] = mapped_column(String(100))
    frecuencia: Mapped[str | None] = mapped_column(String(100))
    duracion: Mapped[str | None] = mapped_column(String(100))

    consulta: Mapped[ConsultaMedica] = relationship(back_populates="medicamentos")


TIPOS_EQUIPO = ("laptop", "escritorio")


class SalidaEquipo(Base):
    """Entrada y salida de equipos de cómputo (formato F-630-03).

    El empleado la solicita y firma; su jefe directo la autoriza; TI sella la autorización o la rechaza en cualquier
    momento antes de que el equipo salga (se avisa al empleado y al jefe); caseta registra la salida y el regreso."""
    __tablename__ = "salidas_equipo"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    tipo_equipo: Mapped[str] = mapped_column(String(20), default="laptop")       # laptop | escritorio
    marca: Mapped[str] = mapped_column(String(80))
    modelo: Mapped[str] = mapped_column(String(80))
    serie: Mapped[str] = mapped_column(String(80))                                # SN / Service Tag
    accesorios: Mapped[str | None] = mapped_column(String(255))
    justificacion: Mapped[str] = mapped_column(Text)
    fecha_inicio: Mapped[date] = mapped_column(Date, index=True)
    fecha_fin: Mapped[date] = mapped_column(Date)
    detalles: Mapped[str | None] = mapped_column(Text)
    firma: Mapped[str | None] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(String(20), default=BORRADOR, index=True)
    aprobador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    revisado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_revision: Mapped[datetime | None] = mapped_column(DateTime)
    motivo_rechazo: Mapped[str | None] = mapped_column(Text)
    # Revisión de TI: autorizado (sello) o rechazado; sin revisar = None
    ti_estado: Mapped[str | None] = mapped_column(String(20), index=True)
    ti_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    ti_fecha: Mapped[datetime | None] = mapped_column(DateTime)
    ti_nota: Mapped[str | None] = mapped_column(Text)
    ti_firma: Mapped[str | None] = mapped_column(Text)
    # Revisión de seguridad en caseta
    salida_registrada: Mapped[datetime | None] = mapped_column(DateTime)
    salida_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    regreso_registrado: Mapped[datetime | None] = mapped_column(DateTime)
    regreso_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    usuario: Mapped[Usuario] = relationship(foreign_keys=[usuario_id])
    aprobador: Mapped[Usuario | None] = relationship(foreign_keys=[aprobador_id])
    revisado_por: Mapped[Usuario | None] = relationship(foreign_keys=[revisado_por_id])
    ti_por: Mapped[Usuario | None] = relationship(foreign_keys=[ti_por_id])
    salida_por: Mapped[Usuario | None] = relationship(foreign_keys=[salida_por_id])
    regreso_por: Mapped[Usuario | None] = relationship(foreign_keys=[regreso_por_id])


class ContactoCalendario(Base):
    """Autorización para ver en mi calendario el cumpleaños y el aniversario de otra persona (ella la acepta)."""
    __tablename__ = "contactos_calendario"
    __table_args__ = (UniqueConstraint("solicitante_id", "persona_id", name="uq_contacto_calendario"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    solicitante_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    persona_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    estado: Mapped[str] = mapped_column(String(12), default="pendiente", index=True)  # pendiente | aceptada | rechazada
    creado: Mapped[datetime | None] = mapped_column(DateTime)
    respondido: Mapped[datetime | None] = mapped_column(DateTime)

    solicitante: Mapped[Usuario] = relationship(foreign_keys=[solicitante_id])
    persona: Mapped[Usuario] = relationship(foreign_keys=[persona_id])


class NotificacionCorreo(Base):
    """Bitácora de correos enviados (p. ej. avisos a caseta de permisos autorizados)."""
    __tablename__ = "notificaciones_correo"

    id: Mapped[int] = mapped_column(primary_key=True)
    fecha: Mapped[datetime] = mapped_column(DateTime, index=True)
    evento: Mapped[str] = mapped_column(String(40))  # permiso_autorizado | permiso_cancelado | prueba
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    permiso_id: Mapped[int | None] = mapped_column(ForeignKey("permisos.id", ondelete="SET NULL"), index=True)
    incapacidad_id: Mapped[int | None] = mapped_column(ForeignKey("incapacidades.id", ondelete="SET NULL"), index=True)
    salida_equipo_id: Mapped[int | None] = mapped_column(ForeignKey("salidas_equipo.id", ondelete="SET NULL"), index=True)
    vacaciones_id: Mapped[int | None] = mapped_column(ForeignKey("solicitudes_vacaciones.id", ondelete="SET NULL"), index=True)
    destinatarios: Mapped[str] = mapped_column(Text)
    asunto: Mapped[str] = mapped_column(String(255))
    estado: Mapped[str] = mapped_column(String(20), default="pendiente")  # pendiente | enviado | error
    error: Mapped[str | None] = mapped_column(Text)
    intentos: Mapped[int] = mapped_column(Integer, default=0)

    permiso: Mapped["Permiso | None"] = relationship()
    vacaciones: Mapped["SolicitudVacaciones | None"] = relationship()


class RotacionTurnos(Base):
    """Configuración de la rotación de turnos entre grupos (una por sede)."""
    __tablename__ = "rotacion_turnos"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id"), index=True)
    activo: Mapped[bool] = mapped_column(Boolean, default=False)
    fecha_inicio: Mapped[date | None] = mapped_column(Date)       # inicio del primer periodo (día de cambio)
    semanas: Mapped[int] = mapped_column(Integer, default=1)      # cada cuántas semanas cambian de turno
    turnos_orden: Mapped[str] = mapped_column(String(200), default="")  # ids de turnos en orden de rotación: "2,3"
    turno_unico_id: Mapped[int | None] = mapped_column(ForeignKey("turnos.id", ondelete="SET NULL"))
    aviso_activo: Mapped[bool] = mapped_column(Boolean, default=False)  # correo semanal (viernes)
    aviso_hora: Mapped[int] = mapped_column(Integer, default=12)
    ultimo_aviso: Mapped[date | None] = mapped_column(Date)
    ultima_sincronizacion: Mapped[date | None] = mapped_column(Date)
    actualizado: Mapped[datetime | None] = mapped_column(DateTime)

    turno_unico: Mapped[Turno | None] = relationship()


class FlujoAprobacion(Base):
    """Cadena de aprobación con nombre que GH arma por sede y asigna a tipos de permiso. Los flujos de un proceso
    (Solicitar vacaciones, Excepciones de vacaciones, Home office) se crean solos: se editan pero no se desactivan."""
    __tablename__ = "flujos_aprobacion"
    __table_args__ = (UniqueConstraint("sede_id", "nombre", name="uq_flujos_aprobacion_sede_nombre"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(80))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    actualizado: Mapped[datetime | None] = mapped_column(DateTime)
    proceso: Mapped[str | None] = mapped_column(String(30))  # vacaciones | vacaciones_excepcion | home_office

    pasos: Mapped[list["FlujoPaso"]] = relationship(order_by="FlujoPaso.orden", cascade="all, delete-orphan")


class FlujoPaso(Base):
    """Paso de una cadena: quién aprueba, si va a Teams y qué hacer si no hay a quién pedírselo."""
    __tablename__ = "flujo_pasos"

    id: Mapped[int] = mapped_column(primary_key=True)
    flujo_id: Mapped[int] = mapped_column(ForeignKey("flujos_aprobacion.id", ondelete="CASCADE"), index=True)
    orden: Mapped[int] = mapped_column(Integer)
    aprobador: Mapped[str] = mapped_column(String(20))  # jefe | jefe_del_jefe | gh | gh_elegido | ti | usuario
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    teams: Mapped[bool] = mapped_column(Boolean, default=True)
    si_falta: Mapped[str] = mapped_column(String(10), default="omitir")  # omitir | bloquear

    usuario: Mapped[Usuario | None] = relationship()


class PasoSolicitud(Base):
    """Paso de la cadena copiado a un permiso o a unas vacaciones al enviarse: cambiar la configuración no afecta
    lo que ya está en curso."""
    __tablename__ = "solicitud_pasos"

    id: Mapped[int] = mapped_column(primary_key=True)
    permiso_id: Mapped[int | None] = mapped_column(ForeignKey("permisos.id", ondelete="CASCADE"), index=True)
    vacacion_id: Mapped[int | None] = mapped_column(ForeignKey("solicitudes_vacaciones.id", ondelete="CASCADE"),
                                                    index=True)
    orden: Mapped[int] = mapped_column(Integer)
    aprobador: Mapped[str] = mapped_column(String(20))
    etiqueta: Mapped[str] = mapped_column(String(120))
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    teams: Mapped[bool] = mapped_column(Boolean, default=True)
    estado: Mapped[str] = mapped_column(String(12), default="en_espera", index=True)  # en_espera|pendiente|aprobado|rechazado|omitido
    decidido_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    fecha: Mapped[datetime | None] = mapped_column(DateTime)
    comentario: Mapped[str | None] = mapped_column(Text)
    canal: Mapped[str | None] = mapped_column(String(10))  # sip | teams

    permiso: Mapped[Permiso | None] = relationship(back_populates="pasos")
    vacacion: Mapped[SolicitudVacaciones | None] = relationship(back_populates="pasos")
    usuario: Mapped[Usuario | None] = relationship(foreign_keys=[usuario_id])
    decidido_por: Mapped[Usuario | None] = relationship(foreign_keys=[decidido_por_id])


class PermutaDia(Base):
    """Permuta de día (1 a 1): la persona trabaja un día que no le toca (`fecha_trabajo`, nunca festivo) con el horario de
    su turno para ese día de la semana y, a cambio, descansa un día laborable (`fecha_descanso`).

    El descanso se elige en la misma solicitud o después, desde su saldo de permuta (antes de `vencimiento`, que pone
    el jefe al aprobar). `permiso_id` es la solicitud en la que pidió trabajar ese día y `descanso_permiso_id` la
    solicitud en la que eligió el descanso (la misma u otra). Lo autorizan su jefe y luego GH."""
    __tablename__ = "permuta_dias"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    permiso_id: Mapped[int] = mapped_column(ForeignKey("permisos.id", ondelete="CASCADE"), index=True)
    fecha_trabajo: Mapped[date] = mapped_column(Date, index=True)
    fecha_descanso: Mapped[date | None] = mapped_column(Date, index=True)
    descanso_permiso_id: Mapped[int | None] = mapped_column(ForeignKey("permisos.id", ondelete="SET NULL"), index=True)
    vencimiento: Mapped[date | None] = mapped_column(Date)
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    permiso: Mapped["Permiso"] = relationship(foreign_keys=[permiso_id])
    descanso_permiso: Mapped["Permiso | None"] = relationship(foreign_keys=[descanso_permiso_id])


class MovimientoCaseta(Base):
    """Entradas y salidas registradas en caseta escaneando el QR del empleado o el código de barras de un equipo.

    Se guarda siempre, aunque no haya permiso aprobado (con_permiso = False), para que quede constancia del intento."""
    __tablename__ = "movimientos_caseta"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id", ondelete="SET NULL"), index=True)
    clase: Mapped[str] = mapped_column(String(10))            # persona | equipo
    tipo: Mapped[str] = mapped_column(String(10))             # salida | entrada
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    permiso_id: Mapped[int | None] = mapped_column(ForeignKey("permisos.id", ondelete="SET NULL"))
    equipo_codigo: Mapped[str | None] = mapped_column(String(120), index=True)
    con_permiso: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    detalle: Mapped[str | None] = mapped_column(Text)
    # Ingreso sin permiso que caseta dejó pasar bajo su responsabilidad: por qué lo dejó entrar
    justificacion: Mapped[str | None] = mapped_column(Text)
    # Llegada tarde por un motivo general que afectó a muchos (tráfico, transporte…): entra sin retardo ni solicitud
    motivo_general: Mapped[str | None] = mapped_column(String(200))
    registrado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha: Mapped[date] = mapped_column(Date, index=True)      # día local de la sede
    hora: Mapped[time] = mapped_column(Time)                   # hora local de la sede
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    usuario: Mapped[Usuario | None] = relationship(foreign_keys=[usuario_id])
    permiso: Mapped["Permiso | None"] = relationship(foreign_keys=[permiso_id])
    registrado_por: Mapped[Usuario | None] = relationship(foreign_keys=[registrado_por_id])


class SalidaTarde(Base):
    """Salida tarde (después de su horario) que registra caseta: el empleado se quedó después de la hora de salida de
    su turno. Es solo un registro (no se aprueba ni se avisa); se ve en el Calendario general y en su ficha."""
    __tablename__ = "salidas_tarde"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id", ondelete="SET NULL"), index=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    fecha: Mapped[date] = mapped_column(Date, index=True)       # día del turno (local de la sede)
    hora_turno: Mapped[time] = mapped_column(Time)              # hora de salida de su turno
    hora_salida: Mapped[time] = mapped_column(Time)             # hora en que salió (la de caseta)
    minutos: Mapped[int] = mapped_column(Integer)               # tiempo después de su horario
    motivo: Mapped[str | None] = mapped_column(Text)
    cancelado: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    registrado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    usuario: Mapped[Usuario] = relationship(foreign_keys=[usuario_id])
    registrado_por: Mapped[Usuario | None] = relationship(foreign_keys=[registrado_por_id])


class VisitaCaseta(Base):
    """Proveedores o visitas que entran a planta por caseta: un grupo por empresa con las personas que ingresan.

    El grupo sigue vigente mientras quede alguien dentro; las personas pueden salir y regresar por separado."""
    __tablename__ = "visitas_caseta"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id", ondelete="SET NULL"), index=True)
    tipo: Mapped[str] = mapped_column(String(12))              # proveedor | visita
    empresa: Mapped[str] = mapped_column(String(150), index=True)
    motivo: Mapped[str] = mapped_column(String(300))
    visita_a: Mapped[str | None] = mapped_column(String(150))   # a quién visitan (opcional)
    registrado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado: Mapped[datetime] = mapped_column(DateTime)          # hora del servidor (UTC naive, como ahora())
    cerrada: Mapped[datetime | None] = mapped_column(DateTime, index=True)  # cuando salió la última persona

    registrado_por: Mapped[Usuario | None] = relationship(foreign_keys=[registrado_por_id])
    personas: Mapped[list["VisitaPersona"]] = relationship(back_populates="visita", cascade="all, delete-orphan",
                                                           order_by="VisitaPersona.id")


class VisitaPersona(Base):
    __tablename__ = "visitas_personas"

    id: Mapped[int] = mapped_column(primary_key=True)
    visita_id: Mapped[int] = mapped_column(ForeignKey("visitas_caseta.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(150))
    dentro: Mapped[bool] = mapped_column(Boolean, default=True)
    # Salida definitiva: ya no regresa (deja de aparecer en «Regresan a planta»)
    definitiva: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())

    visita: Mapped[VisitaCaseta] = relationship(back_populates="personas")


class MovimientoVisita(Base):
    """Cada entrada o salida de una persona de un proveedor o visita, con la persona de caseta que la registró."""
    __tablename__ = "movimientos_visita"

    id: Mapped[int] = mapped_column(primary_key=True)
    visita_id: Mapped[int] = mapped_column(ForeignKey("visitas_caseta.id", ondelete="CASCADE"), index=True)
    persona_id: Mapped[int] = mapped_column(ForeignKey("visitas_personas.id", ondelete="CASCADE"), index=True)
    tipo: Mapped[str] = mapped_column(String(10))              # entrada | salida
    fecha: Mapped[date] = mapped_column(Date, index=True)      # día local de la sede
    hora: Mapped[time] = mapped_column(Time)
    registrado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado: Mapped[datetime] = mapped_column(DateTime)

    registrado_por: Mapped[Usuario | None] = relationship(foreign_keys=[registrado_por_id])


class ClaveApi(Base):
    """Clave para que otra aplicación consulte la API externa de solo lectura (empleados, saldos y celebraciones).

    Solo se guarda el SHA-256 de la clave: el valor completo se muestra una sola vez al crearla.
    Si tiene sede, solo ve el personal de esa sede.
    """
    __tablename__ = "claves_api"

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(100))
    prefijo: Mapped[str] = mapped_column(String(16))
    huella: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id", ondelete="CASCADE"))
    activa: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    creada: Mapped[datetime] = mapped_column(DateTime)
    creada_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    ultimo_uso: Mapped[datetime | None] = mapped_column(DateTime)
    revocada: Mapped[datetime | None] = mapped_column(DateTime)

    sede: Mapped["Sede | None"] = relationship()


class EventoSolicitud(Base):
    """Cambio de estatus de una solicitud (vacaciones o permiso) para la API externa.

    Su id es creciente: otra aplicación guarda el último que leyó y pide los posteriores para notificar sin perder
    ninguno. Se guarda aunque la solicitud se elimine después.
    """
    __tablename__ = "eventos_solicitud"

    id: Mapped[int] = mapped_column(primary_key=True)
    fecha: Mapped[datetime] = mapped_column(DateTime, index=True)
    tipo: Mapped[str] = mapped_column(String(20))            # vacaciones | permiso
    solicitud_id: Mapped[int] = mapped_column(Integer)
    usuario_id: Mapped[int | None] = mapped_column(Integer, index=True)
    sede_id: Mapped[int | None] = mapped_column(Integer, index=True)
    evento: Mapped[str] = mapped_column(String(30))
    estado: Mapped[str | None] = mapped_column(String(20))
    estado_anterior: Mapped[str | None] = mapped_column(String(20))
    detalle: Mapped[str | None] = mapped_column(String(300))


class HoraExtra(Base):
    """Horas de más que el jefe pide para alguien de su personal y GH de la sede autoriza.

    - Destino «pago»: hora extra para nómina (dobles y triples según la Ley Federal del Trabajo).
    - Destino «tiempo»: tiempo por tiempo; paga horas que la persona debe por permisos de «Reposición de tiempo».
    Se pide antes (solicitado → autorizado o rechazado); pasado el día, el jefe confirma las horas reales (nunca más
    de lo autorizado). Sin confirmar, no cuenta.
    """
    __tablename__ = "horas_extra"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id", ondelete="SET NULL"), index=True)
    lote: Mapped[int | None] = mapped_column(Integer, index=True)   # pedida junto para varias personas
    fecha: Mapped[date] = mapped_column(Date, index=True)
    hora_inicio: Mapped[time] = mapped_column(Time)
    hora_fin: Mapped[time] = mapped_column(Time)
    horas: Mapped[float] = mapped_column(Float)                      # autorizadas (las que se pidieron)
    horas_reales: Mapped[float | None] = mapped_column(Float)        # las que confirmó el jefe; vacío = sin confirmar
    destino: Mapped[str] = mapped_column(String(10))                 # pago | tiempo
    motivo: Mapped[str] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(String(20), default="solicitado", index=True)  # solicitado|autorizado|rechazado|cancelado
    solicitado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"), index=True)
    revisado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_revision: Mapped[datetime | None] = mapped_column(DateTime)
    motivo_rechazo: Mapped[str | None] = mapped_column(Text)
    confirmado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_confirmacion: Mapped[datetime | None] = mapped_column(DateTime)
    creado: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    usuario: Mapped[Usuario] = relationship(foreign_keys=[usuario_id])
    solicitado_por: Mapped[Usuario | None] = relationship(foreign_keys=[solicitado_por_id])
    revisado_por: Mapped[Usuario | None] = relationship(foreign_keys=[revisado_por_id])
    confirmado_por: Mapped[Usuario | None] = relationship(foreign_keys=[confirmado_por_id])


class Evacuacion(Base):
    """Pase de lista de evacuación de una sede: al iniciarlo se toma la foto de quién estaba en planta (registros de
    caseta) y cada persona se marca «a salvo» en el punto de reunión. Lo inician caseta o GH; también marcan los jefes."""
    __tablename__ = "evacuaciones"

    id: Mapped[int] = mapped_column(primary_key=True)
    sede_id: Mapped[int | None] = mapped_column(ForeignKey("sedes.id", ondelete="SET NULL"), index=True)
    motivo: Mapped[str] = mapped_column(String(20), default="simulacro")   # simulacro | emergencia
    iniciada: Mapped[datetime] = mapped_column(DateTime)                   # hora del servidor (UTC naive, como ahora())
    iniciada_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    cerrada: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    cerrada_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))

    sede: Mapped[Sede | None] = relationship()
    iniciada_por: Mapped[Usuario | None] = relationship(foreign_keys=[iniciada_por_id])
    cerrada_por: Mapped[Usuario | None] = relationship(foreign_keys=[cerrada_por_id])
    personas: Mapped[list["EvacuacionPersona"]] = relationship(back_populates="evacuacion", cascade="all, delete-orphan",
                                                               order_by="EvacuacionPersona.nombre")


class EvacuacionPersona(Base):
    """Una persona del pase de lista: estaba dentro (o llegó tarde y esperaba autorización) o se agregó a mano."""
    __tablename__ = "evacuacion_personas"

    id: Mapped[int] = mapped_column(primary_key=True)
    evacuacion_id: Mapped[int] = mapped_column(ForeignKey("evacuaciones.id", ondelete="CASCADE"), index=True)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))
    nombre: Mapped[str] = mapped_column(String(150))
    grupo: Mapped[str | None] = mapped_column(String(120))     # departamento (administrativos) o área (operaciones)
    operaciones: Mapped[bool] = mapped_column(Boolean, default=False)
    origen: Mapped[str] = mapped_column(String(10), default="dentro")   # dentro | retardo | manual
    desde: Mapped[str | None] = mapped_column(String(5))       # hora de su ingreso
    a_salvo: Mapped[datetime | None] = mapped_column(DateTime)
    marcado_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="SET NULL"))

    evacuacion: Mapped[Evacuacion] = relationship(back_populates="personas")
    usuario: Mapped[Usuario | None] = relationship(foreign_keys=[usuario_id])
    marcado_por: Mapped[Usuario | None] = relationship(foreign_keys=[marcado_por_id])
