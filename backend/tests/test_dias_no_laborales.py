"""Las solicitudes no pueden empezar ni terminar en fin de semana, día de descanso o festivo."""
from datetime import date, timedelta

from app import reglas
from app.seed import main as seed
from tests.test_api import FIRMA, login

seed()


def _sabado(semanas):
    d = date.today() + timedelta(weeks=semanas)
    return d + timedelta(days=(5 - d.weekday()) % 7)


def test_regla_extremos():
    c = reglas.Ciclo()
    sab, lun = date(2027, 3, 6), date(2027, 3, 8)
    assert reglas.extremos_no_laborales(lun, lun + timedelta(days=4), c, set()) == []
    e = reglas.extremos_no_laborales(sab, sab + timedelta(days=1), c, set())
    assert len(e) == 2 and "fin de semana" in e[0] and "sáb 06/03/2027" in e[0]
    assert "festivo" in reglas.extremos_no_laborales(lun, lun, c, {lun})[0]
    rot = reglas.Ciclo(tipo="rotativo", dias_trabajo=4, dias_descanso=4, fecha_inicio=lun)
    assert "día de descanso" in reglas.extremos_no_laborales(lun + timedelta(days=4), lun + timedelta(days=5), rot, set())[0]


def test_vacaciones_y_home_office_no_empiezan_en_fin_de_semana():
    ana = login("ana@empresa.com", "Cambiar123")
    sab = _sabado(8)
    r = ana.post("/api/vacaciones/calcular", json={"periodo_id": None, "fecha_inicio": str(sab), "fecha_fin": str(sab + timedelta(days=9))})
    assert r.status_code == 200 and any("fin de semana" in e for e in r.json()["errores"])
    r = ana.post("/api/permisos", json={"tipo": "home_office", "fecha": str(sab + timedelta(days=2)), "fecha_fin": str(sab + timedelta(days=8)),
                                        "motivo": "Remoto", "firma": FIRMA, "enviar": False})
    assert r.status_code == 422 and "último día" in r.json()["detail"]
