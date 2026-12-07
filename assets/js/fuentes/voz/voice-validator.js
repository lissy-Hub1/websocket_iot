/* Validación de la propuesta de IA en el NAVEGADOR (práctica 5.3). FUNCIONES PURAS, sin DOM ni red.
   El servidor ya valida, pero aquí se vuelve a comprobar antes de permitir «Confirmar» (defensa en profundidad):
   forma exacta, cada código existente y activo en el catálogo REAL, tipo y rango de duración.
   Una propuesta puede traer VARIOS pasos consecutivos (`pasos`); si uno solo falla, se rechaza toda la secuencia. */

export const MAX_PASOS = 5;
const CAMPOS = ['valido', 'transcripcion', 'codigo', 'id_comando', 'tipo', 'duracion_ms', 'pasos', 'motivo', 'proveedor', 'latencia_ms'];
const CAMPOS_PASO = ['codigo', 'id_comando', 'tipo', 'duracion_ms'];
const TIPOS = new Set(['movimiento', 'interruptor', 'detener']);
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

/** Valida un paso → { ok, paso } | { ok:false, motivo }. */
function validarPaso(x, catalogo, rango) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { ok: false, motivo: 'Paso sin formato de objeto.' };
  if (Object.keys(x).some((k) => !CAMPOS_PASO.includes(k))) return { ok: false, motivo: 'Un paso trae campos no esperados.' };
  if (typeof x.codigo !== 'string' || !TIPOS.has(x.tipo)) return { ok: false, motivo: 'Propuesta incompleta.' };
  const cmd = (catalogo ?? []).find((c) => c.activo && normal(c.nombre) === normal(x.codigo));
  if (!cmd) return { ok: false, motivo: `«${x.codigo}» no está en el catálogo de la unidad.` };
  if (normal(cmd.nombre) === 'DEMO_AUTO') return { ok: false, motivo: 'La DEMO no se ordena por voz.' };
  if (x.tipo === 'movimiento') {
    if (!Number.isInteger(x.duracion_ms) || x.duracion_ms < rango.min || x.duracion_ms > rango.max) {
      return { ok: false, motivo: `Duración fuera de rango (${rango.min}–${rango.max} ms).` };
    }
  } else if (x.duracion_ms != null) return { ok: false, motivo: 'Ese comando no lleva duración.' };
  return { ok: true, paso: { codigo: cmd.nombre, tipo: x.tipo, duracionMs: x.duracion_ms ?? null } };
}

/**
 * @param {unknown} p  respuesta de POST /voice/interpret
 * @param {Array<{id:number, nombre:string, activo:boolean}>} catalogo  comandos reales de la unidad
 * @param {{min:number, max:number}} rango  duración permitida para movimientos (ms)
 * @returns {{ok:true, propuesta:object} | {ok:false, motivo:string}}
 *   propuesta.pasos = [{codigo, tipo, duracionMs}] en orden; codigo/tipo/duracionMs repiten el primero.
 */
export function validarPropuesta(p, catalogo, rango) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, motivo: 'Respuesta de la IA sin formato de objeto.' };
  if (Object.keys(p).some((k) => !CAMPOS.includes(k))) return { ok: false, motivo: 'La respuesta trae campos no esperados.' };
  if (typeof p.valido !== 'boolean' || typeof p.transcripcion !== 'string') return { ok: false, motivo: 'Tipos inválidos en la respuesta.' };
  if (!p.valido) return { ok: false, motivo: typeof p.motivo === 'string' && p.motivo ? p.motivo : 'La IA rechazó la instrucción.' };
  // API anterior (una sola orden, sin `pasos`): se trata como secuencia de un paso.
  const crudos = p.pasos === undefined ? [{ codigo: p.codigo, tipo: p.tipo, duracion_ms: p.duracion_ms }] : p.pasos;
  if (!Array.isArray(crudos) || !crudos.length) return { ok: false, motivo: 'Propuesta incompleta.' };
  if (crudos.length > MAX_PASOS) return { ok: false, motivo: `Demasiadas órdenes en una frase (máximo ${MAX_PASOS}).` };
  const pasos = [];
  for (const [i, x] of crudos.entries()) {
    const r = validarPaso(x, catalogo, rango);
    if (!r.ok) return { ok: false, motivo: crudos.length > 1 ? `Paso ${i + 1}: ${r.motivo}` : r.motivo };
    pasos.push(r.paso);
  }
  return {
    ok: true,
    propuesta: {
      ...pasos[0], pasos, transcripcion: p.transcripcion.slice(0, 300),
      proveedor: String(p.proveedor ?? ''), latenciaMs: Number(p.latencia_ms) || 0,
    },
  };
}
