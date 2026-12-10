/* Práctica 5.4 · Configuración del gemelo digital (datos puros, sin Three.js ni DOM).
   Las medidas repiten las de modelo/excavadora.scad (mm, marco OpenSCAD: X frente, Y izquierda, Z arriba).
   ⚠ Medidas, límites y velocidades marcados SUPUESTO son provisionales hasta medir la excavadora física
   (tabla en modelo/MEDIDAS.md). Sin sensores, toda pose del gemelo es ESTIMADA, nunca medida. */

const deg = (g) => (g * Math.PI) / 180;

export const GEMELO = Object.freeze({
  RUTA_MODELO: 'modelo/stl/',
  ESCALA: 0.001,                          // mm → m

  /* Nodos estables (6.1) y su padre. `pos` = posición LOCAL del pivote en mm (marco OpenSCAD del padre).
     Cada pivote está en el centro del pasador real (5.2), no en el centro geométrico de la pieza. */
  JERARQUIA: Object.freeze([
    { nodo: 'excavator', padre: null, pos: [0, 0, 0] },
    { nodo: 'chassis', padre: 'excavator', pos: [0, 0, 0] },
    { nodo: 'track_left', padre: 'chassis', pos: [0, 31, 0] },      // TROCHA / 2 (SUPUESTO)
    { nodo: 'track_right', padre: 'chassis', pos: [0, -31, 0] },
    { nodo: 'turret_pivot', padre: 'chassis', pos: [0, 0, 28] },    // ALTURA_GIRO (SUPUESTO)
    { nodo: 'cabin', padre: 'turret_pivot', pos: [0, 0, 0] },
    { nodo: 'boom_pivot', padre: 'turret_pivot', pos: [40, -14, 16] },  // BOOM_PIVOTE (SUPUESTO)
    { nodo: 'stick_pivot', padre: 'boom_pivot', pos: [85, 0, 0] },  // BOOM_LARGO (SUPUESTO)
    { nodo: 'bucket_pivot', padre: 'stick_pivot', pos: [60, 0, 0] }, // STICK_LARGO (SUPUESTO)
  ]),

  /* Mallas STL (exportadas por modelo/exportar.sh) → nodo y material PBR. */
  MALLAS: Object.freeze([
    { archivo: 'chassis.stl', nodo: 'chassis', material: 'bastidor' },
    { archivo: 'turret.stl', nodo: 'turret_pivot', material: 'carroceria' },
    { archivo: 'cabin.stl', nodo: 'cabin', material: 'cabina' },
    { archivo: 'glass.stl', nodo: 'cabin', material: 'vidrio' },
    { archivo: 'boom.stl', nodo: 'boom_pivot', material: 'carroceria' },
    { archivo: 'stick.stl', nodo: 'stick_pivot', material: 'carroceria' },
    { archivo: 'bucket.stl', nodo: 'bucket_pivot', material: 'cucharon' },
    { archivo: 'teeth.stl', nodo: 'bucket_pivot', material: 'metal' },
  ]),
  /* Paleta «Noche morada» de RIG·OS (decisión de Lisset): carrocería lavanda, cabina rosa pastel, base índigo. */
  MATERIALES: Object.freeze({
    carroceria: { color: 0x9B7BF7, metalness: 0.2, roughness: 0.36, emissive: 0x3B1D8F, emissiveIntensity: 0.3 },
    cabina: { color: 0xF472B6, metalness: 0.15, roughness: 0.38, emissive: 0x6B1450, emissiveIntensity: 0.3 },
    bastidor: { color: 0x2C2368, metalness: 0.45, roughness: 0.55 },
    cucharon: { color: 0x3B2F7A, metalness: 0.55, roughness: 0.45 },
    metal: { color: 0xF5D0FE, metalness: 0.85, roughness: 0.25 },
    vidrio: { color: 0x1B1548, metalness: 0.1, roughness: 0.05, emissive: 0xC06CF4, emissiveIntensity: 0.35, transparent: true, opacity: 0.85 },
    oruga: { color: 0x1B1548, metalness: 0.15, roughness: 0.8 },
    rueda: { color: 0x8B5CF6, metalness: 0.6, roughness: 0.35 },
    piston: { color: 0xF5F3FF, metalness: 0.9, roughness: 0.18 },
    camisa: { color: 0x3B2F7A, metalness: 0.5, roughness: 0.45 },
  }),

  /* Orugas (mm): banda de zapatas que recorre un óvalo; ruedas en los extremos y en medio. */
  ORUGA: Object.freeze({ LARGO: 110, ALTO: 26, ANCHO: 20, ZAPATAS: 30, RUEDAS_X: [-42, -21, 0, 21, 42], RUEDA_D: 18 }),

  /* Pistones visuales entre anclajes reales (marcos locales en mm). Se estiran al mover las articulaciones. */
  PISTONES: Object.freeze([
    { nombre: 'boom_cylinder', desde: { nodo: 'turret_pivot', pos: [52, -14, 7] }, hasta: { nodo: 'boom_pivot', pos: [36, 0, 6] }, d: 6 },
    { nombre: 'stick_cylinder', desde: { nodo: 'boom_pivot', pos: [36, 0, 22] }, hasta: { nodo: 'stick_pivot', pos: [-10, 0, 6.5] }, d: 5 },
  ]),

  /* Articulaciones (5.3–5.4): eje local, pose inicial, límites seguros y velocidad estimada.
     Ángulos en grados en la config; en el estado van en radianes. Signo +: plataforma a la izquierda
     (vista desde arriba); brazos y cucharón hacia arriba / abriendo. TODO SUPUESTO hasta medir. */
  ARTICULACIONES: Object.freeze({
    turret: { nodo: 'turret_pivot', eje: 'vertical', inicial: 0, min: -175, max: 175, velocidad: 40 },
    boom: { nodo: 'boom_pivot', eje: 'transversal', inicial: 35, min: -12, max: 58, velocidad: 22 },
    stick: { nodo: 'stick_pivot', eje: 'transversal', inicial: -110, min: -150, max: -55, velocidad: 30 },
    bucket: { nodo: 'bucket_pivot', eje: 'transversal', inicial: -40, min: -125, max: 15, velocidad: 45 },
  }),

  /* Desplazamiento diferencial (7.4): v = (vR + vL) / 2 · giro = (vR − vL) / separación. */
  TRASLACION: Object.freeze({ VELOCIDAD_M_S: 0.06, SEPARACION_M: 0.062, LIMITE_PATIO_M: 0.6 }),

  /* Código REAL del catálogo → qué mueve y en qué dirección (−1 / +1). Nada fuera de esta tabla anima el gemelo. */
  MOVIMIENTOS: Object.freeze({
    AVANZAR: { orugas: [1, 1] },
    RETROCEDER: { orugas: [-1, -1] },
    GIRAR_IZQUIERDA: { orugas: [-1, 1] },
    GIRAR_DERECHA: { orugas: [1, -1] },
    TORRETA_IZQUIERDA: { turret: 1 },
    TORRETA_DERECHA: { turret: -1 },
    // SUPUESTO (descripción del juguete: «excavar y descargar»): brazo, secundario y cucharón coordinados.
    EXCAVAR: { boom: -1, stick: -1, bucket: -1 },
    DESCARGAR: { boom: 1, stick: 1, bucket: 1 },
  }),
  INTERRUPTORES: Object.freeze(['LUCES', 'MUSICA']),
  DETENER: 'DETENER',

  DURACION_MAX_MS: 5000,   // un movimiento sin DETENER se corta aquí (7.3: no se prolonga por falta de STOP)
  DT_MAX_S: 0.1,           // delta acotado tras pausas (7.2)
});

export const aRad = deg;

/* Nombres alternativos que ya aceptan Gestos/Sensores (alternativas del catálogo real) → código canónico del gemelo. */
const ALIAS = Object.freeze({
  ADELANTE: 'AVANZAR', AVANZA: 'AVANZAR', MOVER_AVANZAR: 'AVANZAR',
  ATRAS: 'RETROCEDER', REVERSA: 'RETROCEDER', RETROCEDE: 'RETROCEDER',
  IZQUIERDA: 'GIRAR_IZQUIERDA', ORUGAS_IZQUIERDA: 'GIRAR_IZQUIERDA', GIRO_IZQUIERDA: 'GIRAR_IZQUIERDA',
  DERECHA: 'GIRAR_DERECHA', ORUGAS_DERECHA: 'GIRAR_DERECHA', GIRO_DERECHA: 'GIRAR_DERECHA',
  CABINA_IZQUIERDA: 'TORRETA_IZQUIERDA', CABINA_DERECHA: 'TORRETA_DERECHA',
  BAJAR_BRAZO: 'EXCAVAR', BAJAR_PALA: 'EXCAVAR', CERRAR_PALA: 'EXCAVAR',
  SUBIR_BRAZO: 'DESCARGAR', SUBIR_PALA: 'DESCARGAR', ABRIR_PALA: 'DESCARGAR',
  LUZ: 'LUCES', CLAXON: 'MUSICA', BOCINA: 'MUSICA',
  PARAR: 'DETENER', ALTO: 'DETENER', STOP: 'DETENER', DETENTE: 'DETENER',
});
/** Nombre del catálogo (cualquier forma) → código canónico. */
export function canonico(nombre) {
  const n = String(nombre ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim().replace(/[\s-]+/g, '_');
  return ALIAS[n] ?? n;
}
/** ¿El gemelo sabe representar este comando? */
export const representable = (nombre, cfg = GEMELO) => {
  const c = canonico(nombre);
  return c === cfg.DETENER || cfg.INTERRUPTORES.includes(c) || Boolean(cfg.MOVIMIENTOS[c]);
};
