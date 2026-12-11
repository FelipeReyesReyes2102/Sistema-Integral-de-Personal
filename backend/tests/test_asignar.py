"""Cambios rápidos desde la ficha del empleado: turno, jefe, jornada y reactivar."""
from app.database import SessionLocal
from app.models import TipoJornada, Turno, Usuario
from app.seed import main as seed
from tests.test_consultas import entrar

seed()


def test_cambio_rapido_de_turno_jefe_jornada_y_reactivar():
    with SessionLocal() as db:
        carlos = db.query(Usuario).filter(Usuario.email_personal == "carlos@empresa.com").one()
        laura = db.query(Usuario).filter(Usuario.email == "laura@empresa.com").one()
        maria = db.query(Usuario).filter(Usuario.email_personal == "maria@empresa.com").one()
        turno = db.query(Turno).filter(Turno.sede_id == carlos.sede_id).first()
        jornada = db.query(TipoJornada).filter(TipoJornada.sede_id == carlos.sede_id).first()
        uid, antes = carlos.id, (carlos.turno_id, carlos.jefe_id, carlos.tipo_jornada_id)
        ids = (turno.id, laura.id, maria.id, jornada.id)
    gh = entrar("admin@empresa.com", "Admin123")
    r = gh.post(f"/api/usuarios/{uid}/asignar", json={"turno_id": ids[0], "jefe_id": ids[1], "tipo_jornada_id": ids[3]})
    assert r.status_code == 200, r.text
    assert (r.json()["turno_id"], r.json()["jefe_id"], r.json()["tipo_jornada_id"]) == (ids[0], ids[1], ids[3])
    # Solo cambia lo que se envía: quitar el turno no toca al jefe
    r = gh.post(f"/api/usuarios/{uid}/asignar", json={"turno_id": None})
    assert r.json()["turno_id"] is None and r.json()["jefe_id"] == ids[1]
    # Un jefe que no está marcado como jefe no se acepta
    assert gh.post(f"/api/usuarios/{uid}/asignar", json={"jefe_id": ids[2]}).status_code == 400
    # Desactivar y reactivar
    assert gh.delete(f"/api/usuarios/{uid}").status_code == 204
    r = gh.post(f"/api/usuarios/{uid}/asignar", json={"activo": True})
    assert r.json()["activo"] is True
    # Un empleado no puede hacerlo
    assert entrar("laura@empresa.com").post(f"/api/usuarios/{uid}/asignar", json={"turno_id": None}).status_code == 403
    gh.post(f"/api/usuarios/{uid}/asignar", json={"turno_id": antes[0], "jefe_id": antes[1], "tipo_jornada_id": antes[2]})
