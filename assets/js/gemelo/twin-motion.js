/* Práctica 5.4 · Cinemática del gemelo (FUNCIONES PURAS: sin Three.js, sin DOM, sin red).
   Integra el movimiento por delta de tiempo (7.3): un comando activa velocidades; el estado avanza en cada
   cuadro y se detiene al recibir DETENER, al vencer su plazo o al llegar a un límite. Nunca reproduce
   animaciones fijas por evento ni prolonga un movimiento por falta de STOP. */
import { GEMELO, aRad, canonico } from './twin-config.js';

const ARTIC = Object.keys(GEMELO.ARTICULACIONES);

function poseInicial(cfg) {
  const pose = { x: 0, z: 0, yaw: 0, faseIzq: 0, faseDer: 0 };
  for (const [k, a] of Object.entries(cfg.ARTICULACIONES)) pose[k] = aRad(a.inicial);
  return pose;
}

/**
 * @param {object} [cfg] configuración (por defecto GEMELO)
 * @returns {{pose, activo, luces, musica, iniciar, detener, alternar, paso, restablecer}}
 */
export function crearMovimiento(cfg = GEMELO) {
  let pose = poseInicial(cfg);
  let activo = null;          // { codigo, plan, hasta, fuente }
  let luces = false;
  let musica = false;

  const limites = Object.fromEntries(ARTIC.map((k) => {
    const a = cfg.ARTICULACIONES[k];
    return [k, { min: aRad(a.min), max: aRad(a.max), vel: aRad(a.velocidad) }];
  }));

  function iniciar(codigo, { ahora, duracionMs, fuente = '' } = {}) {
    const nombre = canonico(codigo);
    if (nombre === cfg.DETENER) { detener('DETENER'); return { ok: true, tipo: 'detener' }; }
    if (cfg.INTERRUPTORES.includes(nombre)) return { ok: true, tipo: 'interruptor', ...alternar(nombre) };
    const plan = cfg.MOVIMIENTOS[nombre];
    if (!plan) return { ok: false, motivo: 'desconocido' };
    const ms = Math.min(Number.isFinite(duracionMs) && duracionMs > 0 ? duracionMs : cfg.DURACION_MAX_MS, cfg.DURACION_MAX_MS);
    activo = { codigo: nombre, plan, hasta: ahora + ms, fuente };   // un solo movimiento activo: reemplaza al anterior
    return { ok: true, tipo: 'movimiento', duracionMs: ms };
  }

  function detener(motivo = 'DETENER') {
    const habia = activo?.codigo ?? null;
    activo = null;
    return { habia, motivo };
  }

  function alternar(nombre) {
    if (nombre === 'LUCES') luces = !luces;
    if (nombre === 'MUSICA') musica = !musica;
    return { luces, musica };
  }

  /** Avanza `dt` segundos (acotado). Devuelve { fin: motivo|null }. */
  function paso(dt, ahora) {
    if (!activo) return { fin: null };
    if (ahora >= activo.hasta) { const r = detener('plazo'); return { fin: r.motivo, codigo: r.habia }; }
    const t = Math.min(Math.max(dt, 0), cfg.DT_MAX_S);
    const { plan } = activo;
    let algunoSeMovio = false;

    if (plan.orugas) {
      const v = cfg.TRASLACION.VELOCIDAD_M_S;
      const [l, r] = plan.orugas;
      const vL = l * v; const vR = r * v;
      const lineal = (vR + vL) / 2;
      const giro = (vR - vL) / cfg.TRASLACION.SEPARACION_M;
      const yaw = pose.yaw + giro * t;
      // marco Three.js: X al frente, Y arriba; yaw + gira el frente hacia la izquierda (−Z)
      const x = pose.x + lineal * Math.cos(yaw) * t;
      const z = pose.z - lineal * Math.sin(yaw) * t;
      const lim = cfg.TRASLACION.LIMITE_PATIO_M;
      if (Math.hypot(x, z) > lim && Math.hypot(x, z) > Math.hypot(pose.x, pose.z)) {
        const r2 = detener('limite'); return { fin: r2.motivo, codigo: r2.habia };
      }
      pose = { ...pose, x, z, yaw: normalizar(yaw), faseIzq: pose.faseIzq + vL * t, faseDer: pose.faseDer + vR * t };
      algunoSeMovio = true;
    }
    for (const k of ARTIC) {
      const dir = plan[k];
      if (!dir) continue;
      const { min, max, vel } = limites[k];
      const antes = pose[k];
      const despues = Math.min(max, Math.max(min, antes + dir * vel * t));
      if (despues !== antes) algunoSeMovio = true;
      pose = { ...pose, [k]: despues };
    }
    if (!algunoSeMovio) { const r = detener('limite'); return { fin: r.motivo, codigo: r.habia }; }
    return { fin: null };
  }

  /** Reset VISUAL (no físico): vuelve a la pose inicial y apaga luces/música del gemelo. */
  function restablecer() { pose = poseInicial(cfg); activo = null; luces = false; musica = false; }

  return {
    get pose() { return pose; },
    get activo() { return activo && { codigo: activo.codigo, hasta: activo.hasta, fuente: activo.fuente }; },
    get luces() { return luces; },
    get musica() { return musica; },
    iniciar, detener, alternar, paso, restablecer,
  };
}

const normalizar = (a) => Math.atan2(Math.sin(a), Math.cos(a));
