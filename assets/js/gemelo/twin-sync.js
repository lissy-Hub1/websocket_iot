/* Práctica 5.4 · Sincronización del gemelo (sin Three.js ni DOM; probada con eventos sintéticos).
   - SIMULADOR (predeterminado): las cuatro entradas mueven SOLO el gemelo; no hay peticiones de movimiento.
   - REAL: el gemelo se mueve únicamente con eventos WSS válidos (8.2), no por el clic ni por el HTTP 201.
   Filtra unidad y tipo, ignora duplicados y eventos obsoletos (8.3) y, al reconectar, marca la pose como
   desconocida sin reproducir órdenes antiguas (8.5). Sin sensores la pose es «estimada», nunca «medida». */
import { GEMELO, canonico, representable } from './twin-config.js';

export const MODOS = Object.freeze({ SIMULADOR: 'SIMULADOR', REAL: 'REAL' });
const TIPOS = new Set(['movimiento', 'demo_movimiento', 'demo_fin', 'demo_cancelada', 'demo_error', 'estado_inicial']);
const MAX_VISTOS = 64;

/**
 * @param {{ movimiento: ReturnType<import('./twin-motion.js').crearMovimiento>, idVehiculo: number,
 *           alCambiar?: (estado:object) => void, reloj?: () => number, cfg?: object }} o
 */
export function crearSincronizador({ movimiento, idVehiculo, alCambiar = () => {}, reloj = () => Date.now(), cfg = GEMELO }) {
  let modo = MODOS.SIMULADOR;
  let pose = 'simulada';          // simulada | estimada | desconocida
  let ultimo = null;              // { comando, fuente, origen, recibido, resultado }
  let ultimaMarca = 0;            // timestamp (ms) del último evento aplicado: orden y obsolescencia
  let ignorados = 0;
  const vistos = [];
  const catalogoPorId = new Map();

  const instantanea = () => ({ modo, pose, ultimo, ignorados, activo: movimiento.activo, luces: movimiento.luces, musica: movimiento.musica });
  const notificar = () => alCambiar(instantanea());

  function aplicar(nombre, { duracionMs, fuente, origen, recibido }) {
    const r = movimiento.iniciar(nombre, { ahora: reloj(), duracionMs, fuente });
    ultimo = { comando: nombre, fuente, origen, recibido, resultado: r.ok ? r.tipo : r.motivo };
    notificar();
    return r;
  }

  return {
    get modo() { return modo; },
    instantanea,

    /** Catálogo real de la unidad (id_comando → nombre) para eventos que solo traen id. */
    fijarCatalogo(comandos = []) {
      catalogoPorId.clear();
      for (const c of comandos) if (c?.id != null) catalogoPorId.set(Number(c.id), canonico(c.nombre));
    },

    /** Cambia de modalidad: siempre detiene el gemelo (STOP al cambiar, 8.1). */
    cambiarModo(nuevo) {
      if (!MODOS[nuevo] || nuevo === modo) return false;
      movimiento.detener('cambio de modalidad');
      modo = nuevo;
      pose = nuevo === MODOS.SIMULADOR ? 'simulada' : 'desconocida';
      ultimaMarca = 0;
      notificar();
      return true;
    },

    /** SIMULADOR: una entrada local (joystick, gesto, sensor, voz) mueve el gemelo sin tocar la API. */
    comandoLocal(nombre, { fuente = 'local', duracionMs } = {}) {
      if (modo !== MODOS.SIMULADOR) return { ok: false, motivo: 'modo REAL: solo eventos WSS' };
      return aplicar(canonico(nombre), { duracionMs, fuente, origen: 'SIMULADOR', recibido: reloj() });
    },

    /** REAL: evento WSS de la API. Devuelve { aplicado, motivo }. */
    alEvento(e) {
      const recibido = reloj();
      const ignorar = (motivo) => { ignorados++; notificar(); return { aplicado: false, motivo }; };
      if (!e || typeof e !== 'object' || !TIPOS.has(e.tipo)) return { aplicado: false, motivo: 'tipo' };
      if (e.id_vehiculo !== idVehiculo) return { aplicado: false, motivo: 'otra unidad' };
      if (modo !== MODOS.REAL) return ignorar('simulador');

      const marca = Date.parse(e.timestamp ?? e.fecha_hora ?? '') || 0;
      const clave = [e.tipo, e.id_comando ?? '', e.comando ?? '', e.origen ?? '', e.indice ?? '', e.timestamp ?? e.fecha_hora ?? ''].join('|');
      if (vistos.includes(clave)) return ignorar('duplicado');
      vistos.push(clave);
      if (vistos.length > MAX_VISTOS) vistos.shift();
      if (marca && ultimaMarca && marca < ultimaMarca) return ignorar('obsoleto');
      if (marca) ultimaMarca = Math.max(ultimaMarca, marca);

      if (e.tipo === 'estado_inicial') {          // estado disponible al (re)conectar: NO mueve el gemelo
        pose = 'desconocida';
        ultimo = { comando: e.comando ?? null, fuente: 'estado_inicial', origen: e.origen ?? null, recibido, resultado: 'estado' };
        notificar();
        return { aplicado: false, motivo: 'estado_inicial' };
      }
      if (e.tipo === 'demo_fin' || e.tipo === 'demo_cancelada' || e.tipo === 'demo_error') {
        movimiento.detener(e.tipo);
        ultimo = { comando: cfg.DETENER, fuente: e.tipo, origen: 'DEMO', recibido, resultado: 'detener' };
        notificar();
        return { aplicado: true, motivo: e.tipo };
      }
      const nombre = canonico(typeof e.comando === 'string' ? e.comando : catalogoPorId.get(Number(e.id_comando)) ?? '');
      if (!representable(nombre, cfg)) return ignorar('desconocido');
      pose = 'estimada';
      const r = aplicar(nombre, {
        duracionMs: e.tipo === 'demo_movimiento' ? e.duracion_ms : undefined,
        fuente: e.tipo === 'demo_movimiento' ? 'DEMO' : 'WSS', origen: e.origen ?? null, recibido,
      });
      return { aplicado: r.ok, motivo: r.ok ? r.tipo : r.motivo };
    },

    /** Pérdida o reconexión del WSS: detiene la animación, pose desconocida, sin replay (8.5, 10.5). */
    alPerderConexion() {
      movimiento.detener('sin WSS');
      if (modo === MODOS.REAL) pose = 'desconocida';
      notificar();
    },

    /** STOP prioritario del lado visual (9.5): detiene ya la animación, haya o no conexión. */
    detenerVisual(motivo = 'DETENER') { movimiento.detener(motivo); notificar(); },
  };
}
