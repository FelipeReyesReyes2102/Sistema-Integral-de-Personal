"""Horas extra y tiempo por tiempo: el jefe pide, GH autoriza, el jefe confirma las reales; deuda por reposición y
clasificación de dobles y triples."""
import io
import zipfile
from datetime import date, time, timedelta

from app.database import SessionLocal
from app.models import HoraExtra, Permiso, Usuario
from app.routers.horas_extra import clasificar
from tests.test_consultas import entrar

ANIO = date.today().year + 2
DIA = date(ANIO, 3, 10)


def _ids(*emails):
    with SessionLocal() as db:
        return [db.query(Usuario.id).filter((Usuario.email == e) | (Usuario.email_personal == e)).scalar() for e in emails]


def _limpiar(uid):
    with SessionLocal() as db:
        db.query(HoraExtra).filter(HoraExtra.usuario_id == uid).delete()
        db.query(Permiso).filter(Permiso.usuario_id == uid, Permiso.motivo == "prueba horas extra").delete()
        db.commit()


def _reposicion(uid, horas, fecha):
    with SessionLocal() as db:
        db.add(Permiso(usuario_id=uid, tipo="salida_temprana", fecha=fecha, hora_inicio=time(15), hora_fin=time(17),
                       horas=horas, motivo="prueba horas extra", tipo_nomina="reposicion", estado="validado"))
        db.commit()


def _a_pasado(hid, dias=3):
    with SessionLocal() as db:
        db.get(HoraExtra, hid).fecha = date.today() - timedelta(days=dias)
        db.commit()


def test_pedir_autorizar_y_confirmar_hora_extra():
    laura, admin, ana = entrar("laura@empresa.com"), entrar("admin@empresa.com", "Admin123"), entrar("ana@empresa.com")
    carlos, maria, ana_id = _ids("carlos@empresa.com", "maria@empresa.com", "ana@empresa.com")
    for u in (carlos, maria):
        _limpiar(u)
    # Su personal, sin saldos (ligero)
    gente = {p["id"]: p for p in laura.get("/api/horas-extra/personas").json()}
    assert carlos in gente and maria in gente and ana_id not in gente
    base = {"fecha": str(DIA), "hora_inicio": "17:00", "hora_fin": "19:00", "destino": "pago", "motivo": "Embarque urgente"}
    # Solo para su personal y solo los jefes
    assert laura.post("/api/horas-extra", json={**base, "usuarios": [ana_id]}).status_code == 403
    assert ana.post("/api/horas-extra", json={**base, "usuarios": [carlos]}).status_code == 403
    r = laura.post("/api/horas-extra", json={**base, "usuarios": [carlos, maria]})
    assert r.status_code == 200, r.text
    regs = r.json()
    assert [x["situacion"] for x in regs] == ["por_aprobar"] * 2 and regs[0]["horas"] == 2 and regs[0]["lote"] == regs[0]["id"]
    # Una sola por persona y día
    assert laura.post("/api/horas-extra", json={**base, "usuarios": [carlos]}).status_code == 422
    # El jefe no autoriza; GH sí
    assert laura.post(f"/api/horas-extra/{regs[0]['id']}/autorizar").status_code == 403
    por_aprobar = {x["id"] for x in admin.get("/api/horas-extra?vista=por_aprobar").json()}
    assert {regs[0]["id"], regs[1]["id"]} <= por_aprobar
    assert admin.post(f"/api/horas-extra/{regs[0]['id']}/autorizar").json()["situacion"] == "autorizada"
    rech = admin.post(f"/api/horas-extra/{regs[1]['id']}/rechazar", json={"motivo": "No hay presupuesto"}).json()
    assert rech["situacion"] == "rechazado" and rech["motivo_rechazo"] == "No hay presupuesto"
    # Antes del día no se confirma; pasado el día, nunca más de lo autorizado
    assert laura.post(f"/api/horas-extra/{regs[0]['id']}/confirmar", json={"horas_reales": 1}).status_code == 422
    _a_pasado(regs[0]["id"])
    assert regs[0]["id"] in {x["id"] for x in laura.get("/api/horas-extra?vista=por_confirmar").json()}
    assert laura.get("/api/horas-extra/conteo").json()["por_confirmar"] >= 1
    assert laura.post(f"/api/horas-extra/{regs[0]['id']}/confirmar", json={"horas_reales": 3}).status_code == 422
    ok = laura.post(f"/api/horas-extra/{regs[0]['id']}/confirmar", json={"horas_reales": 1.5}).json()
    assert ok["situacion"] == "confirmada" and ok["horas_reales"] == 1.5
    # Se ve en el calendario de la persona con las horas reales
    fecha = date.fromisoformat(ok["fecha"])
    cal = laura.get(f"/api/calendario?anio={fecha.year}&usuario_id={carlos}").json()
    assert {"fecha": ok["fecha"], "destino": "pago", "horas": 1.5, "confirmada": True} .items() <= \
        next(h for h in cal["horas_extra"] if h["fecha"] == ok["fecha"]).items()
    # Reporte: dobles y en Excel
    rep = admin.get(f"/api/horas-extra/reporte?desde={fecha}&hasta={fecha}").json()
    fila = next(f for f in rep["filas"] if f["usuario_id"] == carlos)
    assert (fila["extra"], fila["dobles"], fila["triples"]) == (1.5, 1.5, 0)
    assert laura.get(f"/api/horas-extra/reporte?desde={fecha}&hasta={fecha}").status_code == 403
    x = admin.get(f"/api/horas-extra/reporte?desde={fecha}&hasta={fecha}&formato=xlsx")
    assert x.status_code == 200 and "spreadsheetml" in x.headers["content-type"]
    with zipfile.ZipFile(io.BytesIO(x.content)) as z:
        assert "xl/worksheets/sheet2.xml" in z.namelist() and "Horas extra (pago)" in z.read("xl/worksheets/sheet1.xml").decode()
    for u in (carlos, maria):
        _limpiar(u)


def test_tiempo_por_tiempo_paga_la_deuda():
    laura, admin = entrar("laura@empresa.com"), entrar("admin@empresa.com", "Admin123")
    (carlos,) = _ids("carlos@empresa.com")
    _limpiar(carlos)
    base = {"usuarios": [carlos], "hora_inicio": "17:00", "hora_fin": "19:00", "destino": "tiempo", "motivo": "Reponer horas"}
    # Sin deuda no hay tiempo por tiempo
    assert laura.post("/api/horas-extra", json={**base, "fecha": str(DIA)}).status_code == 422
    _reposicion(carlos, 3, date.today() - timedelta(days=30))
    d = laura.get(f"/api/horas-extra/deuda?usuario_id={carlos}").json()
    assert (d["debe"], d["disponible"]) == (3, 3) and d["movimientos"][0]["tipo"] == "permiso"
    # 2 h sí; otras 2 h ya no (solo queda 1 h contando lo pedido)
    a = laura.post("/api/horas-extra", json={**base, "fecha": str(DIA)}).json()[0]
    r = laura.post("/api/horas-extra", json={**base, "fecha": str(DIA + timedelta(days=1))})
    assert r.status_code == 422 and "1 h" in r.json()["detail"]
    admin.post(f"/api/horas-extra/{a['id']}/autorizar")
    _a_pasado(a["id"])
    laura.post(f"/api/horas-extra/{a['id']}/confirmar", json={"horas_reales": 2})
    d = laura.get(f"/api/horas-extra/deuda?usuario_id={carlos}").json()
    assert (d["generada"], d["pagada"], d["debe"]) == (3, 2, 1)
    assert [m["tipo"] for m in d["movimientos"]] == ["permiso", "reposicion"]
    # No es hora extra pagada: no entra en dobles ni triples
    fecha = str(date.today() - timedelta(days=3))
    fila = next(f for f in admin.get(f"/api/horas-extra/reporte?desde={fecha}&hasta={fecha}").json()["filas"] if f["usuario_id"] == carlos)
    assert (fila["extra"], fila["tiempo"], fila["dobles"]) == (0, 2, 0)
    # Cada quien ve lo que debe; otro empleado no
    assert entrar("ana@empresa.com").get(f"/api/horas-extra/deuda?usuario_id={carlos}").status_code == 403
    _limpiar(carlos)


def test_ley_dobles_y_triples():
    lunes = date(2030, 1, 7)
    c = clasificar([(lunes, 4), (lunes + timedelta(days=1), 3), (lunes + timedelta(days=2), 3), (lunes + timedelta(days=3), 2)])
    # Lunes: 3 dobles y 1 triple (pasa de 3 h); martes 3; miércoles solo 3 más hasta llegar a 9; jueves: 4.º día, triples
    assert [(c[d]["dobles"], c[d]["triples"]) for d in sorted(c)] == [(3, 1), (3, 0), (3, 0), (0, 2)]
    assert [c[d]["excede"] for d in sorted(c)] == [True, False, False, True]
    # La siguiente semana empieza de cero
    assert clasificar([(lunes + timedelta(days=7), 2)])[lunes + timedelta(days=7)] == {"horas": 2, "dobles": 2, "triples": 0, "excede": False}


def test_modulo_en_tipos_de_usuario():
    from app.accesos import MODULOS, PERMISOS_INICIALES
    from app.models import ROL_ADMIN
    mod = next(m for m in MODULOS if m["clave"] == "horas_extra")
    assert [f[0] for f in mod["funciones"]] == ["horas_extra.pedir", "horas_extra.aprobar", "horas_extra.reporte", "horas_extra.deuda"]
    assert {"horas_extra.aprobar", "horas_extra.reporte"} <= PERMISOS_INICIALES[ROL_ADMIN]
