"""Tipos de usuario: las funciones de cada tipo se respetan en el backend (no solo en el menú).

Las pruebas comparten la base sqlite: cada una deja los permisos de los tipos del sistema como estaban.
"""
from contextlib import contextmanager
from datetime import date, timedelta

from app.database import SessionLocal
from app.models import Usuario
from app.security import hash_password
from app.seed import main as seed
from app.sedes import sede_principal
from tests.test_consultas import entrar
from tests.test_roles_manuales import _administrador

seed()

ROOT = "tipos-root@empresa.com"


def _root():
    """Super administrador propio de estas pruebas (otras pruebas desactivan a los demás)."""
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == ROOT).first()
        if u is None:
            db.add(Usuario(numero_empleado="TU-ROOT", nombre="Root Tipos", email=ROOT, rol="superadmin",
                           password_hash=hash_password("Root12345"), fecha_ingreso=date(2020, 1, 1),
                           sede_id=sede_principal(db).id))
        else:
            u.activo, u.bloqueado_hasta, u.intentos_fallidos = True, None, 0
        db.commit()
    return entrar(ROOT, "Root12345")


def _tipos(root) -> dict:
    r = root.get("/api/tipos-usuario")
    assert r.status_code == 200, r.text
    return {t["clave"]: t for t in r.json()["tipos"]}


@contextmanager
def _sin(root, clave: str, funcion: str):
    """Le quita una función a un tipo del sistema y la devuelve al terminar (aunque la prueba falle)."""
    t = _tipos(root)[clave]
    original = t["permisos"]
    assert funcion in original
    r = root.put(f"/api/tipos-usuario/{t['id']}", json={"nombre": t["nombre"],
                                                         "permisos": [p for p in original if p != funcion]})
    assert r.status_code == 200, r.text
    try:
        yield
    finally:
        r = root.put(f"/api/tipos-usuario/{t['id']}", json={"nombre": t["nombre"], "permisos": original})
        assert r.status_code == 200, r.text


def _asignar_tipo(email: str, tipo_id: int | None) -> int:
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == email).one()
        u.tipo_usuario_id = tipo_id
        db.commit()
        return u.id


def test_tipo_basado_en_oficina_con_empleados_ver():
    root = _root()
    r = root.post("/api/tipos-usuario", json={
        "nombre": "Asistente GH prueba", "base": "oficina",
        "permisos": ["solicitudes.vacaciones", "solicitudes.permisos", "empleados.ver"]})
    assert r.status_code == 201, r.text
    tipo = r.json()
    ana = entrar("ana@empresa.com")
    assert ana.get("/api/usuarios").status_code == 403  # Oficinas no ve empleados
    try:
        ana_id = _asignar_tipo("ana@empresa.com", tipo["id"])
        ana = entrar("ana@empresa.com")
        me = ana.get("/api/auth/me").json()
        assert "empleados.ver" in me["permissions"] and "empleados.editar" not in me["permissions"]
        r = ana.get("/api/usuarios")
        assert r.status_code == 200, r.text
        lista = r.json()
        assert len(lista) > 1 and any(u["email"] for u in lista if u["id"] != ana_id)  # con datos, no solo lo básico
        otro = next(u for u in lista if u["id"] != ana_id and u["activo"])
        assert ana.get(f"/api/usuarios/{otro['id']}").status_code == 200   # su ficha
        assert ana.get(f"/api/periodos?usuario_id={otro['id']}").status_code == 200  # su saldo
        # Ver no es editar
        assert ana.post("/api/usuarios", json={"numero_empleado": "TU-X", "nombre": "X", "rol": "oficina",
                                               "fecha_ingreso": "2024-01-01"}).status_code == 403
        # Con empleados asignados no se borra
        r = root.delete(f"/api/tipos-usuario/{tipo['id']}")
        assert r.status_code == 409, r.text
    finally:
        _asignar_tipo("ana@empresa.com", None)
    assert root.delete(f"/api/tipos-usuario/{tipo['id']}").status_code == 204


def test_gh_no_asigna_un_tipo_con_mas_permisos_que_el_suyo():
    root, gh = _root(), entrar("admin@empresa.com", "Admin123")
    r = root.post("/api/tipos-usuario", json={"nombre": "Seguridad prueba", "base": "oficina",
                                              "permisos": ["solicitudes.vacaciones", "seguridad.tipos"]})
    assert r.status_code == 201, r.text
    tipo = r.json()
    try:
        r = gh.post("/api/usuarios", json={"numero_empleado": "TU-200", "nombre": "Usuario TU-200",
                                           "email": "tu200@empresa.com", "rol": "oficina", "tipo_usuario_id": tipo["id"],
                                           "fecha_ingreso": "2022-01-10", "password": "Clave12345"})
        assert r.status_code == 403 and "permisos que tú no tienes" in r.text
    finally:
        assert root.delete(f"/api/tipos-usuario/{tipo['id']}").status_code == 204


def _home_office_de_ana(ana) -> int:
    for k in range(10, 40):  # primer día laboral libre desde dentro de 10 días
        d = date.today() + timedelta(days=k)
        if d.weekday() >= 5:
            continue
        r = ana.post("/api/permisos", json={"tipo": "home_office", "fecha": str(d), "fecha_fin": str(d),
                                            "motivo": "Tipos de usuario"})
        if r.status_code == 201:
            return r.json()["id"]
    raise AssertionError(r.text)


def test_gh_sin_aprobaciones_de_sede_no_ve_toda_la_sede():
    root, gh, ana = _root(), entrar("admin@empresa.com", "Admin123"), entrar("ana@empresa.com")
    pid = _home_office_de_ana(ana)
    try:
        assert any(p["id"] == pid for p in gh.get("/api/permisos?todos=true").json())
        assert "todas" in gh.get("/api/pendientes").json()
        assert gh.get(f"/api/permisos/{pid}").status_code == 200
        with _sin(root, "admin", "aprobaciones.sede"):
            gh = entrar("admin@empresa.com", "Admin123")
            me = gh.get("/api/auth/me").json()
            assert "aprobaciones.sede" not in me["permissions"] and "solicitudes:todas" not in me["permissions"]
            todas = gh.get("/api/permisos?todos=true").json()
            assert all(p["usuario_id"] == me["id"] for p in todas)  # solo las suyas
            assert "todas" not in gh.get("/api/pendientes").json()
            # Sigue viendo empleados (otra función), pero ya no la sede completa de solicitudes
            assert gh.get("/api/usuarios").status_code == 200
        gh = entrar("admin@empresa.com", "Admin123")
        assert any(p["id"] == pid for p in gh.get("/api/permisos?todos=true").json())
    finally:
        assert ana.delete(f"/api/permisos/{pid}").status_code == 204


def test_administrador_sin_festivos():
    root = _root()
    anio = date.today().year + 3
    festivo = {"fecha": f"{anio}-08-17", "nombre": "Festivo tipos de usuario", "aplica_a": "todos"}
    with _sin(root, "administrador", "configuracion.festivos"):
        adm = _administrador()
        assert adm.post("/api/festivos", json=festivo).status_code == 403
        assert adm.get("/api/rotacion").status_code == 200  # lo demás de Ajustes sigue igual
    adm = _administrador()
    r = adm.post("/api/festivos", json=festivo)
    assert r.status_code == 201, r.text
    assert adm.delete(f"/api/festivos/{r.json()['id']}").status_code == 204


def test_super_administrador_no_se_edita():
    root = _root()
    t = _tipos(root)["superadmin"]
    r = root.put(f"/api/tipos-usuario/{t['id']}", json={"nombre": t["nombre"], "permisos": []})
    assert r.status_code == 409, r.text
    # GH no edita tipos de usuario
    gh = entrar("admin@empresa.com", "Admin123")
    assert gh.put(f"/api/tipos-usuario/{t['id']}", json={"nombre": t["nombre"], "permisos": []}).status_code == 403
