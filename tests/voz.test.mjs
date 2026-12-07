/* Pruebas del módulo de voz (5.3) con JSON y audio SINTÉTICOS: código desconocido, duración negativa/excesiva,
   tipos erróneos, campos extra, rechazo de la IA; conversión a WAV y detección de silencio.
   Ninguna propuesta inválida debe habilitar «Confirmar». Ejecutar: node --test tests/*.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarPropuesta } from '../assets/js/fuentes/voz/voice-validator.js';
import { aWav, nivelRms } from '../assets/js/fuentes/voz/audio-manager.js';
import { CONFIG_VOZ, MAPA_VOZ } from '../assets/js/fuentes/voz/config-voz.js';

const CATALOGO = ['AVANZAR', 'RETROCEDER', 'GIRAR_IZQUIERDA', 'GIRAR_DERECHA', 'TORRETA_IZQUIERDA', 'TORRETA_DERECHA',
  'EXCAVAR', 'LUCES', 'MUSICA', 'DEMO_AUTO', 'DESCARGAR', 'DETENER'].map((nombre, i) => ({ id: i + 1, nombre, activo: true }));
const RANGO = { min: CONFIG_VOZ.DURACION_MIN_MS, max: CONFIG_VOZ.DURACION_MAX_MS };
const base = (o = {}) => ({ valido: true, transcripcion: 'levanta el brazo', codigo: 'DESCARGAR', id_comando: 11, tipo: 'movimiento', duracion_ms: 700, motivo: '', proveedor: 'gemini', latencia_ms: 900, ...o });
const ok = (p) => validarPropuesta(p, CATALOGO, RANGO).ok;

test('propuesta válida pasa y conserva código, duración y transcripción', () => {
  const r = validarPropuesta(base(), CATALOGO, RANGO);
  assert.equal(r.ok, true);
  assert.deepEqual([r.propuesta.codigo, r.propuesta.duracionMs, r.propuesta.tipo], ['DESCARGAR', 700, 'movimiento']);
});

test('código desconocido, inventado o DEMO = rechazo', () => {
  assert.equal(ok(base({ codigo: 'SUBIR_PALA' })), false);
  assert.equal(ok(base({ codigo: 'DEMO_AUTO' })), false);
  assert.equal(ok(base({ codigo: "AVANZAR'; DROP TABLE comandos;--" })), false);
});

test('duración negativa, cero, excesiva o faltante = rechazo', () => {
  for (const d of [-1, 0, 499, 1001, 9000, null, 700.5]) assert.equal(ok(base({ duracion_ms: d })), false, String(d));
});

test('tipos erróneos o campos extra = rechazo', () => {
  assert.equal(ok(base({ valido: 'true' })), false);
  assert.equal(ok(base({ transcripcion: 7 })), false);
  assert.equal(ok(base({ codigo: 11 })), false);
  assert.equal(ok(base({ tipo: 'ruta' })), false);
  assert.equal(ok({ ...base(), url: '/vehiculos/1/movimientos' }), false);
  assert.equal(ok(null), false);
  assert.equal(ok([base()]), false);
});

test('rechazos de la IA (negada, ambigua, múltiple, silencio) no habilitan confirmar', () => {
  for (const motivo of ['La orden está negada', 'Se detectaron varias órdenes', 'Silencio']) {
    const r = validarPropuesta(base({ valido: false, codigo: null, tipo: null, duracion_ms: null, motivo }), CATALOGO, RANGO);
    assert.equal(r.ok, false);
    assert.equal(r.motivo, motivo);
  }
});

test('interruptores y DETENER no llevan duración', () => {
  assert.equal(ok(base({ codigo: 'LUCES', tipo: 'interruptor', duracion_ms: null })), true);
  assert.equal(ok(base({ codigo: 'LUCES', tipo: 'interruptor', duracion_ms: 700 })), false);
  assert.equal(ok(base({ codigo: 'DETENER', tipo: 'detener', duracion_ms: null })), true);
});

test('comando inactivo en el catálogo = rechazo', () => {
  const cat = CATALOGO.map((c) => (c.nombre === 'AVANZAR' ? { ...c, activo: false } : c));
  assert.equal(validarPropuesta(base({ codigo: 'AVANZAR' }), cat, RANGO).ok, false);
});

test('WAV: cabecera RIFF, mono 16 kHz y duración correcta al re-muestrear de 48 kHz', () => {
  const tasa = 48000; const seg = 1.5;
  const canal = Float32Array.from({ length: tasa * seg }, (_, i) => Math.sin(i / 10) * 0.5);
  const wav = aWav([canal, canal], tasa, 16000);
  const d = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.equal(d.getUint16(22, true), 1);          // mono
  assert.equal(d.getUint32(24, true), 16000);      // tasa
  assert.equal(d.getUint32(40, true) / (16000 * 2), seg);
  assert.ok(wav.byteLength < CONFIG_VOZ.MAX_BYTES);
});

test('8 s de audio caben en el límite de 2 MB', () => {
  const wav = aWav([new Float32Array(48000 * 8)], 48000, CONFIG_VOZ.TASA_WAV);
  assert.ok(wav.byteLength < CONFIG_VOZ.MAX_BYTES, `${wav.byteLength}`);
});

test('nivel RMS: silencio ≈ 0, voz > umbral', () => {
  assert.ok(nivelRms(new Uint8Array(512).fill(128)) < 0.001);
  assert.ok(nivelRms(Uint8Array.from({ length: 512 }, (_, i) => 128 + Math.round(60 * Math.sin(i / 5)))) > 0.2);
});

test('el mapa de voz solo usa comandos del catálogo real (sin DEMO)', () => {
  const nombres = new Set(CATALOGO.map((c) => c.nombre));
  for (const g of MAPA_VOZ) assert.ok(nombres.has(g.comando), g.comando);
  assert.ok(!MAPA_VOZ.some((g) => g.comando === 'DEMO_AUTO'));
});

/* ---------------- Secuencias de varias órdenes ---------------- */
const seq = (pasos, o = {}) => base({ transcripcion: 'avanza y luego gira a la derecha', codigo: pasos[0]?.codigo ?? null, tipo: pasos[0]?.tipo ?? null, duracion_ms: pasos[0]?.duracion_ms ?? null, pasos, ...o });
const AV = { codigo: 'AVANZAR', id_comando: 1, tipo: 'movimiento', duracion_ms: 700 };
const GD = { codigo: 'GIRAR_DERECHA', id_comando: 4, tipo: 'movimiento', duracion_ms: 1000 };
const LU = { codigo: 'LUCES', id_comando: 8, tipo: 'interruptor', duracion_ms: null };

test('secuencia válida conserva el orden de los pasos', () => {
  const r = validarPropuesta(seq([AV, GD, LU]), CATALOGO, RANGO);
  assert.equal(r.ok, true);
  assert.deepEqual(r.propuesta.pasos.map((x) => [x.codigo, x.duracionMs]), [['AVANZAR', 700], ['GIRAR_DERECHA', 1000], ['LUCES', null]]);
  assert.equal(r.propuesta.codigo, 'AVANZAR');
});

test('respuesta de la API anterior (sin pasos) = secuencia de un paso', () => {
  const r = validarPropuesta(base(), CATALOGO, RANGO);
  assert.deepEqual(r.propuesta.pasos.map((x) => x.codigo), ['DESCARGAR']);
});

test('un paso inválido rechaza TODA la secuencia', () => {
  assert.equal(ok(seq([AV, { ...GD, duracion_ms: 3000 }])), false);
  assert.equal(ok(seq([AV, { ...GD, codigo: 'SUBIR_PALA' }])), false);
  assert.equal(ok(seq([AV, { ...LU, codigo: 'DEMO_AUTO' }])), false);
  assert.equal(ok(seq([AV, { ...GD, url: '/x' }])), false);
  assert.equal(ok(seq([AV, AV, AV, AV, AV, AV])), false);           // más de 5
  assert.equal(ok(seq([])), false);
  assert.equal(ok(seq('AVANZAR')), false);
});
