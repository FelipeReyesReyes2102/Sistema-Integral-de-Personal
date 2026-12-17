"""GH marca una solicitud como el periodo de días seguidos del empleado (los tomó antes de usar SIP-O)."""
from datetime import date, timedelta

from app.database import SessionLocal
from app.models import SolicitudVacaciones, Usuario
from app.seed import main as seed
from tests.test_api import FIRMA, login, rango_laboral

seed()


def _limpio(email):
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == email).one()
        from app.models import PasoSolicitud  # SQLite no borra en cascada: sin esto quedan pasos huérfanos
        ids = [s.id for s in db.query(SolicitudVacaciones).filter(SolicitudVacaciones.usuario_id == u.id)]
        db.query(PasoSolicitud).filter(PasoSolicitud.vacacion_id.in_(ids)).delete()
        db.query(SolicitudVacaciones).filter(SolicitudVacaciones.usuario_id == u.id).delete()
        db.commit()
        return u.id


def test_solicitud_de_gh_cuenta_como_bloque():
    adm, ana = login("admin@empresa.com", "Admin123"), login("ana@empresa.com", "Cambiar123")
    uid = _limpio("ana@empresa.com")
    p = ana.get("/api/periodos").json()[0]
    adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": 120, "nota_ajuste": "prueba bloque"})
    d = date.today() + timedelta(weeks=3)
    ini, fin = rango_laboral(ana, d, d + timedelta(days=1))
    base = {"periodo_id": p["id"], "fecha_inicio": ini, "fecha_fin": fin, "firma": FIRMA, "enviar": True}
    # Sin la casilla, pocos días no se permiten mientras no tenga su bloque
    r = adm.post("/api/vacaciones/calcular", json={**base, "usuario_id": uid})
    assert any("seguidos" in e for e in r.json()["errores"] + r.json()["advertencias"]), r.text
    # El empleado no puede marcarla
    assert ana.post("/api/vacaciones/calcular", json={**base, "cuenta_como_bloque": True}).status_code == 403
    assert ana.post("/api/vacaciones", json={**base, "cuenta_como_bloque": True}).status_code == 403
    # GH la registra a su nombre como su periodo de días seguidos
    r = adm.post("/api/vacaciones/calcular", json={**base, "usuario_id": uid, "cuenta_como_bloque": True})
    assert not any("seguidos" in e for e in r.json()["errores"] + r.json()["advertencias"]), r.text
    r = adm.post("/api/vacaciones", json={**base, "usuario_id": uid, "cuenta_como_bloque": True})
    assert r.status_code == 201, r.text
    assert r.json()["cuenta_como_bloque"] is True
    # Ya puede pedir días sueltos en ese periodo
    d2 = d + timedelta(weeks=2)
    ini2, fin2 = rango_laboral(ana, d2, d2)
    r = ana.post("/api/vacaciones/calcular", json={**base, "fecha_inicio": ini2, "fecha_fin": fin2})
    assert not any("seguidos" in e for e in r.json()["errores"] + r.json()["advertencias"]), r.text
    assert next(x for x in ana.get("/api/periodos").json() if x["id"] == p["id"])["bloque_cumplido"] is True
    _limpio("ana@empresa.com")
    adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": 0, "nota_ajuste": ""})


def test_periodo_largo_previo_en_el_periodo():
    adm, ana = login("admin@empresa.com", "Admin123"), login("ana@empresa.com", "Cambiar123")
    _limpio("ana@empresa.com")
    p = ana.get("/api/periodos").json()[0]
    assert p["bloque_cumplido"] is False and p["bloque_previo"] is False
    assert ana.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": 0, "bloque_previo": True}).status_code == 403
    r = adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": p["ajuste_horas"], "nota_ajuste": "x", "bloque_previo": True})
    assert r.status_code == 200 and r.json()["bloque_previo"] and r.json()["bloque_cumplido"]
    # Sin enviar el campo, se conserva
    r = adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": p["ajuste_horas"], "nota_ajuste": "y"})
    assert r.json()["bloque_previo"] is True
    adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": p["ajuste_horas"], "bloque_previo": False})
