/* Configuración del módulo de ELECTRÓNICA SENSORIAL (práctica 5.2) integrado al frontend RIG·OS.
   La URL de la API, la sesión y el cliente REST son los de la plataforma (config.js y api/).
   Todos los umbrales son valores iniciales ajustables tras probar con el teléfono real. */

export const CONFIG_SENSORES = Object.freeze({
  ORIGEN: 'SENSORES_TELEFONO',    // campo `origen` del POST de movimiento (máx. 30 caracteres)

  ORIENTACION: Object.freeze({
    // Signos: DeviceOrientation da beta + al levantar el borde superior y gamma + al bajar el borde derecho;
    // alpha crece al girar el teléfono en sentido antihorario visto desde arriba. Se validan con el teléfono real.
    SIGNO_AVANCE: 1,              // beta relativo POSITIVO (inclinar hacia ATRÁS, borde superior hacia ti) = AVANZAR
    SIGNO_ORUGAS: 1,              // gamma relativo POSITIVO (inclinar a la derecha) = GIRAR_DERECHA
    SIGNO_CABINA: 1,              // alpha relativo POSITIVO (girar a la izquierda) = TORRETA_IZQUIERDA
    ZONA_AVANCE: 12,              // grados: zona muerta de avance/retroceso
    ZONA_ORUGAS: 10,              // grados: zona muerta de giro de orugas (PDF: 10°)
    ZONA_CABINA: 15,              // grados: zona muerta de giro de cabina (PDF: 15°)
    HISTERESIS: 4,                // grados que hay que regresar para salir de un comando
    DOMINANCIA: 1.35,             // un eje gana si supera al segundo en esta proporción; si no, CONFLICTO
    FILTRO: 0.35,                 // filtro exponencial (0 = sin cambio, 1 = sin filtro)
    MUESTRA_MAX_MS: 400,          // muestra más vieja que esto = datos obsoletos (INVALIDO)
    BETA_LIMITE: 80,              // cerca de ±90° gamma es inestable (bloqueo de cardán): INVALIDO
  }),

  SACUDIDA: Object.freeze({
    UMBRAL: 5,                    // m/s² de aceleración vertical para la primera fase
    FRENADO: 0.6,                 // el frenado contrario debe superar UMBRAL × FRENADO
    VENTANA_MIN_MS: 100,          // el frenado debe llegar entre 100 ms …
    VENTANA_MAX_MS: 300,          // … y 300 ms después de iniciar la primera fase
    BLOQUEO_MS: 800,              // tras una sacudida se ignoran nuevas sacudidas
    PULSO_MS: 500,                // duración del pulso simulado (después se pide DETENER)
    GRAVEDAD_FILTRO: 0.1,         // filtro pasa-bajas para estimar la gravedad cuando `acceleration` es null
    GRAVEDAD_TOLERANCIA: 1.5,     // |g| estimada debe estar en 9.81 ± 1.5 m/s² para considerarla válida
  }),

  CONTROL: Object.freeze({
    ESTABLE_MS: 250,              // estabilidad antes de enviar
    PERDIDA_MS: 200,              // datos inválidos o conflicto con movimiento activo → DETENER
    SIN_SENSOR_MS: 600,           // sin muestras durante este tiempo = sensor perdido → desarmar
    PETICION_MS: 6000,
    DETENER_MS: 5000,
  }),
});

/* Correspondencia candidato → comando del catálogo REAL (se busca por nombre en GET /vehiculos/{id}).
   El catálogo no tiene SUBIR_PALA / BAJAR_PALA: se usan sus equivalentes reales por descripción
   (DESCARGAR = «Subir brazo y abrir pala», EXCAVAR = «Bajar brazo y cerrar pala»). */
export const MAPA_SENSORES = Object.freeze([
  { gesto: 'TEL_ADELANTE', eje: 'beta', tipo: 'movimiento', comando: 'AVANZAR', alternativas: ['ADELANTE'],
    como: 'Inclina el teléfono hacia atrás (borde superior hacia ti)' },
  { gesto: 'TEL_ATRAS', eje: 'beta', tipo: 'movimiento', comando: 'RETROCEDER', alternativas: ['ATRAS', 'REVERSA'],
    como: 'Inclina el teléfono hacia delante (borde superior lejos de ti)' },
  { gesto: 'TEL_ORUGAS_IZQUIERDA', eje: 'gamma', tipo: 'movimiento', comando: 'GIRAR_IZQUIERDA', alternativas: ['ORUGAS_IZQUIERDA', 'IZQUIERDA'],
    como: 'Inclina el teléfono a la izquierda' },
  { gesto: 'TEL_ORUGAS_DERECHA', eje: 'gamma', tipo: 'movimiento', comando: 'GIRAR_DERECHA', alternativas: ['ORUGAS_DERECHA', 'DERECHA'],
    como: 'Inclina el teléfono a la derecha' },
  { gesto: 'TEL_CABINA_IZQUIERDA', eje: 'alpha', tipo: 'movimiento', comando: 'TORRETA_IZQUIERDA', alternativas: ['CABINA_IZQUIERDA'],
    como: 'Gira el teléfono sobre la mesa hacia la izquierda' },
  { gesto: 'TEL_CABINA_DERECHA', eje: 'alpha', tipo: 'movimiento', comando: 'TORRETA_DERECHA', alternativas: ['CABINA_DERECHA'],
    como: 'Gira el teléfono sobre la mesa hacia la derecha' },
  { gesto: 'SACUDIDA_ARRIBA', eje: 'vertical', tipo: 'pulso', comando: 'DESCARGAR', alternativas: ['SUBIR_PALA', 'SUBIR_BRAZO'],
    como: 'Sacudida corta hacia arriba (pulso de 500 ms)' },
  { gesto: 'SACUDIDA_ABAJO', eje: 'vertical', tipo: 'pulso', comando: 'EXCAVAR', alternativas: ['BAJAR_PALA', 'BAJAR_BRAZO'],
    como: 'Sacudida corta hacia abajo (pulso de 500 ms)' },
  { gesto: 'TACTIL_LUCES', eje: 'tactil', tipo: 'pulso', comando: 'LUCES', alternativas: ['LUZ'], como: 'Botón táctil' },
  { gesto: 'TACTIL_MUSICA', eje: 'tactil', tipo: 'pulso', comando: 'MUSICA', alternativas: ['CLAXON', 'BOCINA'], como: 'Botón táctil' },
  { gesto: 'DETENER', eje: 'neutral', tipo: 'detener', comando: 'DETENER', alternativas: ['PARAR', 'ALTO', 'STOP'],
    como: 'Posición neutral, soltar el botón o DETENER' },
]);
