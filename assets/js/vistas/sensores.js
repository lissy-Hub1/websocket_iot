/* Vista SENSORES (práctica 5.2 integrada): giroscopio/acelerómetro del teléfono → motores de orientación y
   sacudida → controlador → REST/WSS. Reutiliza la sesión, el cliente REST, el WebSocket y los indicadores de la
   plataforma. Las lecturas se procesan en el teléfono: a la red SOLO van comandos.
   Seguridad: inicia DESARMADO; para armar hay que tener sensores, calibración y el teléfono en neutral. Al perder
   sensores, ocultar la pantalla, perder la API/WSS o salir de la vista se desarma y se pide DETENER. Durante una
   sacudida se suspende la orientación y luego se exige volver a neutral. */
import { CONFIG_SENSORES as C, MAPA_SENSORES } from '../fuentes/sensores/config-sensores.js';
import { crearGestorSensores, disponibilidad, ErrorSensores } from '../fuentes/sensores/sensor-manager.js';
import * as orientacion from '../fuentes/sensores/orientation-engine.js';
import * as sacudida from '../fuentes/sensores/shake-engine.js';
import { figuraTelefono } from '../fuentes/sensores/phone-figures.js';
import { crearControlador } from '../fuentes/controlador-comandos.js';
import { crearFuente } from './fuente-comun.js';
import { avisar } from '../ui/avisos.js';

const NOMBRES = Object.freeze({
  TEL_ADELANTE: 'Inclinar hacia atrás', TEL_ATRAS: 'Inclinar hacia delante',
  TEL_ORUGAS_IZQUIERDA: 'Inclinar a la izquierda', TEL_ORUGAS_DERECHA: 'Inclinar a la derecha',
  TEL_CABINA_IZQUIERDA: 'Girar a la izquierda', TEL_CABINA_DERECHA: 'Girar a la derecha',
  SACUDIDA_ARRIBA: 'Sacudida hacia arriba', SACUDIDA_ABAJO: 'Sacudida hacia abajo',
  TACTIL_LUCES: 'Luces', TACTIL_MUSICA: 'Música', DETENER: 'Neutral / DETENER',
  NEUTRO: 'Neutral', CONFLICTO: 'Conflicto', INVALIDO: 'Datos inválidos', SIN_CALIBRAR: 'Sin calibrar', SIN_DATOS: 'Sin lecturas',
});
const nombreGesto = (g) => NOMBRES[g] ?? g ?? '—';
const CO = C.ORIENTACION;
const f1 = (n, u = '') => (Number.isFinite(n) ? `${n.toFixed(1)}${u}` : '—');
const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');
const limitar = (v, a) => Math.max(-a, Math.min(a, v));
const MOVIMIENTOS = new Set(MAPA_SENSORES.filter((g) => g.tipo === 'movimiento').map((g) => g.gesto));

export function crearVistaSensores({ raiz }) {
  const fuente = crearFuente({
    raiz, origen: C.ORIGEN, mapa: MAPA_SENSORES, nombreGesto, tiempos: C.CONTROL,
    figura: (gesto, g) => figuraTelefono(gesto, g.eje), etiquetaLado: (g) => g.eje,
  });
  const { $, log, estado: comun } = fuente;
  const s = {
    crudo: null, filtrado: null, calibracion: null, ultimaMuestra: 0, previo: null, candidato: 'SIN_DATOS', rel: null,
    sacudida: sacudida.estadoInicial(), enSacudida: false, esperaNeutral: false, lineal: null, vertical: null, fuenteAcel: '',
    ultimaUi: 0, muestrasSeg: 0, hz: 0,
    sinAlpha: false, ultimaOrientacionReal: 0, porGravedad: false,   // tabletas sin giroscopio/brújula
  };

  const controlador = crearControlador({
    cfg: C.CONTROL, claveDetener: 'DETENER',
    resolver: fuente.resolver,
    enviar: fuente.enviar,
    alEvento: (e) => {
      fuente.alEventoControl(e, { refrescar });
      if (e.tipo === 'detener') candidato('DETENER', 'detener');
    },
  });
  controlador.cambiarModo('REAL');               // sin modo local: todo se envía a la API

  /* ---------------- entrada de muestras ---------------- */
  function alOrientacion(m, { real = true } = {}) {
    // Tabletas sin brújula/giroscopio: alpha llega null. Se sigue con la inclinación (beta/gamma) y se
    // desactiva solo el giro de cabina (alpha fijo en 0 → nunca supera la zona muerta).
    if (Number.isFinite(m.beta) && Number.isFinite(m.gamma) && !Number.isFinite(m.alpha)) {
      if (!s.sinAlpha) { s.sinAlpha = true; log('aviso', 'Este equipo no entrega alpha (brújula/giroscopio): el giro de cabina queda desactivado; usa los demás movimientos.'); }
      m = { ...m, alpha: 0 };
    }
    if (real && [m.beta, m.gamma].every(Number.isFinite)) s.ultimaOrientacionReal = m.t;
    if (real && !Number.isFinite(m.beta) && s.porGravedad) return;   // ya se usa la gravedad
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
    // Sacudida en curso, pulso activo o sin volver a neutral tras ella: la orientación se suspende.
    if (!s.enSacudida && !controlador.instantanea().pulso && !s.esperaNeutral) {
      controlador.actualizar({ candidato: r.candidato === 'SIN_CALIBRAR' ? 'INVALIDO' : r.candidato, motivo: r.motivo }, m.t);
    }
    pintar(m.t, r.motivo);
  }

  /** Inclinación desde la gravedad (acelerómetro) cuando no llega deviceorientation: beta y gamma, sin alpha. */
  function orientacionPorGravedad(m) {
    const g = m.accelerationIncludingGravity;
    if (!g || ![g.x, g.y, g.z].every(Number.isFinite)) return;
    const modulo = Math.hypot(g.x, g.y, g.z);
    if (Math.abs(modulo - 9.81) > 3) return;                         // en movimiento fuerte no sirve para inclinar
    if (!s.porGravedad) {
      s.porGravedad = true; s.sinAlpha = true;
      log('aviso', 'Este equipo no entrega orientación: se calcula la inclinación con el acelerómetro (gravedad). El giro de cabina queda desactivado.');
      fuente.indicadorLocal('espera', 'Acelerómetro');
    }
    const beta = Math.atan2(g.y, Math.hypot(g.x, g.z)) * 180 / Math.PI;
    const gamma = Math.atan2(-g.x, g.z) * 180 / Math.PI;
    alOrientacion({ alpha: 0, beta, gamma, t: m.t, pantalla: m.pantalla }, { real: false });
  }

  function alMovimiento(m) {
    if (performance.now() - s.ultimaOrientacionReal > 500) orientacionPorGravedad(m);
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
    log('info', `Sacudida detectada: ${nombreGesto(r.evento)}. Se suspende la orientación hasta volver a neutral.`);
    candidato(nombreGesto(r.evento), 'pulso');
    fuente.pasoGesto(r.evento, { detalle: controlador.armado ? `Pulso de ${C.SACUDIDA.PULSO_MS} ms` : 'Desarmado: no se envía', tono: controlador.armado ? 'bien' : 'espera' });
    if (!controlador.armado) return;
    s.esperaNeutral = true;
    controlador.pulsoTemporizado(r.evento, C.SACUDIDA.PULSO_MS);
  }

  const gestor = crearGestorSensores({ alOrientacion, alMovimiento });

  /* ---------------- interfaz ---------------- */
  function candidato(texto, tipo = '') {
    const el = $('candidato');
    el.textContent = texto;
    if (tipo) el.dataset.tipo = tipo; else delete el.dataset.tipo;
  }

  function pintar(t, motivo) {
    if (t - s.ultimaUi < 90) return;
    s.ultimaUi = t;
    const c = s.crudo ?? {};
    $('lAlpha').textContent = f1(c.alpha, '°');
    $('lBeta').textContent = f1(c.beta, '°');
    $('lGamma').textContent = f1(c.gamma, '°');
    $('lAx').textContent = f2(s.lineal?.x);
    $('lAy').textContent = f2(s.lineal?.y);
    $('lAz').textContent = f2(s.lineal?.z);
    $('lExtra').textContent = `Aceleración lineal (${s.fuenteAcel || '—'}) · vertical ${f1(s.vertical, ' m/s²')} · ${s.hz} Hz · no se envía a la red.`;
    const rel = s.rel ?? { avance: 0, orugas: 0, cabina: 0 };
    const base = s.calibracion ? rel : { avance: (s.filtrado?.beta ?? 35) - 35, orugas: s.filtrado?.gamma ?? 0, cabina: 0 };
    $('telefono').style.transform = `rotateX(${limitar(base.avance, 60)}deg) rotateY(${limitar(base.orugas, 60)}deg) rotateZ(${limitar(-base.cabina, 90)}deg)`;
    $('escena').dataset.candidato = s.candidato;
    if (s.enSacudida) return;
    const k = s.candidato;
    candidato(s.esperaNeutral && k !== 'NEUTRO' ? 'Vuelve a neutral' : ['NEUTRO', 'SIN_DATOS'].includes(k) ? '' : nombreGesto(k), k === 'CONFLICTO' || k === 'INVALIDO' ? 'detener' : '');
    const valido = MOVIMIENTOS.has(k);
    fuente.pasoGesto(k, {
      detalle: s.esperaNeutral && k !== 'NEUTRO' ? 'Tras una sacudida: vuelve a neutral'
        : !controlador.armado ? 'Desarmado: no se envía'
          : valido ? `Sostén 250 ms · β ${f1(rel.avance, '°')} γ ${f1(rel.orugas, '°')} α ${f1(rel.cabina, '°')}`
            : motivo,
      tono: k === 'CONFLICTO' || k === 'INVALIDO' ? 'mal' : valido ? (controlador.armado ? 'bien' : 'espera') : 'neutro',
    });
  }

  function refrescar() { fuente.pintarEstado(controlador.instantanea()); }

  function pintarTactiles() {
    $('tactiles').replaceChildren(...MAPA_SENSORES.filter((g) => g.eje === 'tactil').map((g) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn boton-secundario tactil';
      b.append(figuraTelefono(g.gesto, 'tactil') ?? '', document.createTextNode(nombreGesto(g.gesto)));
      b.addEventListener('click', () => controlador.comandoDirecto(g.gesto));
      return b;
    }));
  }

  /* ---------------- armar / desarmar ---------------- */
  $('armar').addEventListener('click', () => {
    const snap = controlador.instantanea();
    if (snap.estado === 'ARMADO' || snap.estado === 'ENVIANDO') { controlador.desarmar('Desarmado manual'); return; }
    if (!gestor.activo) { avisar('error', 'Activa los sensores primero.'); return; }
    if (!s.calibracion) { avisar('error', 'Calibra la posición neutral primero.'); return; }
    if (s.candidato !== 'NEUTRO') { avisar('error', 'Pon el teléfono en la posición neutral antes de armar.'); return; }
    if (!fuente.puedeEnviar()) { avisar('error', `No se puede armar: ${fuente.motivoNoEnvio()}`); return; }
    s.esperaNeutral = false;
    controlador.armar();
  });

  /* ---------------- sensores, calibración y vigilancia ---------------- */
  async function activarSensores() {
    if (gestor.activo) { desactivarSensores('Sensores desactivados'); return; }
    try {
      const r = await gestor.activar();
      $('escena').dataset.activo = 'true';
      $('btnSensores').querySelector('span').textContent = 'Desactivar';
      $('btnCalibrar').disabled = false;
      fuente.indicadorLocal('espera', 'Esperando…');
      log('ok', `Sensores activados (orientación: ${r.orientacion ? 'sí' : 'no'}, movimiento: ${r.movimiento ? 'sí' : 'no'}).`);
      setTimeout(() => {
        if (gestor.activo && !s.ultimaMuestra && !r.movimiento) {
          fuente.indicadorLocal('mal', 'Sin lecturas');
          log('aviso', 'No llegan lecturas: este equipo no tiene giroscopio o el navegador no las entrega. Abre la página en tu teléfono.');
          avisar('error', 'Este equipo no entrega lecturas de giroscopio. Ábrelo en tu teléfono.');
        }
      }, 1500);
    } catch (e) {
      const texto = e instanceof ErrorSensores ? e.message : `No se pudieron activar los sensores (${e?.message ?? e}).`;
      fuente.indicadorLocal('mal', /denegado/i.test(texto) ? 'Denegado' : 'No disponibles');
      log('error', texto);
      avisar('error', texto);
    }
  }
  function desactivarSensores(motivo) {
    if (controlador.estado !== 'DESARMADO') controlador.desarmar(motivo);
    gestor.desactivar();
    s.ultimaMuestra = 0; s.filtrado = null; s.crudo = null; s.candidato = 'SIN_DATOS';
    s.sinAlpha = false; s.porGravedad = false; s.ultimaOrientacionReal = 0;
    $('escena').dataset.activo = 'false';
    $('btnSensores').querySelector('span').textContent = 'Activar sensores';
    $('btnCalibrar').disabled = true;
    fuente.indicadorLocal('neutro', 'Apagados');
    fuente.pasoGesto('SIN_DATOS', { detalle: 'Sensores apagados' });
    log('aviso', motivo);
  }

  setInterval(() => {
    s.hz = s.muestrasSeg; s.muestrasSeg = 0;
    if (!gestor.activo || !s.ultimaMuestra) return;
    const perdido = performance.now() - s.ultimaMuestra > C.CONTROL.SIN_SENSOR_MS;
    fuente.indicadorLocal(perdido ? 'mal' : 'bien', perdido ? 'Sin lecturas' : `${s.hz} Hz`);
  }, 1000);
  setInterval(() => {                                     // vigilancia rápida: datos obsoletos o sensor perdido
    if (!controlador.armado || !s.ultimaMuestra) return;
    const edad = performance.now() - s.ultimaMuestra;
    if (edad > C.CONTROL.SIN_SENSOR_MS) {
      controlador.desarmar('Se perdieron los sensores');
      avisar('error', 'Se perdieron las lecturas de los sensores: se desarmó y se pidió DETENER.');
    } else if (edad > CO.MUESTRA_MAX_MS) controlador.actualizar({ candidato: 'INVALIDO', motivo: 'Lecturas atrasadas' }, performance.now());
  }, 100);

  $('btnSensores').addEventListener('click', activarSensores);
  $('btnCalibrar').addEventListener('click', () => {
    const r = orientacion.calibrar(s.filtrado, CO);
    if (!r.ok) { avisar('error', r.motivo); log('aviso', `Calibración: ${r.motivo}`); return; }
    s.calibracion = r.calibracion;
    s.previo = null;
    const k = r.calibracion;
    $('notaCalibracion').textContent = `Neutral guardada (β ${k.beta.toFixed(0)}°, γ ${k.gamma.toFixed(0)}°). Zonas muertas: avance ${CO.ZONA_AVANCE}°, orugas ${CO.ZONA_ORUGAS}°, cabina ${CO.ZONA_CABINA}°.`;
    log('ok', `Posición neutral capturada (α ${k.alpha.toFixed(1)}°, β ${k.beta.toFixed(1)}°, γ ${k.gamma.toFixed(1)}°).`);
  });
  const pedirDetener = (origen) => { controlador.detener(origen); avisar('info', 'DETENER solicitado.'); };
  for (const b of fuente.todos('detener')) b.addEventListener('click', () => pedirDetener('Botón DETENER'));
  document.addEventListener('keydown', (e) => {
    if (raiz.hidden || e.repeat || e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    pedirDetener('Tecla Esc');
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && controlador.estado !== 'DESARMADO') controlador.desarmar('Página oculta'); });

  const d = disponibilidad();
  if (!d.seguro) fuente.indicadorLocal('mal', 'Requiere HTTPS');
  else if (!d.orientacion && !d.movimiento) fuente.indicadorLocal('mal', 'No disponibles');
  else fuente.indicadorLocal('neutro', 'Apagados');
  fuente.pintarCatalogo();
  fuente.pasoGesto('SIN_DATOS', { detalle: 'Activa los sensores' });
  pintarTactiles();
  refrescar();

  return {
    ...fuente,
    fijarWs(nuevo) {
      const antes = comun.ws;
      fuente.fijarWs(nuevo);
      if (antes === 'en_linea' && nuevo !== 'en_linea' && controlador.armado) {
        controlador.fallar('Se perdió el WebSocket');
        avisar('error', 'Se perdió el WebSocket: se desarmó y se pidió DETENER.');
      }
      refrescar();
    },
    fijarSalud(salud) {
      fuente.fijarSalud(salud);
      if (salud.api !== 'disponible' && controlador.armado) controlador.fallar('La API no responde');
      refrescar();
    },
    /** Al salir de la vista: desarma (DETENER si había movimiento) y retira los listeners. */
    alSalir() {
      if (controlador.estado !== 'DESARMADO') controlador.desarmar('Saliste de la vista Sensores');
      if (gestor.activo) desactivarSensores('Sensores desactivados al salir de la vista');
    },
  };
}
