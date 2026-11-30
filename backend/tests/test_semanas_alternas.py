"""Ciclo de semanas alternas: p. ej. una semana de lunes a jueves y la siguiente de martes a viernes."""
from datetime import date, timedelta

from app import reglas
from app.seed import main as seed
from tests.test_api import login

seed()


def test_es_laboral_alterna_las_semanas():
    lunes = date(2026, 11, 30)
    c = reglas.Ciclo(tipo="semanas", fecha_inicio=lunes + timedelta(days=2),  # cualquier día de la semana 1
                     semanas=reglas.parse_patron_semanas("0,1,2,3|1,2,3,4"))
    semana1 = [c.es_laboral(lunes + timedelta(days=i)) for i in range(7)]
    semana2 = [c.es_laboral(lunes + timedelta(days=7 + i)) for i in range(7)]
    semana3 = [c.es_laboral(lunes + timedelta(days=14 + i)) for i in range(7)]
    assert semana1 == [True, True, True, True, False, False, False]
    assert semana2 == [False, True, True, True, True, False, False]
    assert semana3 == semana1
    # Antes de la fecha de inicio también sigue el patrón
    assert [c.es_laboral(lunes - timedelta(days=7 - i)) for i in range(7)] == semana2
    dias = reglas.dias_laborales(lunes, lunes + timedelta(days=13), c, set())
    assert len(dias) == 8
    assert "día de descanso" in reglas.extremos_no_laborales(lunes + timedelta(days=4), lunes + timedelta(days=8), c, set())[0]


def test_crear_grupo_con_semanas_alternas():
    adm = login("admin@empresa.com", "Admin123")
    base = {"nombre": "Semana alterna prueba", "tipo_ciclo": "semanas", "fecha_inicio_ciclo": "2026-11-30", "color": "#00897b"}
    assert adm.post("/api/grupos", json={**base, "patron_semanas": "0,1,2,3"}).status_code == 400  # una sola semana
    assert adm.post("/api/grupos", json={**base, "patron_semanas": "0,1,2,3|"}).status_code == 400  # semana vacía
    assert adm.post("/api/grupos", json={**base, "patron_semanas": "0,1,2,3|1,2,3,4", "fecha_inicio_ciclo": None}).status_code == 400
    r = adm.post("/api/grupos", json={**base, "patron_semanas": "3,2,1,0|4,1,2,3"})
    assert r.status_code in (200, 201), r.text
    g = r.json()
    assert g["tipo_ciclo"] == "semanas" and g["patron_semanas"] == "0,1,2,3|1,2,3,4"
    assert adm.delete(f"/api/grupos/{g['id']}").status_code in (200, 204)


def test_programar_cada_semana_del_anio():
    from app.database import SessionLocal
    from app.models import Grupo
    from app.services import ciclo_de  # noqa: F401  (usa las semanas programadas)
    adm = login("admin@empresa.com", "Admin123")
    g = adm.post("/api/grupos", json={"nombre": "Programado prueba", "tipo_ciclo": "semanas", "fecha_inicio_ciclo": "2027-01-04",
                                      "patron_semanas": "0,1,2,3|1,2,3,4", "color": "#455a64"}).json()
    r = adm.get(f"/api/grupos/{g['id']}/semanas", params={"anio": 2027})
    assert r.status_code == 200
    sem = r.json()["semanas"]
    assert sem[0]["lunes"] == "2027-01-04" and len(sem) == 52
    assert sem[0]["dias"] == [0, 1, 2, 3] and sem[1]["dias"] == [1, 2, 3, 4] and not sem[0]["programada"]
    # Semana 3 distinta (lun–mié) y semana 1 igual que el ciclo (no se guarda)
    r = adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "semanas": [
        {"lunes": "2027-01-04", "dias": [0, 1, 2, 3]}, {"lunes": "2027-01-18", "dias": [0, 1, 2]}]})
    assert r.status_code == 200, r.text
    sem = r.json()["semanas"]
    assert sem[2]["programada"] and sem[2]["dias"] == [0, 1, 2] and not sem[0]["programada"]
    with SessionLocal() as db:
        from app import reglas
        gr = db.get(Grupo, g["id"])
        c = reglas.Ciclo(tipo="semanas", fecha_inicio=gr.fecha_inicio_ciclo, semanas=reglas.parse_patron_semanas(gr.patron_semanas),
                         programadas={s.lunes: reglas.parse_dias_semana(s.dias) for s in gr.semanas_programadas})
        assert c.es_laboral(date(2027, 1, 20)) and not c.es_laboral(date(2027, 1, 21))  # mié sí, jue no (programada)
        assert c.es_laboral(date(2027, 2, 4))  # jueves de una semana sin programar (S1)
    # Volver al ciclo borra la programación
    sem = adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "semanas": [{"lunes": "2027-01-18", "dias": [0, 1, 2, 3]}]}).json()["semanas"]
    assert not sem[2]["programada"]
    assert adm.put(f"/api/grupos/{g['id']}/semanas", json={"anio": 2027, "semanas": [{"lunes": "2027-01-19", "dias": []}]}).status_code == 422
    adm.delete(f"/api/grupos/{g['id']}")
