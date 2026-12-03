/* Motor de sacudidas (práctica 5.2). FUNCIONES PURAS: el estado se pasa y se devuelve (sin DOM, sin red).
   1) Obtiene la aceleración LINEAL del teléfono: `acceleration` (sin gravedad) o, si es null, la estima con
      `accelerationIncludingGravity` menos la gravedad filtrada (validada: |g| ≈ 9.81 m/s²).
   2) La proyecta al eje VERTICAL del mundo con la orientación (beta, gamma).
   3) Reconoce la primera fase (|a| > umbral) y su frenado contrario dentro de la ventana 100–300 ms.
      El frenado NO se interpreta como otra orden. Tras reconocerla hay bloqueo de 800 ms. */

const G = 9.81;
const RAD = Math.PI / 180;

/** Vector «arriba» del mundo expresado en el marco del teléfono (rotación Z-X'-Y'' de DeviceOrientation). */
export function arribaEnTelefono(beta, gamma) {
  const b = beta * RAD; const g = gamma * RAD;
  return { x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g) };
}

/** Componente vertical (m/s², + = hacia arriba) de una aceleración lineal del teléfono. */
export function aceleracionVertical(a, beta, gamma) {
  const u = arribaEnTelefono(beta, gamma);
  return a.x * u.x + a.y * u.y + a.z * u.z;
}

const finito3 = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);

export function estadoInicial() {
  return { fase: 'REPOSO', signo: 0, desde: 0, bloqueoHasta: -Infinity, gravedad: null, muestrasGravedad: 0, gravedadValida: false };
}

/**
 * Obtiene la aceleración lineal. Devuelve { lineal, gravedad, fuente } o { lineal: null, motivo }.
 * fuente: 'acceleration' (del navegador) | 'estimada' (pasa-bajas sobre includingGravity, ya validada).
 */
export function aceleracionLineal(muestra, gravedadPrevia, muestrasPrevias, cfg, validaPrevia = false) {
  if (finito3(muestra.acceleration)) return { lineal: muestra.acceleration, gravedad: gravedadPrevia, muestras: muestrasPrevias, valida: validaPrevia, fuente: 'acceleration' };
  const aig = muestra.accelerationIncludingGravity;
  if (!finito3(aig)) return { lineal: null, gravedad: gravedadPrevia, muestras: muestrasPrevias, valida: validaPrevia, motivo: 'Sin datos de aceleración' };
  const k = cfg.GRAVEDAD_FILTRO;
  let g = gravedadPrevia ? { ...gravedadPrevia } : { ...aig };
  const dif = gravedadPrevia ? Math.hypot(aig.x - g.x, aig.y - g.y, aig.z - g.z) : 0;
  // Pasa-bajas; se congela durante aceleraciones fuertes para no «absorber» la propia sacudida.
  if (gravedadPrevia && dif < cfg.UMBRAL * 0.5) {
    g = { x: g.x + k * (aig.x - g.x), y: g.y + k * (aig.y - g.y), z: g.z + k * (aig.z - g.z) };
  }
  const muestras = muestrasPrevias + 1;
  const error = Math.abs(Math.hypot(g.x, g.y, g.z) - G);
  // Se valida una vez estabilizada (|g| ≈ 9.81); solo se invalida si se desvía mucho.
  const valida = validaPrevia ? error <= cfg.GRAVEDAD_TOLERANCIA * 3 : muestras >= 20 && error <= cfg.GRAVEDAD_TOLERANCIA;
  if (!valida) return { lineal: null, gravedad: g, muestras, valida, motivo: 'Estimando la gravedad…' };
  return { lineal: { x: aig.x - g.x, y: aig.y - g.y, z: aig.z - g.z }, gravedad: g, muestras, valida, fuente: 'estimada' };
}

/**
 * Procesa una muestra de movimiento.
 * @param {object} estado  estado anterior (estadoInicial())
 * @param {{acceleration?:{x,y,z}|null, accelerationIncludingGravity?:{x,y,z}|null, t:number}} muestra
 * @param {{beta:number, gamma:number}|null} orientacion  orientación válida del mismo instante
 * @param {object} cfg  CONFIG_SENSORES.SACUDIDA
 * @returns {{estado:object, evento:'SACUDIDA_ARRIBA'|'SACUDIDA_ABAJO'|null, vertical:number|null, enCurso:boolean, motivo?:string, fuente?:string}}
 */
export function procesar(estado, muestra, orientacion, cfg) {
  const t = muestra.t;
  const lin = aceleracionLineal(muestra, estado.gravedad, estado.muestrasGravedad, cfg, estado.gravedadValida);
  let e = { ...estado, gravedad: lin.gravedad, muestrasGravedad: lin.muestras, gravedadValida: lin.valida };
  if (!lin.lineal) return { estado: { ...e, fase: 'REPOSO' }, evento: null, vertical: null, enCurso: false, motivo: lin.motivo };
  if (!orientacion || !Number.isFinite(orientacion.beta) || !Number.isFinite(orientacion.gamma)) {
    return { estado: { ...e, fase: 'REPOSO' }, evento: null, vertical: null, enCurso: false, motivo: 'Sin orientación válida para proyectar' };
  }
  const v = aceleracionVertical(lin.lineal, orientacion.beta, orientacion.gamma);
  const base = { vertical: v, fuente: lin.fuente };

  if (t < e.bloqueoHasta) return { ...base, estado: { ...e, fase: 'BLOQUEO' }, evento: null, enCurso: false };

  if (e.fase !== 'PRIMERA') {
    if (Math.abs(v) >= cfg.UMBRAL) {
      e = { ...e, fase: 'PRIMERA', signo: Math.sign(v), desde: t };
      return { ...base, estado: e, evento: null, enCurso: true };
    }
    return { ...base, estado: { ...e, fase: 'REPOSO' }, evento: null, enCurso: false };
  }

  // Primera fase en curso: se espera el frenado contrario dentro de la ventana.
  const transcurrido = t - e.desde;
  if (transcurrido > cfg.VENTANA_MAX_MS) {
    return { ...base, estado: { ...e, fase: 'REPOSO', signo: 0 }, evento: null, enCurso: false, motivo: 'Sin frenado: no es sacudida' };
  }
  const frena = Math.sign(v) === -e.signo && Math.abs(v) >= cfg.UMBRAL * cfg.FRENADO;
  if (frena) {
    if (transcurrido < cfg.VENTANA_MIN_MS) {
      return { ...base, estado: { ...e, fase: 'REPOSO', signo: 0 }, evento: null, enCurso: false, motivo: 'Vibración demasiado corta' };
    }
    const evento = e.signo > 0 ? 'SACUDIDA_ARRIBA' : 'SACUDIDA_ABAJO';
    return { ...base, estado: { ...e, fase: 'BLOQUEO', signo: 0, bloqueoHasta: t + cfg.BLOQUEO_MS }, evento, enCurso: false };
  }
  return { ...base, estado: e, evento: null, enCurso: true };
}
