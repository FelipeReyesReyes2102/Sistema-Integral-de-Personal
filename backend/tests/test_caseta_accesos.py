"""Pestaña Accesos de Caseta: ingreso/salida de empleados, proveedores y visitas, y personas en planta."""
from datetime import datetime, timedelta

from app.database import SessionLocal
from app.models import MovimientoCaseta, Usuario, VisitaCaseta
from app.routers.caseta_accesos import decidir_acceso
from app.seed import main as seed
from tests.test_caseta import _caseta
from tests.test_caseta_registro import _qr, _qr_de, _usuario

seed()


def _sin_turno(uid):
    with SessionLocal() as db:
        u = db.get(Usuario, uid)
        u.turno_id = None
        db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == uid).delete()
        db.commit()


def test_ingreso_y_salida_de_empleado_y_conteo():
    cas = _caseta()
    uid = _usuario("ana@empresa.com")
    _sin_turno(uid)

    r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid})
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["tipo"] == "entrada" and d["con_permiso"] and d["mensaje"] == "Ingreso registrado."
    assert d["registrado_por"] == "Guardia Caseta"
    res = cas.get("/api/caseta/accesos/resumen").json()
    assert {"empleados", "en_turno", "fuera", "ausentes", "visitantes", "total"} <= res.keys()
    assert all("numero_empleado" not in x for x in res["ausentes"])  # caseta no ve la nómina

    # Doble toque: no se duplica
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid}).json()["repetido"]

    # Salida por QR
    _qr(True)
    try:
        r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "salida", "codigo": _qr_de(uid)})
    finally:
        _qr(False)
    assert r.status_code == 201 and r.json()["tipo"] == "salida" and r.json()["con_permiso"]
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "salida"}).status_code == 422


def test_horario_marca_salida_temprana_y_llegada_tarde():
    from app.models import Turno
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == "ana@empresa.com").one()
        t = db.query(Turno).filter(Turno.sede_id == u.sede_id).first()
        u.turno_id = t.id
        db.commit()
        db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == u.id).delete()
        db.commit()
        from app import horarios
        dia = datetime.now().date()
        h = horarios.horario_de(t, dia)
        if not (h and h["salida"] > h["entrada"]):
            return  # turno nocturno: no se revisa
        en_medio = datetime.combine(dia, h["entrada"]) + (datetime.combine(dia, h["salida"]) - datetime.combine(dia, h["entrada"])) / 2
        _, ok, texto = decidir_acceso(db, u, en_medio, "salida")
        assert not ok and "antes de su hora de salida" in texto
        _, ok, texto = decidir_acceso(db, u, en_medio, "entrada")
        assert not ok and "después de su hora de entrada" in texto
        _, ok, _ = decidir_acceso(db, u, datetime.combine(dia, h["entrada"]) - timedelta(minutes=10), "entrada")
        assert ok
        _, ok, texto = decidir_acceso(db, u, datetime.combine(dia, h["salida"]) + timedelta(minutes=1), "salida")
        assert ok and "fin de jornada" in texto
        u.turno_id = None
        db.commit()


def test_proveedor_con_salidas_parciales():
    cas = _caseta()
    base = cas.get("/api/caseta/accesos/resumen").json()["visitantes"]
    r = cas.post("/api/caseta/visitas", json={
        "tipo": "proveedor", "empresa": " Mantenimiento  Industrial SA ", "motivo": "Revisión de compresores",
        "visita_a": "Mantenimiento", "personas": ["Luis Gómez", "Ana Pérez", "  ", "Carlos Ruiz", "Eva Díaz", "Iván Mora"]})
    assert r.status_code == 201, r.text
    v = r.json()
    assert v["empresa"] == "Mantenimiento Industrial SA" and v["total"] == 5 and v["dentro"] == 5 and v["vigente"]
    assert v["registrado_por"] == "Guardia Caseta" and v["personas"][0]["nombre"] == "Luis Gómez"
    assert cas.get("/api/caseta/accesos/resumen").json()["visitantes"] == base + 5

    # Salen 2 por un rato
    ids = [p["id"] for p in v["personas"]]
    v = cas.post(f"/api/caseta/visitas/{v['id']}/salida", json={"persona_ids": ids[:2]}).json()
    assert v["dentro"] == 3 and v["vigente"]
    assert cas.get("/api/caseta/accesos/resumen").json()["visitantes"] == base + 3
    # Regresa 1 y se suma alguien nuevo
    v = cas.post(f"/api/caseta/visitas/{v['id']}/entrada", json={"persona_ids": [ids[0]], "nuevos": ["Raúl León"]}).json()
    assert v["dentro"] == 5 and v["total"] == 6
    # Salen todos los que están dentro: el grupo deja de estar vigente pero se lista 24 h para regresos
    dentro = [p["id"] for p in v["personas"] if p["dentro"]]
    v = cas.post(f"/api/caseta/visitas/{v['id']}/salida", json={"persona_ids": dentro}).json()
    assert v["dentro"] == 0 and not v["vigente"]
    assert any(x["id"] == v["id"] and not x["vigente"] for x in cas.get("/api/caseta/visitas").json())
    assert cas.post(f"/api/caseta/visitas/{v['id']}/salida", json={"persona_ids": dentro}).status_code == 422
    assert "Mantenimiento Industrial SA" in cas.get("/api/caseta/visitas/empresas", params={"q": "manten"}).json()
    with SessionLocal() as db:
        assert db.get(VisitaCaseta, v["id"]).cerrada is not None


def test_visita_valida_datos_y_solo_caseta():
    cas = _caseta()
    assert cas.post("/api/caseta/visitas", json={"tipo": "visita", "empresa": "X", "motivo": "abc", "personas": ["A B"]}).status_code == 422
    assert cas.post("/api/caseta/visitas", json={"tipo": "visita", "empresa": "Cliente", "motivo": "Junta", "personas": [" "]}).status_code == 422
    from tests.test_api import login
    ana = login("ana@empresa.com", "Cambiar123")
    assert ana.get("/api/caseta/visitas").status_code == 403
    assert ana.get("/api/caseta/accesos/resumen").status_code == 403


def test_plantilla_esperada_por_turno_y_ausencias():
    """Deben estar en planta los empleados en turno, menos permisos de día, fuera por permiso y quienes salieron."""
    from datetime import date, time

    from app.models import Permiso, Turno
    from app.routers.caseta_accesos import plantilla_esperada
    from app.security import password_inutilizable
    from app.sedes import sede_principal
    lunes = datetime(2026, 11, 23, 12, 0)  # lunes sin festivo
    with SessionLocal() as db:
        sede = sede_principal(db)
        t = db.query(Turno).filter(Turno.nombre == "Prueba plantilla").first()
        if not t:
            t = Turno(sede_id=sede.id, nombre="Prueba plantilla", hora_entrada=time(7, 0), hora_salida=time(19, 0))
            db.add(t)
            db.flush()
        ids = []
        for n in ("PL-1", "PL-2", "PL-3", "PL-4"):
            u = db.query(Usuario).filter(Usuario.numero_empleado == n).first()
            if not u:
                u = Usuario(numero_empleado=n, nombre=f"Plantilla {n}", rol="planta", sede_id=sede.id, turno_id=t.id,
                            fecha_ingreso=date(2020, 1, 1), password_hash=password_inutilizable(), activo=True)
                db.add(u)
                db.flush()
            ids.append(u.id)
        a, b, c, d = ids
        db.query(Permiso).filter(Permiso.usuario_id.in_(ids)).delete()
        db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id.in_(ids)).delete()
        db.add_all([
            Permiso(usuario_id=a, tipo="home_office", fecha=lunes.date(), hora_inicio=time(7, 0), hora_fin=time(19, 0), horas=12, estado="validado", motivo="x"),
            Permiso(usuario_id=b, tipo="salida_intermedia", fecha=lunes.date(), hora_inicio=time(11, 0),
                    hora_fin=time(13, 0), horas=2, estado="validado", motivo="x"),
            MovimientoCaseta(sede_id=sede.id, clase="persona", tipo="salida", usuario_id=c, con_permiso=False,
                             fecha=lunes.date(), hora=time(11, 30)),
        ])
        db.commit()
        r = plantilla_esperada(db, [sede.id], lunes)
        aus = {x["usuario_id"]: x["motivo"] for x in r["ausentes"]}
        assert aus[a] == "Permiso de día" and aus[b] == "Fuera por permiso" and aus[c] == "Registró su salida"
        assert d not in aus
        assert r["esperados"] == r["en_turno"] - len(aus)
        # Regresa de su salida durante la jornada: vuelve a contar
        db.add(MovimientoCaseta(sede_id=sede.id, clase="persona", tipo="entrada", usuario_id=b, con_permiso=True,
                                permiso_id=db.query(Permiso).filter(Permiso.usuario_id == b).one().id,
                                fecha=lunes.date(), hora=time(11, 50)))
        db.commit()
        assert b not in {x["usuario_id"] for x in plantilla_esperada(db, [sede.id], lunes)["ausentes"]}
        # Fuera de su horario (o en fin de semana) no se espera a nadie de ese turno
        noche = plantilla_esperada(db, [sede.id], datetime(2026, 11, 23, 21, 0))
        sabado = plantilla_esperada(db, [sede.id], datetime(2026, 11, 28, 12, 0))
        for r2 in (noche, sabado):
            assert not ({a, b, c, d} & {x["usuario_id"] for x in r2["ausentes"]})
        assert noche["en_turno"] < r["en_turno"]
        for uid in ids:
            db.get(Usuario, uid).activo = False
        db.commit()
