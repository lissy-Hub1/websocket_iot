/* Pruebas unitarias del módulo sensorial (5.2) con muestras SINTÉTICAS: neutral, límites, ruido, cruce de
   alpha 359°/0°, cambio de pantalla, sacudida y frenado, datos nulos y atrasados, y el controlador con
   habilitación, pulso de 500 ms y DETENER. Ejecutar: node --test tests/*.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_SENSORES, MAPA_SENSORES } from '../assets/js/fuentes/sensores/config-sensores.js';
import * as orientacion from '../assets/js/fuentes/sensores/orientation-engine.js';
import * as sacudida from '../assets/js/fuentes/sensores/shake-engine.js';
import { crearControlador, ESTADOS } from '../assets/js/fuentes/controlador-comandos.js';

const CO = CONFIG_SENSORES.ORIENTACION;
const CS = CONFIG_SENSORES.SACUDIDA;
const NEUTRAL = { alpha: 10, beta: 35, gamma: 0 };
const m = (o = {}, t = 1000) => ({ ...NEUTRAL, ...o, t });
const ver = (muestra, extra = {}) => orientacion.interpretar(muestra, { cfg: CO, calibracion: NEUTRAL, ahora: muestra?.t, ...extra }).candidato;

/* ---------------- orientación ---------------- */
test('normalización circular de alpha (cruce 359°/0°)', () => {
  assert.equal(orientacion.normalizarAngulo(359), -1);
  assert.equal(orientacion.normalizarAngulo(-181), 179);
  assert.equal(orientacion.diferenciaCircular(359, 1), 2);
  assert.equal(orientacion.diferenciaCircular(1, 359), -2);
});

test('neutral y pequeñas variaciones dentro de la zona muerta = NEUTRO', () => {
  assert.equal(ver(m()), 'NEUTRO');
  assert.equal(ver(m({ beta: 35 - 8, gamma: 6, alpha: 10 + 10 })), 'NEUTRO');
});

test('inclinar hacia atrás = AVANZAR y hacia delante = RETROCEDER (beta relativo)', () => {
  assert.equal(ver(m({ beta: 35 + 20 })), 'TEL_ADELANTE');
  assert.equal(ver(m({ beta: 35 - 20 })), 'TEL_ATRAS');
});

test('inclinar a los lados = giro de orugas (gamma relativo)', () => {
  assert.equal(ver(m({ gamma: 18 })), 'TEL_ORUGAS_DERECHA');
  assert.equal(ver(m({ gamma: -18 })), 'TEL_ORUGAS_IZQUIERDA');
});

test('rotación horizontal = giro de cabina, también cruzando 359°/0°', () => {
  const cal = { alpha: 355, beta: 35, gamma: 0 };
  assert.equal(ver(m({ alpha: 355 + 25 - 360 }), { calibracion: cal }), 'TEL_CABINA_IZQUIERDA'); // 20° → +25
  assert.equal(ver(m({ alpha: 330 }), { calibracion: cal }), 'TEL_CABINA_DERECHA');
  assert.equal(ver(m({ alpha: 3 }), { calibracion: cal }), 'NEUTRO');                             // +8°, dentro de 15°
});

test('límite exacto e histéresis: entra en la zona y sale hasta zona − histéresis', () => {
  assert.equal(ver(m({ gamma: CO.ZONA_ORUGAS })), 'TEL_ORUGAS_DERECHA');
  assert.equal(ver(m({ gamma: CO.ZONA_ORUGAS - 1 })), 'NEUTRO');
  assert.equal(ver(m({ gamma: CO.ZONA_ORUGAS - 2 }), { previo: 'TEL_ORUGAS_DERECHA' }), 'TEL_ORUGAS_DERECHA');
  assert.equal(ver(m({ gamma: CO.ZONA_ORUGAS - CO.HISTERESIS - 1 }), { previo: 'TEL_ORUGAS_DERECHA' }), 'NEUTRO');
});

test('dos ejes inclinados por igual = CONFLICTO; uno dominante gana', () => {
  assert.equal(ver(m({ beta: 35 + 20, gamma: 17 })), 'CONFLICTO');
  assert.equal(ver(m({ beta: 35 + 30, gamma: 11 })), 'TEL_ADELANTE');
});

test('valores null, atrasados, sin calibrar o casi vertical = no se envía', () => {
  assert.equal(ver({ alpha: null, beta: 35, gamma: 0, t: 1000 }), 'INVALIDO');
  assert.equal(orientacion.interpretar(m({}, 1000), { cfg: CO, calibracion: NEUTRAL, ahora: 1000 + CO.MUESTRA_MAX_MS + 1 }).candidato, 'INVALIDO');
  assert.equal(orientacion.interpretar(m(), { cfg: CO, calibracion: null, ahora: 1000 }).candidato, 'SIN_CALIBRAR');
  assert.equal(ver(m({ beta: 85 })), 'INVALIDO');
  assert.equal(orientacion.calibrar({ alpha: 0, beta: 88, gamma: 0 }, CO).ok, false);
  assert.equal(orientacion.calibrar(NEUTRAL, CO).ok, true);
});

test('el filtro atenúa el ruido y no salta en 359°/0°', () => {
  let f = null;
  const ruido = [0, 3, -3, 2, -2, 3, -3];
  for (const [i, r] of ruido.entries()) f = orientacion.filtrar(f, m({ gamma: 9 + r, alpha: i % 2 ? 359 : 1 }, i * 16), CO.FILTRO);
  assert.ok(Math.abs(f.gamma - 9) < 2.5);
  assert.ok(Math.abs(orientacion.normalizarAngulo(f.alpha)) < 2, `alpha filtrado ${f.alpha}`);
});

test('cambio de orientación de pantalla: los ejes se transforman', () => {
  const t = orientacion.transformarPantalla({ alpha: 0, beta: 5, gamma: 30 }, 90);
  assert.equal(t.beta, 30);
  assert.equal(t.gamma, -5);
  assert.deepEqual(orientacion.transformarPantalla({ alpha: 1, beta: 2, gamma: 3 }, 0), { alpha: 1, beta: 2, gamma: 3 });
});

/* ---------------- sacudidas ---------------- */
const PLANO = { beta: 0, gamma: 0 };      // teléfono plano: el eje Z del teléfono es la vertical
const serie = (valores, { paso = 25, desde = 0, conGravedad = false } = {}) => valores.map((z, i) => ({
  t: desde + i * paso,
  acceleration: conGravedad ? null : { x: 0, y: 0, z },
  accelerationIncludingGravity: { x: 0, y: 0, z: z + 9.81 },
}));
function correr(muestras, orient = PLANO) {
  let e = sacudida.estadoInicial();
  const eventos = []; let enCurso = false;
  for (const s of muestras) {
    const r = sacudida.procesar(e, s, orient, CS);
    e = r.estado; if (r.evento) eventos.push([r.evento, s.t]); enCurso ||= r.enCurso;
  }
  return { eventos, enCurso, estado: e };
}

test('proyección al eje vertical del mundo según la orientación', () => {
  assert.ok(Math.abs(sacudida.aceleracionVertical({ x: 0, y: 0, z: 6 }, 0, 0) - 6) < 1e-9);   // plano
  assert.ok(Math.abs(sacudida.aceleracionVertical({ x: 0, y: 6, z: 0 }, 90, 0) - 6) < 1e-9);  // vertical
  assert.ok(Math.abs(sacudida.aceleracionVertical({ x: 0, y: 0, z: 6 }, 90, 0)) < 1e-9);      // de canto: no cuenta
});

test('sacudida hacia arriba: impulso + frenado = UNA sola SACUDIDA_ARRIBA', () => {
  const { eventos } = correr(serie([0, 7, 8, 6, 2, 0, -4, -7, -6, -2, 0, 0, 0]));
  assert.deepEqual(eventos.map((e) => e[0]), ['SACUDIDA_ARRIBA']);
});

test('sacudida hacia abajo = SACUDIDA_ABAJO; el frenado no cuenta como otra orden', () => {
  const { eventos } = correr(serie([0, -7, -8, -5, -1, 0, 4, 7, 6, 3, 0, 0, 0, 0, 0, 0]));
  assert.deepEqual(eventos.map((e) => e[0]), ['SACUDIDA_ABAJO']);
});

test('sin frenado dentro de 300 ms o vibración menor a 100 ms = no es sacudida', () => {
  assert.equal(correr(serie([0, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 0])).eventos.length, 0);
  assert.equal(correr(serie([0, 7, -7, 0, 0])).eventos.length, 0);                    // 16 ms: vibración
});

test('bloqueo de 800 ms: sacudidas repetidas seguidas no disparan otra orden', () => {
  const una = [0, 7, 8, 6, 2, 0, -4, -7, -6, 0];
  const muestras = serie([...una, ...una, ...Array(50).fill(0), ...una]);
  const { eventos } = correr(muestras);
  assert.equal(eventos.length, 2);
  assert.ok(eventos[1][1] - eventos[0][1] >= CS.BLOQUEO_MS);
});

test('acceleration null: estima la gravedad y, una vez validada, detecta la sacudida', () => {
  const reposo = Array(30).fill(0);
  const { eventos } = correr(serie([...reposo, 7, 8, 6, 2, 0, -4, -7, -6, 0, 0], { conGravedad: true }));
  assert.deepEqual(eventos.map((e) => e[0]), ['SACUDIDA_ARRIBA']);
});

test('sin datos de aceleración u orientación inválida = no detecta y avisa', () => {
  const r = sacudida.procesar(sacudida.estadoInicial(), { t: 0, acceleration: null, accelerationIncludingGravity: null }, PLANO, CS);
  assert.equal(r.vertical, null);
  assert.match(r.motivo, /Sin datos/);
  const r2 = sacudida.procesar(sacudida.estadoInicial(), serie([7])[0], null, CS);
  assert.equal(r2.evento, null);
});

/* ---------------- controlador con habilitación y pulsos ---------------- */
const normal = (s) => s.toUpperCase();
const resolver = (clave) => {
  const g = MAPA_SENSORES.find((x) => x.gesto === clave);
  return g ? { nombre: normal(g.comando), tipo: g.tipo } : null;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
function preparar() {
  const enviados = [];
  const c = crearControlador({ cfg: CONFIG_SENSORES.CONTROL, resolver, enviar: async (n) => { enviados.push(n); return {}; } });
  c.cambiarModo('REAL');
  return { c, enviados };
}
async function mantener(c, candidato, desde, hasta) {
  for (let t = desde; t <= hasta; t += 20) { c.actualizar({ candidato }, t); await tick(); }
}

test('inclinación estable 250 ms = un solo AVANZAR; volver a neutral = DETENER (sin ráfagas)', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'TEL_ADELANTE', 0, 1000);
  await mantener(c, 'NEUTRO', 1020, 1500);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('soltar la habilitación con movimiento activo = desarma y pide DETENER', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'TEL_ORUGAS_DERECHA', 0, 400);
  c.desarmar('Soltaste el botón');
  await tick();
  assert.deepEqual(enviados, ['GIRAR_DERECHA', 'DETENER']);
  assert.equal(c.estado, ESTADOS.DESARMADO);
  await mantener(c, 'TEL_ORUGAS_DERECHA', 420, 900);                       // desarmado: no envía nada
  assert.equal(enviados.length, 2);
});

test('datos inválidos 200 ms con movimiento activo = DETENER', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'TEL_CABINA_IZQUIERDA', 0, 300);
  await mantener(c, 'INVALIDO', 320, 600);
  assert.deepEqual(enviados, ['TORRETA_IZQUIERDA', 'DETENER']);
});

test('sacudida = pulso: detiene lo activo, manda DESCARGAR y DETENER tras el pulso; no reanuda solo', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'TEL_ADELANTE', 0, 300);
  await c.pulsoTemporizado('SACUDIDA_ARRIBA', 40);
  await mantener(c, 'TEL_ADELANTE', 320, 340);                             // durante el pulso no se interpreta
  await espera(60);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER', 'DESCARGAR', 'DETENER']);
});

test('botones táctiles solo con el envío habilitado', async () => {
  const { c, enviados } = preparar();
  assert.equal(await c.comandoDirecto('TACTIL_LUCES'), false);
  c.armar();
  assert.equal(await c.comandoDirecto('TACTIL_LUCES'), true);
  assert.deepEqual(enviados, ['LUCES']);
});
