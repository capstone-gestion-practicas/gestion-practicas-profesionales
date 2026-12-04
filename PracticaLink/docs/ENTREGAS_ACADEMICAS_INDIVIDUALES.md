# Entregas Académicas Individuales — especificación técnica

Estado: diseño propuesto; no implementado ni desplegado. Fecha: 2026-12-02.
Preparado en `feature/entregas-academicas-individuales`. La inspección del
repositorio no acredita el esquema ni las políticas de Supabase desplegadas.

## 1. Alcance y reglas aprobadas

Una actividad pertenece a una sola práctica y a su estudiante. Solo el Docente
activo actualmente asignado programa y revisa, con práctica `EN_CURSO`. El
Estudiante propietario entrega PDF/DOCX de hasta 10 MiB. Tras observaciones puede
reenviar dentro del plazo; vencido este, necesita prórroga docente con motivo.
Una actividad aprobada queda cerrada; nuevas exigencias requieren otra actividad.
Las instrucciones se versionan y auditan, sin efectos retroactivos.

El Gestor responsable consulta, sin aprobar. `FINALIZADA` bloquea escrituras
académicas de usuarios, conservando consultas autorizadas. Ninguna actividad de
seguimiento bloquea el cierre. InformeFinal permanece separado y es el único
requisito documental obligatorio; siguen vigentes los demás requisitos de cierre.
No se incluyen entregas colectivas ni habilitación anticipada del informe final.

Los estados, campos, endpoints y límites nuevos de este documento son propuestas
de contrato. Las políticas adicionales pendientes se enumeran en la sección 13.

## 2. Base existente y dependencias

| Existente en el repositorio | Reutilización y límite |
| --- | --- |
| [Rutas de informes](../backend/app/informes/routes.py) | Binario HTTP, cabeceras de idempotencia/versión y descarga. Sus URLs no cambian |
| [Formatos y validadores](../backend/app/informes/formats.py) | PDF/DOCX Transitional, 10 MiB, validación estructural y capacidad acotada; no equivalen a antivirus |
| [Storage](../backend/app/informes/storage.py) | Transporte privado, sin upsert, verificación de bytes/hash. No reutilizar autorización específica de informe |
| [Servicio de informes](../backend/app/informes/service.py) | Patrón de reserva, confirmación y recuperación. Hoy valida contenido antes de reservar |
| [Evaluación](../backend/app/evaluaciones/schemas.py) | Resultados, observaciones, versiones y coherencia. No registrar seguimientos en `evaluacion_informe` |
| [Ejecutor académico](../backend/app/informes/database.py) | Modelo fail-closed con ACL estrictas; no agregarle membresías o funciones informalmente |
| [Notificaciones](../backend/app/schemas/notificacion.py) | Persistencia y bandeja; hoy la referencia pública llega a práctica, no actividad |
| [Seguimientos actuales](../backend/app/seguimientos/routes.py) | Registros de contacto del Gestor/Administrador; no se transforman en entregas |

SQL de referencia:

- [S4.2](../supabase/migrations/20261108100000_s42_informe_final.sql): informe y reservas.
- [S4.3](../supabase/migrations/20261109100000_s43_evaluacion_academica.sql): evaluación, eventos, bloqueo por práctica y barreras de cierre.
- [Formatos](../supabase/migrations/20261110100000_informes_pdf_docx.sql): PDF/DOCX y autorización de entrega final.
- [S4.5](../supabase/migrations/20261112100000_s45_notificaciones_ciclo.sql): cierre y avisos del ciclo.

Las dependencias nuevas van hacia práctica, identidad, asignación, documento y
notificación. El cálculo de cierre no depende del nuevo dominio. No se modifican
`GET /auth/context`, sus permisos ni las estructuras de AuthStore por esta tarea.

## 3. Modelo lógico propuesto

Cuatro entidades nuevas. Reutilizar `documento` y añadir un tipo documental
`ENTREGA_ACADEMICA`, sin reutilizar `INFORME_FINAL`.

### 3.1 Actividad: `actividad_academica`

- `id_actividad bigint`: PK generada por servidor.
- `id_practica bigint`, `id_estudiante bigint`: FK a sus entidades; inmutables.
- `creada_por bigint`: FK usuario, auditoría; no determina autorización futura.
- `titulo varchar(150)`, `instrucciones varchar(2000)`: contenido no vacío.
- `apertura timestamptz`, `plazo timestamptz`: obligatorios, finitos, apertura < plazo.
- `estado`: `BORRADOR | PUBLICADA | CANCELADA`.
- `revision_config bigint >= 1`, `creada`, `modificada`: control de concurrencia.

La pertenencia estudiante/práctica se valida bajo bloqueo mediante función y
trigger, además de FK independientes. Nunca se confía en un estudiante enviado
por el cliente. Rechazar cambios de pertenencia de una práctica con actividades
sin una operación específica futura; no reasociar entregas históricas.

La aprobación de la versión vigente determina el cierre de la actividad; no se
duplica como otro estado mutable de programación. Las funciones impiden cambios,
prórrogas, cancelaciones y entregas posteriores a esa aprobación.

### 3.2 Entrega: `entrega_academica`

- `id_entrega uuid`: intento/idempotencia de subida; PK.
- `id_actividad bigint`, `id_actor bigint`: FK e identidad derivada de sesión.
- `version_esperada bigint >= 0`; `version bigint` nula hasta confirmación.
- `revision_config bigint`: revisión aceptada de instrucciones y plazo; referencia
  al evento de configuración que contiene su instantánea completa.
- `formato`: `PDF | DOCX`; nombre NFC de 1–200 caracteres, sin rutas ni controles.
- `tamano bigint`: 1–10485760; `sha256`: 64 caracteres hexadecimales.
- `objeto`: identificador interno único generado por servidor, nunca público.
- `estado`: `RESERVADA | CONFIRMADA | CANCELADA`; `creada`, `vence`.
- `id_documento` único, FK; `confirmada`: nulos salvo entrega confirmada.

Versiones consecutivas por actividad, asignadas únicamente al confirmar. Una
confirmada no cambia ni se elimina. La versión vigente es la última confirmada;
una reserva posterior no sustituye el documento visible. La clave no puede
reasignarse a otro actor, actividad, archivo, formato o revisión de instrucciones.

### 3.3 Revisión: `revision_academica`

- `id_revision uuid`: PK y clave de inicio.
- `id_actividad`, `id_entrega`, `id_docente`: FK; entrega confirmada requerida.
- `id_documento`, `version`, `sha256`: vinculación comprobada contra la entrega;
  no copias aceptadas del cliente.
- `estado`: `EN_CURSO | RESUELTA | INTERRUMPIDA`.
- `resultado`: nulo o `APROBADO | CON_OBSERVACIONES`.
- `observaciones varchar(2000)`, `motivo varchar(2000)`, `inicio`, `termino`.
- `id_resolucion uuid`: nulo antes de resolver; unicidad al resolver.

`EN_CURSO` no tiene resultado/término; `RESUELTA` tiene resultado/término y exige
observaciones con contenido para observar; `INTERRUMPIDA` tiene motivo/término y
no resultado. Solo una revisión activa por actividad y una resolución por entrega.
Una revisión interrumpida permite iniciar otra de la misma entrega vigente.

### 3.4 Evento: `evento_academico`

- `id_evento bigint` PK; actividad y referencias opcionales a entrega/revisión.
- Actor, tipo enumerado, fecha del servidor y motivo cuando corresponda.
- Instantáneas de configuración antes/después, con `revision_config`.
- Para mutaciones de gestión: UUID de idempotencia, operación, huella del payload
  normalizado y resultado público mínimo para recuperar la respuesta.

Tipos propuestos: `CREADA`, `CONFIGURACION_CAMBIADA`, `PUBLICADA`, `PRORROGADA`,
`CANCELADA`, `ENTREGA_CONFIRMADA`, `REVISION_INICIADA`, `REVISION_RESUELTA`,
`REVISION_INTERRUMPIDA`. Solo inserción por funciones autorizadas; sin edición o
borrado. JSON limitado a claves y tipos conocidos, sin SQL, tokens, bytes ni URLs
de Storage. No es un registro de errores HTTP ni una infraestructura de eventos.

### 3.5 Índices y consistencia

- Actividad: `(id_practica, apertura, id_actividad)`.
- Entrega: `(id_actividad, version DESC)` y único parcial por actividad/versión
  confirmada; único por objeto y documento.
- Reservas: `(vence, id_entrega)` parcial para no confirmadas.
- Revisión: único parcial por actividad con `EN_CURSO`; único parcial por entrega
  con `RESUELTA`; índice por actividad/inicio/UUID.
- Eventos: `(id_actividad, id_evento)`; único por actividad/revisión de configuración
  para eventos que publican una instantánea nueva.
- Gestión: unicidad de `(id_actor, clave_idempotencia)` en eventos con clave;
  comparar también operación y recurso. UUID de entrega/revisión no reutilizable
  para otra operación del mismo recurso.

FK/constraints/funciones deben impedir referencias cruzadas entre actividades,
documentos y revisiones. Triggers protegen documentos nuevos ya confirmados y
eventos; no se amplían accidentalmente las políticas del informe final.

## 4. Estados, fechas y permisos

| Dimensión | Transición | Autorización y precondición |
| --- | --- | --- |
| Programación | inexistente → BORRADOR | Docente asignado activo, práctica EN_CURSO |
| Programación | BORRADOR → PUBLICADA | Mismo permiso, configuración válida, control de revisión |
| Programación | BORRADOR/PUBLICADA → CANCELADA | Docente asignado, motivo, sin aprobación; interrumpir revisión activa atómicamente |
| Configuración | revisión N → N+1 | Docente asignado, cambio auditable; actividad no cancelada/aprobada |
| Reserva | inexistente → RESERVADA | Propietario, abierta, plazo vigente, estado académico compatible |
| Reserva | RESERVADA → CONFIRMADA | Revalidar autorización, plazo, configuración y versión tras Storage |
| Reserva | RESERVADA → CANCELADA | Validación definitiva fallida o vencimiento gestionado; no modificar confirmadas |
| Revisión | inexistente → EN_CURSO | Docente asignado, última entrega confirmada sin resolución ni revisión activa |
| Revisión | EN_CURSO → RESUELTA | Mismo docente aún asignado; documento/versión/hash vigentes |
| Revisión | EN_CURSO → INTERRUMPIDA | Reasignación/retiro docente o cancelación autorizada, con motivo |
| Reenvío | observada → nueva versión | Propietario, dentro del plazo o prórroga, sin revisión activa |

Sin entrega puede haber primera versión; después de entregar se propone bloquear
sustituciones hasta observación. Una aprobación no admite reapertura. Vencimiento
no impide revisar una entrega presentada a tiempo. Las interrupciones no borran
observaciones ni resultados anteriores.

`PROXIMA`, `ABIERTA`, `VENCIDA`, `OBSERVADA` y `APROBADA` son etiquetas derivadas,
no estados adicionales de la tabla de programación. Devolver programación y
revisión por separado para evitar ambigüedad.

| Acción | Docente actual activo | Estudiante propietario activo | Gestor responsable activo |
| --- | --- | --- | --- |
| Crear/configurar/publicar/prorrogar/cancelar | Sí, EN_CURSO | No | No |
| Consultar actividad, versiones y revisión | Sí | Publicada o publicada antes de cancelación | Sí |
| Subir/reintentar entrega | No | Sí, según estado y fechas | No |
| Descargar versiones confirmadas | Sí | Sí, cuando la actividad es consultable | Sí |
| Iniciar/aprobar/observar | Sí, EN_CURSO | No | No |
| Consultar después de FINALIZADA | Sí, si conserva asignación | Sí | Sí, si conserva responsabilidad |

Administrador no obtiene acceso implícito. Una cuenta multirrol debe satisfacer
la relación y el rol de la operación; prohibir revisión del propio estudiante.
Ningún rol académico permite entregar por el estudiante. Los borradores solo son
visibles al docente actual y Gestor responsable, no al estudiante.

### Fechas y políticas de modificación

- API exige ISO 8601 con offset; SQL guarda instantes `timestamptz`. UI introduce
  y presenta fecha/hora de `America/Santiago`, no la zona local del navegador.
- Rechazar horas locales inexistentes por cambio estacional; horas ambiguas
  requieren offset explícito y conversión coherente con Santiago.
- Intervalo propuesto de entrega: `apertura <= ahora < plazo`. Revalidar al
  confirmar, no solo al reservar. El reloj decisivo es PostgreSQL.
- No confundir estos timestamps con `fecha_termino` del contrato actual, un día
  académico. No reutilizar su comparación DATE para los plazos de actividades.
- Prórroga: nuevo plazo estrictamente posterior al vigente y al instante actual,
  motivo no vacío de hasta 2.000 caracteres y revisión esperada. Puede concederse
  tras vencer. Sin aprobaciones, actividad cancelada o práctica fuera de EN_CURSO.
- Instrucciones/título publicados: cambio versionado y auditable; conservar
  instantánea por entrega. No alterar su evaluación ni exigir automáticamente
  nueva versión. No aceptar cambios silenciosos mientras se envía un archivo:
  revisión de configuración obsoleta devuelve 409.
- Propuesta de protección: apertura editable en borrador; tras publicación no
  moverla y no reducir el plazo. Ampliar plazo solo mediante prórroga.
- Publicación futura avisa ahora indicando apertura/plazo. Avisos automáticos a
  la hora exacta de apertura o vencimiento quedan fuera de la primera versión.
- FINALIZADA conserva revisiones históricas incluso EN_CURSO, pero su capacidad
  efectiva es solo lectura. No introducir trabajo obligatorio en la transacción
  de cierre. Limpieza técnica de reservas no es una escritura académica de usuario.

## 5. REST y esquemas propuestos

Base `B = /practicas/{id_practica}/entregas-academicas`.
Todas las rutas requieren sesión válida y autorización SQL vigente. Mutaciones
JSON con `Idempotency-Key: UUID`. No hay operaciones colectivas ni DELETE físico.

| Método/ruta | Request | Respuesta satisfactoria |
| --- | --- | --- |
| GET B | limit 1–100 (20), offset >= 0 (0), estado de programación opcional | 200 ListaActividad |
| POST B | CrearActividad | 201 Actividad, también en replay |
| GET B/{a} | — | 200 ActividadDetalle |
| PATCH B/{a} | ModificarActividad | 200 Actividad |
| POST B/{a}/publicacion | RevisionEsperada | 200 Actividad |
| POST B/{a}/prorroga | ProrrogarActividad | 200 Actividad |
| POST B/{a}/cancelacion | CancelarActividad | 200 Actividad |
| POST B/{a}/entregas | binario y cabeceras | 200 EntregaConfirmada, también en replay |
| GET B/{a}/entregas/{intento} | — | 200 EstadoIntento, solo propietario del intento |
| GET B/{a}/versiones | limit/offset | 200 ListaVersion |
| GET B/{a}/versiones/{v}/archivo | — | 200 bytes PDF/DOCX |
| POST B/{a}/revisiones/inicio | IniciarRevision | 200 Revision |
| POST B/{a}/revisiones/{r}/resolucion | ResolverRevision | 200 Revision |
| GET B/{a}/eventos | limit/offset | 200 ListaEvento |
| GET B/{a}/operaciones/{clave} | — | 200 OperacionConfirmada, solo actor de la operación |

La última ruta recupera mutaciones JSON inciertas sin repetir cambios. La creación
incierta se recupera repitiendo POST B con la misma clave/payload, siempre bajo
autorización vigente. GET no publica, reserva, marca leído ni modifica datos.

### Solicitudes Pydantic

Modelos nuevos con `extra='forbid'`, strings e enteros estrictos, IDs positivos
hasta bigint, UUID válidos y texto sin NUL. Verificar longitud antes de trim;
exigir contenido no vacío después. `AwareDatetime` y fechas finitas. Campos
omitidos y null no son equivalentes; PATCH rechaza null y objetos vacíos.

| Esquema | Campos |
| --- | --- |
| CrearActividad | titulo string 1–150, instrucciones string 1–2000, apertura/plazo datetime con offset; todos obligatorios |
| ModificarActividad | revision_esperada >= 1 obligatoria; titulo/instrucciones/apertura/plazo opcionales según política y estado |
| RevisionEsperada | revision_esperada >= 1 |
| ProrrogarActividad | revision_esperada, plazo, motivo string 1–2000 |
| CancelarActividad | revision_esperada, motivo string 1–2000 |
| IniciarRevision | id_entrega UUID, id_documento positivo, version >= 1 |
| ResolverRevision | resultado APROBADO/CON_OBSERVACIONES; observaciones null/omitida o string <= 2000; obligatoria con contenido al observar |

No aceptar identidad de estudiante/docente/gestor, hash como evidencia de validación,
ubicación Storage o URL de retorno en el payload. El inicio comprueba que todos
los identificadores corresponden a la misma versión confirmada.

Ejemplo sintético de creación:

```json
{
  "titulo": "Avance de actividades",
  "instrucciones": "Describe las actividades y adjunta evidencias.",
  "apertura": "2026-12-07T09:00:00-03:00",
  "plazo": "2026-12-14T18:00:00-03:00"
}
```

Ejemplo de resolución:

```json
{"resultado":"CON_OBSERVACIONES","observaciones":"Completa las evidencias."}
```

### Respuestas públicas

| Esquema | Campos esenciales |
| --- | --- |
| Actividad | id_actividad, id_practica, id_estudiante, titulo, instrucciones, apertura, plazo, estado, revision_config, creada, modificada |
| ActividadDetalle | Actividad + entrega_vigente null/Version, revision_activa null/Revision, resultado_vigente null/Revision, capacidades, motivos_no_disponibilidad, ahora_servidor |
| ResumenActividad | Actividad sin instrucciones extensas + resumen de versión/revisión y capacidades; sin consultas adicionales por fila |
| EntregaConfirmada | id_entrega, id_actividad, id_documento, version, revision_config, formato, nombre, tamano, confirmada, estado CONFIRMADA |
| Version | EntregaConfirmada + resultado de revisión asociado, sin Storage ni hash internos |
| EstadoIntento | id_entrega, id_actividad, estado RESERVADA/CONFIRMADA/CANCELADA, vence, confirmada null/datetime, entrega null/EntregaConfirmada |
| Revision | id_revision, id_actividad, id_entrega, id_documento, version, id_docente, estado, resultado, observaciones, motivo, inicio, termino |
| Evento | id_evento, id_actividad, tipo, actor, fecha, referencias, motivo y cambios permitidos según rol; sin claves/huellas internas |
| OperacionConfirmada | operacion, id_actividad, revision_config resultante y resultado público de la mutación |

Capacidades: booleanos `puede_configurar`, `puede_publicar`, `puede_prorrogar`,
`puede_cancelar`, `puede_entregar`, `puede_iniciar_revision`, `puede_resolver`.
Son ayudas de UI y nunca sustituyen validación de escritura. Usar modelos de
respuesta explícitos, descartando campos internos como en evaluaciones actuales.

Lista paginada: `{items, limit, offset, hay_mas}`. Orden estable: actividades por
apertura/ID, versiones por versión descendente, eventos por ID descendente.
Filtros aplicados en SQL antes de paginar; no filtrar una página aparentando un
universo completo. No devolver un total global estimado desde el tamaño de página.
Historial y versiones se consultan separadamente, no embebidos sin límite.

### Errores

Envelope nuevo compatible con el estilo FastAPI: `{"detail":"mensaje seguro"}`.
Seguir el patrón académico de 400 para validación JSON/cabeceras/identificadores;
no cambiar los códigos de endpoints existentes.

| HTTP | Causa |
| --- | --- |
| 400 | Datos, rango temporal o observaciones inválidos |
| 401 | Sesión ausente, inválida o vencida |
| 403 | Rol, identidad o asignación no autorizados |
| 404 | Recurso no disponible, intento/operación no encontrado para el actor |
| 409 | Plazo/estado/configuración/versión cambió, idempotencia incompatible o conflicto concurrente |
| 413 | Más de 10 MiB |
| 415 | MIME/formato no admitido |
| 422 | Nombre o contenido documental inválido conforme al validador reutilizado |
| 429 | Capacidad de validación ocupada |
| 503 | Ejecutor, Storage o validación indisponible; puede existir un resultado aún no confirmado al cliente |

No divulgar existencia, títulos o alumnos de prácticas ajenas. Respuestas sin
mensajes SQL crudos; conservar códigos seguros de validadores existentes.
Usar `Cache-Control: no-store` en consultas y errores con información académica.

## 6. Documentos y recuperación

El endpoint binario usa `Content-Type`, `Idempotency-Key`, `Version-Esperada`,
`Revision-Configuracion` y `Nombre-Archivo` codificado, como extensión nueva del
patrón de informes. No multipart ni subida directa del navegador a Storage.

1. Autorizar identidad antes de procesamiento costoso; limitar el stream a 10 MiB,
   comprobar nombre/MIME y calcular hash de los bytes recibidos.
2. Reservar en transacción corta, verificando práctica, propietario, apertura,
   plazo, configuración y versión. TTL propuesto: 15 minutos.
3. Validar estructura PDF/DOCX en backend con límites/capacidad existentes. Una
   invalidez definitiva cancela solo la reserva correspondiente; si falla esa
   cancelación, expira. Indisponibilidad transitoria no equivale a archivo inválido.
4. Storage privado: objeto inmutable generado por servidor y espacio del nuevo
   dominio; nombre original solo para presentación. Subir sin upsert y comprobar
   tamaño/hash de los bytes leídos de vuelta.
5. Confirmar en transacción corta: repetir autorización, plazo/configuración y
   versión, registrar documento/versión/evento y notificación atómicamente.

La validación estructural queda después de reservar solo en el diseño nuevo;
InformeFinal mantiene su orden actual. Una reserva no prueba entrega válida ni
autoriza revisión. SQL confía en la coordinación del ejecutor backend restringido
para la validación de bytes; no se afirma que PostgreSQL analice PDF/DOCX.

Descarga: comprobar relación vigente y versión confirmada, leer objeto privado,
verificar tamaño/hash y revalidar autorización tras I/O. Responder attachment con
nombre seguro, MIME, `no-store` y `nosniff`; no exponer objeto ni URL firmada.
Reutilizar la política para descargar versiones históricas autorizadas.

### Idempotencia y HTTP incierto

- Misma clave y payload canónico recupera resultado; reutilización incompatible
  devuelve 409. Autorización vigente se verifica también en replay.
- POST confirmado + GET posterior fallido: conservar UUID/documento/versión y
  reintentar solo lecturas. No mostrar fallo de creación ni repetir otra entrega.
- Timeout/503/desconexión: estado incierto, bloquear nuevo intento, consultar UUID.
  RESERVADA permite reanudar con la misma clave y mismos bytes; CONFIRMADA recupera
  resultado. Una clave existente confirmada se comprueba antes de rechazar por
  plazo/version esperada ya superados; no se repite ninguna escritura.
- Un 404 del intento no acredita ausencia de operación concurrente: repetir solo
  la misma clave/payload bajo protección SQL; nunca crear otra clave por timeout.
- Una CANCELADA no revive. Antes de otro intento, consultar estado vigente y pedir
  acción explícita; no ofrecerlo si persiste incertidumbre sobre la confirmación.
- No borrar objetos como compensación inmediata de un commit ambiguo.
- Cambio de identidad/destrucción: ignorar respuestas tardías, cancelar lecturas y
  no aplicar estado a otra cuenta. Abortar HTTP no acredita rollback del servidor.
- Un envío activo bloquea doble envío y salida destructiva; conservar contexto y
  advertir sobre resultado incierto si el cliente pierde la conexión.

## 7. Seguridad SQL y concurrencia

Proponer esquema `entregas_academicas_privadas`, propietario NOLOGIN sin privilegios
administrativos y ejecutor dedicado. RLS en las cuatro tablas y políticas mínimas
para documento, tipo_documento y notificación. Sin DML directo del login backend,
cliente o roles `anon`, `authenticated`, `service_role`; solo EXECUTE explícito
sobre firmas públicas del dominio. Helpers sin EXECUTE ambiental.

Funciones SECURITY DEFINER con search_path fijo, nombres cualificados, límites y
autorización por operación. Trigger de inmutabilidad y constraints de coherencia.
Verificar ausencia de membresía al propietario, superusuario, BYPASSRLS, CREATE y
acceso a tablas; fallar cerrado sin recurrir a la conexión general. Credenciales
solo backend. Un futuro ajuste de Storage no concede lectura directa a clientes.

Usar la misma clave advisory por práctica que S4.3 antes de los bloqueos de filas;
no conceder al nuevo ejecutor permisos académicos antiguos. Documentar el orden
exacto existente al implementar y mantenerlo en asignación, confirmación y revisión.
No mantener transacciones abiertas durante análisis de archivo o red.

| Carrera | Garantía exigida |
| --- | --- |
| Dos entregas con versión esperada N | Solo una confirma N+1; la otra devuelve 409 y nunca sustituye la ganadora |
| Mismo intento simultáneo | Una reserva/confirmación y un aviso; replay seguro |
| Dos resoluciones | Misma clave/contenido recupera; resolución incompatible pierde con 409 |
| Entrega frente a prórroga/instrucciones | Revalidar revision_config; no confirmar aceptación de instrucciones desconocidas |
| Retiro/reasignación docente | Extensión incremental de función de asignación: interrumpir revisiones nuevas activas y auditar en la misma transacción; docente anterior pierde acceso |
| Cierre frente a entrega/revisión | Serializar por práctica; si cierre gana, nuevas escrituras fallan. Actividades pendientes nunca rechazan el cierre |
| Limpieza frente a confirmación | Cancelar reservas expiradas bajo bloqueo, luego borrar objetos fuera de transacción; confirmación de cancelada falla |

Limpieza por lotes y SKIP LOCKED, con reintentos y exclusión de cualquier documento
confirmado. Marcar/reclamar reserva antes de borrar; nunca mantenerla confirmable
durante el borrado. Una subida tardía puede dejar objeto huérfano: reintento de
limpieza debe cubrir canceladas, no depender de un único borrado inmediato. Reservas
no se eliminan de modo que una clave incierta pueda reutilizarse accidentalmente.

## 8. Notificaciones y navegación

Tipos nuevos propuestos, dentro del límite actual de 40 caracteres:

- `ENTREGA_ACADEMICA_PUBLICADA`: estudiante propietario activo.
- `ENTREGA_ACADEMICA_ENTREGADA`: docente activo asignado al confirmar.
- `ENTREGA_ACADEMICA_REVISADA`: estudiante, con aprobación u observaciones.
- `ENTREGA_ACADEMICA_MODIFICADA`: estudiante tras prórroga/cambio publicado/cancelación.

Insertar notificaciones en la transacción del evento confirmado. Añadir referencias
estructuradas opcionales `id_actividad_academica` e `id_evento_academico`; índice
único parcial por evento/destinatario. Conservar notificaciones antiguas con null.
Nuevo payload no contiene URLs ni deriva autorización del tipo de aviso.
Sin segundo envío frontend ni push obligatorio nuevo. No avisar al Gestor por cada
entrega: consulta el módulo. Instrucciones completas quedan en la actividad.

Destinos frontend enumerados: Mi práctica del estudiante, detalle asignado del
docente y detalle Gestor. Parámetro de actividad validado y selección tras consulta
autorizada; conservar retorno seguro. Cuentas multirrol respetan el espacio activo.
Ante práctica ajena/inexistente/reasignada: error seguro y retorno permitido, sin
consultas mediante otra identidad. Abrir un aviso no ejecuta aprobación o entrega;
conservar las reglas actuales de marcado de lectura como operación separada.

## 9. Integración y compatibilidad

- Estudiante: sección Entregas académicas en Mi práctica, separada de Informe final;
  listado compacto y detalle con instrucciones vigentes/históricas, versiones y revisión.
- Docente: programación individual y revisión en detalle de práctica asignada.
- Gestor: consulta en detalle, sin controles de aprobación; no reemplazar sus
  seguimientos de contacto, filtros o historiales actuales.
- Formularios semánticos, etiquetas, errores persistentes, foco visible y estados
  independientes de carga/error/reintento; teclado, 320/768/1280 px y zoom 200 %.
- Evitar una petición por fila: listado devuelve resúmenes; consultar versiones y
  eventos paginados al abrir. No desmontar un editor perdiendo borradores.

No generalizar todas las tablas de InformeFinal en la primera entrega. Extraer
solo infraestructura/presentación que demuestre reutilización, mediante pruebas de
caracterización; no copiar un segundo InformeFinal/EvaluacionPanel completo.

No cambiar `informe_final`, `informe_entrega`, `evaluacion_informe` ni
`cierre_practica` para almacenar seguimientos. `validar_cierre`, `fn_cerrar_practica`
y barreras de FINALIZADA siguen usando exclusivamente la aprobación final vigente.
No modificar fechas académicas ni habilitar cierre anticipado. Datos históricos
no requieren actividades ficticias, aprobaciones fabricadas ni backfill. Las
prácticas sin actividades devuelven lista vacía real; no error simulado como vacío.

## 10. Archivos previstos y migraciones posteriores

Ubicaciones propuestas, no creadas por esta especificación:

- Backend: `app/entregas_academicas/{routes,schemas,service,database}.py` y pruebas
  `tests/test_entregas_academicas*.py`.
- Integración backend: `app/main.py`, `app/core/config.py`, modelos/servicio SQL de
  notificaciones. Variable dedicada propuesta `ENTREGAS_ACADEMICAS_DATABASE_URL`;
  no modificar valores ni configuración durante la fase documental.
- Frontend: `features/entregas-academicas/` con modelos, servicio y presentación;
  integración acotada en `student-practice.*`, `docente-practicas.*`,
  `practica-detalle.*` y modelos/presentación de notificaciones.
- Infraestructura documental: reutilización explícita de formats/Storage y
  piezas UI, sin cambios de contratos antiguos.
- SQL: migraciones incrementales nuevas en `supabase/migrations/`; nunca editar
  migraciones aplicadas. Nombres/timestamps se asignan al implementar.

Secuencia de migraciones propuesta:

1. Tablas, tipo_documento, índices y constraints; esquema privado/roles/RLS.
2. Funciones y triggers de programación, reservas, revisiones y eventos; ACL y
   comprobación del nuevo ejecutor.
3. Integración atómica con asignación docente; conservar firmas y avisos existentes.
4. Referencias opcionales y deduplicación de notificaciones, políticas mínimas.

Storage privado se provisiona y verifica por separado, con autorización específica;
preferir bucket dedicado para minimizar impacto sobre informes. Reutilizar el
transporte configurable, sin relajar las verificaciones actuales de bucket/MIME.
No se presume que migraciones versionadas estén desplegadas.

## 11. Etapas y criterios de aceptación

| Etapa | Criterio de aceptación verificable |
| --- | --- |
| E0: contrato | Políticas de sección 13 aprobadas; ejemplos/esquemas coherentes; cierre explícitamente independiente |
| E1: SQL aislado | Roles/ACL/RLS negativos, referencias cruzadas, inmutabilidad, estados, fechas e idempotencia probados en PostgreSQL desechable; no SQL remoto |
| E2: documentos/backend | PDF/DOCX válidos y negativos, reserva/confirmación, descarga y recuperación incierta; OpenAPI nuevo sin cambios de contratos existentes |
| E3: asignación/concurrencia | Carreras de sección 7 con sesiones reales PostgreSQL; reasignación conserva integridad y no regresa InformeFinal |
| E4: frontend/avisos | Tres roles, multirrol, retorno, paginación, borradores y accesibilidad; un aviso por evento, sin envíos frontend duplicados |
| E5: QA integrado autorizado | Ciclo observar → reenviar → aprobar con Storage privado real y evidencias saneadas; cierre permitido con actividades pendientes y aprobación final válida |

Pruebas mínimas adicionales:

- Apertura exacta, instante anterior/al plazo, término de reserva, medianoche y
  cambios estacionales de Santiago; navegadores en zonas diferentes.
- Prórroga vencida con/sin motivo, revisión obsoleta y cambio no retroactivo.
- Reenvío observado, sustitución sin observación, aprobación terminal y cancelación.
- PDF vacío/corrupto/cifrado, DOCX no permitido, MIME/nombre incompatibles, límite
  10 MiB y un byte adicional; integridad tras Storage y limpieza tardía.
- POST confirmado + GET fallido, timeout antes/después de commit, clave incompatible,
  recuperación con misma clave, dos pestañas y cambio de identidad.
- Docente anterior/inactivo, estudiante ajeno, gestor no responsable, administrador
  sin rol relacional y cuenta multirrol que intenta autoevaluarse.
- Práctica finalizada con reservas/revisiones pendientes: consultas permitidas y
  escrituras denegadas, sin tocar aprobación final ni historial histórico.
- Cierre concurrente y cierre con actividad observada, vencida o sin entrega;
  ambos siguen dependiendo solo de los requisitos actuales del cierre.

Regresiones existentes a conservar: `test_informes*`, `test_evaluaciones*`,
`test_docentes*`, notificaciones y laboratorios S4.2/S4.3/S4.4; frontend de
InformeFinal, EvaluacionPanel y cierre. Mocks no acreditan RLS, bloqueos ni
atomicidad PostgreSQL; Storage en memoria no acredita políticas Supabase.

Desplegar de forma aditiva: migraciones/ACL y Storage autorizados, backend con
contratos nuevos, luego frontend. Verificar que clientes antiguos siguen operando.
Ante rollback, retirar acceso UI/operaciones nuevas y conservar datos/esquema;
no ejecutar down destructivo ni borrar documentos confirmados. Las escrituras de
QA y los proveedores de comunicaciones necesitan autorización independiente.

## 12. Riesgos

| Prioridad | Riesgo | Control |
| --- | --- | --- |
| P1 | Aprobación de seguimiento usada para cierre | Separación de tablas, FKs y consultas; regresión de cierre |
| P1 | Permisos obsoletos o referencias entre alumnos | Autorización SQL vigente, bloqueos y coherencia relacional |
| P1 | Ampliar ejecutor InformeFinal o exponer Storage | Ejecutor separado, preflight y políticas mínimas |
| P2 | Duplicados o borrado de una entrega ambigua | Idempotencia persistente y limpieza coordinada |
| P2 | Instrucciones/plazos retroactivos | Instantáneas por revisión y entrega |
| P2 | Confirmación después de plazo o cierre | Revalidación al confirmar; UI explica el resultado |
| P3 | Consultas por fila e historial ilimitado | Resúmenes y paginación remota estable |

## 13. Decisiones de borde pendientes

Las doce reglas de sección 1 están aprobadas. Para no atribuir aprobación a
detalles nuevos, confirmar antes de implementar sus transiciones:

1. Intervalo `[apertura, plazo)` y obligación de terminar la confirmación antes
   del plazo, sin gracia por haber iniciado la subida.
2. Prohibir reemplazar una entrega antes de observaciones; mantener instrucciones
   editables con auditoría y apertura fija después de publicar.
3. Cancelación con motivo, sin reapertura; revisiones EN_CURSO congeladas al
   finalizar la práctica, sin convertirlas en bloqueos del cierre.

Estas decisiones no reabren reglas aprobadas. Tamaños de texto, TTL de reserva y
bucket dedicado son propuestas técnicas revisables antes de congelar OpenAPI y
migraciones. No quedan pendientes decisiones sobre entregas colectivas, aprobación
del Gestor o cierre anticipado: están fuera del alcance.
