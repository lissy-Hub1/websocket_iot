/* Vista SENSORES (práctica 5.2 integrada): giroscopio/acelerómetro del teléfono → motores de orientación y
   sacudida → controlador → REST/WSS. Reutiliza la sesión, el cliente REST, el WebSocket y los indicadores de la
   plataforma. Las lecturas se procesan en el teléfono: a la red SOLO van comandos.
   Seguridad: inicia desarmado y en local; el envío exige HABILITACIÓN MANTENIDA (mantener presionado) y estar en
   neutral; al soltar, perder sensores, ocultar la pantalla, cambiar de modo o salir de la vista se desarma y se
   pide DETENER. Durante una sacudida se suspende la orientación y luego se exige volver a neutral. */
import { CONFIG_SENSORES as C, MAPA_SENSORES } from '../fuentes/sensores/config-sensores.js';
import { crearGestorSensores, disponibilidad, ErrorSensores } from '../fuentes/sensores/sensor-manager.js';
import * as orientacion from '../fuentes/sensores/orientation-engine.js';
import * as sacudida from '../fuentes/sensores/shake-engine.js';
import { figuraTelefono } from '../fuentes/sensores/phone-figures.js';
import { crearControlador } from '../fuentes/controlador-comandos.js';
import { crearFuente } from './fuente-comun.js';
import { avisar } from '../ui/avisos.js';

const NOMBRES = Object.freeze({
  TEL_ADELANTE: 'Inclinar hacia delante', TEL_ATRAS: 'Inclinar hacia atrás',
  TEL_ORUGAS_IZQUIERDA: 'Inclinar a la izquierda', TEL_ORUGAS_DERECHA: 'Inclinar a la derecha',
  TEL_CABINA_IZQUIERDA: 'Girar a la izquierda', TEL_CABINA_DERECHA: 'Girar a la derecha',
  SACUDIDA_ARRIBA: 'Sacudida hacia arriba', SACUDIDA_ABAJO: 'Sacudida hacia abajo',
  TACTIL_LUCES: 'Luces', TACTIL_MUSICA: 'Música', DETENER: 'Neutral / DETENER',
  NEUTRO: 'Neutral', CONFLICTO: 'Conflicto', INVALIDO: 'Datos inválidos', SIN_CALIBRAR: 'Sin calibrar',
});
const nombreGesto = (g) => NOMBRES[g] ?? g ?? '—';
const CO = C.ORIENTACION;
const f1 = (n, u = '') => (Number.isFinite(n) ? `${n.toFixed(1)}${u}` : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');
const limitar = (v, a) => Math.max(-a, Math.min(a, v));

export function crearVistaSensores({ raiz }) {
  const fuente = crearFuente({
    raiz, origen: C.ORIGEN, mapa: MAPA_SENSORES, nombreGesto, tiempos: C.CONTROL,
    figura: (gesto, g) => figuraTelefono(gesto, g.eje), etiquetaLado: (g) => g.eje,
  });
  const { $, log, estado: comun } = fuente;
  const s = {
    crudo: null, filtrado: null, calibracion: null, ultimaMuestra: 0, previo: null, candidato: 'SIN_DATOS',
    sacudida: sacudida.estadoInicial(), enSacudida: false, esperaNeutral: false, lineal: null, vertical: null, fuenteAcel: '',
    manteniendo: false, simulando: false, simTimer: null, simPerfil: [], ultimaUi: 0, muestrasSeg: 0, hz: 0,
  };

  const controlador = crearControlador({
    cfg: C.CONTROL, claveDetener: 'DETENER',
    resolver: fuente.resolverCon(() => controlador),
    enviar: fuente.enviar,
    alEvento: (e) => {
      fuente.alEventoControl(e, { refrescar });
      if (e.tipo === 'detener') candidato('DETENER', 'detener');
    },
  });

  /* ---------------- entrada de muestras (reales o simuladas) ---------------- */
  function alOrientacion(m) {
    const t = orientacion.transformarPantalla(m, m.pantalla);
    const muestra = { ...t, t: m.t };
    s.crudo = { alpha: m.alpha, beta: m.beta, gamma: m.gamma };
    if (![muestra.alpha, muestra.beta, muestra.gamma].every(Number.isFinite)) {
      s.candidato = 'INVALIDO';
      controlador.actualizar({ candidato: 'INVALIDO', motivo: 'Lectura nula del sensor' }, m.t);
      return;
    }
    s.filtrado = orientacion.filtrar(s.filtrado, muestra, CO.FILTRO);
    s.ultimaMuestra = m.t;
    s.muestrasSeg++;
    const r = orientacion.interpretar(s.filtrado, { cfg: CO, calibracion: s.calibracion, previo: s.previo, ahora: m.t });
    s.rel = r.rel;
    s.candidato = r.candidato;
    s.previo = r.candidato;
    if (r.candidato === 'NEUTRO') s.esperaNeutral = false;
    // Sacudida en curso o sin volver a neutral tras ella: la orientación se suspende.
    if (s.enSacudida || controlador.instantanea().pulso) return pintar(m.t);
    if (s.esperaNeutral) return pintar(m.t);
    const cand = r.candidato === 'SIN_CALIBRAR' ? 'INVALIDO' : r.candidato;
    controlador.actualizar({ candidato: cand, motivo: r.motivo }, m.t);
    pintar(m.t);
  }

  function alMovimiento(m) {
    const ori = s.filtrado ? { beta: s.filtrado.beta, gamma: s.filtrado.gamma } : null;
    const r = sacudida.procesar(s.sacudida, m, ori, C.SACUDIDA);
    s.sacudida = r.estado;
    s.enSacudida = r.enCurso;
    s.vertical = r.vertical;
    s.fuenteAcel = r.fuente ?? r.motivo ?? '';
    s.lineal = m.acceleration ?? (r.estado.gravedad && m.accelerationIncludingGravity
      ? { x: m.accelerationIncludingGravity.x - r.estado.gravedad.x, y: m.accelerationIncludingGravity.y - r.estado.gravedad.y, z: m.accelerationIncludingGravity.z - r.estado.gravedad.z }
      : null);
    if (!r.evento) return;
    log('info', `Sacudida detectada: ${nombreGesto(r.evento)} (impulso y frenado contrario). Se suspende la orientación hasta volver a neutral.`);
    candidato(nombreGesto(r.evento), 'pulso');
    if (!controlador.armado) return;
    s.esperaNeutral = true;
    controlador.pulsoTemporizado(r.evento, C.SACUDIDA.PULSO_MS).then(() => fuente.resaltar(r.evento));
  }

  const gestor = crearGestorSensores({ alOrientacion, alMovimiento });

  /* ---------------- interfaz ---------------- */
  function candidato(texto, tipo = '') {
    const el = $('candidato');
    el.textContent = texto;
    if (tipo) el.dataset.tipo = tipo; else delete el.dataset.tipo;
  }

  function pintar(t) {
    if (t - s.ultimaUi < 90) return;
    s.ultimaUi = t;
    const c = s.crudo ?? {};
    $('lAlpha').textContent = f1(c.alpha, '°');
    $('lBeta').textContent = f1(c.beta, '°');
    $('lGamma').textContent = f1(c.gamma, '°');
    $('lAx').textContent = f2(s.lineal?.x);
    $('lAy').textContent = f2(s.lineal?.y);
    $('lAz').textContent = f2(s.lineal?.z);
    $('lExtra').textContent = `Aceleración: ${s.fuenteAcel || '—'} · vertical ${f1(s.vertical, ' m/s²')} · ${s.hz} Hz · las lecturas no se envían a la red.`;
    const rel = s.rel ?? { avance: 0, orugas: 0, cabina: 0 };
    const base = s.calibracion ? rel : { avance: -(s.filtrado?.beta ?? 0) + 35, orugas: s.filtrado?.gamma ?? 0, cabina: 0 };
    $('telefono').style.transform = `rotateX(${limitar(base.avance, 60)}deg) rotateY(${limitar(base.orugas, 60)}deg) rotateZ(${limitar(-base.cabina, 90)}deg)`;
    $('brAguja').setAttribute('transform', `rotate(${limitar(-rel.cabina, 180)} 60 60)`);
    $('brValor').textContent = s.calibracion ? `${rel.cabina >= 0 ? '+' : ''}${rel.cabina.toFixed(0)}°` : 'sin calibrar';
    const bx = limitar(rel.orugas * 1.3, 44); const by = limitar(-rel.avance * 1.3, 44);
    $('nvBurbuja').setAttribute('cx', String(60 + bx));
    $('nvBurbuja').setAttribute('cy', String(60 + by));
    $('nvValor').textContent = s.calibracion ? `${rel.avance.toFixed(0)}° / ${rel.orugas.toFixed(0)}°` : 'sin calibrar';
    $('escena').dataset.candidato = s.candidato;
    const mostrar = ['NEUTRO', 'SIN_DATOS'].includes(s.candidato) ? '' : nombreGesto(s.candidato);
    if (!s.enSacudida) candidato(s.esperaNeutral && s.candidato !== 'NEUTRO' ? 'Vuelve a neutral' : mostrar, s.candidato === 'CONFLICTO' || s.candidato === 'INVALIDO' ? 'detener' : '');
    fuente.resaltar(s.candidato);
  }

  function refrescar() {
    const snap = controlador.instantanea();
    fuente.pintarEstado(snap);
    $('mantener').dataset.activo = String(s.manteniendo && controlador.armado);
    $('modoReal').disabled = s.simulando;
    const nota = s.simulando ? 'Simulación de escritorio: solo modo local, no se envía nada. Esc = DETENER.'
      : snap.modo === 'REAL' && !fuente.puedeReal() ? `Envío real no disponible: ${fuente.motivoNoReal()}`
        : snap.estado === 'ERROR' ? 'Hubo un fallo: se desarmó. Vuelve a neutral y mantén presionado para rearmar.'
          : 'Solo envía mientras mantienes presionado; al soltar se desarma y pide DETENER. Esc = DETENER.';
    $('notaControl').textContent = nota;
  }

  function pintarTactiles() {
    const caja = $('tactiles');
    caja.replaceChildren(...MAPA_SENSORES.filter((g) => g.eje === 'tactil').map((g) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn boton-secundario tactil';
      b.dataset.gesto = g.gesto;
      b.append(figuraTelefono(g.gesto, 'tactil') ?? '', document.createTextNode(nombreGesto(g.gesto)));
      b.addEventListener('click', () => controlador.comandoDirecto(g.gesto));
      return b;
    }));
  }

  /* ---------------- habilitación mantenida ---------------- */
  function presionar() {
    if (s.manteniendo) return;
    if (!gestor.activo && !s.simulando) { avisar('error', 'Activa los sensores primero.'); return; }
    if (!s.calibracion) { avisar('error', 'Calibra la posición neutral primero.'); return; }
    if (s.candidato !== 'NEUTRO') { avisar('error', 'Pon el teléfono en la posición neutral antes de habilitar.'); return; }
    if (controlador.modo === 'REAL' && !fuente.puedeReal()) { avisar('error', `Envío real no disponible: ${fuente.motivoNoReal()}`); return; }
    s.manteniendo = true;
    s.esperaNeutral = false;
    controlador.armar();
    refrescar();
  }
  function soltar(motivo = 'Soltaste la habilitación') {
    if (!s.manteniendo) return;
    s.manteniendo = false;
    if (controlador.estado !== 'DESARMADO') controlador.desarmar(motivo);
    refrescar();
  }
  const bm = $('mantener');
  bm.addEventListener('pointerdown', (e) => { e.preventDefault(); try { bm.setPointerCapture(e.pointerId); } catch { /* sin captura */ } presionar(); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) bm.addEventListener(ev, () => soltar());
  bm.addEventListener('contextmenu', (e) => e.preventDefault());
  bm.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); presionar(); } });
  bm.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') soltar(); });
  bm.addEventListener('blur', () => soltar('El botón perdió el foco'));

  /* ---------------- sensores, calibración y vigilancia ---------------- */
  async function activarSensores() {
    if (gestor.activo) { desactivarSensores('Sensores desactivados'); return; }
    try {
      const r = await gestor.activar();
      $('escena').dataset.activo = 'true';
      $('btnSensores').querySelector('span').textContent = 'Desactivar sensores';
      $('btnCalibrar').disabled = false;
      fuente.indicadorLocal('espera', 'Esperando lecturas…');
      $('chipFuente').textContent = `Orientación ${r.orientacion ? 'sí' : 'no'} · movimiento ${r.movimiento ? 'sí' : 'no'}`;
      log('ok', `Sensores activados (orientación: ${r.orientacion ? 'sí' : 'no'}, movimiento: ${r.movimiento ? 'sí' : 'no'}).`);
      setTimeout(() => {
        if (gestor.activo && !s.ultimaMuestra) {
          fuente.indicadorLocal('mal', 'Sin lecturas');
          log('aviso', 'No llegan lecturas: este equipo no tiene giroscopio o el navegador no las entrega. Usa la simulación de escritorio.');
        }
      }, 1500);
    } catch (e) {
      const texto = e instanceof ErrorSensores ? e.message : `No se pudieron activar los sensores (${e?.message ?? e}).`;
      fuente.indicadorLocal('mal', /denegado/i.test(texto) ? 'Permiso denegado' : 'No disponibles');
      log('error', texto);
      avisar('error', texto);
    }
  }
  function desactivarSensores(motivo) {
    soltar('Sensores desactivados');
    gestor.desactivar();
    s.ultimaMuestra = 0; s.filtrado = null; s.crudo = null; s.candidato = 'SIN_DATOS';
    $('escena').dataset.activo = String(s.simulando);
    $('btnSensores').querySelector('span').textContent = 'Activar sensores';
    $('btnCalibrar').disabled = !s.simulando;
    if (!s.simulando) fuente.indicadorLocal('neutro', 'Apagados');
    log('aviso', motivo);
  }

  setInterval(() => {
    const ahora = performance.now();
    s.hz = s.muestrasSeg; s.muestrasSeg = 0;
    if (!gestor.activo && !s.simulando) return;
    const perdido = !s.ultimaMuestra || ahora - s.ultimaMuestra > C.CONTROL.SIN_SENSOR_MS;
    if (s.ultimaMuestra) fuente.indicadorLocal(perdido ? 'mal' : 'bien', perdido ? 'Sin lecturas' : (s.simulando ? `Simulación · ${s.hz} Hz` : `Activos · ${s.hz} Hz`));
    if (perdido && controlador.armado) {
      soltar('Se perdieron los sensores');
      controlador.desarmar('Se perdieron los sensores');
      avisar('error', 'Se perdieron las lecturas de los sensores: se desarmó y se pidió DETENER.');
    }
  }, 1000);
  setInterval(() => {                                     // vigilancia rápida de datos obsoletos
    if (!controlador.armado || !s.ultimaMuestra) return;
    const ahora = performance.now();
    if (ahora - s.ultimaMuestra > CO.MUESTRA_MAX_MS) controlador.actualizar({ candidato: 'INVALIDO', motivo: 'Lecturas atrasadas' }, ahora);
    if (ahora - s.ultimaMuestra > C.CONTROL.SIN_SENSOR_MS) { soltar('Se perdieron los sensores'); }
  }, 100);

  $('btnSensores').addEventListener('click', activarSensores);
  $('btnCalibrar').addEventListener('click', () => {
    const r = orientacion.calibrar(s.filtrado, CO);
    if (!r.ok) { avisar('error', r.motivo); log('aviso', `Calibración: ${r.motivo}`); return; }
    s.calibracion = r.calibracion;
    s.previo = null;
    const k = r.calibracion;
    $('notaCalibracion').textContent = `Neutral: α ${k.alpha.toFixed(0)}°, β ${k.beta.toFixed(0)}°, γ ${k.gamma.toFixed(0)}°. Zonas muertas: avance ${CO.ZONA_AVANCE}°, orugas ${CO.ZONA_ORUGAS}°, cabina ${CO.ZONA_CABINA}°.`;
    log('ok', `Posición neutral capturada (α ${k.alpha.toFixed(1)}°, β ${k.beta.toFixed(1)}°, γ ${k.gamma.toFixed(1)}°).`);
  });
  for (const radio of raiz.querySelectorAll('input[name="modoS"]')) {
    radio.addEventListener('change', () => { soltar('Cambio de modo'); controlador.cambiarModo(radio.value); });
  }
  const pedirDetener = (origen) => { soltar(origen); controlador.detener(origen); avisar('info', 'DETENER solicitado.'); };
  for (const b of fuente.todos('detener')) b.addEventListener('click', () => pedirDetener('Botón DETENER'));
  for (const b of fuente.todos('detenerRapido')) b.addEventListener('click', () => pedirDetener('Botón DETENER (barra en vivo)'));
  document.addEventListener('keydown', (e) => {
    if (raiz.hidden || e.repeat || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    pedirDetener('Tecla Esc');
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { soltar('Página oculta'); if (controlador.estado !== 'DESARMADO') controlador.desarmar('Página oculta'); } });
  globalThis.addEventListener('blur', () => soltar('La ventana perdió el foco'));

  /* ---------------- simulación local de escritorio ---------------- */
  const sim = (f) => Number($(f).value);
  for (const [f, salida] of [['simAlpha', 'simAlphaV'], ['simBeta', 'simBetaV'], ['simGamma', 'simGammaV']]) {
    $(f).addEventListener('input', () => { $(salida).textContent = `${$(f).value}°`; });
  }
  function perfilSacudida(signo) {
    return [7, 8, 6, 2, 0, -4, -7, -6, -2, 0].map((v) => v * signo);
  }
  function pasoSimulado() {
    const ahora = performance.now();
    const alpha = (sim('simAlpha') + 360) % 360; const beta = 35 + sim('simBeta'); const gamma = sim('simGamma');
    alOrientacion({ alpha, beta, gamma, t: ahora, pantalla: 0 });
    const av = s.simPerfil.length ? s.simPerfil.shift() : 0;
    const u = sacudida.arribaEnTelefono(beta, gamma);
    alMovimiento({ acceleration: { x: av * u.x, y: av * u.y, z: av * u.z }, accelerationIncludingGravity: null, t: ahora });
  }
  $('simActivo').addEventListener('change', () => {
    s.simulando = $('simActivo').checked;
    clearInterval(s.simTimer);
    if (s.simulando) {
      if (gestor.activo) desactivarSensores('Se apagaron los sensores reales para simular');
      s.simulando = true;
      controlador.cambiarModo('LOCAL');
      s.simTimer = setInterval(pasoSimulado, 25);
      $('escena').dataset.activo = 'true';
      $('btnCalibrar').disabled = false;
      $('chipFuente').textContent = 'SIMULACIÓN LOCAL';
      fuente.indicadorLocal('espera', 'Simulación');
      log('aviso', 'Simulación de escritorio activada: lecturas falsas y solo modo local.');
    } else {
      soltar('Simulación desactivada');
      s.ultimaMuestra = 0; s.filtrado = null; s.crudo = null;
      $('escena').dataset.activo = 'false';
      $('btnCalibrar').disabled = true;
      $('chipFuente').textContent = 'Sensores apagados';
      fuente.indicadorLocal('neutro', 'Apagados');
      log('aviso', 'Simulación desactivada.');
    }
    refrescar();
  });
  $('simArriba').addEventListener('click', () => { s.simPerfil = perfilSacudida(1); });
  $('simAbajo').addEventListener('click', () => { s.simPerfil = perfilSacudida(-1); });
  $('simCentro').addEventListener('click', () => {
    for (const [f, o] of [['simAlpha', 'simAlphaV'], ['simBeta', 'simBetaV'], ['simGamma', 'simGammaV']]) { $(f).value = '0'; $(o).textContent = '0°'; }
  });

  /* ---------------- zonas muertas dibujadas ---------------- */
  const zona = CO.ZONA_CABINA * Math.PI / 180;
  const px = (a) => (60 + 50 * Math.sin(a)).toFixed(1); const py = (a) => (60 - 50 * Math.cos(a)).toFixed(1);
  $('brZona').setAttribute('d', `M60 60 L${px(-zona)} ${py(-zona)} A50 50 0 0 1 ${px(zona)} ${py(zona)} Z`);
  const zw = CO.ZONA_ORUGAS * 1.3 * 2; const zh = CO.ZONA_AVANCE * 1.3 * 2;
  Object.entries({ x: 60 - zw / 2, y: 60 - zh / 2, width: zw, height: zh }).forEach(([k, v]) => $('nvZona').setAttribute(k, String(v)));

  const d = disponibilidad();
  if (!d.seguro) fuente.indicadorLocal('mal', 'Requiere HTTPS');
  else if (!d.orientacion && !d.movimiento) fuente.indicadorLocal('mal', 'No disponibles');
  else fuente.indicadorLocal('neutro', 'Apagados');
  fuente.pintarCatalogo();
  pintarTactiles();
  refrescar();

  return {
    ...fuente,
    fijarWs(nuevo) {
      const antes = comun.ws;
      fuente.fijarWs(nuevo);
      if (antes === 'en_linea' && nuevo !== 'en_linea' && controlador.modo === 'REAL' && controlador.armado) {
        soltar('Se perdió el WebSocket');
        controlador.fallar('Se perdió el WebSocket');
        avisar('error', 'Se perdió el WebSocket: se desarmó y se pidió DETENER.');
      }
      refrescar();
    },
    fijarSalud(salud) {
      fuente.fijarSalud(salud);
      if (salud.api !== 'disponible' && controlador.modo === 'REAL' && controlador.armado) { soltar('La API no responde'); controlador.fallar('La API no responde'); }
      refrescar();
    },
    /** Al salir de la vista: desarma (DETENER si había movimiento), retira listeners y apaga la simulación. */
    alSalir() {
      soltar('Saliste de la vista Sensores');
      if (controlador.estado !== 'DESARMADO') controlador.desarmar('Saliste de la vista Sensores');
      if (gestor.activo) desactivarSensores('Sensores desactivados al salir de la vista');
      if (s.simulando) { $('simActivo').checked = false; $('simActivo').dispatchEvent(new Event('change')); }
    },
  };
}
