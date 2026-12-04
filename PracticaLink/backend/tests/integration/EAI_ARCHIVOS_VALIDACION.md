# EAI — validación real de archivos y recuperación (2026-12-03)

**Informe histórico:** el bloqueo de Python/DOCX descrito abajo fue superado tras
la reparación autorizada del entorno. La evidencia vigente con Python 3.12.16,
PG17, las cuatro migraciones y 20/20 pruebas integradas está en
[Validación integrada final](EAI_INTEGRACION_LOCAL_FINAL.md). Se conserva este
diagnóstico como antecedente, no como estado actual.

**Resultado de aquella ejecución: PDF validado en laboratorio; DOCX bloqueado por runtime.**
En ese corte no se podía iniciar Angular asumiendo el ciclo PDF/DOCX aprobado.
No se había modificado código de InformeFinal, validadores, cierre, SQL ni permisos remotos.

## Dependencias e intérprete

`backend/requirements.txt` declara pypdf 7.0.0, defusedxml 0.7.1 y Pillow 13.0.0.
Los nueve errores originales eran ocho ModuleNotFoundError de pypdf y un fallo de
importación de test_informes_formatos al cargar PIL desde test_docx. defusedxml
faltaba también, aunque no originaba otro error contabilizado por el loader.

El ejecutable `.venv/bin/python` enlaza `/usr/bin/python` y ejecuta 3.14.8; su site
activo es `.venv/lib/python3.14/site-packages`. `pyvenv.cfg` sigue declarando
3.12.16/home Mise, y `.venv/bin/python3.12` enlaza indirectamente al mismo 3.14.
No basta el nombre del enlace/configuración para identificar el intérprete.
La existencia de site-packages 3.12 no permite importar dependencias desde 3.14.
No se ha determinado quién/cuándo alteró esa correspondencia.

Se instalaron **solo en .venv** las tres versiones exactas, desde PyPI oficial,
con `--isolated --no-deps --only-binary=:all: --no-cache-dir`. No se actualizaron
otros paquetes ni se modificaron requirements, Python o enlaces. Imports correctos
con origen dentro de .venv; `pip check`: sin requisitos rotos. La resolución DNS
estaba bloqueada dentro del sandbox del agente; la instalación autorizada se
realizó fuera de él, siempre dirigida al entorno virtual del proyecto.

## Bloqueo DOCX confirmado

[docx.py](../../app/informes/docx.py) relocaliza stdlib, lib-dynload y el arranque
bajo rutas `python3.12`. El diagnóstico ejecutó el comando Bubblewrap original con
fixture sintética y entorno vacío: exit 1, sin READY. Stderr: bibliotecas de
plataforma no encontradas, stdlib buscada en `/usr/lib/python3.14`. Bubblewrap sí
lanza el intérprete; el fallo antecede al worker y al análisis del archivo.
`validar_docx` devuelve 503 y no activa un fallback sin aislamiento.

El intérprete 3.12 referenciado por pyvenv.cfg existe en disco. Restaurar enlaces y
completar paquetes bajo ese intérprete requiere autorización adicional para cambiar
Python. Alternativamente portar el empaquetado a 3.14 modifica el validador
compartido de InformeFinal y exige otra autorización/revisión. **Ninguna de esas
operaciones se realizó.** No se cambian expectativas 200/422 para aceptar 503.

## Matriz de evidencia

| Área | Evidencia real | Límite |
| --- | --- | --- |
| PDF válido, corrupto, cifrado y JavaScript | Parser pypdf real en subprocess limitado; aceptación/rechazo y hash | Corpus sintético |
| PDF 10 MiB exactos / +1 byte | Generador estructural real; 10 MiB aceptados, +1 rechazado 413 | No es antivirus/CDR |
| Extensión y MIME falsificados | FastAPI real; rechazo antes del parser o por contenido PDF | PDF declarado DOCX termina en 503 por runtime |
| DOCX Transitional y PNG | Núcleo docx_worker real con fixtures sintéticas y Pillow/defusedxml | Ejecución unitaria directa, NO acredita sandbox de producción |
| DOCX corrupto, traversal, macros, DTD/entidades y objetos activos | Núcleo estructural real rechaza | No se usa como fallback HTTP |
| DOCX de producción | Bubblewrap original se invoca y falla antes de READY | Positivos, negativos y aislamiento no quedan aprobados |
| Reserva y confirmación | FastAPI + PostgreSQL 18.6 reales con ejecutores restringidos | Solo base local exclusiva |
| Storage | Sustituto privado en disco, no mock de parser; objetos sin upsert y hash | No verifica bucket/políticas Supabase |
| Informe final/evaluación/cierre PDF | Endpoints actuales con documento real y aprobación vigente | Push externo simulado, avisos SQL solo locales |

Las fixtures son sintéticas generadas por pypdf/OOXML; no se emplearon documentos ni
cuentas de personas reales. Falta corpus interoperable Word/LibreOffice y validación del entorno
QA autorizado. No confundir datos sintéticos con un parser simulado.

## Laboratorio reproducible

Archivos añadidos:

- [Pruebas estructurales adicionales](../test_eai_archivos_reales.py).
- [Runner de archivos](run_entregas_academicas_archivos.py).

Desde backend, con autorización para Docker local:

```bash
.venv/bin/python -B tests/integration/run_entregas_academicas_archivos.py --docker-local
```

El runner rechaza URL/daemon remoto mediante LocalPostgres existente; imagen local
18.6, red interna sin puertos y recursos exclusivos etiquetados. Aplica migraciones
solo en ese contenedor. .env deshabilitado y entorno reemplazado por credenciales
sintéticas efímeras. TestClient no inicia servidor HTTP de red. Todos los recursos
se eliminan comprobando ownership, incluso con pruebas fallidas.

Los parsers originales se instrumentan para registrar el orden, pero se ejecutan
realmente. Otra conexión PostgreSQL comprueba que la reserva ya es visible antes de
entrar al parser. No se simula su resultado/hash. Orden observado:
reserva persistida → validación → put → read/hash → confirmación.

Storage sustituto: raíz temporal 0700, archivos 0600, staging seguido de enlace
atómico sin reemplazo y lock para concurrencia. Misma clave/mismos bytes recupera;
contenido distinto da conflicto. El nombre original no se usa como ruta. SQL
controla el objeto canónico; API autoriza descarga y revalida después de I/O.

Escenarios:

- Reenvío real después de observaciones, ambas versiones descargables e inmutables.
- Doble POST con misma clave: mismo resultado/objeto; claves distintas y misma
  versión esperada: una confirmación, la otra 409.
- Caída tras put: objeto huérfano y reserva preservados; reintento de misma clave
  recupera sin sobreescribir ni duplicar versión.
- Pérdida real de conexión: se termina únicamente el backend PID del login EAI
  local justo antes de confirmar. API 503; reserva visible; nueva conexión y mismo
  intento completan. No se toca ningún proceso/base compartido.
- Respuesta HTTP perdida y GET fallido: fault injection después del commit real;
  GET posterior conserva CONFIRMADA, sin otra escritura. TestClient no simula
  evidencia de una caída de red HTTP externa.
- Hash alterado, lectura corrupta y reasignación durante descarga: no liberar bytes
  ni confirmar datos inconsistentes.
- Limpieza: solo lista/cancela reservas expiradas; borrado fallido se reintenta,
  subida tardía se elimina con tombstone y confirmadas nunca son candidatas.
  Solo fixtures locales adelantan `vence`; no se cambia el reloj ni se desactivan
  triggers para simular expiración. No se implementa un job productivo nuevo.

## Resultados

- 148 pruebas aprobadas: seis nuevas PDF/núcleo DOCX, EAI, evaluación, cierre y
  suite original `test_informes`. Los ocho errores de pypdf ya no aparecen.
- Suite estructural completa original: 57 métodos; 32 sin fallo y 25 afectados
  (17 DocxValidationTests, 6 DocxIsolationTests, 2 FormatServiceTests). El runner
  informa 59 fallos y 38 errores contando subpruebas. Son 503 de arranque DOCX,
  no nuevos errores de importación. No se omitieron ni ajustaron expectativas.
- Laboratorio real: 17 pruebas, 15 aprobadas y dos fallidas: DOCX válido devuelve
  503 en vez de 200; PDF falsificado como DOCX devuelve 503 en vez de 422.
- El DOCX indisponible conserva RESERVADA, no escribe en Storage ni confirma.
- Validación de preflight: matriz 9/14 comprobada con ACL locales transaccionales
  revertidas; estrategia en [PREFLIGHT_EAI_VERSIONADO](PREFLIGHT_EAI_VERSIONADO.md).

## Riesgos pendientes

P1: resolver el runtime DOCX con autorización; no aprobar producción/Angular con
solo PDF. No convertir un 503 de disponibilidad en 422 de documento inválido.

P2: ningún sustituto acredita políticas reales del bucket, service key, límites,
consistencia del proveedor o permisos de proyecto. Sigue sin existir atomicidad
Storage/PostgreSQL; reservas/tombstones y limpieza operativa son necesarias.
Un archivo ya descargado no puede revocarse retroactivamente. El rate limit de
validadores es por proceso, no una cuota distribuida global.

P2: el preflight de nueve firmas rechaza el rol con catorce. No ampliar a comodines
ni aceptar cualquier superset. Migración y backend deben coordinarse o versionarse
según la propuesta separada. No se implementó ni desplegó ese cambio.
