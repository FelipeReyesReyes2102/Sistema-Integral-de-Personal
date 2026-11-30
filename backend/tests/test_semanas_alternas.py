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
