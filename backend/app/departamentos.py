"""Catálogo de departamentos de O-tek. Se guarda en la base (tabla `departamentos`) y se edita en
Configuración → Departamentos; la primera vez se llena con el catálogo inicial."""
import unicodedata

# Catálogo inicial: con él se llena la tabla cuando está vacía
DEPARTAMENTOS = [
    "AMP", "APT", "Calidad", "Comercial", "Compras", "Finanzas", "Gerencia", "GH", "Ingeniería",
    "Logística", "Producción", "Proyectos", "SGC", "Sistemas",
]

# Nombres anteriores (o de Microsoft) y el departamento que les corresponde (si sigue en el catálogo)
EQUIVALENCIAS = {
    "cadena de suministro": "Logística", "cadena de suministros": "Logística", "cadena suministro": "Logística",
    "operaciones": "Producción",
    "it": "Sistemas", "ti": "Sistemas",
    "gestion humana": "GH", "recursos humanos": "GH", "rh": "GH",
    "contabilidad": "Finanzas",
}

# Cómo se escribe un nombre que llega sin acentos (p. ej. de un área capturada a mano)
ORTOGRAFIA = {"tuberias": "Tuberías", "logistica": "Logística", "ingenieria": "Ingeniería", "produccion": "Producción"}

_cache: list[tuple[str, bool]] | None = None  # (nombre, activo) de la tabla; se invalida al editar el catálogo


def clave(texto: str) -> str:
    """Para comparar nombres: sin mayúsculas, acentos ni espacios repetidos."""
    sin_acentos = unicodedata.normalize("NFD", texto).encode("ascii", "ignore").decode()
    return " ".join(sin_acentos.lower().split())


def invalidar():
    global _cache
    _cache = None


def sembrar(db) -> None:
    """Llena la tabla con el catálogo inicial si está vacía (idempotente)."""
    from sqlalchemy import func, select
    from .models import Departamento
    if not db.scalar(select(func.count()).select_from(Departamento)):
        db.add_all(Departamento(nombre=n) for n in DEPARTAMENTOS)
        db.commit()
        invalidar()


def _filas() -> list[tuple[str, bool]]:
    global _cache
    if _cache is None:
        try:
            from sqlalchemy import select
            from .database import SessionLocal
            from .models import Departamento
            with SessionLocal() as db:
                sembrar(db)
                _cache = [(d.nombre, d.activo) for d in db.scalars(select(Departamento))]
        except Exception:  # tabla aún sin crear (p. ej. antes de migrar): catálogo inicial
            return [(n, True) for n in DEPARTAMENTOS]
        _cache.sort(key=lambda f: clave(f[0]))
    return _cache


def catalogo(solo_activos: bool = True) -> list[str]:
    """Nombres del catálogo en orden alfabético; los desactivados ya no se ofrecen en los formularios."""
    return [n for n, activo in _filas() if activo or not solo_activos]


def asegurar(db, texto: str) -> str:
    """Departamento del catálogo que corresponde al nombre (p. ej. el de un área de un grupo); si no existe, lo
    agrega al catálogo. Las áreas y los departamentos son el mismo catálogo. No hace commit."""
    from sqlalchemy import select
    from .models import Departamento
    sembrar(db)
    nombres = [d.nombre for d in db.scalars(select(Departamento))]
    existente = normalizar(texto, nombres)
    if existente:
        return existente
    limpio = " ".join(texto.split())
    limpio = ORTOGRAFIA.get(clave(limpio), limpio)
    db.add(Departamento(nombre=limpio, activo=True))
    db.flush()
    invalidar()
    return limpio


def normalizar(texto: str | None, nombres: list[str] | None = None) -> str | None:
    """Departamento del catálogo que corresponde al texto (sin importar mayúsculas ni acentos), o None.
    Acepta también los desactivados: los empleados que ya lo tienen se pueden seguir editando."""
    if not texto or not texto.strip():
        return None
    nombres = catalogo(solo_activos=False) if nombres is None else nombres
    por_clave = {clave(n): n for n in nombres}
    k = clave(texto)
    if k in por_clave:
        return por_clave[k]
    eq = EQUIVALENCIAS.get(k)
    return eq if eq in nombres else None
