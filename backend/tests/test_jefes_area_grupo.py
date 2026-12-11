"""Jefes de un área dentro de un grupo (p. ej. Accesorios del Grupo A): atienden solo a los de esa área y ese grupo;
si la combinación no tiene jefes, los atienden los jefes de toda el área."""
from datetime import date

from sqlalchemy import select

from app.database import SessionLocal
from app.models import AreaGrupoJefe, Grupo, Subgrupo, SubgrupoJefe, Usuario
from app.security import hash_password
from app.sedes import sede_principal
from app.seed import main as seed
from app.services import del_grupo, es_jefe_de, jefes_de_grupo
from tests.test_consultas import entrar

seed()


def _mundo():
    with SessionLocal() as db:
        sede = sede_principal(db).id

        def grupo(nombre):
            g = db.query(Grupo).filter(Grupo.nombre == nombre).first() or Grupo(
                nombre=nombre, sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4")
            db.add(g)
            return g
        ga, gb = grupo("Grupo A JAG"), grupo("Grupo B JAG")
        area = db.query(Subgrupo).filter(Subgrupo.nombre == "Accesorios JAG").first() or Subgrupo(sede_id=sede, nombre="Accesorios JAG")
        db.add(area)
        db.flush()

        def usuario(nomina, rol="oficina", es_jefe=False, grupo=None):
            u = db.query(Usuario).filter(Usuario.numero_empleado == nomina).first()
            if u is None:
                u = Usuario(numero_empleado=nomina, nombre=f"Persona {nomina}", email=f"{nomina.lower()}@o-tek.com", rol=rol,
                            es_jefe=es_jefe, password_hash=hash_password("Clave12345"), fecha_ingreso=date(2018, 1, 8), sede_id=sede)
                db.add(u)
                db.flush()
            u.activo, u.jefe_id = True, None
            if grupo:
                u.grupo_id, u.subgrupo_id = grupo.id, area.id
            return u.id
        ids = {"general": usuario("JAG-1", es_jefe=True), "de_a": usuario("JAG-2", es_jefe=True),
               "ea": usuario("JAG-3", "planta", grupo=ga), "eb": usuario("JAG-4", "planta", grupo=gb)}
        db.query(SubgrupoJefe).filter(SubgrupoJefe.subgrupo_id == area.id).delete()
        db.query(AreaGrupoJefe).filter(AreaGrupoJefe.subgrupo_id == area.id).delete()
        db.add(SubgrupoJefe(subgrupo_id=area.id, usuario_id=ids["general"]))
        db.commit()
        return {"sede": sede, "a": ga.id, "b": gb.id, "area": area.id, **ids}


def _a_cargo(db, jefe, ver=False):
    return set(db.scalars(select(Usuario.id).where(Usuario.id.in_(del_grupo(jefe, ver=ver)))))


def test_jefe_del_area_en_un_grupo():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    with SessionLocal() as db:  # sin jefes por grupo: todo el área es del jefe general
        assert jefes_de_grupo(db, db.get(Usuario, m["ea"])) == [m["general"]]
        assert {m["ea"], m["eb"]} <= _a_cargo(db, m["general"])

    r = admin.put(f"/api/grupos/{m['a']}/areas/{m['area']}/jefes", json={"usuario_ids": [m["de_a"]]})
    assert r.status_code == 200, r.text
    fila = next(x for x in r.json() if x["subgrupo_id"] == m["area"])
    assert [j["id"] for j in fila["jefes"]] == [m["de_a"]] and [j["id"] for j in fila["jefes_area"]] == [m["general"]]
    assert fila["empleados"] >= 1

    with SessionLocal() as db:
        ea, eb = db.get(Usuario, m["ea"]), db.get(Usuario, m["eb"])
        general, de_a = db.get(Usuario, m["general"]), db.get(Usuario, m["de_a"])
        # Accesorios del Grupo A lo aprueba su jefe; el Grupo B sigue con el jefe de toda el área
        assert jefes_de_grupo(db, ea) == [m["de_a"]] and jefes_de_grupo(db, eb) == [m["general"]]
        assert es_jefe_de(de_a, ea) and not es_jefe_de(de_a, eb)
        assert not es_jefe_de(general, ea) and es_jefe_de(general, ea, ver=True) and es_jefe_de(general, eb)
        assert m["ea"] in _a_cargo(db, m["de_a"]) and m["eb"] not in _a_cargo(db, m["de_a"])
        # El de toda el área: aprueba solo al B, pero ve a ambos (Mi equipo)
        assert m["ea"] not in _a_cargo(db, m["general"]) and m["eb"] in _a_cargo(db, m["general"])
        assert {m["ea"], m["eb"]} <= _a_cargo(db, m["general"], ver=True)
        # Si el jefe del grupo se da de baja, vuelve a atenderlo el de toda el área
        de_a.activo = False
        db.commit()
        assert jefes_de_grupo(db, ea) == [m["de_a"], m["general"]]
        assert m["ea"] in _a_cargo(db, m["general"])
        de_a.activo = True
        db.commit()

    # La pantalla de Áreas muestra los jefes del área en cada grupo
    area = next(a for a in admin.get("/api/areas").json() if a["id"] == m["area"])
    por_grupo = {g["grupo_id"]: [j["id"] for j in g["jefes"]] for g in area["jefes_por_grupo"]}
    assert por_grupo == {m["a"]: [m["de_a"]], m["b"]: []}
    assert admin.get(f"/api/grupos/{m['b']}/jefes-area").json()[0]["jefes"] == []

    # Quitar los jefes del grupo devuelve al de toda el área
    assert admin.put(f"/api/grupos/{m['a']}/areas/{m['area']}/jefes", json={"usuario_ids": []}).status_code == 200
    with SessionLocal() as db:
        assert jefes_de_grupo(db, db.get(Usuario, m["ea"])) == [m["general"]]


def test_solo_jefes_validos_y_con_permiso():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    r = admin.put(f"/api/grupos/{m['a']}/areas/{m['area']}/jefes", json={"usuario_ids": [m["ea"]]})
    assert r.status_code == 400  # no es jefe
    assert entrar("laura@empresa.com").put(f"/api/grupos/{m['a']}/areas/{m['area']}/jefes",
                                          json={"usuario_ids": [m["de_a"]]}).status_code == 403


def test_quitar_a_una_persona_del_grupo():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    assert entrar("laura@empresa.com").delete(f"/api/grupos/{m['a']}/miembros/{m['ea']}").status_code == 403
    assert admin.delete(f"/api/grupos/{m['b']}/miembros/{m['ea']}").status_code == 404  # no está en el B
    r = admin.delete(f"/api/grupos/{m['a']}/miembros/{m['ea']}")
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        u = db.get(Usuario, m["ea"])
        assert u.grupo_id is None and u.subgrupo_id == m["area"]  # conserva su área


def test_agregar_y_quitar_integrantes_del_area():
    m = _mundo()
    admin = entrar("admin@empresa.com", "Admin123")
    assert entrar("laura@empresa.com").delete(f"/api/subgrupos/{m['area']}/miembros/{m['ea']}").status_code == 403
    r = admin.delete(f"/api/subgrupos/{m['area']}/miembros/{m['ea']}")
    assert r.status_code == 200, r.text
    assert r.json()["total_miembros"] == 1
    assert admin.delete(f"/api/subgrupos/{m['area']}/miembros/{m['ea']}").status_code == 404  # ya no está
    with SessionLocal() as db:
        u = db.get(Usuario, m["ea"])
        assert u.subgrupo_id is None and u.grupo_id == m["a"]  # conserva su grupo
    # Agregar no toca a los que ya estaban; solo personal de planta
    assert admin.post(f"/api/subgrupos/{m['area']}/miembros/agregar", json={"usuario_ids": [m["general"]]}).status_code == 400
    r = admin.post(f"/api/subgrupos/{m['area']}/miembros/agregar", json={"usuario_ids": [m["ea"]]})
    assert r.status_code == 200, r.text
    assert r.json()["total_miembros"] == 2
    ids = {u["id"] for u in admin.get("/api/usuarios", params={"subgrupo_id": m["area"], "saldo": False}).json()}
    assert ids == {m["ea"], m["eb"]}


def test_migracion_jefes_de_area_por_grupo_no_se_vuelven_de_toda_el_area():
    """Datos de la versión anterior: cada área era de un grupo y su jefe atendía solo a esa área en ese grupo. Al
    juntar las áreas del mismo nombre, cada jefe queda como encargado del área en su grupo, no de toda el área."""
    from app.database import engine
    from app.migraciones import _normalizar_departamentos
    with SessionLocal() as db:
        sede = sede_principal(db).id
        ga = Grupo(nombre="Grupo A MIG", sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4")
        gb = Grupo(nombre="Grupo B MIG", sede_id=sede, tipo_ciclo="semanal", dias_semana="0,1,2,3,4")
        db.add_all([ga, gb])
        db.flush()
        a1 = Subgrupo(nombre="Accesorios MIG", grupo_id=ga.id)  # como estaban antes: dentro de un grupo, sin sede
        a2 = Subgrupo(nombre="Accesorios MIG", grupo_id=gb.id)
        ja = Usuario(numero_empleado="MIGJA", nombre="Jefe MIG A", rol="oficina", es_jefe=True,
                     password_hash=hash_password("Clave12345"), fecha_ingreso=date(2018, 1, 8), sede_id=sede)
        jb = Usuario(numero_empleado="MIGJB", nombre="Jefe MIG B", rol="oficina", es_jefe=True,
                     password_hash=hash_password("Clave12345"), fecha_ingreso=date(2018, 1, 8), sede_id=sede)
        db.add_all([a1, a2, ja, jb])
        db.flush()
        db.add_all([SubgrupoJefe(subgrupo_id=a1.id, usuario_id=ja.id), SubgrupoJefe(subgrupo_id=a2.id, usuario_id=jb.id)])
        db.commit()
        ids = dict(ga=ga.id, gb=gb.id, a1=a1.id, a2=a2.id, ja=ja.id, jb=jb.id)
    with engine.begin() as conn:
        _normalizar_departamentos(conn)
    with SessionLocal() as db:
        restantes = db.scalars(select(Subgrupo).where(Subgrupo.nombre == "Accesorios MIG")).all()
        assert [s.id for s in restantes] == [ids["a1"]] and restantes[0].grupo_id is None
        assert not db.scalars(select(SubgrupoJefe).where(SubgrupoJefe.subgrupo_id == ids["a1"])).all()
        encargados = {(x.grupo_id, x.usuario_id) for x in db.scalars(
            select(AreaGrupoJefe).where(AreaGrupoJefe.subgrupo_id == ids["a1"]))}
        assert encargados == {(ids["ga"], ids["ja"]), (ids["gb"], ids["jb"])}
