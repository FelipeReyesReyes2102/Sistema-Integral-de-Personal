"""Flujos de los procesos (Solicitar vacaciones, Excepciones de vacaciones, Home office): se crean solos, se editan y
no se desactivan ni se borran; las vacaciones siguen los pasos del flujo de su proceso."""
from app import flujos
from app.seed import main as seed
from tests.test_api import FIRMA, login
from tests.test_desviaciones import _dias_seguidos, _empleado

seed()


def _procesos(adm):
    lista = adm.get("/api/flujos").json()
    return {f["proceso"]: f for f in lista if f["proceso"]}, lista


def _guardar(adm, f, pasos, **extra):
    return adm.put(f"/api/flujos/{f['id']}", json={"nombre": f["nombre"], "activo": True, "pasos": pasos, **extra})


def test_los_procesos_tienen_su_flujo_y_no_se_apagan():
    adm = login("admin@empresa.com", "Admin123")
    procesos, lista = _procesos(adm)
    assert set(procesos) == set(flujos.PROCESOS)
    assert [f["proceso"] for f in lista[:3]] == list(flujos.PROCESOS)  # primero los procesos
    assert procesos["vacaciones"]["proceso_nombre"] == "Solicitar vacaciones"
    assert [p["aprobador"] for p in procesos["vacaciones_excepcion"]["pasos"]] == ["jefe", "gh_elegido"]
    f = procesos["home_office"]
    # Se edita, pero no se desactiva ni se borra
    r = adm.put(f"/api/flujos/{f['id']}", json={"nombre": f["nombre"], "activo": False, "pasos": f["pasos"]})
    assert r.status_code == 200 and r.json()["activo"] is True
    assert adm.delete(f"/api/flujos/{f['id']}").status_code == 400
    # «GH que elige el empleado» solo en las excepciones
    assert _guardar(adm, f, [{"aprobador": "jefe"}, {"aprobador": "gh_elegido"}]).status_code == 422
    # Home office ya no se asigna desde Tipos de permiso: lo muestra con el flujo de su proceso
    ho = next(t for t in adm.get("/api/tipos-permiso").json() if t["clave"] == "home_office")
    assert ho["flujo_proceso"] is True and ho["flujo_nombre"] == f["nombre"]


def test_vacaciones_por_etapas_jefe_y_gh():
    adm, laura = login("admin@empresa.com", "Admin123"), login("laura@empresa.com", "Cambiar123")
    procesos, _ = _procesos(adm)
    f = procesos["vacaciones"]
    assert _guardar(adm, f, [{"aprobador": "jefe"}, {"aprobador": "gh"}]).status_code == 200
    try:
        uid, pid = _empleado("Vera Etapas", "vera.etapas@empresa.com", 14)
        vera = login("vera.etapas@empresa.com", "Cambiar123")
        ini, fin = _dias_seguidos(vera, 6)
        r = vera.post("/api/vacaciones", json={"periodo_id": pid, "fecha_inicio": ini, "fecha_fin": fin,
                                               "firma": FIRMA, "enviar": True})
        assert r.status_code == 201, r.text
        s = r.json()
        assert [x["estado"] for x in s["pasos"]] == ["pendiente", "en_espera"] and s["paso_actual"] == "Jefe directo"
        assert s["id"] in [x["id"] for x in laura.get("/api/vacaciones", params={"por_aprobar": True, "estado": "solicitado"}).json()]
        # Aprueba su jefa: sigue pendiente, ahora de GH
        r = laura.post(f"/api/vacaciones/{s['id']}/validar").json()
        assert r["estado"] == "solicitado" and r["paso_actual"] == "GH de la sede" and r["falta_gh"] is True
        assert r["aprobado_jefe_nombre"] == "Laura Martínez"
        assert s["id"] not in [x["id"] for x in laura.get("/api/vacaciones", params={"por_aprobar": True, "estado": "solicitado"}).json()]
        assert laura.post(f"/api/vacaciones/{s['id']}/validar").status_code == 400  # ya la aprobó
        # GH la autoriza: queda validada
        r = adm.post(f"/api/vacaciones/{s['id']}/validar").json()
        assert r["estado"] == "validado" and [x["estado"] for x in r["pasos"]] == ["aprobado", "aprobado"]
    finally:
        _guardar(adm, f, [{"aprobador": "jefe"}])


def test_excepcion_sin_gh_si_el_flujo_no_lo_pide():
    adm, laura = login("admin@empresa.com", "Admin123"), login("laura@empresa.com", "Cambiar123")
    procesos, _ = _procesos(adm)
    f = procesos["vacaciones_excepcion"]
    assert _guardar(adm, f, [{"aprobador": "jefe"}]).status_code == 200
    try:
        uid, pid = _empleado("Iris Excepcion", "iris.excepcion@empresa.com", 8)
        iris = login("iris.excepcion@empresa.com", "Cambiar123")
        ini, fin = _dias_seguidos(iris, 4)
        base = {"periodo_id": pid, "fecha_inicio": ini, "fecha_fin": fin}
        c = iris.post("/api/vacaciones/calcular", json=base).json()
        assert c["desviaciones"] == ["periodo_corto"] and c["pide_gh_excepcion"] is False
        assert c["flujo_excepcion"] == "Jefe directo"
        # Sin elegir a nadie de GH: la autoriza solo su jefa
        r = iris.post("/api/vacaciones", json={**base, "firma": FIRMA, "enviar": True, "desviacion": "periodo_corto"})
        assert r.status_code == 201, r.text
        assert laura.post(f"/api/vacaciones/{r.json()['id']}/validar").json()["estado"] == "validado"
    finally:
        _guardar(adm, f, [{"aprobador": "jefe"}, {"aprobador": "gh_elegido"}])


def test_al_crear_un_flujo_se_eligen_sus_tipos_de_permiso():
    adm = login("admin@empresa.com", "Admin123")
    tipos = adm.get("/api/tipos-permiso").json()
    llegada = next(t for t in tipos if t["clave"] == "llegada_tarde")
    ho = next(t for t in tipos if t["clave"] == "home_office")
    r = adm.post("/api/flujos", json={"nombre": "Ligado a llegada tarde", "pasos": [{"aprobador": "jefe"}],
                                      "tipos_ids": [llegada["id"], ho["id"]]})
    assert r.status_code == 201, r.text
    f = r.json()
    assert f["tipos_ids"] == [llegada["id"]] and f["tipos"] == [llegada["nombre"]]  # home office sigue su proceso
    t = next(x for x in adm.get("/api/tipos-permiso").json() if x["id"] == llegada["id"])
    assert t["flujo_nombre"] == "Ligado a llegada tarde"
    # Se desliga al editarlo, y un flujo sin pasos no se acepta
    sin_pasos = adm.put(f"/api/flujos/{f['id']}", json={"nombre": f["nombre"], "pasos": [], "tipos_ids": []})
    assert sin_pasos.status_code == 422
    r = adm.put(f"/api/flujos/{f['id']}", json={"nombre": f["nombre"], "pasos": [{"aprobador": "jefe"}], "tipos_ids": []})
    assert r.status_code == 200 and r.json()["tipos_ids"] == []
    assert adm.delete(f"/api/flujos/{f['id']}").status_code == 204
