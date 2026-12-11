"""Salidas tarde (después de su horario): las registra caseta y se ven en el Calendario general."""
from datetime import date

from app.database import SessionLocal
from app.models import SalidaTarde
from tests.test_caseta import _caseta, _despues
from tests.test_consultas import entrar


def _limpiar(uid):
    with SessionLocal() as db:
        db.query(SalidaTarde).filter(SalidaTarde.usuario_id == uid).delete()
        db.commit()


def test_caseta_registra_salida_tarde_y_se_ve_en_el_calendario_general():
    cas = _caseta()
    carlos = next(e for e in cas.get("/api/caseta/empleados", params={"q": "perez"}).json() if e["nombre"] == "Carlos Pérez")
    assert carlos["salida_hoy"]
    _limpiar(carlos["id"])
    # Antes de su hora de salida no es salida tarde
    r = cas.post("/api/caseta/salidas-tarde", json={"usuario_id": carlos["id"], "hora_salida": _despues(carlos["salida_hoy"], -10)})
    assert r.status_code == 422 and "No es salida tarde" in r.json()["detail"]
    # Un empleado no la puede registrar
    assert entrar("carlos@empresa.com").post("/api/caseta/salidas-tarde", json={"usuario_id": carlos["id"]}).status_code == 403

    r = cas.post("/api/caseta/salidas-tarde", json={"usuario_id": carlos["id"], "hora_salida": _despues(carlos["salida_hoy"], 40),
                                                    "motivo": "Cierre de mes"})
    assert r.status_code == 201, r.text
    st = r.json()
    assert st["minutos"] == 40 and st["hora_turno"] == carlos["salida_hoy"] and st["registrado_por"] == "Guardia Caseta"
    # Una por día
    assert cas.post("/api/caseta/salidas-tarde", json={"usuario_id": carlos["id"],
                                                        "hora_salida": _despues(carlos["salida_hoy"], 50)}).status_code == 409
    assert any(x["id"] == st["id"] for x in cas.get("/api/caseta/salidas-tarde").json())

    # Su jefa la ve en el Calendario general
    laura = entrar("laura@empresa.com")
    cal = laura.get("/api/calendario/general", params={"anio": date.fromisoformat(st["fecha"]).year}).json()
    fila = next(x for x in cal["asistencia"] if x["tipo"] == "salida_tarde" and x["id"] == st["id"])
    assert fila["usuario_id"] == carlos["id"] and fila["minutos"] == 40 and fila["hora"] == st["hora_salida"]
    assert fila["resultado"] == "despues" and fila["semaforo"] == "verde" and fila["incidencia"]

    # Caseta la cancela si se equivocó: ya no se ve
    assert cas.post(f"/api/caseta/salidas-tarde/{st['id']}/cancelar").status_code == 200
    cal = laura.get("/api/calendario/general", params={"anio": date.fromisoformat(st["fecha"]).year}).json()
    assert not any(x["tipo"] == "salida_tarde" and x["id"] == st["id"] for x in cal["asistencia"])
    assert not any(x["id"] == st["id"] for x in cas.get("/api/caseta/salidas-tarde").json())
    _limpiar(carlos["id"])
