# Vehículo IoT · CONTROL + MONITOREO + ADMINISTRACIÓN + GESTOS + SENSORES + VOZ (prácticas 4.1 a 5.3)

Aplicación web Mobile First publicada en GitHub Pages: https://lissy-hub1.github.io/websocket_iot/

- **CONTROL** (`#control`, práctica 4.1): joystick, botones, DETENER y DEMO.
- **MONITOREO** (`#monitoreo`, práctica 4.2): último movimiento reportado y los diez movimientos
  individuales más recientes guardados en Amazon RDS, actualizados en tiempo real.
- **GESTOS** (`#gestos`, práctica 5.1): visión por computadora con MediaPipe; gestos de ambas manos → comandos.
- **SENSORES** (`#sensores`, práctica 5.2): giroscopio y acelerómetro del teléfono → comandos.
- **VOZ** (`#voz`, práctica 5.3): voz en español → IA (Gemini o Groq, en el servidor) → propuesta → confirmación → comando.

Las dos vistas viven en la misma página y comparten configuración, cliente REST, **una sola sesión WSS**
e indicadores. La API (FastAPI en AWS) está en su propio repositorio:
https://github.com/lissy-Hub1/websocket_iot_aws

```
GitHub Pages (CONTROL + MONITOREO)
  ├─ Fetch async/await (HTTPS) ──► FastAPI en EC2 ──► 21 Stored Procedures ──► Amazon RDS
  └─ WebSocket (WSS) ◄──────────── eventos del vehículo (también los ve un cliente externo)
```

## Estructura

```
index.html                  Página única: navegación, vista CONTROL y vista MONITOREO
assets/
  css/estilos.css           Identidad visual, Mobile First sobre Bootstrap 5
  img/                      Favicon (SVG y PNG)
  js/
    config.js               URL de la API, vehículo, clave, zonas horarias, tiempos y RUTAS
    main.js                 Arranque: une vistas, dominio y conexiones (sin reglas de negocio)
    api/cliente.js          Fetch centralizado: encabezados, timeout (AbortController), errores, JSON
    api/vehiculo.js         Operaciones de la API y validación de lo recibido (CONTROL y MONITOREO)
    api/sesion.js           Entrega la clave X-API-Key desde config.js
    conexion/websocket.js   Sesión WSS compartida: latido, reconexión con espera progresiva
    conexion/salud.js       Comprobación periódica de API y RDS
    dominio/catalogo.js     Reparte el catálogo real entre joystick, DETENER y botones
    dominio/control.js      Cola de comandos y prioridad de DETENER
    dominio/demos.js        Ciclo de vida de una DEMO
    dominio/monitoreo.js    Último movimiento + historial: carga REST, eventos WSS, deduplicación y orden
    ui/navegacion.js        Cambio de vista por hash (#control / #monitoreo)
    ui/monitoreo.js         Tarjeta del último movimiento y tabla de diez filas
    ui/                     joystick, controles, indicadores, avisos y componentes
    utilidades/fechas.js    Interpretación y formato de fecha/hora (zona horaria)
    utilidades/errores.js   ApiError y mensajes para el operador
```

Todas las rutas son relativas, así que funcionan en la subruta de GitHub Pages.

## Configuración (`assets/js/config.js`)

| Campo | Valor |
|---|---|
| `API_BASE_URL` | URL HTTPS de la API, sin diagonal final (`https://miwebiot.duckdns.org`) |
| `VEHICLE_ID` | Id del vehículo (`1`) |
| `API_KEY` | Clave `X-API-Key` que la API exige para mover el vehículo y para la DEMO |
| `ZONA_HORARIA_BD` | Zona en la que RDS guarda `fecha_hora` / `fecha_actualizacion` (`UTC`) |
| `ZONA_HORARIA_VISTA` | Zona en la que se muestran fecha y hora (`America/Mexico_City`) |
| `LIMITE_HISTORIAL` | Filas de la tabla de MONITOREO (`10`) |
| `ALUMNO`, `ANIO` | Créditos del pie |

> **Aviso sobre la clave.** Por observación del docente la web ya no pide la clave al operador: está en
> `config.js` y, por lo tanto, **es pública** en GitHub Pages. La misma clave protege los `/eliminar` de la
> API. Si se filtra, cámbiala en el `.env` del servidor y en `config.js`. Nunca pongas aquí credenciales de
> RDS/MySQL ni claves de AWS.

En el servidor de AWS, `.env` debe autorizar el origen de Pages: `CORS_ORIGINS=https://lissy-hub1.github.io`.

## Ejecución local

```bash
python3 -m http.server 5500
```

Abre `http://localhost:5500/#control` o `http://localhost:5500/#monitoreo`. Para llamar a la API desde ahí,
agrega `http://localhost:5500` a `CORS_ORIGINS`.

## Publicación en GitHub Pages

1. Sube los cambios a la rama `main`.
2. En **Settings → Pages**: *Deploy from a branch*, rama `main`, carpeta **`/ (root)`**
   (antes era `/docs`; hay que cambiarlo una vez).
3. Abre la URL en computadora y en un teléfono real, en vertical y horizontal.

## Contratos de AWS que usa la aplicación

| Uso | Operación | Clave |
|---|---|---|
| Vehículo, comandos y DEMO | `GET /vehiculos/{id}` | No |
| Movimiento y DETENER | `POST /vehiculos/{id}/movimientos` con `{id_comando, origen}` | Sí |
| Duración de la DEMO | `GET /vehiculos/{id}/demos/{id_demo}/movimientos` | No |
| Iniciar / cancelar DEMO | `POST …/demos/{id_demo}/iniciar` (202) · `POST …/demos/cancelar` | Sí |
| **Último estado** (MONITOREO) | `GET /vehiculos/{id}/estado` → `{comando, codigo, id_comando, vehiculo, conectado, fecha_actualizacion}` o `null` | No |
| **Historial** (MONITOREO) | `GET /vehiculos/{id}/historial?limite=10` → `{movimientos: [{id_historial, comando, codigo, fecha_hora, origen}]}` | No |
| Salud de la API | `GET /openapi.json` (no existe una ruta de salud dedicada) | No |
| Diagnóstico de RDS | `GET /vehiculos/{id}/estado`: 200 = respondió, 503 = RDS caído | No |
| Eventos | `WSS /ws/vehiculos/{id}` | No |

Eventos WSS (todos con `tipo`, `id_vehiculo` y `timestamp` UTC ISO 8601): `estado_inicial`, `movimiento`,
`demo_inicio`, `demo_movimiento`, `demo_fin`, `demo_cancelada`, `demo_error`.

## Cómo funciona MONITOREO

| Situación | Qué hace la app |
|---|---|
| Al abrir la app o volver a MONITOREO | REST: `GET /estado` y `GET /historial?limite=10` |
| Evento `movimiento` del mismo vehículo | Actualiza la tarjeta al instante y **vuelve a pedir el historial a la API** (la fila no se inventa: recibir el evento no prueba que quedó guardado) |
| Varios eventos seguidos | Se agrupan en una sola consulta (350 ms) y nunca hay dos consultas del historial a la vez |
| Evento `demo_movimiento` | Solo cambia la tarjeta («WSS · paso de DEMO»); **no toca la tabla**, porque la DEMO no se guarda en historial |
| `demo_fin` / `demo_cancelada` | Recupera el estado guardado por REST (el paro seguro deja DETENER sin evento) |
| `estado_inicial` (al conectar o reconectar) | Resincroniza estado e historial por REST |
| Eventos de otro vehículo, repetidos o más viejos que el mostrado | Se ignoran |
| Respuesta REST que llega después de un evento más nuevo | Se descarta para no pisar el dato reciente |
| Sin sesión WSS | La tarjeta se marca «Último valor conocido»; al reconectar se resincroniza |

No hay polling del historial: solo se consulta por un evento, una reconexión, al volver a la vista o con
el botón «Actualizar». La tabla reutiliza las filas por `id_historial` y ordena por `fecha_hora` y luego id.
Quitar la fila 11 de la pantalla nunca borra nada en RDS.

### Fechas y horas

Los eventos traen `timestamp` en UTC con `Z`. RDS devuelve `fecha_hora` / `fecha_actualizacion` sin
desfase; se interpretan en `ZONA_HORARIA_BD` (UTC, valor por defecto de RDS) y se muestran en
`ZONA_HORARIA_VISTA`. Si el dato falta, se muestra «—»: nunca se fabrica una hora.

### Lo que NO demuestra cada dato

- «Solicitado», «Aceptado por API», «Evento WSS» y «Registro en RDS» son cosas distintas.
- Ninguno prueba que los motores se movieron: el ESP8266/ESP32 se conecta en otra etapa.
- «WebSocket WSS · En línea» es la sesión de **este navegador**, no la presencia del vehículo.

## Indicadores

| Indicador | Evidencia | Estados |
|---|---|---|
| WebSocket WSS | Apertura, cierre, error y latido `ping`/`pong` de la sesión del navegador | En línea / Conectando / Reconectando / Desconectado |
| Servidor AWS · API de 21 servicios | `GET /openapi.json` cada 30 s, timeout 5 s | Disponible / Comprobando / No disponible |
| Amazon RDS | `GET /vehiculos/{id}/estado` (200 / 503) | Disponible / No disponible / Sin verificar |

## Reglas de CONTROL (sin cambios desde 4.1)

- Sin ráfagas: un movimiento en vuelo a la vez; de la cola queda el más reciente.
- DETENER primero: vacía la cola y sale de inmediato, aun durante una DEMO (también la cancela). Atajo `Esc`.
- La DEMO la ejecuta el backend; mientras corre se bloquean joystick y botones, pero no DETENER ni cancelar.

## Pruebas funcionales (práctica 4.2)

Abre además un cliente WebSocket independiente (Postman, Thunder Client o extensión de Chrome) en
`wss://miwebiot.duckdns.org/ws/vehiculos/1`.

| Prueba | Pasos | Resultado esperado |
|---|---|---|
| A. Carga inicial | Abre `#monitoreo` con DevTools → Network | `GET /estado` y `GET /historial?limite=10`; tabla ordenada del más reciente al más antiguo; con historial vacío dice «Sin movimientos» |
| B. Evento en vivo | En `#control` ejecuta AVANZAR, DERECHA y DETENER; cambia a `#monitoreo` | El cliente externo recibe 3 eventos `movimiento`; tarjeta y tabla cambian sin recargar |
| C. Otra sesión y límite | Desde otra pestaña o Postman envía más de 10 movimientos | MONITOREO se actualiza solo; exactamente 10 filas, sin duplicados |
| D. Reconexión | Corta la red (DevTools → Offline) y vuelve | WSS pasa a Desconectado/Reconectando y regresa; nueva carga REST en Network |
| E. DEMO y diseño | Ejecuta una DEMO con `#monitoreo` abierto | La tarjeta muestra los pasos; la tabla no cambia. Revisa vertical, horizontal y escritorio |

## Práctica 4.3 · Administración, roles e Invitado

La misma página agrega inicio de sesión con Google, menú por rol y dos vistas nuevas. **Ya no hay ninguna clave
en el navegador**: `config.js` solo tiene la URL de la API; el Client ID de Google se lee de `GET /auth/config`.

| Rol | Cómo entra | Vistas |
|---|---|---|
| Administrador (empresa) | Botón de Google con un correo de `ADMIN_EMAILS` o promovido por otro Admin | Control · Monitoreo · Mis vehículos · Administración |
| Usuario (comprador) | Botón de Google con el correo que el Admin dio de alta | Control · Monitoreo · Mis vehículos (sus unidades y demos privadas) |
| Invitado (prospecto) | Sin cuenta: «Prueba nuestros vehículos IoT» | Control y Monitoreo de UNA unidad de exhibición, por minutos |

El menú solo ordena la interfaz: **la seguridad la aplica la API** en cada petición (401 sin sesión, 403 sin
permiso sobre la unidad) y en el WebSocket (cierre 4401/4403).

### Módulos nuevos

```
assets/js/api/sesion.js          Token de sesión y unidad elegida (sessionStorage de la pestaña)
assets/js/api/plataforma.js      Llamadas de auth, administración, Mis vehículos, editor e Invitado
assets/js/ui/formulario.js       Formularios accesibles en un <dialog> reutilizable
assets/js/vistas/acceso.js       Login con Google Identity Services + catálogo público
assets/js/vistas/invitado.js     Aviso con el tiempo restante de la prueba
assets/js/vistas/unidades.js     Mis vehículos, soporte autorizado y editor de demos
assets/js/vistas/administracion.js  Dashboard, unidades, modelos, clientes/roles y bitácora
```

Módulos modificados: `api/cliente.js` (envía `Authorization: Bearer`), `api/vehiculo.js` (unidad elegida),
`conexion/websocket.js` (primer mensaje `{"tipo":"auth","token":…}`), `ui/navegacion.js` (vistas por rol) y
`main.js` (valida la sesión con `GET /auth/yo` antes de abrir conexiones).

### Flujo

1. Sin sesión: **Acceso** (botón de Google y catálogo de unidades en exhibición).
2. Con sesión: si la cuenta opera una sola unidad, se elige sola; si no, se elige en **Mis vehículos**.
   Cambiar de unidad recarga la app, así se cierra la suscripción WSS de la unidad anterior.
3. **Editor de demos**: pasos ordenados con comando, duración (100–5000 ms) y pausa (0–5000 ms); máximo 30 pasos
   y 120 s. Se valida aquí y otra vez en la API (comandos de ESA unidad).
4. **Invitado**: reserva exclusiva y temporal; solo los comandos permitidos; sin DEMO. Al terminar, vencer o
   desconectarse, la API envía DETENER a la unidad.

### Configurar el login con Google (una vez)

1. Google Cloud Console → Credenciales → ID de cliente de OAuth → **Aplicación web**.
2. Orígenes de JavaScript autorizados: `https://lissy-hub1.github.io` (y `http://localhost:5500` para pruebas).
3. En el `.env` del servidor: `GOOGLE_CLIENT_ID=<…apps.googleusercontent.com>` y `ADMIN_EMAILS=<correo admin>`;
   reinicia la API. El frontend no necesita cambios.


## Prácticas 5.1 y 5.2 · Fuentes de control alternativas (Gestos y Sensores)

Ambas se integran como **vistas nuevas** del mismo sitio (no se modificó la lógica de CONTROL). Reutilizan la
sesión de Google, el cliente REST (`api/vehiculo.js`, solo se agregó el parámetro `origen`), el WebSocket compartido
y los indicadores. Cada fuente se identifica en el campo `origen`: `CV_GESTOS` (5.1) y `SENSORES_TELEFONO` (5.2).
La versión independiente de la 5.1 sigue publicada en https://practica-5-1-cv-iot.vercel.app.

```
assets/js/fuentes/
  controlador-comandos.js      estados DESARMADO/LOCAL/ARMADO/ENVIANDO/ERROR, filtro 250 ms, un movimiento activo,
                               DETENER prioritario, pulso temporizado y respuestas tardías (sin DOM ni red)
  gestos/   config-gestos.js · gesture-engine.js (puro) · hand-tracker.js (MediaPipe) · camera.js · hand-figures.js
  sensores/ config-sensores.js · orientation-engine.js (puro) · shake-engine.js (puro) · sensor-manager.js
            (permisos y listeners) · phone-figures.js
assets/js/vistas/ fuente-comun.js (panel, consola, «En ejecución», adaptador REST) · gestos.js · sensores.js
assets/css/fuentes.css
tests/  gestos-motor.test.mjs · controlador-gestos.test.mjs · sensores.test.mjs   →  node --test tests/*.test.mjs
```

### Seguridad común
- **No hay modo local:** todo gesto se envía a la API. Las vistas inician **DESARMADAS** y solo envían después de
  pulsar **Armar** (requiere catálogo, API y WSS en línea). **Desarmar** deja de enviar y pide DETENER si había movimiento.
- Un candidato se envía solo si se mantiene 250 ms y solo en la **transición** (nunca por muestra o fotograma).
- Un solo movimiento activo; cambiar de dirección = DETENER y luego el nuevo comando. DETENER siempre tiene prioridad
  (botón de la barra o `Esc`).
- **Selección exclusiva de fuente:** al cambiar de sección (Control, Gestos, Sensores…) la vista que sale se desarma,
  pide DETENER si había movimiento y apaga la cámara o los sensores.
- Al ocultar la página, perder el WSS o fallar la API: se desarma, se intenta DETENER y hay que rearmar a mano.
  No se reproducen comandos al reconectar. Un 201 o un evento WSS **no** confirman la ejecución física.

### Interfaz
Lo principal son los tres pasos **1 Gesto/Movimiento detectado › 2 Solicitud REST (HTTP 201) › 3 Evento WSS**
(con la correlación «coincide con tu solicitud (N ms)»). La barra **Catálogo · Armar · DETENER** queda fija abajo en el
teléfono; el catálogo de gestos/movimientos se abre en una ventana emergente y la consola está plegada.

### Sensores (5.2)
| Movimiento del teléfono | Candidato | Comando real | Umbral inicial |
|---|---|---|---|
| Inclinar hacia **atrás** (beta relativo +) | `TEL_ADELANTE` | AVANZAR | 12° |
| Inclinar hacia **delante** (beta relativo −) | `TEL_ATRAS` | RETROCEDER | 12° |
| Inclinar a izquierda / derecha (gamma relativo) | `TEL_ORUGAS_*` | GIRAR_IZQUIERDA / GIRAR_DERECHA | 10° |
| Girar sobre la mesa (alpha relativo, diferencia circular) | `TEL_CABINA_*` | TORRETA_IZQUIERDA / TORRETA_DERECHA | 15° |
| Sacudida hacia arriba / abajo (eje vertical del mundo) | `SACUDIDA_*` | DESCARGAR / EXCAVAR (pulso 500 ms + DETENER) | 5 m/s², ventana 100–300 ms, bloqueo 800 ms |
| Botones táctiles | `TACTIL_*` | LUCES / MUSICA | — |
| Neutral o conflicto | — | DETENER | histéresis 4° |

El catálogo no tiene SUBIR_PALA/BAJAR_PALA: se usan DESCARGAR («Subir brazo y abrir pala») y EXCAVAR («Bajar brazo y
cerrar pala»). Para armar hay que activar sensores, calibrar y estar en neutral. Durante una sacudida se suspende la
orientación y después se exige volver a neutral. Sin lecturas durante 600 ms → se desarma. Los ejes se transforman si
la pantalla gira; se recomienda retrato. Las lecturas **nunca** se envían a la red: solo comandos. Permisos: iOS pide
autorización con «Activar sensores»; Android (Chrome) no la pide. Requiere HTTPS.


## Práctica 5.3 · Control por voz con IA (vista Voz)

```
Micrófono → MediaRecorder (MIME comprobado con isTypeSupported) → WAV 16 kHz mono en el navegador (≤ 8 s, ≤ 2 MB)
  → POST /voice/interpret (servicio auxiliar en la API, Gemini o Groq) → PROPUESTA {codigo, duracion_ms}
  → validación otra vez en el navegador contra el catálogo real → «Confirmar» (solo armado)
  → POST /vehiculos/{id}/movimientos (origen VOZ_IA) → evento WSS
```
- Archivos: `assets/js/fuentes/voz/` (`audio-manager.js`, `ai-client.js`, `voice-validator.js`, `config-voz.js`) y
  `assets/js/vistas/voz.js`; reutiliza `controlador-comandos.js`, `fuente-comun.js`, la sesión, REST y WSS.
- Estados: DESARMADO/ARMADO del control y LISTO · GRABANDO · INTERPRETANDO · PROPUESTA · CONFIRMADO · ERROR de la voz.
- La IA **solo propone**: cada propuesta se confirma a mano y caduca a los 20 s. Movimientos = pulso de 500–1000 ms
  + DETENER; LUCES/MUSICA alternan; **DETENER es directo, sin IA** (botón o `Esc`).
- Ante error de IA, 429, tiempo agotado, JSON inválido o pérdida del WSS se invalida la propuesta y se desarma;
  nada se reenvía solo. Al ocultar la página o cambiar de sección se cancela la grabación/propuesta.
- Sin micrófono o con permiso denegado: **entrada de texto de prueba** (claramente identificada).
- El audio no se guarda; la página avisa que la voz se envía al proveedor elegido. No hay claves de IA en el navegador.

## Práctica 5.4 · Gemelo digital 3D de la excavadora

Visor Three.js con la excavadora articulada (amarilla con detalles azules) en una **ventana emergente** disponible en
CONTROL, Monitoreo, Gestos, Sensores y Voz: se abre con el botón flotante «Gemelo 3D» (que siempre muestra si estás en
Simulador o Real), se esconde con × y se arrastra por la cabecera. Es un solo visor, así todas las vistas comparten el gemelo.

- **Modelo**: paramétrico en OpenSCAD (`modelo/excavadora.scad`, sugerido por el profesor). `sh modelo/exportar.sh`
  exporta cada pieza móvil a `modelo/stl/` en su marco local, con el origen en el pasador real. Materiales PBR en
  Three.js. Medidas provisionales y tabla de comparación (meta ≤ 5 %): `modelo/MEDIDAS.md`.
- **Jerarquía**: `excavator → chassis → track_left / track_right / turret_pivot`; `turret_pivot → cabin / boom_pivot`;
  `boom_pivot → stick_pivot → bucket_pivot`. Pistones visuales entre anclajes, orugas con zapatas y ruedas que giran,
  luces de trabajo y baliza con `LUCES`.
- **Módulos** (`assets/js/gemelo/`): `twin-config.js` (medidas, límites, velocidades, mapeo), `twin-motion.js`
  (cinemática pura con delta acotado; orugas diferenciales `v = (vR+vL)/2`, `giro = (vR−vL)/separación`; se detiene con
  DETENER, al vencer el plazo de 5 s o al llegar a un límite), `twin-sync.js` (modalidades y eventos WSS),
  `twin-model.js` (escena), `twin-panel.js` (interfaz).
- **Simulador / Real** (empieza en Simulador): en Simulador `api.registrarMovimiento` se intercepta y no sale ninguna
  petición de movimiento; la DEMO de la API no se ejecuta. Para pasar a Real hay que confirmar en una ventana. En Real
  el gemelo solo se mueve con eventos WSS válidos (misma unidad, tipo conocido, sin duplicados ni eventos tardíos); al
  perder o recuperar el WSS se detiene, la pose queda «desconocida» y no se repiten órdenes viejas. Cambiar de modalidad
  y el DETENER del panel desarman Gestos/Sensores/Voz y piden DETENER.
- La pose es **estimada** (el vehículo no tiene sensores de posición). Latencia mostrada = POST → evento WSS.
- Pruebas: `node --test tests/*.test.mjs` (incluye `tests/gemelo.test.mjs` con eventos sintéticos).
