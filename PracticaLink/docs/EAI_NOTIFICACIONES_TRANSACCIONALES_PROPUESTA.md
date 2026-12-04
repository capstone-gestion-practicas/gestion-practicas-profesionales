# EAI: avisos transaccionales

Estado: **implementado en repositorio y validado en laboratorio local; no desplegado**.
No se consultó Supabase ni se presume el estado de una base remota.

## Contrato implementado

La migración aditiva `20261203120000_entregas_academicas_notificaciones.sql`
depende de las dos migraciones EAI anteriores y de la bandeja existente.
El trigger AFTER INSERT de `evento_academico` persiste estos avisos en la misma
transacción que la transición académica:

| Evento | Tipo de notificación | Destinatario vigente |
| --- | --- | --- |
| PUBLICADA | ENTREGA_ACADEMICA_PUBLICADA | Estudiante propietario activo, con rol ESTUDIANTE activo |
| ENTREGA_CONFIRMADA | ENTREGA_ACADEMICA_ENTREGADA | Docente activo asignado, con rol DOCENTE activo; sin autorrevisión |
| REVISION_RESUELTA | ENTREGA_ACADEMICA_REVISADA | Estudiante propietario activo, tanto APROBADO como CON_OBSERVACIONES |

No se emiten avisos por reservas, lecturas, cancelaciones, prórrogas o revisiones
interrumpidas. No hay backfill, correos ni push añadidos. Sin destinatario elegible
se conserva el evento, sin inventar un reemplazo. Reasignar no reenvía avisos
históricos; una entrega posterior se dirige a la asignación vigente.

Un fallo de INSERT del aviso revierte la transición y su evento. No se captura
para ocultarlo. El reintento de las funciones académicas conserva sus claves y
respuestas originales, sin nuevos eventos. Además, un índice único parcial
`(id_evento_academico,id_usuario)` protege la deduplicación sin actualizar avisos
ya leídos. La reserva y el objeto de Storage previos a confirmar siguen teniendo
su recuperación independiente; la transacción SQL no revierte Storage.

## Referencias y compatibilidad

`notificacion` incorpora `id_actividad_academica` e `id_evento_academico`, ambos
nullable. CHECK y FK compuestas mantienen coherencia evento–actividad–práctica;
las referencias académicas usan ON DELETE RESTRICT. Históricos conservan la
pareja null, sin referencias fabricadas.

`fn_listar_notificaciones(bigint)` conserva firma, ACL, contador de no leídas,
límite de 100 y orden descendente por id; añade los dos campos a su proyección.
`NotificacionResponse` y TypeScript los admiten como opcionales. Los endpoints
GET/PATCH de la bandeja, identidad autenticada y marcado de lectura no cambian.
FastAPI/Angular **no emiten** estos avisos: no existe una segunda escritura tras
el commit académico.

## Privilegios

`pl_eai_notificacion_owner` es NOLOGIN, NOINHERIT, sin BYPASSRLS, membresías,
CREATE final, DML académico ni acceso a documentos/Storage. Tiene USAGE de los
dos esquemas, SELECT de columnas de enrutamiento y estado, INSERT de siete
columnas de notificacion y USAGE de su secuencia. ON CONFLICT necesita únicamente
SELECT de id_evento_academico/id_usuario. No puede leer títulos/mensajes ni
credenciales. RLS habilita las lecturas internas mínimas y restringe INSERT por
tipo de evento, referencias, destinatario, rol y relación vigentes.

`entregas_academicas_privadas.notificar_evento()` es SECURITY DEFINER con
search_path `pg_catalog,pg_temp` y referencias calificadas. Se revoca EXECUTE de
PUBLIC, anon, authenticated, service_role y ejecutores API. El trigger es el único
punto de emisión. El ejecutor EAI conserva exactamente sus 14 firmas; no obtiene
SELECT/INSERT sobre tablas ni membresía del emisor. InformeFinal y cierre
conservan definiciones/ACL; los seguimientos nunca participan en FINALIZADA.

## Navegación

Solo se admiten ids positivos seguros y la pareja de referencias completa de los
tres tipos EAI. Angular Router utiliza destinos enumerados existentes:

- Estudiante: `/estudiante/mi-practica`, solo para su práctica actual y avisos de
  publicación/resolución. Una práctica histórica distinta queda informativa: el
  contrato actual no garantiza un destino histórico del estudiante.
- Docente: `/docente/practicas/:id`, para aviso de entrega, dentro del espacio Docente.
- Gestor: `/practicas/:id`, únicamente consulta dentro del espacio Gestor. No se
  generan avisos nuevos para este rol; permite consultar avisos de cuentas multirrol.
- Administrador: sin acción EAI implícita en su espacio.

Query params enumerados: `actividad_academica` y `evento_academico`; no se usan
URLs ni identificadores extraídos de mensajes. La referencia de evento es contexto
histórico, no una autorización, resultado vigente o selección de versión documental.
El GET del detalle vuelve a autorizar y comprobar la relación de la actividad con
la práctica. No se inventa una fila si está fuera de la página ni se alteran
filtros/contadores. Reasignación, falta de permisos y 401/403/404 retiran el detalle.

Cambiar el aviso selecciona y consulta el estado actual; otro evento de la misma
actividad también lo actualiza. Los borradores mantienen su confirmación de
descarte y las operaciones inciertas impiden cambiar de actividad. Un botón explícito
permite recuperar el aviso después de resolver ese bloqueo. Generaciones de lectura
e identidad cancelan/ignoran respuestas anteriores. El marcado de lectura usa el
flujo existente, deduplica clics en curso y conserva no leída ante fallo.

## Verificación y despliegue pendiente

- `backend/tests/integration/run_entregas_academicas_notificaciones.py --docker-local`:
  PostgreSQL 18.6 desechable, socket Docker local, red interna sin puertos publicados,
  recursos propios eliminados al finalizar. Prueba eventos/avisos persistidos,
  rollback forzado y explícito, repetición concurrente, RLS/ACL, destinatarios,
  reasignación, referencias históricas, lectura y preflights reales. Conserva las
  regresiones SQL de evaluación y listado docente. Usa metadatos documentales
  sintéticos: no acredita análisis de archivos ni Storage real.
- Pruebas FastAPI: HTTP con DB/proveedores simulados, referencias opcionales,
  whitelists de respuesta, roles e identidad al listar/marcar lectura.
- Pruebas Angular: API simulada, componentes renderizados y Router real para
  selección contextual, errores de autorización, respuestas tardías y borradores.
  No acreditan integración con Supabase, Storage o Realtime desplegados.

Orden de despliegue futuro: revisión humana de ACL y transacción de migración →
FastAPI → Angular → validación integrada autorizada con datos aislados. No requiere
ampliar los ejecutores. Revisar privilegios efectivos y RLS del entorno antes de
aplicar; no ejecutar la migración parcialmente. Clientes anteriores ignoran las
referencias nuevas. Eliminar posteriormente esta migración requeriría una estrategia
explícita de conservación de avisos y FK, nunca borrar historial automáticamente.

## Resultados de esta etapa (2026-12-03)

- PostgreSQL 18.6 real local: 47 aserciones nuevas; 212 comprobaciones de base
  previas a migrar para verificar ausencia de backfill. En una segunda base nueva,
  216 comprobaciones EAI y 118 de consultas aprobadas después de instalar el emisor;
  replay concurrente, rollback explícito y reasignación concurrente con espera
  de bloqueo observada. Preflights reales EAI/InformeFinal aprobados, definiciones
  y ACL del cierre intactas; regresiones SQL S4.3/S4.4 aprobadas.
- FastAPI: 139 pruebas aprobadas de notificaciones, EAI, informes y evaluaciones;
  DB/Storage/proveedores simulados. Se desactivó la lectura de `.env` y se utilizaron
  exclusivamente parámetros sintéticos al ejecutar unittest.
- Angular: 300 pruebas focalizadas aprobadas antes de añadir la regresión de otro
  evento de la misma actividad; suite completa final **1.741 aprobadas**.
  Karma/ChromeHeadless y Router reales, API simulada.
- `NG_CLI_ANALYTICS=false npm run build`: aprobado. Persisten advertencias de
  bundle inicial (1,39 MB frente a 1,20 MB) y SCSS anteriores. Sin nuevos estilos,
  dependencias ni cambios de presupuestos.
- `git diff --check`: aprobado; comprobación adicional sin espacios finales en
  archivos nuevos. Hashes de migraciones anteriores y componentes protegidos
  conservados respecto al inicio de la tarea.

Comandos: desde backend, `.venv/bin/python -B -` con
`unittest.defaultTestLoader.loadTestsFromNames(...)` y `TextTestRunner` para
`tests.test_notificaciones_eai`, `tests.test_notificaciones_permisos`,
`tests.test_entregas_academicas{,_consultas,_database,_http}`,
`tests.test_informes{,_formatos}` y `tests.test_evaluaciones{,_database}`
(expandidos como módulos individuales; se anuló DotEnvSettingsSource).
Laboratorio: `.venv/bin/python -B tests/integration/run_entregas_academicas_notificaciones.py --docker-local`.
Desde frontend: `NG_CLI_ANALYTICS=false CHROME_BIN=/usr/bin/chromium npm test -- --watch=false --browsers=ChromeHeadless`.

Pendiente: validación integrada autorizada en un entorno desplegado y aislado,
incluidos Realtime/Storage y destinatarios reales de QA. Índices/FK/ALTER TABLE
requieren revisar locks y volumen de la bandeja antes de un despliegue. No existe
backfill ni reversión destructiva automática. Todos los recursos Docker creados
por este laboratorio fueron eliminados; no se tocaron otros entornos.

## Archivos de esta etapa

- `PracticaLink/backend/app/BACK_CONTEXT.md`
- `PracticaLink/backend/app/schemas/notificacion.py`
- `PracticaLink/backend/tests/integration/entregas_academicas_notificaciones.sql`
- `PracticaLink/backend/tests/integration/run_entregas_academicas_notificaciones.py`
- `PracticaLink/backend/tests/test_notificaciones_eai.py`
- `PracticaLink/docs/EAI_NOTIFICACIONES_TRANSACCIONALES_PROPUESTA.md`
- `PracticaLink/frontend/src/app/APP_CONTEXT.md`
- `PracticaLink/frontend/src/app/features/entregas-academicas/README.md`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-aviso-contexto.spec.ts`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-aviso-contexto.ts`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-aviso-routing.spec.ts`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-consulta-gestor.html`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-consulta-gestor.ts`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-docente.html`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-docente.ts`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-estudiante.html`
- `PracticaLink/frontend/src/app/features/entregas-academicas/eai-estudiante.ts`
- `PracticaLink/frontend/src/app/features/notificaciones/models/notificacion.models.ts`
- `PracticaLink/frontend/src/app/features/notificaciones/pages/notificaciones/notificaciones-eai.spec.ts`
- `PracticaLink/frontend/src/app/features/notificaciones/pages/notificaciones/notificaciones.ts`
- `PracticaLink/frontend/src/app/features/notificaciones/pages/notificaciones/presentacion-notificacion.ts`
- `PracticaLink/supabase/migrations/20261203120000_entregas_academicas_notificaciones.sql`
