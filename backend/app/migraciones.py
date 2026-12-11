"""Migración ligera: crea tablas nuevas, agrega columnas que falten y vuelve opcionales (NULL)
las columnas que el modelo ya no exige.

Evita perder datos cuando se agregan o relajan campos del modelo. Para cambios más complejos
(renombrar o borrar columnas) conviene adoptar Alembic.
"""
from sqlalchemy import String, Table, Text, inspect, text
from sqlalchemy.engine import Connection, Engine

from .database import Base


def actualizar_esquema(engine: Engine) -> list[str]:
    nuevas = set(Base.metadata.tables) - set(inspect(engine).get_table_names())
    Base.metadata.create_all(bind=engine)
    insp = inspect(engine)
    agregadas: list[str] = [f"tabla {t}" for t in sorted(nuevas)]
    with engine.begin() as conn:
        for tabla in Base.metadata.sorted_tables:
            columnas = {c["name"]: c for c in insp.get_columns(tabla.name)}
            for col in tabla.columns:
                if col.name in columnas:
                    continue
                tipo = col.type.compile(dialect=engine.dialect)
                ddl = f'ALTER TABLE {tabla.name} ADD COLUMN {col.name} {tipo}'
                if col.server_default is not None:
                    default = col.server_default.arg
                    if not isinstance(default, str):
                        default = default.compile(dialect=engine.dialect)
                    elif isinstance(col.type, (String, Text)):  # los textos van entre comillas
                        default = "'" + default.replace("'", "''") + "'"
                    ddl += f" DEFAULT {default}"
                conn.execute(text(ddl))
                agregadas.append(f"{tabla.name}.{col.name}")

            # Columnas que ahora aceptan NULL (p. ej. el correo corporativo, que planta no tiene)
            relajar = [c.name for c in tabla.columns
                       if c.name in columnas and c.nullable and not c.primary_key and not columnas[c.name]["nullable"]]
            if relajar:
                if engine.dialect.name == "sqlite":
                    _reconstruir_sqlite(conn, tabla, list(columnas))
                else:
                    for nombre in relajar:
                        conn.execute(text(f"ALTER TABLE {tabla.name} ALTER COLUMN {nombre} DROP NOT NULL"))
                agregadas += [f"{tabla.name}.{n} (opcional)" for n in relajar]

        # Índices nuevos (p. ej. el índice único de usuarios.microsoft_oid)
        for tabla in Base.metadata.sorted_tables:
            for indice in tabla.indexes:
                indice.create(conn, checkfirst=True)

        _migrar_datos(conn, agregadas, insp)
        _ajustes_idempotentes(conn)
        _cifrar_consultas(conn)
        _normalizar_departamentos(conn)
    return agregadas


def _normalizar_departamentos(conn: Connection):
    """Pasa los departamentos de empleados y permisos al catálogo fijo (idempotente).
    Los valores que no tienen equivalencia se dejan como están para revisarlos a mano."""
    from .departamentos import DEPARTAMENTOS, invalidar, normalizar
    nombres = [n for (n,) in conn.execute(text("SELECT nombre FROM departamentos")).all()]
    if not nombres:  # primera vez: el catálogo inicial
        for n in DEPARTAMENTOS:
            conn.execute(text("INSERT INTO departamentos (nombre, activo) VALUES (:n, :a)"), {"n": n, "a": True})
        nombres = list(DEPARTAMENTOS)
        invalidar()
    # Antes cada área era de un grupo y sus jefes solo atendían a esa área en ese grupo: pasan a encargados del área
    # en ese grupo (areas_grupo_jefes); en subgrupos_jefes serían jefes de toda el área en todos los grupos
    conn.execute(text(
        "INSERT INTO areas_grupo_jefes (subgrupo_id, grupo_id, usuario_id) SELECT sj.subgrupo_id, sg.grupo_id, sj.usuario_id "
        "FROM subgrupos_jefes sj JOIN subgrupos sg ON sg.id = sj.subgrupo_id WHERE sg.grupo_id IS NOT NULL AND NOT EXISTS ("
        "SELECT 1 FROM areas_grupo_jefes x WHERE x.subgrupo_id = sj.subgrupo_id AND x.grupo_id = sg.grupo_id "
        "AND x.usuario_id = sj.usuario_id)"))
    conn.execute(text("DELETE FROM subgrupos_jefes WHERE subgrupo_id IN (SELECT id FROM subgrupos WHERE grupo_id IS NOT NULL)"))
    # Las áreas ya no van dentro de un grupo: son de la sede (las del mismo nombre en una sede se juntan)
    conn.execute(text("UPDATE subgrupos SET sede_id = (SELECT g.sede_id FROM grupos g WHERE g.id = subgrupos.grupo_id) "
                      "WHERE sede_id IS NULL AND grupo_id IS NOT NULL"))
    vistos: dict[tuple, int] = {}
    for sg_id, sede_id, valor in conn.execute(text("SELECT id, sede_id, nombre FROM subgrupos ORDER BY id")).all():
        llave = (sede_id, " ".join(valor.lower().split()))
        if llave not in vistos:
            vistos[llave] = sg_id
            continue
        conn.execute(text("UPDATE usuarios SET subgrupo_id = :n WHERE subgrupo_id = :v"), {"n": vistos[llave], "v": sg_id})
        conn.execute(text("INSERT INTO subgrupos_jefes (subgrupo_id, usuario_id) SELECT :n, usuario_id FROM subgrupos_jefes "
                          "WHERE subgrupo_id = :v AND usuario_id NOT IN (SELECT usuario_id FROM subgrupos_jefes WHERE subgrupo_id = :n)"),
                     {"n": vistos[llave], "v": sg_id})
        conn.execute(text("DELETE FROM subgrupos_jefes WHERE subgrupo_id = :v"), {"v": sg_id})
        conn.execute(text("INSERT INTO areas_grupo_jefes (subgrupo_id, grupo_id, usuario_id) SELECT :n, grupo_id, usuario_id "
                          "FROM areas_grupo_jefes a WHERE a.subgrupo_id = :v AND NOT EXISTS (SELECT 1 FROM areas_grupo_jefes x "
                          "WHERE x.subgrupo_id = :n AND x.grupo_id = a.grupo_id AND x.usuario_id = a.usuario_id)"),
                     {"n": vistos[llave], "v": sg_id})
        conn.execute(text("DELETE FROM areas_grupo_jefes WHERE subgrupo_id = :v"), {"v": sg_id})
        conn.execute(text("DELETE FROM subgrupos WHERE id = :v"), {"v": sg_id})
    conn.execute(text("UPDATE subgrupos SET grupo_id = NULL WHERE grupo_id IS NOT NULL"))
    # Áreas de los grupos: son departamentos. Las que no están se agregan al catálogo y el área toma su nombre
    from .departamentos import ORTOGRAFIA, clave
    for sg_id, sede_id, valor in conn.execute(text("SELECT id, sede_id, nombre FROM subgrupos")).all():
        nombre = normalizar(valor, nombres)
        if nombre is None:
            nombre = ORTOGRAFIA.get(clave(valor), " ".join(valor.split()))
            conn.execute(text("INSERT INTO departamentos (nombre, activo) VALUES (:n, :a)"), {"n": nombre, "a": True})
            nombres.append(nombre)
            invalidar()
        if nombre != valor and not conn.execute(text("SELECT 1 FROM subgrupos WHERE sede_id = :g AND nombre = :n"),
                                                {"g": sede_id, "n": nombre}).first():
            conn.execute(text("UPDATE subgrupos SET nombre = :n WHERE id = :i"), {"n": nombre, "i": sg_id})
    for tabla in ("usuarios", "permisos"):
        for (valor,) in conn.execute(text(f"SELECT DISTINCT departamento FROM {tabla} WHERE departamento IS NOT NULL")).all():
            nuevo = None if not valor.strip() else normalizar(valor, nombres)
            if valor in nombres or (valor.strip() and nuevo is None):
                continue
            conn.execute(text(f"UPDATE {tabla} SET departamento = :n WHERE departamento = :v"), {"n": nuevo, "v": valor})


def _cifrar_consultas(conn: Connection):
    """Cifra la información clínica de las consultas que aún está en texto plano (idempotente)."""
    from .cifrado import PREFIJO, cifrar
    filas = conn.execute(text(
        "SELECT id, sintomas, diagnostico, indicaciones FROM consultas_medicas "
        "WHERE (sintomas IS NOT NULL AND sintomas NOT LIKE :p) OR (diagnostico IS NOT NULL AND diagnostico NOT LIKE :p) "
        "OR (indicaciones IS NOT NULL AND indicaciones NOT LIKE :p)"), {"p": PREFIJO + "%"}).all()
    for fila in filas:
        conn.execute(text("UPDATE consultas_medicas SET sintomas = :s, diagnostico = :d, indicaciones = :i WHERE id = :id"),
                     {"s": cifrar(fila.sintomas), "d": cifrar(fila.diagnostico), "i": cifrar(fila.indicaciones), "id": fila.id})


def _reconstruir_sqlite(conn: Connection, tabla: Table, columnas_actuales: list[str]):
    """SQLite no permite quitar NOT NULL: se recrea la tabla con la definición del modelo y se copian los datos."""
    tmp = f"{tabla.name}__anterior"
    conn.exec_driver_sql("PRAGMA legacy_alter_table=ON")  # que las llaves foráneas de otras tablas no se renombren
    conn.exec_driver_sql(f'ALTER TABLE "{tabla.name}" RENAME TO "{tmp}"')
    for (nombre,) in conn.exec_driver_sql(
            f"SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='{tmp}' AND sql IS NOT NULL").fetchall():
        conn.exec_driver_sql(f'DROP INDEX "{nombre}"')
    tabla.create(conn)
    comunes = ", ".join(f'"{c.name}"' for c in tabla.columns if c.name in columnas_actuales)
    conn.exec_driver_sql(f'INSERT INTO "{tabla.name}" ({comunes}) SELECT {comunes} FROM "{tmp}"')
    conn.exec_driver_sql(f'DROP TABLE "{tmp}"')
    conn.exec_driver_sql("PRAGMA legacy_alter_table=OFF")


SEDE_INICIAL = "O-tek México"


def _migrar_datos(conn: Connection, agregadas: list[str], insp=None):
    """Ajustes de datos que se ejecutan una sola vez, cuando aparece la columna correspondiente."""
    if "usuarios.sede_id" in agregadas:
        _migrar_sedes(conn, insp)
    if "reglas_antiguedad.sede_id" in agregadas:
        # La tabla que existía es la de México (la sede principal)
        principal = conn.execute(text("SELECT id FROM sedes WHERE nombre = :n"), {"n": SEDE_INICIAL}).scalar() or \
            conn.execute(text("SELECT min(id) FROM sedes")).scalar()
        if principal is not None:
            conn.execute(text("UPDATE reglas_antiguedad SET sede_id = :s WHERE sede_id IS NULL"), {"s": principal})
    if "sedes.correo_remitente" in agregadas:
        # El correo pasa a ser de cada sede: todas arrancan con el que estaba configurado en general
        valores = dict(conn.execute(text("SELECT clave, valor FROM configuracion WHERE clave LIKE 'CORREO_%'")).all())
        if valores.get("CORREO_REMITENTE"):
            conn.execute(text(
                "UPDATE sedes SET correo_metodo = :m, correo_remitente = :r, correo_remitente_nombre = :n, smtp_host = :h,"
                " smtp_puerto = :p, smtp_seguridad = :s, smtp_usuario = :u, smtp_password = :pw"), {
                "m": valores.get("CORREO_METODO") or "smtp", "r": valores.get("CORREO_REMITENTE"),
                "n": valores.get("CORREO_REMITENTE_NOMBRE"), "h": valores.get("CORREO_SMTP_HOST"),
                "p": int(valores.get("CORREO_SMTP_PUERTO") or 587), "s": valores.get("CORREO_SMTP_SEGURIDAD"),
                "u": valores.get("CORREO_SMTP_USUARIO"), "pw": valores.get("CORREO_SMTP_PASSWORD")})
    if "usuarios.fecha_baja" in agregadas:
        # Los que ya estaban inactivos: el día que se desactivaron según la bitácora
        conn.execute(text("UPDATE usuarios SET fecha_baja = (SELECT CAST(max(a.fecha) AS DATE) FROM auditoria a"
                          " WHERE a.usuario_id = usuarios.id AND a.evento = 'usuario_desactivado') WHERE NOT activo"))
    if "tabla tipos_empleado" in agregadas:
        # Catálogo de tipos de empleado: Administrativo y Operaciones en cada sede; quien configuraba las reglas de
        # vacaciones también lo configura
        for (sede_id,) in conn.execute(text("SELECT id FROM sedes")).all():
            for clave, nombre, operativo in (("administrativo", "Administrativo", False), ("operaciones", "Operaciones", True)):
                existe = conn.execute(text("SELECT 1 FROM tipos_empleado WHERE sede_id = :s AND clave = :c"),
                                      {"s": sede_id, "c": clave}).first()
                if not existe:
                    conn.execute(text("INSERT INTO tipos_empleado (sede_id, clave, nombre, operativo, activo) "
                                      "VALUES (:s, :c, :n, :o, :a)"), {"s": sede_id, "c": clave, "n": nombre, "o": operativo, "a": True})
        conn.execute(text("UPDATE tipos_usuario SET permisos = permisos || ',configuracion.tipos_empleado' "
                          "WHERE permisos LIKE '%configuracion.vacaciones%' AND permisos NOT LIKE '%configuracion.tipos_empleado%'"))
    if "turnos.fijo" in agregadas:
        # Va antes de clasificar el tipo de empleado: ese paso usa turnos.fijo
        # Oficina trabaja los mismos días cada semana (lunes a viernes); sus horas por semana se capturan en Turnos
        conn.execute(text("UPDATE turnos SET fijo = TRUE, dias_fijos = '0,1,2,3,4' WHERE lower(nombre) LIKE 'oficina%'"))
    if "usuarios.tipo_empleado_id" in agregadas:
        # Cada quien queda con el tipo que ya le tocaba: operaciones si su turno es variable (o, sin turno, si es de
        # planta); administrativo si su turno es fijo
        conn.execute(text(
            "UPDATE usuarios SET tipo_empleado_id = (SELECT t.id FROM tipos_empleado t WHERE t.sede_id = usuarios.sede_id "
            "AND t.clave = CASE WHEN COALESCE((SELECT NOT tu.fijo FROM turnos tu WHERE tu.id = usuarios.turno_id), "
            "usuarios.rol = 'planta') THEN 'operaciones' ELSE 'administrativo' END) WHERE sede_id IS NOT NULL"))
    if "turnos.bloque_minimo" in agregadas:
        # Tipos de jornada → turnos: cada turno toma las reglas de la jornada de su sede de su mismo tipo
        # (fijo = la de lunes a viernes; variable = la del ciclo del grupo)
        for col in ("bloque_minimo", "descuento", "por_horas", "minimo_horas"):
            conn.execute(text(
                f"UPDATE turnos SET {col} = (SELECT j.{col} FROM tipos_jornada j WHERE j.sede_id = turnos.sede_id "
                "AND j.activo AND j.usa_ciclo_grupo = (NOT turnos.fijo) ORDER BY j.id LIMIT 1) "
                "WHERE EXISTS (SELECT 1 FROM tipos_jornada j WHERE j.sede_id = turnos.sede_id AND j.activo "
                "AND j.usa_ciclo_grupo = (NOT turnos.fijo))"))
    if "turnos.en_rol" in agregadas:
        # Oficina no es un turno del rol de los grupos de planta
        conn.execute(text("UPDATE turnos SET en_rol = FALSE WHERE lower(nombre) LIKE 'oficina%'"))
    if "tabla rol_cambios" in agregadas:
        # Función nueva «Rol de turnos»: la tienen los tipos de usuario que ya configuraban los grupos
        conn.execute(text("UPDATE tipos_usuario SET permisos = permisos || ',configuracion.rol' "
                          "WHERE permisos LIKE '%configuracion.grupos%' AND permisos NOT LIKE '%configuracion.rol%'"))
    if "tabla horas_extra" in agregadas:
        # Módulo nuevo «Horas extra»: lo tienen los tipos de usuario que ya aprobaban las solicitudes de la sede
        for f in ("horas_extra.pedir", "horas_extra.aprobar", "horas_extra.reporte", "horas_extra.deuda"):
            conn.execute(text(f"UPDATE tipos_usuario SET permisos = permisos || ',{f}' "
                              f"WHERE permisos LIKE '%aprobaciones.sede%' AND permisos NOT LIKE '%{f}%'"))
    if "usuarios.email_personal" in agregadas:
        # Planta no tiene correo corporativo: el correo que tenían pasa a ser su correo personal
        conn.execute(text("UPDATE usuarios SET email_personal = email, email = NULL WHERE rol = 'planta' AND email IS NOT NULL"))


def _migrar_sedes(conn: Connection, insp):
    """Sedes: todo lo que ya existía pasa a la sede inicial (México), incluida la configuración de caseta;
    los nombres de turnos y grupos dejan de ser únicos globalmente y pasan a ser únicos por sede."""
    from .models import Grupo, Sede, Turno

    sedes = Sede.__table__
    sede_id = conn.execute(text("SELECT id FROM sedes WHERE nombre = :n"), {"n": SEDE_INICIAL}).scalar()
    if sede_id is None:
        caseta = dict(conn.execute(text(
            "SELECT clave, valor FROM configuracion WHERE clave IN "
            "('CORREO_CASETA_ACTIVO', 'CORREO_CASETA_DESTINATARIOS', 'CORREO_CASETA_TIPOS')")).all())
        sede_id = conn.execute(sedes.insert().values(
            nombre=SEDE_INICIAL, ubicacion_microsoft=SEDE_INICIAL, zona_horaria="America/Mexico_City", activa=True,
            caseta_activo=caseta.get("CORREO_CASETA_ACTIVO") == "true",
            caseta_destinatarios=caseta.get("CORREO_CASETA_DESTINATARIOS") or "",
            caseta_tipos=caseta.get("CORREO_CASETA_TIPOS") or "llegada_tarde,salida_temprana,salida_intermedia",
        )).inserted_primary_key[0]
    for tabla in ("usuarios", "turnos", "grupos", "festivos", "rotacion_turnos", "notificaciones_correo"):
        conn.execute(text(f"UPDATE {tabla} SET sede_id = :s WHERE sede_id IS NULL"), {"s": sede_id})

    # Nombre único por sede (antes era único en toda la aplicación)
    for modelo in (Turno, Grupo):
        tabla = modelo.__table__
        if conn.dialect.name == "sqlite":
            columnas = [c["name"] for c in inspect(conn).get_columns(tabla.name)]
            _reconstruir_sqlite(conn, tabla, columnas)
            continue
        for uc in insp.get_unique_constraints(tabla.name):
            if uc["column_names"] == ["nombre"]:
                conn.execute(text(f'ALTER TABLE {tabla.name} DROP CONSTRAINT "{uc["name"]}"'))
        for ix in insp.get_indexes(tabla.name):
            if ix.get("unique") and ix["column_names"] == ["nombre"]:
                conn.execute(text(f'DROP INDEX IF EXISTS "{ix["name"]}"'))
        conn.execute(text(f"ALTER TABLE {tabla.name} ADD CONSTRAINT uq_{tabla.name}_sede_nombre UNIQUE (sede_id, nombre)"))


def _ajustes_idempotentes(conn: Connection):
    """Ajustes que se pueden repetir sin efecto: jornadas base por sede y roles GH."""
    from .models import TipoJornada

    jornadas = TipoJornada.__table__
    for (sede_id,) in conn.execute(text("SELECT id FROM sedes")).all():
        existentes = conn.execute(text("SELECT count(*) FROM tipos_jornada WHERE sede_id = :s"), {"s": sede_id}).scalar()
        if not existentes:
            for nombre, horas, bloque, ciclo in JORNADAS_BASE:
                conn.execute(jornadas.insert().values(sede_id=sede_id, nombre=nombre, horas_dia=horas, bloque_minimo=bloque,
                                                      usa_ciclo_grupo=ciclo, activo=True))
    # Programación de semanas: antes era por grupo; pasa a la sede (días base y semanas del primer grupo semanal)
    for (sede_id,) in conn.execute(text("SELECT id FROM sedes WHERE dias_semana_base IS NULL")).all():
        g = conn.execute(text("SELECT id, dias_semana FROM grupos WHERE sede_id = :s AND tipo_ciclo = 'semanal' "
                              "ORDER BY id LIMIT 1"), {"s": sede_id}).first()
        if not g:
            continue
        conn.execute(text("UPDATE sedes SET dias_semana_base = :d WHERE id = :s"), {"d": g[1] or "0,1,2,3,4", "s": sede_id})
        for lunes, dias in conn.execute(text("SELECT lunes, dias FROM grupos_semanas WHERE grupo_id = :g"), {"g": g[0]}).all():
            existe = conn.execute(text("SELECT 1 FROM semanas_sede WHERE sede_id = :s AND lunes = :l"),
                                  {"s": sede_id, "l": lunes}).first()
            if not existe:
                conn.execute(text("INSERT INTO semanas_sede (sede_id, lunes, dias) VALUES (:s, :l, :d)"),
                             {"s": sede_id, "l": lunes, "d": dias})
    # Empleados sin jornada: la de su sede según su tipo (planta → jornada con ciclo de grupo)
    conn.execute(text(
        "UPDATE usuarios SET tipo_jornada_id = (SELECT j.id FROM tipos_jornada j WHERE j.sede_id = usuarios.sede_id "
        "AND j.usa_ciclo_grupo = (usuarios.rol = 'planta') ORDER BY j.id LIMIT 1) "
        "WHERE tipo_jornada_id IS NULL AND sede_id IS NOT NULL"))
    # Un administrador con sedes adicionales pasa a Gerencia GH (GH solo administra su sede)
    conn.execute(text("UPDATE usuarios SET rol = 'gerencia_gh' WHERE rol = 'admin' "
                      "AND id IN (SELECT usuario_id FROM admin_sedes)"))
    # Pasos de vacaciones: la columna se agregó sin llave foránea; en Postgres se borra en cascada con su solicitud
    if conn.dialect.name == "postgresql":
        existe = conn.execute(text("SELECT 1 FROM pg_constraint WHERE conname = 'solicitud_pasos_vacacion_id_fkey'")).first()
        if not existe:
            conn.execute(text("DELETE FROM solicitud_pasos WHERE vacacion_id IS NOT NULL AND vacacion_id NOT IN "
                              "(SELECT id FROM solicitudes_vacaciones)"))
            conn.execute(text("ALTER TABLE solicitud_pasos ADD CONSTRAINT solicitud_pasos_vacacion_id_fkey FOREIGN KEY "
                              "(vacacion_id) REFERENCES solicitudes_vacaciones(id) ON DELETE CASCADE"))
        # Tipo de usuario creado por GH: la columna se agregó sin llave foránea
        existe = conn.execute(text("SELECT 1 FROM pg_constraint WHERE conname = 'usuarios_tipo_usuario_id_fkey'")).first()
        if not existe:
            conn.execute(text("UPDATE usuarios SET tipo_usuario_id = NULL WHERE tipo_usuario_id IS NOT NULL AND "
                              "tipo_usuario_id NOT IN (SELECT id FROM tipos_usuario)"))
            conn.execute(text("ALTER TABLE usuarios ADD CONSTRAINT usuarios_tipo_usuario_id_fkey FOREIGN KEY "
                              "(tipo_usuario_id) REFERENCES tipos_usuario(id) ON DELETE SET NULL"))
    # Políticas de conversión por horas: una por tipo de empleado en cada sede. Operaciones queda como estaba
    # (activa si la sede usaba la equivalencia en horas); administrativo, en días (con 8 h por día da lo mismo)
    for sede_id, equivalencia in conn.execute(text("SELECT id, equivalencia_horas FROM sedes")).all():
        for tipo, activa in (("operaciones", bool(equivalencia)), ("administrativo", False)):
            existe = conn.execute(text("SELECT 1 FROM politicas_horas WHERE sede_id = :s AND tipo_empleado = :t"),
                                  {"s": sede_id, "t": tipo}).first()
            if not existe:
                conn.execute(text("INSERT INTO politicas_horas (sede_id, tipo_empleado, nombre, activa, horas_por_dia, "
                                  "por_horas, minimo_horas) VALUES (:s, :t, :n, :a, 8, :f, 1)"),
                             {"s": sede_id, "t": tipo, "n": NOMBRE_POLITICA_HORAS[tipo], "a": activa, "f": False})
    # TI dejó de ser un tipo de usuario: es la casilla "puede_ti" (vacaciones como oficinas)
    conn.execute(text("UPDATE usuarios SET rol = 'oficina', puede_ti = :si WHERE rol = 'ti'"), {"si": True})


NOMBRE_POLITICA_HORAS = {"operaciones": "Conversión por horas · Operaciones",
                         "administrativo": "Conversión por horas · Administrativo"}

# Jornadas iniciales de cada sede: (nombre, horas por día, bloque mínimo de días seguidos, ¿ciclo del grupo?)
JORNADAS_BASE = [("Oficina", 8, 6, False), ("Planta 12 h", 12, 4, True)]
