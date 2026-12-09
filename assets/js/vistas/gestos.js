/* Vista GESTOS (práctica 5.1 integrada): cámara → MediaPipe → motor de gestos → controlador → REST/WSS.
   Reutiliza la sesión, el cliente REST, el WebSocket y los indicadores de la plataforma. La cámara y el modelo
   se cargan solo al pedirlo; al salir de la vista se desarma (DETENER si había movimiento) y se apaga la cámara. */
import { CONFIG_GESTOS as C, MAPA_GESTOS } from '../fuentes/gestos/config-gestos.js';
import { abrirCamara, camaraCompatible } from '../fuentes/gestos/camera.js';
import { crearDetector, iniciarCiclo, dibujarManos } from '../fuentes/gestos/hand-tracker.js';
import { interpretar, calibrar, ladoDeMano } from '../fuentes/gestos/gesture-engine.js';
import { figuraGesto } from '../fuentes/gestos/hand-figures.js';
import { crearControlador } from '../fuentes/controlador-comandos.js';
import { crearFuente } from './fuente-comun.js';
import { avisar } from '../ui/avisos.js';

const NOMBRES = Object.freeze({
  IZQ_ADELANTE: 'Inclinar hacia adelante', IZQ_ATRAS: 'Inclinar hacia atrás',
  IZQ_GIRO_IZQUIERDA: 'Inclinar a la izquierda', IZQ_GIRO_DERECHA: 'Inclinar a la derecha',
  DER_INDICE_IZQUIERDA: 'Índice a la izquierda', DER_INDICE_DERECHA: 'Índice a la derecha',
  DER_PINZA: 'Pinza', DER_PULGAR: 'Pulgar arriba', DER_V: 'Dedos en V', DER_TRES: 'Tres dedos',
  AMBOS_PUNOS: 'Ambos puños', NEUTRO: 'En reposo', SIN_MANOS: 'Sin manos', AMBIGUO: 'Ambiguo', CONFLICTO: 'Conflicto', PUNO: 'Puño',
});
const nombreGesto = (g) => NOMBRES[g] ?? g ?? '—';
const MP = C.MEDIAPIPE;
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');

export function crearVistaGestos({ raiz }) {
  const fuente = crearFuente({
    raiz, origen: C.ORIGEN, mapa: MAPA_GESTOS, nombreGesto, tiempos: C.CONTROL,
    figura: (gesto, g) => figuraGesto(gesto, g.mano),
  });
  const { $, log, estado: comun } = fuente;
  const s = { invertir: MP.INVERTIR_LATERALIDAD, camara: null, detector: null, ciclo: null, manos: [], calibracion: {}, previo: {}, ultimaUi: 0 };
  const ladoDe = (etiqueta) => ladoDeMano(etiqueta, s.invertir);

  const controlador = crearControlador({
    cfg: C.CONTROL, claveDetener: 'AMBOS_PUNOS', candidatosParo: ['AMBOS_PUNOS'],
    resolver: fuente.resolver,
    enviar: fuente.enviar,
    alEvento: (e) => {
      fuente.alEventoControl(e, { refrescar });
      if (e.tipo === 'detener') candidato('DETENER', 'detener');
    },
  });
  controlador.cambiarModo('REAL');               // sin modo local: todo se envía a la API

  function refrescar() {
    fuente.pintarEstado(controlador.instantanea());
  }

  function candidato(texto, tipo = '') {
    const el = $('candidato');
    el.textContent = texto;
    if (tipo) el.dataset.tipo = tipo; else delete el.dataset.tipo;
  }

  /** Resumen de cada mano para el detalle del paso 1. */
  function resumenManos(resultado) {
    const lado = (m, n) => (m ? `${n}: ${nombreGesto(m.gesto).toLowerCase()}` : `${n}: —`);
    return `${lado(resultado?.izquierda, 'izq')} · ${lado(resultado?.derecha, 'der')}`;
  }

  function alFotograma(manos, ahora) {
    s.manos = manos;
    const video = $('video');
    const resultado = interpretar(manos, {
      cfg: C.GESTOS, invertir: s.invertir, aspecto: (video.videoWidth || 4) / (video.videoHeight || 3),
      calibracion: s.calibracion, previo: s.previo,
    });
    s.previo = { izquierda: resultado.izquierda?.gesto };
    dibujarManos($('canvas').getContext('2d'), manos, ladoDe);
    controlador.actualizar(resultado, ahora);
    if (ahora - s.ultimaUi > 100) {
      s.ultimaUi = ahora;
      const c = resultado.candidato;
      candidato(c === 'NEUTRO' ? '' : nombreGesto(c), c === 'AMBOS_PUNOS' ? 'detener' : '');
      const valido = MAPA_GESTOS.some((g) => g.gesto === c);
      fuente.pasoGesto(c, {
        detalle: `${!controlador.armado ? 'Desarmado' : valido ? 'Mantén 250 ms' : resultado.motivo} · ${resumenManos(resultado)}`,
        tono: c === 'AMBOS_PUNOS' ? 'mal' : valido ? (controlador.armado ? 'bien' : 'espera') : 'neutro',
      });
    }
  }

  function pintarCamara(activa, { cargando = false } = {}) {
    $('lienzo').dataset.activo = String(activa);
    const b = $('btnCamara');
    b.disabled = cargando;
    b.querySelector('use').setAttribute('href', activa ? '#i-camara-off' : '#i-camara');
    b.querySelector('span').textContent = cargando ? 'Cargando modelo…' : activa ? 'Cerrar cámara' : 'Iniciar cámara';
    $('btnCalibrar').disabled = !activa;
    $('btnIntercambiar').disabled = !activa;
  }

  async function iniciarCamara() {
    pintarCamara(false, { cargando: true });
    fuente.indicadorLocal('espera', 'Iniciando…');
    try {
      // 1) Primero la cámara: se enciende de inmediato aunque el modelo tarde en descargarse.
      s.camara = await abrirCamara($('video'));
      $('lienzo').style.aspectRatio = `${s.camara.ancho} / ${s.camara.alto}`;
      Object.assign($('canvas'), { width: s.camara.ancho, height: s.camara.alto });
      $('lienzo').dataset.activo = 'true';
      log('ok', `Cámara activa (${s.camara.ancho}×${s.camara.alto}). El video no sale del navegador.`);
      // 2) Después el modelo de manos (la primera vez descarga ~10 MB; luego queda en caché).
      if (!s.detector) {
        fuente.indicadorLocal('espera', 'Cargando modelo…');
        fuente.pasoGesto('SIN_MANOS', { detalle: `Cargando el modelo de manos (MediaPipe ${MP.VERSION})…`, tono: 'espera' });
        const { detector, delegado } = await crearDetector(MP);
        s.detector = detector;
        log('ok', `Hand Landmarker listo (modo VIDEO, ${MP.NUM_MANOS} manos, ${delegado}).`);
      }
      if (!s.camara) return;                         // la cerraron mientras cargaba
      s.ciclo = iniciarCiclo({
        video: $('video'), detector: s.detector, alFotograma,
        alError: (e) => { log('error', `Falló la inferencia: ${e.message}`); cerrarCamara('Error del detector'); },
      });
      pintarCamara(true);
      fuente.indicadorLocal('bien', `Activa · ${s.camara.ancho}×${s.camara.alto}`);
      fuente.pasoGesto('NEUTRO', { detalle: 'Cámara y modelo listos' });
    } catch (e) {
      s.camara?.cerrar(); s.camara = null;
      pintarCamara(false);
      fuente.indicadorLocal('mal', 'Error');
      const texto = e?.message || 'No se pudo iniciar la cámara o el modelo.';
      fuente.pasoGesto('SIN_MANOS', { detalle: texto, tono: 'mal' });
      log('error', texto);
      avisar('error', texto);
    }
  }

  function cerrarCamara(motivo = 'Cámara cerrada') {
    s.ciclo?.detener(); s.ciclo = null;
    s.camara?.cerrar(); s.camara = null;
    s.manos = [];
    const c = $('canvas'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
    if (controlador.estado !== 'DESARMADO') controlador.desarmar(motivo);
    pintarCamara(false);
    candidato('');
    fuente.pasoGesto('SIN_MANOS', { detalle: 'Cámara apagada' });
    fuente.indicadorLocal('neutro', 'Apagada');
    log('aviso', motivo);
  }

  function intercambiarManos(motivo) {
    s.invertir = !s.invertir; s.calibracion = {}; s.previo = {};
    if (controlador.estado !== 'DESARMADO') controlador.desarmar('Cambio de lateralidad');
    log('aviso', `Lateralidad intercambiada (${motivo}). Vuelve a calibrar.`);
  }

  /* ---------- eventos de la interfaz ---------- */
  $('btnCamara').addEventListener('click', () => (s.camara ? cerrarCamara() : iniciarCamara()));
  $('btnIntercambiar').addEventListener('click', () => intercambiarManos('manual'));
  $('btnCalibrar').addEventListener('click', () => {
    const opciones = { cfg: C.GESTOS, aspecto: ($('video').videoWidth || 4) / ($('video').videoHeight || 3) };
    let r = calibrar(s.manos, { ...opciones, invertir: s.invertir });
    if (!r.ok && s.manos.length === 1) {
      const otra = calibrar(s.manos, { ...opciones, invertir: !s.invertir });
      if (otra.ok) { intercambiarManos('detectado al calibrar con la mano izquierda'); r = otra; }
    }
    if (!r.ok) { avisar('error', r.motivo); log('aviso', `Calibración: ${r.motivo}`); return; }
    s.calibracion = r.calibracion;
    const i = r.calibracion.izquierda;
    $('notaCalibracion').textContent = `Calibrado: inclinación neutra ${i.inclinacion.toFixed(1)}°, cabeceo ${i.cabeceo.toFixed(2)}.`;
    log('ok', `Calibración guardada (mano izquierda neutra ${i.inclinacion.toFixed(1)}°).`);
  });
  $('armar').addEventListener('click', () => {
    const snap = controlador.instantanea();
    if (snap.estado !== 'DESARMADO' && snap.estado !== 'ERROR') { controlador.desarmar('Desarmado manual'); return; }
    if (!s.camara) { avisar('error', 'Inicia la cámara antes de armar.'); return; }
    if (!fuente.puedeEnviar()) { avisar('error', `No se puede armar: ${fuente.motivoNoEnvio()}`); return; }
    controlador.armar();
  });
  const pedirDetener = (origen) => { controlador.detener(origen); avisar('info', 'DETENER solicitado.'); };
  for (const b of fuente.todos('detener')) b.addEventListener('click', () => pedirDetener('Botón DETENER'));
  document.addEventListener('keydown', (e) => {
    if (raiz.hidden || e.repeat || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    pedirDetener('Tecla Esc');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && controlador.estado !== 'DESARMADO') controlador.desarmar('Página oculta');
  });

  fuente.pintarCatalogo();
  refrescar();
  if (!camaraCompatible()) {
    fuente.indicadorLocal('mal', 'No compatible');
    $('btnCamara').disabled = true;
  } else fuente.indicadorLocal('neutro', 'Apagada');

  return {
    ...fuente,
    fijarWs(nuevo) {
      const antes = comun.ws;
      fuente.fijarWs(nuevo);
      if (antes === 'en_linea' && nuevo !== 'en_linea' && ['ARMADO', 'ENVIANDO'].includes(controlador.estado)) {
        controlador.fallar('Se perdió el WebSocket');
        avisar('error', 'Se perdió el WebSocket: se desarmó y se pidió DETENER.');
      }
      refrescar();
    },
    fijarSalud(salud) {
      fuente.fijarSalud(salud);
      if (salud.api !== 'disponible' && ['ARMADO', 'ENVIANDO'].includes(controlador.estado)) controlador.fallar('La API no responde');
      refrescar();
    },
    /** Al salir de la vista: desarma (DETENER si había movimiento) y apaga la cámara. */
    /** 5.4: cambio Simulador/Real o DETENER del gemelo: desarma (y pide DETENER) sin cerrar cámara ni sensores. */
    desarmar(motivo) {
      if (controlador.estado !== 'DESARMADO') controlador.desarmar(motivo);
    },
    alSalir() {
      if (controlador.estado !== 'DESARMADO') controlador.desarmar('Saliste de la vista Gestos');
      if (s.camara) cerrarCamara('Cámara cerrada al salir de Gestos');
    },
  };
}
