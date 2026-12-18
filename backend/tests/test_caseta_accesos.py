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
    antes = cas.get("/api/caseta/accesos/resumen").json()

    r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid})
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["tipo"] == "entrada" and d["con_permiso"] and d["mensaje"] == "Ingreso registrado."
    assert d["registrado_por"] == "Guardia Caseta"
    res = cas.get("/api/caseta/accesos/resumen").json()
    assert res["empleados"] == antes["empleados"] + 1
    yo = next(e for e in res["empleados_dentro"] if e["usuario_id"] == uid)
    assert "numero_empleado" not in yo  # caseta no ve la nómina

    # Doble toque: no se duplica
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid}).json()["repetido"]

    # Salida por QR
    _qr(True)
    try:
        r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "salida", "codigo": _qr_de(uid)})
    finally:
        _qr(False)
    assert r.status_code == 201 and r.json()["tipo"] == "salida" and r.json()["con_permiso"]
    assert cas.get("/api/caseta/accesos/resumen").json()["empleados"] == antes["empleados"]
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


def test_ingreso_sin_permiso_no_cuenta_hasta_autorizar():
    from datetime import time

    from app.models import Permiso
    from app.sedes import ahora_en
    cas = _caseta()
    uid = _usuario("ana@empresa.com")
    _sin_turno(uid)
    with SessionLocal() as db:
        u = db.get(Usuario, uid)
        ahora_l = ahora_en(u.sede).replace(tzinfo=None)
        db.add(MovimientoCaseta(sede_id=u.sede_id, clase="persona", tipo="entrada", usuario_id=uid, con_permiso=False,
                                detalle="Llegó después de su hora", fecha=ahora_l.date(), hora=ahora_l.time().replace(second=0, microsecond=0)))
        db.commit()
    res = cas.get("/api/caseta/accesos/resumen").json()
    assert all(e["usuario_id"] != uid for e in res["empleados_dentro"])
    assert any(p["usuario_id"] == uid and p["estado"] == "sin_solicitud" for p in res["pendientes"])
    with SessionLocal() as db:
        p = Permiso(usuario_id=uid, tipo="llegada_tarde", fecha=ahora_l.date(), hora_inicio=time(8, 0), hora_fin=time(9, 0),
                    horas=1, motivo="Acceso a planta por retardo", estado="solicitado", registrado_por_id=uid)
        db.add(p)
        db.commit()
        pid = p.id
    res = cas.get("/api/caseta/accesos/resumen").json()
    assert any(p["usuario_id"] == uid and p["estado"] == "esperando" for p in res["pendientes"]), res
    with SessionLocal() as db:
        db.get(Permiso, pid).estado = "validado"
        db.commit()
    res = cas.get("/api/caseta/accesos/resumen").json()
    assert any(e["usuario_id"] == uid for e in res["empleados_dentro"]) and all(p["usuario_id"] != uid for p in res["pendientes"])
    with SessionLocal() as db:
        db.delete(db.get(Permiso, pid))
        db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == uid).delete()
        db.commit()


def test_sugerencias_de_a_quien_visitan():
    cas = _caseta()
    cas.post("/api/caseta/visitas", json={"tipo": "visita", "empresa": "Cliente XYZ", "motivo": "Junta comercial",
                                          "visita_a": "Área de Calidad", "personas": ["Mario Soto"]})
    r = cas.get("/api/caseta/visitas/visitados", params={"q": "ana"})
    assert r.status_code == 200 and "Ana López" in r.json()
    assert "Área de Calidad" in cas.get("/api/caseta/visitas/visitados", params={"q": "calid"}).json()


def test_salida_definitiva_no_aparece_en_regresos():
    cas = _caseta()
    v = cas.post("/api/caseta/visitas", json={"tipo": "proveedor", "empresa": "Impresoras del Norte", "motivo": "Mantenimiento",
                                              "personas": ["Uno Prueba", "Dos Prueba", "Tres Prueba"]}).json()
    a, b, c = [p["id"] for p in v["personas"]]
    v = cas.post(f"/api/caseta/visitas/{v['id']}/salida", json={"persona_ids": [a], "definitiva": True}).json()
    assert v["regresan"] == 0 and v["dentro"] == 2
    v = cas.post(f"/api/caseta/visitas/{v['id']}/salida", json={"persona_ids": [b]}).json()
    assert v["regresan"] == 1
    # No puede regresar quien salió definitivamente
    assert cas.post(f"/api/caseta/visitas/{v['id']}/entrada", json={"persona_ids": [a]}).status_code == 422
    # Quien salió por un rato ya no regresa
    v = cas.post(f"/api/caseta/visitas/{v['id']}/no-regresan", json={"persona_ids": [b]}).json()
    assert v["regresan"] == 0
    v = cas.post(f"/api/caseta/visitas/{v['id']}/salida", json={"persona_ids": [c], "definitiva": True}).json()
    assert not v["vigente"] and v["regresan"] == 0


def test_intento_sin_permiso_no_se_guarda(monkeypatch):
    from app.routers import caseta_accesos
    cas = _caseta()
    uid = _usuario("ana@empresa.com")
    _sin_turno(uid)
    monkeypatch.setattr(caseta_accesos, "decidir_acceso", lambda db, u, ahora, tipo: (None, False, "Llegó tarde sin permiso."))
    r = cas.post("/api/caseta/accesos/empleado/revisar", json={"tipo": "entrada", "usuario_id": uid})
    assert r.status_code == 200 and r.json()["con_permiso"] is False and r.json()["mensaje"] == "Llegó tarde sin permiso."
    r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid})
    assert r.status_code == 422 and "sin permiso" in r.json()["detail"]
    with SessionLocal() as db:
        assert db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == uid).count() == 0


def test_retardo_autorizado_por_caseta_permite_el_ingreso_aunque_pase_el_tiempo():
    from datetime import time

    from app.models import Permiso, Turno
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == "ana@empresa.com").one()
        t = db.query(Turno).filter(Turno.sede_id == u.sede_id).first()
        u.turno_id = t.id
        db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == u.id).delete()
        hoy = datetime.now().date()
        p = Permiso(usuario_id=u.id, tipo="llegada_tarde", fecha=hoy, hora_inicio=time(8, 0), hora_fin=time(9, 0), horas=1,
                    motivo="Acceso por retardo", estado="solicitado", registrado_por_id=u.id)
        db.add(p)
        db.commit()
        tarde = datetime.combine(hoy, time(11, 0))
        _, ok, texto = decidir_acceso(db, u, tarde, "entrada")
        assert not ok and "esperando autorización" in texto
        p.estado = "validado"
        db.commit()
        _, ok, texto = decidir_acceso(db, u, tarde, "entrada")
        assert ok and "retardo autorizado" in texto
        db.delete(p)
        u.turno_id = None
        db.commit()


def test_caseta_deja_entrar_sin_permiso_con_su_motivo(monkeypatch):
    from app.routers import caseta_accesos
    cas = _caseta()
    uid = _usuario("ana@empresa.com")
    _sin_turno(uid)
    monkeypatch.setattr(caseta_accesos, "decidir_acceso", lambda db, u, ahora, tipo: (None, False, "Llegó tarde sin permiso."))
    r = cas.post("/api/caseta/accesos/empleado/revisar", json={"tipo": "entrada", "usuario_id": uid})
    assert r.json()["puede_justificar"] is True
    # Sin motivo (o muy corto) no pasa
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid, "justificacion": "  ok "}).status_code == 422
    r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid,
                                                       "justificacion": "Lo autorizó su jefe por teléfono"})
    assert r.status_code == 201, r.text
    assert "Lo autorizó su jefe por teléfono" in r.json()["mensaje"]
    with SessionLocal() as db:
        m = db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == uid).one()
        assert m.justificacion == "Lo autorizó su jefe por teléfono" and m.con_permiso
    # Una salida que no procede no se puede justificar
    monkeypatch.setattr(caseta_accesos, "decidir_acceso", lambda db, u, ahora, tipo: (None, False, "Sale antes de su hora."))
    assert cas.post("/api/caseta/accesos/empleado/revisar", json={"tipo": "salida", "usuario_id": uid}).json()["puede_justificar"] is False
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "salida", "usuario_id": uid, "justificacion": "Se siente mal"}).status_code == 422
    _sin_turno(uid)


def test_llegada_tarde_por_motivo_general_entra_sin_retardo_ni_solicitud(monkeypatch):
    from app.models import Permiso
    from app.routers import caseta_accesos
    cas = _caseta()
    uid = _usuario("ana@empresa.com")
    _sin_turno(uid)
    monkeypatch.setattr(caseta_accesos, "decidir_acceso", lambda db, u, ahora, tipo: (None, False, "Llegó después de su hora de entrada."))
    with SessionLocal() as db:
        permisos_antes = db.query(Permiso).filter(Permiso.usuario_id == uid).count()
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid, "motivo_general": " "}).status_code == 422
    r = cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid,
                                                       "motivo_general": "Retraso del transporte de personal"})
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["motivo_general"] == "Retraso del transporte de personal" and d["con_permiso"]
    assert "motivo general" in d["mensaje"]
    with SessionLocal() as db:
        m = db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == uid).one()
        assert m.motivo_general == "Retraso del transporte de personal" and m.justificacion is None
        assert db.query(Permiso).filter(Permiso.usuario_id == uid).count() == permisos_antes  # sin solicitud al jefe
    # Si ya hay una solicitud esperando al jefe, sigue su curso
    monkeypatch.setattr(caseta_accesos, "decidir_acceso",
                        lambda db, u, ahora, tipo: (None, False, "Su solicitud de ingreso por retardo está esperando autorización del jefe o de GH."))
    _sin_turno(uid)
    assert cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid,
                                                          "motivo_general": "Tráfico"}).status_code == 422
    _sin_turno(uid)


def test_en_planta_trae_departamento_o_area_sin_datos_personales():
    """Lista de personas en planta: administrativos por departamento y operaciones por área (solo ese nombre)."""
    cas = _caseta()
    uid = _usuario("ana@empresa.com")
    _sin_turno(uid)
    cas.post("/api/caseta/accesos/empleado", json={"tipo": "entrada", "usuario_id": uid})
    with SessionLocal() as db:
        depto = db.get(Usuario, uid).departamento
    res = cas.get("/api/caseta/accesos/resumen").json()
    yo = next(e for e in res["empleados_dentro"] if e["usuario_id"] == uid)
    assert yo["operaciones"] is False and yo["grupo"] == depto
    for e in res["empleados_dentro"]:
        assert not {"numero_empleado", "puesto", "departamento"} & e.keys()
