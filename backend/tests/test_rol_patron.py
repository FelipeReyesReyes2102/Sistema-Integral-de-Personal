"""Rol por patrón: el grupo repite un patrón de turnos por día (como el rol de Producción) y la jornada máxima semanal."""
from datetime import date, timedelta

from app import reglas, rotacion, services
from app.database import SessionLocal
from app.models import Grupo
from app.seed import main as seed
from tests.test_consultas import entrar

seed()
LUNES = date(2026, 11, 2)


def _turnos(c):
    def turno(nombre, entrada, salida):
        r = c.post("/api/turnos", json={"nombre": nombre, "hora_entrada": entrada, "hora_salida": salida, "horas_jornada": 12})
        assert r.status_code in (200, 201), r.text
        return r.json()["id"]
    return turno("Día patrón", "07:00", "19:00"), turno("Noche patrón", "19:00", "07:00")


def test_rol_por_patron_asigna_turno_y_dias_habiles():
    c = entrar("admin@empresa.com", "Admin123")
    dia, noche = _turnos(c)
    # Grupo A del rol: bloques de 2 días (día, noche, descanso) que se repiten cada 6 semanas; domingo descansa
    bloques = [dia, noche, 0] * 7
    patron = []
    for s in range(6):
        semana = []
        for b in range(3):
            t = bloques[s * 3 + b]
            semana += [t, t]
        patron += semana + [0]
    base = {"nombre": "Rol patrón A", "tipo_ciclo": "patron", "patron": patron, "fecha_inicio_ciclo": LUNES.isoformat()}

    assert c.post("/api/grupos", json={**base, "fecha_inicio_ciclo": (LUNES + timedelta(days=1)).isoformat()}).status_code == 400
    assert c.post("/api/grupos", json={**base, "patron": patron[:10]}).status_code == 400
    assert c.post("/api/grupos", json={**base, "patron": [0] * 7}).status_code == 400
    assert c.post("/api/grupos", json={**base, "patron": [99999] + patron[1:]}).status_code == 400

    r = c.post("/api/grupos", json=base)
    assert r.status_code == 201, r.text
    g = r.json()
    assert g["tipo_ciclo"] == "patron" and g["patron"] == patron

    with SessionLocal() as db:
        grupo = db.get(Grupo, g["id"])
        ciclo = services.ciclo_grupo(grupo)
        assert ciclo.tipo == "patron" and len(ciclo.patron) == 42
        assert ciclo.es_laboral(LUNES) and ciclo.es_laboral(LUNES + timedelta(days=3))
        assert not ciclo.es_laboral(LUNES + timedelta(days=4))   # viernes: descanso
        assert not ciclo.es_laboral(LUNES + timedelta(days=6))   # domingo
        assert ciclo.es_laboral(LUNES + timedelta(days=42))      # el patrón se repite
        assert rotacion.turno_asignado(None, grupo, LUNES) == dia
        assert rotacion.turno_asignado(None, grupo, LUNES + timedelta(days=2)) == noche
        # en descanso toma el turno del siguiente día de trabajo
        assert rotacion.turno_asignado(None, grupo, LUNES + timedelta(days=4)) == dia

    # editar a semanal conserva el patrón guardado pero el ciclo ya no lo usa
    r = c.put(f"/api/grupos/{g['id']}", json={**base, "tipo_ciclo": "semanal", "dias_semana": "0,1,2,3,4"})
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        assert services.ciclo_grupo(db.get(Grupo, g["id"])).tipo == "semanal"


def test_jornada_maxima_semanal():
    assert reglas.jornada_maxima_en(reglas.parse_jornada_maxima(None), date(2026, 12, 31)) == 48
    assert reglas.jornada_maxima_en(reglas.parse_jornada_maxima(None), date(2027, 1, 1)) == 46
    c = entrar("admin@empresa.com", "Admin123")
    pol = c.get("/api/politica").json()
    assert pol["jornada_maxima"] == [{"desde": "2000-01-01", "horas": 48}, {"desde": "2027-01-01", "horas": 46}]
    limites = [{"desde": "2000-01-01", "horas": 48}, {"desde": "2027-01-01", "horas": 46}, {"desde": "2028-01-01", "horas": 44}]
    campos = {k: pol[k] for k in ("meses_vigencia", "equivalencia_horas", "dias_anticipacion", "modulo_consultas",
                                  "modulo_cumpleanos", "generacion_dias", "aprobacion_gh_vacaciones", "aprobacion_gh_permisos")}
    r = c.put("/api/politica", json={**campos, "jornada_maxima": limites})
    assert r.status_code == 200, r.text
    assert r.json()["jornada_maxima"] == limites
    # sin enviarla no cambia; vacía vuelve a la de la ley
    assert c.put("/api/politica", json=campos).json()["jornada_maxima"] == limites
    assert len(c.put("/api/politica", json={**campos, "jornada_maxima": []}).json()["jornada_maxima"]) == 2


def test_rol_de_turnos_por_semana():
    from sqlalchemy import select
    from app.models import Festivo, TipoJornada, Turno, Usuario
    from app.security import hash_password
    c = entrar("admin@empresa.com", "Admin123")
    turnos = {t["nombre"]: t["id"] for t in c.get("/api/turnos").json()}
    dia, noche = (turnos["Día patrón"], turnos["Noche patrón"]) if "Día patrón" in turnos else _turnos(c)
    ids = []
    for nombre in ("Rol semanas A", "Rol semanas B"):
        r = c.post("/api/grupos", json={"nombre": nombre, "tipo_ciclo": "semanal"})
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    ga, gb = ids
    sede = r.json()["sede_id"]
    desde, hasta = LUNES, LUNES + timedelta(days=41)
    rol = c.get(f"/api/rol?desde={desde}&hasta={hasta}").json()
    assert next(x for x in rol["grupos"] if x["id"] == ga)["dias"] == {}   # sin semanas asignadas no muestra nada
    assert rol["puede_editar"] and all(t["en_rol"] in (True, False) for t in rol["turnos"])

    # Los dos grupos a la vez; lunes a viernes de 12 h = 60 h pasa de las 48 h y no se deja guardar
    semana = {"desde": str(LUNES + timedelta(days=2)),
              "grupos": [{"grupo_id": ga, "turno_id": dia, "dias": [0, 1, 2, 3, 4]}, {"grupo_id": gb, "turno_id": noche, "dias": [0, 1, 2, 3]}]}
    v = c.post("/api/rol/semanas/vista", json=semana).json()
    assert v["excede"] == [f"semana {LUNES.isocalendar().week}: Rol semanas A 60 h de 48 h"]
    assert c.post("/api/rol/semanas", json=semana).status_code == 422
    semana["grupos"][0]["dias"] = [0, 1, 2, 3]   # 4 días: 48 h
    r = c.post("/api/rol/semanas", json=semana)
    assert r.status_code == 200 and r.json() == {"semanas": 1, "grupos": 2}, r.text

    # Un festivo en un día de trabajo cuenta como trabajado (se paga) y se avisa
    festivo = LUNES + timedelta(days=8)   # martes de la segunda semana
    with SessionLocal() as db:
        if not db.scalar(select(Festivo).where(Festivo.sede_id == sede, Festivo.fecha == festivo)):
            db.add(Festivo(sede_id=sede, fecha=festivo, nombre="Festivo de prueba", aplica_a="todos"))
            db.commit()
    # Cambian de turno cada 2 semanas (A: Día → Noche, B: Noche → Día) por 6 semanas, martes a viernes
    rota = {"desde": str(LUNES), "modo": "rotar", "cada_semanas": 2, "hasta": str(hasta),
            "grupos": [{"grupo_id": ga, "turno_id": dia, "dias": [1, 2, 3, 4]}, {"grupo_id": gb, "turno_id": noche, "dias": [1, 2, 3, 4]}]}
    vista = c.post("/api/rol/semanas/vista", json=rota).json()
    assert vista["orden"] == [dia, noche]
    assert [s["grupos"][0]["turno_id"] for s in vista["semanas"]] == [dia, dia, noche, noche, dia, dia]
    assert [s["grupos"][1]["turno_id"] for s in vista["semanas"]] == [noche, noche, dia, dia, noche, noche]
    assert vista["semanas"][1]["grupos"][0]["festivos"] == [festivo.isoformat()]
    assert vista["semanas"][1]["festivos"] == [{"fecha": festivo.isoformat(), "nombre": "Festivo de prueba"}]
    assert vista["semanas"][0]["grupos"][0]["existente"]["dias"] == [0, 1, 2, 3]
    r = c.post("/api/rol/semanas", json=rota)   # la primera semana ya tenía otros días
    assert r.status_code == 409 and "Ya hay turnos asignados en la semana" in r.text
    assert c.post("/api/rol/semanas", json={**rota, "reemplazar": True}).status_code == 200
    assert c.post("/api/rol/semanas", json={**rota, "hasta": str(LUNES - timedelta(days=1))}).status_code == 400
    # Rotar pide de 2 a 3 horarios distintos; «se repite igual» deja a cada grupo con el suyo
    solo_dia = {**rota, "grupos": [{**rota["grupos"][0]}, {**rota["grupos"][1], "turno_id": dia}]}
    assert c.post("/api/rol/semanas/vista", json=solo_dia).status_code == 400
    igual = c.post("/api/rol/semanas/vista", json={**solo_dia, "modo": "repetir"}).json()
    assert {f["turno_id"] for s in igual["semanas"] for f in s["grupos"]} == {dia}
    # Un turno fuera del rol (p. ej. Oficina) o un grupo inactivo no se asignan
    with SessionLocal() as db:
        db.get(Turno, noche).en_rol = False
        db.commit()
    assert c.post("/api/rol/semanas/vista", json=rota).status_code == 400
    with SessionLocal() as db:
        db.get(Turno, noche).en_rol = True
        db.get(Grupo, gb).activo = False
        db.commit()
    assert c.post("/api/rol/semanas/vista", json=rota).status_code == 404
    assert gb not in [g["id"] for g in c.get(f"/api/rol?desde={desde}&hasta={hasta}").json()["grupos"]]
    with SessionLocal() as db:
        db.get(Grupo, gb).activo = True
        db.commit()

    rol = c.get(f"/api/rol?desde={desde}&hasta={hasta}").json()
    g = next(x for x in rol["grupos"] if x["id"] == ga)
    assert len([s for s in rol["semanas"] if s["grupo_id"] == ga]) == 6
    assert g["dias"][LUNES.isoformat()] == 0 and g["dias"][(LUNES + timedelta(days=1)).isoformat()] == dia
    assert g["dias"][(LUNES + timedelta(days=15)).isoformat()] == noche
    assert {"fecha": festivo.isoformat(), "nombre": "Festivo de prueba"} in rol["festivos"]
    with SessionLocal() as db:
        grupo = db.get(Grupo, ga)
        ciclo = services.ciclo_grupo(grupo)
        assert ciclo.es_laboral(LUNES + timedelta(days=1)) and not ciclo.es_laboral(LUNES)   # las semanas asignadas mandan
        assert rotacion.turno_asignado(None, grupo, LUNES + timedelta(days=15)) == noche

    # el operario ve su rol en su calendario; sin el permiso no lo asigna ni ve el de todos
    with SessionLocal() as db:
        jornada = db.scalar(select(TipoJornada).where(TipoJornada.usa_ciclo_grupo.is_(True)))
        op = db.query(Usuario).filter(Usuario.numero_empleado == "R-9001").first()
        if op is None:
            op = Usuario(numero_empleado="R-9001", nombre="Operario Rol", email_personal="rol9001@empresa.com", rol="planta",
                         password_hash=hash_password("Clave12345"), fecha_ingreso=date(2020, 1, 6), sede_id=sede)
            db.add(op)
        op.grupo_id, op.tipo_jornada_id = ga, jornada.id
        db.commit()
    o = entrar("rol9001@empresa.com", "Clave12345")
    mio = o.get(f"/api/rol/mio?anio={LUNES.year}").json()
    assert mio["grupo"]["id"] == ga and mio["dias"][(LUNES + timedelta(days=1)).isoformat()] == dia
    assert {dia, noche} <= {t["id"] for t in mio["turnos"]}
    assert o.get(f"/api/rol?desde={desde}&hasta={hasta}").status_code == 403
    assert o.post("/api/rol/semanas", json=rota).status_code == 403

    # quitar una semana (todos sus grupos)
    assert c.delete(f"/api/rol/semanas/{LUNES}").status_code == 204
    assert c.delete(f"/api/rol/semanas/{LUNES}").status_code == 404
    assert entrar("admin@empresa.com", "Admin123").get("/api/rol/mio?anio=2026").json()["grupo"] is None


def test_semana_que_cruza_de_anio_usa_el_maximo_del_lunes():
    c = entrar("admin@empresa.com", "Admin123")
    turnos = {t["nombre"]: t["id"] for t in c.get("/api/turnos").json()}
    dia = turnos["Día patrón"] if "Día patrón" in turnos else _turnos(c)[0]
    g = next((x for x in c.get("/api/grupos").json() if x["nombre"] == "Rol cruce de año"), None) \
        or c.post("/api/grupos", json={"nombre": "Rol cruce de año", "tipo_ciclo": "semanal"}).json()
    cuerpo = {"grupos": [{"grupo_id": g["id"], "turno_id": dia, "dias": [0, 1, 2, 3]}]}   # 48 h
    # Del 28 de diciembre de 2026 al 3 de enero de 2027: empieza con 48 h de máximo
    assert c.post("/api/rol/semanas/vista", json={**cuerpo, "desde": "2026-12-28"}).json()["excede"] == []
    # Ya en 2027 el máximo es de 46 h
    assert c.post("/api/rol/semanas/vista", json={**cuerpo, "desde": "2027-01-04"}).json()["excede"] != []


def test_semana_debajo_del_minimo_del_turno():
    c = entrar("admin@empresa.com", "Admin123")
    base = {"hora_entrada": "07:00", "hora_salida": "19:00", "horas_jornada": 12, "fijo": False, "horas_semana": 36}
    t = next((x for x in c.get("/api/turnos").json() if x["nombre"] == "Día mínimo"), None) \
        or c.post("/api/turnos", json={**base, "nombre": "Día mínimo"}).json()
    g = next((x for x in c.get("/api/grupos").json() if x["nombre"] == "Rol mínimo"), None) \
        or c.post("/api/grupos", json={"nombre": "Rol mínimo", "tipo_ciclo": "semanal"}).json()
    corto = {"desde": "2026-11-02", "grupos": [{"grupo_id": g["id"], "turno_id": t["id"], "dias": [0, 1]}]}   # 24 h < 36 h
    v = c.post("/api/rol/semanas/vista", json=corto).json()
    assert v["falta"] == ["semana 45: Rol mínimo 24 h de 36 h"] and v["semanas"][0]["grupos"][0]["falta"]
    r = c.post("/api/rol/semanas", json=corto)
    assert r.status_code == 422 and "mínimo" in r.json()["detail"]
    ok = {**corto, "grupos": [{**corto["grupos"][0], "dias": [0, 1, 2]}]}                                   # 36 h
    assert c.post("/api/rol/semanas/vista", json=ok).json()["falta"] == []
    assert c.post("/api/rol/semanas", json=ok).status_code == 200
