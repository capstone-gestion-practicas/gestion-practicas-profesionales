# EAI — consultas autorizadas y paginación (2026-12-03)

**Evidencia histórica de la etapa de consultas.** Los fallos de dependencias y
pendientes de frontend/notificaciones descritos abajo pertenecen a esa ejecución;
se conservan sin alterar resultados ni expectativas. El estado vigente está en
[validación integrada final](EAI_INTEGRACION_LOCAL_FINAL.md): 20/20 integración
local y 186/186 backend, PDF/DOCX originales y cuatro migraciones aplicadas en
PG17 con el [procedimiento transaccional](EAI_POSTGRESQL17_APLICADOR.md).
Los perfiles estrictos se documentan en [preflights](PREFLIGHT_EAI_VERSIONADO.md).
No acredita Supabase QA, Storage real ni Realtime desplegado.

Implementación local, sin despliegue ni consultas Supabase. Se conserva la
[migración base](../../../supabase/migrations/20261203100000_entregas_academicas_individuales.sql)
y se añade
[20261203110000](../../../supabase/migrations/20261203110000_entregas_academicas_consultas.sql).

## Consultas y permisos

Esquema `entregas_academicas_privadas`; firmas nuevas:

| Función | Firma de parámetros |
| --- | --- |
| listar_actividades | práctica bigint, actor bigint, limit integer, offset bigint, estado text nullable |
| versiones_confirmadas | práctica bigint, actor bigint, actividad bigint, limit integer, offset bigint |
| historial_revisiones | práctica bigint, actor bigint, actividad bigint, limit integer, offset bigint |
| listar_eventos | práctica bigint, actor bigint, actividad bigint, limit integer, offset bigint |
| recuperar_gestion | práctica bigint, actor bigint, actividad bigint, clave uuid |

Cinco EXECUTE explícitos a `pl_eai_executor`. Ningún SELECT/DML de tabla o columna,
privilegio de secuencia, membresía ni permiso para `pl_s42_executor`. Helpers sin
EXECUTE cliente. Funciones SECURITY DEFINER, propietario existente NOLOGIN y
search_path fijo `pg_catalog, pg_temp`, tablas cualificadas y sin SQL dinámico.
Solo se concede temporalmente CREATE de esquema al propietario para transferir
funciones, revocándolo en la misma migración. No cambia funciones históricas.

El detalle conserva el contrato y la función `consultar` ya existentes. REST añade
GET base y `/{actividad}/versiones`, `/revisiones`, `/eventos` y
`/operaciones/{clave}`. Validación y roles usan las dependencias existentes; cada
función SQL verifica relación e identidad activas. Los resultados públicos se
validan también en FastAPI antes de commit y no serializan campos técnicos.

## Semántica

- Límite 1–100 (20), offset no negativo (0), `hay_mas` calculado con una selección
  de limit+1. Sin total global. Filtro opcional BORRADOR/PUBLICADA/CANCELADA antes
  del offset. IDs resuelven empates de apertura/inicio.
- Orden de actividades: apertura/ID ascendente; versiones: versión descendente;
  revisiones: inicio/UUID descendente; eventos: ID descendente.
- El estudiante multirrol sin relación profesional no ve borradores. Canceladas
  antes de publicar son invisibles; después de publicar conservan consulta.
- Eventos del estudiante comienzan en PUBLICADA; el snapshot `antes` de esa
  publicación es null. Profesionales actuales autorizados ven auditoría completa.
- Versiones devuelve únicamente confirmadas, con última revisión asociada; el
  historial de revisiones conserva también versiones anteriores/interrupciones.
- Recuperación de gestión solo para docente actual, actor original y recurso
  exacto. Misma clave para otra actividad/práctica, otro actor o un intento de
  archivo no se convierte en resultado de gestión. Devuelve 404/403 seguro.
- GET no recibe payload: devuelve el resultado original persistido. La comparación
  de mismo payload/rechazo de payload incompatible permanece en `gestionar`, sin
  repetir su lógica en Python. Si una creación perdió su ID antes de recibir HTTP,
  permanece disponible el replay con misma clave/payload.
- FINALIZADA permite estas lecturas autorizadas. No se consulta una aprobación
  EAI en cierre; no cambia ningún requisito de InformeFinal.

Lecturas usan el gate por práctica y locks de identidad existentes; la sesión HTTP
confirma y libera al terminar. El orden es determinista por consulta, pero offset
no es una instantánea entre peticiones: nuevas inserciones pueden mover páginas.
No prometer un universo inmutable ni presentar tamaño de página como total.

## Pruebas

- [SQL](entregas_academicas_consultas.sql): 105 actividades, límites/filtros/orden,
  roles y cuentas multirrol, aislamiento, borradores, proyecciones sin campos
  internos, snapshots, versiones, historial, replay, reasignación y FINALIZADA.
  Compara contenido de las cuatro tablas antes/después de GETs: sin escrituras.
- `test_entregas_academicas_consultas`: modelos, ámbito/orden/envelope inválidos,
  rutas, parámetros remotos, actor, recuperación y contrato de detalle preservado.
- Runners existentes ampliados para aplicar la migración nueva en PostgreSQL 18.6
  exclusivo. No aceptan URL remota ni leen .env; red interna sin puertos, sin
  descargar imágenes, con limpieza verificada de recursos propios.

Desde raíz, con autorización explícita para laboratorio:

```bash
python3 -B PracticaLink/backend/tests/integration/run_entregas_academicas.py --docker-local
```

Desde backend:

```bash
.venv/bin/python -B -m unittest tests.test_entregas_academicas tests.test_entregas_academicas_http tests.test_entregas_academicas_database tests.test_entregas_academicas_consultas -v
.venv/bin/python -B tests/integration/run_entregas_academicas_http.py --docker-local
```

## Límites de validación y despliegue futuro

El laboratorio SQL acredita autorización, locks e integridad de PostgreSQL local.
El laboratorio HTTP usa FastAPI y ejecutor real, pero simula Storage y validadores;
no acredita documentos ni políticas de Storage desplegadas. En esta ejecución faltaban pypdf,
defusedxml y Pillow; esos errores se mantuvieron sin editar expectativas. La
instalación posterior y nueva validación están en [EAI_ARCHIVOS_VALIDACION](EAI_ARCHIVOS_VALIDACION.md).

Migración y backend requieren coordinación: preflight antiguo rechaza los cinco
EXECUTE nuevos; preflight nuevo requiere las catorce firmas. Planificar una ventana
EAI o actualización coordinada; no modificar las ACL de InformeFinal para evitar
ese rechazo. No se ha ejecutado ningún despliegue. Pendientes de otras etapas:
notificaciones EAI, frontend, capacidades visuales y validación de archivos/Storage
reales en un entorno expresamente autorizado.

## Resultados registrados antes de corregir las dependencias

| Validación local | Resultado |
| --- | --- |
| Unitarias/HTTP EAI con mocks | 66 aprobadas, incluidas 19 nuevas de consultas |
| SQL base y ACL tras nueva migración | 212 aserciones aprobadas |
| SQL específico de consultas | 118 aserciones aprobadas |
| Controles adicionales SQL/concurrencia | 31 aprobados; incluye lectura paginada frente a actualización |
| Regresiones SQL S4.3/S4.4 originales | Aprobadas; funciones/ACL InformeFinal y cierre conservadas |
| FastAPI + PostgreSQL restringido real | 54 comprobaciones aprobadas; Storage y parsers simulados |
| Regresiones Python evaluación/cierre/informes | 68 aprobadas y 9 errores por pypdf/Pillow ausentes; formatos no pudo cargarse |

Los recursos Docker exclusivos se eliminaron al terminar. No se omiten ni cambian
las pruebas originales que fallan por dependencias. Los resultados no acreditan
Supabase desplegado ni validación real de PDF/DOCX.
