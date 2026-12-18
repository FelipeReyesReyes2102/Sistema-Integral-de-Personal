"""App de Caseta sin contraseña: personal registrado por GH y dispositivos autorizados con código."""
from datetime import timedelta

from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.main import app
from app.models import DispositivoCaseta, Usuario
from app.seed import main as seed
from tests.test_api import login

seed()


def _gh():
    return login("admin@empresa.com", "Admin123")


def test_flujo_completo_dispositivo_y_personal():
    gh = _gh()
    r = gh.post("/api/admin/caseta/personal", json={"nombre": "  Pedro   Guardia Ruiz "})
    assert r.status_code == 200, r.text
    pedro = next(p for p in r.json()["personal"] if p["nombre"] == "Pedro Guardia Ruiz")
    assert pedro["numero_empleado"].startswith("CAS-") and pedro["activo"]

    r = gh.post("/api/admin/caseta/dispositivos", json={"nombre": "Tablet caseta norte"})
    assert r.status_code == 200, r.text
    codigo, disp_id = r.json()["codigo"], r.json()["codigo_para"]
    assert len(codigo) == 9 and codigo[4] == "-"

    tablet = TestClient(app)
    assert tablet.get("/api/caseta-acceso/estado").json() == {"dispositivo": None, "personal": []}
    assert tablet.post("/api/caseta-acceso/entrar", json={"usuario_id": pedro["id"]}).status_code == 401
    assert tablet.post("/api/caseta-acceso/activar", json={"codigo": "AAAA-BBBB"}).status_code == 400

    r = tablet.post("/api/caseta-acceso/activar", json={"codigo": codigo.lower().replace("-", " ")})
    assert r.status_code == 200, r.text
    assert any(p["id"] == pedro["id"] for p in r.json()["personal"])
    # El código es de un solo uso
    assert TestClient(app).post("/api/caseta-acceso/activar", json={"codigo": codigo}).status_code == 400

    # Solo personal de caseta de la sede del dispositivo
    with SessionLocal() as db:
        ana = db.query(Usuario).filter(Usuario.email == "ana@empresa.com").first().id
    assert tablet.post("/api/caseta-acceso/entrar", json={"usuario_id": ana}).status_code == 403

    r = tablet.post("/api/caseta-acceso/entrar", json={"usuario_id": pedro["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["role"] == "caseta" and r.json()["auth_method"] == "dispositivo"
    tablet.headers["X-CSRF-Token"] = tablet.cookies["sip_csrf"]
    assert tablet.get("/api/auth/me").json()["display_name"] == "Pedro Guardia Ruiz"
    assert tablet.get("/api/caseta/hoy").status_code == 200
    # No puede entrar a pantallas de administración
    assert tablet.get("/api/admin/caseta").status_code == 403

    # Revocar el dispositivo cierra la sesión y deja de mostrar el personal
    assert gh.delete(f"/api/admin/caseta/dispositivos/{disp_id}").status_code == 200
    assert tablet.get("/api/auth/me").status_code == 401
    assert tablet.get("/api/caseta-acceso/estado").json()["dispositivo"] is None


def test_codigo_vencido_y_personal_inactivo():
    gh = _gh()
    d = gh.post("/api/admin/caseta/dispositivos", json={"nombre": "Celular caseta"}).json()
    with SessionLocal() as db:
        disp = db.get(DispositivoCaseta, d["codigo_para"])
        disp.codigo_expira = disp.codigo_expira - timedelta(minutes=30)
        db.commit()
    tel = TestClient(app)
    assert tel.post("/api/caseta-acceso/activar", json={"codigo": d["codigo"]}).status_code == 400
    # Código nuevo
    d = gh.post(f"/api/admin/caseta/dispositivos/{d['codigo_para']}/codigo").json()
    assert tel.post("/api/caseta-acceso/activar", json={"codigo": d["codigo"]}).status_code == 200

    p = gh.post("/api/admin/caseta/personal", json={"nombre": "Laura Vigilante"}).json()
    laura = next(x for x in p["personal"] if x["nombre"] == "Laura Vigilante")
    assert tel.post("/api/caseta-acceso/entrar", json={"usuario_id": laura["id"]}).status_code == 200
    gh.put(f"/api/admin/caseta/personal/{laura['id']}", json={"activo": False})
    assert all(x["id"] != laura["id"] for x in tel.get("/api/caseta-acceso/estado").json()["personal"])
    assert tel.post("/api/caseta-acceso/entrar", json={"usuario_id": laura["id"]}).status_code == 403


def test_solo_gh_configura():
    ana = login("ana@empresa.com", "Cambiar123")
    assert ana.get("/api/admin/caseta").status_code == 403
    assert ana.post("/api/admin/caseta/dispositivos", json={"nombre": "x1"}).status_code == 403


def test_cambiar_de_usuario_cierra_la_sesion_anterior():
    from app.models import Sesion
    gh = _gh()
    d = gh.post("/api/admin/caseta/dispositivos", json={"nombre": "Celular cambio"}).json()
    nombres = ("Rosa Turno Uno", "Mario Turno Dos")
    for n in nombres:
        gh.post("/api/admin/caseta/personal", json={"nombre": n})
    personal = gh.get("/api/admin/caseta").json()["personal"]
    rosa, mario = (next(p for p in personal if p["nombre"] == n)["id"] for n in nombres)
    tel = TestClient(app)
    assert tel.post("/api/caseta-acceso/activar", json={"codigo": d["codigo"]}).status_code == 200
    assert tel.post("/api/caseta-acceso/entrar", json={"usuario_id": rosa}).status_code == 200
    tel.headers["X-CSRF-Token"] = tel.cookies["sip_csrf"]
    # Desde el menú de la app: elige a otra persona en turno
    r = tel.post("/api/caseta-acceso/entrar", json={"usuario_id": mario})
    assert r.status_code == 200, r.text
    tel.headers["X-CSRF-Token"] = tel.cookies["sip_csrf"]
    assert tel.get("/api/auth/me").json()["display_name"] == "Mario Turno Dos"
    with SessionLocal() as db:
        assert db.query(Sesion).filter(Sesion.usuario_id == rosa).count() == 0
