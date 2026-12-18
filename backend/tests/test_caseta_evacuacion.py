"""Pase de lista de evacuación: foto de quién está en planta, marcar a salvo desde varios usuarios y cerrar."""
from app.database import SessionLocal
from app.models import Auditoria, Evacuacion
from app.seed import main as seed
from tests.test_api import login
from tests.test_caseta import _caseta
from tests.test_caseta_accesos import _sin_turno
from tests.test_caseta_registro import _usuario

seed()


def _cerrar_activas():
    with SessionLocal() as db:
        for e in db.query(Evacuacion).filter(Evacuacion.cerrada.is_(None)):
            db.delete(e)
        db.commit()


def test_pase_de_lista_completo():
    _cerrar_activas()
    cas = _caseta()
    ana = _usuario("ana@empresa.com")
    _sin_turno(ana)
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": ana}).status_code == 201
    assert cas.get("/api/caseta/evacuacion").json()["activa"] is None

    r = cas.post("/api/caseta/evacuacion", json={"motivo": "simulacro"})
    assert r.status_code == 201, r.text
    e = r.json()
    yo = next(p for p in e["personas"] if p["usuario_id"] == ana)
    assert yo["origen"] == "dentro" and yo["a_salvo"] is None and e["a_salvo"] == 0
    assert not {"numero_empleado", "puesto", "departamento"} & yo.keys()
    # Solo uno a la vez por sede
    assert cas.post("/api/caseta/evacuacion", json={"motivo": "simulacro"}).status_code == 409

    # Un jefe de la sede ve el pase y marca, pero no lo inicia ni lo cierra
    jefe = login("laura@empresa.com", "Cambiar123")
    est = jefe.get("/api/caseta/evacuacion").json()
    assert est["activa"]["id"] == e["id"] and est["puede_iniciar"] is False
    r = jefe.post(f"/api/caseta/evacuacion/{e['id']}/marcar", json={"persona_id": yo["id"]})
    assert r.status_code == 200 and r.json()["a_salvo"] == 1
    assert jefe.post(f"/api/caseta/evacuacion/{e['id']}/cerrar").status_code == 403
    # Un empleado sin ser jefe no tiene acceso
    assert login("carlos@empresa.com", "Cambiar123").get("/api/caseta/evacuacion").status_code == 403

    # Agregar a mano a alguien que no registró su ingreso (queda a salvo)
    r = cas.post(f"/api/caseta/evacuacion/{e['id']}/agregar", json={"nombre": "Visitante  Sin Registro"})
    assert r.status_code == 200 and r.json()["total"] == e["total"] + 1
    assert any(p["origen"] == "manual" and p["a_salvo"] for p in r.json()["personas"])

    # Desmarcar y cerrar: queda en la bitácora quiénes faltaban
    cas.post(f"/api/caseta/evacuacion/{e['id']}/marcar", json={"persona_id": yo["id"], "a_salvo": False})
    r = cas.post(f"/api/caseta/evacuacion/{e['id']}/cerrar")
    assert r.status_code == 200 and r.json()["cerrada"]
    assert cas.get("/api/caseta/evacuacion").json()["activa"] is None
    assert cas.post(f"/api/caseta/evacuacion/{e['id']}/marcar", json={"persona_id": yo["id"]}).status_code == 409
    h = cas.get("/api/caseta/evacuacion/historial").json()
    assert h[0]["id"] == e["id"] and h[0]["a_salvo"] == h[0]["total"] - 1
    assert jefe.get("/api/caseta/evacuacion/historial").status_code == 403
    with SessionLocal() as db:
        a = db.query(Auditoria).filter(Auditoria.evento == "evacuacion_cerrada").order_by(Auditoria.id.desc()).first()
        assert "faltaban" in a.detalle
