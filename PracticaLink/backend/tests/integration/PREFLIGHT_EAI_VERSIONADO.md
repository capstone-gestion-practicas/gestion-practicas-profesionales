# EAI — perfiles SQL estrictos y despliegue

Estado: implementado en repositorio; no desplegado. No se consultó Supabase.
El catálogo y consultas reales están en `app/entregas_academicas/database.py`.

## Defecto reproducido antes de corregir

La migración `20261203100000` concede nueve funciones a `pl_eai_executor`.
`20261203110000` agrega cinco al mismo rol. El backend antiguo rechaza cualquier
EXECUTE adicional y el actual exige las catorce: no son intercambiables.
El laboratorio reproduce las cuatro combinaciones con cada esquema real.

| Esquema/ACL originales | Preflight antiguo (9) | Preflight anterior actual (14) |
| --- | --- | --- |
| Solo primera migración EAI | Acepta | Rechaza |
| Consultas y avisos aplicados, rol con 14 | Rechaza | Acepta |

No se elimina esa protección ni se acepta un superset para ocultar el conflicto.

## Estrategia elegida

Perfiles con roles independientes, sin modificar el rol ya utilizado por las
instancias actuales. La nueva migración **aditiva**
`20261204100000_entregas_academicas_perfiles_sql.sql` crea los dos roles NOLOGIN,
NOINHERIT, sin privilegios administrativos, y concede solamente USAGE del esquema
privado y EXECUTE de las firmas aprobadas. Ninguna membresía entre los perfiles.
No cambia propietarios, funciones de negocio, RLS, InformeFinal o cierre.

| Configuración `ENTREGAS_ACADEMICAS_SQL_PROFILE` | Rol exclusivo del login | Firmas exactas |
| --- | --- | --- |
| `legacy14` (default conservado) | `pl_eai_executor` | Las 14 actuales |
| `v1` | `pl_eai_executor_v1` | Las 9 originales |
| `v2` | `pl_eai_executor_v2` | Las 14 actuales |

El default es estático para conservar la configuración anterior, **no** detección
automática de permisos. El valor desconocido se rechaza al cargar Settings.
Un perfil/login cruzado, firma ausente o privilegio extra falla con 503 seguro;
no se prueba otro perfil ni la conexión general. Cambiar perfil en un proceso con
factory ya creada falla cerrado; requiere reiniciar una nueva instancia.

Los perfiles nuevos conservan los controles previos de membresía exclusiva,
CREATE, privilegios administrativos, SELECT/DML/columnas y EXECUTE extra sobre
funciones EAI. Añaden comprobación de rol NOLOGIN/NOINHERIT, owner `pl_eai_owner`,
SECURITY DEFINER, retorno jsonb y search_path exacto `pg_catalog, pg_temp` en todas
las firmas. Rechazan privilegios sobre secuencias, EXECUTE WITH GRANT OPTION y
membresías administrables (ADMIN OPTION). Modificar estos metadatos exige revisar
el contrato explícitamente. `legacy14` conserva su preflight anterior intacto.

El login se provisiona aparte, exclusivamente backend, con una única membresía
INHERIT en el rol correspondiente, sin ADMIN OPTION ni privilegios directos.
No conceder perfiles a anon/authenticated/service_role ni usuarios académicos.
La migración no crea logins, claves ni configuraciones externas. Los roles nuevos
no reciben capacidades superiores a las catorce ya existentes ni helpers,
mantenimiento, SELECT/DML, secuencias, emisor de avisos o funciones de InformeFinal.

El servicio recibe la allowlist desde la sesión validada. En `v1`, los cinco
endpoints de consultas nuevas responden 503 antes de intentar su SQL; no se simula
su disponibilidad ni se altera OpenAPI. Las operaciones respaldadas por las nueve firmas originales conservan
URLs, parámetros, autorización, idempotencia y reglas académicas. Angular actual
necesita `v2` o `legacy14`; no debe apuntarse al perfil limitado `v1`.

**Importante:** `v1` es un perfil explícito del backend actualizado, no una
adaptación automática del binario antiguo. Ese binario exige el rol original y
sigue rechazándolo si tiene catorce firmas. No se le concede herencia amplia ni
se le cambia la allowlist de forma oculta. Su primera transición es coordinada.

## Matriz de perfiles en el esquema completo

| Login/rol efectivo | `legacy14` | `v1` | `v2` |
| --- | --- | --- | --- |
| Solo `pl_eai_executor` (14) | Acepta | Rechaza | Rechaza |
| Solo `pl_eai_executor_v1` (9) | Rechaza | Acepta | Rechaza |
| Solo `pl_eai_executor_v2` (14) | Rechaza | Rechaza | Acepta |
| Dos perfiles, owner, CREATE, SELECT o EXECUTE no autorizado | Rechazo conforme al contrato; sin fallback | Rechaza | Rechaza |

La existencia de funciones v2 en el esquema no habilita a v1 para ejecutarlas.
La separación controla versiones del ejecutor, no crea nuevos permisos de Docente,
Estudiante o Gestor: PostgreSQL conserva su autorización por actor y relación vigente.

## Orden de despliegue autorizado futuro

Primero identificar el estado REAL del destino, sus procesos y aplicador; no
inferirlo de archivos. Verificar respaldo, capacidades DDL y ventana de locks de
migraciones anteriores. Aplicar cada conjunto de DDL/ACL atómicamente; no publicar
concesiones parciales ni cambios de propietario intermedios.

### Destino existente con catorce firmas

1. Mantener instancias actuales con su login/rol original y `legacy14`.
2. Aplicar, después de las tres EAI anteriores, la migración de perfiles. No revoca
   ni amplía ACL del rol original; no necesita cambiar su configuración en vivo.
3. Provisionar un login exclusivo v2, verificar preflight real, aislamiento y
   autorización con datos QA sintéticos; conservar el login original para rollback.
4. Arrancar una instancia nueva con `v2` y su conexión propia; probar y cambiar
   tráfico solo tras comprobar compatibilidad. No modificar Settings de un proceso
   en marcha. Una instancia con `v1` y otro login puede convivir si su cliente usa
   únicamente las operaciones originales, sin compartir identidades SQL.
5. Retirar gradualmente instancias antiguas después de validación. Este cambio no
   retira el rol original automáticamente.

### Destino inicial con nueve firmas / binario antiguo

1. Acordar mantenimiento del tráfico EAI y terminar/drenar las solicitudes en vuelo.
   No ejecutar una transición parcial con escrituras que puedan quedar inciertas.
2. Aplicar en orden consultas `20261203110000`, avisos `20261203120000` y perfiles
   `20261204100000`, después de la base `20261203100000`. Las dependencias históricas
   de InformeFinal/asignación/cierre deben estar previamente verificadas.
3. Provisionar el login v2 y desplegar backend actualizado con perfil v2. Reabrir
   EAI tras probar preflight, recuperación idempotente y regresiones.
4. No prometer rolling sin interrupción del binario antiguo: al ampliar su rol a
   catorce, su preflight de nueve deja de aceptar. Cambiarlo a `v1` implica desplegar
   el backend actualizado con login nuevo, no renombrar una variable del binario viejo.

### Despliegue parcial y rollback

- Backend v2 antes de roles/funciones/configuración compatibles: 503, sin fallback
  ni escritura de negocio. Perfil desconocido: error de configuración al arrancar.
- Migración de perfiles antes del backend nuevo: el backend actual de catorce sigue
  funcionando; su rol no cambia. Un binario de nueve sobre rol ampliado NO funciona.
- Backend v1 frente a firmas ausentes/extra o login v2: rechazo; no habilitar por
  conteo aproximado, SQL con comodines o grants temporales sobre tablas.
- Fallo antes del commit DDL: rollback del lote, verificar catálogo/ACL y no avanzar.
- Después del commit, conservar migraciones, historial, avisos, idempotencia y
  Storage. Rollback de aplicación hacia el artefacto anterior de catorce y su login
  original; ambos perfiles estaban disponibles sin mutar el rol anterior.
- Volver al binario antiguo de nueve NO es un rollback directo: requiere ventana,
  retirar consumidores de catorce sobre el rol original y una reducción de ACL
  adicional, explícitamente revisada/autorizada. No se implementa esa revocación
  automática ni se deshace el esquema mediante DROP/CASCADE.

## Pruebas y alcance de evidencia

Desde backend, usando únicamente Docker local aislado (imagen ya disponible):

```bash
.venv/bin/python -B tests/integration/run_entregas_academicas_preflights.py --docker-local --solo-reproduccion
.venv/bin/python -B tests/integration/run_entregas_academicas_preflights.py --docker-local
```

El runner reutiliza LocalPostgres: verifica socket Unix, red interna sin puertos,
imagen PostgreSQL 18.6 existente, recursos propios y su eliminación. No lee `.env`,
no recibe URLs externas, no descarga herramientas ni accede a Supabase. Prueba:

- Esquemas reales de nueve/catorce; matriz cruzada de perfiles, roles y logins.
- Principals LOGIN sintéticos y conexiones SQLAlchemy autenticadas reales; FastAPI
  consulta detalle/listado, deniega el listado v1 y rechaza perfiles cruzados.
  El contexto académico JWT/roles está simulado, pero SQL reautoriza el actor real
  de la fixture. No Storage ni proveedores en esta prueba HTTP.
- Mutaciones transaccionales de ACL/metadatos, revertidas: tablas, columnas,
  secuencias, helpers, CREATE, membresías, ADMIN/GRANT OPTION, bypass, SECURITY
  INVOKER, owner o search_path alterados y funciones faltantes. Se prueban también
  SELECT/ejecución directa efectivamente denegados.
- Fixtures EAI originales sin debilitar expectativas; SQL S4.3/S4.4 y preflight
  InformeFinal reales. Definiciones y ACL de InformeFinal/cierre y privilegios
  originales EAI comparados antes/después.

Pruebas unitarias `test_entregas_academicas_perfiles` comprueban selección exacta,
configuración inválida, factory fijada por perfil, 503 sin fallback y allowlist del
servicio. Se conservan las regresiones del dominio, documentos y evaluación.

No acredita un rolling completo de dos servidores externos ni los permisos del
aplicador Supabase. El proyecto declara PostgreSQL 17; el laboratorio 17.11 con aplicador restringido
ya fue validado localmente: ver [procedimiento y límites](EAI_POSTGRESQL17_APLICADOR.md).
Resta acreditar permisos, envoltorio y entorno QA reales. No se ha desplegado ninguna migración ni
provisionado un login real. InformeFinal conserva su conexión y permisos.

## Resultado de esta ejecución (2026-12-04)

- Reproducción con esquemas inicial/completo y ambas consultas originales: aprobada.
- Matriz 3 × 3 de perfiles/roles, principals restringidos y 38 comprobaciones
  negativas de privilegios/metadatos: aprobadas en PostgreSQL 18.6 real.
- Regresiones SQL posteriores a la migración: 216 EAI y 118 consultas aprobadas;
  S4.3/S4.4, preflight InformeFinal y comparaciones de funciones/ACL aprobados.
- Nueve comprobaciones FastAPI con LOGIN/SQLAlchemy/PostgreSQL reales: aprobadas;
  contexto académico simulado, sin Storage ni conexiones externas.
- 170 pruebas backend focalizadas: aprobadas (perfiles, EAI, nombres Unicode,
  InformeFinal, formatos, sandbox DOCX real y evaluación). DB/Storage simulados
  en unitarias. Ejecución con `.venv/bin/python -B -`, unittest y DotEnv desactivado.
- Sintaxis Python y `git diff --check`: aprobados. Sin tests/build Angular porque
  no se modificó frontend. No se cambiaron dependencias ni migraciones anteriores.

Archivos de la etapa: migración de perfiles; config.py; database.py, routes.py,
service.py y README.md del dominio; BACK_CONTEXT.md; pruebas
`test_entregas_academicas_perfiles.py`, `test_entregas_academicas_database.py`;
runner `run_entregas_academicas_preflights.py` y este documento.
