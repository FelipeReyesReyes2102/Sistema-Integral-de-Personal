import asyncio
import json
import logging
import os
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from . import aprobacion_flujo, bitacora, config_dinamica, eventos_solicitud, organigrama, rotacion, sharepoint
from . import flujos as flujos_aprobacion
from .config import settings
from .database import SessionLocal, engine
from .migraciones import actualizar_esquema
from .models import ROL_CASETA
from .vista_caseta import limpiar as limpiar_vista_caseta
from .routers import (
    auth, calendario, cancelaciones as cancelaciones_router, catalogos, configuracion, consultas, correo, equipo, permisos,
    politica, rotacion as rotacion_router, sedes, usuarios, vacaciones, bitacora as bitacora_router, sharepoint as sharepoint_router, fotos_sharepoint as fotos_router, caseta_acceso as caseta_acceso_router, caseta_accesos as caseta_accesos_router, caseta_evacuacion as caseta_evacuacion_router,
    aprobacion_flujo as aprobacion_router, tipos_permiso as tipos_permiso_router, flujos as flujos_router, tipos_usuario as tipos_usuario_router, incapacidades as incapacidades_router, caseta as caseta_router, caseta_registro as caseta_registro_router, equipos as equipos_router, estimados as estimados_router, importar as importar_router, manuales as manuales_router, api_externa as api_externa_router, rol as rol_router, horas_extra as horas_extra_router, tipos_empleado as tipos_empleado_router, permutas as permutas_router,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    # En producción las migraciones se ejecutan aparte (python -m app.migrar); en desarrollo, al iniciar.
    if os.environ.get("SIP_MIGRAR_AL_INICIAR", "1") == "1":
        actualizar_esquema(engine)
    _refrescar_config(forzar=True)
    tarea = None
    if os.environ.get("SIP_TAREAS", "1") == "1":  # SIP_TAREAS=0 para desactivarlas (p. ej. en workers extra)
        tarea = asyncio.create_task(_tareas_programadas())
        frecuente = asyncio.create_task(_decisiones_teams())
    yield
    if tarea:
        tarea.cancel()
        frecuente.cancel()


async def _tareas_programadas():
    """Cada 10 minutos: sincroniza la rotación de turnos, envía el aviso semanal de los viernes, reintenta SharePoint y,
    una vez al día, toma el jefe de cada persona del organigrama de Microsoft."""
    while True:
        try:
            await run_in_threadpool(rotacion.tarea_programada)
            await run_in_threadpool(sharepoint.procesar_pendientes)  # reintentos de SharePoint
            await run_in_threadpool(organigrama.tarea_diaria)  # jefes desde el organigrama de Microsoft
        except Exception:  # noqa: BLE001 - la tarea nunca debe tumbar el servidor
            logging.getLogger("sip.tareas").exception("Error en tarea programada")
        await asyncio.sleep(600)


async def _decisiones_teams():
    """Cada minuto: aplica las aprobaciones o rechazos hechos en Teams (escritos por Power Automate en SharePoint)."""
    while True:
        await asyncio.sleep(60)
        try:
            await run_in_threadpool(sharepoint.revisar_decisiones)
            await run_in_threadpool(aprobacion_flujo.tick)
        except Exception:  # noqa: BLE001
            logging.getLogger("sip.tareas").exception("Error al revisar decisiones de Teams")


def _refrescar_config(forzar: bool = False):
    with SessionLocal() as db:
        config_dinamica.refrescar(db, forzar=forzar)


app = FastAPI(title="Vacaciones y Permisos", version="1.0.1", lifespan=lifespan)

# CORS restringido a los orígenes configurados (FRONTEND_ORIGINS); se envían cookies, nunca "*".
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)

bitacora.activar()
sharepoint.activar()
aprobacion_flujo.activar()
flujos_aprobacion.activar()
eventos_solicitud.activar()

for r in (auth, sedes, politica, importar_router, usuarios, catalogos, vacaciones, permisos, calendario, equipo, configuracion, consultas, correo,
          rotacion_router, bitacora_router, sharepoint_router, fotos_router, caseta_acceso_router, caseta_accesos_router, caseta_evacuacion_router, aprobacion_router, tipos_permiso_router, flujos_router, tipos_usuario_router,
          incapacidades_router, cancelaciones_router, caseta_router, caseta_registro_router, equipos_router, estimados_router, manuales_router, api_externa_router, rol_router, tipos_empleado_router, horas_extra_router, permutas_router):
    app.include_router(r.router)


@app.middleware("http")
async def vista_caseta(request: Request, call_next):
    """Al personal de caseta solo le llega el permiso y el nombre corto de la persona (ver vista_caseta.py)."""
    resp = await call_next(request)
    if (not request.url.path.startswith(("/api/caseta", "/api/equipos"))
            or getattr(request.state, "rol", None) != ROL_CASETA
            or "application/json" not in resp.headers.get("content-type", "")):
        return resp
    cuerpo = b"".join([c async for c in resp.body_iterator])
    try:
        nuevo = json.dumps(limpiar_vista_caseta(json.loads(cuerpo)), ensure_ascii=False).encode()
    except ValueError:
        nuevo = cuerpo
    out = Response(nuevo, status_code=resp.status_code, media_type="application/json")
    out.raw_headers = [(k, v) for k, v in resp.raw_headers if k.lower() != b"content-length"] +         [(b"content-length", str(len(nuevo)).encode())]
    return out


@app.middleware("http")
async def config_actualizada(request: Request, call_next):
    """Relee la configuración guardada en la aplicación como máximo cada 30 s (útil con varios workers)."""
    if time.monotonic() - config_dinamica._ultima >= config_dinamica.INTERVALO:
        await run_in_threadpool(_refrescar_config)
    return await call_next(request)


@app.get("/api/health")
def health():
    """Estado del servicio. Indica qué está configurado sin revelar credenciales."""
    try:
        with engine.connect() as c:
            c.execute(text("SELECT 1"))
        bd = "ok"
    except Exception:  # noqa: BLE001
        bd = "error"
    return {
        "ok": bd == "ok",
        "base_datos": bd,
        "microsoft_login_configurado": settings.microsoft_configurado,
        "microsoft_graph_configurado": settings.graph_configurado,
        "password_login": settings.password_login_enabled,
        "cookie_segura": settings.session_cookie_secure,
    }
