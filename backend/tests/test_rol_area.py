"""Rol de turnos por área: un área dentro de un grupo (p. ej. Accesorios del Grupo A) trabaja su propio turno y días;
el resto del grupo sigue el rol del grupo, y en las semanas sin asignar el área sigue a su grupo."""
from datetime import date, time, timedelta

from app import rotacion, services
from app.database import SessionLocal
from app.models import Grupo, RolSemanaArea, Subgrupo, Usuario
from app.security import hash_password
from app.sedes import sede_principal
from app.seed import main as seed
from tests.test_consultas import entrar

seed()
LUNES = date(2026, 12, 7)


def _mundo(c):
    turnos = {t["nombre"]: t["id"] for t in c.get("/api/turnos").json()}

    def turno(nombre, entrada, salida):
        if nombre in turnos:
            return turnos[nombre]
        r = c.post("/api/turnos", json={"nombre": nombre, "hora_entrada": entrada, "hora_salida": salida, "horas_jornada": 12})
        assert r.status_code in (200, 201), r.text
        return r.json()["id"]
    dia, noche = turno("Día área", "07:00", "19:00"), turno("Noche área", "19:00", "07:00")
    with SessionLocal() as db:
        sede = sede_principal(db).id
        for n in ("Rol área A", "Rol área B"):
            if g := db.query(Grupo).filter(Grupo.nombre == n).first():
                db.delete(g)
        db.flush()
        ga = Grupo(nombre="Rol área A", sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4")
        gb = Grupo(nombre="Rol área B", sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4")
        area = db.query(Subgrupo).filter(Subgrupo.nombre == "Accesorios RA").first() or Subgrupo(sede_id=sede, nombre="Accesorios RA")
        db.add_all([ga, gb, area])
        db.flush()

        def operario(nomina, sg):
            u = db.query(Usuario).filter(Usuario.numero_empleado == nomina).first()
            if u is None:
                u = Usuario(numero_empleado=nomina, nombre=f"Operario {nomina}", email=f"{nomina.lower()}@o-tek.com", rol="planta",
                            password_hash=hash_password("Clave12345"), fecha_ingreso=date(2018, 1, 8), sede_id=sede)
                db.add(u)
            u.activo, u.grupo_id, u.subgrupo_id, u.turno_id = True, ga.id, sg, noche
            db.flush()
            return u.id
        ids = {"con_area": operario("RA-1", area.id), "sin_area": operario("RA-2", None)}
        db.commit()
        return {"a": ga.id, "b": gb.id, "area": area.id, "dia": dia, "noche": noche, **ids}


def test_area_con_su_propio_turno_y_dias():
    c = entrar("admin@empresa.com", "Admin123")
    m = _mundo(c)
    # El grupo de noche lunes a jueves; Accesorios del grupo, de día martes a viernes
    semana = {"desde": str(LUNES), "grupos": [
        {"grupo_id": m["a"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [1, 2, 3, 4]}]}
    v = c.post("/api/rol/semanas/vista", json=semana).json()
    assert [f["grupo"] for f in v["semanas"][0]["grupos"]] == ["Rol área A", "Rol área A · Accesorios RA"]
    r = c.post("/api/rol/semanas", json=semana)
    assert r.status_code == 200, r.text

    rol = c.get(f"/api/rol?desde={LUNES}&hasta={LUNES + timedelta(days=6)}").json()
    assert {(s["grupo_id"], s["subgrupo_id"]) for s in rol["semanas"] if s["grupo_id"] == m["a"]} == {(m["a"], None), (m["a"], m["area"])}
    a = next(x for x in next(g for g in rol["grupos"] if g["id"] == m["a"])["areas"] if x["subgrupo_id"] == m["area"])
    assert a["total_miembros"] == 1 and a["dias"][str(LUNES)] == 0 and a["dias"][str(LUNES + timedelta(days=4))] == m["dia"]
    assert any(x["id"] == m["area"] for x in rol["areas"])

    with SessionLocal() as db:
        con, sin = db.get(Usuario, m["con_area"]), db.get(Usuario, m["sin_area"])
        # Turno: el del área para quien es de Accesorios; el del grupo para los demás
        assert rotacion.turno_efectivo(db, con, LUNES).id == m["dia"]
        assert rotacion.turno_efectivo(db, sin, LUNES).id == m["noche"]
        assert rotacion.turno_grupo(db, con.grupo, LUNES, subgrupo_id=m["area"]) == m["dia"]
        # Días hábiles: los del área (martes a viernes) en lugar de los del grupo (lunes a jueves)
        ciclo_con, ciclo_sin = services.ciclo_de(con), services.ciclo_de(sin)
        assert not ciclo_con.es_laboral(LUNES) and ciclo_con.es_laboral(LUNES + timedelta(days=4))
        assert ciclo_sin.es_laboral(LUNES) and not ciclo_sin.es_laboral(LUNES + timedelta(days=4))
        # La semana siguiente sin asignar al área: sigue a su grupo
        assert services.ciclo_de(con).es_laboral(LUNES + timedelta(days=7)) == services.ciclo_de(sin).es_laboral(LUNES + timedelta(days=7))
        # Al sincronizar en esa semana cada quien toma su turno
        rotacion.sincronizar(db, con.sede_id, hoy=LUNES + timedelta(days=1))
        db.refresh(con)
        db.refresh(sin)
        assert (con.turno_id, sin.turno_id) == (m["dia"], m["noche"])

    # Quitar el área de la semana (dejarla vacía): vuelve a seguir a su grupo
    r = c.post("/api/rol/semanas", json={"desde": str(LUNES), "grupos": [], "quitar": [{"grupo_id": m["a"], "subgrupo_id": m["area"]}]})
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        assert not db.query(RolSemanaArea).filter(RolSemanaArea.grupo_id == m["a"]).count()
        assert rotacion.turno_efectivo(db, db.get(Usuario, m["con_area"]), LUNES).id == m["noche"]


def test_grupos_vacios_y_areas_que_no_rotan():
    c = entrar("admin@empresa.com", "Admin123")
    m = _mundo(c)
    siguiente = LUNES + timedelta(weeks=1)
    # Solo un área, sin el grupo: se puede
    solo = {"desde": str(siguiente), "grupos": [{"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [0, 1, 2]}]}
    assert c.post("/api/rol/semanas", json=solo).status_code == 200
    # Al rotar, los grupos cambian de turno y el área se queda en el suyo
    plan = {"desde": str(siguiente), "modo": "rotar", "cada_semanas": 1, "hasta": str(siguiente + timedelta(weeks=2)), "grupos": [
        {"grupo_id": m["a"], "turno_id": m["dia"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["b"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [0, 1, 2, 3]}]}
    v = c.post("/api/rol/semanas/vista", json=plan).json()
    por_semana = [{(f["grupo_id"], f["subgrupo_id"]): f["turno_id"] for f in s["grupos"]} for s in v["semanas"]]
    assert [s[(m["a"], None)] for s in por_semana] == [m["dia"], m["noche"], m["dia"]]
    assert [s[(m["a"], m["area"])] for s in por_semana] == [m["dia"]] * 3
    # Nada que asignar ni quitar; el mismo renglón dos veces; un área de otra sede
    assert c.post("/api/rol/semanas/vista", json={"desde": str(siguiente), "grupos": []}).status_code == 400
    doble = {"desde": str(siguiente), "grupos": [solo["grupos"][0], solo["grupos"][0]]}
    assert c.post("/api/rol/semanas/vista", json=doble).status_code == 400
    with SessionLocal() as db:
        ajena = db.query(Subgrupo).filter(Subgrupo.sede_id != sede_principal(db).id).first()
    if ajena:
        mal = {"desde": str(siguiente), "grupos": [{**solo["grupos"][0], "subgrupo_id": ajena.id}]}
        assert c.post("/api/rol/semanas/vista", json=mal).status_code == 404
    # Quitar la semana completa quita también las áreas
    assert c.delete(f"/api/rol/semanas/{siguiente}").status_code == 204
    with SessionLocal() as db:
        assert not db.query(RolSemanaArea).filter(RolSemanaArea.grupo_id == m["a"], RolSemanaArea.lunes == siguiente).count()


def test_turno_fijo_no_pasa_de_sus_horas_por_semana():
    c = entrar("admin@empresa.com", "Admin123")
    m = _mundo(c)
    with SessionLocal() as db:
        from app.models import Turno
        t = db.query(Turno).filter(Turno.nombre == "Oficina área").first()
        if t is None:
            t = Turno(sede_id=sede_principal(db).id, nombre="Oficina área", hora_entrada=time(8, 30), hora_salida=time(17, 0),
                      horas_jornada=8, en_rol=False, activo=True)
            db.add(t)
        t.fijo, t.horas_semana, t.dias_fijos = True, 40, "0,1,2,3,4"
        db.commit()
        oficina = t.id
    siguiente = LUNES + timedelta(weeks=3)
    fila = {"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": oficina, "dias": [0, 1, 2, 3, 4]}
    v = c.post("/api/rol/semanas/vista", json={"desde": str(siguiente), "grupos": [fila]}).json()
    assert v["excede"] == [] and v["falta"] == []  # 5 días de 8 h: justo 40 h
    seis = {"desde": str(siguiente), "grupos": [{**fila, "dias": [0, 1, 2, 3, 4, 5]}]}
    v = c.post("/api/rol/semanas/vista", json=seis).json()
    assert len(v["excede"]) == 1 and "48 h de 40 h" in v["excede"][0]
    assert c.post("/api/rol/semanas", json=seis).status_code == 422



def test_cada_area_con_sus_semanas_siguientes():
    c = entrar("admin@empresa.com", "Admin123")
    m = _mundo(c)
    siguiente = LUNES + timedelta(weeks=1)
    # El grupo solo esta semana; su área se repite igual 3 semanas
    plan = {"desde": str(siguiente), "grupos": [
        {"grupo_id": m["a"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [0, 1, 2, 3]}],
        "areas": [{"subgrupo_id": m["area"], "modo": "repetir", "hasta": str(siguiente + timedelta(weeks=2))}]}
    v = c.post("/api/rol/semanas/vista", json=plan).json()
    assert [len(s["grupos"]) for s in v["semanas"]] == [2, 1, 1]
    # Dentro del área sus grupos rotan entre sí, aunque los grupos generales se repitan igual
    plan = {"desde": str(siguiente), "modo": "repetir", "hasta": str(siguiente + timedelta(weeks=2)), "grupos": [
        {"grupo_id": m["a"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["b"], "subgrupo_id": m["area"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]}],
        "areas": [{"subgrupo_id": m["area"], "modo": "rotar", "cada_semanas": 1, "hasta": str(siguiente + timedelta(weeks=2))}]}
    v = c.post("/api/rol/semanas/vista", json=plan).json()
    turno = lambda s, g, sid: next(f["turno_id"] for f in s["grupos"] if (f["grupo_id"], f["subgrupo_id"]) == (g, sid))
    assert [turno(s, m["a"], m["area"]) for s in v["semanas"]] == [m["dia"], m["noche"], m["dia"]]
    assert [turno(s, m["b"], m["area"]) for s in v["semanas"]] == [m["noche"], m["dia"], m["noche"]]
    assert [turno(s, m["a"], None) for s in v["semanas"]] == [m["noche"]] * 3
    # Rotar un área con un solo horario no se puede
    plan["grupos"].pop()
    assert c.post("/api/rol/semanas/vista", json=plan).status_code == 400


def test_todos_en_dia_y_luego_todos_en_noche():
    c = entrar("admin@empresa.com", "Admin123")
    m = _mundo(c)
    siguiente = LUNES + timedelta(weeks=1)
    hasta = str(siguiente + timedelta(weeks=2))
    plan = {"desde": str(siguiente), "grupos": [
        {"grupo_id": m["a"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["a"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["b"], "subgrupo_id": m["area"], "turno_id": m["dia"], "dias": [0, 1, 2, 3]}],
        "areas": [{"subgrupo_id": m["area"], "modo": "rotar", "hasta": hasta, "luego": [m["noche"]]}]}
    v = c.post("/api/rol/semanas/vista", json=plan).json()
    turno = lambda s, g: next(f["turno_id"] for f in s["grupos"] if (f["grupo_id"], f["subgrupo_id"]) == (g, m["area"]))
    for g in (m["a"], m["b"]):
        assert [turno(s, g) for s in v["semanas"]] == [m["dia"], m["noche"], m["dia"]]
    # Igual en el horario general: todos en Noche y luego en Día
    plan = {"desde": str(siguiente), "modo": "rotar", "hasta": hasta, "luego": [m["dia"]], "grupos": [
        {"grupo_id": m["a"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]},
        {"grupo_id": m["b"], "turno_id": m["noche"], "dias": [0, 1, 2, 3]}]}
    v = c.post("/api/rol/semanas/vista", json=plan).json()
    assert [f["turno_id"] for f in v["semanas"][1]["grupos"]] == [m["dia"], m["dia"]]
    # Sin «luego» y todos en el mismo horario no hay a qué rotar
    plan.pop("luego")
    assert c.post("/api/rol/semanas/vista", json=plan).status_code == 400
