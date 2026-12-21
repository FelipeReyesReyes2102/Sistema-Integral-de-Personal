"""Si GH agrega un festivo en días que alguien ya tenía de vacaciones, ese día se le regresa a su saldo (y si lo quita,
se vuelve a descontar)."""
from datetime import date, timedelta

from app.database import SessionLocal
from app.models import Festivo, SolicitudVacaciones, Usuario
from app.services import ciclo_de, sincronizar_periodos
from app.seed import main as seed
from tests.test_api import login

seed()


def test_festivo_nuevo_regresa_el_dia_de_vacaciones():
    gh = login("admin@empresa.com", "Admin123")
    with SessionLocal() as db:
        ana = db.query(Usuario).filter(Usuario.email == "ana@empresa.com").one()
        ciclo = ciclo_de(ana)
        inicio = date(2031, 3, 3)
        fin = inicio + timedelta(days=13)
        dias = [inicio + timedelta(days=i) for i in range(14) if ciclo.es_laboral(inicio + timedelta(days=i))]
        assert len(dias) >= 3
        dia_festivo = dias[1]
        db.query(Festivo).filter(Festivo.fecha == dia_festivo).delete()
        periodo = sincronizar_periodos(db, ana)[-1]
        s = SolicitudVacaciones(usuario_id=ana.id, periodo_id=periodo.id, fecha_inicio=inicio, fecha_fin=fin,
                                dias_habiles=len(dias), horas=len(dias) * 12.0, estado="validado")
        db.add(s)
        db.commit()
        sid, n = s.id, len(dias)

    r = gh.post("/api/festivos", json={"fecha": dia_festivo.isoformat(), "nombre": "Festivo de prueba", "aplica_a": "todos"})
    assert r.status_code == 201, r.text
    fid = r.json()["id"]
    with SessionLocal() as db:
        s = db.get(SolicitudVacaciones, sid)
        assert (s.dias_habiles, s.horas) == (n - 1, n * 12.0 - 8.0)

    # Mover el festivo a un día fuera de las vacaciones: se vuelve a descontar
    fuera = fin + timedelta(days=30)
    assert gh.put(f"/api/festivos/{fid}", json={"fecha": fuera.isoformat(), "nombre": "Festivo de prueba", "aplica_a": "todos"}).status_code == 200
    with SessionLocal() as db:
        assert db.get(SolicitudVacaciones, sid).dias_habiles == n
    # Regresarlo y después borrarlo
    gh.put(f"/api/festivos/{fid}", json={"fecha": dia_festivo.isoformat(), "nombre": "Festivo de prueba", "aplica_a": "todos"})
    with SessionLocal() as db:
        assert db.get(SolicitudVacaciones, sid).dias_habiles == n - 1
    assert gh.delete(f"/api/festivos/{fid}").status_code == 204
    with SessionLocal() as db:
        s = db.get(SolicitudVacaciones, sid)
        assert (s.dias_habiles, s.horas) == (n, n * 12.0)
        db.delete(s)
        db.commit()
