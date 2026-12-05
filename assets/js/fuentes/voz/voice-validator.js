/* Validación de la propuesta de IA en el NAVEGADOR (práctica 5.3). FUNCIONES PURAS, sin DOM ni red.
   El servidor ya valida, pero aquí se vuelve a comprobar antes de permitir «Confirmar» (defensa en profundidad):
   forma exacta, código existente y activo en el catálogo REAL, tipo y rango de duración. */

const CAMPOS = ['valido', 'transcripcion', 'codigo', 'id_comando', 'tipo', 'duracion_ms', 'motivo', 'proveedor', 'latencia_ms'];
const TIPOS = new Set(['movimiento', 'interruptor', 'detener']);
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

/**
 * @param {unknown} p  respuesta de POST /voice/interpret
 * @param {Array<{id:number, nombre:string, activo:boolean}>} catalogo  comandos reales de la unidad
 * @param {{min:number, max:number}} rango  duración permitida para movimientos (ms)
 * @returns {{ok:true, propuesta:object} | {ok:false, motivo:string}}
 */
export function validarPropuesta(p, catalogo, rango) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, motivo: 'Respuesta de la IA sin formato de objeto.' };
  if (Object.keys(p).some((k) => !CAMPOS.includes(k))) return { ok: false, motivo: 'La respuesta trae campos no esperados.' };
  if (typeof p.valido !== 'boolean' || typeof p.transcripcion !== 'string') return { ok: false, motivo: 'Tipos inválidos en la respuesta.' };
  if (!p.valido) return { ok: false, motivo: typeof p.motivo === 'string' && p.motivo ? p.motivo : 'La IA rechazó la instrucción.' };
  if (typeof p.codigo !== 'string' || !TIPOS.has(p.tipo)) return { ok: false, motivo: 'Propuesta incompleta.' };
  const cmd = (catalogo ?? []).find((c) => c.activo && normal(c.nombre) === normal(p.codigo));
  if (!cmd) return { ok: false, motivo: `«${p.codigo}» no está en el catálogo de la unidad.` };
  if (normal(cmd.nombre) === 'DEMO_AUTO') return { ok: false, motivo: 'La DEMO no se ordena por voz.' };
  if (p.tipo === 'movimiento') {
    if (!Number.isInteger(p.duracion_ms) || p.duracion_ms < rango.min || p.duracion_ms > rango.max) {
      return { ok: false, motivo: `Duración fuera de rango (${rango.min}–${rango.max} ms).` };
    }
  } else if (p.duracion_ms != null) return { ok: false, motivo: 'Ese comando no lleva duración.' };
  return {
    ok: true,
    propuesta: { codigo: cmd.nombre, tipo: p.tipo, duracionMs: p.duracion_ms ?? null, transcripcion: p.transcripcion.slice(0, 300), proveedor: String(p.proveedor ?? ''), latenciaMs: Number(p.latencia_ms) || 0 },
  };
}
