"""Tipos de usuario y sus permisos por módulo (Configuración → Tipos de usuario).

Cada tipo de usuario tiene una lista de funciones permitidas. Los 8 tipos del sistema empiezan con los permisos que
siempre han tenido (PERMISOS_INICIALES) y se pueden editar; GH puede crear tipos nuevos, cada uno «basado en» un tipo
del sistema, que define cómo se comporta la persona (p. ej. si es de planta y tiene grupo, o si es de caseta).

El super administrador siempre tiene todo y no se edita. Las casillas personales del empleado («Es jefe», «Puede
registrar consultas médicas», TI) se siguen sumando a los permisos de su tipo.
"""
from .models import (
    ROL_ADMIN, ROL_ADMINISTRADOR, ROL_CASETA, ROL_GERENCIA_GH, ROL_MEDICO, ROL_OFICINA, ROL_PLANTA, ROL_SUPERADMIN,
)

# Módulos (como aparecen en el menú) y sus funciones: (clave, nombre, descripción).
# `acceso`: la función que significa «puede ingresar al módulo»; tener cualquier otra función del módulo la incluye.
# Sin `acceso` (Servicio médico, Configuración), puede ingresar quien tenga alguna función; `al_activar` es lo que se
# marca al darle acceso (lo mínimo, nunca la información clínica).
MODULOS: list[dict] = [
    {"clave": "mi_calendario", "nombre": "Mi calendario", "menu": "Mi espacio", "acceso": "calendario.propio", "funciones": [
        ("calendario.propio", "Ver su calendario", "Su calendario, su saldo de vacaciones y los días festivos."),
        ("solicitudes.vacaciones", "Pedir vacaciones", "Solicitar días de vacaciones desde su calendario."),
    ]},
    {"clave": "mis_solicitudes", "nombre": "Mis solicitudes", "menu": "Mi espacio", "acceso": "solicitudes.ver", "funciones": [
        ("solicitudes.ver", "Ver sus solicitudes", "Su historial de vacaciones y permisos, y en qué paso va cada uno."),
        ("solicitudes.permisos", "Pedir permisos y home office", "Llegadas tarde, salidas, home office y demás tipos de permiso."),
    ]},
    {"clave": "aprobaciones", "nombre": "Aprobaciones", "menu": "Mi personal", "acceso": "aprobaciones.sede",
     "nota": "Quien está marcado como jefe entra siempre, para aprobar a su personal.", "funciones": [
        ("aprobaciones.sede", "Ver y aprobar las solicitudes de toda la sede", "Ve y aprueba las solicitudes de toda la sede, como Gestión Humana."),
    ]},
    {"clave": "horas_extra", "nombre": "Horas extra", "menu": "Mi personal", "acceso": "horas_extra.pedir",
     "nota": "Quien está marcado como jefe entra siempre, para pedir horas de más de su personal.", "funciones": [
        ("horas_extra.pedir", "Pedir horas extra y tiempo por tiempo", "Para su personal; después confirma las horas reales."),
        ("horas_extra.aprobar", "Autorizar horas extra de la sede", "Autoriza o rechaza lo que piden los jefes, como Gestión Humana."),
        ("horas_extra.reporte", "Ver el reporte de horas extra", "Horas dobles y triples por semana o mes, descargable en Excel."),
        ("horas_extra.deuda", "Ver las horas que debe cada persona", "Horas a deber por permisos de reposición de tiempo y cómo se pagan."),
    ]},
    {"clave": "calendario", "nombre": "Calendario general", "menu": "Mi personal", "acceso": "calendario.general", "funciones": [
        ("calendario.general", "Ver el calendario general de la sede", "Vacaciones y permisos de todo el personal."),
        ("calendario.estadisticas", "Ver estadísticas y reportes", "Indicadores y reportes descargables de la sede."),
    ]},
    {"clave": "empleados", "nombre": "Empleados", "menu": "Gestión Humana", "acceso": "empleados.ver", "funciones": [
        ("empleados.ver", "Ver empleados y sus fichas", "Lista del personal, saldos e historial de vacaciones."),
        ("empleados.editar", "Dar de alta y editar empleados", "Altas, cambios, bajas, contraseñas y saldos."),
        ("empleados.importar", "Importar empleados", "Desde Excel y desde el organigrama de Microsoft."),
    ]},
    {"clave": "caseta", "nombre": "Caseta", "menu": "Gestión Humana", "acceso": "caseta.usar", "funciones": [
        ("caseta.usar", "Usar la caseta", "Permisos del día, retardos, salidas, visitas y equipos."),
    ]},
    {"clave": "consultas", "nombre": "Servicio médico", "menu": "Servicio médico", "acceso": None,
     "al_activar": ["consultas.resumen"], "funciones": [
        ("consultas.registrar", "Registrar consultas médicas e incapacidades",
         "Incluye ver síntomas, diagnóstico e indicaciones (información clínica)."),
        ("consultas.resumen", "Ver el registro de consultas sin información clínica",
         "Fecha, paciente y medicamento, como Gestión Humana."),
    ]},
    {"clave": "rol_trabajo", "nombre": "Rol de trabajo", "menu": "Mi personal", "acceso": None,
     "al_activar": ["configuracion.rol"], "funciones": [
        ("configuracion.rol", "Rol de turnos", "Calendario de los grupos: qué turno trabaja o si descansa cada día."),
        ("configuracion.grupos", "Grupos y áreas", "Grupos de planta y áreas: sus integrantes y encargados."),
    ]},
    {"clave": "configuracion", "nombre": "Configuración", "menu": "Ajustes", "acceso": None,
     "al_activar": ["configuracion.turnos"], "funciones": [
        ("configuracion.turnos", "Turnos y rotación", "Horarios y rotación de los grupos."),
        ("configuracion.festivos", "Festivos", "Días que no se trabajan."),
        ("configuracion.vacaciones", "Reglas de vacaciones", "Días de vacaciones y política (incluidas las de conversión por horas)."),
        ("configuracion.tipos_empleado", "Tipos de empleado", "Catálogo de tipos de empleado (Administrativo, Operaciones…) de cada sede."),
        ("configuracion.permisos", "Tipos de permiso y flujos de aprobación", "Qué se puede pedir y quién lo aprueba."),
        ("configuracion.departamentos", "Departamentos", "Catálogo común a todas las sedes."),
        ("configuracion.correo", "Correo y caseta", "Avisos por correo y a caseta."),
    ]},
    {"clave": "seguridad", "nombre": "Tipos de usuario", "menu": "Ajustes · Configuración", "acceso": "seguridad.tipos", "funciones": [
        ("seguridad.tipos", "Editar tipos de usuario y permisos", "Esta misma pantalla."),
    ]},
    {"clave": "bitacora", "nombre": "Bitácora", "menu": "Ajustes", "acceso": "bitacora.ver", "funciones": [
        ("bitacora.ver", "Ver la bitácora", "Quién hizo cada cambio y cuándo."),
    ]},
]

# Módulos que no se asignan: solo el super administrador entra (se muestran como referencia)
MODULOS_FIJOS = [
    {"nombre": "Super administrador", "menu": "Ajustes", "descripcion": "Sedes, Microsoft 365, SharePoint y claves de la API."},
]

FUNCIONES = [f[0] for m in MODULOS for f in m["funciones"]]
TODAS = frozenset(FUNCIONES)
# La información clínica solo la ven el médico y quien tiene la casilla «Puede registrar consultas médicas»:
# ni el super administrador la tiene por su tipo
CLINICAS = frozenset({"consultas.registrar"})
DEL_SUPERADMIN = TODAS - CLINICAS

_EMPLEADO = {"calendario.propio", "solicitudes.vacaciones", "solicitudes.ver", "solicitudes.permisos"}
_CONFIG = {f for f in FUNCIONES if f.startswith("configuracion.")}
_GH = _EMPLEADO | _CONFIG | {
    "aprobaciones.sede", "calendario.general", "calendario.estadisticas", "empleados.ver", "empleados.editar",
    "empleados.importar", "caseta.usar", "consultas.resumen", "bitacora.ver",
    "horas_extra.pedir", "horas_extra.aprobar", "horas_extra.reporte", "horas_extra.deuda",
}

# Lo que cada tipo del sistema puede hacer (igual que antes de que existiera esta pantalla)
PERMISOS_INICIALES: dict[str, set[str]] = {
    ROL_SUPERADMIN: set(DEL_SUPERADMIN),
    ROL_GERENCIA_GH: set(_GH),
    ROL_ADMIN: set(_GH),
    ROL_ADMINISTRADOR: _EMPLEADO | (_CONFIG - {"configuracion.departamentos"}),
    ROL_OFICINA: set(_EMPLEADO),
    ROL_PLANTA: set(_EMPLEADO),
    ROL_MEDICO: {"consultas.registrar"},
    ROL_CASETA: {"caseta.usar"},
}

# Tipos del sistema: clave (= rol), nombre y cómo se comportan
TIPOS_SISTEMA = [
    (ROL_SUPERADMIN, "Super administrador", "Acceso total, incluida la configuración de Microsoft, sedes y SharePoint."),
    (ROL_GERENCIA_GH, "Gerencia GH", "Gestión Humana de una o varias sedes."),
    (ROL_ADMIN, "GH", "Gestión Humana de su sede."),
    (ROL_ADMINISTRADOR, "Administrador", "Ajustes de su sede."),
    (ROL_OFICINA, "Oficinas", "Personal administrativo."),
    (ROL_PLANTA, "Planta", "Personal de operaciones: tiene grupo y turno."),
    (ROL_MEDICO, "Médico de planta", "No pide vacaciones ni permisos en el sistema: solo usa Servicio médico."),
    (ROL_CASETA, "Caseta", "No pide vacaciones ni permisos en el sistema: solo usa la caseta."),
]
NOMBRES_BASE = {k: n for k, n, _ in TIPOS_SISTEMA}


def completar(permisos) -> set[str]:
    """Quien tiene alguna función de un módulo puede ingresar a él: se agrega su acceso."""
    res = {p for p in permisos if p in TODAS}
    for m in MODULOS:
        if m["acceso"] and any(f[0] in res for f in m["funciones"]):
            res.add(m["acceso"])
    return res


def texto(permisos) -> str:
    res = completar(permisos)
    return ",".join(f for f in FUNCIONES if f in res)


def leer(texto_permisos: str | None) -> set[str]:
    return completar((texto_permisos or "").split(","))


def sembrar(db) -> None:
    """Crea los tipos del sistema que falten, con sus permisos iniciales (idempotente)."""
    from sqlalchemy import select
    from .models import TipoUsuario
    existentes = set(db.scalars(select(TipoUsuario.clave)))
    nuevos = [TipoUsuario(clave=k, nombre=n, base=k, sistema=True, permisos=texto(PERMISOS_INICIALES[k]))
              for k, n, _ in TIPOS_SISTEMA if k not in existentes]
    if nuevos:
        db.add_all(nuevos)
        db.commit()


def permisos(user) -> frozenset[str]:
    """Funciones permitidas al usuario: las de su tipo más sus casillas personales. Se calcula una vez por petición."""
    if user is None:
        return frozenset()
    guardado = getattr(user, "_permisos_cache", None)
    if guardado is not None:
        return guardado
    if user.rol == ROL_SUPERADMIN:
        res = set(DEL_SUPERADMIN)
    else:
        tipo = getattr(user, "tipo_usuario", None)
        if tipo is None:
            tipo = _tipo_sistema(user)
        res = leer(tipo.permisos) if tipo is not None else set(PERMISOS_INICIALES.get(user.rol, _EMPLEADO))
    if getattr(user, "puede_consultas", False):  # casilla personal (también para el super administrador)
        res.add("consultas.registrar")
    res = frozenset(res)
    try:
        user._permisos_cache = res
    except AttributeError:
        pass
    return res


def _tipo_sistema(user):
    from sqlalchemy import select
    from sqlalchemy.orm import object_session
    from .models import TipoUsuario
    db = object_session(user)
    if db is None:
        return None
    # Los tipos del sistema se leen una vez por sesión de base de datos (al listar empleados se calcula para muchos)
    tipos = db.info.get("_tipos_sistema")
    if tipos is None:
        try:
            tipos = {t.clave: t for t in db.scalars(select(TipoUsuario).where(TipoUsuario.sistema.is_(True)))}
        except Exception:
            return None
        if tipos:  # si aún no se siembran, se vuelve a buscar la próxima vez
            db.info["_tipos_sistema"] = tipos
    return tipos.get(user.rol)


def puede(user, *funciones: str) -> bool:
    """¿Tiene al menos una de las funciones?"""
    p = permisos(user)
    return any(f in p for f in funciones)


def olvidar(user) -> None:
    """Borra los permisos calculados (después de cambiarle el tipo de usuario)."""
    if user is not None and hasattr(user, "_permisos_cache"):
        try:
            del user._permisos_cache
        except AttributeError:
            pass
