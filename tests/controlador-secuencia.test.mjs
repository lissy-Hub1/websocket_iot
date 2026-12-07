/* pulsoCompleto (secuencias de voz): movimiento → duración → DETENER, y se puede cortar con DETENER o desarmando. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearControlador } from '../assets/js/fuentes/controlador-comandos.js';

const resolver = (g) => ({ nombre: g, tipo: g === 'LUCES' ? 'pulso' : 'movimiento' });
function preparar() {
  const enviados = [];
  const c = crearControlador({ cfg: { ESTABLE_MS: 0, PERDIDA_MS: 200 }, resolver, claveDetener: 'DETENER',
    enviar: async (nombre) => { enviados.push(nombre); return {}; } });
  c.cambiarModo('REAL');
  c.armar();
  return { c, enviados };
}

test('encadena pasos sin DETENER duplicados', async () => {
  const { c, enviados } = preparar();
  assert.equal(await c.pulsoCompleto('AVANZAR', 30), true);
  assert.equal(await c.pulsoCompleto('GIRAR_DERECHA', 30), true);
  assert.equal(await c.comandoDirecto('LUCES'), true);
  await new Promise((r) => setTimeout(r, 60));                 // ningún temporizador pendiente manda otro DETENER
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER', 'GIRAR_DERECHA', 'DETENER', 'LUCES']);
});

test('DETENER a mitad del pulso lo corta y no queda colgado', async () => {
  const { c, enviados } = preparar();
  const promesa = c.pulsoCompleto('AVANZAR', 5000);
  await new Promise((r) => setTimeout(r, 10));
  await c.detener('Botón DETENER');
  assert.equal(await promesa, false);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('desarmar a mitad del pulso lo corta', async () => {
  const { c } = preparar();
  const promesa = c.pulsoCompleto('AVANZAR', 5000);
  await new Promise((r) => setTimeout(r, 10));
  c.desarmar('Desarmado manual');
  assert.equal(await promesa, false);
});
