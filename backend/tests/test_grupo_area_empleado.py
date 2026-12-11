"""Alta y edición de personal de planta: el departamento decide su área y el grupo decide su turno."""
from datetime import time

from app.database import SessionLocal
from app.models import Grupo, Subgrupo, Turno, Usuario
from app.sedes import sede_principal
from app.seed import main as seed
from tests.test_consultas import entrar

seed()


def _mundo():
    with SessionLocal() as db:
        sede = sede_principal(db).id
        for sg in db.query(Subgrupo).filter(Subgrupo.nombre == "AMP").all():
            db.delete(sg)
        for n in ("GAE-1", "GAE-2", "GAE-3"):
            if u := db.query(Usuario).filter(Usuario.numero_empleado == n).first():
                db.delete(u)
        for n in ("Grupo con horario", "Grupo sin horario"):
            if g := db.query(Grupo).filter(Grupo.nombre == n).first():
                db.delete(g)
        db.flush()
        def turno(nombre, entrada, salida):
            t = db.query(Turno).filter(Turno.sede_id == sede, Turno.nombre == nombre).first()
            if t is None:
                t = Turno(sede_id=sede, nombre=nombre, hora_entrada=time(entrada), hora_salida=time(salida), horas_jornada=12)
                db.add(t)
            return t
        noche, dia = turno("Noche GAE", 19, 7), turno("Día GAE", 7, 19)
        area = Subgrupo(sede_id=sede, nombre="AMP")
        db.add(area)
        db.flush()
        con = Grupo(nombre="Grupo con horario", sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4", turno_fijo_id=noche.id)
        sin = Grupo(nombre="Grupo sin horario", sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4")
        db.add_all([con, sin])
        db.commit()
        return {"sede": sede, "noche": noche.id, "dia": dia.id, "area": area.id, "con": con.id, "sin": sin.id}


def _alta(admin, nomina, **extra):
    datos = {"numero_empleado": nomina, "nombre": f"Operario {nomina}", "rol": "planta", "fecha_ingreso": "2020-01-15", **extra}
    r = admin.post("/api/usuarios", json=datos)
    assert r.status_code == 201, r.text
    return r.json()


def test_departamento_y_area_ligados():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    # Alta con un departamento que es área de su sede: entra al área
    u = _alta(admin, "GAE-1", departamento="AMP")
    assert u["subgrupo_id"] == m["area"]
    # Editarle otro departamento lo saca del área
    datos = {k: u[k] for k in ("numero_empleado", "nombre", "rol", "fecha_ingreso", "sede_id")}
    r = admin.put(f"/api/usuarios/{u['id']}", json={**datos, "departamento": "Calidad"})
    assert r.status_code == 200, r.text
    assert r.json()["subgrupo_id"] is None
    # Elegir el área en la ficha también cambia su departamento
    r = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"subgrupo_id": m["area"]})
    assert r.status_code == 200, r.text
    assert r.json()["subgrupo_id"] == m["area"] and r.json()["departamento"] == "AMP"
    r = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"subgrupo_id": None})
    assert r.json()["subgrupo_id"] is None
    # Quien no es de planta no va en un área
    oficina = admin.post("/api/usuarios", json={"numero_empleado": "GAE-3", "nombre": "Oficina GAE", "rol": "oficina",
                                                "email": "gae3@o-tek.com", "fecha_ingreso": "2020-01-15", "departamento": "AMP"}).json()
    assert oficina["subgrupo_id"] is None
    assert admin.post(f"/api/usuarios/{oficina['id']}/asignar", json={"subgrupo_id": m["area"]}).status_code == 422
    # La ficha puede leer las áreas
    assert any(a["id"] == m["area"] for a in admin.get("/api/areas").json())


def test_turno_lo_da_el_grupo():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    grupos = {g["id"]: g for g in admin.get("/api/grupos").json()}
    assert grupos[m["con"]]["turno_hoy_id"] == m["noche"]
    assert grupos[m["sin"]]["turno_hoy_id"] is None
    # Con un grupo que tiene horario, el turno elegido no cuenta: toma el del grupo
    u = _alta(admin, "GAE-1", grupo_id=m["con"], turno_id=m["dia"])
    assert u["turno_id"] == m["noche"]
    r = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"turno_id": m["dia"]})
    assert r.status_code == 422
    # Sin horario en el grupo, se elige libre
    v = _alta(admin, "GAE-2", grupo_id=m["sin"], turno_id=m["dia"])
    assert v["turno_id"] == m["dia"]
    # Ahora el grupo sin horario tiene el que comparten sus integrantes
    assert {g["id"]: g for g in admin.get("/api/grupos").json()}[m["sin"]]["turno_hoy_id"] == m["dia"]
    # Pasarlo de grupo en la ficha le cambia el turno al del grupo nuevo
    r = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"grupo_id": m["sin"]})
    assert r.status_code == 200, r.text
    assert r.json()["turno_id"] == m["dia"]


def test_tipo_de_empleado_en_la_ficha():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    u = _alta(admin, "GAE-1", grupo_id=m["con"], departamento="AMP")
    assert u["subgrupo_id"] == m["area"]
    tipos = {t["clave"]: t["id"] for t in admin.get("/api/tipos-empleado").json()}
    # Administrativo: pasa a oficina con un turno fijo (lunes a viernes), sin grupo ni área
    r = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": tipos["administrativo"]})
    assert r.status_code == 200, r.text
    a = r.json()
    assert a["rol"] == "oficina" and a["grupo_id"] is None and a["subgrupo_id"] is None
    with SessionLocal() as db:
        fijo = db.get(Usuario, u["id"]).turno
        assert fijo.fijo
        fijo = fijo.id
    # Operaciones: vuelve a planta; puede tener cualquier turno activo, así que conserva el que tiene
    o = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": tipos["operaciones"]}).json()
    assert o["rol"] == "planta" and o["tipo_empleado"] == "operaciones" and o["turno_id"] == fijo
    assert admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": 999999}).status_code == 422


def test_grupo_solo_nombre_descripcion_color_y_activo():
    admin = entrar("admin@empresa.com", "Admin123")
    simple = {"nombre": "Grupo sencillo", "descripcion": "Solo agrupa", "color": "#ef6c00", "activo": True}
    g = next((x for x in admin.get("/api/grupos").json() if x["nombre"] == "Grupo sencillo"), None)
    if g is None:
        r = admin.post("/api/grupos", json=simple)
        assert r.status_code == 201, r.text
        g = r.json()
    assert g["tipo_ciclo"] == "semanal"                  # sus días se asignan en Rol de turnos
    # Uno con ciclo 4x4: editar nombre, descripción, color y activo no le cambia el ciclo
    a = next(x for x in admin.get("/api/grupos").json() if x["tipo_ciclo"] == "rotativo")
    r = admin.put(f"/api/grupos/{a['id']}", json={"nombre": a["nombre"], "descripcion": "Otra", "color": "#123456", "activo": a["activo"]})
    assert r.status_code == 200, r.text
    b = r.json()
    assert (b["tipo_ciclo"], b["dias_trabajo"], b["dias_descanso"], b["fecha_inicio_ciclo"]) == \
           (a["tipo_ciclo"], a["dias_trabajo"], a["dias_descanso"], a["fecha_inicio_ciclo"])
    assert (b["descripcion"], b["color"]) == ("Otra", "#123456")
    admin.put(f"/api/grupos/{a['id']}", json={"nombre": a["nombre"], "descripcion": a["descripcion"], "color": a["color"], "activo": a["activo"]})
