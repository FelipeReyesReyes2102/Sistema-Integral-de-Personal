"""Políticas de conversión por horas por tipo de empleado: activas, el saldo se lleva y se muestra en horas;
desactivadas, cada día de la tabla es un día de la jornada y se muestra en días."""
from datetime import date, timedelta

from app.database import SessionLocal
from app.models import PoliticaHoras, Sede, TipoJornada, Usuario
from app.security import hash_password
from app.sedes import crear_politicas_horas
from app.services import saldo_en_horas, saldo_periodo, sincronizar_periodos, tipo_empleado
from app.seed import main as seed
from tests.test_api import login

seed()


def _preparar():
    with SessionLocal() as db:
        sede = db.query(Sede).filter(Sede.nombre == "Sede Política Horas").first()
        if sede is None:
            sede = Sede(nombre="Sede Política Horas", ubicacion_microsoft="Sede Política Horas", equivalencia_horas=True)
            db.add(sede)
            db.commit()
        crear_politicas_horas(db, sede)
        planta = db.query(TipoJornada).filter(TipoJornada.sede_id == sede.id, TipoJornada.nombre == "Planta 12 h").first()
        if planta is None:
            planta = TipoJornada(sede_id=sede.id, nombre="Planta 12 h", horas_dia=12, bloque_minimo=4, usa_ciclo_grupo=True)
            db.add(planta)
            db.commit()
        u = db.query(Usuario).filter(Usuario.email == "op.horas@empresa.com").first()
        if u is None:
            u = Usuario(numero_empleado="OPH-1", nombre="Operario Horas", email="op.horas@empresa.com", rol="planta",
                        password_hash=hash_password("Cambiar123"), fecha_ingreso=date.today() - timedelta(days=400),
                        sede_id=sede.id, tipo_jornada_id=planta.id)
            db.add(u)
            db.commit()
        return sede.id, u.id


def _politica(db, sede_id, tipo):
    return db.query(PoliticaHoras).filter(PoliticaHoras.sede_id == sede_id, PoliticaHoras.tipo_empleado == tipo).one()


def test_politica_activa_y_desactivada():
    sede_id, uid = _preparar()
    with SessionLocal() as db:
        # Operaciones arranca como la equivalencia de la sede (activa); administrativo, en días
        assert _politica(db, sede_id, "operaciones").activa and not _politica(db, sede_id, "administrativo").activa
        u = db.get(Usuario, uid)
        assert tipo_empleado(u) == "operaciones" and saldo_en_horas(u)
        p = sincronizar_periodos(db, u)[0]
        assert p.horas_otorgadas == p.dias_ley * 8  # 12 días × 8 h = 96 h, que se toman en turnos de 12 h
        assert saldo_periodo(db, p).saldo_en_horas

        # Se modifica la conversión: 1 día de la tabla = 10 h
        pol = _politica(db, sede_id, "operaciones")
        pol.horas_por_dia = 10
        db.commit()
        db.expire_all()
        u = db.get(Usuario, uid)
        assert sincronizar_periodos(db, u)[0].horas_otorgadas == p.dias_ley * 10

        # Desactivada: cada día de la tabla es un turno completo y el saldo se muestra en días
        pol = _politica(db, sede_id, "operaciones")
        pol.activa = False
        db.commit()
        db.expire_all()
        u = db.get(Usuario, uid)
        p = sincronizar_periodos(db, u)[0]
        assert p.horas_otorgadas == p.dias_ley * 12 and not saldo_en_horas(u)
        s = saldo_periodo(db, p)
        assert s.dias_total == p.dias_ley and not s.saldo_en_horas

        pol.activa, pol.horas_por_dia = True, 8  # como estaba
        db.commit()


def test_api_politicas_horas():
    otra_sede, _ = _preparar()
    gh = login("admin@empresa.com", "Admin123")
    lista = gh.get("/api/politicas-horas").json()
    assert {p["tipo_empleado"] for p in lista} == {"operaciones", "administrativo"}
    adm = next(p for p in lista if p["tipo_empleado"] == "administrativo")
    r = gh.put(f"/api/politicas-horas/{adm['id']}", json={
        "nombre": "Horas administrativos", "activa": False, "horas_por_dia": 8, "por_horas": True, "minimo_horas": 2,
        "descripcion": "Prueba"})
    assert r.status_code == 200 and r.json()["nombre"] == "Horas administrativos" and r.json()["minimo_horas"] == 2
    # La política aparece en la política de la sede
    assert any(p["nombre"] == "Horas administrativos" for p in gh.get("/api/politica").json()["politicas_horas"])
    # La de otra sede no se puede editar desde esta
    with SessionLocal() as db:
        ajena = _politica(db, otra_sede, "operaciones").id
    r = gh.put(f"/api/politicas-horas/{ajena}", json={"nombre": "Otra", "activa": False, "horas_por_dia": 8})
    assert r.status_code == 404
    # Un empleado sin permiso de configuración no puede editarlas
    emp = login("op.horas@empresa.com", "Cambiar123")
    assert emp.put(f"/api/politicas-horas/{adm['id']}", json={"nombre": "Otra", "activa": True, "horas_por_dia": 8}).status_code == 403
    gh.put(f"/api/politicas-horas/{adm['id']}", json={"nombre": adm["nombre"], "activa": False, "horas_por_dia": 8})
