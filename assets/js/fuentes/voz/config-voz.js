/* Configuración del módulo de VOZ CON IA (práctica 5.3) integrado al frontend RIG·OS.
   La IA vive en el servidor (POST /voice/interpret): aquí NO hay claves. La URL de la API, la sesión y el cliente
   REST son los de la plataforma. */

export const CONFIG_VOZ = Object.freeze({
  ORIGEN: 'VOZ_IA',               // campo `origen` del POST de movimiento (máx. 30 caracteres)
  MAX_SEGUNDOS: 8,                // la grabación se detiene sola a los 8 s
  MAX_BYTES: 2 * 1024 * 1024,     // el WAV no puede pasar de 2 MB
  TASA_WAV: 16000,                // se envía WAV PCM mono 16 kHz (Gemini y Whisper lo aceptan)
  INTERPRETAR_MS: 30000,          // tiempo máximo esperando a la IA
  VIGENCIA_MS: 20000,             // una propuesta caduca si no se confirma en 20 s
  DURACION_MIN_MS: 500,           // duración simulada permitida para movimientos
  DURACION_MAX_MS: 1000,
  CONTROL: Object.freeze({ ESTABLE_MS: 0, PERDIDA_MS: 200, PETICION_MS: 6000, DETENER_MS: 5000 }),
  PROVEEDORES: Object.freeze([
    { id: 'gemini', nombre: 'Gemini', detalle: 'Google · escucha el audio y responde JSON' },
    { id: 'groq', nombre: 'Groq', detalle: 'Whisper transcribe + modelo de chat interpreta' },
  ]),
});

/* Comandos que se pueden pedir por voz (se buscan por nombre en el catálogo REAL de la unidad). */
export const MAPA_VOZ = Object.freeze([
  { gesto: 'AVANZAR', comando: 'AVANZAR', tipo: 'movimiento', como: '«avanza», «ve hacia adelante»' },
  { gesto: 'RETROCEDER', comando: 'RETROCEDER', tipo: 'movimiento', como: '«retrocede», «ve en reversa»' },
  { gesto: 'GIRAR_IZQUIERDA', comando: 'GIRAR_IZQUIERDA', tipo: 'movimiento', como: '«gira a la izquierda»' },
  { gesto: 'GIRAR_DERECHA', comando: 'GIRAR_DERECHA', tipo: 'movimiento', como: '«gira a la derecha»' },
  { gesto: 'TORRETA_IZQUIERDA', comando: 'TORRETA_IZQUIERDA', tipo: 'movimiento', como: '«cabina a la izquierda»' },
  { gesto: 'TORRETA_DERECHA', comando: 'TORRETA_DERECHA', tipo: 'movimiento', como: '«torreta a la derecha»' },
  { gesto: 'DESCARGAR', comando: 'DESCARGAR', tipo: 'movimiento', como: '«levanta el brazo», «sube la pala»' },
  { gesto: 'EXCAVAR', comando: 'EXCAVAR', tipo: 'movimiento', como: '«excava», «baja la pala»' },
  { gesto: 'LUCES', comando: 'LUCES', tipo: 'pulso', como: '«enciende las luces»' },
  { gesto: 'MUSICA', comando: 'MUSICA', tipo: 'pulso', como: '«pon música»' },
  { gesto: 'DETENER', comando: 'DETENER', tipo: 'detener', como: '«alto», «detente» (o el botón DETENER, sin IA)' },
]);
