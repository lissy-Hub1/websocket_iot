/* Práctica 5.4 · Pruebas del gemelo con datos SINTÉTICOS (11.2): jerarquía, límites, signos, orugas
   diferenciales, plazo y STOP; eventos duplicados, tardíos, de otra unidad y desconocidos; modalidades. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GEMELO, aRad } from '../assets/js/gemelo/twin-config.js';
import { crearMovimiento } from '../assets/js/gemelo/twin-motion.js';
import { crearSincronizador, MODOS } from '../assets/js/gemelo/twin-sync.js';

const correr = (m, segundos, desde = 0, dt = 1 / 60) => {
  let t = desde; let fin = null;
  for (let i = 0; i < Math.round(segundos / dt); i++) { t += dt * 1000; fin = m.paso(dt, t).fin ?? fin; }
  return { t, fin };
};

test('jerarquía: nombres estables y cadena raíz → chasis → plataforma → boom → stick → cucharón', () => {
  const padre = Object.fromEntries(GEMELO.JERARQUIA.map((n) => [n.nodo, n.padre]));
  for (const n of ['chassis', 'track_left', 'track_right', 'turret_pivot', 'boom_pivot', 'stick_pivot', 'bucket_pivot']) assert.ok(n in padre, n);
  assert.equal(padre.track_left, 'chassis');
  assert.equal(padre.turret_pivot, 'chassis');
  assert.equal(padre.cabin, 'turret_pivot');
  assert.equal(padre.boom_pivot, 'turret_pivot');
  assert.equal(padre.stick_pivot, 'boom_pivot');
  assert.equal(padre.bucket_pivot, 'stick_pivot');
  for (const m of GEMELO.MALLAS) assert.ok(m.nodo in padre, m.archivo);
  for (const a of Object.values(GEMELO.ARTICULACIONES)) assert.ok(a.min <= a.inicial && a.inicial <= a.max);
});

test('todo código de movimiento del catálogo real tiene plan; DEMO_AUTO no anima nada', () => {
  for (const c of ['AVANZAR', 'RETROCEDER', 'GIRAR_IZQUIERDA', 'GIRAR_DERECHA', 'TORRETA_IZQUIERDA', 'TORRETA_DERECHA', 'EXCAVAR', 'DESCARGAR']) assert.ok(GEMELO.MOVIMIENTOS[c], c);
  assert.equal(crearMovimiento().iniciar('DEMO_AUTO', { ahora: 0 }).ok, false);
});

test('AVANZAR mueve hacia +X; RETROCEDER hacia −X; ambas orugas a la misma velocidad', () => {
  const m = crearMovimiento();
  m.iniciar('AVANZAR', { ahora: 0, duracionMs: 1000 });
  correr(m, 0.5);
  assert.ok(m.pose.x > 0.02 && Math.abs(m.pose.z) < 1e-9 && Math.abs(m.pose.yaw) < 1e-9);
  assert.ok(Math.abs(m.pose.faseIzq - m.pose.faseDer) < 1e-9);
  const m2 = crearMovimiento();
  m2.iniciar('RETROCEDER', { ahora: 0 });
  correr(m2, 0.5);
  assert.ok(m2.pose.x < -0.02);
});

test('giro diferencial: GIRAR_IZQUIERDA da yaw +, sin desplazarse (v = (vR+vL)/2 = 0)', () => {
  const m = crearMovimiento();
  m.iniciar('GIRAR_IZQUIERDA', { ahora: 0 });
  correr(m, 0.5);
  const esperado = (2 * GEMELO.TRASLACION.VELOCIDAD_M_S / GEMELO.TRASLACION.SEPARACION_M) * 0.5;
  assert.ok(Math.abs(m.pose.yaw - esperado) < 0.02, `${m.pose.yaw} vs ${esperado}`);
  assert.ok(Math.hypot(m.pose.x, m.pose.z) < 1e-9);
  assert.ok(m.pose.faseIzq < 0 && m.pose.faseDer > 0);
});

test('torreta y brazos respetan límites y se detienen solos al llegar', () => {
  const m = crearMovimiento();
  m.iniciar('TORRETA_IZQUIERDA', { ahora: 0 });
  correr(m, 0.5);
  assert.ok(m.pose.turret > 0);
  const m2 = crearMovimiento();
  m2.iniciar('DESCARGAR', { ahora: 0, duracionMs: 5000 });
  const { fin } = correr(m2, 4.9);
  const A = GEMELO.ARTICULACIONES;
  assert.equal(fin, 'limite');
  assert.ok(Math.abs(m2.pose.boom - aRad(A.boom.max)) < 1e-9);
  assert.ok(Math.abs(m2.pose.bucket - aRad(A.bucket.max)) < 1e-9);
  assert.equal(m2.activo, null);
  const m3 = crearMovimiento();
  m3.iniciar('EXCAVAR', { ahora: 0, duracionMs: 5000 });
  correr(m3, 4.9);
  assert.ok(m3.pose.boom >= aRad(A.boom.min) - 1e-9 && m3.pose.stick >= aRad(A.stick.min) - 1e-9);
});

test('se detiene al vencer el plazo y nunca pasa de DURACION_MAX_MS sin STOP', () => {
  const m = crearMovimiento();
  m.iniciar('AVANZAR', { ahora: 0, duracionMs: 300 });
  const { fin } = correr(m, 0.5);
  assert.equal(fin, 'plazo');
  const x = m.pose.x;
  correr(m, 0.5, 600);
  assert.equal(m.pose.x, x);                 // ya no se mueve
  assert.equal(crearMovimiento().iniciar('AVANZAR', { ahora: 0, duracionMs: 60000 }).duracionMs, GEMELO.DURACION_MAX_MS);
});

test('DETENER corta de inmediato; delta grande tras una pausa se acota', () => {
  const m = crearMovimiento();
  m.iniciar('AVANZAR', { ahora: 0 });
  m.paso(5, 100);                            // 5 s de pausa → solo cuenta DT_MAX_S
  assert.ok(m.pose.x <= GEMELO.TRASLACION.VELOCIDAD_M_S * GEMELO.DT_MAX_S + 1e-12);
  m.iniciar('DETENER', { ahora: 200 });
  assert.equal(m.activo, null);
});

test('LUCES y MUSICA alternan sin mover; restablecer es solo visual', () => {
  const m = crearMovimiento();
  m.iniciar('LUCES', { ahora: 0 });
  assert.equal(m.luces, true);
  m.iniciar('AVANZAR', { ahora: 0 }); correr(m, 0.3);
  m.restablecer();
  assert.equal(m.pose.x, 0); assert.equal(m.luces, false);
});

/* ---------------- sincronización ---------------- */
function preparar() {
  let ahora = 1000;
  const movimiento = crearMovimiento();
  const s = crearSincronizador({ movimiento, idVehiculo: 1, reloj: () => ahora });
  s.fijarCatalogo([{ id: 2, nombre: 'AVANZAR' }, { id: 1, nombre: 'DETENER' }]);
  return { s, movimiento, avanzar: (ms) => { ahora += ms; } };
}
const ev = (o) => ({ tipo: 'movimiento', id_vehiculo: 1, comando: 'AVANZAR', id_comando: 2, origen: 'CONTROL_WEB', timestamp: '2026-12-09T10:00:00.000Z', ...o });

test('SIMULADOR (predeterminado): las entradas locales mueven el gemelo y los eventos WSS se ignoran', () => {
  const { s, movimiento } = preparar();
  assert.equal(s.modo, MODOS.SIMULADOR);
  assert.equal(s.comandoLocal('AVANZAR', { fuente: 'joystick' }).ok, true);
  assert.equal(movimiento.activo.codigo, 'AVANZAR');
  assert.equal(s.alEvento(ev({ comando: 'RETROCEDER' })).motivo, 'simulador');
  assert.equal(movimiento.activo.codigo, 'AVANZAR');
});

test('REAL: solo eventos WSS válidos; entradas locales no animan', () => {
  const { s, movimiento } = preparar();
  s.cambiarModo(MODOS.REAL);
  assert.equal(s.comandoLocal('AVANZAR').ok, false);
  assert.equal(s.alEvento(ev()).aplicado, true);
  assert.equal(movimiento.activo.codigo, 'AVANZAR');
  assert.equal(s.instantanea().pose, 'estimada');
  assert.equal(s.alEvento(ev({ comando: 'DETENER', id_comando: 1, timestamp: '2026-12-09T10:00:01.000Z' })).aplicado, true);
  assert.equal(movimiento.activo, null);
});

test('REAL: filtra otra unidad, tipo, duplicados, obsoletos y desconocidos', () => {
  const { s, movimiento } = preparar();
  s.cambiarModo(MODOS.REAL);
  assert.equal(s.alEvento(ev({ id_vehiculo: 9 })).motivo, 'otra unidad');
  assert.equal(s.alEvento({ ...ev(), tipo: 'otro' }).motivo, 'tipo');
  assert.equal(s.alEvento(ev()).aplicado, true);
  assert.equal(s.alEvento(ev()).motivo, 'duplicado');
  assert.equal(s.alEvento(ev({ comando: 'RETROCEDER', timestamp: '2026-12-09T09:59:59.000Z' })).motivo, 'obsoleto');
  assert.equal(movimiento.activo.codigo, 'AVANZAR');
  assert.equal(s.alEvento(ev({ comando: 'DEMO_AUTO', timestamp: '2026-12-09T10:00:02.000Z' })).motivo, 'desconocido');
  assert.equal(s.alEvento(ev({ comando: undefined, id_comando: 1, timestamp: '2026-12-09T10:00:03.000Z' })).aplicado, true); // por id
  assert.equal(movimiento.activo, null);
});

test('DEMO por WSS: usa la duración del paso y se detiene con demo_fin', () => {
  const { s, movimiento } = preparar();
  s.cambiarModo(MODOS.REAL);
  s.alEvento({ tipo: 'demo_movimiento', id_vehiculo: 1, comando: 'TORRETA_DERECHA', duracion_ms: 800, indice: 1, timestamp: '2026-12-09T10:00:00Z' });
  assert.equal(movimiento.activo.codigo, 'TORRETA_DERECHA');
  s.alEvento({ tipo: 'demo_fin', id_vehiculo: 1, timestamp: '2026-12-09T10:00:05Z' });
  assert.equal(movimiento.activo, null);
});

test('reconexión y cambio de modalidad: detienen, pose desconocida y sin replay', () => {
  const { s, movimiento } = preparar();
  s.cambiarModo(MODOS.REAL);
  s.alEvento(ev());
  s.alPerderConexion();
  assert.equal(movimiento.activo, null);
  assert.equal(s.instantanea().pose, 'desconocida');
  assert.equal(s.alEvento({ tipo: 'estado_inicial', id_vehiculo: 1, comando: 'AVANZAR', timestamp: '2026-12-09T10:00:09Z' }).aplicado, false);
  assert.equal(movimiento.activo, null);      // el estado inicial NO reproduce el último comando
  s.alEvento(ev({ timestamp: '2026-12-09T10:00:10Z' }));
  s.cambiarModo(MODOS.SIMULADOR);
  assert.equal(movimiento.activo, null);
});

test('alias del catálogo real: CABINA_IZQUIERDA, BAJAR_PALA, «parar» se entienden', async () => {
  const { canonico, representable } = await import('../assets/js/gemelo/twin-config.js');
  assert.equal(canonico('cabina izquierda'), 'TORRETA_IZQUIERDA');
  assert.equal(canonico('BAJAR_PALA'), 'EXCAVAR');
  assert.equal(canonico('Parar'), 'DETENER');
  assert.equal(representable('MUSICA'), true);
  assert.equal(representable('DEMO_AUTO'), false);
});
