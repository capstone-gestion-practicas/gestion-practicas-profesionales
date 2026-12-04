# Contexto de la aplicación frontend

Este archivo entrega contexto técnico y funcional a desarrolladores y asistentes de IA que trabajen dentro de `src/app`.

## Propósito

PracticaLink es una aplicación para gestionar y seguir procesos de práctica profesional. El frontend permite autenticar usuarios y presentar información asociada a su perfil, roles y práctica actual.

## Espacio administrativo

Las rutas existentes `/home`, `/usuarios`, `/gestion-estados`, `/practicas`,
`/seguimientos`, `/incidencias`, `/envio-notificaciones` y `/notificaciones`
comparten el contenedor de rutas. Este presenta `AdminLayout` al ADMINISTRADOR
en su espacio y conserva `GestorHeader` para GESTOR. La selección de espacio
solo cambia presentación: guards y backend autorizan con los roles reales.
Las cuentas multirrol pueden cambiar de espacio mediante `/espacios`.

Administración reutiliza listas, detalle e historiales para supervisión. Las
operaciones académicas existentes se conservan en secciones desplegables de
uso excepcional (`OperacionAcademica`); esto no revoca permisos ni sustituye
las validaciones del servidor. Los recordatorios individuales permanecen en
GESTOR. El dashboard obtiene alertas de las listas que ya cargaba, sin nuevas
consultas. Usuarios busca, filtra y pagina localmente la respuesta completa de
`GET /usuarios`, no una página remota. No existe un editor de perfil administrativo.

Pendiente de validación manual: tamaños móviles, teclado/lector de pantalla y
scroll/foco de overlays Ionic. Este cambio frontend no aplica ni acredita la
migración de seguridad de transiciones en Supabase. La supervisión no introduce
acceso administrativo a evaluaciones/informes académicos que el servidor no autorice.

## Tecnologías y reglas generales

### Entregas académicas individuales: Docente

El detalle asignado `/docente/practicas/:id` incorpora `features/entregas-academicas/`:
listado remoto, borradores versionados, publicación, prórroga con motivo y cancelación.
Las fechas se introducen en America/Santiago y las escrituras usan revisión esperada
e idempotencia. La recuperación HTTP incierta y sus límites se documentan en el
README del módulo. Incluye consulta, descarga e historiales paginados, inicio y
resolución docente EAI con idempotencia. Mi práctica integra EAI Estudiante para
entrega PDF/DOCX, reenvío observado, recuperación por clave e historial/descarga
en modo de consulta. El servidor conserva la decisión temporal: no hay capacidades
ni reloj certificado en el contrato actual (ver README EAI).
El detalle Gestor incorpora consulta EAI explícita, con historiales y descarga
autorizada, separada de los contactos Seguimientos y sin operaciones docentes.
La migración aditiva `20261203120000` implementa avisos EAI transaccionales y
referencias opcionales de actividad/evento; los paneles seleccionan mediante GET
autorizado y rutas enumeradas. No hay emisión desde Angular/FastAPI ni despliegue.
No cambia InformeFinal,
EvaluacionPanel o las condiciones de cierre; tampoco sustituye contactos del Gestor.

### Presentación del espacio GESTOR

El contenido del shell GESTOR recibe la clase `gestor-ui`; administración y los
espacios de estudiante/docente no la reciben. Los patrones SCSS de
`features/gestor/styles/_gestor-ui.scss` reutilizan los tokens de `styles.scss`.
El ancho de referencia es 1100 px, con paneles de formulario más estrechos;
controles de al menos 44 px, foco visible y ayudas con colores semánticos.
Los overlays de Estados reciben `gestor-ui-modal` únicamente en ese espacio.
Notificaciones mantiene su variante visual acotada a `.notif-gestor`.

Los estados de práctica del Gestor usan `EstadoBadge`, sin aplicarlo a incidencias,
informes o evaluaciones. Esta presentación no reorganiza módulos ni modifica
rutas, consultas, permisos, transiciones o estados de carga/error y reintento.
Los formularios mantienen las advertencias operativas y prescinden de los textos
técnicos de demostración en el espacio GESTOR.

- Angular 20.
- Ionic 9.
- TypeScript con modo estricto.
- Componentes standalone.
- Estado reactivo mediante signals de Angular.
- RxJS para solicitudes HTTP.
- SCSS para estilos.
- Rutas con carga diferida mediante `loadComponent`.

Antes de modificar código, conservar las reglas estrictas definidas en `tsconfig.json` y evitar el uso innecesario de `any`.

## Estructura de `src/app`

```text
src/app/
├── core/
│   ├── interceptors/
│   │   └── auth.interceptor.ts
│   ├── guards/
│   │   ├── auth.guard.ts
│   │   └── role.guard.ts
│   ├── models/
│   │   └── auth.models.ts
│   ├── services/
│   │   └── auth.service.ts
│   └── store/
│       └── auth.store.ts
├── pages/
│   ├── home/
│   └── login/
├── app.config.ts
├── app.routes.ts
├── app.html
└── app.ts
```

## Rutas disponibles

- `/`: redirige a `/login`.
- `/login`: muestra el formulario de autenticación.
- `/home`: muestra el contexto del usuario autenticado y exige uno de los roles conocidos.
- `/practicas/nueva`: permite a un estudiante sin práctica activa registrar los antecedentes de su práctica profesional.
- `/revisiones`: lista solicitudes pendientes para gestores y administradores.
- `/revisiones/:id`: muestra los antecedentes; la decisión se registra mediante un modal.
- `/notificaciones`: muestra la bandeja persistente del usuario autenticado.
- `/envio-notificaciones`: permite a gestores y administradores enviar avisos push a un estudiante o a todos los estudiantes activos.
- `/usuarios`: panel de gestión de cuentas exclusivo para el rol `ADMINISTRADOR`.

Las rutas están declaradas en `app.routes.ts`.

### Cierre funcional del espacio GESTOR

El menú del GESTOR ofrece Inicio (`/home`), Solicitudes (`/revisiones`),
Prácticas (`/practicas`), Incidencias (`/incidencias`) y Avisos
(`/envio-notificaciones`). El contador existente de solicitudes acompaña a Solicitudes;
no se añaden badges calculados a partir de páginas parciales. Notificaciones, Cuenta
y Cambio de espacio conservan sus accesos en la cabecera.
Prácticas tiene subnavegación visible en sus tres páginas: Listado (`/practicas`),
Estados y ciclo de vida (`/gestion-estados`) y Seguimientos (`/seguimientos`).
Solicitudes e Incidencias tienen acceso directo y no repiten estas alternancias.
Las rutas, guards y consultas permanecen independientes. Estados conserva búsqueda
amplia, filtros, vencidas, actualización, inicio, cierre e historiales.
En el espacio GESTOR, las altas de seguimiento e incidencia utilizan exclusivamente
`/practicas/:id/seguimiento/nuevo` y `/practicas/:id/incidencias/nueva`.
Los enlaces de gestión de incidencias solo se ofrecen para prácticas presentes en
el listado autorizado ya consultado; no cambian los permisos del servidor.
El ADMINISTRADOR fuera del espacio GESTOR conserva sus formularios en línea.

El retorno contextual del GESTOR usa exclusivamente los orígenes enumerados
`practicas`, `gestion-estados`, `seguimientos`, `incidencias` y `notificaciones`, con destinos fijos.
`core/navigation/retorno-practicas.ts` valida los filtros propios del origen:
RUT/estado/offset del listado, q/estado de Estados, pendientes (0/1) de Incidencias
y filtro_notificaciones (catálogo cerrado) de Notificaciones.
Se descartan destinos arbitrarios y parámetros ajenos; un contexto inválido vuelve
al listado de prácticas. La búsqueda de Estados se conserva en URL sin repetir su
consulta. Detalle y formularios trasladan el origen validado, la pestaña y los offsets
de los historiales (múltiplos de 50). Cancelar restaura ese contexto; tras registrar
una incidencia se abre su primera página, como antes. No se almacena contexto global.
El listado del GESTOR ofrece Registrar seguimiento y Registrar incidencia solo en
prácticas EN_CURSO con identificador válido; abre los formularios existentes, sin
escrituras desde el listado. Los valores escritos sin aplicar filtros no se propagan.
Estos cambios no afectan la navegación de ADMINISTRADOR, ESTUDIANTE o DOCENTE.

La etapa 5 separa los errores de consulta de Estados de los errores de actualización/inicio
(en el modal) y cierre (por práctica). Una escritura rechazada conserva resultados y filtros;
no se reenvía automáticamente. Estados, Seguimientos y la carga inicial de formularios
ofrecen reintentos de lectura. Los errores de lectura de notificaciones se anuncian sin
cambiar su contador ni su estado; las operaciones pendientes bloquean duplicados.
Avisos exige destinatario explícito y una revisión de nombre, título y mensaje antes de
confirmar el envío individual. Broadcast conserva su confirmación y los recordatorios
mantienen sus lotes. Al terminar un envío individual se limpia la selección.

Las migas del formulario restauran el origen permitido. Notificaciones conserva su filtro
al volver desde solicitud, práctica o formulario. El detalle sincroniza pestaña y páginas
con la URL y sus pestañas relacionan el panel con ARIA; admiten flechas, Home y End.
Docente utiliza una etiqueta nativa asociada al selector y el etiquetado propio de IonInput.
Desde Incidencias se transporta el identificador seleccionado: solo se abre su gestión si
pertenece a la práctica y está en la página autorizada ya consultada. Si no está disponible,
se informa y se mantiene la paginación manual. No se recorren páginas adicionales ni se
añaden consultas de localización, endpoints o permisos; esta limitación de H5 se conserva.

### Presentación compacta del GESTOR (C1–C7)

Prácticas, Estados, Seguimientos e Incidencias ofrecen tablas semánticas y listas
reorganizadas a 700 px o menos. Solicitudes conserva su tabla/lista existente.
El patrón optativo `_gestor-compacto.scss` se incluye solo bajo `.gestor-ui`;
no cambia el menú, los permisos ni los contratos. Los controles mantienen 44 px,
foco visible y reflujo con texto al 200%. Información secundaria se consulta con
expansiones nativas; las operaciones importantes siguen visibles y condicionadas.

Prácticas conserva paginación remota de 50 con RUT/estado, sin búsqueda local
que aparente abarcar otras páginas. Solicitudes mantiene sus páginas locales de 10.
Estados, Seguimientos e Incidencias paginan localmente de 25 en 25 después de filtrar
su colección recibida; esto limita el DOM, pero no reduce su descarga inicial.
`pagina` y `q` se conservan en los retornos enumerados de esos tres orígenes.
Buscar sustituye la entrada de historial; cambiar de página permite Atrás/Adelante.
Los conteos se identifican como resultados de consulta o registros de página.
Estados presenta vencidas primero, una sola vez, con todas sus operaciones.

El detalle del GESTOR coloca resumen esencial y ciclo de vida antes de gestión
académica e historiales; no se suprimen componentes ni sus condiciones de carga.
Avisos agrupa destinatarios en escritorio y reemplaza visualmente el editor por su
confirmación, conservando borrador, foco, broadcast y recordatorios.

La evidencia sintética de antes/después está en
`PracticaLink/frontend/docs/validacion-densidad-gestor.json` (rutas desde la raíz).
Se midieron 10/100/500 registros a 320/768/1280 px, con un área de contenido de
800 px de alto, sin cabecera/sidebar. Se comprueban además controles, foco y
texto al 200%; no equivale a zoom completo del navegador, prueba con usuarios
ni integración con backend. A 1280 px y 100 casos de origen:

| Vista | Altura media antes → después | Filas completas visibles antes → después | Desplazamiento al registro 10 antes → después |
| --- | --- | --- | --- |
| Prácticas | 463 → 96 px | 0 → 4 | 4538 → 561 px |
| Estados | 382 → 91 px | 1 → 5 | 3402 → 412 px |
| Seguimientos | 225 → 72 px | 2 → 6 | 1772 → 266 px |
| Incidencias | 270 → 92 px | 1 → 3 | 2521 → 621 px |
| Solicitudes | 115 → 82 px | 3 → 5 | 707 → 345 px |

A 320 px el desplazamiento al registro 10 baja, pero varias vistas aún no muestran
una fila completa en el área inicial: conservan campos y controles táctiles. Las
colecciones muy grandes siguen sujetas a los límites de consulta actuales.

Inicio conserva sus indicadores y muestra hasta cinco solicitudes e incidencias.
El conteo de incidencias incluye ABIERTA, EN_REVISION, PENDIENTE y EN_ATENCION,
excluyendo RESUELTA y CERRADA. No añade consultas para calcular estos indicadores.
Los recordatorios del GESTOR se realizan en `/envio-notificaciones`, junto a los
avisos. El componente `RecordatoriosEstudiantes` reutiliza el envío secuencial,
la confirmación de lotes y los resultados individuales antes disponibles en Inicio.
Al salir se detienen los envíos aún no iniciados; cancelar una petición ya enviada
no garantiza que el servidor no la procese. No hay reintentos automáticos de envíos.
La interfaz administrativa de recordatorios en Home se conserva.

El inicio prioriza tareas según el rol: gestores ven solicitudes pendientes y
accesos directos a revisión, estados, seguimientos, incidencias y envío de
avisos; estudiantes ven el paso que necesitan completar y el estado de su
práctica. Las cuentas con ambos roles pueden cambiar de espacio desde el encabezado.

Al registrar una práctica, se puede informar la jornada semanal (1 a 45 horas).
La estimación de horas transcurridas usa esa jornada y se detiene en la fecha de
término cuando ya pasó; si no se informó, la estimación lo indica.

Si el estado es `OBSERVADA`, el estudiante puede enviar una respuesta que queda
en el historial junto al cambio del estado a `EN_REVISION`.

## Flujo de autenticación

1. `Login` captura correo y contraseña.
2. `AuthService.login()` envía `POST /auth/login`.
3. La respuesta contiene `access_token` y `token_type`.
4. El token se guarda en `sessionStorage` con la clave `access_token`.
5. `authInterceptor` agrega `Authorization: Bearer <token>` a las solicitudes HTTP.
6. `AuthService.obtenerContexto()` consulta `GET /auth/context`.
7. El resultado se guarda en `AuthStore`.
8. La aplicación navega a `/home`.
9. Al cerrar sesión se eliminan el token y el contexto en memoria.

## Flujo de registro

1. Desde `/login`, el usuario selecciona `Registrarme`.
2. Ingresa nombre, apellido, correo, contraseña y confirmación.
3. El frontend comprueba que ambas contraseñas coincidan y tengan al menos 8 caracteres.
4. `AuthService.registrar()` envía `POST /auth/register`.
5. El backend crea la cuenta con el rol `ESTUDIANTE`.
6. No se crea todavía un perfil académico.
7. Tras una respuesta exitosa, el formulario vuelve al modo de inicio de sesión y conserva el correo ingresado.
8. Si la cuenta continúa como estudiante, completa RUT y carrera en
   `/estudiante/completar-perfil`, accesible desde Inicio, Mi práctica y Mi perfil.
   Teléfono y dirección son opcionales. El retorno solo admite `inicio`,
   `mi-practica` o `perfil`; la entrada directa regresa a Inicio. La página avisa
   antes de descartar datos y bloquea la navegación durante el guardado, salvo al
   cambiar o cerrar la sesión. El registro de práctica conserva su modal.

El campo Carrera utiliza un combobox de selección explícita, con búsqueda local
por nombre o escuela insensible a mayúsculas y tildes. El catálogo inmutable está
en `features/estudiante/data/carreras.ts`: 13 carreras de Sede Alameda, fuente
<https://www.duoc.cl/sedes/alameda/>, revisión 2026-11-29. Las actualizaciones deben
contrastarse con esa fuente y aprobarse funcionalmente, conservando metadatos y
pruebas. El texto de búsqueda es un borrador distinto de la selección; editarlo
invalida la selección anterior. Solo el nombre canónico se envía como `carrera`.
Esta validación de pertenencia afecta al formulario de creación, no a perfiles
históricos ni al contrato backend, que continúa aceptando strings por longitud.
En el formulario de creación, Sede es Alameda y se muestra en solo lectura.
El payload usa la sede fija del catálogo, no una entrada editable. Los perfiles
históricos conservan sus datos de sede. Una carrera seleccionada no repite la
ayuda visual de búsqueda; se conserva el anuncio accesible de selección.

Completar perfil reutiliza `PerfilEstudianteWorkflowService`: un POST confirmado
se recupera reintentando solo GET `/auth/context`. Una respuesta POST incierta se
reconcilia mediante ese GET y no habilita otra escritura mientras persista la
incertidumbre. Este estado se conserva por usuario en memoria, no tras recargar.

El registro público no solicita datos académicos. Esto permite que una cuenta
pueda promoverse posteriormente a `GESTOR` o `ADMINISTRADOR` sin crear un perfil
de estudiante innecesario.

## Gestión administrativa de usuarios (EP01)

El Home muestra el acceso al panel solamente cuando el contexto contiene el rol
`ADMINISTRADOR`. La ruta `/usuarios` también está protegida por `authGuard` y
`roleGuard`.

El panel permite:

- Listar usuarios, estados y roles asignados.
- Crear cuentas mediante un modal.
- Editar nombre, apellido, estado y roles mediante un modal.
- Evitar que el administrador conectado se desactive o se quite su propio rol.

La cuenta administradora inicial debe obtenerse promoviendo una cuenta existente
directamente en la base de datos. Después de ese bootstrap, las demás cuentas
administrativas pueden crearse desde el panel.

No guardar contraseñas, secretos JWT ni credenciales de base de datos en el frontend.

## Contexto del usuario

El contrato principal es `ContextoUsuarioResponse`, definido en `core/models/auth.models.ts`:

```text
ContextoUsuarioResponse
├── usuario
│   ├── id_usuario
│   ├── nombre
│   ├── apellido
│   └── correo
├── roles[]
├── perfil (opcional)
│   ├── id_estudiante
│   ├── rut
│   ├── carrera
│   └── sede
└── practica_actual (opcional)
    ├── id_practica
    ├── estado
    ├── centro_practica
    ├── fecha_inicio
    ├── fecha_termino
    ├── horas
    └── cargo_funcion
```

`AuthStore` mantiene este contexto como `signal<ContextoUsuarioResponse | null>` y expone una signal de solo lectura llamada `contexto`.

El store vive únicamente en memoria. Al recargar el navegador, `Home` vuelve a solicitar el contexto si encuentra un token en `sessionStorage`.

## Comunicación con el backend

Los servicios usan una URL centralizada por ambiente:

```text
Desarrollo: http://127.0.0.1:8000
Producción/Android: https://practicalink-api-qa.onrender.com
```

Endpoints consumidos:

- `POST /auth/login`: autentica al usuario.
- `POST /auth/register`: crea una cuenta con rol `ESTUDIANTE`.
- `GET /auth/context`: obtiene usuario, roles, perfil y práctica actual.
- `POST /practicas`: registra el centro y la práctica del estudiante autenticado.
- `GET /practicas/{id}/seguimientos`: lista los seguimientos de una práctica para gestores y administradores.
- `POST /practicas/{id}/seguimientos`: registra fecha y observación durante el desarrollo de la práctica.
- `GET /incidencias`: lista las incidencias y su prioridad, estado y práctica asociada para gestores y administradores.
- `POST /practicas/{id}/incidencias`: registra una incidencia con el contrato EP06 (`tipo` y `descripcion`).
- `PATCH /incidencias/{id}/estado`: retirado del API público; no existe en el backend. El único cambio de estado es `PATCH /practicas/{id}/incidencias/{id_incidencia}/estado` (HU016).
- `GET /empresas/consulta/{rut}`: consulta antecedentes tributarios con caché de backend.
- `GET /usuarios`: lista usuarios para el administrador.
- `GET /usuarios/roles`: lista roles activos.
- `POST /usuarios`: crea una cuenta y asigna sus roles.
- `PATCH /usuarios/{id}`: actualiza datos, estado y roles. La opción «Eliminar cuenta» de `/usuarios` es una eliminación lógica: envía `activo = false` (la cuenta queda inactiva, no puede iniciar sesión y puede reactivarse en «Editar usuario»). No hay borrado físico; el administrador no puede desactivar su propia cuenta.

Los archivos de `src/environments` determinan la URL usada en cada build. El
proyecto nativo vive en `frontend/android` y se sincroniza con `npm run apk:sync`.

## Responsabilidad de cada pieza

- `auth.models.ts`: contratos TypeScript de autenticación y contexto.
- `auth.service.ts`: comunicación HTTP con el backend.
- `auth.store.ts`: estado del contexto del usuario en memoria.
- `auth.interceptor.ts`: incorporación del token JWT a solicitudes.
- `auth.guard.ts`: bloqueo de rutas cuando no existe un token de acceso.
- `role.guard.ts`: autorización de rutas según los roles presentes en el contexto.
- `login.ts`: inicio de sesión y carga inicial del contexto.
- `home.ts`: restauración del contexto y cierre de sesión.
- `home.html`: presentación del contexto disponible.
- `pages/seguimientos`: registro y consulta del historial EP05 por práctica.
- `pages/incidencias`: listado y registro de incidencias con el contrato EP06 (`tipo`, `descripcion`). No cambia estados: la gestión de estado es HU016, desde la ficha de la práctica.
- `features/estudiante/practice/registrar-practica`: página `/estudiante/registrar-practica` dentro del layout estudiante, protegida por autenticación y rol ESTUDIANTE (también multirrol). Sustituye el modal PracticaForm.
  - Tres etapas con un único FormGroup: centro (lookup explícito o ingreso manual), antecedentes opcionales y confirmación del payload normalizado. Los controles permanecen montados entre pasos.
  - Usa `RegistroPracticaWorkflowService` sin repetir POST confirmado o incierto; conserva las correcciones D01–D08. El workflow mantiene evidencia en memoria por cuenta, no tras recargar la aplicación.
  - Retornos enumerados a `inicio` o `mi-practica` (por defecto `inicio`), confirmación de descarte y guard de salida durante POST/GET. `beforeunload` advierte al cerrar o recargar; el navegador decide si muestra la advertencia.
  - Requiere perfil y ausencia de `practica_actual`; no habilita otro registro por una práctica histórica finalizada o rechazada.
- `practica.service.ts`: registro de prácticas y consulta de empresas.
- `usuario.service.ts`: comunicación con los endpoints administrativos.
- `usuarios.ts`: estado y acciones del panel de gestión de usuarios.
- `app.config.ts`: registro del router, cliente HTTP, interceptor e Ionic.

## Criterios para cambios futuros

- Mantener sincronizados los modelos TypeScript con los esquemas de respuesta del backend.
- Tratar `perfil` y `practica_actual` como valores opcionales o nulos.
- No mutar directamente el contexto; usar los métodos de `AuthStore`.
- Mantener la lógica HTTP dentro de servicios, no dentro de plantillas.
- Manejar estados de carga y error en operaciones asíncronas.
- Limpiar token y contexto cuando la sesión sea inválida.
- No versionar credenciales reales ni información sensible.
- Ejecutar `npm run build` después de cambios relevantes.

## Pruebas unitarias

Desde `PracticaLink/frontend`:

```powershell
npm test -- --watch=false --browsers=ChromeHeadless
```

Las pruebas actuales cubren guards, store de autenticación, componentes base y el saludo construido desde el contexto.

## Estado actual y límites conocidos

El centro de notificaciones mantiene Realtime y avisos emergentes con la app
abierta. En Android nativo, permite registrar un token Firebase Cloud Messaging
por usuario para recibir avisos push cuando la app está en segundo plano o
cerrada. El usuario habilita el permiso desde el centro de notificaciones.
FCM requiere `google-services.json` en Android y la variable
`FIREBASE_SERVICE_ACCOUNT_JSON` configurada en el backend.
Cuando la app Android está abierta, el push recibido también se presenta como
una notificación local del sistema; en segundo plano, Android presenta el push
de FCM directamente.
Gestores y administradores envían desde `/envio-notificaciones` un mensaje
personalizado a un estudiante activo o a todos los estudiantes activos; el
aviso queda en la bandeja del destinatario y se envía por FCM si habilitó push.
También pueden elegir broadcast para enviar el mensaje a todos los estudiantes
activos; la interfaz pide confirmación antes de realizar el envío.

- `/home` está protegido por autenticación y roles; la página conserva una comprobación defensiva de sesión.
- No existe flujo de renovación automática del token.
- No existe configuración separada para desarrollo y producción.
- El contexto no persiste fuera de la sesión del navegador.
- La API está configurada con una URL local fija.

Cuando se implemente una de estas capacidades, actualizar este archivo para que continúe representando el comportamiento real de la aplicación.


## EP04 / HU04.1: consulta general de prácticas

`/practicas` es una pantalla de solo lectura protegida por authGuard y roleGuard
para GESTOR y ADMINISTRADOR. Home muestra el acceso exclusivamente a esos roles.
Consume `GET /practicas` mediante `PracticaService.listar(limit, offset, rut?)`;
los modelos `PracticasListadoResponse` y `PracticaResumen` reflejan el backend.
Incluye todos los estados, fechas en America/Santiago y paginación de 50 elementos.

El RUT se ingresa como texto, con autocomplete desactivado, sin puntos y con guion y verificador; solo se
comprueba formato básico. La API valida módulo 11. Los errores 422 se muestran
sin reproducir entradas personales. El filtro y la paginación viven únicamente
en el componente; no se guardan en almacenamiento ni en la navegación Angular.
El parámetro rut solo se envía al backend cuando existe un filtro. Las consultas
anteriores se cancelan al iniciar otra y al destruir el componente.
El listado no usa RevisionService ni ofrece acciones de revisión/cambio de estado.

El listado indica discretamente si hay un filtro aplicado sin mostrar el RUT.
Reintentar repite la consulta HTTP fallida con el filtro aplicado y el offset
conservado, independientemente del texto editado en el buscador. Los errores
locales de formato no ofrecen reintento HTTP.

#### HU017: indicador de incidencias pendientes en el listado

Para GESTOR y ADMINISTRADOR, cada tarjeta muestra `Pendientes: N` y `En gestión: N`
como valores separados (nunca sumados). `Pendientes` cuenta solo estado `PENDIENTE`.
Si existe `fecha_pendiente_antigua`, se muestra como `Pendiente desde …` en
America/Santiago. Las prácticas finalizadas con pendientes también se muestran.

El resumen se obtiene con `PracticaService.obtenerResumenIncidenciasPendientes(limit, offset)`,
que envía solo `limit` y `offset` (sin identidad, roles ni filtros) mediante el
interceptor JWT existente. Modelos: `PracticaIncidenciasPendientesItem` y
`ResumenIncidenciasPendientesResponse`.

Estrategia: el backend ordena el resumen por antigüedad de la incidencia pendiente y no
admite filtrar por ids ni por RUT; sus offsets no corresponden a las páginas del listado.
Por eso no se emparejan páginas. El componente carga el resumen completo una sola vez,
en páginas de 100, y lo cruza por `id_practica` con la página visible. Cambiar de
página o buscar por RUT no vuelve a pedir el resumen. Un nuevo montaje del componente
(o el reintento manual) sí lo recarga. Cuantitativamente: 1 petición de listado y
1 + ⌈N/100⌉ de resumen, donde N es el número de prácticas con pendientes o en gestión. No hay
petición por práctica.

Validación del resumen antes de usarlo: `limit` y `offset` coherentes, `hay_mas`
consistente con una página completa, ids y contadores enteros seguros, fechas válidas
y sin ids duplicados. Cualquier fallo, incluido un id fuera del rango seguro de
JavaScript, deja el resumen en error. No se presentan ceros: una práctica ausente
cuenta como cero solo tras un resumen completo y válido.

Estados: cargando (`Cargando incidencias…`), listo y error. Un error del resumen muestra
un aviso con reintento manual y no oculta ni altera el listado de prácticas. Para
roles distintos de GESTOR/ADMINISTRADOR el resumen no se solicita. La UI no es una
barrera de seguridad: la autorización definitiva es del backend.

Sin localStorage. Sin lógica frontend para históricos (`ABIERTA`, `EN_REVISION`,
`CERRADA`): el backend ya los excluye.


### Detalle general de gestión

Ver antecedentes abre `/practicas/:id`, protegido por authGuard y roleGuard para
GESTOR y ADMINISTRADOR. El componente standalone practica-detalle consume
PracticaService.obtenerDetalle(id) y el contrato PracticaDetalleGestionResponse.
No expone RUT, correo, teléfono ni contactos. Muestra estado actual/final,
fechas, horas, cargo y descripción. No modifica el flujo de revisión EP03.

Listado y detalle comparten core/utils/fechas.ts: timestamps en America/Santiago
con horario de verano; fechas DATE por partes de calendario sin cambio de zona.
Existen estados de carga, 404, acceso denegado 401/403 y error general con
reintento. Se cancelan consultas anteriores al cambiar id o destruir la vista.
Volver navega al listado completo sin restaurar filtro ni paginación.


### EP04 / HU04.3: historial de estados en detalle

La sección Historial de estados en `/practicas/:id` consume
PracticaService.obtenerHistorial(id, limit, offset), con contratos
HistorialPracticaResponse y EventoHistorial compatibles con el backend.
Mantiene el orden recibido de la API (fecha_cambio, id_historial ascendentes),
eventos repetidos y estado anterior null como Sin estado anterior registrado.
No interpreta automáticamente ningún evento como registro inicial.

La sección tiene carga, error, vacío, reintento y paginación de 50 eventos
independientes de los antecedentes. Reintentar conserva la práctica y página.
Cambiar de práctica reinicia la paginación y cancela las peticiones anteriores;
al destruir la vista se cancelan ambas consultas. Usa el formateador compartido
America/Santiago. Observaciones por interpolación de texto, sin innerHTML.
Solo los roles de gestión existentes pueden abrir la pantalla; no se añade
acceso del estudiante ni acciones de revisión en el historial.

### EP04 / HU04.2: iniciar práctica

El detalle muestra Iniciar práctica solo a GESTOR/ADMINISTRADOR con APROBADA no
final. Solicita confirmación explícita y observación opcional; normaliza espacios
en extremos como PostgreSQL y valida hasta 500 caracteres Unicode. PracticaService
envía PATCH con destino EN_CURSO, sin identificador de responsable en el cuerpo.
Mientras se envía, bloquea confirmación/cancelación y evita solicitudes duplicadas.
Solo confirma éxito después del servidor y recarga antecedentes e historial desde
la primera página. Ante 409 explica el conflicto y refresca ambas consultas.
Ante 503 o resultado incierto ofrece consultar nuevamente el estado, sin reintentar
la escritura automáticamente. Una consulta fallida mantiene bloqueado un nuevo
intento. Cambiar de práctica o destruir la vista cancela la suscripción local;
esto no garantiza cancelar una escritura que ya llegó al servidor. No usa EP03.

En la simulación local de corte abrupto, Angular invocó una sola vez el servicio
y se observó un único `XHR.send()`, pero Firefox produjo dos solicitudes HTTP
PATCH. También se reprodujo con XHR nativo sin Angular; no se verificó en otros
navegadores. La aplicación no implementa reintentos automáticos. PostgreSQL
protege contra una transición repetida mediante bloqueo y validación del estado:
una segunda operación sobre EN_CURSO se rechaza sin añadir otro evento.

### EP05 / HU013: registrar seguimiento mediante FastAPI

Nota histórica: este apartado describe el incremento HU013; el estado vigente de
la consulta está en HU014, más abajo.

RegistroPractica conserva el componente compartido y la apariencia existente.
Para seguimientos usa PracticaService.registrarSeguimiento y POST
`/practicas/{id}/seguimientos`, enviando solo fecha, tipo y observacion. El
interceptor existente agrega el JWT de sessionStorage; las rutas conservan
los guards de autenticación y los roles GESTOR/ADMINISTRADOR. No envía autor.

Valida fecha calendario no futura en America/Santiago (también la fecha inicial),
los cinco medios existentes y observación con contenido de hasta 2000 puntos de
código Unicode, sin recortar el texto enviado. No usa maxlength HTML para este
campo porque cuenta unidades UTF-16, distinto del contrato Python/PostgreSQL.
Se retiró próxima fecha del formulario de seguimiento: no forma parte del contrato.

Bloquea envíos simultáneos. Solo HTTP 201 con cuerpo confirma éxito y deja un
mensaje en el formulario; no navega a un historial que aún no consulta el servidor.
Presenta errores diferenciados para 401/403/404/409/422/500/503. No muestra detalles
internos recibidos ni reintenta escrituras. Ante error de red, 500/503 u otro
resultado incierto bloquea un nuevo envío en esa instancia y pide verificarlo.
Este bloqueo no persiste tras recargar: no constituye idempotencia. Destruir la
vista cancela la suscripción, no garantiza cancelar una escritura en el servidor.

Los registros locales anteriores permanecen sin migración ni asignación de autor.
La pestaña existente los rotula como demostración; no consulta ni simula datos
PostgreSQL y no representa HU014 implementada. Los nuevos seguimientos no se
escriben en localStorage. El almacenamiento local de incidencias fue retirado
posteriormente en EP06 y ya no forma parte del flujo productivo.

Validación de este incremento: 110 pruebas Angular aprobadas con Chromium
Headless y build de producción aprobado. Se probaron HTTP/JWT con HttpTestingController,
formulario, fechas chilenas, errores, doble envío y ausencia de escritura local.
No se ejecutó una prueba de extremo a extremo Angular/FastAPI/PostgreSQL en esta
sesión. El build advierte sobre el presupuesto inicial y estilos de home/detalle;
no se modificaron presupuestos ni dependencias para ocultar esas advertencias.

### EP05 / HU014: historial de seguimientos persistidos

La pestaña Seguimientos de `/practicas/:id` ya consulta exclusivamente
`GET /practicas/{id}/seguimientos?limit=50&offset=0` mediante PracticaService y el
interceptor JWT existente. Sustituye la visualización local descrita en la etapa
HU013 anterior. Los guards de gestión permanecen: no añade acceso ESTUDIANTE.

SeguimientosHistorialResponse y SeguimientoHistorialItem son contratos de lectura
independientes del contrato de creación: medio nullable o histórico, observación
vacía o extensa y responsable con ID/nombre actual, incluso inactivo. Conserva
el orden recibido, sin sort; usa formatearFechaCalendario para DATE. Texto por
interpolación, sin innerHTML ni truncado; tipo null se presenta como Medio no registrado.

La carga de seguimientos es independiente del historial de estados EP04. Tiene
carga, error, respuesta vacía confirmada y paginación limit/offset con hay_mas.
El contador de la pestaña representa filas de la página, no el total del historial.
Una página posterior vacía no afirma que toda la práctica carece de seguimientos.
Durante solicitudes pendientes no inicia otra lectura de seguimientos; cancela
la anterior y borra datos/paginación al cambiar de práctica o destruir la vista.
Cambiar de pestaña no reintenta lecturas fallidas. Reintentar conserva la página
fallida y requiere acción explícita. Las páginas se reemplazan, no se acumulan.

401 limpia access_token y AuthStore mediante limpiar() y navega a login, como
el mecanismo de sesión existente. 403/404/422/500/503 presentan mensajes propios
sin reproducir detalles internos. Fallos de red no recurren al almacenamiento local.

En esta etapa histórica el detalle aún utilizaba almacenamiento local para
incidencias, pero dicho comportamiento fue retirado posteriormente en EP06.
Los seguimientos locales antiguos se ignoran, sin migrarlos, borrarlos ni atribuir
responsables. HU013 conserva su POST y bloqueo ante resultados inciertos; únicamente
se actualizaron sus mensajes para indicar que ahora se puede consultar el historial
al volver al detalle.

Validación 30-10-2026: 123/123 pruebas Angular con Chromium Headless, build de
producción y git diff --check aprobados. Karma requirió ejecución fuera del sandbox
por bloqueo del puerto 9876. No se instalaron dependencias. Advertencias de tamaño
inicial y estilos de home/practica-detalle, sin cambiar presupuestos.
Pruebas de HTTP simuladas: no se ejecutó el recorrido completo navegador→FastAPI→
PostgreSQL en esta sesión. Offset puede desplazarse ante inserciones concurrentes.


### EP05: navegación y límites vigentes

El formulario de registro observa paramMap: navegar entre prácticas con la misma
instancia cancela suscripciones anteriores, reinicia campos, mensajes y bloqueos,
y carga la práctica nueva. Una cancelación local no deshace una escritura que ya
alcanzó PostgreSQL. La prueba de Router real conserva este escenario como regresión.
HU014 está integrada; sus datos proceden exclusivamente de FastAPI.

Las conexiones de servidor SEGUIMIENTOS_DATABASE_URL (escritura) y
SEGUIMIENTOS_LECTURA_DATABASE_URL (lectura) nunca se configuran en Angular. Su
separación, orden SQL y verificación de permisos están en
[la guía de instalación](../../../../DOCUMENTACION_INSTALACION.md). Si falta una
conexión, su endpoint responde 503 sin fallback. Migraciones y privilegios no se
han validado en despliegue. Persisten la falta de idempotencia ante respuestas
perdidas, desplazamientos de offset y pérdida de precisión de BIGINT como number
fuera de ±(2^53−1); esta corrección no rediseña esos contratos.


### EP06 / HU015: registro Angular persistente (etapa histórica anterior al GET)

El formulario compartido `/practicas/:id/incidencias/nueva` utiliza
`PracticaService.registrarIncidencia()` y el interceptor JWT existente para
`POST /practicas/{id}/incidencias`. Envía exclusivamente tipo y descripcion;
no envía identidad, fecha, estado, prioridad ni resolución.
Los códigos son ABANDONO, PROBLEMA_CENTRO, SALUD y OTRO. La descripción exige
contenido y hasta 2000 puntos de código Unicode, conservando espacios exteriores.
El estado inicial PENDIENTE es de solo lectura; no se solicita fecha local.
Se habilita el alta solo con detalle EN_CURSO no final; FastAPI/PostgreSQL
conservan la autorización definitiva y la comprobación atómica del estado.

Solo HTTP 201 con respuesta compatible confirma éxito. Se muestra exclusivamente
la fecha recibida del servidor, formateada mediante la utilidad existente para
America/Santiago. No se navega automáticamente a un historial no implementado.
Bloquea doble envío, altas confirmadas y reenvío ante resultados inciertos.
Errores 401/403/404/409/422/500/503 tienen mensajes propios, sin detalles internos.
401 limpia sesión/contexto y navega a login. No hay reintentos automáticos.

El cambio de paramMap cancela suscripciones y limpia campos, fecha, mensajes y
bloqueos. Cancelar HTTP no garantiza deshacer una escritura ya recibida en backend.
El bloqueo es local a la instancia: no proporciona idempotencia después de navegar
ni recargar. Continúa la limitación de precisión BIGINT representados como number.

El formulario y la pestaña Incidencias del detalle ya no leen ni escriben
datos de incidencias en localStorage. El servicio local antiguo fue retirado y
el flujo productivo utiliza persistencia mediante FastAPI y PostgreSQL. La consulta
persistente, la gestión de estados y el historial quedaron implementados en EP06.
Esto sustituye la presentación de incidencias descrita en las etapas históricas
EP05 anteriores. HU013 y HU014 conservan sus contratos y operaciones.

Validación de este incremento: 149/149 pruebas Angular con Chromium Headless,
build de producción aprobado y diff sin errores de whitespace. Se cubren contrato
HTTP/JWT, tipos, validación, fecha servidor en Santiago, errores, doble envío,
Router real reutilizando componente y conservación de demostraciones sin mostrarlas.
HTTP está simulado mediante HttpTestingController; no se ejecutó E2E con backend.
Karma necesitó ejecución fuera del sandbox por EPERM en el puerto 9876.
Persisten las advertencias de presupuesto del bundle inicial y CSS home/detalle.
No se instalaron dependencias ni se modificaron FastAPI o SQL.

### EP06 / HU015: consulta Angular persistente (vigente)

La pestaña Incidencias usa PracticaService.obtenerIncidencias mediante
GET /practicas/{id}/incidencias?limit=50&offset=0 e interceptor JWT existente.
Consulta al abrir la pestaña, solo con contexto GESTOR/ADMINISTRADOR.
El contexto frontend no expone un indicador activo: la comprobación definitiva
de usuario/rol activo permanece en FastAPI/PostgreSQL, sin permisos nuevos.

Contrato: id_practica, items, limit, offset, hay_mas. Los items conservan
id_incidencia, id_practica, id_usuario, tipo nullable, descripcion, estado,
fecha, sin_tipo_registrado, fecha_resolucion nullable y resolucion nullable
(id_historial, id_usuario, fecha, comentario nullable). El autor se muestra por
ID porque la API no devuelve su nombre. No se aplican restricciones de creación
a la lectura: se conservan estados antiguos, descripciones extensas, tipo ausente
y resolución parcial. Las fechas se presentan en America/Santiago sin cambiar
el valor recibido; infinity/-infinity se muestran literalmente.

La lista respeta el orden servidor. Las páginas usan 50 registros, offset y
hay_mas; no hay total inventado. Carga, error, éxito y vacío son estados distintos.
Los errores 401/403/404/422/500/503 no muestran detalles internos. El reintento es
manual; cambiar de pestaña no reintenta un error. 401 limpia sesión y contexto.
Se impiden cargas simultáneas y se cancelan consultas y limpian datos al cambiar
de práctica o destruir el componente.

Tras POST 201 se conserva la confirmación y fecha del servidor en el formulario.
Volver al detalle abre ?vista=incidencias y ejecuta un GET nuevo. No se incorpora
el cuerpo del POST a la lista ni se simulan resultados. Esta etapa sustituye el
aviso de consulta pendiente descrito en la etapa histórica anterior.
No se lee, escribe, migra ni elimina localStorage.

Validación: suite Angular completa 166/166 con ChromeHeadless y build de producción
aprobado. Pruebas de contrato/JWT con HttpTestingController, componentes con
servicios simulados y retorno de formulario mediante RouterTestingHarness.
No se ejecutó E2E contra FastAPI/PostgreSQL en esta tarea. Karma requirió permiso
para abrir el puerto local 9876 fuera del sandbox. Persisten advertencias de
presupuesto: bundle inicial 857,31 kB; CSS detalle 5,27 kB y home 6,37 kB.
Persisten los límites de precisión BIGINT/number, desplazamiento de offset por
inserciones concurrentes y falta de idempotencia de escrituras. Esta referencia
a HU016/HU017 fuera de alcance corresponde al cierre histórico de HU015; ambas
historias fueron implementadas y validadas posteriormente.

### EP06 / HU016: gestión Angular e historial completo (vigente)

La pestaña Incidencias incorpora el panel IncidenciaEstado para la selección actual.
Reutiliza PracticaService, HttpClient, interceptor JWT y contexto AuthStore.
No modifica backend, SQL ni los contratos anteriores de HU013/HU014/HU015.

PATCH /practicas/{practica}/incidencias/{incidencia}/estado envía exclusivamente
estado_esperado, estado_nuevo y comentario. El servicio selecciona esos campos
explícitamente y observa HttpResponse para exigir status 200. No envía autor,
fecha, prioridad ni datos de resolución. No hay reintentos de escritura.

GET /practicas/{practica}/incidencias/{incidencia}/historial usa limit=50 y offset.
Respeta el orden recibido id_historial DESC y hay_mas, sin total ficticio.
Presenta origen/destino, ID del responsable, fecha en America/Santiago y comentario
solo cuando existe. Preserva null, textos extensos, estados antiguos y fechas
infinity/-infinity. Carga, vacío y error son estados diferentes; reintento manual.

Los controles requieren GESTOR/ADMINISTRADOR del contexto existente, IDs numéricos
seguros, campos compatibles y cadena inicial coherente consultada desde el servidor.
La comprobación de cadena usa una copia en orden inverso, sin reordenar el listado.
No se infiere elegibilidad solo por tipo presente. Sin evento inicial, cadena
incompatible o RESUELTA, el panel permanece de solo lectura. PostgreSQL conserva
la validación definitiva, incluida actividad del usuario/rol; el contexto Angular
no expone un indicador activo independiente.

Ofrece PENDIENTE→EN_ATENCION/RESUELTA y EN_ATENCION→RESUELTA. No exige práctica
EN_CURSO para gestión: se verificó una incidencia moderna de práctica FINALIZADA.
El comentario sigue btrim U+0020 de borde, whitespace sin contenido→null,
máximo 2000 puntos de código Unicode tras normalización; RESUELTA exige contenido.

Antes de 200 no cambia el estado visible. Comprueba correspondencia del resultado
y solicita recarga del listado mediante GET, sin insertar ni modificar filas
simuladas. Responsable, fecha y comentario de resolución se muestran desde ese GET.
409 informa conflicto o historial incompatible y fuerza recarga. Red/5xx o respuesta
inesperada se presentan como resultado incierto y fuerzan consulta, nunca como
confirmación de fallo o éxito. Mientras se consulta, no quedan filas antiguas
gestionables; si GET falla se ofrece reintento de lectura.

Durante PATCH bloquea doble envío, selección de otra incidencia, paginación y
cambio de pestaña. Al cambiar de práctica o selección se limpian estado/formulario
y se cancelan suscripciones; las respuestas anteriores no actualizan la nueva
selección. Cancelar HTTP no garantiza revertir una escritura ya recibida.
No se accede a localStorage ni se migran o eliminan demostraciones.

BIGINT sigue representado como number en los contratos existentes. El panel
rechaza nuevas consultas/transiciones si los identificadores de recurso no son
enteros positivos seguros o no corresponden a la práctica. Esto evita construir
URLs con IDs redondeados; no recupera precisión ya perdida ni migra el resto de
contratos a string. Resolver ese límite global requiere un cambio posterior.

Validación ejecutada: 190/190 pruebas Angular con ChromeHeadless, incluidos
contrato HTTP/JWT, panel, retorno al listado por GET, finalizadas y regresiones.
Build de producción aprobado; git diff --check sin errores. Karma requirió permiso
fuera del sandbox para el puerto 9876. Se corrigió un literal tipado del fixture
durante compilación de tests, sin cambiar contratos.
Advertencias de presupuesto existentes: bundle inicial 857,33 kB,
CSS detalle 5,27 kB y home 6,37 kB. No se instalaron dependencias.
HTTP se simula mediante mocks/HttpTestingController en esta etapa de integración
Angular. El E2E real de HU016 fue ejecutado posteriormente con resultado 91/91.
Persisten límites de idempotencia y offset. HU017 fue implementada y validada
posteriormente, incluido su E2E real 84/84.
