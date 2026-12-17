"""Jefe directo de cada persona desde el organigrama de Microsoft (Entra ID), como la intranet.

- Una sola consulta paginada a Graph: `users?$expand=manager($select=id)` con el token de aplicación (User.Read.All).
  Solo cuentan los miembros (no invitados) con la cuenta habilitada; quien tiene faxNumber «0» en AD no es una
  persona (marca manual de cuentas compartidas o de servicio) y queda fuera.
- A cada empleado de SIP-O con cuenta de Microsoft (por su Object ID o, si aún no se vincula, por su correo) se le
  pone como jefe al que dice Microsoft, si ese jefe también está en SIP-O y puede tener gente de su sede.
- No se toca a quien no tiene cuenta de Microsoft (los operarios: su jefe se captura a mano), ni a quien no tiene
  jefe en Microsoft o cuyo jefe no está en SIP-O: se queda con el que tenga y se informa.
- Quien queda con alguien a cargo se marca como jefe (para que pueda aprobar a su equipo).
- Se corre desde Empleados, donde primero se ven los cambios y luego se aplican. La corrida automática de cada día
  está apagada hasta que se activa ahí mismo (clave ORGANIGRAMA_DIARIO de la tabla configuracion).
"""
from __future__ import annotations

import logging
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import microsoft
from .config import settings
from .database import SessionLocal
from .models import ConfiguracionApp, Usuario
from .security import ahora, auditar
from .sedes import admin_permite

log = logging.getLogger("sip.organigrama")

_CAMPOS = "id,displayName,mail,userPrincipalName,accountEnabled,userType,faxNumber"


def cuentas_microsoft(token: str | None = None) -> list[dict]:
    """Personas del directorio de Microsoft con el Object ID de su jefe (`jefe_oid`)."""
    token = token or microsoft.token_aplicacion()
    ruta = f"users?$select={_CAMPOS}&$expand=manager($select=id)&$top=999"
    cuentas: list[dict] = []
    for _ in range(100):  # paginación (hasta ~100 mil cuentas)
        try:
            r = microsoft._graph(ruta, token)
        except Exception as e:  # noqa: BLE001 - red o certificado
            raise microsoft.ErrorMicrosoft("red", "Microsoft Graph no respondió.", 502) from e
        if r.status_code == 403:
            raise microsoft.ErrorMicrosoft("sin_permiso", "La aplicación no tiene el permiso User.Read.All con "
                                           "consentimiento de administrador en Microsoft Entra ID.", 502)
        if r.status_code != 200:
            raise microsoft.ErrorMicrosoft("graph", f"Microsoft Graph devolvió un error ({r.status_code}).", 502)
        datos = r.json()
        for u in datos.get("value", []):
            if u.get("userType", "Member") != "Member" or not u.get("accountEnabled", True):
                continue
            if str(u.get("faxNumber") or "").strip() == "0":
                continue
            cuentas.append({
                "oid": (u.get("id") or "").lower(),
                "nombre": u.get("displayName"),
                "correos": {c.lower() for c in (u.get("mail"), u.get("userPrincipalName")) if c},
                "jefe_oid": ((u.get("manager") or {}).get("id") or "").lower() or None,
            })
        siguiente = datos.get("@odata.nextLink")
        if not siguiente:
            break
        ruta = siguiente.split("/v1.0/", 1)[-1] if "/v1.0/" in siguiente else siguiente
    return cuentas


def sincronizar(db: Session, aplicar: bool = True, actor_id: int | None = None, cuentas: list[dict] | None = None) -> dict:
    """Compara el jefe de cada persona con el de Microsoft; con `aplicar`, guarda los cambios."""
    if cuentas is None:
        cuentas = cuentas_microsoft()
    usuarios = list(db.scalars(select(Usuario).where(Usuario.activo.is_(True))))
    por_oid = {u.microsoft_oid.lower(): u for u in usuarios if u.microsoft_oid}
    # Solo el correo corporativo: el personal no es una cuenta de Microsoft de la empresa
    por_correo = {u.email.lower(): u for u in usuarios if u.email}
    cuenta_de = {c["oid"]: c for c in cuentas}

    def en_sip(c: dict | None) -> Usuario | None:
        if not c:
            return None
        return por_oid.get(c["oid"]) or next((por_correo[x] for x in c["correos"] if x in por_correo), None)

    res = {"revisados": 0, "cambios": [], "nuevos_jefes": [], "sin_jefe_en_microsoft": [], "jefe_fuera_de_sip": [],
           "otra_sede": [], "aplicado": aplicar}
    vistos: set[int] = set()
    nuevos_jefes: dict[int, Usuario] = {}
    for c in cuentas:
        u = en_sip(c)
        if not u or u.id in vistos:
            continue
        vistos.add(u.id)
        res["revisados"] += 1
        if not c["jefe_oid"]:
            res["sin_jefe_en_microsoft"].append(u.nombre)
            continue
        jefe = por_oid.get(c["jefe_oid"]) or en_sip(cuenta_de.get(c["jefe_oid"]))
        if not jefe:
            nombre_jefe = (cuenta_de.get(c["jefe_oid"]) or {}).get("nombre") or "?"
            res["jefe_fuera_de_sip"].append({"usuario": u.nombre, "jefe": nombre_jefe})
            continue
        if jefe.id == u.id:
            continue
        if not (jefe.sede_id == u.sede_id or admin_permite(jefe, u.sede_id)):
            res["otra_sede"].append({"usuario": u.nombre, "jefe": jefe.nombre})
            continue
        if u.jefe_id == jefe.id:
            if not jefe.es_jefe:
                nuevos_jefes[jefe.id] = jefe
            continue
        antes = db.get(Usuario, u.jefe_id).nombre if u.jefe_id else None
        res["cambios"].append({"usuario_id": u.id, "usuario": u.nombre, "antes": antes, "despues": jefe.nombre})
        if not jefe.es_jefe:
            nuevos_jefes[jefe.id] = jefe
        if aplicar:
            u.jefe_id = jefe.id
            auditar(db, "jefe_desde_microsoft", usuario_id=u.id, actor_id=actor_id,
                    detalle=f"{antes or 'sin jefe'} → {jefe.nombre} (organigrama de Microsoft)")
    res["nuevos_jefes"] = sorted(j.nombre for j in nuevos_jefes.values())
    if aplicar:
        for j in nuevos_jefes.values():
            j.es_jefe = True
            auditar(db, "jefe_marcado_desde_microsoft", usuario_id=j.id, actor_id=actor_id,
                    detalle="Tiene personas a cargo en el organigrama de Microsoft")
        db.commit()
    # Empleados activos sin cuenta de Microsoft: su jefe se captura a mano
    res["sin_cuenta"] = sum(1 for u in usuarios if u.id not in vistos)
    for k in ("sin_jefe_en_microsoft",):
        res[k].sort()
    return res


_ultima = {"fecha": None}


CLAVE_DIARIO = "ORGANIGRAMA_DIARIO"


def diario_activo(db: Session) -> bool:
    """¿Se aplica el organigrama solo cada día? Apagado mientras no se active desde Empleados."""
    fila = db.get(ConfiguracionApp, CLAVE_DIARIO)
    return bool(fila and fila.valor == "true")


def poner_diario(db: Session, activo: bool, actor_id: int | None = None) -> bool:
    fila = db.get(ConfiguracionApp, CLAVE_DIARIO) or ConfiguracionApp(clave=CLAVE_DIARIO, cifrado=False)
    fila.valor = "true" if activo else "false"
    fila.actualizado = ahora()
    fila.actualizado_por_id = actor_id
    db.add(fila)
    auditar(db, "organigrama_diario", actor_id=actor_id,
            detalle="Organigrama de Microsoft cada día: " + ("activado" if activo else "apagado"))
    db.commit()
    return activo


def tarea_diaria(hoy: date | None = None) -> dict | None:
    """Una vez al día (desde las tareas programadas): aplica el organigrama de Microsoft si Graph está configurado
    y la corrida diaria está activada."""
    hoy = hoy or date.today()
    if _ultima["fecha"] == hoy or not settings.graph_configurado:
        return None
    with SessionLocal() as db:
        if not diario_activo(db):
            return None
        _ultima["fecha"] = hoy  # se marca antes para no repetir si Microsoft falla
        res = sincronizar(db, aplicar=True)
    log.info("Organigrama de Microsoft: %s revisados, %s cambio(s) de jefe, %s nuevo(s) jefe(s)",
             res["revisados"], len(res["cambios"]), len(res["nuevos_jefes"]))
    return res
