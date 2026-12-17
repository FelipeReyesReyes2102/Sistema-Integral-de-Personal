"""Cadenas de aprobación: las de cada proceso (Solicitar vacaciones, Excepciones de vacaciones, Home office) y las
que GH arma por sede para los tipos de permiso.

- Los flujos de un proceso se crean solos por sede (con la regla que tenía la sede) y GH los edita; no se desactivan
  ni se borran. Los demás flujos se asignan a cada tipo de permiso.
- Al enviarse una solicitud, los pasos del flujo se copian a ella (solicitud_pasos) y se resuelve quién aprueba
  cada uno; cambiar la configuración después no afecta lo que ya está en curso.
- Aprobar cierra el paso actual y activa el siguiente; al aprobarse el último, la solicitud queda validada.
  Rechazar en cualquier paso termina la solicitud. En los pasos de grupo (GH, TI) basta con que apruebe uno.
- El paso «Jefe directo» lo aprueba el jefe que se eligió al pedirla (o el sustituto), su jefe directo o los jefes
  de su área o grupo de planta.
- GH de la sede siempre puede resolver directamente (los pasos que faltaban quedan omitidos), salvo en una excepción
  de vacaciones: ahí cada paso lo aprueba quien le toca.
- Cada paso que se activa avisa por correo a quien lo aprueba y, si el paso va a Teams, genera su propia tarjeta.
- Sin flujo (o con los permisos registrados en caseta) se sigue la regla de la sede: jefe, o jefe y después GH.
"""
import logging
import threading
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import and_, event, or_, select
from sqlalchemy.orm import Session, object_session

from .models import (
    ROL_SUPERADMIN, SOLICITADO, VALIDADO, FlujoAprobacion, FlujoPaso, NotificacionCorreo, PasoSolicitud, Permiso, Sede,
    SolicitudVacaciones, TipoPermisoSede, Usuario,
)
from .security import ahora
from .accesos import puede
from .sedes import gestiona

log = logging.getLogger("sip.flujos")
SEGUNDO_PLANO = True  # las pruebas lo apagan para enviar los avisos en el mismo hilo

APROBADORES = {"jefe": "Jefe directo", "jefe_del_jefe": "Jefe del jefe", "gh": "GH de la sede",
               "gh_elegido": "GH que elige el empleado", "ti": "TI", "usuario": "Persona específica"}
INDIVIDUALES = ("jefe", "jefe_del_jefe", "usuario")
EN_ESPERA, PENDIENTE, APROBADO, RECHAZADO, OMITIDO = "en_espera", "pendiente", "aprobado", "rechazado", "omitido"

# Procesos con flujo propio (uno por sede): se editan pero no se desactivan ni se borran
PROCESOS = {"vacaciones": "Solicitar vacaciones", "vacaciones_excepcion": "Excepciones de vacaciones",
            "home_office": "Home office"}
DESCRIPCION_PROCESO = {
    "vacaciones": "Vacaciones por días o por horas",
    "vacaciones_excepcion": "Adelanto de días del siguiente periodo o periodo largo con menos días seguidos",
    "home_office": "Solicitudes de home office",
}
HOME_OFFICE = "home_office"


def etiqueta(aprobador: str, usuario: Usuario | None = None) -> str:
    if aprobador == "usuario" and usuario is not None:
        return usuario.nombre
    return APROBADORES.get(aprobador, aprobador)


def _pasos_iniciales(db: Session, sede: Sede, proceso: str) -> list[str]:
    """La regla que seguía la sede antes de tener el flujo del proceso."""
    if proceso == "vacaciones_excepcion":
        return ["jefe", "gh_elegido"]
    if proceso == "vacaciones":
        return ["jefe"] + (["gh"] if sede.aprobacion_gh_vacaciones else [])
    tipo = db.scalar(select(TipoPermisoSede).where(TipoPermisoSede.sede_id == sede.id, TipoPermisoSede.clave == HOME_OFFICE))
    previo = db.get(FlujoAprobacion, tipo.flujo_id) if tipo is not None and tipo.flujo_id else None
    if previo is not None and previo.activo and previo.pasos:
        return [x.aprobador for x in previo.pasos if x.aprobador != "usuario"] or ["jefe"]
    return ["jefe"] + (["gh"] if sede.aprobacion_gh_permisos else [])


def asegurar_procesos(db: Session, sede_id: int | None):
    """Crea los flujos de los procesos que le falten a la sede (con la regla que ya seguía)."""
    sede = db.get(Sede, sede_id) if sede_id else None
    if sede is None:
        return
    existentes = set(db.scalars(select(FlujoAprobacion.proceso).where(
        FlujoAprobacion.sede_id == sede.id, FlujoAprobacion.proceso.is_not(None))))
    faltan = [k for k in PROCESOS if k not in existentes]
    if not faltan:
        return
    for clave in faltan:
        nombres = set(db.scalars(select(FlujoAprobacion.nombre).where(FlujoAprobacion.sede_id == sede.id)))
        nombre = PROCESOS[clave]
        final, n = nombre, 2
        while final in nombres:
            final, n = f"{nombre} ({n})", n + 1
        f = FlujoAprobacion(sede_id=sede.id, nombre=final, activo=True, proceso=clave, actualizado=ahora())
        for i, a in enumerate(_pasos_iniciales(db, sede, clave), 1):
            f.pasos.append(FlujoPaso(orden=i, aprobador=a, teams=True, si_falta="omitir"))
        db.add(f)
        db.flush()


def ajustar_gh(db: Session, sede_id: int | None, proceso: str, con_gh: bool):
    """La casilla «jefe y después GH» de la política: agrega o quita el paso de GH al final del flujo del proceso."""
    asegurar_procesos(db, sede_id)
    f = db.scalar(select(FlujoAprobacion).where(FlujoAprobacion.sede_id == sede_id, FlujoAprobacion.proceso == proceso))
    if f is None:
        return
    tiene = any(p.aprobador == "gh" for p in f.pasos)
    if con_gh and not tiene:
        f.pasos.append(FlujoPaso(orden=len(f.pasos) + 1, aprobador="gh", teams=True, si_falta="omitir"))
    elif not con_gh and tiene and len(f.pasos) > 1:
        for p in [x for x in f.pasos if x.aprobador == "gh"]:
            f.pasos.remove(p)
        for i, p in enumerate(f.pasos, 1):
            p.orden = i
    else:
        return
    f.actualizado = ahora()
    db.flush()


def flujo_de_proceso(db: Session, sede_id: int | None, proceso: str) -> FlujoAprobacion | None:
    asegurar_procesos(db, sede_id)
    f = db.scalar(select(FlujoAprobacion).where(FlujoAprobacion.sede_id == sede_id, FlujoAprobacion.proceso == proceso))
    return f if f is not None and f.pasos else None


def proceso_de(registro) -> str | None:
    if isinstance(registro, SolicitudVacaciones):
        return "vacaciones_excepcion" if registro.desviacion else "vacaciones"
    if isinstance(registro, Permiso) and registro.tipo == HOME_OFFICE:
        return HOME_OFFICE
    return None


def flujo_de_tipo(db: Session, sede_id: int | None, clave: str) -> FlujoAprobacion | None:
    if clave == HOME_OFFICE:
        return flujo_de_proceso(db, sede_id, HOME_OFFICE)
    t = db.scalar(select(TipoPermisoSede).where(TipoPermisoSede.sede_id == sede_id, TipoPermisoSede.clave == clave))
    f = db.get(FlujoAprobacion, t.flujo_id) if t is not None and t.flujo_id else None
    return f if f is not None and f.activo and f.pasos else None


def flujo_de(db: Session, registro) -> FlujoAprobacion | None:
    emp = registro.usuario or db.get(Usuario, registro.usuario_id)
    if isinstance(registro, SolicitudVacaciones):
        return flujo_de_proceso(db, emp.sede_id, proceso_de(registro))
    return flujo_de_tipo(db, emp.sede_id, registro.tipo)


def pide_gh_elegido(db: Session, sede_id: int | None) -> bool:
    """¿El flujo de excepciones de la sede tiene un paso «GH que elige el empleado»?"""
    f = flujo_de_proceso(db, sede_id, "vacaciones_excepcion")
    return f is None or any(p.aprobador == "gh_elegido" for p in f.pasos)


def resumen(f: FlujoAprobacion | None) -> str:
    return " → ".join(etiqueta(p.aprobador, p.usuario) for p in f.pasos) if f is not None else ""


def _jefes_del_empleado(db: Session, emp: Usuario) -> list[Usuario]:
    from .services import jefes_de_grupo
    ids = ([emp.jefe_id] if emp.jefe_id else []) + jefes_de_grupo(db, emp)
    return [u for i in dict.fromkeys(ids) if (u := db.get(Usuario, i)) is not None]


def candidatos(db: Session, aprobador: str, usuario_id: int | None, registro) -> list[Usuario]:
    """Quién puede aprobar un paso (nunca el propio solicitante ni personas inactivas)."""
    emp = registro.usuario or db.get(Usuario, registro.usuario_id)
    jefe = db.get(Usuario, registro.aprobador_id) if registro.aprobador_id else emp.jefe
    if aprobador == "jefe":
        lista = [jefe]
    elif aprobador == "jefe_del_jefe":
        lista = [jefe.jefe if jefe is not None else None]
    elif aprobador == "gh":
        # Los candidatos «GH» se eligen por rol (GH / Gerencia GH de la sede), no por la función «aprobaciones.sede»
        # del tipo de usuario; quien la tenga puede resolver la solicitud directamente con `gh_puede`.
        from .incapacidades import gh_de_sede
        lista = gh_de_sede(db, emp.sede_id)
    elif aprobador == "gh_elegido":
        elegido = db.get(Usuario, registro.aprobador_gh_id) if getattr(registro, "aprobador_gh_id", None) else None
        if elegido is not None and elegido.activo:
            lista = [elegido]
        else:
            from .services import aprobadores_gh
            lista = aprobadores_gh(db, emp.sede_id)
    elif aprobador == "ti":
        lista = list(db.scalars(select(Usuario).where(Usuario.activo.is_(True), Usuario.puede_ti.is_(True),
                                                      Usuario.sede_id == emp.sede_id)))
    elif aprobador == "usuario":
        lista = [db.get(Usuario, usuario_id) if usuario_id else None]
    else:
        lista = []
    return [u for u in lista if u is not None and u.activo and u.id != emp.id]


def registro_de(paso: PasoSolicitud):
    return paso.permiso if paso.permiso_id else paso.vacacion


def candidatos_paso(db: Session, paso: PasoSolicitud) -> list[Usuario]:
    reg = registro_de(paso)
    if paso.aprobador in INDIVIDUALES:
        u = db.get(Usuario, paso.usuario_id) if paso.usuario_id else None
        lista = [u] if u is not None and u.activo else []
        if paso.aprobador == "jefe":  # también su jefe directo y los jefes de su área o grupo (como sin flujo)
            emp = reg.usuario or db.get(Usuario, reg.usuario_id)
            lista += [j for j in _jefes_del_empleado(db, emp) if j.activo and j.id != emp.id and j not in lista]
        return lista
    return candidatos(db, paso.aprobador, None, reg)


def destinatarios_paso(db: Session, paso: PasoSolicitud) -> list[Usuario]:
    """A quién se le avisa (correo y tarjeta de Teams): en un paso individual, solo a la persona asignada; los demás
    jefes del empleado lo pueden aprobar en SIP-O."""
    if paso.aprobador in INDIVIDUALES and paso.usuario_id:
        u = db.get(Usuario, paso.usuario_id)
        if u is not None and u.activo:
            return [u]
    return candidatos_paso(db, paso)


def iniciar(db: Session, registro):
    """Copia a la solicitud los pasos del flujo que le toca (si tiene) y activa el primero."""
    if registro.pasos or getattr(registro, "registrado_por_id", None):  # ya iniciado, o retardo de caseta
        return
    flujo = flujo_de(db, registro)
    if flujo is None:
        return
    for fp in flujo.pasos:
        lista = candidatos(db, fp.aprobador, fp.usuario_id, registro)
        nombre = etiqueta(fp.aprobador, fp.usuario)
        if not lista and fp.si_falta == "bloquear":
            raise HTTPException(422, f"No hay quién apruebe el paso «{nombre}» del flujo «{flujo.nombre}». "
                                     "Revisa el jefe asignado o pide a GH que ajuste el flujo.")
        individual = fp.aprobador in INDIVIDUALES or (fp.aprobador == "gh_elegido" and len(lista) == 1)
        registro.pasos.append(PasoSolicitud(
            orden=fp.orden, aprobador=fp.aprobador, etiqueta=nombre, teams=fp.teams,
            usuario_id=lista[0].id if lista and individual else None,
            estado=EN_ESPERA if lista else OMITIDO))
    if _activar_siguiente(registro) is None:
        raise HTTPException(422, f"El flujo «{flujo.nombre}» no tiene a nadie que pueda aprobar esta solicitud.")
    _paso_activado(db, registro, inicial=True)


def reiniciar(registro):
    """Al volver a enviar una solicitud (p. ej. editada tras un rechazo) su cadena se arma de nuevo."""
    registro.pasos.clear()


def _clave(registro) -> tuple[str, int]:
    return ("vacaciones" if isinstance(registro, SolicitudVacaciones) else "permisos", registro.id)


def _paso_activado(db: Session, registro, inicial: bool):
    """Aviso por correo al aprobador y, si el paso va a Teams, su tarjeta (el primer paso la genera el envío normal).
    En los procesos (vacaciones, home office) el primer paso no manda correo: al jefe le llega como siempre."""
    if not (inicial and proceso_de(registro)):
        if registro.id is None:
            db.flush()
        db.info.setdefault("flujos_avisar", set()).add(_clave(registro))
    paso = actual(registro)
    if not inicial and paso is not None and paso.teams:
        from .aprobacion_flujo import reencolar as tarjeta_http
        from .sharepoint import reencolar as tarjeta_lista
        tarjeta_http(db, registro)
        tarjeta_lista(db, registro)


def actual(registro) -> PasoSolicitud | None:
    return next((p for p in (getattr(registro, "pasos", None) or []) if p.estado == PENDIENTE), None)


def _activar_siguiente(registro) -> PasoSolicitud | None:
    sig = next((p for p in registro.pasos if p.estado == EN_ESPERA), None)
    if sig is not None:
        sig.estado = PENDIENTE
    return sig


def _decidir(paso: PasoSolicitud, estado: str, actor: Usuario, canal: str, comentario: str | None = None):
    paso.estado, paso.decidido_por_id, paso.fecha, paso.canal = estado, actor.id, datetime.now(), canal
    paso.comentario = (comentario or "").strip() or None


def puede_decidir(actor: Usuario, registro) -> bool:
    """¿Le toca al actor el paso actual? (un super administrador puede cubrir los pasos de GH)"""
    paso = actual(registro)
    if paso is None or actor.id == registro.usuario_id:
        return False
    if actor.rol == ROL_SUPERADMIN and paso.aprobador in ("gh", "gh_elegido"):
        return True
    return any(u.id == actor.id for u in candidatos_paso(object_session(registro), paso))


def gh_puede(actor: Usuario, registro) -> bool:
    """GH resuelve directamente (omite los pasos que faltan); en una excepción de vacaciones no."""
    if getattr(registro, "desviacion", None):
        return False
    return actor.id != registro.usuario_id and \
        gestiona(actor, registro.usuario.sede_id if registro.usuario else None, "aprobaciones.sede")


def aprobar(registro, actor: Usuario, canal: str = "sip", comentario: str | None = None) -> bool:
    """Aprueba el paso actual. Devuelve True si la solicitud quedó validada (era el último paso o la resolvió GH)."""
    db = object_session(registro)
    paso = actual(registro)
    if paso is not None and puede_decidir(actor, registro):
        _decidir(paso, APROBADO, actor, canal, comentario)
        while (sig := _activar_siguiente(registro)) is not None:
            if not any(u.id == actor.id for u in candidatos_paso(db, sig)):
                _paso_activado(db, registro, inicial=False)
                return False
            _decidir(sig, APROBADO, actor, canal, "Aprobado junto con el paso anterior (misma persona).")
    elif gh_puede(actor, registro):
        for p in registro.pasos:
            if p.estado == PENDIENTE:
                _decidir(p, APROBADO, actor, canal, comentario or "Validado directamente por GH.")
            elif p.estado == EN_ESPERA:
                p.estado = OMITIDO
    else:
        no_le_toca(registro, actor, paso)
    registro.estado, registro.revisado_por_id, registro.fecha_revision = VALIDADO, actor.id, datetime.now()
    return True


def no_le_toca(registro, actor: Usuario, paso: PasoSolicitud | None):
    """Error claro cuando el actor intenta aprobar un paso que no es suyo."""
    if paso is None:
        raise HTTPException(400, "Esta solicitud ya no tiene pasos por aprobar.")
    if any(p.decidido_por_id == actor.id and p.estado == APROBADO for p in registro.pasos):
        raise HTTPException(400, f"Ya la aprobaste; falta: {paso.etiqueta}.")
    if getattr(registro, "desviacion", None) and puede(actor, "aprobaciones.sede"):
        if paso.aprobador in ("jefe", "jefe_del_jefe"):
            raise HTTPException(400, "Es una excepción: primero la aprueba su jefe y después GH.")
        if paso.aprobador == "gh_elegido" and paso.usuario is not None:
            raise HTTPException(400, f"Esta excepción la autoriza {paso.usuario.nombre}.")
    raise HTTPException(403, f"Esta solicitud no te toca aprobarla en el paso actual. Le toca a: {paso.etiqueta}.")


def falta_gh(registro) -> bool:
    """Ya aprobó el jefe y el paso actual es de GH (para mostrarla como «Ya aprobó · falta GH»)."""
    paso = actual(registro)
    return paso is not None and paso.aprobador in ("gh", "gh_elegido") and         any(p.estado == APROBADO for p in registro.pasos)


def aprobo_jefe(registro) -> Usuario | None:
    """Quién aprobó el paso del jefe directo en la cadena."""
    return next((p.decidido_por for p in registro.pasos if p.aprobador == "jefe" and p.estado == APROBADO), None)


def rechazar(registro, actor: Usuario, canal: str = "sip", comentario: str | None = None):
    """Marca el rechazo en el paso actual (el estado de la solicitud lo cambia quien llama)."""
    paso = actual(registro)
    if paso is not None:
        _decidir(paso, RECHAZADO, actor, canal, comentario)


def acepta_teams(registro) -> bool:
    """¿El paso actual de la cadena se puede resolver desde Teams?"""
    if not getattr(registro, "pasos", None):
        return True
    paso = actual(registro)
    return paso is not None and paso.teams


def correos_actuales(registro) -> str | None:
    """Correos de quienes aprueban el paso actual, separados por ';' (Power Automate los acepta así)."""
    paso = actual(registro) if getattr(registro, "pasos", None) else None
    if paso is None:
        return None
    correos = [u.email or u.email_personal for u in destinatarios_paso(object_session(registro), paso)]
    return ";".join(dict.fromkeys(c for c in correos if c)) or None


def asignados(user: Usuario, solo_pendientes: bool, modelo=Permiso):
    """Condición SQL de las solicitudes (permisos o vacaciones) que le tocan (o le tocaron) al usuario como aprobador."""
    from .services import del_grupo
    M = modelo
    sin_cadena = ~M.pasos.any()
    legado = and_(or_(M.aprobador_id == user.id, M.usuario_id.in_(del_grupo(user.id))), sin_cadena)
    if solo_pendientes:
        legado = and_(legado, M.aprobado_jefe_id.is_(None))
    if M is SolicitudVacaciones:  # excepción sin cadena: la persona de GH elegida, cuando ya aprobó el jefe
        legado = or_(legado, and_(sin_cadena, M.aprobador_gh_id == user.id, M.aprobado_jefe_id.is_not(None)))
    a_cargo = or_(M.usuario_id.in_(select(Usuario.id).where(Usuario.jefe_id == user.id)),
                  M.usuario_id.in_(del_grupo(user.id)))
    mio = or_(PasoSolicitud.usuario_id == user.id, and_(PasoSolicitud.aprobador == "jefe", a_cargo))
    if getattr(user, "puede_ti", False):
        de_mi_sede = M.usuario_id.in_(select(Usuario.id).where(Usuario.sede_id == user.sede_id))
        mio = or_(mio, and_(PasoSolicitud.aprobador == "ti", de_mi_sede))
    cadena = M.pasos.any(and_(PasoSolicitud.estado == PENDIENTE, mio))
    if solo_pendientes:
        return or_(legado, cadena)
    return or_(legado, cadena, M.pasos.any(PasoSolicitud.decidido_por_id == user.id))


def participa(user: Usuario, registro) -> bool:
    """¿Puede ver la solicitud por ser (o haber sido) aprobador de alguno de sus pasos?"""
    if not registro.pasos:
        return False
    return puede_decidir(user, registro) or any(
        p.usuario_id == user.id or p.decidido_por_id == user.id for p in registro.pasos)


def pasos_out(registro) -> list:
    from .schemas import PasoOut
    return [PasoOut(orden=x.orden, etiqueta=x.etiqueta, estado=x.estado, comentario=x.comentario, canal=x.canal,
                    fecha=x.fecha, decidido_por_nombre=x.decidido_por.nombre if x.decidido_por else None,
                    aprobador_nombre=x.usuario.nombre if x.usuario else None) for x in registro.pasos]


# ---------------- Aviso por correo al aprobador del paso ----------------
def _numero_paso(reg, paso: PasoSolicitud) -> tuple[int, int, str]:
    activos = [x for x in reg.pasos if x.estado != OMITIDO]
    n = next((i for i, x in enumerate(activos, 1) if x is paso), 1)
    previos = [f"{x.etiqueta}: {x.decidido_por.nombre if x.decidido_por else '—'}" for x in reg.pasos if x.estado == APROBADO]
    return n, len(activos), ", ".join(previos)


def mensaje_paso(p: Permiso, paso: PasoSolicitud) -> tuple[str, str, str]:
    from . import correo, tipos_permiso
    db = object_session(p)
    u = p.usuario
    tipo = tipos_permiso.nombre(db, u.sede_id, p.tipo)
    if p.tipo == "permuta":
        from . import permutas
        cuando = " · ".join(permutas.texto(db, p))
    elif tipos_permiso.por_dias(db, u.sede_id, p.tipo):
        cuando = f"{p.fecha:%d/%m/%Y} al {(p.fecha_fin or p.fecha):%d/%m/%Y}"
    else:
        cuando = f"{p.fecha:%d/%m/%Y} de {p.hora_inicio:%H:%M} a {p.hora_fin:%H:%M} ({p.horas:g} h)"
        from . import lotes
        if (dias := lotes.texto_fechas(db, p)):
            cuando = f"{dias} · de {p.hora_inicio:%H:%M} a {p.hora_fin:%H:%M} ({p.horas:g} h cada día)"
    n, total, previos = _numero_paso(p, paso)
    titulo = f"PERMISO POR APROBAR · PASO {n} DE {total}"
    asunto = f"[SIP-O] Permiso por aprobar ({paso.etiqueta}) · {tipo} · {u.nombre}"
    filas = [("Empleado", u.nombre), ("No. de nómina", u.numero_empleado), ("Tipo de permiso", tipo), ("Fecha", cuando),
             ("Motivo", p.motivo or ""), ("Te toca como", paso.etiqueta), ("Ya aprobaron", previos)]
    nota = ("Entra a SIP-O → Por aprobar → Permisos para aprobarlo o rechazarlo"
            + (", o respóndelo desde Teams." if paso.teams else "."))
    html_ = correo._plantilla(titulo, "#a35d00", filas, nota, encabezado="SIP-O · APROBACIÓN DE PERMISO")
    texto = f"{titulo}\n\n" + "\n".join(f"{k}: {v}" for k, v in filas if v) + f"\n\n{nota}\n"
    return asunto, html_, texto


def mensaje_paso_vacaciones(s: SolicitudVacaciones, paso: PasoSolicitud) -> tuple[str, str, str]:
    from . import correo
    u = s.usuario
    n, total, previos = _numero_paso(s, paso)
    que = "EXCEPCIÓN DE VACACIONES" if s.desviacion else "VACACIONES"
    titulo = f"{que} POR APROBAR · PASO {n} DE {total}"
    asunto = f"[SIP-O] {que.capitalize()} por aprobar ({paso.etiqueta}) · {u.nombre}"
    cuando = f"{s.fecha_inicio:%d/%m/%Y} al {s.fecha_fin:%d/%m/%Y}"
    filas = [("Empleado", u.nombre), ("No. de nómina", u.numero_empleado), ("Fechas", cuando),
             ("Días hábiles", str(s.dias_habiles)), ("Comentario", s.comentario or ""), ("Te toca como", paso.etiqueta),
             ("Ya aprobaron", previos)]
    nota = ("Entra a SIP-O → Por aprobar → Vacaciones para aprobarla o rechazarla"
            + (", o respóndela desde Teams." if paso.teams else "."))
    html_ = correo._plantilla(titulo, "#a35d00", filas, nota, encabezado="SIP-O · APROBACIÓN DE VACACIONES")
    texto = f"{titulo}\n\n" + "\n".join(f"{k}: {v}" for k, v in filas if v) + f"\n\n{nota}\n"
    return asunto, html_, texto


def avisar(claves: set):
    """Correo a quienes aprueban el paso actual de cada solicitud (nunca impide la aprobación)."""
    from . import correo
    from .database import SessionLocal
    with SessionLocal() as db:
        for clave in claves:
            tipo, rid = clave if isinstance(clave, tuple) else ("permisos", clave)
            reg = db.get(SolicitudVacaciones if tipo == "vacaciones" else Permiso, rid)
            if reg is None or (tipo == "permisos" and reg.lote and reg.lote != reg.id):
                continue  # día de un lote: el aviso va con el principal
            paso = actual(reg) if reg.estado == SOLICITADO else None
            if paso is None:
                continue
            destinatarios = sorted({c for u in destinatarios_paso(db, paso) if (c := u.email or u.email_personal)})
            sede = reg.usuario.sede
            cfg = correo.config_sede(db, sede)
            if not destinatarios or not cfg.get("CORREO_REMITENTE", "").strip():
                continue
            if tipo == "vacaciones":
                asunto, html_, texto = mensaje_paso_vacaciones(reg, paso)
                notif = NotificacionCorreo(fecha=ahora(), evento="vacaciones_por_aprobar", vacaciones_id=reg.id,
                                           sede_id=sede.id if sede else None, destinatarios=", ".join(destinatarios),
                                           asunto=asunto[:255])
            else:
                asunto, html_, texto = mensaje_paso(reg, paso)
                notif = NotificacionCorreo(fecha=ahora(), evento="permiso_por_aprobar", permiso_id=reg.id,
                                           sede_id=sede.id if sede else None, destinatarios=", ".join(destinatarios),
                                           asunto=asunto[:255])
            db.add(notif)
            db.commit()
            correo._registrar_y_enviar(db, notif, cfg, html_, texto)


def _tras_commit(session: Session):
    ids = session.info.pop("flujos_avisar", None)
    if not ids:
        return
    if SEGUNDO_PLANO:
        threading.Thread(target=avisar, args=(set(ids),), name="sip-flujos", daemon=True).start()
    else:
        avisar(set(ids))


def _tras_rollback(session: Session):
    session.info.pop("flujos_avisar", None)


def activar():
    event.listen(Session, "after_commit", _tras_commit)
    event.listen(Session, "after_rollback", _tras_rollback)
