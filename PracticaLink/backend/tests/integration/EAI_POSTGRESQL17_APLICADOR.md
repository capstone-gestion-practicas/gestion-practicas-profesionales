# EAI — PostgreSQL 17 y aplicador no superusuario

Estado: validación LOCAL aprobada con procedimiento transaccional explícito;
**no acredita aplicación plana con `supabase db push`, permisos QA ni despliegue**.
Fecha: 2026-12-04. Motor observado: PostgreSQL 17.11 (Debian 17.11-1.pgdg13+2),
imagen `postgres:17` ya presente, sin descargas ni acceso remoto.

## Procedimiento y alcance

```bash
# Desde backend, solo con autorización para laboratorio Docker local:
.venv/bin/python -B tests/integration/run_entregas_academicas_pg17.py --docker-local
# Incluye FastAPI, parsers originales PDF/DOCX, Storage sustituto y avisos:
.venv/bin/python -B tests/integration/run_entregas_academicas_pg17.py --docker-local --archivos
.venv/bin/python -B -m unittest tests.test_eai_aplicador_pg17 -v
```

Resultados del ciclo integrado y límites frente a Supabase:
[Validación local final](EAI_INTEGRACION_LOCAL_FINAL.md).

El runner reutiliza LocalPostgres: socket Unix local, red interna, sin puertos
publicados, volumen nombrado exclusivo y comprobación de ownership antes de borrar.
Rechaza montajes de volumen adicionales no registrados. PG17 monta el volumen en
`/var/lib/postgresql/data`; PG18 en `/var/lib/postgresql`. Solo elimina sus recursos.
No lee .env ni recibe conexiones externas. La imagen debe existir previamente.

Se reproducen las migraciones históricas hasta `20261113100000`, con roles base,
`auth.jwt()` de fixture y objetos académicos. El bootstrap administrativo prepara
la propiedad DDL de los objetos previos y datos sintéticos; no ejecuta archivos EAI.
El aplicador utiliza su propia sesión `psql -U eai_qa_aplicador`, sin SET ROLE a
postgres. El socket interno del contenedor es de confianza; no acredita IAM,
contraseñas, TLS o pooler del destino. Los logins runtime del laboratorio HTTP
sí se conectan realmente mediante SQLAlchemy y credenciales sintéticas.

Orden aplicado por el NO SUPERUSER:

1. `20261203100000_entregas_academicas_individuales.sql`, con envoltorio indicado abajo.
2. `20261203110000_entregas_academicas_consultas.sql`.
3. `20261203120000_entregas_academicas_notificaciones.sql`.
4. `20261204100000_entregas_academicas_perfiles_sql.sql`.

Los cuatro archivos originales se conservan íntegros. No se sustituyen funciones
de cierre ni se añade ningún seguimiento al requisito documental final.

## Defectos/prerrequisitos reproducidos

| Prueba negativa | Resultado real | Resolución mínima probada |
| --- | --- | --- |
| CREATEROLE sin SET/INHERIT de los roles creados | `must be able to SET ROLE pl_eai_owner` | `SET LOCAL createrole_self_grant='inherit,set'` durante cada transacción |
| Self-grant correcto, nuevo owner sin CREATE public | `permission denied for schema public` | CREATE temporal únicamente para pl_eai_owner al cambiar propietarios; retirar antes de commit |
| Aplicador sin CREATEROLE | `permission denied to create role` | CREATEROLE temporal en el operador DDL, nunca en ejecutores API |
| Aplicador sin GRANT OPTION de CREATE public | `CREATE_TEMPORAL_NO_CONCEDIDO` | Capacidad temporal de conceder CREATE en ese esquema; no GRANT ALL ni PUBLIC CREATE |
| Aplicador sin propiedad de fn_listar_notificaciones | `must be owner of function fn_listar_notificaciones` | Delegación DDL sobre esa función preexistente; EXECUTE no basta |
| Retirada genérica de membresías del creador | RESTRICT por dependencias de autoconcesiones | Retirar primero autogrants SET/INHERIT según grantor, luego ADMIN del creador; sin CASCADE |

En los cuatro fallos iniciales se verificó rollback de tablas Y roles. El fallo
tardío de la migración de avisos también revirtió columnas, índices/políticas/
trigger y propietario emisor creado por esa transacción: no quedaron referencias
nuevas ni roles parciales. La actividad/eventos anteriores y los avisos legacy
permanecieron disponibles. La retirada final del operador quedó aprobada.

## Corrección operativa, sin editar migraciones históricas

Una migración posterior no puede arreglar el primer ALTER OWNER si la migración
inicial aborta antes. No se creó un parche posterior ficticio ni se alteró esa
migración. Se añadió `eai_aplicador_pg17.envolver_inicial()`:

- Conserva todas las sentencias y su orden, incluida la creación de los tres roles.
- Tras esas declaraciones, comprueba identidad no superusuario/no BYPASS, SET y
  USAGE del propietario y ausencia de CREATE public ambiental en el nuevo owner.
- Concede CREATE public únicamente a pl_eai_owner, ejecuta el resto original y lo
  revoca antes del commit. Comprueba la retirada efectiva.
- Rechaza un prefijo/marcador cambiado: no transforma arbitrariamente SQL futuro.
- Todo sucede en una única transacción con ON_ERROR_STOP. Un fallo revierte también
  la concesión temporal, sin usar otro principal para completar esa migración.

Esto es un envoltorio ADITIVO del procedimiento de aplicación, **no una nueva
migración del historial ni una modificación de contratos**. No debe confundirse
el éxito del laboratorio con el de un CLI que ejecute cada archivo sin ese paso.
Si QA exige migraciones planas, sigue bloqueado hasta acordar una estrategia
versionada de preparación/base aún no desplegada o adaptar su aplicador. No marcar
versiones manualmente ni reescribir migraciones aplicadas. No usar superusuario,
BYPASSRLS ni herencia de postgres para eludir el defecto.

## Permisos requeridos frente a efectivos

El modelo distingue bootstrap administrativo local, operador DDL y logins API.
El operador DDL es de confianza y temporal: la propiedad de tablas permite alterar
políticas/datos. No es un rol apropiado para una API. CREATEROLE es una facultad del
cluster sin restricción nativa por prefijo de nombre; QA debe autorizarla expresamente
para su operador o bloquear este procedimiento. No se le concede superusuario.

| Capacidad del aplicador | Requerida/efectiva durante aplicación | Retirada/aislamiento |
| --- | --- | --- |
| SUPERUSER / BYPASSRLS / CREATEDB / REPLICATION | No / false | False también al finalizar |
| CREATEROLE | Sí / true, demostrado por rechazo al quitarlo | NOCREATEROLE al finalizar |
| CREATE en la BDD actual | Sí, crear el esquema privado | Revocado al finalizar |
| USAGE y CREATE public con GRANT OPTION de CREATE | Sí, objetos y transferencia temporal de propietario | CREATE/GO retirados al finalizar |
| Control de propietario de diez tablas preexistentes | Sí, mediante eai_qa_ddl_owner: usuario, usuario_rol, rol, practica, estudiante, estado_practica, tipo_documento, documento, cierre_practica, notificacion | Membresía retirada; no se entrega a runtime |
| Control de propietario de fn_listar_notificaciones(bigint) | Sí, para CREATE OR REPLACE; se probó rechazo sin él | Permanece en owner DDL NOLOGIN; no se cambia el cierre |
| SET/INHERIT de roles EAI recién creados | Sí, local al procedimiento del creador | Se revocan membresías/autogrants según grantor |
| CREATE public de pl_eai_owner | Solo temporal dentro de la primera transacción | False al commit, comprobado |
| Membresía postgres / pg_read_all_data / pg_write_all_data | No / false | No se concede |
| Login del operador | Solo sesión local de migración | NOLOGIN y sin membresías al finalizar |

En la fixture el administrador cambió la propiedad DDL de los diez objetos previos
y de la función de bandeja a un propietario limitado. **No se propone replicar
esos ALTER OWNER automáticamente en QA**: allí deben identificarse los propietarios
autorizados, las membresías y la política operativa. Si no se puede delegar el DDL
sin asumir un rol excesivo, detener y revisar con el equipo. Ningún permiso del
aplicador se comparte con los logins de v1/v2/legacy14 o InformeFinal.

El esquema privado conserva al operador retirado NOLOGIN como propietario, igual
que una creación normal por un aplicador. No se cambia silenciosamente su dueño ni
se amplía CREATE de pl_eai_owner. QA debe decidir y registrar el propietario DDL
persistente. La retirada no promete eliminar un rol que aún posee un esquema.

Las cuatro tablas EAI quedaron con owner pl_eai_owner, RLS y FORCE RLS. Los perfiles
validaron owner/SECURITY DEFINER/search_path de sus funciones, allowlists, rechazo
de SELECT/DML, helpers, secuencias y ADMIN/GRANT OPTION. Los preflights volvieron a
aprobar después de retirar las membresías del aplicador. InformeFinal y cierre
conservaron definiciones/ACL; se comprobaron sus regresiones y preflight reales.

## Bloqueos medidos sobre datos sintéticos

Escenario: 10.000 avisos legacy, una actividad y eventos previos a activar el emisor.
No representa volumen, distribución, concurrencia, hardware ni cardinalidad EAI de QA.
Los índices parciales de referencias nuevas estaban vacíos. No se estima un tiempo
para Supabase a partir de este experimento.

Ejecución final PG17.11:

- 74,37 ms de tiempo cliente desde lanzar psql hasta READY tras el DDL. Incluye
  transporte Docker/cliente; NO es una medición aislada de CPU del servidor.
- Después se retuvo la transacción deliberadamente 1.534,06 ms para observar locks.
- Sobre notificacion se observaron AccessExclusiveLock, ShareRowExclusiveLock,
  ShareLock y AccessShareLock concedidos.
- Una lectura con authenticated y una escritura legacy con el operador quedaron
  esperando Lock; ambas terminaron con 57014 por statement_timeout de 700 ms.
- Tras commit la lectura volvió a funcionar. No se enviaron avisos externos.

La pausa es instrumentación y no debe sumarse como duración natural de la migración.
Las columnas, CHECK/FK e índices ordinarios comparten una transacción, por lo que
el bloqueo exclusivo puede durar hasta su commit. También hay DDL en objetos
académicos compartidos. Planificar mantenimiento del tráfico afectado, drenar
escrituras y medir con datos representativos autorizados. Usar lock_timeout y
statement_timeout del aplicador, abortando el lote completo si no alcanza el SLA.
Índices CONCURRENTLY/constraints NOT VALID exigirían otro plan revisado; no se
introducen unilateralmente ni se rompe la atomicidad de los grants.

## Resultados y diferencias respecto a PostgreSQL 18

- PG17.11: 216 integridad EAI, 118 consultas, 47 avisos y 38 comprobaciones negativas
  de perfiles aprobadas. Historial previo no generó backfill.
- Nueve comprobaciones FastAPI con PostgreSQL/logins reales aprobadas; contexto
  académico simulado, sin Storage. Los clones de pruebas copian el esquema ya
  aplicado por el operador, no ejecutan migraciones EAI con postgres.
- SQL S4.3/S4.4, cierre e InformeFinal: aprobados. Hash lógico de funciones y ACL
  de InformeFinal/cierre iguales antes/después.
- Cuatro pruebas unitarias del envoltorio aprobadas; sintaxis y diff-check aprobados.
- PG18.6: se repitió el laboratorio de perfiles tras el ajuste de infraestructura;
  matriz, 38 negativos, 216+118 regresiones, nueve HTTP y regresiones académicas
  aprobados. Los defaults del laboratorio anterior conservan versión exacta 18.6.

No se observó incompatibilidad funcional de los contratos SQL EAI entre 17 y 18.
El layout del volumen Docker sí difiere. Los rechazos de propiedad aparecieron al
sustituir al aplicador superusuario anterior; no se presentan como una regresión
exclusiva del motor 17. El laboratorio 18 anterior usaba superusuario para DDL y
no acreditaba estos prerrequisitos. No se ha demostrado paridad de configuración
con un proyecto Supabase real, sus extensiones, propietarios o políticas operativas.

## Aplicación futura y rollback

1. Revisar propietarios/ACL, versión, hashes y ledger reales del QA autorizado,
   capacidad de la herramienta para aplicar el envoltorio atómico y aprobación
   del operador CREATEROLE/propietario DDL. Si faltan, no ejecutar.
2. Respaldar, acordar ventana y tiempos máximos, drenar tráfico afectado y registrar
   las identidades SQL. Preparación administrativa separada de aplicación EAI.
3. Aplicar en orden los cuatro archivos con el rol restringido y envoltorio inicial,
   verificando usuario efectivo y retiro de CREATE temporal. No publicar lotes a medias.
4. Comprobar RLS/ACL/preflights, actividad histórica, permisos por rol, reintentos,
   notificaciones y cierre original; luego conectar backend con perfil/login coherentes.
5. Retirar permisos temporales/membresías del operador en orden de grantor, NOLOGIN
   y NOCREATEROLE. Mantener auditoría de la propiedad del esquema y del owner DDL.

Un fallo dentro del lote revierte DDL/roles/grants de esa transacción; se verificó
al principio y al final de la migración de avisos. No revierte archivos en Storage
ni otras transacciones ya confirmadas. Tras un commit, conservar esquema/datos,
historial, avisos e idempotencia; rollback de aplicación hacia un artefacto/login
compatible (legacy14 o perfil explícito). Volver al binario de nueve requiere su
ventana y revisión de ACL, como indica PREFLIGHT_EAI_VERSIONADO.md. Nunca DROP
CASCADE, restauración parcial o debilitamiento de permisos para forzar aceptación.

Pendientes bloqueantes para QA: autorización/mapeo de propietarios reales,
compatibilidad del aplicador con el envoltorio, política del propietario NOLOGIN
persistente y medición de bloqueos/SLA con datos autorizados. Storage/Realtime y
el ciclo con documentos reales desplegados siguen requiriendo validación integrada.
