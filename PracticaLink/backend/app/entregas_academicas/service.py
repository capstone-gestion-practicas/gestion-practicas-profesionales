import hashlib
import json
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import text

from app.core.sql_errors import sql_http_error
from app.informes.formats import MAX_BYTES, Download, check_name, metadata, validate
from app.entregas_academicas.schemas import (
    Actividad, ActividadDetalle, EntregaConfirmada, EstadoIntento, ReservaInterna, Revision,
    ResumenActividad, VersionConfirmada, EventoAcademico, OperacionGestion, Pagina,
)

_SIGNATURES = {
    'listar_actividades': '(:p,:a,:lim,:despl,:filtro)',
    'versiones_confirmadas': '(:p,:a,:i,:lim,:despl)',
    'historial_revisiones': '(:p,:a,:i,:lim,:despl)',
    'listar_eventos': '(:p,:a,:i,:lim,:despl)',
    'recuperar_gestion': '(:p,:a,:i,CAST(:k AS uuid))',
    'gestionar': '(:p,:a,CAST(:k AS uuid),:op,:i,:v,CAST(:d AS jsonb))',
    'consultar': '(:p,:a,:i)', 'archivo': '(:p,:a,:i,:v)',
    'intento': '(:p,:a,:i,CAST(:k AS uuid))',
    'reservar': '(:p,:a,:i,CAST(:k AS uuid),:v,:c,:h,:n,:b,:f)',
    'confirmar': '(:p,:a,:i,CAST(:k AS uuid))',
    'cancelar_reserva': '(:p,:a,:i,CAST(:k AS uuid))',
    'iniciar_revision': '(:p,:a,:i,CAST(:k AS uuid),CAST(:ent AS uuid),:d,:v)',
    'resolver_revision': '(:p,:a,:i,CAST(:k AS uuid),CAST(:rev AS uuid),:res,:obs)',
}


class EntregasAcademicas:
    def __init__(self, db, *, funciones=None):
        self.db = db
        self._funciones = frozenset(_SIGNATURES) if funciones is None else funciones

    def _call(self, name, params, convert):
        if name not in self._funciones:
            raise HTTPException(503, 'La operación no está disponible en el perfil SQL EAI configurado')
        try:
            raw = self.db.execute(text('SELECT entregas_academicas_privadas.' + name + _SIGNATURES[name]), params).scalar_one()
            result = convert(raw)
            self.db.commit()
            return result
        except Exception as error:
            try:
                self.db.rollback()
            except Exception:
                pass
            raise sql_http_error(error, 'No se pudo confirmar la operación de entregas académicas; consulta su estado antes de reenviar.') from None

    @staticmethod
    def _scope(actividad, p, i=None):
        if actividad.id_practica != p or (i is not None and actividad.id_actividad != i):
            raise ValueError('Actividad de otra práctica')
        return actividad

    def gestionar(self, p, a, key, op, i, expected, datos):
        def convert(raw):
            actividad = self._scope(Actividad.model_validate(raw), p, i)
            if actividad.revision_config != expected + 1:
                raise ValueError('Revisión de configuración incoherente')
            if op == 'CREAR' and raw.get('creada_por') != a:
                raise ValueError('Identidad de creación incoherente')
            return actividad
        return self._call('gestionar', {'p': p, 'a': a, 'k': str(key), 'op': op, 'i': i, 'v': expected,
                                       'd': json.dumps(datos)}, convert)

    def consultar(self, p, a, i):
        def convert(raw):
            result = ActividadDetalle.model_validate(raw)
            self._scope(result.actividad, p, i)
            return result
        return self._call('consultar', {'p': p, 'a': a, 'i': i}, convert)

    def propietario(self, p, a, i, estudiante):
        # El perfil viene del contexto autenticado, nunca del payload/cabeceras.
        result = self.consultar(p, a, i)
        if estudiante is None or result.actividad.id_estudiante != estudiante:
            raise HTTPException(403, 'Solo el estudiante propietario puede entregar')
        return result

    @staticmethod
    def _reserva(raw, p, a, i, key, expected=None, config=None):
        result = ReservaInterna.model_validate(raw)
        mime, extension = metadata(result.formato)
        if (result.id_actor != a or result.id_actividad != i or str(result.id_entrega) != str(key)
                or result.objeto != f'practicas/{p}/academicas/{i}/{key}{extension}'
                or (expected is not None and result.version_esperada != expected)
                or (config is not None and result.revision_config != config)):
            raise ValueError('Reserva incoherente')
        return result

    def intento(self, p, a, i, key):
        def convert(raw):
            if raw.get('id_actor') != a or raw.get('id_actividad') != i or str(raw.get('id_entrega')) != str(key):
                raise ValueError('Intento ajeno')
            result = dict(raw)
            result['entrega'] = EntregaConfirmada.model_validate(raw) if raw['estado'] == 'CONFIRMADA' else None
            return EstadoIntento.model_validate(result)
        return self._call('intento', {'p': p, 'a': a, 'i': i, 'k': str(key)}, convert)

    def entregar(self, p, a, i, key, expected, config, name, data, formato, storage):
        if not data:
            raise HTTPException(422, 'Selecciona un PDF o DOCX no vacío')
        if len(data) > MAX_BYTES:
            raise HTTPException(413, 'El máximo permitido es 10 MiB')
        check_name(name, formato)
        digest = hashlib.sha256(data).hexdigest()
        params = {'p': p, 'a': a, 'i': i, 'k': str(key)}
        def reserved(raw):
            result = self._reserva(raw, p, a, i, key, expected, config)
            if result.sha256 != digest or result.nombre != name or result.tamano != len(data) or result.formato != formato:
                raise ValueError('Contenido de reserva incoherente')
            return result
        reservation = self._call('reservar', {**params, 'v': expected, 'c': config, 'h': digest,
                                              'n': name, 'b': len(data), 'f': formato}, reserved)
        if reservation.estado == 'CONFIRMADA':
            return EntregaConfirmada.model_validate(reservation.model_dump())
        if reservation.estado != 'RESERVADA':
            raise HTTPException(409, 'La reserva no permite una entrega')
        try:
            validated = validate(data, formato)
        except HTTPException as error:
            if error.status_code == 422:
                # Error definitivo de archivo: no borrar objetos ni compensar commit ambiguo.
                self._call('cancelar_reserva', params, lambda raw: raw)
            raise
        except Exception:
            raise HTTPException(503, 'El validador del documento no está disponible; conserva la clave del intento') from None
        if validated != digest:
            raise HTTPException(503, 'No se pudo verificar el documento')
        mime, _ = metadata(formato)
        try:
            storage.put(reservation.objeto, data, digest, mime)
            # Transporte verifica; repetir aqui asegura el contrato de cualquier adaptador.
            content = storage.read(reservation.objeto)
            if len(content) != len(data) or hashlib.sha256(content).hexdigest() != digest:
                raise HTTPException(503, 'No se pudo verificar el archivo almacenado')
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(503, 'No se pudo almacenar el documento; recupera el intento con su misma clave') from None
        def confirmed(raw):
            result = reserved(raw)
            if result.estado != 'CONFIRMADA':
                raise ValueError('Entrega no confirmada')
            return EntregaConfirmada.model_validate(result.model_dump())
        return self._call('confirmar', params, confirmed)

    def iniciar(self, p, a, i, key, datos):
        def convert(raw):
            result = Revision.model_validate(raw)
            if (result.id_actividad != i or result.id_docente != a or str(result.id_revision) != str(key)
                    or result.id_entrega != datos.id_entrega or result.id_documento != datos.id_documento or result.version != datos.version):
                raise ValueError('Inicio incoherente')
            return result
        return self._call('iniciar_revision', {'p': p, 'a': a, 'i': i, 'k': str(key), 'ent': str(datos.id_entrega),
                                              'd': datos.id_documento, 'v': datos.version}, convert)

    def resolver(self, p, a, i, key, revision, datos):
        def convert(raw):
            result = Revision.model_validate(raw)
            if (result.id_actividad != i or result.id_docente != a or str(result.id_revision) != str(revision)
                    or str(raw.get('id_resolucion')) != str(key)
                    or result.estado != 'RESUELTA' or result.resultado != datos.resultado or result.observaciones != datos.observaciones):
                raise ValueError('Resolución incoherente')
            return result
        return self._call('resolver_revision', {'p': p, 'a': a, 'i': i, 'k': str(key), 'rev': str(revision),
                                               'res': datos.resultado, 'obs': datos.observaciones}, convert)

    def descargar(self, p, a, i, version, storage):
        params = {'p': p, 'a': a, 'i': i, 'v': version}
        def convert(raw):
            item = self._reserva(raw, p, raw.get('id_actor'), i, raw.get('id_entrega'))
            if item.estado != 'CONFIRMADA' or item.version != version:
                raise ValueError('Versión no confirmada')
            return item
        item = self._call('archivo', params, convert)
        mime, _ = metadata(item.formato)
        try:
            storage.verify(mime)
            data = storage.read(item.objeto)
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(503, 'No se pudo descargar el documento') from None
        if len(data) != item.tamano or hashlib.sha256(data).hexdigest() != item.sha256:
            raise HTTPException(503, 'No se pudo verificar la integridad del documento')
        current = self._call('archivo', params, convert)
        if current != item:
            raise HTTPException(409, 'El documento o su autorización cambió; vuelve a consultar')
        return Download(data, item.formato, mime)

    def _pagina(self, name, p, a, i, limit, offset, item_model, filtro=None):
        params = {'p': p, 'a': a, 'lim': limit, 'despl': offset}
        if i is not None:
            params['i'] = i
        if name == 'listar_actividades':
            params['filtro'] = filtro
        def convert(raw):
            result = Pagina[item_model].model_validate(raw)
            if result.limit != limit or result.offset != offset:
                raise ValueError('Paginación incoherente')
            ids = []
            for item in result.items:
                if name == 'listar_actividades':
                    if item.id_practica != p or (filtro is not None and item.estado != filtro):
                        raise ValueError('Resultado ajeno al filtro/práctica')
                    ids.append(item.id_actividad)
                else:
                    if item.id_actividad != i:
                        raise ValueError('Resultado ajeno a actividad')
                    ids.append(getattr(item, {'versiones_confirmadas': 'version',
                                             'historial_revisiones': 'id_revision',
                                             'listar_eventos': 'id_evento'}[name]))
                    if isinstance(item, EventoAcademico) and item.configuracion:
                        for ac in (item.configuracion.antes, item.configuracion.despues):
                            if ac and ac.id_practica != p:
                                raise ValueError('Evento de otra práctica')
            if len(ids) != len(set(ids)):
                raise ValueError('Página con duplicados')
            keys = ([ (x.apertura, x.id_actividad) for x in result.items ] if name == 'listar_actividades'
                    else [ (x.inicio, x.id_revision) for x in result.items ] if name == 'historial_revisiones'
                    else ids)
            if keys != sorted(keys, reverse=name != 'listar_actividades'):
                raise ValueError('Orden de página incoherente')
            return result
        return self._call(name, params, convert)

    def listar(self, p, a, limit, offset, estado=None):
        return self._pagina('listar_actividades', p, a, None, limit, offset, ResumenActividad, estado)

    def versiones(self, p, a, i, limit, offset):
        return self._pagina('versiones_confirmadas', p, a, i, limit, offset, VersionConfirmada)

    def revisiones(self, p, a, i, limit, offset):
        return self._pagina('historial_revisiones', p, a, i, limit, offset, Revision)

    def eventos(self, p, a, i, limit, offset):
        return self._pagina('listar_eventos', p, a, i, limit, offset, EventoAcademico)

    def operacion(self, p, a, i, key):
        def convert(raw):
            result = OperacionGestion.model_validate(raw)
            self._scope(result.resultado, p, i)
            return result
        return self._call('recuperar_gestion', {'p': p, 'a': a, 'i': i, 'k': str(key)}, convert)
