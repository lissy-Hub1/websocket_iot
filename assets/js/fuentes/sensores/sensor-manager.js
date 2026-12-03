/* Gestor de sensores inerciales del teléfono (práctica 5.2). Única pieza que toca las APIs del navegador:
   - Pide permisos con DeviceOrientationEvent.requestPermission / DeviceMotionEvent.requestPermission (iOS)
     desde un gesto del usuario; maneja denegación, ausencia de API y contexto no seguro (HTTPS).
   - Registra 'deviceorientation' y 'devicemotion', agrega marca de tiempo MONOTÓNICA (performance.now())
     y el ángulo de la pantalla; retira los listeners al desactivar.
   - No interpreta nada: entrega muestras crudas a quien las pida. Las lecturas NUNCA se envían a la red. */

export class ErrorSensores extends Error {}

const anguloPantalla = () => (globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0);

/** Qué ofrece este navegador (sin pedir permisos). */
export function disponibilidad() {
  return {
    seguro: Boolean(globalThis.isSecureContext),
    orientacion: 'DeviceOrientationEvent' in globalThis,
    movimiento: 'DeviceMotionEvent' in globalThis,
    pidePermiso: typeof globalThis.DeviceOrientationEvent?.requestPermission === 'function'
      || typeof globalThis.DeviceMotionEvent?.requestPermission === 'function',
  };
}

async function pedir(clase) {
  if (typeof clase?.requestPermission !== 'function') return 'granted';   // Android / escritorio: no se pide
  try { return await clase.requestPermission(); } catch { return 'denied'; }
}

/**
 * @param {{alOrientacion:(m:object)=>void, alMovimiento:(m:object)=>void}} o
 */
export function crearGestorSensores({ alOrientacion, alMovimiento }) {
  let activo = false;

  const enOrientacion = (e) => alOrientacion({
    alpha: e.alpha, beta: e.beta, gamma: e.gamma, absoluto: Boolean(e.absolute),
    t: performance.now(), pantalla: anguloPantalla(),
  });
  const vector = (v) => (v ? { x: v.x, y: v.y, z: v.z } : null);
  const enMovimiento = (e) => alMovimiento({
    acceleration: vector(e.acceleration),
    accelerationIncludingGravity: vector(e.accelerationIncludingGravity),
    rotationRate: e.rotationRate ? { alpha: e.rotationRate.alpha, beta: e.rotationRate.beta, gamma: e.rotationRate.gamma } : null,
    intervalo: e.interval, t: performance.now(), pantalla: anguloPantalla(),
  });

  return {
    get activo() { return activo; },

    /** Debe llamarse desde un clic/toque (iOS exige gesto del usuario para pedir permiso). */
    async activar() {
      const d = disponibilidad();
      if (!d.seguro) throw new ErrorSensores('Los sensores solo funcionan con HTTPS (o localhost).');
      if (!d.orientacion && !d.movimiento) throw new ErrorSensores('Este navegador no ofrece sensores de orientación ni de movimiento.');
      const [po, pm] = await Promise.all([pedir(globalThis.DeviceOrientationEvent), pedir(globalThis.DeviceMotionEvent)]);
      if (po !== 'granted' && pm !== 'granted') throw new ErrorSensores('Permiso de sensores denegado. Actívalo en los ajustes del navegador.');
      if (po === 'granted' && d.orientacion) globalThis.addEventListener('deviceorientation', enOrientacion);
      if (pm === 'granted' && d.movimiento) globalThis.addEventListener('devicemotion', enMovimiento);
      activo = true;
      return { orientacion: po === 'granted' && d.orientacion, movimiento: pm === 'granted' && d.movimiento };
    },

    /** Retira los listeners (al desactivar, salir de la vista u ocultar la página). */
    desactivar() {
      globalThis.removeEventListener('deviceorientation', enOrientacion);
      globalThis.removeEventListener('devicemotion', enMovimiento);
      activo = false;
    },
  };
}
