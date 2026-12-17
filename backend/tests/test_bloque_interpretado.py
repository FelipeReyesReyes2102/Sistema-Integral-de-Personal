"""El periodo largo se reconoce solo: varias solicitudes seguidas (sin días laborales entre ellas) se juntan y cuentan
los turnos realmente descontados, no solo los días hábiles."""
from datetime import date, timedelta

from app import reglas
from app.database import SessionLocal
from app.models import SolicitudVacaciones, Usuario
from app.seed import main as seed
from tests.test_api import FIRMA, login

OFICINA = reglas.Ciclo()                       # lunes a viernes
LUNES = date(2027, 3, 1)


def test_solicitudes_seguidas_se_juntan():
    # Lunes a viernes + el lunes siguiente (el fin de semana es descanso): un tramo de 6 días
    sols = [(LUNES, LUNES + timedelta(days=4), 5.0), (LUNES + timedelta(days=7), LUNES + timedelta(days=7), 1.0)]
    assert reglas.tramos_seguidos(sols, OFICINA, set()) == [(LUNES, LUNES + timedelta(days=7), 6.0)]
    assert reglas.forma_bloque(sols, 6, OFICINA, set())


def test_un_dia_laboral_entre_ellas_las_separa():
    # Lunes a jueves y el lunes siguiente: el viernes laboral las separa
    sols = [(LUNES, LUNES + timedelta(days=3), 4.0), (LUNES + timedelta(days=7), LUNES + timedelta(days=7), 1.0)]
    assert len(reglas.tramos_seguidos(sols, OFICINA, set())) == 2
    assert not reglas.forma_bloque(sols, 5, OFICINA, set())
    # Si ese viernes es festivo, sí quedan seguidas
    assert reglas.forma_bloque(sols, 5, OFICINA, {LUNES + timedelta(days=4)})


def test_cuentan_los_turnos_descontados():
    # Planta: 48 h en jornada de 12 h son 4 turnos aunque solo se vean 3 días hábiles hoy
    assert reglas.forma_bloque([(LUNES, LUNES + timedelta(days=3), 48 / 12)], 4, OFICINA, set())
    assert not reglas.forma_bloque([(LUNES, LUNES + timedelta(days=2), 3.0)], 4, OFICINA, set())


def _limpio(email):
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == email).one()
        from app.models import PasoSolicitud  # SQLite no borra en cascada: sin esto quedan pasos huérfanos
        ids = [s.id for s in db.query(SolicitudVacaciones).filter(SolicitudVacaciones.usuario_id == u.id)]
        db.query(PasoSolicitud).filter(PasoSolicitud.vacacion_id.in_(ids)).delete()
        db.query(SolicitudVacaciones).filter(SolicitudVacaciones.usuario_id == u.id).delete()
        db.commit()
        return u.id


def test_completa_el_periodo_largo_con_solicitudes_seguidas():
    seed()
    adm, ana = login("admin@empresa.com", "Admin123"), login("ana@empresa.com", "Cambiar123")
    _limpio("ana@empresa.com")
    p = ana.get("/api/periodos").json()[0]
    ajuste_antes = p["ajuste_horas"]
    adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": ajuste_antes + 120, "nota_ajuste": "prueba bloque"})
    p = next(x for x in ana.get("/api/periodos").json() if x["id"] == p["id"])
    assert not p["bloque_cumplido"] and p["minimo_dias"] == 6
    # Un lunes dentro del periodo, sin festivos en esas dos semanas
    lun = date.today() + timedelta(weeks=3)
    lun -= timedelta(days=lun.weekday())
    esperado = lambda l: [str(l + timedelta(days=i)) for i in (0, 1, 2, 3, 4, 7)]
    for _ in range(10):
        dias = ana.post("/api/vacaciones/dias-laborales",
                        json={"fecha_inicio": str(lun), "fecha_fin": str(lun + timedelta(days=7))}).json()["fechas"]
        if dias == esperado(lun):
            break
        lun += timedelta(weeks=1)
    assert dias == esperado(lun), dias
    base = {"periodo_id": p["id"], "firma": FIRMA, "enviar": True}
    sem = {**base, "fecha_inicio": str(lun), "fecha_fin": str(lun + timedelta(days=4))}
    r = ana.post("/api/vacaciones", json=sem)
    assert r.status_code == 201, r.text
    # Antes de pedir el lunes siguiente: 5 días no son su periodo largo
    assert next(x for x in ana.get("/api/periodos").json() if x["id"] == p["id"])["bloque_cumplido"] is False
    lunes2 = {**base, "fecha_inicio": str(lun + timedelta(days=7)), "fecha_fin": str(lun + timedelta(days=7))}
    c = ana.post("/api/vacaciones/calcular", json=lunes2).json()
    assert not any("seguidos" in e or "juntos" in e for e in c["errores"]), c
    assert ana.post("/api/vacaciones", json=lunes2).status_code == 201
    # Juntas forman los 6 días seguidos
    assert next(x for x in ana.get("/api/periodos").json() if x["id"] == p["id"])["bloque_cumplido"] is True
    _limpio("ana@empresa.com")
    adm.put(f"/api/periodos/{p['id']}/ajuste", json={"ajuste_horas": ajuste_antes, "nota_ajuste": ""})
