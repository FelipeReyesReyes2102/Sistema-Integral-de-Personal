"""Sin bloque de días seguidos y con saldo menor al mínimo: los días completos se toman juntos y las horas que no
completan un día se usan libremente por horas (aunque la jornada no permita vacaciones por horas)."""
from datetime import date

from app import reglas

LUNES = date(2027, 3, 1)
BASE = dict(ciclo=reglas.Ciclo(), festivos=set(), periodo_inicio=date(2026, 5, 15), periodo_vencimiento=date(2027, 11, 14),
            hoy=date(2027, 2, 1))


def test_horas_sueltas():
    assert reglas.horas_sueltas(28, 12) == 4
    assert reglas.horas_sueltas(24, 12) == 0
    assert reglas.horas_sueltas(36, 8) == 4
    assert reglas.horas_sueltas(0, 12) == 0


def test_dias_restantes_juntos():
    dias = lambda fin: reglas.validar_vacaciones(cat="planta", horas_dia=12, bloque_minimo=4, inicio=LUNES, fin=fin,
                                                 horas_disponibles=28, **BASE)
    assert any("juntos" in e for e in dias(LUNES).errores)          # un solo día: no
    assert dias(date(2027, 3, 2)).errores == []                     # los 2 días completos juntos: sí


def test_horas_sueltas_libres_sin_bloque():
    horas = lambda h: reglas.validar_por_horas(fecha=LUNES, horas=h, horas_dia=12, minimo_horas=1, bloque_minimo=4,
                                               horas_disponibles=28, **BASE)
    assert horas(4).errores == []                                   # las 4 h sueltas: libres
    assert horas(2).errores == []
    assert any("días seguidos" in e for e in horas(5).errores)      # tocaría los días completos: no


def test_jornada_sin_horas_usa_sus_horas_sueltas():
    from datetime import timedelta
    from app.database import SessionLocal
    from app.models import TipoJornada, Usuario
    from app.sedes import sede_principal
    from app.seed import main as seed
    from app.services import saldo_periodo, sincronizar_periodos
    from tests.test_api import login
    from tests.test_politicas_avanzadas import _usuario
    seed()
    uid = _usuario("Paula Sueltas", "paula.sueltas@empresa.com", date.today() - timedelta(days=400))
    with SessionLocal() as db:
        j = db.query(TipoJornada).filter(TipoJornada.nombre == "Planta 12 h sin horas").first()
        if not j:
            j = TipoJornada(sede_id=sede_principal(db).id, nombre="Planta 12 h sin horas", horas_dia=12, bloque_minimo=4,
                            usa_ciclo_grupo=False, descuento="dias", por_horas=False, minimo_horas=1)
            db.add(j)
            db.commit()
        u = db.get(Usuario, uid)
        u.tipo_jornada_id = j.id
        db.commit()
        p = sincronizar_periodos(db, u)[0]
        p.ajuste_horas = (p.ajuste_horas or 0) + 28 - saldo_periodo(db, p).horas_disponible   # 2 días + 4 h
        db.commit()
    paula = login("paula.sueltas@empresa.com", "Cambiar123")
    d = date.today() + timedelta(days=10)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    base = {"fecha_inicio": str(d), "fecha_fin": str(d)}
    c = paula.post("/api/vacaciones/calcular", json=base).json()
    assert c["permite_horas"] and c["solo_sueltas"] and c["horas_sueltas"] == 4, c
    assert any("juntos" in e for e in c["errores"])                                   # un día suelto: no
    assert paula.post("/api/vacaciones/calcular", json={**base, "horas": 4}).json()["errores"] == []
    e = paula.post("/api/vacaciones/calcular", json={**base, "horas": 6}).json()["errores"]
    assert any("4 h sueltas" in x for x in e), e
