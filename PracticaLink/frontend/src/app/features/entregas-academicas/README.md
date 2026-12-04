# EAI — Docente y Estudiante

`EaiDocente` se monta exclusivamente dentro de `/docente/practicas/:id`, después
de que la consulta existente confirme el acceso al detalle asignado. No añade
rutas ni cambia InformeFinal/EvaluacionPanel. Los contactos de seguimiento del
Gestor permanecen en su módulo independiente.

## Contratos utilizados

Base: `/practicas/{id_practica}/entregas-academicas`.

| Operación | HTTP |
| --- | --- |
| Página remota, publicación opcional | GET base, `limit=20`, `offset`, `estado` |
| Detalle seleccionado | GET `/{id_actividad}` |
| Crear borrador | POST base |
| Editar borrador | PATCH `/{id_actividad}` |
| Publicar / ampliar / cancelar | POST `/{id_actividad}/publicacion`, `/prorroga`, `/cancelacion` |
| Recuperar gestión conocida | GET `/{id_actividad}/operaciones/{clave}` |
| Versiones confirmadas y revisiones | GET `/{id_actividad}/versiones`, `/revisiones`, `limit=20` y `offset` |
| Descarga autorizada | GET `/{id_actividad}/versiones/{version}/archivo` |
| Inicio de revisión | POST `/{id_actividad}/revisiones/inicio` |
| Resolución docente | POST `/{id_actividad}/revisiones/{id_revision}/resolucion` |

Escrituras con `Idempotency-Key`; edición, publicación, prórroga y cancelación
incluyen `revision_esperada`. No se agregan peticiones por fila. `hay_mas` gobierna
Siguiente; Anterior se conserva aunque una página posterior quede vacía. La
cantidad de filas se etiqueta como cantidad de página, nunca como total global.

## Seguridad y recuperación

- El rol visual procede de AuthStore, incluyendo cuentas multirrol. EN_CURSO,
  estado de actividad y aprobación vigente limitan los controles. La asignación
  y autorización definitivas corresponden a FastAPI/PostgreSQL en cada operación.
- Selección, identidad, cambio de inputs y destrucción invalidan suscripciones y
  respuestas anteriores. Los errores de lectura y escritura tienen estados separados.
- Un resultado HTTP incierto bloquea nuevas escrituras; no hay reintentos
  automáticos. El servicio conserva el intento por actor/práctica durante la
  navegación SPA. Recuperación por GET para actividad conocida; solo un 404
  permite ofrecer reenvío explícito con la misma clave y payload.
- **Limitación del contrato:** una creación incierta puede no tener identificador.
  No existe consulta de gestión por clave sin actividad. Se ofrece recuperación
  explícita mediante el POST idempotente original; nunca un POST con clave nueva.
- No se almacenan instrucciones en localStorage/sessionStorage. Recargar/cerrar
  el navegador pierde el intento en memoria; beforeunload avisa si hay borrador o
  intento pendiente. El aviso depende del navegador. No se garantiza recuperación
  entre recargas completas; una fase futura debe resolverla con un contrato
  autorizado, sin inferir éxito por encontrar un título parecido en la lista.
- Cancelación con motivo y confirmación separada; publicación requiere confirmación.
  No se reinician ni sustituyen las reglas académicas del servidor.

## Fechas y presentación

Entrada y presentación en America/Santiago usando Intl. La conversión valida el
calendario por round-trip; una hora inexistente se rechaza y una hora repetida
requiere seleccionar su offset explícito. API recibe ISO con zona (UTC Z). Apertura
fija después de publicación; prórroga posterior al plazo vigente y a la hora actual.
El reloj y las condiciones definitivas siguen siendo los de PostgreSQL.

Controles nativos semánticos, etiquetas explícitas, errores accesibles, foco
programático, objetivos de 44 px y distribución de una columna bajo 800 px.

## Documentos y revisión (fase 2)

`EaiRevision` recibe el detalle ya autorizado, sin repetir su lectura inicial.
Consulta ambas páginas históricas de forma independiente, únicamente para la
actividad seleccionada. Conserva versiones, fechas, docentes, decisiones,
observaciones y motivos de interrupción; los errores no se convierten en vacíos.
Las versiones históricas pueden descargarse, pero no revisarse de nuevo.

El inicio envía exactamente `id_entrega`, `id_documento`, `version` de la entrega
vigente CONFIRMADA. El hash no es público: SQL lo captura desde la entrega, y el
backend verifica integridad y autorización antes/después de Storage. Angular no
inventa un hash ni solicita URLs del bucket. La descarga comprueba MIME/tamaño y
usa un nombre local seguro; la URL Blob temporal se revoca. No es validación
estructural del archivo en el navegador.

La resolución no selecciona resultado por defecto. Observaciones con contenido
son obligatorias para CON_OBSERVACIONES; hay revisión previa y confirmación explícita.
Cambiar documento invalida el formulario anterior. Programación y revisión
comparten bloqueo por actor/práctica, conservado en memoria durante navegación SPA.
Tras una mutación se vuelve a consultar el detalle, bloqueando gestión obsoleta si
esa lectura falla. Las respuestas de otra actividad/sesión no actualizan ni descargan.

### Límites contractuales confirmados

- GET operaciones solo devuelve CREAR/CONFIGURAR/PUBLICAR/PRORROGAR/CANCELAR:
  **no recupera resoluciones docentes**. No se utiliza con una clave de revisión.
- INICIAR puede confirmarse por GET si el identificador de revisión coincide
  exactamente con su clave y con actor/entrega/documento/versión. No encontrarlo
  en una página no demuestra que la operación no exista.
- RESOLVER no expone `id_resolucion`; un resultado parecido en GET no acredita
  nuestra clave. Se conserva el bloqueo y se ofrece repetir explícitamente el
  mismo POST idempotente. No hay escrituras automáticas ni claves nuevas.
- Los intentos no sobreviven a recarga completa. No se agregan endpoints ni
  persistencia local de observaciones para disimular esta limitación.
- El detalle real no contiene las capacidades/ahora_servidor propuestas en la
  especificación. UI usa sus campos reales y el estado de práctica recibido;
  PostgreSQL revalida vigencia, autorización y estado en cada escritura.

La navegación contextual desde avisos EAI está implementada con destinos por rol
enumerados y referencias estructuradas de práctica/actividad/evento; cada panel
consulta de nuevo el detalle autorizado. La recuperación durable de operaciones
inciertas tras recarga completa sigue limitada: los intentos se conservan en
memoria durante navegación SPA, no entre recargas ni cierres del navegador.
No se infiere éxito por similitud de registros ni se genera una clave nueva para
disimular un resultado incierto. No se añade ninguna condición de cierre ni se
modifica InformeFinal/EvaluacionPanel. Las pruebas Angular con Router y navegador
usan HTTP simulado: no acreditan integración desplegada ni Storage real. La
especificación contiene propuestas; el código FastAPI/SQL determina el contrato usado.

## Mi práctica: Estudiante

`EaiEstudiante` se monta después de validar la relación contexto/detalle de Mi
práctica y conserva InformeFinal separado. Consulta páginas remotas PUBLICADA o
CANCELADA, sin filtrar una página local aparentando un total. Verifica práctica,
estudiante propietario y estado del filtro antes de mostrar resultados. Reutiliza
`EaiRevision` en modo de consulta: ni siquiera una cuenta multirrol puede iniciar
o resolver revisiones desde ese modo. Historias y descargas conservan los mismos
endpoints privados, identidad documental y revocación de URLs Blob.

La subida usa POST `/{actividad}/entregas` con cuerpo binario File y cabeceras
`Content-Type`, `Nombre-Archivo` codificado/NFC, `Idempotency-Key`, `Version-Esperada`
y `Revision-Configuracion`. No se usa multipart, Storage directo ni endpoints
inventados de reserva/confirmación/cancelación. FastAPI coordina esas operaciones.
La cabecera Nombre-Archivo tiene un límite real de 200 caracteres antes de
decodificar: nombres extensos con tildes pueden necesitar abreviarse. Se valida
también ese límite en cliente; no se cambia el contrato ni se trunca el nombre.
El control cliente de extensión/MIME/tamaño/nombre no acredita integridad; los
analizadores reales y el hash permanecen en el backend.

- Primera entrega sin documento; reenvío solo con CON_OBSERVACIONES vigente, sin
  revisión activa y con práctica EN_CURSO/actividad PUBLICADA. Se relee el detalle
  antes del POST; cambios de programación/documento exigen revisar nuevamente.
- File, clave y versiones esperadas quedan fijados en memoria por actor/perfil/
  práctica. Doble envío, selección de otro archivo o actividad quedan bloqueados.
  Cambios de identidad cancelan suscripciones y no transfieren archivos entre cuentas.
- Tras POST confirmado, un fallo al refrescar el detalle permite **solo GET**.
  Tras una respuesta incierta se consulta GET `/{actividad}/entregas/{clave}`.
  RESERVADA permite reenvío explícito de mismos bytes/clave; CONFIRMADA se vincula
  a sus identificadores/metadatos; CANCELADA permite corregir y crear otro intento.
- Un 404 después de una escritura incierta no demuestra que no vaya a confirmarse:
  nunca habilita otro archivo/clave. Solo el rechazo HTTP definitivo sin reserva
  disponible o un estado CANCELADA conocido permite abandonar ese intento.
- No se libera una reserva basándose en el reloj local. Una reserva expirada
  requiere el mecanismo SQL de limpieza existente; no hay cancelación cliente.
  Los archivos/intentos sobreviven a navegación SPA, **no a recarga completa**.

### Limitación temporal del contrato actual

Ni ActividadDetalle ni ResumenActividad devuelven capacidades o `ahora_servidor`.
No se añaden esos campos al modelo TypeScript. America/Santiago se usa para
presentar instantes; los avisos futura/abierta/vencida del dispositivo son orientativos.
El botón indica «Verificar plazo y entregar»: relee el estado y solicita el POST
existente; SQL rechaza apertura/plazo inválidos antes de reservar y vuelve a
comprobarlos al confirmar (sin gracia). Así no se usa un reloj de navegador
incorrecto como autorización ni como impedimento definitivo. Aprobación,
cancelación o revisión activa sí bloquean nuevas entregas en la interfaz.

Una UI de disponibilidad temporal certificada **antes** del POST necesita un
contrato backend posterior con capacidades/hora verificable. No se implementa
un preflight ficticio ni se debilitan las reglas SQL para ocultar esta limitación.

Pendiente de validación integrada autorizada: buckets, archivos Word/LibreOffice
reales, subidas interrumpidas por red y ciclo Estudiante–Docente en QA. Las pruebas
Angular no sustituyen esa evidencia ni la revisión manual con lector de pantalla.

## Consulta Gestor

El detalle de práctica monta `EaiConsultaGestor` únicamente en el espacio Gestor,
fuera del panel de contactos Seguimientos. La consulta se inicia con un botón,
sin peticiones adicionales al entrar al detalle. Lista páginas remotas, filtra
estado en backend y carga instrucciones/documentos únicamente al seleccionar.
Reutiliza `EaiRevision` con modo `gestor=true`, sin programación, subida ni revisión,
también si la cuenta tiene rol DOCENTE. No ejecuta POST/PATCH desde esta sección.

Identidad/práctica/selección/espacio invalidan respuestas anteriores. Histórico
FINALIZADA es solo consulta. Cada GET y descarga vuelve a autorizarse en el
backend; no se presume responsabilidad del Gestor a partir del detalle, que no
incluye id_gestor. El SQL existente autoriza por roles y relaciones vigentes,
incluidas cuentas multirrol; la elección visual de espacio no modifica permisos.

### Avisos EAI transaccionales y selección contextual

La migración aditiva `20261203120000` emite publicación → Estudiante,
entrega confirmada → Docente vigente y resolución → Estudiante. Angular no inserta
avisos: consume referencias opcionales de práctica/actividad/evento de la bandeja.
Los destinos por espacio son enumerados y cada panel relee el detalle autorizado,
sin inventar filas fuera de página ni deducir aprobación del informe final.

Los parámetros `actividad_academica` y `evento_academico` admiten únicamente ids
positivos seguros; el evento es contexto histórico, no permiso ni resultado actual.
Un cambio de aviso conserva bloqueos y confirmación de descarte de borradores.
Los avisos históricos siguen siendo compatibles. Estudiante con práctica distinta
de la actual no recibe un destino que el contrato no pueda garantizar.

Ver [notificaciones transaccionales](../../../../../docs/EAI_NOTIFICACIONES_TRANSACCIONALES_PROPUESTA.md)
para ACL y navegación. La [validación integrada final](../../../../../backend/tests/integration/EAI_INTEGRACION_LOCAL_FINAL.md)
registra 20/20 pruebas FastAPI/PG17 con PDF/DOCX originales y Storage privado
sustituto, más 186/186 pruebas backend/estructurales y las comprobaciones SQL.
No son resultados de Angular integrado ni de Supabase QA. Siguen pendientes
Storage/Realtime reales, permisos y aislamiento QA, revisión de bloqueos DDL,
rollback compatible y validación del navegador con sesión real. Migraciones y
aplicador transaccional se documentan en ese informe y el
[procedimiento PG17](../../../../../backend/tests/integration/EAI_POSTGRESQL17_APLICADOR.md).
