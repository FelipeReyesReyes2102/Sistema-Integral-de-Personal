"""Programar cada semana del año de un grupo: días base y cambios por semana (p. ej. lun–jue y mar–vie)."""
from datetime import date

from app import reglas
from app.database import SessionLocal
from app.models import Grupo
from app.seed import main as seed
from tests.test_api import login

seed()


def _ciclo(g: Grupo) -> reglas.Ciclo:
    return reglas.Ciclo(tipo=g.tipo_ciclo, dias_semana=reglas.parse_dias_semana(g.dias_semana),
                        programadas={s.lunes: reglas.parse_dias_semana(s.dias) if s.dias else () for s in g.semanas_programadas})


def test_programar_cada_semana_del_anio():
    adm = login("admin@empresa.com", "Admin123")
    g = adm.post("/api/grupos", json={"nombre": "Programado prueba", "tipo_ciclo": "semanal", "dias_semana": "0,1,2,3",
                                      "color": "#455a64"}).json()
    r = adm.get(f"/api/grupos/{g['id']}/semanas", params={"anio": 2027})
    assert r.status_code == 200
    d = r.json()
    sem = d["semanas"]
    assert d["dias_base"] == [0, 1, 2, 3] and sem[0]["lunes"] == "2027-01-04" and len(sem) == 52
    assert sem[0]["dias"] == [0, 1, 2, 3] and not sem[0]["programada"]
    # Semana 2 de martes a viernes y semana 3 de lunes a miércoles; la 1 igual que la base (no se guarda)
    r = adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "semanas": [
        {"lunes": "2027-01-04", "dias": [0, 1, 2, 3]}, {"lunes": "2027-01-11", "dias": [1, 2, 3, 4]},
        {"lunes": "2027-01-18", "dias": [0, 1, 2]}]})
    assert r.status_code == 200, r.text
    sem = r.json()["semanas"]
    assert not sem[0]["programada"] and sem[1]["programada"] and sem[2]["dias"] == [0, 1, 2]
    with SessionLocal() as db:
        c = _ciclo(db.get(Grupo, g["id"]))
        assert not c.es_laboral(date(2027, 1, 11)) and c.es_laboral(date(2027, 1, 15))   # semana 2: mar–vie
        assert c.es_laboral(date(2027, 1, 20)) and not c.es_laboral(date(2027, 1, 21))  # semana 3: lun–mié
        assert c.es_laboral(date(2027, 2, 4)) and not c.es_laboral(date(2027, 2, 5))    # sin programar: base
        assert len(reglas.dias_laborales(date(2027, 1, 4), date(2027, 1, 17), c, set())) == 8
    # Cambiar los días base desde la programación
    d = adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "dias_base": [0, 1, 2, 3, 4], "semanas": []}).json()
    assert d["dias_base"] == [0, 1, 2, 3, 4] and d["semanas"][5]["dias"] == [0, 1, 2, 3, 4]
    # Regresar una semana a la base borra su programación; validaciones
    sem = adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "semanas": [{"lunes": "2027-01-18", "dias": [0, 1, 2, 3, 4]}]}).json()["semanas"]
    assert not sem[2]["programada"]
    assert adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "semanas": [{"lunes": "2027-01-19", "dias": []}]}).status_code == 422
    assert adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "dias_base": [], "semanas": []}).status_code == 422
    assert adm.post("/api/grupos", json={"nombre": "x", "tipo_ciclo": "semanas"}).status_code == 422  # ya no existe
    adm.delete(f"/api/grupos/{g['id']}")
