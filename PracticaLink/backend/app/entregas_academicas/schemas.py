from datetime import datetime
import re
from typing import Annotated, Generic, Literal, TypeVar
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

Id = Annotated[int, Field(strict=True, ge=1, le=9223372036854775807)]
Version = Annotated[int, Field(strict=True, ge=0, le=9223372036854775807)]
Titulo = Annotated[str, Field(strict=True, min_length=1, max_length=150)]
Texto = Annotated[str, Field(strict=True, min_length=1, max_length=2000)]
EstadoActividad = Literal['BORRADOR', 'PUBLICADA', 'CANCELADA']
Formato = Literal['PDF', 'DOCX']


class Solicitud(BaseModel):
    model_config = ConfigDict(extra='forbid')

    @field_validator('apertura', 'plazo', mode='before', check_fields=False)
    @classmethod
    def instante_explicito(cls, value):
        if isinstance(value, datetime):
            return value
        if not isinstance(value, str) or not re.search(r'(Z|[+-][0-9]{2}:[0-9]{2})$', value):
            raise ValueError('Fecha ISO 8601 con offset obligatorio')
        return value

    @field_validator('titulo', 'instrucciones', 'motivo', check_fields=False)
    @classmethod
    def contenido(cls, value):
        if value is None or '\x00' in value or not value.strip():
            raise ValueError('Texto sin contenido o no permitido')
        return value.strip()


class CrearActividad(Solicitud):
    titulo: Titulo
    instrucciones: Texto
    apertura: AwareDatetime
    plazo: AwareDatetime

    @model_validator(mode='after')
    def fechas(self):
        if self.apertura >= self.plazo:
            raise ValueError('La apertura debe ser anterior al plazo')
        return self


class RevisionEsperada(Solicitud):
    revision_esperada: Id


class ModificarActividad(RevisionEsperada):
    titulo: Titulo | None = None
    instrucciones: Texto | None = None
    apertura: AwareDatetime | None = None
    plazo: AwareDatetime | None = None

    @model_validator(mode='after')
    def cambios(self):
        changed = self.model_fields_set - {'revision_esperada'}
        if not changed or any(getattr(self, name) is None for name in changed):
            raise ValueError('Cambios vacíos o nulos')
        if self.apertura and self.plazo and self.apertura >= self.plazo:
            raise ValueError('Fechas incompatibles')
        return self


class ProrrogarActividad(RevisionEsperada):
    plazo: AwareDatetime
    motivo: Texto


class CancelarActividad(RevisionEsperada):
    motivo: Texto


class IniciarRevision(Solicitud):
    id_entrega: UUID
    id_documento: Id
    version: Id


class ResolverRevision(Solicitud):
    resultado: Literal['APROBADO', 'CON_OBSERVACIONES']
    observaciones: Annotated[str, Field(strict=True, max_length=2000)] | None = None

    @field_validator('observaciones')
    @classmethod
    def normalizar(cls, value):
        if value is not None and '\x00' in value:
            raise ValueError('Texto no permitido')
        return value.strip() or None if value is not None else None

    @model_validator(mode='after')
    def observacion_requerida(self):
        if self.resultado == 'CON_OBSERVACIONES' and not self.observaciones:
            raise ValueError('Observaciones obligatorias')
        return self


class Respuesta(BaseModel):
    # Whitelist de salida: no serializar secretos SQL/Storage ni JSON arbitrario.
    model_config = ConfigDict(extra='ignore')


class Actividad(Respuesta):
    id_actividad: Id
    id_practica: Id
    id_estudiante: Id
    titulo: Titulo
    instrucciones: Texto
    apertura: AwareDatetime
    plazo: AwareDatetime
    estado: EstadoActividad
    revision_config: Id
    creada: AwareDatetime
    modificada: AwareDatetime

    @model_validator(mode='after')
    def coherencia(self):
        if self.apertura >= self.plazo or self.modificada < self.creada:
            raise ValueError('Programación incoherente')
        return self


class EntregaConfirmada(Respuesta):
    id_entrega: UUID
    id_actividad: Id
    id_documento: Id
    version: Id
    revision_config: Id
    formato: Formato
    nombre: str
    tamano: Annotated[int, Field(strict=True, ge=1, le=10485760)]
    confirmada: AwareDatetime
    estado: Literal['CONFIRMADA']


class EstadoIntento(Respuesta):
    id_entrega: UUID
    id_actividad: Id
    estado: Literal['RESERVADA', 'CONFIRMADA', 'CANCELADA']
    vence: AwareDatetime
    confirmada: AwareDatetime | None
    entrega: EntregaConfirmada | None = None

    @model_validator(mode='after')
    def coherencia(self):
        if ((self.estado == 'CONFIRMADA') != (self.entrega is not None and self.confirmada is not None)
                or (self.estado != 'CONFIRMADA' and self.confirmada is not None)):
            raise ValueError('Intento incoherente')
        return self


class Revision(Respuesta):
    id_revision: UUID
    id_actividad: Id
    id_entrega: UUID
    id_documento: Id
    version: Id
    id_docente: Id
    estado: Literal['EN_CURSO', 'RESUELTA', 'INTERRUMPIDA']
    resultado: Literal['APROBADO', 'CON_OBSERVACIONES'] | None
    observaciones: str | None
    motivo: str | None
    inicio: AwareDatetime
    termino: AwareDatetime | None

    @model_validator(mode='after')
    def coherencia(self):
        if self.estado == 'EN_CURSO' and any(v is not None for v in (self.resultado, self.observaciones, self.motivo, self.termino)):
            raise ValueError('Revisión activa incoherente')
        if self.estado == 'RESUELTA' and (self.resultado is None or self.termino is None or self.motivo is not None
                or (self.resultado == 'CON_OBSERVACIONES' and not (self.observaciones or '').strip())):
            raise ValueError('Resolución incoherente')
        if self.estado == 'INTERRUMPIDA' and (self.resultado is not None or self.observaciones is not None or self.termino is None or not (self.motivo or '').strip()):
            raise ValueError('Interrupción incoherente')
        if self.termino and self.termino < self.inicio:
            raise ValueError('Fechas incoherentes')
        return self


class ActividadDetalle(Respuesta):
    actividad: Actividad
    entrega_vigente: EntregaConfirmada | None
    revision_activa: Revision | None
    resultado_vigente: Revision | None

    @model_validator(mode='after')
    def referencias(self):
        entrega = self.entrega_vigente
        if entrega and entrega.id_actividad != self.actividad.id_actividad:
            raise ValueError('Entrega de otra actividad')
        for revision in (self.revision_activa, self.resultado_vigente):
            if revision and (not entrega or revision.id_actividad != self.actividad.id_actividad
                    or revision.id_entrega != entrega.id_entrega or revision.id_documento != entrega.id_documento
                    or revision.version != entrega.version):
                raise ValueError('Revisión de otra versión')
        if self.revision_activa and self.revision_activa.estado != 'EN_CURSO':
            raise ValueError('Revisión no activa')
        if self.resultado_vigente and self.resultado_vigente.estado != 'RESUELTA':
            raise ValueError('Resultado no resuelto')
        if self.revision_activa and self.resultado_vigente:
            raise ValueError('Dos revisiones vigentes')
        return self


class ReservaInterna(Respuesta):
    id_entrega: UUID
    id_actividad: Id
    id_actor: Id
    version_esperada: Version
    revision_config: Id
    formato: Formato
    nombre: str
    tamano: Annotated[int, Field(strict=True, ge=1, le=10485760)]
    sha256: Annotated[str, Field(pattern=r'^[0-9a-f]{64}$')]
    objeto: str
    estado: Literal['RESERVADA', 'CONFIRMADA', 'CANCELADA']
    creada: AwareDatetime
    vence: AwareDatetime
    id_documento: Id | None
    version: Id | None
    confirmada: AwareDatetime | None

    @model_validator(mode='after')
    def coherencia(self):
        if self.estado == 'CONFIRMADA':
            if self.id_documento is None or self.version != self.version_esperada + 1 or self.confirmada is None:
                raise ValueError('Confirmación incoherente')
        elif any(v is not None for v in (self.id_documento, self.version, self.confirmada)):
            raise ValueError('Reserva incoherente')
        return self


class ResumenActividad(Respuesta):
    id_actividad: Id
    id_practica: Id
    id_estudiante: Id
    titulo: Titulo
    apertura: AwareDatetime
    plazo: AwareDatetime
    estado: EstadoActividad
    revision_config: Id
    creada: AwareDatetime
    modificada: AwareDatetime
    entrega_vigente: EntregaConfirmada | None
    revision_activa: Revision | None
    resultado_vigente: Revision | None

    @model_validator(mode='after')
    def coherencia(self):
        if self.apertura >= self.plazo or self.modificada < self.creada:
            raise ValueError('Programación incoherente')
        entrega = self.entrega_vigente
        if entrega and entrega.id_actividad != self.id_actividad:
            raise ValueError('Entrega ajena')
        for revision in (self.revision_activa, self.resultado_vigente):
            if revision and (not entrega or revision.id_actividad != self.id_actividad
                    or revision.id_entrega != entrega.id_entrega or revision.id_documento != entrega.id_documento
                    or revision.version != entrega.version):
                raise ValueError('Revisión ajena')
        if ((self.revision_activa and self.revision_activa.estado != 'EN_CURSO')
                or (self.resultado_vigente and self.resultado_vigente.estado != 'RESUELTA')
                or (self.revision_activa and self.resultado_vigente)):
            raise ValueError('Resumen académico incoherente')
        return self


class VersionConfirmada(EntregaConfirmada):
    revision: Revision | None

    @model_validator(mode='after')
    def vinculo(self):
        r = self.revision
        if r and (r.id_actividad != self.id_actividad or r.id_entrega != self.id_entrega
                  or r.id_documento != self.id_documento or r.version != self.version):
            raise ValueError('Revisión ajena a versión')
        return self


class CambioConfiguracion(Respuesta):
    antes: Actividad | None
    despues: Actividad


class EventoAcademico(Respuesta):
    id_evento: Id
    id_actividad: Id
    id_entrega: UUID | None
    id_revision: UUID | None
    id_actor: Id | None
    origen: Literal['USUARIO', 'SISTEMA']
    tipo: Literal['CREADA', 'CONFIGURACION_CAMBIADA', 'PUBLICADA', 'PRORROGADA', 'CANCELADA',
                  'ENTREGA_RESERVADA', 'ENTREGA_CANCELADA', 'ENTREGA_CONFIRMADA',
                  'REVISION_INICIADA', 'REVISION_RESUELTA', 'REVISION_INTERRUMPIDA']
    fecha: AwareDatetime
    motivo: str | None
    revision_config: Id | None
    configuracion: CambioConfiguracion | None

    @model_validator(mode='after')
    def referencias(self):
        if (self.origen == 'SISTEMA') != (self.id_actor is None):
            raise ValueError('Actor de evento incoherente')
        if (self.revision_config is None) != (self.configuracion is None):
            raise ValueError('Configuración de evento incoherente')
        if self.configuracion:
            for ac in (self.configuracion.antes, self.configuracion.despues):
                if ac and ac.id_actividad != self.id_actividad:
                    raise ValueError('Configuración ajena')
            if self.configuracion.despues.revision_config != self.revision_config:
                raise ValueError('Revisión de configuración incoherente')
        return self


class OperacionGestion(Respuesta):
    operacion: Literal['CREAR', 'CONFIGURAR', 'PUBLICAR', 'PRORROGAR', 'CANCELAR']
    id_actividad: Id
    revision_config: Id
    resultado: Actividad

    @model_validator(mode='after')
    def referencias(self):
        if self.id_actividad != self.resultado.id_actividad or self.revision_config != self.resultado.revision_config:
            raise ValueError('Resultado de gestión incoherente')
        return self


# Generico solo para el envelope HTTP; no agrega abstracciones de persistencia.
ItemPagina = TypeVar('ItemPagina')


class Pagina(Respuesta, Generic[ItemPagina]):
    items: list[ItemPagina]
    limit: Annotated[int, Field(strict=True, ge=1, le=100)]
    offset: Version
    hay_mas: bool = Field(strict=True)

    @model_validator(mode='after')
    def limites(self):
        if len(self.items) > self.limit or (self.hay_mas and len(self.items) != self.limit):
            raise ValueError('Página incoherente')
        return self
