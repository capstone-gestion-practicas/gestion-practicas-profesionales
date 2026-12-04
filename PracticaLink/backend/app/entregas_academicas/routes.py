from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.academic_auth import require_academic_bearer
from app.core.config import settings
from app.core.permissions import require_roles
from app.core.security import get_current_user_id
from app.entregas_academicas.nombres_archivo import MAX_NOMBRE_CODIFICADO, decodificar_nombre
from app.entregas_academicas.database import PERFILES_SQL, get_entregas_db
from app.entregas_academicas.schemas import (
    Actividad, ActividadDetalle, CancelarActividad, CrearActividad, EntregaConfirmada,
    EstadoIntento, IniciarRevision, ModificarActividad, ProrrogarActividad,
    ResolverRevision, Revision, RevisionEsperada,
    EstadoActividad, ResumenActividad, VersionConfirmada, EventoAcademico, OperacionGestion, Pagina,
)
from app.entregas_academicas.service import EntregasAcademicas
from app.informes.formats import MAX_BYTES, from_mime, metadata
from app.informes.storage import Storage


class EntregasRoute(APIRoute):
    def get_route_handler(self):
        original = super().get_route_handler()
        async def handler(request: Request):
            try:
                allowed = {'listar': {'limit', 'offset', 'estado'}, 'versiones': {'limit', 'offset'},
                           'eventos': {'limit', 'offset'}, 'revisiones': {'limit', 'offset'}}.get(self.name, set())
                if set(request.query_params) - allowed:
                    raise HTTPException(400, 'Parámetros de consulta no admitidos')
                response = await original(request)
            except RequestValidationError:
                raise HTTPException(400, 'Datos de entrega académica inválidos', headers={'Cache-Control': 'no-store'}) from None
            except SQLAlchemyError:
                raise HTTPException(503, 'No fue posible verificar la sesión', headers={'Cache-Control': 'no-store'}) from None
            except StarletteHTTPException as error:
                error.headers = {**(error.headers or {}), 'Cache-Control': 'no-store'}
                raise
            response.headers['Cache-Control'] = 'no-store'
            return response
        return handler


router = APIRouter(prefix='/practicas/{id_practica}/entregas-academicas',
                   tags=['Entregas académicas individuales'], route_class=EntregasRoute,
                   dependencies=[Depends(require_academic_bearer)])
IdentificadorRuta = Annotated[int, Path(ge=1, le=9223372036854775807)]
Clave = Annotated[UUID, Header(alias='Idempotency-Key')]


def contexto_roles(*roles):
    verificar = require_roles(*roles)
    def contexto(actor: int = Depends(get_current_user_id), sesion: dict = Depends(verificar)):
        if (not isinstance(sesion, dict) or not isinstance(sesion.get('usuario'), dict)
                or type(sesion['usuario'].get('id_usuario')) is not int
                or sesion['usuario']['id_usuario'] != actor or actor <= 0):
            raise HTTPException(403, 'Sesión no disponible para esta operación')
        return sesion
    return contexto


lectura = contexto_roles('ESTUDIANTE', 'DOCENTE', 'GESTOR')
docente = contexto_roles('DOCENTE')
estudiante = contexto_roles('ESTUDIANTE')


def get_service(db=Depends(get_entregas_db)):
    return EntregasAcademicas(db, funciones=PERFILES_SQL[db.info['eai_sql_profile']].funciones)


def get_storage():
    bucket = settings.entregas_academicas_storage_bucket
    if not bucket or not bucket.strip() or bucket == settings.informe_storage_bucket:
        raise HTTPException(503, 'Storage de entregas académicas no configurado')
    return Storage(base_url=settings.entregas_academicas_storage_url or '',
                   key=settings.entregas_academicas_storage_key or '', bucket=bucket)


@router.post('', response_model=Actividad, status_code=201, dependencies=[Depends(docente)])
def crear(datos: CrearActividad, id_practica: IdentificadorRuta, key: Clave,
          actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.gestionar(id_practica, actor, key, 'CREAR', None, 0, datos.model_dump(mode='json'))


@router.get('/{id_actividad}', response_model=ActividadDetalle, dependencies=[Depends(lectura)])
def consultar(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
              actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.consultar(id_practica, actor, id_actividad)


@router.patch('/{id_actividad}', response_model=Actividad, dependencies=[Depends(docente)])
def configurar(datos: ModificarActividad, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
               key: Clave, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.gestionar(id_practica, actor, key, 'CONFIGURAR', id_actividad, datos.revision_esperada,
                             datos.model_dump(mode='json', exclude_unset=True, exclude={'revision_esperada'}))


@router.post('/{id_actividad}/publicacion', response_model=Actividad, dependencies=[Depends(docente)])
def publicar(datos: RevisionEsperada, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
             key: Clave, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.gestionar(id_practica, actor, key, 'PUBLICAR', id_actividad, datos.revision_esperada, {})


@router.post('/{id_actividad}/prorroga', response_model=Actividad, dependencies=[Depends(docente)])
def prorrogar(datos: ProrrogarActividad, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
              key: Clave, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.gestionar(id_practica, actor, key, 'PRORROGAR', id_actividad, datos.revision_esperada,
                             datos.model_dump(mode='json', exclude={'revision_esperada'}))


@router.post('/{id_actividad}/cancelacion', response_model=Actividad, dependencies=[Depends(docente)])
def cancelar(datos: CancelarActividad, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
             key: Clave, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.gestionar(id_practica, actor, key, 'CANCELAR', id_actividad, datos.revision_esperada,
                             datos.model_dump(mode='json', exclude={'revision_esperada'}))


@router.post('/{id_actividad}/entregas', response_model=EntregaConfirmada)
async def entregar(request: Request, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta, key: Clave,
                   version_esperada: Annotated[int, Header(ge=0, le=9223372036854775807)],
                   revision_configuracion: Annotated[int, Header(ge=1, le=9223372036854775807)],
                   nombre_archivo: Annotated[str, Header(min_length=1, max_length=MAX_NOMBRE_CODIFICADO,
                       description='Nombre NFC codificado en UTF-8 porcentual (encodeURIComponent); hasta 200 caracteres Unicode después de una decodificación')],
                   sesion: dict = Depends(estudiante), actor: int = Depends(get_current_user_id),
                   service=Depends(get_service), storage=Depends(get_storage)):
    perfil = sesion.get('perfil')
    id_estudiante = perfil.get('id_estudiante') if isinstance(perfil, dict) else None
    if type(id_estudiante) is not int:
        raise HTTPException(403, 'Perfil de estudiante no disponible')
    await run_in_threadpool(service.propietario, id_practica, actor, id_actividad, id_estudiante)
    formato = from_mime(request.headers.get('content-type', '').split(';')[0].strip().lower())
    if len(request.headers.getlist('nombre-archivo')) != 1:
        raise HTTPException(422, 'Debe enviarse una única cabecera Nombre-Archivo')
    name = decodificar_nombre(nombre_archivo, formato)
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, 'El máximo permitido es 10 MiB')
        data.extend(chunk)
    return await run_in_threadpool(service.entregar, id_practica, actor, id_actividad, key,
                                   version_esperada, revision_configuracion, name, bytes(data), formato, storage)


@router.get('/{id_actividad}/entregas/{intento}', response_model=EstadoIntento, dependencies=[Depends(estudiante)])
def recuperar(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta, intento: UUID,
              actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.intento(id_practica, actor, id_actividad, intento)


@router.get('/{id_actividad}/versiones/{version}/archivo', dependencies=[Depends(lectura)])
def descargar(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta, version: IdentificadorRuta,
              actor: int = Depends(get_current_user_id), service=Depends(get_service), storage=Depends(get_storage)):
    result = service.descargar(id_practica, actor, id_actividad, version, storage)
    mime, extension = metadata(result.formato, result.mime_type)
    return Response(result.data, media_type=mime, headers={'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                    'Content-Disposition': f'attachment; filename="entrega-academica-v{version}{extension}"'})


@router.post('/{id_actividad}/revisiones/inicio', response_model=Revision, dependencies=[Depends(docente)])
def iniciar(datos: IniciarRevision, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
            key: Clave, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.iniciar(id_practica, actor, id_actividad, key, datos)


@router.post('/{id_actividad}/revisiones/{revision}/resolucion', response_model=Revision, dependencies=[Depends(docente)])
def resolver(datos: ResolverRevision, id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
             revision: UUID, key: Clave, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.resolver(id_practica, actor, id_actividad, key, revision, datos)


LimitePagina = Annotated[int, Query(ge=1, le=100)]
OffsetPagina = Annotated[int, Query(ge=0, le=9223372036854775807)]


@router.get('', response_model=Pagina[ResumenActividad], dependencies=[Depends(lectura)])
def listar(id_practica: IdentificadorRuta, limit: LimitePagina = 20, offset: OffsetPagina = 0,
           estado: EstadoActividad | None = None, actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.listar(id_practica, actor, limit, offset, estado)


@router.get('/{id_actividad}/versiones', response_model=Pagina[VersionConfirmada], dependencies=[Depends(lectura)])
def versiones(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
              limit: LimitePagina = 20, offset: OffsetPagina = 0,
              actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.versiones(id_practica, actor, id_actividad, limit, offset)


@router.get('/{id_actividad}/revisiones', response_model=Pagina[Revision], dependencies=[Depends(lectura)])
def revisiones(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
               limit: LimitePagina = 20, offset: OffsetPagina = 0,
               actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.revisiones(id_practica, actor, id_actividad, limit, offset)


@router.get('/{id_actividad}/eventos', response_model=Pagina[EventoAcademico], dependencies=[Depends(lectura)])
def eventos(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta,
            limit: LimitePagina = 20, offset: OffsetPagina = 0,
            actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.eventos(id_practica, actor, id_actividad, limit, offset)


@router.get('/{id_actividad}/operaciones/{clave}', response_model=OperacionGestion, dependencies=[Depends(docente)])
def operacion(id_practica: IdentificadorRuta, id_actividad: IdentificadorRuta, clave: UUID,
              actor: int = Depends(get_current_user_id), service=Depends(get_service)):
    return service.operacion(id_practica, actor, id_actividad, clave)
