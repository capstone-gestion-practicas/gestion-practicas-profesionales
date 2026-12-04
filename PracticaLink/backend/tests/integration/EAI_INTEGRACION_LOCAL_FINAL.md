# EAI — validación integrada local del conjunto final

Fecha: 2026-12-04. **APTO para solicitar una validación QA aislada**, sujeto a los
prerrequisitos indicados abajo. No autoriza despliegue, acceso remoto ni integración
a develop. No se consultó Supabase ni se utilizaron cuentas/documentos reales.

## Reproducción y aislamiento

Desde `PracticaLink/backend`, con autorización para Docker local:

```bash
.venv/bin/python -B tests/integration/run_entregas_academicas_pg17.py --docker-local --archivos
```

Motor observado: PostgreSQL 17.11, imagen local `postgres:17`, sin descarga.
Python efectivo: 3.12.16. Red Docker interna, sin puertos publicados, volumen
nombrado exclusivo; contenedor, volumen y red eliminados tras la ejecución.
El runner rechaza un daemon remoto y verifica pertenencia antes de eliminar.
Las bases clonadas permanecen exclusivamente dentro del contenedor desechable.

FastAPI se ejecutó mediante ASGI TestClient: rutas, esquemas, autenticación JWT,
servicios y conexiones SQLAlchemy reales; no un servidor HTTP publicado ni un
navegador Angular. En la suite de archivos el contexto de identidad se consultó
realmente sobre fixtures SQL y tokens sintéticos. La comprobación adicional de
perfiles HTTP simula el contexto autenticado y utiliza conexiones PostgreSQL reales.
No se probó login manual ni identidad Supabase Auth.

La conexión EAI usa un LOGIN sintético únicamente miembro de
`pl_eai_executor_v2`; pasa el preflight de producción. InformeFinal conserva su
LOGIN separado `pl_s42_executor`. La conexión general del laboratorio y el
observador de aserciones utilizan el administrador local para contexto/bandeja y
fixtures: **esto no acredita el principal general de producción** ni concede
privilegios adicionales al ejecutor EAI. `.env` está deshabilitado y las conexiones
y claves se generan localmente. Push externo se sustituye; no se envían mensajes.

## Migraciones y permisos

Prerrequisitos históricos hasta `20261113100000`, después, en este orden:

| Orden | Migración | Dependencias y responsabilidad |
| --- | --- | --- |
| 1 | [20261203100000 — individuales](../../../supabase/migrations/20261203100000_entregas_academicas_individuales.sql) | Esquema académico previo: S4.1/asignación, S4.2/informes, S4.3/evaluación, PDF/DOCX, S4.4/S4.5 y bandeja/RLS existentes. Crea entidades, autorización y transiciones EAI |
| 2 | [20261203110000 — consultas](../../../supabase/migrations/20261203110000_entregas_academicas_consultas.sql) | Base EAI anterior; añade cinco consultas autorizadas y paginación |
| 3 | [20261203120000 — notificaciones](../../../supabase/migrations/20261203120000_entregas_academicas_notificaciones.sql) | Base/consultas EAI, bandeja histórica con RLS, función de listado y objetos/roles académicos previos; añade emisor transaccional y referencias |
| 4 | [20261204100000 — perfiles](../../../supabase/migrations/20261204100000_entregas_academicas_perfiles_sql.sql) | Las tres EAI anteriores; crea roles cerrados v1/v2 sin provisionar logins ni modificar el ejecutor legacy14 |

Esta tabla expresa el orden del conjunto final validado, no autoriza saltarse
migraciones históricas ni acredita el ledger desplegado. El laboratorio reprodujo
la cadena previa hasta `20261113100000_bloquear_revision_estado_generico.sql`.

Las cuatro se aplicaron como `eai_qa_aplicador`, NO SUPERUSER/NOBYPASSRLS,
mediante el procedimiento transaccional ya validado, incluyendo el envoltorio de
la primera migración. Bootstrap histórico y fixtures administrativos se ejecutan
separadamente: no se aplican archivos EAI como postgres. Los bytes originales de
las cuatro migraciones permanecen intactos. Los clones de pruebas contienen el
esquema final, sin volver a aplicar migraciones como administrador.

Se comprobaron FORCE RLS, propietarios, SECURITY DEFINER/search_path mediante
preflights estrictos, ausencia de permisos directos de ejecutores y rechazo de
roles cruzados. Se retiraron membresías, LOGIN y capacidades de creación del
aplicador antes de eliminar el laboratorio; preflights siguieron aprobando.
InformeFinal/cierre conservan definiciones y ACL verificadas por fingerprint.

El aplicador necesita facultades DDL explícitas, no privilegios del runtime:
CREATEROLE temporal, CREATE en la base y en public con capacidad de delegación,
control de propietario de los objetos previos afectados y de
`fn_listar_notificaciones(bigint)`. Cada archivo se ejecuta dentro de una
transacción con ON_ERROR_STOP y `SET LOCAL createrole_self_grant='inherit,set'`.
En la primera, el envoltorio conserva las sentencias originales, concede CREATE
public temporal únicamente al nuevo propietario y lo retira antes del commit.
Los rechazos y fallos revierten ese lote; las facultades/membresías del operador
se retiran separadamente al terminar. Nunca se amplían ejecutores API ni se
conceden SUPERUSER/BYPASSRLS. El destino debe autorizar este procedimiento y sus
propietarios reales; no copiar los ALTER OWNER administrativos de la fixture.

Procedimiento, facultades temporales y limitaciones del aplicador:
[PG17 y aplicador](EAI_POSTGRESQL17_APLICADOR.md).
Compatibilidad y rollback de perfiles: [preflights versionados](PREFLIGHT_EAI_VERSIONADO.md).

## Resultados observados

| Conjunto | Resultado | Evidencia y límite |
| --- | --- | --- |
| Archivos + FastAPI + SQL final + avisos | **20/20** | Parsers originales PDF y DOCX/Bubblewrap, perfil v2 real; Storage sustituto privado |
| Integridad y transiciones SQL | **216 aserciones** | PostgreSQL 17 real, fixtures sintéticas |
| Consultas y paginación SQL | **118 aserciones** | Orden, límites, versiones, eventos, aislamiento y recuperación |
| Notificaciones SQL | **47 aserciones** | Persistencia, rollback, destinatarios, deduplicación y compatibilidad histórica |
| Preflight adversarial | **38 comprobaciones** | Rechaza permisos/metadatos indebidos, sin relajar ACL |
| Perfiles HTTP | **9 comprobaciones** | Login/SQL reales; contexto de autenticación simulado en este subconjunto |
| Regresiones SQL S4.3/S4.4 | **Aprobadas** | Evaluación, cierre y listado docente |
| Regresiones backend/validación estructural | **186/186** | EAI, perfiles, Unicode, notificaciones, PDF/DOCX, InformeFinal y evaluación; proveedores aislados |
| Validación estática | **Aprobada** | Sintaxis de runners y `git diff --check` |

No hubo fallos inesperados en la ejecución final. Los rechazos de permisos y los
errores inyectados son escenarios negativos esperados, no pruebas omitidas.
Starlette emite una advertencia de deprecación de su transporte TestClient/httpx;
no se instalaron paquetes ni cambiaron versiones para ocultarla.

### Ciclo acreditado

Para PDF y DOCX: borrador → publicación → aviso al estudiante → reserva persistida
→ parser real → almacenamiento inmutable → lectura/hash → confirmación → aviso al
docente → revisión → observaciones → reenvío versión 2 → revisión → aprobación →
aviso al estudiante. Cada resolución genera su aviso. Se verificaron referencias
práctica/actividad/evento a través de `GET /notificaciones`, las versiones
descargadas y el resultado académico vigente. Los replays no duplican avisos.

También se comprobaron:

- Dos POST concurrentes con misma clave recuperan el mismo resultado; claves
  diferentes con la misma versión esperada producen una confirmación y un 409.
- Caída tras Storage y pérdida real de la conexión PostgreSQL antes de confirmar:
  reserva recuperable con la misma clave, sin repetir versión ni reemplazar objetos.
- Respuesta HTTP perdida después del commit y GET temporalmente fallido: creación
  confirmada recuperable; no se borra el objeto ni se crea otra entrega.
- Fallo real del trigger de avisos durante confirmación: rollback de confirmación,
  evento y notificación; reserva ya persistida permanece RESERVADA. Tras retirar
  el fallo, el mismo intento confirma una vez. SQL comprueba además rollback al
  publicar cuando falla el emisor.
- Reasignación: nuevas entregas avisan al docente vigente; los avisos anteriores
  permanecen históricos, sin reasignarse. El docente anterior pierde consulta y
  revisión; una reasignación durante descarga impide liberar el documento.
- Gestor no revisa y otro estudiante no consulta. SQL cubre cuentas multirrol,
  ventanas de entrega, prórrogas, cancelación, revisiones interrumpidas y práctica
  finalizada, sin depender del reloj Angular.
- PDF de 10 MiB exactos aceptado y +1 byte rechazado; contenido corrupto, cifrado,
  activo, MIME/extensión falsos y DOCX inválido rechazados. Suite estructural cubre
  traversal, DTD/entidades, macros, ZIP manipulado y aislamiento del worker.
- Limpieza reintentable de huérfanos y subida tardía; no elimina confirmados.
- EAI aprobado sin InformeFinal sigue dando 409 al cerrar. InformeFinal real +
  evaluación aprobada permite el cierre aunque EAI permanezca observado. La
  descarga autorizada histórica continúa disponible tras finalizar.

## Fallos reproducidos y correcciones

Se reprodujeron los prerrequisitos DDL ya conocidos: falta de SET/INHERIT del
creador, CREATE temporal del propietario, CREATEROLE, GRANT OPTION del aplicador y
propiedad de `fn_listar_notificaciones`. Todos abortan y revierten el DDL parcial.
El procedimiento autorizado los satisface sin conceder SUPERUSER/BYPASSRLS ni
ampliar ejecutores. No apareció un defecto nuevo de producción que exigiera parche.

El cambio de esta etapa es de validación: opción `--archivos` en el runner PG17,
uso del nombre de base recibido y perfil seleccionable en el runner de archivos,
más tres pruebas del ciclo/avisos/rollback/reasignación. No cambian FastAPI,
Angular, SQL, reglas de cierre ni contratos. Se mantienen las 17 pruebas previas.

## Condiciones para solicitar QA y diferencias pendientes

1. Autorizar un proyecto/base QA aislados y datos sintéticos; verificar el esquema
   desplegado, propietarios y dependencias. No inferirlos de estas migraciones.
2. Aprobar el aplicador y su envoltorio transaccional. La aplicación plana mediante
   CLI sigue sin acreditarse. No copiar automáticamente los ALTER OWNER de fixture.
   Si el operador QA no puede obtener facultades mínimas sin privilegios excesivos,
   detener el despliegue y revisar el procedimiento.
3. Provisionar un login backend exclusivo v2 sin permisos directos; ejecutar
   preflight real antes de habilitar tráfico. El binario antiguo de nueve firmas
   requiere transición coordinada; no hay compatibilidad implícita con catorce.
4. Verificar bucket privado EAI, límite y MIME, claves solo backend, transporte
   sin upsert, lectura/hash y permisos reales. El sustituto prueba semántica local,
   no políticas, consistencia, errores o limpieza de Supabase Storage.
5. Verificar Python 3.12 y dependencias declaradas, Bubblewrap y empaquetado DOCX
   en el host QA. Las fixtures no sustituyen un corpus Word/LibreOffice ni antivirus.
6. Verificar conexiones/TLS/pooler, auth.jwt/RLS del proveedor, principal general,
   Realtime y navegación Angular con sesión real. No se usaron Realtime ni red HTTP
   de navegador en esta ejecución. Los avisos persistidos no acreditan push/correo.
7. Acordar ventana DDL: con 10.000 avisos legacy se observaron bloqueos de lectura
   y escritura y AccessExclusiveLock. La medición sintética final fue 77,37 ms de
   DDL cliente y 1.535,58 ms de pausa artificial del observador; **no estima QA**.
   Inventariar tamaño/carga reales y definir timeouts/monitorización antes de aplicar.

## Rollback previsto, no ejecutado en destino

- Fallo dentro de una migración: rollback completo de su transacción y concesión
  temporal; no marcar manualmente la versión como aplicada.
- Después de commit: detener nuevas escrituras EAI y drenar solicitudes; conservar
  claves/objetos/reservas para recuperación. No borrar tablas, historial o archivos
  confirmados ni eliminar avisos para simular una reversión.
- Revertir tráfico/backend únicamente a una versión compatible con esquema y ACL;
  conservar v2/legacy14 según el plan de perfiles. No volver al binario antiguo de
  nueve firmas sobre el rol original ampliado sin un plan coordinado.
- No revertir InformeFinal/cierre. Correcciones posteriores deben ser aditivas y
  autorizadas. Restauración de respaldo y limpieza de objetos de QA requieren un
  procedimiento separado, con alcance de datos previamente aprobado.

**Decisión:** APTO para solicitar QA aislada; despliegue y validación con Supabase
real pendientes de autorización y de comprobar estos prerrequisitos. No equivale
a APTO para producción ni acredita la interfaz Angular de extremo a extremo.

## Preparación documental del Pull Request

La reconciliación documental conserva los resultados de la ejecución anterior;
no repite pruebas ni presenta comprobaciones estáticas como pruebas funcionales.
El inventario auditado de esta preparación contiene 92 archivos pendientes
(20 modificados y 72 nuevos), incluidos código, migraciones, pruebas y documentos.
No implica que estén incorporados al índice, publicados o integrados a develop.

Antes del PR: revisar inclusión completa, exclusión de secretos/artefactos y
evidencia de regresiones. Antes de cualquier despliegue: autorizar y acreditar un
QA realmente aislado, aplicador, ACL/RLS, Storage, Realtime, ventana DDL y rollback
compatible. Un servicio denominado «QA» no demuestra separación de destinos.
