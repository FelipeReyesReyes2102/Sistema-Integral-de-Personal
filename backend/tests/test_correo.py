"""Avisos por correo a caseta: configuración, envío al autorizar/cancelar, errores, reintento y Graph."""
import smtplib
from datetime import date, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from app import correo, microsoft
from app.config import settings
from app.database import SessionLocal
from app.main import app
from app.models import ConfiguracionApp, Sede, Usuario
from app.security import hash_password
from app.sedes import sede_principal
from app.seed import main as seed

FIRMA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
ENVIADOS: list = []
FALLA = {"activa": False}


class SMTPFalso:
    """Servidor SMTP simulado: guarda los mensajes en ENVIADOS."""
    def __init__(self, host, puerto, timeout=None, context=None):
        self.host, self.puerto = host, puerto

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self, context=None):
        pass

    def login(self, usuario, password):
        if FALLA["activa"]:
            raise smtplib.SMTPAuthenticationError(535, b"bad credentials")
        assert password == "clave-smtp"

    def send_message(self, msg):
        ENVIADOS.append(msg)


def entrar(email, pwd="Cambiar123"):
    c = TestClient(app)
    assert c.post("/api/auth/login-json", json={"usuario": email, "password": pwd}).status_code == 200
    c.headers["X-CSRF-Token"] = c.cookies["sip_csrf"]
    return c


def superadmin():
    """El servidor de correo es común a todas las sedes: solo lo configura un super administrador."""
    with SessionLocal() as db:
        if not db.query(Usuario).filter(Usuario.email == "super.correo@o-tek.com").first():
            db.add(Usuario(numero_empleado="SC-1", nombre="Super Correo", email="super.correo@o-tek.com", rol="superadmin",
                           password_hash=hash_password("Super123x"), fecha_ingreso=date(2020, 1, 1),
                           sede_id=sede_principal(db).id))
            db.commit()
    return entrar("super.correo@o-tek.com", "Super123x")


CONFIG = {"caseta_activo": True, "caseta_destinatarios": "caseta1@o-tek.com, caseta2@o-tek.com",
          "caseta_tipos": ["llegada_tarde", "salida_temprana", "salida_intermedia"], "metodo": "smtp",
          "remitente": "avisos@o-tek.com", "remitente_nombre": "SIP-O", "smtp_host": "smtp.o-tek.com",
          "smtp_puerto": 587, "smtp_seguridad": "starttls", "smtp_usuario": "avisos@o-tek.com",
          "smtp_password": "clave-smtp"}


@pytest.fixture(autouse=True)
def entorno(monkeypatch):
    seed()
    monkeypatch.setattr(correo.smtplib, "SMTP", SMTPFalso)
    ENVIADOS.clear()
    FALLA["activa"] = False
    yield
    with SessionLocal() as db:
        correo.guardar(db, {k: None for k in correo.CLAVES}, None)
        for sede in db.query(Sede):
            sede.caseta_activo, sede.caseta_destinatarios = False, ""
        db.commit()
    microsoft.transporte = None


def permiso_de_carlos(tipo="salida_temprana", dias=3):
    carlos = entrar("carlos@empresa.com")
    for extra in range(0, 30):  # el primer día laboral de su ciclo de planta desde la fecha pedida
        fecha = date.today() + timedelta(days=dias + extra)
        datos = {"tipo": tipo, "fecha": str(fecha), "motivo": "Trámite", "tipo_nomina": "con_goce", "firma": FIRMA, "enviar": True}
        if tipo == "home_office":
            datos["fecha_fin"] = str(fecha + timedelta(days=2))
        else:
            datos.update(hora_inicio="15:00", hora_fin="19:00")
        r = carlos.post("/api/permisos", json=datos)
        if r.status_code != 422 or not ("laboral" in r.text or "ya tienes" in r.text.lower()):
            break
    assert r.status_code == 201, r.text
    return r.json()


def test_configuracion_validaciones_y_secreto():
    admin = superadmin()
    r = admin.put("/api/admin/correo", json={**CONFIG, "caseta_destinatarios": ""})
    assert r.status_code == 422 and "caseta" in r.text
    assert admin.put("/api/admin/correo", json={**CONFIG, "caseta_destinatarios": "no-es-correo"}).status_code == 422
    r = admin.put("/api/admin/correo", json=CONFIG)
    assert r.status_code == 200 and "clave-smtp" not in r.text and r.json()["password_configurada"]
    with SessionLocal() as db:
        sede = sede_principal(db)
        assert sede.smtp_password and "clave-smtp" not in sede.smtp_password  # cifrada en la sede
    assert entrar("ana@empresa.com").get("/api/admin/correo").status_code == 403
    # El GH de la sede configura su propio correo de envío
    admin = entrar("admin@empresa.com", "Admin123")
    r = admin.put("/api/admin/correo", json={**CONFIG, "smtp_host": "otro.servidor.com", "caseta_destinatarios": "c@o-tek.com"})
    assert r.status_code == 200 and r.json()["smtp_host"] == "otro.servidor.com" and r.json()["caseta_destinatarios"] == "c@o-tek.com"
    admin.put("/api/admin/correo", json=CONFIG)


def test_aviso_a_caseta_al_autorizar_y_al_cancelar():
    admin = superadmin()
    admin.put("/api/admin/correo", json=CONFIG)
    p = permiso_de_carlos()
    laura = entrar("laura@empresa.com")
    assert laura.post(f"/api/permisos/{p['id']}/validar", json={}).json()["estado"] == "validado"
    assert len(ENVIADOS) == 1
    msg = ENVIADOS[0]
    assert "Autorizado" in msg["Subject"] and "Carlos Pérez" in msg["Subject"]
    assert msg["To"] == "caseta1@o-tek.com, caseta2@o-tek.com"
    cuerpo = msg.get_body(("plain",)).get_content()
    assert "2001" in cuerpo and "15:00 a 19:00" in cuerpo and "Laura Martínez" in cuerpo
    hist = admin.get("/api/admin/correo/historial").json()
    assert hist[0]["estado"] == "enviado" and hist[0]["empleado"] == "Carlos Pérez"

    # Cancelación de un permiso ya autorizado: también se avisa
    admin.post(f"/api/permisos/{p['id']}/cancelar")
    assert len(ENVIADOS) == 2 and "Cancelado" in ENVIADOS[1]["Subject"]


def test_tipos_no_seleccionados_no_avisan():
    admin = superadmin()
    admin.put("/api/admin/correo", json=CONFIG)  # home office no está en los tipos
    p = permiso_de_carlos("home_office", dias=40)
    entrar("laura@empresa.com").post(f"/api/permisos/{p['id']}/validar", json={})
    assert ENVIADOS == []


def test_error_de_envio_no_bloquea_y_se_puede_reintentar():
    admin = superadmin()
    admin.put("/api/admin/correo", json=CONFIG)
    FALLA["activa"] = True
    p = permiso_de_carlos("llegada_tarde", dias=5)
    r = entrar("laura@empresa.com").post(f"/api/permisos/{p['id']}/validar", json={})
    assert r.json()["estado"] == "validado"  # la autorización no depende del correo
    n = admin.get("/api/admin/correo/historial").json()[0]
    assert n["estado"] == "error" and "usuario o la contraseña" in n["error"]
    FALLA["activa"] = False
    assert admin.post(f"/api/admin/correo/historial/{n['id']}/reintentar").json()["ok"] is True
    assert len(ENVIADOS) == 1


def test_correo_de_prueba():
    admin = superadmin()
    admin.put("/api/admin/correo", json=CONFIG)
    r = admin.post("/api/admin/correo/prueba", json={"destinatario": "yo@o-tek.com"}).json()
    assert r["ok"] and ENVIADOS[0]["To"] == "yo@o-tek.com" and "prueba" in ENVIADOS[0]["Subject"]


def test_envio_por_microsoft_365(monkeypatch):
    for k, v in dict(microsoft_auth_enabled=True, microsoft_graph_enabled=True, microsoft_tenant_id="t",
                     microsoft_client_id="c", microsoft_client_secret="s",
                     microsoft_authority_host="https://login.test", microsoft_graph_url="https://graph.test/v1.0").items():
        monkeypatch.setattr(settings, k, v)
    enviados = []

    def manejador(req: httpx.Request):
        if req.url.path.endswith("/oauth2/v2.0/token"):
            return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
        if req.url.path.endswith("/sendMail"):
            enviados.append(req.url.path)
            return httpx.Response(202) if "avisos@" in req.url.path else httpx.Response(403)
        return httpx.Response(404)
    microsoft.transporte = httpx.MockTransport(manejador)
    microsoft._token_app.update(valor=None, expira=0)
    admin = superadmin()
    admin.put("/api/admin/correo", json={**CONFIG, "metodo": "graph"})
    assert admin.post("/api/admin/correo/prueba", json={}).json()["ok"] is True
    assert enviados == ["/v1.0/users/avisos@o-tek.com/sendMail"]
    admin.put("/api/admin/correo", json={**CONFIG, "metodo": "graph", "remitente": "otro@o-tek.com"})
    r = admin.post("/api/admin/correo/prueba", json={}).json()
    assert r["ok"] is False and "Mail.Send" in r["error"]


def test_graph_renueva_token_en_cache_sin_mail_send(monkeypatch):
    """Si el token en caché se emitió antes del consentimiento, un 403 provoca pedir un token nuevo y reintentar."""
    for k, v in dict(microsoft_auth_enabled=True, microsoft_graph_enabled=True, microsoft_tenant_id="t",
                     microsoft_client_id="c", microsoft_client_secret="s",
                     microsoft_authority_host="https://login.test", microsoft_graph_url="https://graph.test/v1.0").items():
        monkeypatch.setattr(settings, k, v)
    llamadas = []

    def manejador(req: httpx.Request):
        if req.url.path.endswith("/oauth2/v2.0/token"):
            return httpx.Response(200, json={"access_token": "nuevo", "expires_in": 3600})
        if req.url.path.endswith("/sendMail"):
            llamadas.append(req.headers["Authorization"])
            if req.headers["Authorization"] == "Bearer viejo":
                return httpx.Response(403, json={"error": {"code": "ErrorAccessDenied", "message": "Access is denied."}})
            return httpx.Response(202)
        return httpx.Response(404)
    microsoft.transporte = httpx.MockTransport(manejador)
    microsoft._token_app.update(valor="viejo", expira=9e12)
    admin = superadmin()
    admin.put("/api/admin/correo", json={**CONFIG, "metodo": "graph"})
    assert admin.post("/api/admin/correo/prueba", json={}).json()["ok"] is True
    assert llamadas == ["Bearer viejo", "Bearer nuevo"]


def test_cada_sede_tiene_su_correo():
    from app import correo as c
    su = superadmin()
    assert su.put("/api/admin/correo", json=CONFIG).status_code == 200
    with SessionLocal() as db:
        otra = Sede(nombre="Sede correo prueba", zona_horaria="America/Bogota")
        db.add(otra)
        db.commit()
        oid = otra.id
    su.headers["X-Sede-Id"] = str(oid)
    r = su.put("/api/admin/correo", json={**CONFIG, "remitente": "caseta.bogota@o-tek.com", "smtp_host": "smtp.bogota.com",
                                         "smtp_password": "otra-clave"})
    assert r.status_code == 200 and r.json()["remitente"] == "caseta.bogota@o-tek.com" and "otra-clave" not in r.text
    del su.headers["X-Sede-Id"]
    with SessionLocal() as db:
        cfg_o = c.config_sede(db, db.get(Sede, oid))
        cfg_m = c.config_sede(db, sede_principal(db))
    assert cfg_o["CORREO_SMTP_HOST"] == "smtp.bogota.com" and cfg_o["CORREO_SMTP_PASSWORD"] == "otra-clave"
    assert cfg_m["CORREO_SMTP_HOST"] == "smtp.o-tek.com" and cfg_m["CORREO_REMITENTE"] == "avisos@o-tek.com"
    e = su.get("/api/bitacora", params={"seccion": "configuracion", "entidad": "Sede", "q": "Sede correo prueba"}).json()["items"][0]
    assert {"campo": "Contraseña SMTP", "antes": None, "despues": "(valor oculto)"} in e["cambios"]


def _vacaciones_validadas(email, inicio, estado="validado"):
    """Solicitud de vacaciones ya aprobada por el jefe (creada directo en la base); con estado «solicitado», le falta GH."""
    from app.models import SolicitudVacaciones
    from app.services import sincronizar_periodos
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == email).one()
        p = max(sincronizar_periodos(db, u), key=lambda x: x.numero)
        jefe = u.jefe or db.query(Usuario).filter(Usuario.email == "admin@empresa.com").one()
        s = SolicitudVacaciones(usuario_id=u.id, periodo_id=p.id, fecha_inicio=inicio, fecha_fin=inicio, dias_habiles=1,
                                horas=p.horas_por_dia, estado=estado, aprobador_id=jefe.id, aprobado_jefe_id=jefe.id,
                                revisado_por_id=jefe.id if estado == "validado" else None)
        db.add(s)
        db.commit()
        return s.id, jefe.email


def test_empleado_cancela_vacaciones_aprobadas_y_avisa_a_jefe_y_gh():
    superadmin().put("/api/admin/correo", json=CONFIG)
    ana = entrar("ana@empresa.com")
    # Ya aprobadas por completo: solo pide la cancelación (siguen aprobadas hasta que la autoricen); sin correo
    sid0, _ = _vacaciones_validadas("ana@empresa.com", date.today() + timedelta(days=11))
    r = ana.post(f"/api/vacaciones/{sid0}/cancelar")
    assert r.status_code == 200 and r.json()["estado"] == "validado"
    r = entrar("admin@empresa.com", "Admin123").post(f"/api/cancelaciones/vacaciones/{sid0}/autorizar")
    assert r.status_code == 200 and r.json()["estado"] == "cancelado"
    assert len(ENVIADOS) == 0

    # Ya las aprobó el jefe y falta GH: se cancelan en el momento y se avisa al jefe y a GH
    sid, correo_jefe = _vacaciones_validadas("ana@empresa.com", date.today() + timedelta(days=10), estado="solicitado")
    r = ana.post(f"/api/vacaciones/{sid}/cancelar")
    assert r.status_code == 200 and r.json()["estado"] == "cancelado"
    assert len(ENVIADOS) == 1
    msg = ENVIADOS[0]
    assert "Vacaciones canceladas" in msg["Subject"] and "Ana López" in msg["Subject"]
    destinatarios = msg["To"].lower()
    assert correo_jefe.lower() in destinatarios and "admin@empresa.com" in destinatarios
    assert "ana@empresa.com" not in destinatarios
    hist = superadmin().get("/api/admin/correo/historial").json()
    assert hist[0]["evento"] == "vacaciones_canceladas" and hist[0]["empleado"] == "Ana López"

    # Si ya empezaron, el empleado ya no puede cancelarlas
    sid2, _ = _vacaciones_validadas("ana@empresa.com", date.today())
    r = ana.post(f"/api/vacaciones/{sid2}/cancelar")
    assert r.status_code == 400 and "ya empezaron" in r.text
    assert len(ENVIADOS) == 1
