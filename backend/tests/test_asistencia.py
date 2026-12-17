"""Entrada y salida del día: semáforo contra su horario, sus permisos y los registros de caseta."""
from datetime import date, datetime, timedelta

from app import asistencia, horarios
from app.database import SessionLocal
from app.models import MovimientoCaseta, Permiso, SalidaTarde, Usuario
from app.seed import main as seed
from tests.test_consultas import entrar

seed()


def _carlos_y_dia(db):
    u = db.query(Usuario).filter(Usuario.email_personal == "carlos@empresa.com").one()
    d = date(2026, 3, 2)  # lunes
    while not horarios.horario_de(u.turno, d):
        d += timedelta(days=7)
    return u, d, horarios.horario_de(u.turno, d)


def _limpiar(db, u, dias):
    db.query(MovimientoCaseta).filter(MovimientoCaseta.usuario_id == u.id, MovimientoCaseta.fecha.in_(dias)).delete()
    db.query(Permiso).filter(Permiso.usuario_id == u.id, Permiso.fecha.in_(dias), Permiso.motivo == "prueba asistencia").delete()
    db.query(SalidaTarde).filter(SalidaTarde.usuario_id == u.id, SalidaTarde.fecha.in_(dias)).delete()
    db.commit()


def _mov(db, u, d, tipo, hora, permiso=None):
    db.add(MovimientoCaseta(sede_id=u.sede_id, clase="persona", tipo=tipo, usuario_id=u.id, fecha=d, hora=hora,
                            permiso_id=permiso.id if permiso else None, con_permiso=True))


def _mas(d, t, minutos):
    return (datetime.combine(d, t) + timedelta(minutes=minutos)).time()


def test_semaforo_de_entrada_y_salida():
    with SessionLocal() as db:
        u, d, h = _carlos_y_dia(db)
        dias = [d + timedelta(days=i) for i in range(4)]
        _limpiar(db, u, dias)
        # Día 1: a tiempo y sale 20 min después (normal, no es incidencia)
        _mov(db, u, d, "entrada", _mas(d, h["entrada"], -5))
        _mov(db, u, d, "salida", _mas(d, h["salida"], 20))
        # Día 2: retardo sin permiso y sale 45 min después de su hora
        d2 = dias[1]
        _mov(db, u, d2, "entrada", _mas(d2, h["entrada"], 30))
        _mov(db, u, d2, "salida", _mas(d2, h["salida"], 45))
        # Día 3: llegada tarde con permiso (hasta +60) cumplida; salida temprana con permiso, pero sale antes de lo autorizado
        d3 = dias[2]
        lt = Permiso(usuario_id=u.id, tipo="llegada_tarde", fecha=d3, hora_inicio=h["entrada"], hora_fin=_mas(d3, h["entrada"], 60),
                     horas=1, estado="validado", motivo="prueba asistencia")
        st = Permiso(usuario_id=u.id, tipo="salida_temprana", fecha=d3, hora_inicio=_mas(d3, h["salida"], -60), hora_fin=h["salida"],
                     horas=1, estado="validado", motivo="prueba asistencia")
        db.add_all([lt, st])
        db.flush()
        _mov(db, u, d3, "entrada", _mas(d3, h["entrada"], 50), lt)
        _mov(db, u, d3, "salida", _mas(d3, h["salida"], -90), st)
        # Día 4: sale temprano sin permiso; llegada tarde por aprobar
        d4 = dias[3]
        db.add(Permiso(usuario_id=u.id, tipo="llegada_tarde", fecha=d4, hora_inicio=h["entrada"], hora_fin=_mas(d4, h["entrada"], 30),
                       horas=0.5, estado="solicitado", motivo="prueba asistencia"))
        _mov(db, u, d4, "salida", _mas(d4, h["salida"], -60))
        db.commit()

        r = asistencia.dias(db, u, dias[0], dias[-1])
        res = {(x, lado): (r[x][lado] or {}).get("resultado") for x in dias for lado in ("entrada", "salida")}
        assert res[(d, "entrada")] == "a_tiempo" and res[(d, "salida")] == "a_tiempo"
        assert not r[d]["entrada"]["incidencia"]
        assert res[(d2, "entrada")] == "retardo" and r[d2]["entrada"]["semaforo"] == "rojo" and r[d2]["entrada"]["minutos"] == 30
        assert res[(d2, "salida")] == "despues" and r[d2]["salida"]["minutos"] == 45
        assert res[(d3, "entrada")] == "tarde_con_permiso" and r[d3]["entrada"]["semaforo"] == "verde"
        assert res[(d3, "salida")] == "fuera" and r[d3]["salida"]["semaforo"] == "rojo"
        assert res[(d4, "entrada")] == "pendiente" and r[d4]["entrada"]["semaforo"] == "ambar"
        assert res[(d4, "salida")] == "temprano" and r[d4]["salida"]["minutos"] == -60
        _limpiar(db, u, dias)


def test_detalle_del_dia_lo_ve_su_jefa_y_no_otro_empleado():
    with SessionLocal() as db:
        u, d, h = _carlos_y_dia(db)
        _limpiar(db, u, [d])
        _mov(db, u, d, "entrada", _mas(d, h["entrada"], 25))
        db.commit()
        uid = u.id
    r = entrar("laura@empresa.com").get("/api/calendario/asistencia", params={"fecha": d.isoformat(), "usuario_id": uid})
    assert r.status_code == 200, r.text
    x = r.json()
    assert x["entrada"]["resultado"] == "retardo" and x["salida"] is None and x["horario"]["entrada"] == h["entrada"].strftime("%H:%M")
    assert entrar("maria@empresa.com").get("/api/calendario/asistencia", params={"fecha": d.isoformat(), "usuario_id": uid}).status_code in (403, 404)
    with SessionLocal() as db:
        _limpiar(db, u, [d])


def test_reporte_del_equipo_por_mes_y_csv():
    with SessionLocal() as db:
        u, d, h = _carlos_y_dia(db)
        _limpiar(db, u, [d])
        _mov(db, u, d, "entrada", _mas(d, h["entrada"], 25))
        _mov(db, u, d, "salida", _mas(d, h["salida"], 50))
        db.commit()
        uid = u.id
    laura = entrar("laura@empresa.com")
    r = laura.get("/api/reportes/equipo", params={"anio": d.year, "mes": d.month})
    assert r.status_code == 200, r.text
    f = next(x for x in r.json()["filas"] if x["usuario_id"] == uid)
    assert f["retardos"] >= 1 and f["retardos_min"] >= 25 and f["salidas_despues"] >= 1 and f["salidas_despues_min"] >= 50
    assert r.json()["totales"]["retardos"] >= 1
    assert f["balance_min"] == f["salidas_despues_min"] - f["retardos_min"] - f["salidas_temprano_min"]
    assert "incidencias" not in f
    # Solo una persona, con el detalle de sus días fuera de lo normal (para el PDF)
    r = laura.get("/api/reportes/equipo", params={"anio": d.year, "usuario_id": uid, "detalle": True})
    assert r.status_code == 200 and len(r.json()["filas"]) == 1
    inc = next(x for x in r.json()["filas"][0]["incidencias"] if x["fecha"] == d.isoformat())
    assert inc["entrada"]["resultado"] == "retardo" and inc["entrada"]["minutos"] == 25
    assert inc["salida"]["resultado"] == "despues" and inc["horario"]["entrada"] == h["entrada"].strftime("%H:%M")
    # Y el registro de vacaciones, home office y permisos para sus apartados
    f0 = r.json()["filas"][0]
    assert {"vacaciones", "home_office", "permisos_registro"} <= set(f0) and isinstance(f0["permisos"], int)
    # Alguien que no es de su equipo
    assert laura.get("/api/reportes/equipo", params={"anio": d.year, "usuario_id": 999999}).status_code == 404
    with SessionLocal() as db:
        _limpiar(db, u, [d])


def test_retardo_que_caseta_dejo_entrar_queda_por_revisar_con_su_motivo():
    with SessionLocal() as db:
        u, d, h = _carlos_y_dia(db)
        _limpiar(db, u, [d])
        db.add(MovimientoCaseta(sede_id=u.sede_id, clase="persona", tipo="entrada", usuario_id=u.id, fecha=d,
                                hora=_mas(d, h["entrada"], 40), con_permiso=True, justificacion="Se le ponchó la llanta"))
        db.commit()
        e = asistencia.dias(db, u, d, d)[d]["entrada"]
        assert e["resultado"] == "acceso_caseta" and e["semaforo"] == "ambar" and e["incidencia"]
        assert e["acceso_caseta"] == "Se le ponchó la llanta" and e["minutos"] == 40
        _limpiar(db, u, [d])


def test_calendario_general_busca_por_jefe():
    with SessionLocal() as db:
        u, _, _ = _carlos_y_dia(db)
        jefe, uid = u.jefe.nombre.split()[0], u.id
    r = entrar("laura@empresa.com").get("/api/calendario/general", params={"anio": 2026, "q": jefe})
    assert r.status_code == 200, r.text
    assert uid in {p["id"] for p in r.json()["personas"]}


def test_calendario_general_filtra_por_jefe_segun_organigrama():
    with SessionLocal() as db:
        u, _, _ = _carlos_y_dia(db)
        jefe_id, uid = u.jefe_id, u.id
    laura = entrar("laura@empresa.com")
    jefes = laura.get("/api/calendario/jefes")
    assert jefes.status_code == 200, jefes.text
    assert jefe_id in {j["id"] for j in jefes.json()}
    r = laura.get("/api/calendario/general", params={"anio": 2026, "jefe_id": jefe_id})
    assert r.status_code == 200, r.text
    ids = [p["id"] for p in r.json()["personas"]]
    assert ids[0] == jefe_id and uid in ids
    # Un jefe que no está en su alcance
    assert laura.get("/api/calendario/general", params={"anio": 2026, "jefe_id": 999999}).status_code == 404


def test_llegada_tarde_por_motivo_general_no_es_retardo():
    with SessionLocal() as db:
        u, d, h = _carlos_y_dia(db)
        _limpiar(db, u, [d])
        db.add(MovimientoCaseta(sede_id=u.sede_id, clase="persona", tipo="entrada", usuario_id=u.id, fecha=d,
                                hora=_mas(d, h["entrada"], 35), con_permiso=True, motivo_general="Tráfico o accidente vial"))
        db.commit()
        e = asistencia.dias(db, u, d, d)[d]["entrada"]
        assert e["resultado"] == "motivo_general" and e["semaforo"] == "verde" and not e["incidencia"]
        assert e["motivo_general"] == "Tráfico o accidente vial"
        _limpiar(db, u, [d])
