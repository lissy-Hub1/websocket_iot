/* Cliente del servicio auxiliar de IA (práctica 5.3): POST /voice/interpret con FormData y GET /voice/estado.
   Reutiliza la URL base, la sesión (Bearer) y los errores de la plataforma. No hay claves de IA en el navegador.
   No se fija Content-Type a mano: el navegador arma el multipart con su boundary. */
import { CONFIG, RUTAS } from '../../config.js';
import { obtenerToken } from '../../api/sesion.js';
import { ApiError } from '../../utilidades/errores.js';

async function pedir(ruta, { metodo = 'GET', cuerpo, timeoutMs }) {
  const token = obtenerToken();
  if (!token) throw new ApiError('clave');
  const abortador = new AbortController();
  const temporizador = setTimeout(() => abortador.abort(), timeoutMs);
  let respuesta; let texto;
  try {
    respuesta = await fetch(CONFIG.API_BASE_URL + ruta, {
      method: metodo, body: cuerpo, signal: abortador.signal, cache: 'no-store',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    texto = await respuesta.text();
  } catch (e) {
    throw new ApiError(e?.name === 'AbortError' ? 'timeout' : 'red');
  } finally {
    clearTimeout(temporizador);
  }
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { throw new ApiError('formato', { status: respuesta.status }); }
  if (!respuesta.ok) {
    if (respuesta.status === 401) globalThis.dispatchEvent?.(new CustomEvent('sesion-vencida'));
    throw new ApiError('http', { status: respuesta.status, detalle: typeof datos?.detail === 'string' ? datos.detail : null });
  }
  return datos;
}

/** Proveedores configurados en el servidor: { proveedores: { gemini: bool, groq: bool } }. */
export const estadoIa = () => pedir(RUTAS.vozEstado(), { timeoutMs: 6000 });

/**
 * Pide una PROPUESTA (no ejecuta nada).
 * @param {{idVehiculo:number, proveedor:string, wav?:Uint8Array, texto?:string, timeoutMs:number}} o
 */
export function interpretar({ idVehiculo, proveedor, wav, texto, timeoutMs }) {
  const datos = new FormData();
  datos.append('id_vehiculo', String(idVehiculo));
  datos.append('proveedor', proveedor);
  if (wav) datos.append('audio', new Blob([wav], { type: 'audio/wav' }), 'voz.wav');
  else datos.append('texto', String(texto ?? '').slice(0, 200));
  return pedir(RUTAS.vozInterpretar(), { metodo: 'POST', cuerpo: datos, timeoutMs });
}
