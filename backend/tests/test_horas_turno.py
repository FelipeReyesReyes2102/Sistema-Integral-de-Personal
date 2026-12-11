"""Las horas que descuenta un día de vacaciones y las reglas de vacaciones salen del turno de cada persona; sin turno,
las de su categoría (planta 12 h / oficina 8 h)."""
from datetime import date, time

from sqlalchemy import select

from app import reglas, services
from app.database import SessionLocal
from app.models import Turno, Usuario
from app.security import hash_password
from app.sedes import sede_principal
from app.seed import main as seed
from tests.test_consultas import entrar

seed()


def test_horas_del_dia_salen_del_turno():
    with SessionLocal() as db:
        sede = sede_principal(db).id
        turno = db.scalar(select(Turno).where(Turno.nombre == "Turno 10 h"))
        if turno is None:
            turno = Turno(nombre="Turno 10 h", sede_id=sede, hora_entrada=time(6), hora_salida=time(16), horas_jornada=10)
            db.add(turno)
        turno.bloque_minimo, turno.por_horas, turno.minimo_horas = 5, True, 3
        u = db.scalar(select(Usuario).where(Usuario.numero_empleado == "HT-001"))
        if u is None:
            u = Usuario(numero_empleado="HT-001", nombre="Horas Turno", email_personal="ht001@empresa.com", rol="planta",
                        password_hash=hash_password("Clave12345"), fecha_ingreso=date(2019, 3, 4), sede_id=sede)
            db.add(u)
        u.turno_id = None
        db.commit()
        db.refresh(u)
        j = services.jornada_de(u)                                         # sin turno: las de su categoría
        assert (j.horas_dia, j.bloque_minimo, j.usa_ciclo_grupo) == (reglas.HORAS_DIA["planta"], reglas.MIN_DIAS_SEGUIDOS["planta"], True)

        u.turno_id = turno.id
        db.commit()
        db.refresh(u)
        j = services.jornada_de(u)                                         # con turno: todo sale del turno
        assert (j.nombre, j.horas_dia, j.bloque_minimo, j.usa_ciclo_grupo) == ("Turno 10 h", 10, 5, True)
        tid = turno.id

    c = entrar("admin@empresa.com", "Admin123")
    t = next(x for x in c.get("/api/politica").json()["turnos"] if x["id"] == tid)
    assert (t["horas_dia"], t["bloque_minimo"], t["empleados"]) == (10, 5, 1)
    assert next(t for t in c.get("/api/turnos").json() if t["id"] == tid)["empleados"] == 1


def test_turno_fijo_pone_los_dias_habiles():
    with SessionLocal() as db:
        sede = sede_principal(db).id
        turno = db.scalar(select(Turno).where(Turno.nombre == "Fijo L-J"))
        if turno is None:
            turno = Turno(nombre="Fijo L-J", sede_id=sede, hora_entrada=time(8), hora_salida=time(18), horas_jornada=10,
                          fijo=True, dias_fijos="0,1,2,3", horas_semana=40)
            db.add(turno)
        u = db.scalar(select(Usuario).where(Usuario.numero_empleado == "HT-002"))
        if u is None:
            u = Usuario(numero_empleado="HT-002", nombre="Fijo Cuatro", email_personal="ht002@empresa.com", rol="oficina",
                        password_hash=hash_password("Clave12345"), fecha_ingreso=date(2019, 3, 4), sede_id=sede)
            db.add(u)
        db.flush()
        u.turno_id = turno.id
        db.commit()
        db.refresh(u)
        ciclo = services.ciclo_de(u)
        assert not services.jornada_de(u).usa_ciclo_grupo
        assert ciclo.es_laboral(date(2026, 12, 10)) and not ciclo.es_laboral(date(2026, 12, 11))   # jueves sí, viernes no
