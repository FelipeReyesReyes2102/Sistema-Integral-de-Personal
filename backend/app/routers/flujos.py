"""Cadenas de aprobación de la sede activa (GH): las de cada proceso (se editan, no se desactivan ni se borran) y las
que se arman aquí y se asignan a cada tipo de permiso."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import flujos as fl
from ..database import get_db
from ..models import FlujoAprobacion, FlujoPaso, TipoPermisoSede, Usuario
from ..schemas import FlujoIn, FlujoOut, FlujoPasoOut
from ..security import ahora, require_permiso

require_config = require_permiso("configuracion.permisos")  # Configuración → Tipos de permiso y flujos
from ..sedes import Alcance, alcance

router = APIRouter(prefix="/api/flujos", tags=["flujos de aprobación"])


def _out(db: Session, f: FlujoAprobacion) -> FlujoOut:
    ligados = db.scalars(select(TipoPermisoSede).where(TipoPermisoSede.flujo_id == f.id, TipoPermisoSede.clave != fl.HOME_OFFICE)
                         .order_by(TipoPermisoSede.orden, TipoPermisoSede.nombre)).all()
    tipos = [t.nombre for t in ligados]
    pasos = [FlujoPasoOut(aprobador=p.aprobador, usuario_id=p.usuario_id, teams=p.teams, si_falta=p.si_falta,
                          etiqueta=fl.etiqueta(p.aprobador, p.usuario)) for p in f.pasos]
    return FlujoOut(id=f.id, nombre=f.nombre, activo=f.activo or bool(f.proceso), pasos=pasos, tipos=list(tipos), tipos_ids=[t.id for t in ligados],
                    resumen=" → ".join(p.etiqueta for p in pasos), proceso=f.proceso,
                    proceso_nombre=fl.PROCESOS.get(f.proceso), proceso_descripcion=fl.DESCRIPCION_PROCESO.get(f.proceso))


def _del_alcance(db: Session, fid: int, alc: Alcance) -> FlujoAprobacion:
    f = db.get(FlujoAprobacion, fid)
    if not f or not alc.permite(f.sede_id):
        raise HTTPException(404, "Flujo de aprobación no encontrado")
    return f


def _aplicar(db: Session, f: FlujoAprobacion, data: FlujoIn, sede_id: int):
    nombre = data.nombre.strip()
    otro = db.scalar(select(FlujoAprobacion.id).where(FlujoAprobacion.sede_id == sede_id,
                                                      FlujoAprobacion.nombre == nombre, FlujoAprobacion.id != f.id))
    if otro:
        raise HTTPException(409, "Ya existe un flujo con ese nombre en la sede.")
    for i, p in enumerate(data.pasos, 1):
        if p.aprobador == "gh_elegido" and f.proceso != "vacaciones_excepcion":
            raise HTTPException(422, f"Paso {i}: «GH que elige el empleado» solo existe en las excepciones de vacaciones.")
        if p.aprobador == "usuario":
            u = db.get(Usuario, p.usuario_id) if p.usuario_id else None
            if u is None or not u.activo or u.sede_id != sede_id:
                raise HTTPException(422, f"Paso {i}: elige una persona activa de la sede.")
    f.nombre, f.activo, f.actualizado = nombre, data.activo or bool(f.proceso), ahora()  # un proceso no se apaga
    f.pasos.clear()
    db.flush()
    if data.tipos_ids is not None and not f.proceso:  # tipos de permiso ligados a este flujo
        if f.id is None:
            db.flush()
        elegidos = set(data.tipos_ids)
        for t in db.scalars(select(TipoPermisoSede).where(TipoPermisoSede.sede_id == sede_id)):
            if t.clave == fl.HOME_OFFICE:
                continue  # home office sigue el flujo de su proceso
            if t.id in elegidos:
                t.flujo_id = f.id
            elif t.flujo_id == f.id:
                t.flujo_id = None
    for i, p in enumerate(data.pasos, 1):
        f.pasos.append(FlujoPaso(orden=i, aprobador=p.aprobador, teams=p.teams, si_falta=p.si_falta,
                                 usuario_id=p.usuario_id if p.aprobador == "usuario" else None))


@router.get("", response_model=list[FlujoOut])
def listar(db: Session = Depends(get_db), _=Depends(require_config), alc: Alcance = Depends(alcance)):
    fl.asegurar_procesos(db, alc.defecto)
    db.commit()
    lista = db.scalars(select(FlujoAprobacion).where(FlujoAprobacion.sede_id == alc.defecto)
                       .order_by(FlujoAprobacion.nombre)).all()
    orden = list(fl.PROCESOS)
    lista = sorted(lista, key=lambda f: (orden.index(f.proceso) if f.proceso in orden else len(orden), f.nombre.lower()))
    return [_out(db, f) for f in lista]


@router.get("/aprobadores")
def aprobadores(_=Depends(require_config)):
    """Tipos de aprobador que se pueden usar en un paso."""
    return [{"clave": k, "nombre": v} for k, v in fl.APROBADORES.items()]


@router.post("", response_model=FlujoOut, status_code=201)
def crear(data: FlujoIn, db: Session = Depends(get_db), _=Depends(require_config), alc: Alcance = Depends(alcance)):
    f = FlujoAprobacion(sede_id=alc.defecto)
    db.add(f)
    _aplicar(db, f, data, alc.defecto)
    db.commit()
    return _out(db, f)


@router.put("/{fid}", response_model=FlujoOut)
def editar(fid: int, data: FlujoIn, db: Session = Depends(get_db), _=Depends(require_config),
           alc: Alcance = Depends(alcance)):
    f = _del_alcance(db, fid, alc)
    _aplicar(db, f, data, f.sede_id)
    db.commit()
    return _out(db, f)


@router.delete("/{fid}", status_code=204)
def borrar(fid: int, db: Session = Depends(get_db), _=Depends(require_config), alc: Alcance = Depends(alcance)):
    f = _del_alcance(db, fid, alc)
    if f.proceso:
        raise HTTPException(400, f"Es el flujo del proceso «{fl.PROCESOS.get(f.proceso)}»: se puede editar, no borrar.")
    usados = _out(db, f).tipos
    if usados:
        raise HTTPException(400, f"El flujo lo usan estos tipos de permiso: {', '.join(usados)}. Cámbialos primero.")
    db.delete(f)
    db.commit()
