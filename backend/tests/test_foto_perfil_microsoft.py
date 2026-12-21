"""La foto que se cambia en SIP-O también se pone como foto de perfil de Microsoft (Graph simulado)."""
import base64
import json

import httpx
import pytest
from sqlalchemy import select

from app import fotos, microsoft
from app.config import settings
from app.database import SessionLocal
from app.models import Auditoria, Usuario
from app.seed import main as seed
from tests.test_sharepoint import super_login

seed()
JPEG = b"\xff\xd8\xff\xe0" + b"foto-editada" * 40
DATA_URL = "data:image/jpeg;base64," + base64.b64encode(JPEG).decode()


def _token(roles):
    carga = base64.urlsafe_b64encode(json.dumps({"roles": roles}).encode()).decode().rstrip("=")
    return f"a.{carga}.b"


@pytest.fixture
def graph(monkeypatch):
    for k, v in dict(microsoft_auth_enabled=True, microsoft_graph_enabled=True, microsoft_tenant_id="t",
                     microsoft_client_id="c", microsoft_client_secret="s", microsoft_authority_host="https://login.test",
                     microsoft_graph_url="https://graph.test/v1.0").items():
        monkeypatch.setattr(settings, k, v)
    monkeypatch.setattr(fotos, "SEGUNDO_PLANO", False)
    estado = {"roles": ["User.Read.All", "ProfilePhoto.ReadWrite.All"], "puestas": [], "responder": 200}

    def manejador(req: httpx.Request):
        p = req.url.path
        if p.endswith("/oauth2/v2.0/token"):
            return httpx.Response(200, json={"access_token": _token(estado["roles"]), "expires_in": 3600})
        if req.method == "PUT" and p.endswith("/photo/$value"):
            if estado["responder"] != 200:
                return httpx.Response(estado["responder"], json={"error": {"message": "Denegado"}})
            estado["puestas"].append((p.split("/")[3], req.headers["content-type"], req.content))
            return httpx.Response(200)
        return httpx.Response(404)
    microsoft.transporte = httpx.MockTransport(manejador)
    microsoft._token_app.update(valor=None, expira=0)
    yield estado
    microsoft.transporte = None
    microsoft._token_app.update(valor=None, expira=0)
    with SessionLocal() as db:
        fotos.guardar_a_microsoft(db, False, None)


def _eventos(uid, evento):
    with SessionLocal() as db:
        return [a.detalle for a in db.scalars(select(Auditoria).where(Auditoria.usuario_id == uid, Auditoria.evento == evento))]


def test_foto_editada_va_al_perfil_de_microsoft(graph):
    adm = super_login()
    datos = {"numero_empleado": "FPM-1", "nombre": "Foto Perfil Prueba", "rol": "oficina",
             "email": "foto.perfil@o-tek.com", "fecha_ingreso": "2022-01-10"}
    r = adm.post("/api/usuarios", json=datos)
    assert r.status_code == 201, r.text
    uid = r.json()["id"]

    # Apagado: no se envía
    assert adm.get("/api/fotos-sharepoint/perfil-microsoft").json() == {"activo": False, "graph": True, "permiso": True}
    assert adm.put(f"/api/usuarios/{uid}", json={**datos, "foto": DATA_URL, "foto_a_microsoft": True}).status_code == 200
    assert graph["puestas"] == []

    assert adm.put("/api/fotos-sharepoint/perfil-microsoft", json={"activo": True}).json()["activo"] is True
    # La foto traída de Microsoft (sin foto_a_microsoft) no se regresa
    adm.put(f"/api/usuarios/{uid}", json={**datos, "foto": DATA_URL})
    assert graph["puestas"] == []
    # La que se cambió en SIP-O sí
    assert adm.put(f"/api/usuarios/{uid}", json={**datos, "foto": DATA_URL, "foto_a_microsoft": True}).status_code == 200
    assert graph["puestas"] == [("foto.perfil@o-tek.com", "image/jpeg", JPEG)]
    assert _eventos(uid, "foto_enviada_microsoft")

    # Sin permiso: la foto se guarda en SIP-O igual y el motivo queda en la bitácora
    graph["responder"] = 403
    assert adm.put(f"/api/usuarios/{uid}", json={**datos, "foto": DATA_URL, "foto_a_microsoft": True}).status_code == 200
    assert any("ProfilePhoto.ReadWrite.All" in d for d in _eventos(uid, "foto_microsoft_error"))
    assert adm.get(f"/api/usuarios/{uid}/foto").content == JPEG

    graph["roles"] = ["User.Read.All"]
    microsoft._token_app.update(valor=None, expira=0)
    assert adm.get("/api/fotos-sharepoint/perfil-microsoft").json()["permiso"] is False


def test_foto_nueva_se_ve_sin_esperar_la_cache(graph):
    adm = super_login()
    datos = {"numero_empleado": "FPM-2", "nombre": "Foto Cache Prueba", "rol": "oficina",
             "email": "foto.cache@o-tek.com", "fecha_ingreso": "2022-01-10", "foto": DATA_URL}
    uid = adm.post("/api/usuarios", json=datos).json()["id"]
    r = adm.get(f"/api/usuarios/{uid}/foto")
    assert r.status_code == 200 and "no-cache" in r.headers["cache-control"] and r.headers["etag"]
    assert adm.get(f"/api/usuarios/{uid}/foto", headers={"If-None-Match": r.headers["etag"]}).status_code == 304
    otra = b"\xff\xd8\xff\xe0" + b"otra-foto" * 40
    adm.put(f"/api/usuarios/{uid}", json={**datos, "foto": "data:image/jpeg;base64," + base64.b64encode(otra).decode()})
    r2 = adm.get(f"/api/usuarios/{uid}/foto", headers={"If-None-Match": r.headers["etag"]})
    assert r2.status_code == 200 and r2.content == otra
