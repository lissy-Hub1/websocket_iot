/* Motor de orientación (práctica 5.2). FUNCIONES PURAS: sin DOM, sin red, sin listeners.
   Entrada: muestras de DeviceOrientationEvent {alpha, beta, gamma, t} (grados, t monotónico en ms),
   la calibración neutral y la configuración. Salida: ángulos relativos y un CANDIDATO de comando.
   El filtro temporal (250 ms) y el envío viven en controlador-comandos.js.

   Ejes de DeviceOrientation: alpha = giro sobre Z (0…360), beta = sobre X (−180…180), gamma = sobre Y (−90…90). */

/** Normaliza un ángulo a −180…180 (diferencia circular: 359° − 1° = −2°). */
export function normalizarAngulo(a) {
  if (!Number.isFinite(a)) return NaN;
  const r = ((a + 180) % 360 + 360) % 360 - 180;
  return r === -180 ? 180 : r;
}

/** Diferencia circular b − a en −180…180. */
export const diferenciaCircular = (a, b) => normalizarAngulo(b - a);

/**
 * Transforma beta/gamma según la orientación de la PANTALLA (screen.orientation.angle), para que «delante» y
 * «derecha» sigan siendo los de la persona si gira el teléfono a horizontal. alpha se corrige con el ángulo.
 */
export function transformarPantalla({ alpha, beta, gamma }, anguloPantalla = 0) {
  switch (((anguloPantalla % 360) + 360) % 360) {
    case 90: return { alpha: normalizarAngulo(alpha + 90), beta: gamma, gamma: -beta };
    case 180: return { alpha: normalizarAngulo(alpha + 180), beta: -beta, gamma: -gamma };
    case 270: return { alpha: normalizarAngulo(alpha - 90), beta: -gamma, gamma: beta };
    default: return { alpha, beta, gamma };
  }
}

/** ¿La muestra es utilizable? (números finitos y no obsoleta). */
export function muestraValida(m, ahora, cfg) {
  if (!m || ![m.alpha, m.beta, m.gamma].every(Number.isFinite)) return { ok: false, motivo: 'Lectura nula del sensor' };
  if (Number.isFinite(ahora) && Number.isFinite(m.t) && ahora - m.t > cfg.MUESTRA_MAX_MS) return { ok: false, motivo: 'Lectura atrasada' };
  return { ok: true };
}

/** Filtro exponencial de ruido; alpha se filtra de forma circular para no saltar en 359°/0°. */
export function filtrar(previo, m, k) {
  if (!previo) return { alpha: m.alpha, beta: m.beta, gamma: m.gamma, t: m.t };
  return {
    alpha: normalizarAngulo(previo.alpha + k * diferenciaCircular(previo.alpha, m.alpha)),
    beta: previo.beta + k * (m.beta - previo.beta),
    gamma: previo.gamma + k * (m.gamma - previo.gamma),
    t: m.t,
  };
}

/** Captura la posición neutral (la muestra filtrada actual). */
export function calibrar(m, cfg) {
  if (!m || ![m.alpha, m.beta, m.gamma].every(Number.isFinite)) return { ok: false, motivo: 'No hay lecturas válidas del sensor.' };
  if (Math.abs(m.beta) > cfg.BETA_LIMITE) return { ok: false, motivo: 'Inclina menos el teléfono: casi vertical las lecturas son inestables.' };
  return { ok: true, calibracion: { alpha: m.alpha, beta: m.beta, gamma: m.gamma } };
}

/** Ángulos relativos a la neutral, ya con el signo de «delante», «derecha» e «izquierda» de la configuración. */
export function relativos(m, cal, cfg) {
  return {
    avance: cfg.SIGNO_AVANCE * normalizarAngulo(m.beta - cal.beta),   // + = AVANZAR (inclinar hacia atrás)
    orugas: cfg.SIGNO_ORUGAS * normalizarAngulo(m.gamma - cal.gamma), // + = a la derecha
    cabina: cfg.SIGNO_CABINA * diferenciaCircular(cal.alpha, m.alpha), // + = a la izquierda
  };
}

/**
 * Interpreta una muestra filtrada.
 * @param {{alpha:number, beta:number, gamma:number, t:number}|null} m
 * @param {{cfg:object, calibracion:object|null, previo?:string|null, ahora?:number}} o
 * @returns {{candidato:string, motivo:string, rel:object|null}}
 *   candidato ∈ TEL_ADELANTE | TEL_ATRAS | TEL_ORUGAS_IZQUIERDA | TEL_ORUGAS_DERECHA | TEL_CABINA_IZQUIERDA |
 *               TEL_CABINA_DERECHA | NEUTRO | CONFLICTO | INVALIDO | SIN_CALIBRAR
 */
export function interpretar(m, { cfg, calibracion, previo = null, ahora }) {
  const valida = muestraValida(m, ahora, cfg);
  if (!valida.ok) return { candidato: 'INVALIDO', motivo: valida.motivo, rel: null };
  if (!calibracion) return { candidato: 'SIN_CALIBRAR', motivo: 'Falta capturar la posición neutral', rel: null };
  if (Math.abs(m.beta) > cfg.BETA_LIMITE) return { candidato: 'INVALIDO', motivo: 'Teléfono casi vertical', rel: null };
  const rel = relativos(m, calibracion, cfg);
  // Con histéresis: si el comando previo era de ese eje, basta con superar (zona − histéresis) para seguir.
  const umbral = (gesto, zona) => (previo === gesto ? zona - cfg.HISTERESIS : zona);
  const candidatos = [];
  const agregar = (gesto, valor, zona) => { if (Math.abs(valor) >= umbral(gesto, zona)) candidatos.push([gesto, Math.abs(valor) / zona]); };
  agregar(rel.avance >= 0 ? 'TEL_ADELANTE' : 'TEL_ATRAS', rel.avance, cfg.ZONA_AVANCE);
  agregar(rel.orugas >= 0 ? 'TEL_ORUGAS_DERECHA' : 'TEL_ORUGAS_IZQUIERDA', rel.orugas, cfg.ZONA_ORUGAS);
  agregar(rel.cabina >= 0 ? 'TEL_CABINA_IZQUIERDA' : 'TEL_CABINA_DERECHA', rel.cabina, cfg.ZONA_CABINA);
  if (!candidatos.length) return { candidato: 'NEUTRO', motivo: 'Posición neutral', rel };
  candidatos.sort((a, b) => b[1] - a[1]);
  if (candidatos.length > 1 && candidatos[0][1] < candidatos[1][1] * cfg.DOMINANCIA) {
    return { candidato: 'CONFLICTO', motivo: 'Dos ejes inclinados a la vez', rel };
  }
  return { candidato: candidatos[0][0], motivo: 'Inclinación/rotación sostenida', rel };
}
