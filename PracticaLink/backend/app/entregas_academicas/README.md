# Entregas Académicas Individuales — capa FastAPI

Estado: consultas y escrituras respaldadas por SQL EAI; sin despliegue.
No altera el contrato de InformeFinal ni la autorización/requisitos de cierre.

## Endpoints disponibles

Base: `/practicas/{id_practica}/entregas-academicas`.

| Método | Recurso | Permiso |
| --- | --- | --- |
| POST | base | Docente activo asignado; crea borrador |
| GET | base | Listado paginado por práctica, filtro estado |
| GET | /{actividad} | Estudiante propietario, docente actual o gestor responsable |
| PATCH | /{actividad} | Docente; revisión de configuración esperada |
| POST | /{actividad}/publicacion | Docente |
| POST | /{actividad}/prorroga | Docente; ampliación y motivo |
| POST | /{actividad}/cancelacion | Docente; motivo |
| POST | /{actividad}/entregas | Estudiante propietario; PDF/DOCX binario |
| GET | /{actividad}/entregas/{intento} | Propietario del intento; recuperación sin escribir |
| GET | /{actividad}/versiones | Versiones confirmadas paginadas |
| GET | /{actividad}/revisiones | Historial paginado de revisiones |
| GET | /{actividad}/eventos | Auditoría paginada según rol |
| GET | /{actividad}/operaciones/{clave} | Docente actual, solo resultado propio del recurso |
| GET | /{actividad}/versiones/{version}/archivo | Consulta autorizada; también versiones históricas |
| POST | /{actividad}/revisiones/inicio | Docente actual; documento/versión exactos |
| POST | /{actividad}/revisiones/{revision}/resolucion | Docente; APROBADO o CON_OBSERVACIONES |

El esquema público OpenAPI refleja estos endpoints. Solo se utilizan funciones
reales de `20261203100000_entregas_academicas_individuales.sql`: `gestionar`,
`consultar`, `reservar`, `confirmar`, `cancelar_reserva`, `intento`, `archivo`,
`iniciar_revision` y `resolver_revision`. No se conceden helpers al ejecutor.

La migración aditiva `20261203110000_entregas_academicas_consultas.sql` incorpora
`listar_actividades`, `versiones_confirmadas`, `historial_revisiones`,
`listar_eventos` y `recuperar_gestion`. El detalle existente conserva `consultar`.
Listas: `{items, limit, offset, hay_mas}`, límite 1–100 (20), offset >= 0 (0), sin
totales de página presentados como globales. Estado filtra en SQL antes de paginar.
Orden: actividades apertura/ID ascendente; versiones descendentes; revisiones
inicio/UUID descendente; eventos ID descendente. La selección y sus resúmenes se
resuelven en una función SQL, sin peticiones adicionales por registro.

Estudiante: solo actividades propias publicadas actual o previamente (canceladas
publicadas conservan consulta). No ve eventos previos a publicación ni snapshot de
borrador anterior al evento PUBLICADA. Docente y Gestor actuales conservan auditoría
completa autorizada. Los eventos excluyen claves, huellas, respuestas y campos de
Storage, también dentro de snapshots. Recuperación verifica actor/recurso/clave y
no ejecuta la mutación. El resultado es histórico; consultar detalle para conocer
el estado actual. No existe búsqueda colectiva ni acceso directo a tablas.

## Identidad y seguridad

Bearer validado por el mecanismo existente; roles del contexto autenticado,
comprobación de correspondencia usuario/sujeto y autorización SQL vigente en cada
operación. Sin identidad de actor desde JSON, query o cabeceras personalizadas.
Cuentas multirrol requieren la relación concreta con la práctica, no basta el rol.
El perfil de la sesión sirve de comprobación previa a recibir el archivo; reservar
vuelve a exigir propiedad en PostgreSQL. No se modifican AuthStore ni auth/context.

Conexión dedicada `ENTREGAS_ACADEMICAS_DATABASE_URL`, opcional y fail-closed.
`ENTREGAS_ACADEMICAS_SQL_PROFILE` elige un contrato cerrado: `legacy14` (default,
rol original de catorce), `v1` (pl_eai_executor_v1, nueve) o `v2`
(pl_eai_executor_v2, catorce). La migración aditiva `20261204100000` crea roles
independientes, sin ampliar el rol original ni InformeFinal. No provisiona logins.

Cada perfil exige sus firmas exactas, membresía exclusiva y ausencia de SELECT/DML,
CREATE, roles propietarios o EXECUTE adicional EAI. Los nuevos perfiles también
comprueban owner/SECURITY DEFINER/search_path y rechazan secuencias y delegación
ADMIN/GRANT OPTION. No hay autodetección ni fallback. Una configuración cruzada
falla con 503 y cambiar un perfil con factory creada requiere otra instancia.
En v1 las cinco consultas nuevas devuelven 503 antes del SQL; Angular actual
requiere v2 o legacy14. El binario antiguo de nueve necesita transición coordinada.
Véase [perfiles y despliegue](../../tests/integration/PREFLIGHT_EAI_VERSIONADO.md).

Storage separado, sin recurrir a valores de InformeFinal:

- `ENTREGAS_ACADEMICAS_STORAGE_URL`: origen HTTPS del proyecto.
- `ENTREGAS_ACADEMICAS_STORAGE_KEY`: secreto solo backend.
- `ENTREGAS_ACADEMICAS_STORAGE_BUCKET`: por defecto `entregas-academicas`, diferente
  del bucket configurado de informes.

No se han creado variables externas, logins de despliegue ni buckets. El transporte
Storage existente admite parámetros explícitos; su llamada sin argumentos conserva
la política y configuración original. Bucket privado, MIME, límite y ausencia de
upsert siguen verificándose. JSON/consultas no requieren construir Storage.

## Escrituras, archivos y recuperación

Mutaciones JSON: `Idempotency-Key` UUID; campos estrictos y `extra=forbid`, fechas
ISO con offset, revisión esperada, longitudes y observaciones alineadas con SQL.
SQL controla estado EN_CURSO, apertura/plazo, revisión y asignación. No se duplican
transiciones académicas en Python.

Archivo: `Content-Type`, `Idempotency-Key`, `Version-Esperada`,
`Revision-Configuracion`, `Nombre-Archivo` codificado.

Contrato de nombre exclusivo de EAI: el cliente normaliza a NFC y utiliza
`encodeURIComponent` (UTF-8 con escapes `%HH`, no form-urlencoded). FastAPI admite
hasta 2400 caracteres ASCII de transporte, verifica escapes completos, decodifica
UTF-8 estricto **una sola vez** y normaliza NFC. El límite funcional es de 1 a 200
escalares Unicode canónicos, alineado con `char_length(nombre)` de PostgreSQL;
no son bytes ni unidades UTF-16. Nombres ASCII imprimibles sin escapes siguen
siendo compatibles. Un `+` no se convierte en espacio y `%25` representa un
porcentaje literal: no se realiza una segunda decodificación.

Se rechazan cabeceras duplicadas, UTF-8 inválido/surrogates, controles C0/C1,
separadores de línea/párrafo, marcas de dirección bidi y rutas `/` o `\`.
ZWJ/ZWNJ siguen permitidos para nombres Unicode legítimos. La extensión debe
coincidir con el MIME PDF/DOCX existente. Una cabecera ausente, vacía o mayor al
límite de transporte conserva el 400 genérico; nombres/codificación no válidos
producen 422 seguro, sin devolver el nombre recibido. El nombre nunca determina
una ruta de Storage: se conserva la clave interna del servidor y el flujo de
idempotencia. InformeFinal y su cabecera histórica no cambian en esta corrección.
El máximo del documento continúa siendo 10 MiB.

Orden de entrega:

1. Autorizar sesión y propiedad antes de leer; stream máximo 10 MiB.
2. Hash de bytes y reserva SQL confirmada en transacción corta.
3. Validación estructural PDF/DOCX reutilizada; rechazo definitivo 422 cancela solo
   la reserva. Fallos transitorios conservan el intento.
4. Subida privada sin upsert y comprobación explícita de bytes/hash.
5. Confirmación SQL con plazo/versión/asignación revalidados.

Replay confirmado no valida, sube ni confirma de nuevo. Una respuesta/commit incierto
no provoca repetición automática ni borrado compensatorio. Conservar UUID y consultar
GET del intento; mismo UUID/payload es la única recuperación de escritura permitida
por SQL. Un GET fallido no invalida la creación ya confirmada. Las mutaciones JSON
inciertas con actividad conocida se recuperan con GET de operación. Si se desconoce
el ID de una creación, se mantiene el replay explícito con misma clave/payload,
que SQL recupera sin insertar otra actividad.

Descarga: autorización SQL, Storage privado, tamaño/hash y segunda autorización
tras I/O. No liberar bytes si cambia permiso, identidad de documento o metadatos.
Responses públicas filtran objeto, hash, actor de entrega e idempotencia internos;
servicio valida relación/identidad antes de commit, además del response_model.
`no-store` y `nosniff`, nombre attachment seguro. Errores de validación 400 sin eco
sensible; estados SQL seguros 403/404/409/503 y errores de archivo 413/415/422/429.

## Validación y limitaciones

Pruebas nuevas: `test_entregas_academicas`, `test_entregas_academicas_http` y
`test_entregas_academicas_database`. Restauran overrides y patches; DB/proveedores
simulados en unitarias. No se conectan a Supabase.

Laboratorio adicional:

```bash
.venv/bin/python -B tests/integration/run_entregas_academicas_http.py --docker-local
```

Desde backend. Crea PostgreSQL 18.6 exclusivo con el runner de aislamiento existente,
red interna sin puertos, sin .env/URLs externas y limpieza por ownership. TestClient
no inicia servidor HTTP de red. JWT/contexto y ejecutor reales contra PostgreSQL
local; **Storage y validadores simulados**. Ejercita roles, programación/replay,
observaciones, PDF/DOCX del coordinador, concurrencia, HTTP incierto, revisiones y
reasignación durante descarga. No acredita parsers ni Storage reales.

Estado vigente de la validación local (2026-12-04): Python efectivo **3.12.16**,
dependencias declaradas disponibles y validación **PDF/DOCX aprobada**, incluido
el sandbox Bubblewrap original. El laboratorio final ejecutó **20/20 pruebas
integradas** con FastAPI, PostgreSQL 17.11, perfil v2, avisos persistidos y Storage
privado sustituto. Las regresiones backend y estructurales aprobaron **186/186**.
SQL: 216 aserciones de integridad, 118 de consultas, 47 de avisos, 38 comprobaciones
adversariales de preflight y nueve comprobaciones HTTP de perfiles; regresiones
SQL S4.3/S4.4 aprobadas. Son conjuntos distintos, no una suite global sumada.
Evidencia y límites: [validación integrada final](../../tests/integration/EAI_INTEGRACION_LOCAL_FINAL.md).

Antecedente histórico: hubo nueve errores de importación y un bloqueo DOCX por
Python 3.14 frente al empaquetado 3.12. La reparación autorizada de .venv con
Python 3.12.16 y las dependencias declaradas superó ese bloqueo, sin cambiar el
validador compartido. Se conserva el
[diagnóstico anterior](../../tests/integration/EAI_ARCHIVOS_VALIDACION.md).
TestClient/httpx mantiene una advertencia de deprecación; no se cambiaron versiones.

Los avisos transaccionales y las interfaces de los tres roles están implementados;
no hay emisión independiente desde FastAPI o Angular. Ninguna aprobación EAI se
consulta para finalizar una práctica. No se ha validado Supabase QA ni producción:
siguen pendientes proyecto aislado autorizado, permisos reales del aplicador y
ejecutores, bucket/políticas de Storage, limpieza operativa, Realtime, TLS/pooler,
runtime DOCX del host destino y ciclo Angular con sesión real. Las capacidades y
hora certificada del servidor no forman parte del contrato actual.

Las cuatro migraciones, dependencias y aplicación transaccional con envoltorio
PG17 están documentadas en la
[validación final](../../tests/integration/EAI_INTEGRACION_LOCAL_FINAL.md#migraciones-y-permisos)
y el [procedimiento del aplicador](../../tests/integration/EAI_POSTGRESQL17_APLICADOR.md).
La aplicación plana mediante CLI no está acreditada. Bloqueos DDL y rollback
compatible requieren revisión y autorización del destino; no borrar historial,
documentos ni avisos para revertir la aplicación.


La validación de consultas se documenta en
[EAI_CONSULTAS](../../tests/integration/EAI_CONSULTAS.md). El binario anterior de nueve no acepta ampliación de su rol a catorce.
La migración de perfiles permite coexistencia estricta del backend actualizado
con roles nuevos independientes y mantiene legacy14. La transición/rollback del
binario antiguo conserva su ventana coordinada; no se relajan ACL ni se elimina
historial. Véase [plan versionado](../../tests/integration/PREFLIGHT_EAI_VERSIONADO.md).
