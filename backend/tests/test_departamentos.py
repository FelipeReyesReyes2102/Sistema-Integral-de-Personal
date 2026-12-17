"""Catálogo fijo de departamentos: validación, equivalencias y migración de los nombres anteriores."""
from sqlalchemy import text

from app.database import SessionLocal, engine
from app.departamentos import DEPARTAMENTOS, normalizar
from app.migraciones import _normalizar_departamentos
from app.models import Usuario
from app.schemas import PermisoIn, UsuarioIn
from app.seed import main as seed
from tests.test_consultas import entrar

seed()


def test_normalizar_equivalencias():
    assert normalizar("Cadena De Suministros") == "Logística"
    assert normalizar("cadena suministro") == "Logística"
    assert normalizar("Operaciones") == "Producción"
    assert normalizar("IT") == "Sistemas"
    assert normalizar("Gestión Humana") == "GH"
    assert normalizar("Contabilidad") == "Finanzas"
    assert normalizar("logistica") == "Logística"
    assert normalizar("  ") is None and normalizar("Marketing") is None


def test_esquemas_aceptan_solo_el_catalogo():
    base = {"numero_empleado": "X-1", "nombre": "X", "fecha_ingreso": "2024-01-01"}
    assert UsuarioIn(**base, departamento="ingenieria").departamento == "Ingeniería"
    assert UsuarioIn(**base, departamento="").departamento is None
    try:
        UsuarioIn(**base, departamento="Marketing")
        assert False, "debió rechazarse"
    except ValueError as e:
        assert "no es válido" in str(e)
    assert PermisoIn(tipo="llegada_tarde", fecha="2026-01-05", departamento="IT").departamento == "Sistemas"


def test_endpoint_devuelve_catalogo():
    h = entrar("ana@empresa.com")
    r = h.get("/api/departamentos")
    assert r.status_code == 200 and r.json() == DEPARTAMENTOS


def test_migracion_pasa_nombres_anteriores():
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.departamento.is_not(None)).first()
        original = u.departamento
        u.departamento = "Cadena De Suministros"
        db.commit()
        uid = u.id
    with engine.begin() as conn:
        _normalizar_departamentos(conn)
        _normalizar_departamentos(conn)  # idempotente
    with SessionLocal() as db:
        u = db.get(Usuario, uid)
        assert u.departamento == "Logística"
        u.departamento = original
        db.commit()


def test_catalogo_editable():
    """GH agrega, renombra (los empleados pasan al nombre nuevo), desactiva y elimina departamentos."""
    h = entrar("admin@empresa.com", "Admin123")
    assert entrar("ana@empresa.com").get("/api/departamentos/catalogo").status_code == 403
    r = h.post("/api/departamentos", json={"nombre": "  Mercadotecnia "})
    assert r.status_code == 201 and r.json()["nombre"] == "Mercadotecnia"
    nuevo = r.json()["id"]
    assert h.post("/api/departamentos", json={"nombre": "mercadotécnia"}).status_code == 409
    assert "Mercadotecnia" in h.get("/api/departamentos").json()
    base = {"numero_empleado": "X-2", "nombre": "X", "fecha_ingreso": "2024-01-01"}
    assert UsuarioIn(**base, departamento="mercadotecnia").departamento == "Mercadotecnia"

    # Renombrar: los empleados que lo tienen pasan al nombre nuevo
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.activo.is_(True)).first()
        uid, original = u.id, u.departamento
        u.departamento = "Mercadotecnia"
        db.commit()
    r = h.put(f"/api/departamentos/{nuevo}", json={"nombre": "Marketing", "activo": True})
    assert r.status_code == 200 and r.json()["empleados"] == 1
    with SessionLocal() as db:
        assert db.get(Usuario, uid).departamento == "Marketing"

    # Con empleados no se elimina; desactivado ya no se ofrece pero sigue siendo válido
    assert h.delete(f"/api/departamentos/{nuevo}").status_code == 409
    assert h.put(f"/api/departamentos/{nuevo}", json={"nombre": "Marketing", "activo": False}).status_code == 200
    assert "Marketing" not in h.get("/api/departamentos").json()
    assert UsuarioIn(**base, departamento="Marketing").departamento == "Marketing"

    with SessionLocal() as db:
        db.get(Usuario, uid).departamento = original
        db.commit()
    assert h.delete(f"/api/departamentos/{nuevo}").status_code == 204
    assert all(d["nombre"] != "Marketing" for d in h.get("/api/departamentos/catalogo").json())
    try:
        UsuarioIn(**base, departamento="Marketing")
        assert False, "debió rechazarse"
    except ValueError:
        pass


def test_areas_son_departamentos():
    """Un área de un grupo es un departamento: si no está en el catálogo se agrega; al renombrar el departamento
    el área cambia de nombre y no se puede eliminar mientras sea un área."""
    h = entrar("admin@empresa.com", "Admin123")
    r = h.post("/api/areas", json={"nombre": "  tuberias "})
    assert r.status_code == 201, r.text
    area = r.json()
    assert area["nombre"] == "Tuberías"
    cat = {d["nombre"]: d for d in h.get("/api/departamentos/catalogo").json()}
    assert "Tuberías" in cat and cat["Tuberías"]["areas"]
    # Un departamento que ya existe no se duplica: el área toma su nombre
    r = h.put(f"/api/subgrupos/{area['id']}", json={"nombre": "calidad"})
    assert r.status_code == 200 and r.json()["nombre"] == "Calidad"
    h.put(f"/api/subgrupos/{area['id']}", json={"nombre": "Tuberías"})
    # Renombrar el departamento renombra el área; mientras sea área no se elimina
    tid = cat["Tuberías"]["id"]
    assert h.put(f"/api/departamentos/{tid}", json={"nombre": "Tubería", "activo": True}).status_code == 200
    with SessionLocal() as db:
        from app.models import Subgrupo
        assert db.get(Subgrupo, area["id"]).nombre == "Tubería"
    assert h.delete(f"/api/departamentos/{tid}").status_code == 409
    h.delete(f"/api/subgrupos/{area['id']}")
    assert h.delete(f"/api/departamentos/{tid}").status_code == 204
