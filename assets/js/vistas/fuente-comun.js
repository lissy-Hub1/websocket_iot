/* Piezas comunes de las vistas GESTOS (5.1) y SENSORES (5.2): panel de control seguro, consola, flujo
   «gesto › solicitud › evento», panel «En ejecución» (solo lo que llega por WSS), catálogo y el ADAPTADOR de
   comandos que reutiliza el cliente REST de la plataforma (api/vehiculo.js): no se duplican contratos.
   Todo texto que viene de la red se pinta con textContent. */
import * as api from '../api/vehiculo.js';
import { CONFIG } from '../config.js';
import { mensajeDeError } from '../utilidades/errores.js';
import { avisar } from '../ui/avisos.js';

export const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim().replace(/[\s-]+/g, '_');
const MAX_CONSOLA = 80;

export const hora = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.toLocaleTimeString('es-MX', { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};
const hace = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.floor(s / 60)} min`;
};

function crear(etiqueta, atributos = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos)) if (v != null) el.setAttribute(k, v);
  for (const h of hijos) if (h != null) el.append(h instanceof Node ? h : String(h));
  return el;
}

/**
 * Crea la parte común de una vista de fuente alternativa.
 * @param {object} o
 * @param {HTMLElement} o.raiz  sección de la vista
 * @param {string} o.origen  campo `origen` del POST (CV_GESTOS | SENSORES_TELEFONO)
 * @param {Array} o.mapa  MAPA_GESTOS o MAPA_SENSORES ({gesto, comando, alternativas, tipo, como, ...})
 * @param {(gesto:string, mapa:object) => Node|null} o.figura  dibujo del gesto para catálogo y «En ejecución»
 * @param {(g:string) => string} o.nombreGesto
 * @param {object} o.tiempos  { PETICION_MS, DETENER_MS }
 */
export function crearFuente({ raiz, origen, mapa, figura, nombreGesto, tiempos, etiquetaLado = (g) => g.mano ?? g.eje }) {
  const $ = (f) => raiz.querySelector(`[data-f="${f}"]`);
  const todos = (f) => raiz.querySelectorAll(`[data-f="${f}"]`);
  const estado = {
    vehiculo: null, catalogo: null, ws: 'desconectado', api: 'comprobando', sesion: true,
    eventos: [], correlacion: null, tSolicitud: 0, enEjecucion: null,
  };

  /* ---------- catálogo real y adaptador REST ---------- */
  function comandoDelCatalogo(g) {
    if (!estado.catalogo) return undefined;
    const nombres = [g.comando, ...(g.alternativas ?? [])].map(normal);
    return estado.catalogo.find((c) => c.activo && nombres.includes(normal(c.nombre))) ?? null;
  }
  /** clave (gesto) → comando para el controlador. En REAL solo si existe en el catálogo; en LOCAL se simula. */
  function resolverCon(controlador) {
    return (clave) => {
      const g = mapa.find((m) => m.gesto === clave);
      if (!g) return null;
      const cat = comandoDelCatalogo(g);
      if (cat) return { nombre: cat.nombre, tipo: g.tipo, id: cat.id };
      return controlador()?.modo === 'LOCAL' ? { nombre: g.comando, tipo: g.tipo, simulado: true } : null;
    };
  }
  /** Adaptador: nombre de comando → POST /vehiculos/{id}/movimientos con el cliente REST de la plataforma. */
  async function enviar(nombre, { esDetener }) {
    const cmd = estado.catalogo?.find((c) => c.activo && normal(c.nombre) === normal(nombre));
    if (!cmd) throw new Error(`«${nombre}» no está en el catálogo de la unidad`);
    return api.registrarMovimiento(cmd, { origen, timeoutMs: esDetener ? tiempos.DETENER_MS : tiempos.PETICION_MS });
  }

  const puedeReal = () => Boolean(estado.sesion && estado.catalogo && estado.api === 'disponible' && estado.ws === 'en_linea');
  function motivoNoReal() {
    if (!estado.catalogo) return 'No se cargó el catálogo del vehículo.';
    if (estado.api !== 'disponible') return 'La API de AWS no está disponible.';
    if (estado.ws !== 'en_linea') return 'El WebSocket no está en línea.';
    return '';
  }

  /* ---------- consola y flujo ---------- */
  function log(tipo, texto) {
    const lista = $('consola');
    lista.append(crear('li', { 'data-tipo': tipo }, crear('time', {}, hora()), crear('span', {}, texto)));
    while (lista.children.length > MAX_CONSOLA) lista.firstElementChild.remove();
    lista.scrollTop = lista.scrollHeight;
  }
  function flujo(campo, texto, tono = '') {
    const dd = $(`flujo${campo}`);
    dd.textContent = texto;
    if (tono) dd.dataset.tono = tono; else delete dd.dataset.tono;
  }
  $('limpiar').addEventListener('click', () => $('consola').replaceChildren());

  /* ---------- catálogo en tarjetas ---------- */
  const LADOS = { izquierda: 'Mano izquierda', derecha: 'Mano derecha', ambas: 'Ambas manos', beta: 'Inclinación', gamma: 'Inclinación lateral', alpha: 'Rotación', vertical: 'Sacudida', tactil: 'Botón táctil', neutral: 'Paro' };
  function pintarCatalogo() {
    $('catalogo').replaceChildren(...mapa.map((g) => {
      const cat = comandoDelCatalogo(g);
      const lado = etiquetaLado(g);
      return crear('li', { class: 'gesto', 'data-gesto': g.gesto, 'data-lado': lado },
        crear('div', { class: 'gesto-figura' }, figura(g.gesto, g)),
        crear('div', { class: 'gesto-info' },
          crear('span', { class: 'mano-chip', 'data-lado': lado }, LADOS[lado] ?? lado),
          crear('span', { class: 'gesto-nombre' }, nombreGesto(g.gesto)),
          crear('span', { class: 'gesto-como' }, g.como),
          crear('span', { class: 'gesto-cmd' },
            crear('span', { class: 'cmd' }, cat?.nombre ?? g.comando),
            cat ? crear('span', { class: 'cat' }, `id ${cat.id} · código ${cat.codigo ?? '—'}`)
              : cat === undefined ? crear('span', { class: 'cat', 'data-falta': 'pendiente' }, 'Catálogo sin cargar')
                : crear('span', { class: 'cat', 'data-falta': 'true' }, 'No está en el catálogo'))),
      );
    }));
    if (estado.enEjecucion?.gesto && !estado.enEjecucion.detenido) marcarEjecucion(estado.enEjecucion.gesto);
  }
  function resaltar(gesto) {
    for (const li of $('catalogo').children) li.dataset.activo = String(li.dataset.gesto === gesto);
  }
  function marcarEjecucion(gesto) {
    for (const li of $('catalogo').children) li.dataset.ejecutando = String(li.dataset.gesto === gesto);
  }

  /* ---------- panel «En ejecución» (verdad del WSS) ---------- */
  function gestoDeComando(nombre) {
    if (!nombre) return null;
    return mapa.find((g) => [g.comando, ...(g.alternativas ?? [])].map(normal).includes(normal(nombre))) ?? null;
  }
  function registrarEjecucion(e, { inicial = false } = {}) {
    const g = gestoDeComando(e.comando);
    const detenido = g?.tipo === 'detener';
    estado.enEjecucion = { comando: e.comando, codigo: e.codigo, origen: e.origen, recibido: Date.now(), gesto: g?.gesto ?? null, pulso: g?.tipo === 'pulso', inicial, detenido };
    const tono = detenido ? 'detenido' : g?.tipo === 'pulso' ? 'pulso' : e.origen && e.origen !== origen ? 'externo' : 'activo';
    const caja = $('envivo');
    caja.dataset.tono = tono;
    $('envivoComando').textContent = detenido ? 'DETENIDO' : (e.comando ?? '—');
    $('envivoFigura').replaceChildren((g && figura(g.gesto, g)) ?? crear('span', { class: 'envivo-sin' }, '•'));
    caja.classList.remove('pulso'); void caja.offsetWidth; caja.classList.add('pulso');
    marcarEjecucion(detenido ? null : g?.gesto);
    refrescarDetalle();
  }
  function refrescarDetalle() {
    const x = estado.enEjecucion;
    if (!x) { $('envivoDetalle').textContent = estado.ws === 'en_linea' ? 'Escuchando el WSS…' : 'Esperando conexión con el WSS'; return; }
    const partes = [x.inicial ? 'estado inicial' : hace(x.recibido)];
    if (x.origen) partes.push(x.origen === origen ? 'origen esta vista' : `origen ${x.origen}`);
    if (x.codigo != null) partes.push(`código ${x.codigo}`);
    if (estado.ws !== 'en_linea') partes.push('WSS sin conexión: puede estar desactualizado');
    $('envivoDetalle').textContent = partes.join(' · ');
  }
  setInterval(() => { if (!raiz.hidden) refrescarDetalle(); }, 1000);

  /* ---------- correlación: el WSS llega ANTES que el 201 ---------- */
  const coincide = (e, c) => Boolean(c && e && e.tipo === 'movimiento' && e.id_comando === c.id_comando && String(e.timestamp) === String(c.fecha_hora));
  function mostrarCorrelacion(e) {
    const ms = Math.round(e.t - estado.correlacion.t);
    const texto = `movimiento · ${e.comando} (código ${e.codigo}) · ${hora()} · coincide con tu solicitud (${ms} ms desde la solicitud)`;
    flujo('Ws', texto, 'bien');
    log('evento', `WSS ${texto}`);
    estado.correlacion = null;
  }

  /** Bitácora de eventos del controlador (solicitado, aceptado, error…). */
  function alEventoControl(e, { refrescar }) {
    switch (e.tipo) {
      case 'estado':
        log(e.estado === 'ERROR' ? 'error' : 'aviso', `Estado → ${e.estado}${e.motivo ? ` (${e.motivo})` : ''}`);
        refrescar();
        break;
      case 'modo':
        log('aviso', `Modo → ${e.modo === 'LOCAL' ? 'local (simulación)' : 'envío real'}`);
        refrescar();
        break;
      case 'solicitado':
        estado.tSolicitud = performance.now();
        if (e.gesto && !['DETENER', 'CAMBIO', 'DESARME'].includes(e.gesto)) flujo('Gesto', `${nombreGesto(e.gesto)} · ${hora(e.t)}`);
        flujo('Comando', `${e.comando} · ${hora(e.t)}`, e.comando === 'DETENER' ? 'mal' : 'espera');
        log(e.comando === 'DETENER' ? 'detener' : 'info', `Solicitado: ${e.comando}${e.gesto ? ` (${nombreGesto(e.gesto)})` : ''}`);
        break;
      case 'simulado':
        flujo('Http', 'Simulado · modo local (no se envió)', 'espera');
        break;
      case 'aceptado': {
        const r = e.respuesta ?? {};
        const ms = Math.round(performance.now() - estado.tSolicitud);
        flujo('Http', `201 Creado · ${r.comando ?? e.comando} (código ${r.codigo ?? '—'}) · ${ms} ms · notificados ${r.notificados ?? '—'}`, 'bien');
        log('ok', `HTTP 201: ${r.comando ?? e.comando} registrado (id_comando ${r.id_comando ?? '—'})`);
        estado.correlacion = { id_comando: r.id_comando, fecha_hora: r.fecha_hora, t: estado.tSolicitud };
        const previo = estado.eventos.find((ev) => coincide(ev, estado.correlacion));
        if (previo) mostrarCorrelacion(previo);
        break;
      }
      case 'error': {
        const texto = e.error?.name === 'ApiError' ? mensajeDeError(e.error) : (e.error?.message ?? 'Error');
        flujo('Http', `Error · ${texto}`, 'mal');
        log('error', `Falló ${e.comando}: ${texto}`);
        avisar('error', `No se pudo enviar ${e.comando}: ${texto}`);
        break;
      }
      case 'ignorado': log('aviso', `${e.comando}: ${e.motivo}`); break;
      case 'detener': log('detener', `DETENER: ${e.motivo}`); break;
      case 'sin_comando': log('aviso', `«${nombreGesto(e.gesto)}» no tiene comando en el catálogo de la unidad.`); break;
      default: break;
    }
  }

  /** Estado del controlador en la cabecera, el HUD y los radios de modo. */
  function pintarEstado(snap) {
    for (const el of [$('estado'), $('hudEstado')]) {
      el.dataset.estado = snap.estado;
      el.textContent = snap.estado === 'LOCAL' ? 'LOCAL (simulación)' : snap.estado;
    }
    $('hudEstado').textContent = snap.estado;
    $('modoLocal').checked = snap.modo === 'LOCAL';
    $('modoReal').checked = snap.modo === 'REAL';
  }

  function indicadorLocal(tono, texto) {
    const ind = $('indLocal');
    ind.dataset.tono = tono;
    $('indLocalTexto').textContent = texto;
  }

  return {
    $, estado, log, flujo, resaltar, pintarCatalogo, pintarEstado, indicadorLocal, alEventoControl,
    resolverCon, enviar, puedeReal, motivoNoReal, todos,

    /** Datos del vehículo de la plataforma (se llama cuando main.js lo carga). */
    fijarVehiculo(vehiculo) {
      estado.vehiculo = vehiculo;
      estado.catalogo = vehiculo?.comandos ?? null;
      const activos = estado.catalogo?.filter((c) => c.activo).length ?? 0;
      $('vehiculoInfo').textContent = vehiculo ? `${vehiculo.nombre} · ${activos} comandos` : 'Vehículo sin cargar';
      pintarCatalogo();
    },
    fijarSalud({ api: estadoApi }) { estado.api = estadoApi; },
    fijarWs(nuevo) {
      estado.ws = nuevo;
      const tonos = { en_linea: ['bien', 'En línea'], conectando: ['espera', 'Conectando…'], reconectando: ['espera', 'Reconectando…'], desconectado: ['mal', 'Desconectado'] };
      const [tono, texto] = tonos[nuevo] ?? ['neutro', nuevo];
      for (const f of ['hudWs', 'envivoWs']) for (const el of todos(f)) el.dataset.tono = tono;
      $('hudWsTexto').textContent = texto;
      $('envivoWsTexto').textContent = `WSS ${texto.toLowerCase()}`;
      refrescarDetalle();
    },
    /** Evento del WebSocket compartido de la plataforma. */
    alEvento(e) {
      if (e.tipo === 'movimiento' || (e.tipo === 'estado_inicial' && e.comando)) registrarEjecucion(e, { inicial: e.tipo === 'estado_inicial' });
      if (e.tipo === 'movimiento') {
        const ev = { ...e, t: performance.now() };
        estado.eventos = [ev, ...estado.eventos].slice(0, 10);
        if (coincide(ev, estado.correlacion)) { mostrarCorrelacion(ev); return; }
      }
      if (raiz.hidden && e.tipo !== 'movimiento') return;
      let texto = `${e.tipo}${e.comando ? ` · ${e.comando}` : ''}${e.codigo != null ? ` (código ${e.codigo})` : ''} · ${hora()}`;
      let tono = 'bien';
      if (e.tipo === 'movimiento' && e.origen && e.origen !== origen) { texto += ` · origen ${e.origen}`; tono = 'espera'; }
      flujo('Ws', texto, tono);
      if (!raiz.hidden) log('evento', `WSS ${texto}`);
    },
    detalleRefrescar: refrescarDetalle,
    origenPropio: origen,
    origenPlataforma: CONFIG.ORIGEN,
  };
}
