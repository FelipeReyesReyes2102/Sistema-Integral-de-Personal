"""Catálogo de tipos de empleado (Configuración → Tipos de empleado): base, nuevos, su política y la ficha."""
from datetime import time

from app.database import SessionLocal
from app.models import PoliticaHoras, Turno, Usuario
from app.sedes import sede_principal
from app.seed import main as seed
from tests.test_consultas import entrar

seed()


def _limpiar():
    with SessionLocal() as db:
        if u := db.query(Usuario).filter(Usuario.numero_empleado == "TE-1").first():
            db.delete(u)
        db.commit()
    admin = entrar("admin@empresa.com", "Admin123")
    for t in admin.get("/api/tipos-empleado").json():
        if t["nombre"].startswith("Mantenimiento TE"):
            admin.delete(f"/api/tipos-empleado/{t['id']}")
    return admin


def test_base_administrativo_y_operaciones():
    admin = _limpiar()
    lista = admin.get("/api/tipos-empleado").json()
    base = {t["clave"]: t for t in lista if t["base"]}
    assert set(base) == {"administrativo", "operaciones"}
    assert base["operaciones"]["operativo"] and not base["administrativo"]["operativo"]
    assert base["operaciones"]["politica_horas"] is not None
    op = base["operaciones"]
    # Un tipo base no cambia si va en grupos, no se desactiva ni se borra; sí se le cambia el nombre
    datos = {"nombre": op["nombre"], "descripcion": None, "operativo": False, "activo": True}
    assert admin.put(f"/api/tipos-empleado/{op['id']}", json=datos).status_code == 422
    assert admin.put(f"/api/tipos-empleado/{op['id']}", json={**datos, "operativo": True, "activo": False}).status_code == 422
    assert admin.delete(f"/api/tipos-empleado/{op['id']}").status_code == 400
    r = admin.put(f"/api/tipos-empleado/{op['id']}", json={**datos, "operativo": True, "descripcion": "Planta"})
    assert r.status_code == 200 and r.json()["descripcion"] == "Planta"
    admin.put(f"/api/tipos-empleado/{op['id']}", json={**datos, "operativo": True, "descripcion": op["descripcion"]})


def test_crear_editar_y_borrar_un_tipo():
    admin = _limpiar()
    r = admin.post("/api/tipos-empleado", json={"nombre": "Mantenimiento TE", "operativo": True})
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["clave"] == "mantenimiento_te" and t["operativo"] and not t["base"] and t["empleados"] == 0
    # Se crea su política de conversión por horas (inactiva: saldo en días)
    with SessionLocal() as db:
        p = db.query(PoliticaHoras).filter(PoliticaHoras.sede_id == t["sede_id"], PoliticaHoras.tipo_empleado == t["clave"]).one()
        assert not p.activa
    # Nombre repetido en la sede
    assert admin.post("/api/tipos-empleado", json={"nombre": "Mantenimiento TE"}).status_code == 409
    # Se desactiva y se borra; su política se va con él
    r = admin.put(f"/api/tipos-empleado/{t['id']}", json={"nombre": "Mantenimiento TE", "operativo": True, "activo": False})
    assert r.status_code == 200 and not r.json()["activo"]
    assert admin.delete(f"/api/tipos-empleado/{t['id']}").status_code == 204
    with SessionLocal() as db:
        assert not db.query(PoliticaHoras).filter(PoliticaHoras.sede_id == t["sede_id"], PoliticaHoras.tipo_empleado == t["clave"]).count()
    # Un empleado sin permiso de configuración no crea tipos
    emp = entrar("laura@empresa.com")
    assert emp.post("/api/tipos-empleado", json={"nombre": "Mantenimiento TE 2"}).status_code == 403


def test_alta_y_ficha_con_el_catalogo():
    admin = _limpiar()
    with SessionLocal() as db:
        sede = sede_principal(db).id
        oficina = db.query(Turno).filter(Turno.sede_id == sede, Turno.activo.is_(True), Turno.fijo.is_(True)).first()
        if oficina is None:
            oficina = Turno(sede_id=sede, nombre="Oficina TE", hora_entrada=time(8), hora_salida=time(17), horas_jornada=8,
                            fijo=True, dias_fijos="0,1,2,3,4")
            db.add(oficina)
            db.commit()
        oficina = oficina.id
    tipos = {t["clave"]: t for t in admin.get("/api/tipos-empleado").json()}
    # Sin indicarlo, planta queda como Operaciones
    r = admin.post("/api/usuarios", json={"numero_empleado": "TE-1", "nombre": "Operario TE", "rol": "planta",
                                          "fecha_ingreso": "2020-01-15", "turno_id": oficina})
    assert r.status_code == 201, r.text
    u = r.json()
    assert u["tipo_empleado_id"] == tipos["operaciones"]["id"] and u["tipo_empleado_nombre"] == "Operaciones"
    # Operaciones puede tener cualquier turno activo, también uno fijo como Oficina: se conserva
    assert u["turno_id"] == oficina
    # Un tipo nuevo de planta, desde la ficha
    nuevo = admin.post("/api/tipos-empleado", json={"nombre": "Mantenimiento TE", "operativo": True}).json()
    r = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": nuevo["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["tipo_empleado"] == "mantenimiento_te" and r.json()["rol"] == "planta" and r.json()["turno_id"] == oficina
    # Con empleados no se borra
    assert admin.delete(f"/api/tipos-empleado/{nuevo['id']}").status_code == 400
    # Editar sus datos sin indicar el tipo lo conserva
    datos = {k: r.json()[k] for k in ("numero_empleado", "nombre", "rol", "fecha_ingreso", "sede_id", "turno_id")}
    assert admin.put(f"/api/usuarios/{u['id']}", json=datos).json()["tipo_empleado_id"] == nuevo["id"]
    # Administrativo: pasa a oficina con un turno fijo
    a = admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": tipos["administrativo"]["id"]}).json()
    assert a["rol"] == "oficina" and a["tipo_empleado"] == "administrativo"
    # Un tipo inactivo o inexistente no se asigna
    admin.put(f"/api/tipos-empleado/{nuevo['id']}", json={"nombre": "Mantenimiento TE", "operativo": True, "activo": False})
    assert admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": nuevo["id"]}).status_code == 422
    assert admin.post(f"/api/usuarios/{u['id']}/asignar", json={"tipo_empleado_id": 999999}).status_code == 422
    _limpiar()
