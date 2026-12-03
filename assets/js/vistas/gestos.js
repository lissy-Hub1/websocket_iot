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
    resolver: fuente.resolverCon(() => controlador),
    enviar: fuente.enviar,
    alEvento: (e) => {
      fuente.alEventoControl(e, { refrescar });
      if (e.tipo === 'detener') candidato('DETENER', 'detener');
    },
  });

  function refrescar() {
    const snap = controlador.instantanea();
    fuente.pintarEstado(snap);
    const armado = snap.estado !== 'DESARMADO' && snap.estado !== 'ERROR';
    const b = $('armar');
    b.setAttribute('aria-pressed', String(armado));
    b.querySelector('span').textContent = armado ? 'Desarmar' : (snap.estado === 'ERROR' ? 'Rearmar' : 'Armar');
    const nota = snap.modo === 'REAL' && !fuente.puedeReal() && snap.estado === 'DESARMADO'
      ? `Envío real no disponible: ${fuente.motivoNoReal()}`
      : snap.estado === 'ERROR' ? 'Hubo un fallo: se desarmó. Revisa la consola y vuelve a armar a mano.'
        : snap.modo === 'LOCAL' ? 'Modo local: los gestos se simulan, no se envía nada. Esc = DETENER.'
          : 'Envío real: cada gesto estable hace un POST a la API. Esc = DETENER.';
    $('notaControl').textContent = nota;
  }

  function candidato(texto, tipo = '') {
    const el = $('candidato');
    el.textContent = texto;
    if (tipo) el.dataset.tipo = tipo; else delete el.dataset.tipo;
  }

  function pintarManos(resultado) {
    for (const lado of ['izquierda', 'derecha']) {
      const m = resultado?.[lado];
      const suf = lado === 'izquierda' ? 'Izquierda' : 'Derecha';
      if (!m) { $(`gesto${suf}`).textContent = '—'; $(`datos${suf}`).textContent = 'Sin detectar'; continue; }
      $(`gesto${suf}`).textContent = nombreGesto(m.gesto);
      const r = m.rasgos;
      const dedos = ['pulgar', 'indice', 'medio', 'anular', 'menique'].map((d) => (r.dedos[d] === 'estirado' ? '1' : r.dedos[d] === 'doblado' ? '0' : '·')).join('');
      $(`datos${suf}`).textContent = lado === 'izquierda'
        ? `Inclinación ${f1(r.inclinacion)}° · cabeceo ${f1(r.cabeceo)} · dedos ${dedos}`
        : `Forma ${m.forma.toLowerCase()} · pinza ${f1(r.pinza)} · dedos ${dedos}`;
    }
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
      pintarManos(resultado);
      const c = resultado.candidato;
      candidato(c === 'NEUTRO' ? '' : nombreGesto(c), c === 'AMBOS_PUNOS' ? 'detener' : '');
      fuente.resaltar(c);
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
      if (!s.detector) {
        $('chipModelo').textContent = `Cargando MediaPipe ${MP.VERSION}…`;
        const { detector, delegado } = await crearDetector(MP);
        s.detector = detector;
        $('chipModelo').textContent = `MediaPipe ${MP.VERSION} · ${delegado}`;
        log('ok', `Hand Landmarker listo (modo VIDEO, ${MP.NUM_MANOS} manos, ${delegado}).`);
      }
      s.camara = await abrirCamara($('video'));
      $('lienzo').style.aspectRatio = `${s.camara.ancho} / ${s.camara.alto}`;
      Object.assign($('canvas'), { width: s.camara.ancho, height: s.camara.alto });
      s.ciclo = iniciarCiclo({
        video: $('video'), detector: s.detector, alFotograma,
        alError: (e) => { log('error', `Falló la inferencia: ${e.message}`); cerrarCamara('Error del detector'); },
      });
      pintarCamara(true);
      fuente.indicadorLocal('bien', `Activa · ${s.camara.ancho}×${s.camara.alto}`);
      log('ok', `Cámara activa (${s.camara.ancho}×${s.camara.alto}). El video no sale del navegador.`);
    } catch (e) {
      if (!s.detector) $('chipModelo').textContent = 'Modelo no disponible';
      pintarCamara(false);
      fuente.indicadorLocal('mal', 'Error');
      log('error', e.message);
      avisar('error', e.message);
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
    pintarManos(null);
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
  for (const radio of raiz.querySelectorAll('input[name="modoG"]')) {
    radio.addEventListener('change', () => controlador.cambiarModo(radio.value));
  }
  $('armar').addEventListener('click', () => {
    const snap = controlador.instantanea();
    if (snap.estado !== 'DESARMADO' && snap.estado !== 'ERROR') { controlador.desarmar('Desarmado manual'); return; }
    if (!s.camara) { avisar('error', 'Inicia la cámara antes de armar.'); return; }
    if (snap.modo === 'REAL' && !fuente.puedeReal()) { avisar('error', `No se puede armar el envío real: ${fuente.motivoNoReal()}`); return; }
    controlador.armar();
  });
  const pedirDetener = (origen) => { controlador.detener(origen); avisar('info', 'DETENER solicitado.'); };
  for (const b of fuente.todos('detener')) b.addEventListener('click', () => pedirDetener('Botón DETENER'));
  for (const b of fuente.todos('detenerRapido')) b.addEventListener('click', () => pedirDetener('Botón DETENER (barra en vivo)'));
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
      if (antes === 'en_linea' && nuevo !== 'en_linea' && controlador.modo === 'REAL' && ['ARMADO', 'ENVIANDO'].includes(controlador.estado)) {
        controlador.fallar('Se perdió el WebSocket');
        avisar('error', 'Se perdió el WebSocket: se desarmó y se pidió DETENER.');
      }
      refrescar();
    },
    fijarSalud(salud) {
      fuente.fijarSalud(salud);
      if (salud.api !== 'disponible' && controlador.modo === 'REAL' && ['ARMADO', 'ENVIANDO'].includes(controlador.estado)) controlador.fallar('La API no responde');
      refrescar();
    },
    /** Al salir de la vista: desarma (DETENER si había movimiento) y apaga la cámara. */
    alSalir() {
      if (controlador.estado !== 'DESARMADO') controlador.desarmar('Saliste de la vista Gestos');
      if (s.camara) cerrarCamara('Cámara cerrada al salir de Gestos');
    },
  };
}
