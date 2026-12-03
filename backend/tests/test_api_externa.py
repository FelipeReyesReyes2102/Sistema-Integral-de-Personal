"""API externa de solo lectura: claves de API del super administrador; empleados, saldos y celebraciones."""
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.main import app
from app.models import Auditoria, ClaveApi, Sede, Usuario
from app.seed import main as seed
from tests.test_api import login
from tests.test_superadmin import crear_super, entrar

seed()
URL = "/api/externa/v1"


def _externo(clave):
    c = TestClient(app)
    c.headers["Authorization"] = f"Bearer {clave}"
    return c


def test_claves_y_consulta_de_empleados():
    crear_super()
    root = entrar("root@empresa.com", "Root12345")
    adm = login("admin@empresa.com", "Admin123")
    # Solo el super administrador administra claves
    assert adm.get("/api/claves-api").status_code == 403
    assert adm.post("/api/claves-api", json={"nombre": "Intranet"}).status_code == 403

    r = root.post("/api/claves-api", json={"nombre": "Intranet"})
    assert r.status_code == 201, r.text
    nueva = r.json()
    clave = nueva["clave"]
    assert clave.startswith("sipo_") and len(clave) > 40 and nueva["prefijo"] == clave[:12]
    # El listado nunca devuelve la clave completa y la base solo guarda la huella
    assert all("clave" not in c for c in root.get("/api/claves-api").json())
    with SessionLocal() as db:
        assert clave not in {c.huella for c in db.query(ClaveApi)}
        assert db.query(Auditoria).filter(Auditoria.evento == "clave_api_creada").count() >= 1

    # Sin clave, con una clave falsa o con la sesión del navegador: no
    assert TestClient(app).get(f"{URL}/empleados").status_code == 401
    assert _externo("sipo_falsa").get(f"{URL}/empleados").status_code == 401
    assert adm.get(f"{URL}/empleados").status_code == 401

    ext = _externo(clave)
    r = ext.get(f"{URL}/empleados", params={"por_pagina": 500})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["total"] >= 1 and d["empleados"]
    ana = next(e for e in d["empleados"] if e["email"] == "ana@empresa.com")
    assert {"numero_empleado", "nombre", "sede", "fecha_ingreso", "antiguedad_anios", "cumpleanos", "aniversario",
            "vacaciones"} <= set(ana)
    assert "dias_disponibles" in ana["vacaciones"] and isinstance(ana["vacaciones"]["periodos"], list)
    # Nunca datos personales sensibles ni el año de nacimiento
    texto = r.text
    for prohibido in ("password", "telefono", "direccion", "contacto", "fecha_nacimiento", "foto", "email_personal"):
        assert prohibido not in texto, prohibido
    if ana["cumpleanos"]:
        assert set(ana["cumpleanos"]) == {"dia", "mes", "proximo"}
    # El X-API-Key también sirve; búsqueda y uno por número de empleado
    c2 = TestClient(app)
    c2.headers["X-API-Key"] = clave
    assert c2.get(f"{URL}/empleados", params={"q": "ana@empresa", "vacaciones": False}).json()["total"] == 1
    r = ext.get(f"{URL}/empleados/{ana['numero_empleado']}")
    assert r.status_code == 200 and r.json()["nombre"] == ana["nombre"]
    assert ext.get(f"{URL}/empleados/NO-EXISTE-999").status_code == 404
    # Solo lectura
    assert ext.post(f"{URL}/empleados", json={}).status_code == 405

    # Revocada: deja de funcionar
    assert root.delete(f"/api/claves-api/{nueva['id']}").json()["activa"] is False
    assert ext.get(f"{URL}/empleados").status_code == 401


def test_clave_limitada_a_una_sede_y_celebraciones():
    crear_super()
    root = entrar("root@empresa.com", "Root12345")
    hoy = date.today()
    with SessionLocal() as db:
        s = db.query(Sede).filter(Sede.nombre == "Sede API externa").first()
        if not s:
            s = Sede(nombre="Sede API externa", zona_horaria="America/Mexico_City")
            db.add(s)
            db.flush()
        db.query(Usuario).filter(Usuario.numero_empleado.in_(["API-1", "API-2"])).delete()
        manana = hoy + timedelta(days=1)
        while manana.day > 28:
            manana += timedelta(days=1)
        db.add(Usuario(numero_empleado="API-1", nombre="Persona Uno", email="api1@empresa.com", password_hash="x",
                       rol="oficina", sede_id=s.id, fecha_ingreso=date(hoy.year - 3, manana.month, manana.day),
                       fecha_nacimiento=date(1990, manana.month, manana.day)))
        db.add(Usuario(numero_empleado="API-2", nombre="Persona Inactiva", email="api2@empresa.com", password_hash="x",
                       rol="oficina", sede_id=s.id, fecha_ingreso=date(2020, 1, 1), activo=False))
        db.commit()
        sid = s.id
    clave = root.post("/api/claves-api", json={"nombre": "Solo una sede", "sede_id": sid}).json()["clave"]
    ext = _externo(clave)
    d = ext.get(f"{URL}/empleados").json()
    assert [e["numero_empleado"] for e in d["empleados"]] == ["API-1"]
    assert {e["numero_empleado"] for e in ext.get(f"{URL}/empleados", params={"incluir_inactivos": True}).json()["empleados"]} == {"API-1", "API-2"}
    assert ext.get(f"{URL}/empleados", params={"sede_id": sid + 999}).status_code == 403
    assert ext.get(f"{URL}/empleados/ANA-NO-ES-DE-ESTA-SEDE").status_code == 404

    cel = ext.get(f"{URL}/celebraciones", params={"desde": str(hoy), "hasta": str(hoy + timedelta(days=40))}).json()["celebraciones"]
    tipos = {(c["numero_empleado"], c["tipo"]) for c in cel}
    assert ("API-1", "cumpleanos") in tipos and ("API-1", "aniversario") in tipos
    aniv = next(c for c in cel if c["tipo"] == "aniversario")
    assert aniv["anios"] in (3, 4) and "1990" not in str(cel)
    assert all(c["numero_empleado"] != "API-2" for c in cel)
    assert ext.get(f"{URL}/celebraciones", params={"tipo": "cumpleanos"}).json()["celebraciones"][0]["tipo"] == "cumpleanos"
    assert ext.get(f"{URL}/celebraciones", params={"desde": "2027-01-10", "hasta": "2027-01-01"}).status_code == 422
    assert ext.get(f"{URL}/celebraciones", params={"desde": "2027-01-01", "hasta": "2028-06-01"}).status_code == 422

    # Si la sede apaga el módulo de cumpleaños, no se envían
    with SessionLocal() as db:
        db.get(Sede, sid).modulo_cumpleanos = False
        db.commit()
    e = ext.get(f"{URL}/empleados/API-1").json()
    assert e["cumpleanos"] is None and e["aniversario"]["proximo"]
    with SessionLocal() as db:
        db.query(Usuario).filter(Usuario.numero_empleado.in_(["API-1", "API-2"])).delete()
        db.query(ClaveApi).filter(ClaveApi.sede_id == sid).delete()
        db.commit()


def test_estatus_de_solicitudes_y_eventos():
    from tests.test_api import FIRMA
    crear_super()
    root = entrar("root@empresa.com", "Root12345")
    admin, maria = login("admin@empresa.com", "Admin123"), login("maria@empresa.com", "Cambiar123")
    ext = _externo(root.post("/api/claves-api", json={"nombre": "Notificaciones"}).json()["clave"])
    inicio = ext.get(f"{URL}/eventos", params={"despues_de": 10**9}).json()
    assert inicio["eventos"] == [] and inicio["ultimo_id"] == 10**9
    with SessionLocal() as db:
        from app.models import EventoSolicitud
        ultimo = db.query(EventoSolicitud.id).order_by(EventoSolicitud.id.desc()).limit(1).scalar() or 0

    # Un borrador no genera evento ni aparece por omisión
    r = maria.post("/api/permisos", json={
        "tipo": "salida_intermedia", "fecha": str(date.today()), "hora_inicio": "12:00", "hora_fin": "13:00",
        "motivo": "Trámite", "tipo_nomina": "con_goce", "firma": FIRMA, "enviar": False})
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    assert ext.get(f"{URL}/eventos", params={"despues_de": ultimo}).json()["eventos"] == []
    assert ext.get(f"{URL}/solicitudes/permiso/{pid}").json()["etapa"] == "borrador"
    assert pid not in [s["id"] for s in ext.get(f"{URL}/solicitudes", params={"tipo": "permiso", "por_pagina": 500}).json()["solicitudes"]]

    # Enviada -> evento «enviada», pendiente de aprobación
    assert maria.post(f"/api/permisos/{pid}/enviar", json={"firma": FIRMA}).status_code == 200
    ev = ext.get(f"{URL}/eventos", params={"despues_de": ultimo}).json()
    assert [(e["solicitud_id"], e["evento"]) for e in ev["eventos"]] == [(pid, "enviada")], ev
    e = ev["eventos"][0]
    assert e["empleado"]["numero_empleado"] and e["empleado"]["nombre"] and e["solicitud"]["estado"] == "solicitado"
    assert e["solicitud"]["etapa"].startswith("pendiente") and e["solicitud"]["tipo_permiso_nombre"]
    cursor = ev["ultimo_id"]

    # Rechazada -> evento con el motivo; la consulta por id da el estatus actual
    assert admin.post(f"/api/permisos/{pid}/rechazar", json={"motivo": "Cierre de mes"}).status_code == 200
    ev = ext.get(f"{URL}/eventos", params={"despues_de": cursor}).json()["eventos"]
    assert [(x["evento"], x["estado"], x["estado_anterior"], x["detalle"]) for x in ev] == \
        [("rechazada", "rechazado", "solicitado", "Cierre de mes")]
    s = ext.get(f"{URL}/solicitudes/permiso/{pid}").json()
    assert s["etapa"] == "rechazada" and s["motivo_rechazo"] == "Cierre de mes" and s["revisada_por"]
    lista = ext.get(f"{URL}/solicitudes", params={"numero_empleado": s["empleado"]["numero_empleado"], "estado": "rechazado"}).json()
    assert pid in [x["id"] for x in lista["solicitudes"] if x["tipo"] == "permiso"]
    assert ext.get(f"{URL}/solicitudes/otro/1").status_code == 404
    assert ext.get(f"{URL}/solicitudes/permiso/999999").status_code == 404

    # Paginación del cursor
    pag = ext.get(f"{URL}/eventos", params={"despues_de": ultimo, "limite": 1}).json()
    assert len(pag["eventos"]) == 1 and pag["hay_mas"] is True

    # Una clave de otra sede no ve estas solicitudes ni sus eventos
    with SessionLocal() as db:
        s2 = db.query(Sede).filter(Sede.nombre == "Sede API externa").first() or Sede(nombre="Sede API externa", zona_horaria="America/Mexico_City")
        db.add(s2)
        db.commit()
        sid2 = s2.id
    otra = _externo(root.post("/api/claves-api", json={"nombre": "Otra sede", "sede_id": sid2}).json()["clave"])
    assert otra.get(f"{URL}/eventos", params={"despues_de": ultimo}).json()["eventos"] == []
    assert otra.get(f"{URL}/solicitudes/permiso/{pid}").status_code == 404
