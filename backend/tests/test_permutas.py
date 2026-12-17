"""Permuta de día (1 a 1): trabajar un día que no le toca a cambio de descansar un día laborable, o mandarlo a su
saldo de permuta (aparte de las vacaciones) con un vencimiento que pone su jefe; la aprueban su jefe y luego GH."""
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.main import app
from app.seed import main as seed

seed()


def setup_function():
    """Otros tests cambian el turno de Ana; la permuta necesita su turno de oficina (lunes a viernes)."""
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import Turno, Usuario
    with SessionLocal() as db:
        ana = db.scalar(select(Usuario).where(Usuario.email == "ana@empresa.com"))
        oficina = db.scalar(select(Turno).where(Turno.nombre == "Oficina"))
        if ana and oficina and ana.turno_id != oficina.id:
            ana.turno_id = oficina.id
            db.commit()


def entrar(email, pwd="Cambiar123"):
    c = TestClient(app)
    assert c.post("/api/auth/login-json", json={"email": email, "password": pwd}).status_code == 200
    c.headers["X-CSRF-Token"] = c.cookies["sip_csrf"]
    return c


def dias(c, desde, hasta, usuario_id=None):
    extra = f"&usuario_id={usuario_id}" if usuario_id else ""
    r = c.get(f"/api/permutas/dias?desde={desde}&hasta={hasta}{extra}")
    assert r.status_code == 200, r.text
    return r.json()


def libres(lista, laborable):
    """Días libres de la clase pedida: sin festivo, sin otra solicitud y con horario de su turno."""
    return [d["fecha"] for d in lista if d["laborable"] == laborable and not d["festivo"] and not d["ocupado"]
            and d["horario"]]


def id_de(c, email):
    return next(u["id"] for u in c.get("/api/usuarios").json() if (u.get("email") or u.get("email_personal")) == email)


def test_permuta_jefe_y_luego_gh_cambia_su_calendario():
    carlos, laura, admin = entrar("carlos@empresa.com"), entrar("laura@empresa.com"), entrar("admin@empresa.com", "Admin123")
    ini = date.today() + timedelta(days=60)
    lista = dias(carlos, ini, ini + timedelta(days=27))
    trabajo, descanso = libres(lista, False)[0], libres(lista, True)[0]
    # Horario del día trabajado: el de su turno para ese día de la semana
    assert next(d for d in lista if d["fecha"] == trabajo)["horario"]

    r = carlos.post("/api/permutas", json={"trabajos": [{"fecha": trabajo, "descanso": descanso}],
                                           "motivo": "Cubrir inventario del fin de semana"})
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["tipo"] == "permuta" and p["estado"] == "solicitado"
    assert p["permuta"][0]["fecha"] == trabajo and p["permuta"][0]["descanso"] == descanso
    # El día ya queda ocupado: no se puede pedir otra vez
    r2 = carlos.post("/api/permutas", json={"trabajos": [{"fecha": trabajo}], "motivo": "Otra vez el mismo día"})
    assert r2.status_code == 422 and "ya tiene una permuta" in r2.text

    # GH no se puede saltar al jefe
    assert admin.post(f"/api/permisos/{p['id']}/validar", json={}).status_code == 400
    # Su jefe aprueba: queda pendiente de GH
    r = laura.post(f"/api/permisos/{p['id']}/validar", json={})
    assert r.status_code == 200, r.text
    assert r.json()["estado"] == "solicitado" and r.json()["falta_gh"]
    r = admin.post(f"/api/permisos/{p['id']}/validar", json={})
    assert r.json()["estado"] == "validado", r.text

    # Ya validada: el día trabajado es laborable y el de descanso no
    lista2 = {d["fecha"]: d for d in dias(carlos, ini, ini + timedelta(days=27))}
    assert lista2[trabajo]["laborable"] is True and lista2[descanso]["laborable"] is False
    anio = date.fromisoformat(trabajo).year
    cal = carlos.get(f"/api/calendario?anio={anio}").json()
    assert trabajo not in cal["no_laborables"]
    if date.fromisoformat(descanso).year == anio:
        assert descanso in cal["no_laborables"]
    marcas = {(e["fecha"], e.get("permuta")) for e in cal["permisos"] if e["id"] == p["id"]}
    assert (trabajo, "trabajo") in marcas


def test_permuta_validaciones_festivo_y_dias_que_si_le_tocan():
    ana = entrar("ana@empresa.com")
    ini = date.today() + timedelta(days=30)
    lista = dias(ana, ini, ini + timedelta(days=27))
    laborable, descanso_turno = libres(lista, True)[0], libres(lista, False)[0]
    # Para trabajar tiene que ser un día que no le toca
    r = ana.post("/api/permutas", json={"trabajos": [{"fecha": laborable}], "motivo": "Prueba de validación"})
    assert r.status_code == 422 and "ya te toca trabajar" in r.text
    # Para descansar tiene que ser un día laborable
    r = ana.post("/api/permutas", json={"trabajos": [{"fecha": descanso_turno, "descanso": libres(lista, False)[1]}],
                                        "motivo": "Prueba de validación"})
    assert r.status_code == 422 and "elige un día laborable" in r.text
    # Motivo obligatorio y sin días repetidos
    assert ana.post("/api/permutas", json={"trabajos": [{"fecha": descanso_turno}], "motivo": ""}).status_code == 422
    r = ana.post("/api/permutas", json={"trabajos": [{"fecha": descanso_turno, "descanso": descanso_turno}],
                                        "motivo": "Prueba de validación"})
    assert r.status_code == 422
    # Sin saldo no puede descansar con saldo
    r = ana.post("/api/permutas", json={"usar_saldo": [laborable], "motivo": "Prueba de validación"})
    assert r.status_code == 422 and "saldo" in r.text
    # No por el formulario genérico de permisos
    r = ana.post("/api/permisos", json={"tipo": "permuta", "fecha": descanso_turno, "motivo": "x"})
    assert r.status_code == 422


def test_permuta_rechaza_festivos():
    from app.database import SessionLocal
    from app.models import Festivo, Usuario
    from sqlalchemy import select
    ana = entrar("ana@empresa.com")
    ini = date.today() + timedelta(days=95)
    lista = dias(ana, ini, ini + timedelta(days=13))
    dia = libres(lista, False)[0]
    with SessionLocal() as db:
        u = db.scalar(select(Usuario).where(Usuario.email == "ana@empresa.com"))
        f = Festivo(fecha=date.fromisoformat(dia), nombre="Festivo de prueba permuta", sede_id=u.sede_id)
        db.add(f)
        db.commit()
        fid = f.id
    try:
        assert next(d for d in dias(ana, ini, ini + timedelta(days=13)) if d["fecha"] == dia)["festivo"] is True
        r = ana.post("/api/permutas", json={"trabajos": [{"fecha": dia}], "motivo": "Trabajar en festivo"})
        assert r.status_code == 422 and "festivo" in r.text
    finally:
        with SessionLocal() as db:
            db.delete(db.get(Festivo, fid))
            db.commit()


def test_permuta_a_saldo_con_vencimiento_del_jefe_y_uso_despues():
    ana, admin = entrar("ana@empresa.com"), entrar("admin@empresa.com", "Admin123")
    ana_id = id_de(admin, "ana@empresa.com")
    # GH la captura con un día que ya pasó (ya trabajado) y lo manda a su saldo
    hace = date.today() - timedelta(days=20)
    pasado = libres(dias(admin, hace, hace + timedelta(days=12), ana_id), False)[0]
    r = admin.post("/api/permutas", json={"usuario_id": ana_id, "trabajos": [{"fecha": pasado}],
                                          "motivo": "Apoyo en cierre de mes"})
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["permuta"][0]["a_saldo"] is True
    # Su jefe (admin, también de GH) la aprueba y pone el vencimiento
    vence = date.today() + timedelta(days=45)
    r = admin.post(f"/api/permisos/{p['id']}/validar", json={"vencimiento": str(vence)})
    assert r.json()["estado"] == "validado", r.text
    s = ana.get("/api/permutas/saldo").json()
    assert s["disponible"] >= 1 and s["habilitada"]
    fila = next(x for x in s["dias"] if x["permiso_id"] == p["id"])
    assert fila["estado"] == "disponible" and fila["vencimiento"] == str(vence) and fila["vencimiento_jefe"]
    # Ana no puede cambiar su propio vencimiento; su jefe sí
    assert ana.put(f"/api/permutas/{p['id']}/vencimiento", json={"vencimiento": str(vence)}).status_code == 403
    vence2 = vence + timedelta(days=10)
    assert admin.put(f"/api/permutas/{p['id']}/vencimiento", json={"vencimiento": str(vence2)}).status_code == 200

    # Usa el saldo: el descanso no puede ser después del vencimiento
    tarde = vence2 + timedelta(days=5)
    lab_tarde = libres(dias(ana, tarde, tarde + timedelta(days=10)), True)[0]
    r = ana.post("/api/permutas", json={"usar_saldo": [lab_tarde], "motivo": "Descanso por la permuta"})
    assert r.status_code == 422 and "vencimiento" in r.text
    ini = date.today() + timedelta(days=12)
    lab = libres(dias(ana, ini, ini + timedelta(days=14)), True)[0]
    r = ana.post("/api/permutas", json={"usar_saldo": [lab], "motivo": "Descanso por la permuta"})
    assert r.status_code == 201, r.text
    uso = r.json()
    assert uso["permuta"][0]["tipo"] == "saldo" and uso["permuta"][0]["trabajado"] == pasado
    s = ana.get("/api/permutas/saldo").json()
    assert next(x for x in s["dias"] if x["permiso_id"] == p["id"])["estado"] == "pendiente"
    # Si cancela la solicitud de uso, el día regresa a su saldo
    from app.database import SessionLocal
    from app.models import Permiso
    with SessionLocal() as db:
        db.get(Permiso, uso["id"]).estado = "cancelado"
        db.commit()
    s = ana.get("/api/permutas/saldo").json()
    assert next(x for x in s["dias"] if x["permiso_id"] == p["id"])["estado"] == "disponible"
