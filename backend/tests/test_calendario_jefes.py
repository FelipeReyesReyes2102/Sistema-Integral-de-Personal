"""Calendario general: un jefe solo ve a su equipo; GH ve a todo el personal de su sede; un empleado no tiene acceso."""
from datetime import date

from app.seed import main as seed
from tests.test_consultas import entrar

seed()
HOY = date.today()


def _nombres(cliente):
    r = cliente.get("/api/calendario/equipo", params={"anio": HOY.year, "mes": HOY.month})
    assert r.status_code == 200, r.text
    return r.json(), {e["nombre"] for e in r.json()["empleados"]}


def test_jefe_ve_solo_a_su_equipo():
    datos, nombres = _nombres(entrar("laura@empresa.com"))  # jefa de Carlos y María
    assert {"Carlos Pérez", "María Gómez"} <= nombres
    assert "Ana López" not in nombres and "Laura Martínez" not in nombres
    assert datos["solo_equipo"] is True


def test_gh_ve_a_toda_la_sede():
    datos, nombres = _nombres(entrar("admin@empresa.com", "Admin123"))
    assert {"Ana López", "Carlos Pérez", "María Gómez", "Laura Martínez"} <= nombres
    assert datos["solo_equipo"] is False


def test_empleado_sin_acceso():
    r = entrar("ana@empresa.com").get("/api/calendario/equipo", params={"anio": HOY.year, "mes": HOY.month})
    assert r.status_code == 403


def test_calendario_de_todo_mi_equipo():
    laura = entrar("laura@empresa.com")  # jefa de Carlos y María
    r = laura.get("/api/calendario/mi-equipo", params={"anio": HOY.year})
    assert r.status_code == 200, r.text
    datos = r.json()
    nombres = {p["nombre"] for p in datos["personas"]}
    assert {"Carlos Pérez", "María Gómez"} <= nombres and "Ana López" not in nombres
    assert datos["personas"][0]["nombre"] == "Laura Martínez" and datos["personas"][0]["es_jefe"]  # la jefa va primero
    ids = {p["id"] for p in datos["personas"]}
    assert all(v["usuario_id"] in ids for v in datos["vacaciones"] + datos["permisos"])
    assert {"festivos", "no_laborables"} <= set(datos)
    assert all(isinstance(p["no_laborables"], list) for p in datos["personas"])
    assert all(c["usuario_id"] in ids and c["tipo"] in ("cumpleanos", "aniversario") for c in datos["cumpleanos"])
    # Mi equipo: cada integrante trae sus permisos y home office del año
    equipo = laura.get("/api/equipo", params={"anio": HOY.year}).json()
    assert {"permisos_por_aprobar", "permisos_tomados", "home_office_por_aprobar", "home_office_tomados"} <= set(equipo[0])


def test_empleado_sin_calendario_de_equipo():
    r = entrar("ana@empresa.com").get("/api/calendario/mi-equipo", params={"anio": HOY.year})
    assert r.status_code == 403


def test_calendario_general_del_anio():
    laura = entrar("laura@empresa.com")  # jefa: ve a su equipo, ella primero
    datos = laura.get("/api/calendario/general", params={"anio": HOY.year}).json()
    nombres = [p["nombre"] for p in datos["personas"]]
    assert nombres[0] == "Laura Martínez" and {"Carlos Pérez", "María Gómez"} <= set(nombres) and "Ana López" not in nombres
    assert datos["solo_equipo"] is True and {"consultas", "incapacidades", "cumpleanos"} <= set(datos)
    assert all(isinstance(p["festivos"], list) for p in datos["personas"])
    # Con búsqueda solo salen los que coinciden
    solo = laura.get("/api/calendario/general", params={"anio": HOY.year, "q": "carlos"}).json()
    assert [p["nombre"] for p in solo["personas"]] == ["Carlos Pérez"]
    admin = entrar("admin@empresa.com", "Admin123")
    # GH: por omisión solo su equipo; con «todos», todo el personal de sus sedes
    assert admin.get("/api/calendario/general", params={"anio": HOY.year}).json()["solo_equipo"] is True
    gh = admin.get("/api/calendario/general", params={"anio": HOY.year, "todos": True}).json()
    assert gh["solo_equipo"] is False and {"Ana López", "Carlos Pérez"} <= {p["nombre"] for p in gh["personas"]}
    # Un jefe no puede pedir a todos: sigue viendo solo a su equipo
    assert laura.get("/api/calendario/general", params={"anio": HOY.year, "todos": True}).json()["solo_equipo"] is True
    assert entrar("ana@empresa.com").get("/api/calendario/general", params={"anio": HOY.year}).status_code == 403


def test_mis_cambios_desde_que_las_vi():
    ana = entrar("ana@empresa.com")
    antes = ana.get("/api/pendientes").json()
    assert "ahora" in antes and "mis_cambios" not in antes
    # Desde hace mucho: cuenta lo que ya le resolvieron; desde ahora, nada
    assert ana.get("/api/pendientes", params={"vistas_desde": "2000-01-01T00:00:00"}).json()["mis_cambios"] >= 0
    assert ana.get("/api/pendientes", params={"vistas_desde": antes["ahora"]}).json()["mis_cambios"] == 0
