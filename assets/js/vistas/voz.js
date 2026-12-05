/* Vista VOZ (práctica 5.3 integrada): micrófono → WAV → servicio auxiliar de IA (Gemini/Groq) → PROPUESTA validada →
   confirmación explícita → controlador → REST/WSS de la plataforma.
   Estados de voz: LISTO · GRABANDO · INTERPRETANDO · PROPUESTA · CONFIRMADO · ERROR (y el control DESARMADO/ARMADO).
   Seguridad: la IA solo propone; cada propuesta vigente se confirma a mano y caduca; DETENER es directo, sin IA.
   Ante error de IA, 429, tiempo agotado, JSON inválido o pérdida del WSS se invalida la propuesta y se desarma.
   Nada se reenvía solo. El audio no se guarda. */
import { CONFIG_VOZ as C, MAPA_VOZ } from '../fuentes/voz/config-voz.js';
import { crearGestorAudio, microfonoDisponible, ErrorAudio } from '../fuentes/voz/audio-manager.js';
import { estadoIa, interpretar } from '../fuentes/voz/ai-client.js';
import { validarPropuesta } from '../fuentes/voz/voice-validator.js';
import { crearControlador } from '../fuentes/controlador-comandos.js';
import { crearFuente } from './fuente-comun.js';
import { obtenerUnidad } from '../api/sesion.js';
import { mensajeDeError } from '../utilidades/errores.js';
import { avisar } from '../ui/avisos.js';

const NS = 'http://www.w3.org/2000/svg';
const NOMBRES = Object.freeze({
  AVANZAR: 'Avanzar', RETROCEDER: 'Retroceder', GIRAR_IZQUIERDA: 'Girar a la izquierda', GIRAR_DERECHA: 'Girar a la derecha',
  TORRETA_IZQUIERDA: 'Cabina a la izquierda', TORRETA_DERECHA: 'Cabina a la derecha', DESCARGAR: 'Subir brazo (descargar)',
  EXCAVAR: 'Bajar brazo (excavar)', LUCES: 'Luces', MUSICA: 'Música', DETENER: 'Detener',
});
const nombreGesto = (g) => NOMBRES[g] ?? g ?? '—';
const TEXTOS = {
  LISTO: 'Listo para grabar', GRABANDO: 'Grabando… habla ahora', INTERPRETANDO: 'Interpretando con IA…',
  PROPUESTA: 'Propuesta lista: confírmala', CONFIRMADO: 'Confirmado y enviado', ERROR: 'Error: revisa la consola',
};

function icono(id, clase = 'figura figura-voz') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', clase); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const uso = document.createElementNS(NS, 'use');
  uso.setAttribute('href', id);
  svg.append(uso);
  return svg;
}
const ICONO_TIPO = { movimiento: '#i-mando', pulso: '#i-sensor', detener: '#i-parar' };

export function crearVistaVoz({ raiz }) {
  const fuente = crearFuente({
    raiz, origen: C.ORIGEN, mapa: MAPA_VOZ, nombreGesto, tiempos: C.CONTROL,
    figura: (_gesto, g) => icono(ICONO_TIPO[g.tipo] ?? '#i-micro'), etiquetaLado: (g) => (g.tipo === 'detener' ? 'neutral' : g.tipo === 'pulso' ? 'tactil' : 'beta'),
  });
  const { $, log, estado: comun } = fuente;
  const s = { voz: 'LISTO', propuesta: null, vigencia: null, seq: 0, proveedor: 'gemini', proveedores: {}, reloj: null };

  const controlador = crearControlador({
    cfg: C.CONTROL, claveDetener: 'DETENER', resolver: fuente.resolver, enviar: fuente.enviar,
    alEvento: (e) => fuente.alEventoControl(e, { refrescar }),
  });
  controlador.cambiarModo('REAL');               // sin modo local: todo se envía tras confirmar

  /* ---------------- estado e interfaz ---------------- */
  function refrescar() {
    fuente.pintarEstado(controlador.instantanea(), {
      nota: !controlador.armado ? 'Desarmado: puedes grabar y ver la propuesta, pero para CONFIRMARLA arma primero. Esc = DETENER (sin IA).' : undefined,
    });
    $('confirmar').disabled = !s.propuesta || !controlador.armado;
  }
  function voz(estado, detalle) {
    s.voz = estado;
    $('escena').dataset.estado = estado;
    $('vozEstado').textContent = detalle ?? TEXTOS[estado];
    const grabando = estado === 'GRABANDO';
    $('btnGrabar').querySelector('span').textContent = grabando ? 'Finalizar' : 'Grabar';
    $('grabar').setAttribute('aria-label', grabando ? 'Finalizar grabación' : 'Grabar instrucción');
    $('btnGrabar').disabled = estado === 'INTERPRETANDO';
    $('grabar').disabled = estado === 'INTERPRETANDO';
    $('btnCancelar').disabled = !['GRABANDO', 'INTERPRETANDO', 'PROPUESTA'].includes(estado);
  }
  function paso1(valor, detalle, tono, { botones = false } = {}) {
    $('flujoGesto').textContent = valor;
    $('flujoGestoDet').textContent = detalle;
    $('pasoGesto').dataset.tono = tono;
    $('propuestaBotones').hidden = !botones;
    refrescar();
  }
  function figura(codigo) {
    const g = MAPA_VOZ.find((m) => m.gesto === codigo);
    $('pasoGestoFig').replaceChildren(icono(g ? ICONO_TIPO[g.tipo] : '#i-micro'));
  }

  /* ---------------- onda de audio ---------------- */
  const lienzo = $('onda');
  const ctx = lienzo.getContext('2d');
  function onda(datos) {
    const { width: w, height: h } = lienzo;
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 3; ctx.strokeStyle = '#F9A8D4'; ctx.shadowColor = '#F472B6'; ctx.shadowBlur = 10;
    ctx.beginPath();
    const n = datos?.length ?? 2;
    for (let i = 0; i < n; i++) {
      const v = datos ? (datos[i] - 128) / 128 : 0;
      const x = (i / (n - 1)) * w; const y = h / 2 + v * h * 0.45;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  onda(null);

  const audio = crearGestorAudio({
    maxSegundos: C.MAX_SEGUNDOS, tasaWav: C.TASA_WAV, alNivel: onda,
    alFin: (motivo) => { if (motivo === 'limite') { log('aviso', `Se alcanzó el límite de ${C.MAX_SEGUNDOS} s.`); finalizarGrabacion(); } },
  });

  /* ---------------- propuesta ---------------- */
  function invalidar(motivo) {
    clearTimeout(s.vigencia); s.vigencia = null;
    if (!s.propuesta) return;
    s.propuesta = null;
    paso1('Propuesta descartada', motivo, 'neutro');
    log('aviso', `Propuesta descartada: ${motivo}`);
  }
  function errorIa(texto, { desarmar = true } = {}) {
    s.seq++;
    invalidar('error de IA');
    voz('ERROR', texto);
    paso1('Error', texto, 'mal');
    log('error', texto);
    avisar('error', texto);
    if (desarmar && controlador.estado !== 'DESARMADO') controlador.desarmar('Error de IA: se invalida la propuesta');
    setTimeout(() => { if (s.voz === 'ERROR') voz('LISTO'); }, 4000);
  }

  async function pedirInterpretacion({ wav, texto, segundos }) {
    if (!comun.catalogo) { errorIa('No se cargó el catálogo del vehículo.', { desarmar: false }); return; }
    const mio = ++s.seq;
    invalidar('nueva instrucción');
    voz('INTERPRETANDO');
    paso1('Interpretando…', wav ? `Audio de ${segundos.toFixed(1)} s enviado a ${s.proveedor}` : `Texto de prueba enviado a ${s.proveedor}`, 'espera');
    log('info', wav ? `Audio WAV (${segundos.toFixed(1)} s, ${(wav.byteLength / 1024).toFixed(0)} KB) → ${s.proveedor}` : `Texto de prueba «${texto}» → ${s.proveedor}`);
    const t0 = performance.now();
    let r;
    try {
      r = await interpretar({ idVehiculo: obtenerUnidad()?.id, proveedor: s.proveedor, wav, texto, timeoutMs: C.INTERPRETAR_MS });
    } catch (e) {
      if (mio !== s.seq) return;                               // la cancelaron mientras esperaba
      // El servicio de IA explica la causa en `detail` (clave inválida, modelo inexistente, cuota…): se muestra tal cual.
      const texto2 = e?.detalle ? `${e.detalle}${e.status ? ` (HTTP ${e.status})` : ''}`
        : e?.status === 429 ? 'Cuota gratuita agotada. Espera o cambia de proveedor.' : mensajeDeError(e);
      errorIa(texto2, { desarmar: ![400, 413].includes(e?.status) });
      return;
    }
    if (mio !== s.seq) return;
    const total = Math.round(performance.now() - t0);
    const v = validarPropuesta(r, comun.catalogo, { min: C.DURACION_MIN_MS, max: C.DURACION_MAX_MS });
    if (!v.ok) {
      voz('LISTO');
      figura(null);
      paso1('Rechazada', `${r?.transcripcion ? `«${r.transcripcion}» · ` : ''}${v.motivo}`, 'mal');
      log('aviso', `Rechazada (${total} ms): ${r?.transcripcion ? `«${r.transcripcion}» · ` : ''}${v.motivo}`);
      return;
    }
    const p = v.propuesta;
    s.propuesta = p;
    voz('PROPUESTA');
    figura(p.codigo);
    const dur = p.duracionMs ? ` · ${p.duracionMs} ms` : '';
    paso1(p.codigo, `«${p.transcripcion}»${dur} · ${p.proveedor} ${(p.latenciaMs / 1000).toFixed(1)} s (total ${(total / 1000).toFixed(1)} s)`, 'espera', { botones: true });
    log('ok', `Propuesta: ${p.codigo}${dur} por «${p.transcripcion}» (IA ${p.latenciaMs} ms, total ${total} ms). Confírmala.`);
    s.vigencia = setTimeout(() => { if (s.propuesta === p) { invalidar(`caducó a los ${C.VIGENCIA_MS / 1000} s`); voz('LISTO'); } }, C.VIGENCIA_MS);
  }

  async function confirmar() {
    const p = s.propuesta;
    if (!p) return;
    if (!controlador.armado) { avisar('error', 'Arma primero para poder confirmar.'); return; }
    if (!fuente.puedeEnviar()) { avisar('error', `No se puede enviar: ${fuente.motivoNoEnvio()}`); return; }
    clearTimeout(s.vigencia); s.propuesta = null;
    voz('CONFIRMADO');
    paso1(p.codigo, `Confirmado · «${p.transcripcion}»${p.duracionMs ? ` · pulso de ${p.duracionMs} ms + DETENER` : ''}`, 'bien');
    log('ok', `Confirmado por la persona: ${p.codigo}`);
    if (p.tipo === 'detener') await controlador.detener('Voz: DETENER confirmado');
    else if (p.tipo === 'movimiento') await controlador.pulsoTemporizado(p.codigo, p.duracionMs);
    else await controlador.comandoDirecto(p.codigo);
    setTimeout(() => { if (s.voz === 'CONFIRMADO') voz('LISTO'); }, 1500);
  }

  /* ---------------- grabación ---------------- */
  async function iniciarGrabacion() {
    if (s.voz === 'GRABANDO') return finalizarGrabacion();
    invalidar('nueva grabación');
    try {
      const { mime } = await audio.iniciar();
      voz('GRABANDO');
      paso1('Escuchando…', `Habla ahora (máx. ${C.MAX_SEGUNDOS} s) · ${mime}`, 'espera');
      clearInterval(s.reloj);
      s.reloj = setInterval(() => { $('tiempo').textContent = `${audio.segundos.toFixed(1)} / ${C.MAX_SEGUNDOS} s`; }, 100);
    } catch (e) {
      errorIa(e instanceof ErrorAudio ? e.message : 'No se pudo iniciar la grabación.', { desarmar: false });
      $('escena').closest('.fuente-escenario').querySelector('.voz-texto').open = true;
    }
  }
  async function finalizarGrabacion() {
    if (s.voz !== 'GRABANDO') return;
    clearInterval(s.reloj);
    onda(null);
    try {
      const { wav, segundos, pico } = await audio.finalizar();
      $('tiempo').textContent = `${segundos.toFixed(1)} / ${C.MAX_SEGUNDOS} s`;
      if (pico < 0.02) { voz('LISTO'); paso1('Rechazada', 'Solo hubo silencio: no se envía nada.', 'mal'); log('aviso', 'Grabación en silencio: no se envió a la IA.'); return; }
      if (wav.byteLength > C.MAX_BYTES) { errorIa('El audio supera 2 MB.', { desarmar: false }); return; }
      await pedirInterpretacion({ wav, segundos });
    } catch (e) {
      errorIa(e instanceof ErrorAudio ? e.message : 'No se pudo procesar el audio.', { desarmar: false });
    }
  }
  function cancelar(motivo = 'Cancelado') {
    s.seq++;
    clearInterval(s.reloj);
    audio.cancelar();
    onda(null);
    invalidar(motivo);
    voz('LISTO');
    if (motivo === 'Cancelado') paso1('—', 'Cancelado', 'neutro');
  }

  /* ---------------- proveedores de IA ---------------- */
  function pintarProveedores() {
    const caja = $('proveedores');
    caja.replaceChildren(...C.PROVEEDORES.map((p) => {
      const listo = s.proveedores[p.id];
      const id = `vozProv-${p.id}`;
      const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'vozProveedor', id, value: p.id, className: 'btn-check' });
      radio.checked = s.proveedor === p.id;
      radio.disabled = listo === false;
      radio.addEventListener('change', () => { s.proveedor = p.id; invalidar('cambio de proveedor'); log('aviso', `Proveedor de IA → ${p.nombre}`); });
      const etiqueta = document.createElement('label');
      etiqueta.className = 'voz-prov';
      etiqueta.htmlFor = id;
      const nombre = document.createElement('b'); nombre.textContent = p.nombre;
      const det = document.createElement('span'); det.textContent = listo === false ? 'Sin clave en el servidor' : p.detalle;
      etiqueta.append(nombre, det);
      return [radio, etiqueta];
    }).flat());
  }
  async function revisarIa() {
    try {
      const r = await estadoIa();
      s.proveedores = r?.proveedores ?? {};
      const activos = C.PROVEEDORES.filter((p) => s.proveedores[p.id]).map((p) => p.nombre);
      if (!s.proveedores[s.proveedor] && activos.length) s.proveedor = C.PROVEEDORES.find((p) => s.proveedores[p.id]).id;
      fuente.indicadorLocal(activos.length ? 'bien' : 'mal', activos.length ? activos.join(' · ') : 'Sin claves');
      if (!activos.length) log('aviso', 'El servidor no tiene claves de IA configuradas (GEMINI_API_KEY / GROQ_API_KEY).');
    } catch (e) {
      fuente.indicadorLocal('mal', e?.status === 404 ? 'No desplegada' : 'No disponible');
      log('aviso', `Servicio de IA no disponible: ${mensajeDeError(e)}`);
    }
    pintarProveedores();
  }

  /* ---------------- eventos ---------------- */
  $('grabar').addEventListener('click', iniciarGrabacion);
  $('btnGrabar').addEventListener('click', iniciarGrabacion);
  $('btnCancelar').addEventListener('click', () => cancelar());
  $('confirmar').addEventListener('click', confirmar);
  $('descartar').addEventListener('click', () => { invalidar('descartada por la persona'); voz('LISTO'); });
  $('formTexto').addEventListener('submit', (e) => {
    e.preventDefault();
    const texto = $('texto').value.trim();
    if (!texto) return;
    if (s.voz === 'GRABANDO') cancelar('Grabación cancelada');
    pedirInterpretacion({ texto });
  });
  $('armar').addEventListener('click', () => {
    const snap = controlador.instantanea();
    if (snap.estado === 'ARMADO' || snap.estado === 'ENVIANDO') { controlador.desarmar('Desarmado manual'); return; }
    if (!fuente.puedeEnviar()) { avisar('error', `No se puede armar: ${fuente.motivoNoEnvio()}`); return; }
    controlador.armar();
  });
  const pedirDetener = (origen) => { invalidar('DETENER'); controlador.detener(origen); avisar('info', 'DETENER solicitado.'); };
  $('detener').addEventListener('click', () => pedirDetener('Botón DETENER (sin IA)'));
  document.addEventListener('keydown', (e) => {
    if (raiz.hidden || e.repeat || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    pedirDetener('Tecla Esc (sin IA)');
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (['GRABANDO', 'INTERPRETANDO', 'PROPUESTA'].includes(s.voz)) cancelar('Página oculta');
    if (controlador.estado !== 'DESARMADO') controlador.desarmar('Página oculta');
  });

  if (!microfonoDisponible()) {
    log('aviso', 'Este navegador o contexto no permite grabar audio: usa la entrada de texto de prueba.');
    raiz.querySelector('.voz-texto').open = true;
  }
  fuente.pintarCatalogo();
  pintarProveedores();
  voz('LISTO');
  paso1('—', 'Graba una instrucción', 'neutro');
  refrescar();
  let iaRevisada = false;

  return {
    ...fuente,
    fijarWs(nuevo) {
      const antes = comun.ws;
      fuente.fijarWs(nuevo);
      if (antes === 'en_linea' && nuevo !== 'en_linea') {
        invalidar('se perdió el WebSocket');
        if (controlador.armado) { controlador.fallar('Se perdió el WebSocket'); avisar('error', 'Se perdió el WebSocket: se desarmó y se pidió DETENER.'); }
      }
      refrescar();
    },
    fijarSalud(salud) {
      fuente.fijarSalud(salud);
      if (salud.api === 'disponible' && !iaRevisada) { iaRevisada = true; revisarIa(); }
      if (salud.api !== 'disponible' && controlador.armado) { invalidar('la API no responde'); controlador.fallar('La API no responde'); }
      refrescar();
    },
    /** Al salir de la vista: cancela grabación/propuesta, desarma y libera el micrófono. */
    alSalir() {
      if (['GRABANDO', 'INTERPRETANDO', 'PROPUESTA'].includes(s.voz)) cancelar('Saliste de la vista Voz');
      if (controlador.estado !== 'DESARMADO') controlador.desarmar('Saliste de la vista Voz');
    },
  };
}
