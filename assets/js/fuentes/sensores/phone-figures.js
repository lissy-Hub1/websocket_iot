/* Figuras del teléfono para el catálogo de la vista Sensores (SVG creado por DOM, sin innerHTML).
   Cada figura muestra el teléfono en la postura del gesto y una flecha con el movimiento. */
const NS = 'http://www.w3.org/2000/svg';

function el(nombre, atributos = {}, ...hijos) {
  const n = document.createElementNS(NS, nombre);
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  for (const h of hijos) n.append(h);
  return n;
}

/** Teléfono de frente (retrato). `transform` lo inclina; `perspectiva` lo achata para simular cabeceo. */
function telefono(transform = '', perspectiva = null) {
  const g = el('g', { transform });
  const alto = perspectiva ?? 60;
  const y = 50 - alto / 2;
  g.append(
    el('rect', { class: 'tf-cuerpo', x: 33, y, width: 34, height: alto, rx: 7 }),
    el('rect', { class: 'tf-pantalla', x: 37, y: y + 5, width: 26, height: alto - 13, rx: 3 }),
    el('line', { class: 'tf-boton', x1: 46, y1: y + alto - 4, x2: 54, y2: y + alto - 4 }),
  );
  return g;
}
const flecha = (trazo, punta) => el('g', { class: 'fig-flecha' }, el('path', { d: trazo }), el('path', { d: punta, class: 'fig-flecha-punta' }));

const FIGURAS = {
  TEL_ADELANTE: () => [telefono('', 44), flecha('M84 22 Q94 46 84 70', 'M78 65 L84 73 L90 65')],
  TEL_ATRAS: () => [telefono('', 44), flecha('M84 70 Q94 46 84 22', 'M78 27 L84 19 L90 27')],
  TEL_ORUGAS_IZQUIERDA: () => [telefono('rotate(-24 50 50)'), flecha('M70 10 Q50 2 30 10', 'M34 4 L27 11 L36 15')],
  TEL_ORUGAS_DERECHA: () => [telefono('rotate(24 50 50)'), flecha('M30 10 Q50 2 70 10', 'M66 4 L73 11 L64 15')],
  TEL_CABINA_IZQUIERDA: () => [telefono('', 44), flecha('M78 84 A34 12 0 0 1 22 84', 'M27 78 L20 85 L28 90')],
  TEL_CABINA_DERECHA: () => [telefono('', 44), flecha('M22 84 A34 12 0 0 0 78 84', 'M73 78 L80 85 L72 90')],
  SACUDIDA_ARRIBA: () => [telefono('translate(0 6)'), flecha('M84 70 L84 18', 'M78 25 L84 17 L90 25'), el('path', { class: 'tf-vibra', d: 'M18 30 h6 M16 50 h8 M18 70 h6' })],
  SACUDIDA_ABAJO: () => [telefono('translate(0 -6)'), flecha('M84 22 L84 74', 'M78 67 L84 75 L90 67'), el('path', { class: 'tf-vibra', d: 'M18 30 h6 M16 50 h8 M18 70 h6' })],
  TACTIL_LUCES: () => [el('g', { class: 'tf-icono' }, el('path', { d: 'M50 18a20 20 0 0 1 12 36v8H38v-8a20 20 0 0 1 12-36z' }), el('path', { d: 'M40 72h20M43 80h14' }))],
  TACTIL_MUSICA: () => [el('g', { class: 'tf-icono' }, el('path', { d: 'M40 70V26l30-8v44' }), el('circle', { cx: 33, cy: 70, r: 8 }), el('circle', { cx: 63, cy: 62, r: 8 }))],
  DETENER: () => [telefono(''), el('rect', { class: 'tf-paro', x: 41, y: 41, width: 18, height: 18, rx: 3 })],
};

export function figuraTelefono(gesto, eje = 'beta') {
  const dibujar = FIGURAS[gesto];
  if (!dibujar) return null;
  return el('svg', { viewBox: '0 0 100 100', class: 'figura figura-tel', 'data-eje': eje, 'aria-hidden': 'true', focusable: 'false' }, ...dibujar());
}
