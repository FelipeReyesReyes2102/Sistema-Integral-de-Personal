"""Jefe directo desde el organigrama de Microsoft (con Graph simulado)."""
from app import organigrama
from app.database import SessionLocal
from app.models import Auditoria, Usuario
from app.seed import main as seed

seed()


def _cuenta(oid, correo, jefe_oid=None, nombre=None):
    return {"oid": oid, "nombre": nombre or correo, "correos": {correo}, "jefe_oid": jefe_oid}


def test_toma_el_jefe_de_microsoft_y_no_toca_a_quien_no_tiene_cuenta():
    with SessionLocal() as db:
        ana = db.query(Usuario).filter(Usuario.email == "ana@empresa.com").one()
        medico = db.query(Usuario).filter(Usuario.email == "medico@empresa.com").one()
        laura = db.query(Usuario).filter(Usuario.email == "laura@empresa.com").one()
        admin = db.query(Usuario).filter(Usuario.email == "admin@empresa.com").one()
        carlos = db.query(Usuario).filter(Usuario.email_personal == "carlos@empresa.com").one()
        antes = (ana.jefe_id, medico.es_jefe, medico.sede_id, carlos.jefe_id)
        medico.sede_id = ana.sede_id
        medico.es_jefe = False
        db.commit()
        # Microsoft: Ana reporta a la doctora (que aún no está marcada como jefa); Laura reporta a alguien que no
        # está en SIP-O; el administrador no tiene jefe. Carlos (operario) no tiene cuenta de Microsoft.
        cuentas = [
            _cuenta("oid-ana", "ana@empresa.com", "oid-medico"),
            _cuenta("oid-medico", "medico@empresa.com", None),
            _cuenta("oid-laura", "laura@empresa.com", "oid-fantasma"),
            _cuenta("oid-fantasma", "fantasma@otra.com", None, "Persona sin SIP"),
            _cuenta("oid-admin", "admin@empresa.com", None),
            _cuenta("oid-carlos", "carlos@empresa.com", "oid-medico"),  # su correo personal no cuenta
        ]
        # Primero solo se ve qué cambiaría
        r = organigrama.sincronizar(db, aplicar=False, cuentas=cuentas)
        db.refresh(ana)
        assert ana.jefe_id == antes[0]
        assert [(c["usuario"], c["despues"]) for c in r["cambios"]] == [(ana.nombre, medico.nombre)]
        assert r["nuevos_jefes"] == [medico.nombre] and admin.nombre in r["sin_jefe_en_microsoft"]
        assert r["jefe_fuera_de_sip"] == [{"usuario": laura.nombre, "jefe": "Persona sin SIP"}]
        assert r["sin_cuenta"] > 0
        # Al aplicar: Ana queda con la doctora, ella queda como jefa, queda en la bitácora y Carlos no cambia
        organigrama.sincronizar(db, aplicar=True, cuentas=cuentas)
        for u in (ana, medico, carlos):
            db.refresh(u)
        assert ana.jefe_id == medico.id and medico.es_jefe and carlos.jefe_id == antes[3]
        assert db.query(Auditoria).filter(Auditoria.evento == "jefe_desde_microsoft", Auditoria.usuario_id == ana.id).count() >= 1
        # Una segunda vez ya no hay cambios
        assert organigrama.sincronizar(db, aplicar=False, cuentas=cuentas)["cambios"] == []
        ana.jefe_id, medico.es_jefe, medico.sede_id = antes[0], antes[1], antes[2]
        db.commit()


def test_cuentas_de_graph_deja_fuera_invitados_deshabilitados_y_cuentas_que_no_son_personas(monkeypatch):
    class R:
        status_code = 200

        def __init__(self, datos):
            self._d = datos

        def json(self):
            return self._d

    paginas = [
        {"value": [
            {"id": "A", "mail": "A@x.com", "userType": "Member", "accountEnabled": True, "manager": {"id": "B"}},
            {"id": "G", "mail": "g@x.com", "userType": "Guest", "accountEnabled": True},
            {"id": "D", "mail": "d@x.com", "userType": "Member", "accountEnabled": False},
        ], "@odata.nextLink": "https://graph.microsoft.com/v1.0/users?$skiptoken=1"},
        {"value": [
            {"id": "S", "mail": "sala@x.com", "userType": "Member", "accountEnabled": True, "faxNumber": "0"},
            {"id": "B", "userPrincipalName": "b@x.com", "userType": "Member", "accountEnabled": True},
        ]},
    ]
    rutas = []
    monkeypatch.setattr(organigrama.microsoft, "_graph", lambda ruta, token: rutas.append(ruta) or R(paginas[len(rutas) - 1]))
    cuentas = organigrama.cuentas_microsoft("token")
    assert [c["oid"] for c in cuentas] == ["a", "b"]
    assert cuentas[0]["jefe_oid"] == "b" and cuentas[0]["correos"] == {"a@x.com"} and cuentas[1]["jefe_oid"] is None
    assert "$expand=manager" in rutas[0] and rutas[1] == "users?$skiptoken=1"


def test_la_corrida_diaria_esta_apagada_hasta_activarla(monkeypatch):
    from datetime import date
    from app.config import settings
    monkeypatch.setattr(type(settings), "graph_configurado", property(lambda self: True))
    llamadas = []
    monkeypatch.setattr(organigrama, "sincronizar", lambda db, aplicar=True: llamadas.append(aplicar) or
                        {"revisados": 0, "cambios": [], "nuevos_jefes": []})
    monkeypatch.setitem(organigrama._ultima, "fecha", None)
    with SessionLocal() as db:
        organigrama.poner_diario(db, False)
    # Apagada: no consulta a Microsoft ni marca el día (al activarla corre ese mismo día)
    assert organigrama.tarea_diaria(date(2027, 3, 1)) is None and llamadas == []
    with SessionLocal() as db:
        organigrama.poner_diario(db, True)
        assert db.query(Auditoria).filter(Auditoria.evento == "organigrama_diario").count() >= 2
    assert organigrama.tarea_diaria(date(2027, 3, 1)) is not None and llamadas == [True]
    assert organigrama.tarea_diaria(date(2027, 3, 1)) is None and llamadas == [True]  # una vez al día
    with SessionLocal() as db:
        organigrama.poner_diario(db, False)
        assert organigrama.diario_activo(db) is False
