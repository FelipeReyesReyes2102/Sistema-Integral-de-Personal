"""Excepciones a las reglas de vacaciones que el empleado puede pedir y que se autorizan hasta que aprueban su jefe y GH:
- adelanto: sin saldo suficiente, los días que faltan salen de su siguiente periodo;
- periodo corto: su periodo largo con menos días seguidos que el mínimo (p. ej. 4 o 5 en lugar de 6)."""
from datetime import date, timedelta

from app.database import SessionLocal
from app.models import PeriodoVacaciones, SolicitudVacaciones, Usuario
from app.seed import main as seed
from app.services import saldo_periodo, sincronizar_periodos
from tests.test_api import FIRMA, login
from tests.test_politicas_avanzadas import _usuario

seed()


def _empleado(nombre, email, dias_saldo):
    """Empleado de oficina (mínimo 6 días seguidos) con un periodo, `dias_saldo` días disponibles y Laura de jefa."""
    uid = _usuario(nombre, email, date.today() - timedelta(days=400))
    with SessionLocal() as db:
        u = db.get(Usuario, uid)
        u.jefe_id = db.query(Usuario).filter(Usuario.email == "laura@empresa.com").one().id
        from app.models import PasoSolicitud  # SQLite no borra en cascada: sin esto quedan pasos huérfanos
        ids = [s.id for s in db.query(SolicitudVacaciones).filter(SolicitudVacaciones.usuario_id == uid)]
        db.query(PasoSolicitud).filter(PasoSolicitud.vacacion_id.in_(ids)).delete()
        db.query(SolicitudVacaciones).filter(SolicitudVacaciones.usuario_id == uid).delete()
        db.query(PeriodoVacaciones).filter(PeriodoVacaciones.usuario_id == uid,
                                           PeriodoVacaciones.fecha_inicio > date.today()).delete()
        db.commit()
        p = sincronizar_periodos(db, u)[0]
        p.ajuste_horas = (p.ajuste_horas or 0) + dias_saldo * 8 - saldo_periodo(db, p).horas_disponible
        db.commit()
        return uid, p.id


def _gh(cliente):
    """La persona de GH que autoriza: el administrador de RH del seed."""
    return next(u["id"] for u in cliente.get("/api/gh-aprobadores").json() if u["email"] == "admin@empresa.com")


def _otra_gh():
    """Otra persona de GH con permisos de administrador (no la elegida)."""
    from app.security import hash_password
    from app.sedes import sede_principal
    with SessionLocal() as db:
        if not db.query(Usuario).filter(Usuario.email == "gh2@empresa.com").first():
            db.add(Usuario(numero_empleado="gh2", nombre="Gina GH", email="gh2@empresa.com", rol="gerencia_gh",
                           departamento="GH", password_hash=hash_password("Cambiar123"),
                           fecha_ingreso=date(2020, 1, 1), sede_id=sede_principal(db).id))
            db.commit()
    return login("gh2@empresa.com", "Cambiar123")


def _dias_seguidos(cliente, n):
    """Primer y último día de `n` días laborales seguidos (sin festivos en medio), dentro de unas semanas."""
    d = date.today() + timedelta(weeks=3)
    d -= timedelta(days=d.weekday())
    for _ in range(20):
        f = cliente.post("/api/vacaciones/dias-laborales",
                         json={"fecha_inicio": str(d), "fecha_fin": str(d + timedelta(days=n + 6))}).json()["fechas"]
        if len(f) >= n and date.fromisoformat(f[n - 1]) - date.fromisoformat(f[0]) == timedelta(days=(n - 1) // 5 * 7 + (n - 1) % 5):
            return f[0], f[n - 1]
        d += timedelta(weeks=1)
    raise AssertionError("sin semanas libres de festivos")


def test_periodo_corto_lo_aprueban_jefe_y_gh():
    uid, pid = _empleado("Rosa Corto", "rosa.corto@empresa.com", 8)
    rosa, laura, adm = login("rosa.corto@empresa.com", "Cambiar123"), login("laura@empresa.com", "Cambiar123"), \
        login("admin@empresa.com", "Admin123")
    ini, fin = _dias_seguidos(rosa, 4)
    base = {"periodo_id": pid, "fecha_inicio": ini, "fecha_fin": fin}
    # 4 días le dejarían 4 y ya no completaría sus 6 seguidos: no se puede, pero sí como periodo largo más corto
    c = rosa.post("/api/vacaciones/calcular", json=base).json()
    assert c["errores"] and c["desviaciones"] == ["periodo_corto"], c
    assert rosa.post("/api/vacaciones", json={**base, "firma": FIRMA, "enviar": True}).status_code == 422
    # Debe elegir a la persona de GH que la autoriza (solo personal de GH con permisos)
    gh = rosa.get("/api/gh-aprobadores").json()
    assert gh and all(u["departamento"] == "GH" and u["rol"] in ("admin", "gerencia_gh", "superadmin") for u in gh)
    pedir = {**base, "firma": FIRMA, "enviar": True, "desviacion": "periodo_corto"}
    assert rosa.post("/api/vacaciones", json=pedir).status_code == 422
    gina = _otra_gh()
    r = rosa.post("/api/vacaciones", json={**pedir, "aprobador_gh_id": _gh(rosa)})
    assert r.status_code == 201, r.text
    s = r.json()
    assert s["desviacion"] == "periodo_corto" and s["estado"] == "solicitado"
    assert s["aprobador_gh_nombre"] == "Administrador RH"
    # Ya cuenta como su periodo largo: puede pedir sueltos
    assert next(p for p in rosa.get("/api/periodos").json() if p["id"] == pid)["bloque_cumplido"] is True
    # GH no la puede autorizar antes que su jefe
    r = adm.post(f"/api/vacaciones/{s['id']}/validar")
    assert r.status_code == 400 and "primero la aprueba su jefe" in r.text
    # Su jefa la aprueba: falta GH
    r = laura.post(f"/api/vacaciones/{s['id']}/validar").json()
    assert r["estado"] == "solicitado" and r["falta_gh"] is True
    assert laura.post(f"/api/vacaciones/{s['id']}/validar").status_code == 400   # ya la aprobó
    # Le llega a la persona de GH elegida (en sus pendientes) y solo ella la autoriza
    assert s["id"] in [x["id"] for x in adm.get("/api/vacaciones", params={"por_aprobar": True, "estado": "solicitado"}).json()]
    r = gina.post(f"/api/vacaciones/{s['id']}/validar")
    assert r.status_code == 400 and "la autoriza Administrador RH" in r.text
    assert adm.post(f"/api/vacaciones/{s['id']}/validar").json()["estado"] == "validado"


def test_sin_excepcion_si_no_hace_falta():
    uid, pid = _empleado("Rosa Corto", "rosa.corto@empresa.com", 14)
    rosa = login("rosa.corto@empresa.com", "Cambiar123")
    ini, fin = _dias_seguidos(rosa, 6)
    base = {"periodo_id": pid, "fecha_inicio": ini, "fecha_fin": fin, "firma": FIRMA, "enviar": True}
    assert rosa.post("/api/vacaciones/calcular", json=base).json()["desviaciones"] == []
    # Aunque la pida, si se puede normal no queda como excepción (la aprueba solo su jefe)
    r = rosa.post("/api/vacaciones", json={**base, "desviacion": "periodo_corto"})
    assert r.status_code == 201 and r.json()["desviacion"] is None, r.text


def test_adelanto_de_su_siguiente_periodo():
    uid, pid = _empleado("Beto Adelanto", "beto.adelanto@empresa.com", 2)
    beto, laura, adm = login("beto.adelanto@empresa.com", "Cambiar123"), login("laura@empresa.com", "Cambiar123"), \
        login("admin@empresa.com", "Admin123")
    ini, fin = _dias_seguidos(beto, 4)
    base = {"periodo_id": pid, "fecha_inicio": ini, "fecha_fin": fin}
    c = beto.post("/api/vacaciones/calcular", json=base).json()
    assert any("Saldo insuficiente" in e for e in c["errores"]) and c["desviaciones"] == ["adelanto"], c
    # Con el adelanto: 2 días de su periodo y 2 del siguiente
    c = beto.post("/api/vacaciones/calcular", json={**base, "desviacion": "adelanto"}).json()
    assert c["errores"] == [] and [t["dias"] for t in c["reparto"]] == [2, 2], c
    assert c["reparto"][1]["periodo_nombre"].endswith("(adelanto)")
    r = beto.post("/api/vacaciones", json={**base, "firma": FIRMA, "enviar": True, "desviacion": "adelanto",
                                           "aprobador_gh_id": _gh(beto)})
    assert r.status_code == 201, r.text
    sols = [s for s in beto.get("/api/vacaciones").json() if s["estado"] == "solicitado"]
    assert len(sols) == 2 and all(s["desviacion"] == "adelanto" for s in sols)
    # El siguiente periodo quedó guardado: aún no empieza y lleva los 2 días adelantados
    ps = beto.get("/api/periodos").json()
    futuro = next(p for p in ps if p["futuro"])
    assert futuro["vigente"] is False and futuro["fecha_inicio"] > str(date.today())
    assert futuro["dias_disponible"] == -2 and futuro["numero"] == 2
    assert next(p for p in ps if p["id"] == pid)["dias_disponible"] == 0
    # Se autorizan hasta que aprueban su jefa y GH
    for s in sols:
        assert adm.post(f"/api/vacaciones/{s['id']}/validar").status_code == 400
        assert laura.post(f"/api/vacaciones/{s['id']}/validar").json()["falta_gh"] is True
        assert adm.post(f"/api/vacaciones/{s['id']}/validar").json()["estado"] == "validado"
    # Al llegar la fecha de su siguiente periodo se le dan sus días de ley menos los adelantados
    with SessionLocal() as db:
        u = db.get(Usuario, uid)
        p2 = next(p for p in sincronizar_periodos(db, u, hoy=date.fromisoformat(futuro["fecha_inicio"])) if p.numero == 2)
        s2 = saldo_periodo(db, p2, hoy=p2.fecha_inicio)
        assert s2.vigente and s2.dias_total == p2.dias_ley and s2.dias_disponible == p2.dias_ley - 2
        db.rollback()


def test_adelanto_con_tope():
    uid, pid = _empleado("Beto Adelanto", "beto.adelanto@empresa.com", 0)
    beto = login("beto.adelanto@empresa.com", "Cambiar123")
    ini, fin = _dias_seguidos(beto, 20)
    c = beto.post("/api/vacaciones/calcular", json={"periodo_id": pid, "fecha_inicio": ini, "fecha_fin": fin,
                                                       "desviacion": "adelanto"}).json()
    assert any("puedes adelantar como máximo 14 día(s)" in e for e in c["errores"]), c


def test_inactivo_conserva_los_dias_que_le_quedaron():
    uid, pid = _empleado("Iván Baja", "ivan.baja@empresa.com", 5)
    adm = login("admin@empresa.com", "Admin123")
    with SessionLocal() as db:
        db.get(Usuario, uid).activo, db.get(Usuario, uid).fecha_baja = True, None
        db.commit()
    assert adm.delete(f"/api/usuarios/{uid}").status_code == 204
    u = next(x for x in adm.get("/api/usuarios", params={"activos": False}).json() if x["id"] == uid)
    assert u["fecha_baja"] == str(date.today()) and u["saldo_dias"] == 5
    # Pasan los años: no se le generan periodos nuevos ni pierde los días que le quedaron
    with SessionLocal() as db:
        ps = sincronizar_periodos(db, db.get(Usuario, uid), hoy=date.today() + timedelta(days=800))
        assert [p.numero for p in ps] == [1]
    u = next(x for x in adm.get("/api/usuarios", params={"activos": False}).json() if x["id"] == uid)
    assert u["saldo_dias"] == 5
