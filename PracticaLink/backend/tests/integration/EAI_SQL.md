# EAI — primera etapa SQL

**Evidencia histórica de la primera etapa (2026-12-03).** Las referencias al
backend/coordinador futuro y los resultados siguientes corresponden a ese corte;
no describen el estado actual del módulo. La
[validación integrada final](EAI_INTEGRACION_LOCAL_FINAL.md) consolida las cuatro
migraciones, PG17 con aplicador no superusuario, 20/20 pruebas integradas y
186/186 backend, incluidos PDF/DOCX originales. El procedimiento vigente está en
[aplicador PG17](EAI_POSTGRESQL17_APLICADOR.md). Supabase QA sigue sin validarse.

Estado: migración y pruebas locales; no desplegado. Fecha: 2026-12-03.
Especificación: [Entregas Académicas Individuales](../../../docs/ENTREGAS_ACADEMICAS_INDIVIDUALES.md).
La aprobación posterior exige interrumpir revisiones al finalizar; sustituye la
propuesta anterior de dejarlas EN_CURSO congeladas. No cambia requisitos de cierre.

## Archivos y ejecución autorizada

- [Migración aditiva](../../../supabase/migrations/20261203100000_entregas_academicas_individuales.sql).
- [Casos SQL](entregas_academicas_individuales.sql).
- [Runner local](run_entregas_academicas.py).

Desde la raíz del repositorio, solo con autorización para el laboratorio:

```bash
python3 -B PracticaLink/backend/tests/integration/run_entregas_academicas.py --docker-local
```

No acepta URL de base de datos, no importa FastAPI ni lee `.env`. Reutiliza el
laboratorio `LocalPostgres` existente: rechaza DOCKER_HOST/contexto no Unix,
comprueba imagen local PostgreSQL 18.6 sin descargar, crea recursos con nombres y
etiquetas exclusivos, red interna y sin puertos publicados. Verifica ownership
antes de eliminar sus propios recursos, incluso tras fallos. No reutiliza bases,
volúmenes o contenedores ajenos. No ejecutar el SQL de fixtures en Supabase.

El laboratorio aplica las migraciones anteriores y la nueva dentro de su base
sintética. Conserva las pruebas originales S4.3 y S4.4 sin editar. Solo renombra
el centro del bootstrap local para no colisionar con el nombre que S4.4 supone
único. Los RUT nuevos son sintéticos con módulo 11 correcto; no son cuentas reales.

## Implementado

- Cuatro tablas públicas con FK, CHECK, índices, RLS forzado, historial inmutable,
  asociación práctica/estudiante y protección frente a cambios de identidad.
- Propietario `pl_eai_owner` NOLOGIN, ejecutor `pl_eai_executor` y mantenimiento
  `pl_eai_cleanup`, sin membresías ni DML de clientes. Helpers privados sin EXECUTE
  público; ningún privilegio nuevo para `pl_s42_executor`.
- Programación en EN_CURSO: crear borrador, configurar, publicar, prorrogar y
  cancelar. Apertura fija publicada; prórroga solo amplía y exige motivo.
- Snapshot completo por revisión de configuración; entrega vinculada mediante FK
  al snapshot aceptado. Normalización de texto/instantes antes de idempotencia.
- Reservas de 15 minutos, versión esperada, confirmación estrictamente anterior al
  plazo y vencimiento de reserva; revalidación tras I/O del futuro coordinador.
- Reenvío solo tras observaciones. Aprobación terminal para esa actividad.
- Inicio/resolución vinculados a entrega/documento/versión/hash; observación con
  texto; interrupción por cancelación, cambio/retiro docente y FINALIZADA.
- Trigger aditivo observa cambio de práctica sin reemplazar ninguna función de
  cierre. Solo recorre revisiones activas. Al cerrar, conserva el actor real del
  cierre; reasignación automática se audita como SISTEMA, sin atribuir actor falso.
- Recuperación de intento, repetición con misma clave y conflicto de payload;
  lectura autorizada y metadatos internos de descarga histórica.
- Cancelación de reserva por rechazo del coordinador y limpieza por lotes:
  try-advisory-lock antes de SKIP LOCKED, sin borrar historial ni confirmadas.
  Canceladas se vuelven a ofrecer para borrado externo tras un día, cubriendo
  subidas tardías. No se eliminan objetos desde SQL.

## Interfaz SQL interna

Esquema: `entregas_academicas_privadas`. Actor siempre suministrado por el futuro
backend tras validar JWT; los parámetros de actor NO constituyen autenticación
por sí mismos. No conceder el ejecutor a clientes, usuarios ni roles Supabase.

| Función | Parámetros principales y comportamiento |
| --- | --- |
| gestionar | práctica, actor, UUID, operación, actividad, revisión esperada, JSON cerrado; CREAR usa actividad null/revisión 0 |
| reservar | práctica, estudiante, actividad, UUID, versión esperada, revisión de configuración, hash, nombre, tamaño, formato |
| confirmar | práctica, estudiante, actividad, UUID; replay confirmado sin nueva escritura |
| cancelar_reserva | mismos identificadores; reserva invalidada, replay sin duplicar evento; no cancela confirmadas |
| iniciar_revision | práctica, docente, actividad, UUID, entrega, documento, versión |
| resolver_revision | práctica, docente, actividad, UUID resolución, revisión, resultado, observaciones |
| consultar | práctica, actor, actividad; detalle y resumen vigente sin objeto/hash |
| intento | práctica, estudiante, actividad, UUID; estado sin objeto/hash |
| archivo | práctica, actor, actividad, versión; metadatos internos para descarga backend |
| limpiar | sin argumentos; solo ejecutor de mantenimiento; devuelve objetos candidatos para borrado posterior |

`gestionar` admite JSON de claves estrictas según operación. Tiempos con offset
obligatorio y finitos; SQL trabaja con instantes y UI futura con America/Santiago.
Vencimiento de plazo no impide revisar una entrega que ya fue confirmada.
UUID de gestión se conserva en eventos; entrega e inicio tienen UUID propios.
Replay verifica permiso vigente antes de devolver resultado histórico. Confirmado
más error de lectura no habilita otro POST; el futuro servicio debe recuperar GET.
Funciones internas de reserva/archivo/revisión devuelven campos técnicos: NO son
contratos REST ni deben serializarse directamente al cliente. Backend debe usar
modelos públicos explícitos y preservar errores seguros sin mensajes SQL.

## Validación cubierta

- ACL/RLS, denegación de helpers y tablas, roles inactivos, estudiante ajeno,
  gestor solo lectura, administrador sin acceso implícito y cuenta multirrol.
- Versiones, reenvío, snapshots, idempotencia, payload distinto, cancelación,
  inmutabilidad de entregas/documentos/eventos, PDF/DOCX y límite de metadatos.
- Apertura futura, plazo cumplido durante subida y prórroga tras observaciones.
  Para vencer plazos se espera el reloj real de la fixture: no se desactivan
  triggers ni se reduce un plazo publicado para simular el paso del tiempo.
- Carreras con sesiones PostgreSQL distintas: doble confirmación, replay simultáneo,
  doble resolución, reasignación, cierre y limpieza que salta un bloqueo ocupado.
- Funciones/ACL de informes y cierre comparadas antes/después; preflight existente
  de InformeFinal sigue aceptando su ejecutor. Regresiones SQL S4.3/S4.4 originales.
- Seguimiento aprobado no habilita cierre sin aprobación final; revisión pendiente
  no lo bloquea cuando se cumplen los requisitos originales. Cierre interrumpe y
  conserva eventos; consultas siguen disponibles y escrituras quedan rechazadas.

## Pendiente de etapas posteriores

- FastAPI, executor/login de despliegue, preflight del nuevo dominio, contratos
  públicos REST. Listados/historiales y recuperación pública ya se incorporaron en
  la etapa aditiva de [consultas](EAI_CONSULTAS.md).
- Validación real de bytes PDF/DOCX, carga/descarga con Storage y limpieza de objetos.
  SQL verifica metadatos y referencias; no prueba existencia ni seguridad del archivo.
- Notificaciones transaccionales y referencia contextual de actividad/evento. No
  se insertan avisos nuevos todavía; deben añadirse en la misma transacción de las
  transiciones, mediante migración posterior, antes de exponer el módulo.
- Angular, foco, responsive y preservación de borradores/identidad en HTTP incierto.
- Storage privado dedicado, políticas y conectividad del entorno destino. Ningún
  resultado local acredita Supabase desplegado.

## Riesgos y límites

Los triggers nuevos participan en la misma transacción de actualización de
práctica/documento: un error técnico revierte esa transacción; no son validaciones
académicas adicionales para el cierre. Probar el despliegue completo de ACL antes
de exponer el módulo. Mantener orden de bloqueos advisory → identidad/práctica →
actividad/revisión; operaciones privilegiadas directas sobre tablas no son API.
No existe transacción distribuida Storage/PostgreSQL y abortar HTTP no acredita
rollback. Nunca compensar un commit incierto borrando un documento potencialmente
confirmado. El ejecutor es una frontera de confianza backend, no un rol de usuario.

## Resultado local registrado (2026-12-03)

Comando anterior ejecutado en PostgreSQL 18.6 desechable: **aprobado**.
168 aserciones SQL y 30 comprobaciones adicionales del runner, incluidas carreras
con esperas observadas y mantenimiento que omite bloqueos. S4.3 evaluación y S4.4
listado docente originales: aprobadas. Comparación de funciones/ACL y preflight
InformeFinal: aprobados. Contenedor, volumen y red exclusivos eliminados al terminar.
No se ejecutaron pruebas HTTP, Angular, validación de archivos o Storage; no hubo
acceso a Supabase. No constituye evidencia de despliegue ni de integración completa.
