"""Programación de semanas general de la sede: se programa una vez y la toman todos los grupos «Por semanas»."""
from datetime import date

from app import reglas
from app.database import SessionLocal
from app.models import Grupo, Sede, Usuario
from app.seed import main as seed
from app.services import ciclo_de, ciclo_semanas_sede
from tests.test_api import login

seed()
URL = "/api/semanas-programadas"


def test_programacion_general_de_la_sede():
    adm = login("admin@empresa.com", "Admin123")
    r = adm.get(URL, params={"anio": 2027})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["semanas"][0]["lunes"] == "2027-01-04" and len(d["semanas"]) == 52
    base_original = d["dias_base"]
    # Días base lunes a jueves; semana 2 de martes a viernes y semana 3 de lunes a miércoles
    r = adm.put(URL, json={"anio": 2027, "dias_base": [0, 1, 2, 3], "semanas": [
        {"lunes": "2027-01-04", "dias": [0, 1, 2, 3]}, {"lunes": "2027-01-11", "dias": [1, 2, 3, 4]},
        {"lunes": "2027-01-18", "dias": [0, 1, 2]}]})
    assert r.status_code == 200, r.text
    sem = r.json()["semanas"]
    assert r.json()["dias_base"] == [0, 1, 2, 3]
    assert not sem[0]["programada"] and sem[1]["programada"] and sem[2]["dias"] == [0, 1, 2] and sem[5]["dias"] == [0, 1, 2, 3]

    with SessionLocal() as db:
        sede = db.get(Sede, db.query(Usuario).filter(Usuario.email == "admin@empresa.com").one().sede_id)
        c = ciclo_semanas_sede(sede)
        assert not c.es_laboral(date(2027, 1, 11)) and c.es_laboral(date(2027, 1, 15))   # semana 2: mar–vie
        assert c.es_laboral(date(2027, 1, 20)) and not c.es_laboral(date(2027, 1, 21))  # semana 3: lun–mié
        assert c.es_laboral(date(2027, 2, 4)) and not c.es_laboral(date(2027, 2, 5))    # sin programar: base
        assert len(reglas.dias_laborales(date(2027, 1, 4), date(2027, 1, 17), c, set())) == 8
        # Cualquier grupo «Por semanas» de la sede la toma (sus integrantes con jornada según el grupo)
        for g in db.query(Grupo).filter(Grupo.sede_id == sede.id, Grupo.tipo_ciclo == "semanal"):
            for u in g.miembros:
                cu = ciclo_de(u)
                if cu.programadas:
                    assert not cu.es_laboral(date(2027, 1, 11)) and cu.es_laboral(date(2027, 1, 15))

    # Regresar una semana a la base borra su programación; validaciones
    sem = adm.put(URL, json={"anio": 2027, "semanas": [{"lunes": "2027-01-18", "dias": [0, 1, 2, 3]},
                                                      {"lunes": "2027-01-11", "dias": [0, 1, 2, 3]}]}).json()["semanas"]
    assert not sem[1]["programada"] and not sem[2]["programada"]
    assert adm.put(URL, json={"anio": 2027, "semanas": [{"lunes": "2027-01-19", "dias": []}]}).status_code == 422
    assert adm.put(URL, json={"anio": 2027, "dias_base": [], "semanas": []}).status_code == 422
    adm.put(URL, json={"anio": 2027, "dias_base": base_original, "semanas": []})
    ana = login("ana@empresa.com", "Cambiar123")
    assert ana.get(URL, params={"anio": 2027}).status_code == 403


def test_migra_la_programacion_del_grupo_a_la_sede():
    from app.database import engine
    from app.migraciones import _ajustes_idempotentes
    from app.models import GrupoSemana, SemanaSede
    with SessionLocal() as db:
        s = Sede(nombre="Sede migración semanas", zona_horaria="America/Mexico_City")
        db.add(s)
        db.flush()
        g = Grupo(nombre="Semanal migrar", sede_id=s.id, tipo_ciclo="semanal", dias_semana="0,1,2,3")
        db.add(g)
        db.flush()
        db.add(GrupoSemana(grupo_id=g.id, lunes=date(2026, 12, 7), dias="1,2,3,4"))
        db.commit()
        sid = s.id
    with engine.begin() as conn:
        _ajustes_idempotentes(conn)
        _ajustes_idempotentes(conn)  # se puede repetir
    with SessionLocal() as db:
        s = db.get(Sede, sid)
        assert s.dias_semana_base == "0,1,2,3"
        assert [(x.lunes, x.dias) for x in db.query(SemanaSede).filter(SemanaSede.sede_id == sid)] == [(date(2026, 12, 7), "1,2,3,4")]
