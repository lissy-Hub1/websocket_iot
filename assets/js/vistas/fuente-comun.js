/* Piezas comunes de las vistas GESTOS (5.1) y SENSORES (5.2): los tres pasos «gesto › solicitud › evento»,
   la barra Catálogo · Armar · DETENER, el catálogo emergente, los indicadores compactos, la consola y el
   ADAPTADOR de comandos que reutiliza el cliente REST de la plataforma (api/vehiculo.js): no se duplican contratos.
   Todo se envía a la API (no hay modo local). Todo texto que viene de la red se pinta con textContent. */
import * as api from '../api/vehiculo.js';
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
const TONO_SALUD = { disponible: ['bien', 'OK'], no_disponible: ['mal', 'Caída'], comprobando: ['espera', '…'], sin_verificar: ['neutro', 'Sin verificar'] };
const TONO_WS = { en_linea: ['bien', 'En línea'], conectando: ['espera', 'Conectando'], reconectando: ['espera', 'Reconectando'], desconectado: ['mal', 'Desconectado'] };

function crear(etiqueta, atributos = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos)) if (v != null) el.setAttribute(k, v);
  for (const h of hijos) if (h != null) el.append(h instanceof Node ? h : String(h));
  return el;
}

/**
 * @param {object} o
 * @param {HTMLElement} o.raiz  sección de la vista
 * @param {string} o.origen  campo `origen` del POST (CV_GESTOS | SENSORES_TELEFONO)
 * @param {Array} o.mapa  MAPA_GESTOS o MAPA_SENSORES ({gesto, comando, alternativas, tipo, como, ...})
 * @param {(gesto:string, mapa:object) => Node|null} o.figura  dibujo del gesto
 * @param {(g:string) => string} o.nombreGesto
 * @param {object} o.tiempos  { PETICION_MS, DETENER_MS }
 */
export function crearFuente({ raiz, origen, mapa, figura, nombreGesto, tiempos, etiquetaLado = (g) => g.mano ?? g.eje }) {
  const $ = (f) => raiz.querySelector(`[data-f="${f}"]`);
  const todos = (f) => raiz.querySelectorAll(`[data-f="${f}"]`);
  const estado = { vehiculo: null, catalogo: null, ws: 'desconectado', api: 'comprobando', eventos: [], correlacion: null, tSolicitud: 0, ultimoEvento: null };

  /* ---------- catálogo real y adaptador REST ---------- */
  function comandoDelCatalogo(g) {
    if (!estado.catalogo) return undefined;
    const nombres = [g.comando, ...(g.alternativas ?? [])].map(normal);
    return estado.catalogo.find((c) => c.activo && nombres.includes(normal(c.nombre))) ?? null;
  }
  /** clave (gesto) → comando REAL del catálogo; si la unidad no lo tiene, el gesto no envía nada. */
  function resolver(clave) {
    const g = mapa.find((m) => m.gesto === clave);
    if (!g) return null;
    const cat = comandoDelCatalogo(g);
    return cat ? { nombre: cat.nombre, tipo: g.tipo, id: cat.id } : null;
  }
  /** Adaptador: nombre de comando → POST /vehiculos/{id}/movimientos con el cliente REST de la plataforma. */
  async function enviar(nombre, { esDetener }) {
    const cmd = estado.catalogo?.find((c) => c.activo && normal(c.nombre) === normal(nombre));
    if (!cmd) throw new Error(`«${nombre}» no está en el catálogo de la unidad`);
    return api.registrarMovimiento(cmd, { origen, timeoutMs: esDetener ? tiempos.DETENER_MS : tiempos.PETICION_MS });
  }
  const puedeEnviar = () => Boolean(estado.catalogo && estado.api === 'disponible' && estado.ws === 'en_linea');
  function motivoNoEnvio() {
    if (!estado.catalogo) return 'No se cargó el catálogo del vehículo.';
    if (estado.api !== 'disponible') return 'La API de AWS no está disponible.';
    if (estado.ws !== 'en_linea') return 'El WebSocket no está en línea.';
    return '';
  }

  /* ---------- consola ---------- */
  function log(tipo, texto) {
    const lista = $('consola');
    lista.append(crear('li', { 'data-tipo': tipo }, crear('time', {}, hora()), crear('span', {}, texto)));
    while (lista.children.length > MAX_CONSOLA) lista.firstElementChild.remove();
    lista.scrollTop = lista.scrollHeight;
  }
  $('limpiar').addEventListener('click', (e) => { e.preventDefault(); $('consola').replaceChildren(); });

  /* ---------- los tres pasos ---------- */
  function paso(nombre, valorF, detalleF, valor, detalle, tono) {
    $(valorF).textContent = valor;
    if (detalle != null) $(detalleF).textContent = detalle;
    $(nombre).dataset.tono = tono;
  }
  let gestoPintado = null;
  /** Paso 1: lo que detecta la cámara o el sensor, en vivo. */
  function pasoGesto(gesto, { detalle = '', tono = 'neutro' } = {}) {
    paso('pasoGesto', 'flujoGesto', 'flujoGestoDet', nombreGesto(gesto), detalle, tono);
    if (gesto === gestoPintado) return;
    gestoPintado = gesto;
    const g = mapa.find((m) => m.gesto === gesto);
    $('pasoGestoFig').replaceChildren((g && figura(g.gesto, g)) ?? '');
  }
  const solicitud = (comando, detalle, tono) => paso('pasoSolicitud', 'flujoComando', 'flujoHttp', comando, detalle, tono);
  function evento(e, { coincide = null } = {}) {
    estado.ultimoEvento = { ...e, recibido: Date.now(), coincide };
    refrescarEvento();
  }
  function refrescarEvento() {
    const e = estado.ultimoEvento;
    if (!e) { paso('pasoEvento', 'flujoWs', 'flujoWsDet', '—', estado.ws === 'en_linea' ? 'Escuchando el WSS…' : 'WSS sin conexión', 'neutro'); return; }
    const g = gestoDeComando(e.comando);
    const tono = g?.tipo === 'detener' ? 'mal' : e.origen && e.origen !== origen ? 'espera' : 'bien';
    const partes = [e.tipo === 'estado_inicial' ? 'estado inicial' : hace(e.recibido)];
    if (e.simulado) partes.push('Simulador: no salió a la red');
    if (e.origen) partes.push(e.origen === origen ? 'origen esta vista' : `origen ${e.origen}`);
    if (e.codigo != null) partes.push(`código ${e.codigo}`);
    if (e.coincide != null) partes.push(`coincide con tu solicitud (${e.coincide} ms)`);
    if (estado.ws !== 'en_linea') partes.push('WSS sin conexión');
    paso('pasoEvento', 'flujoWs', 'flujoWsDet', e.comando ?? e.tipo, partes.join(' · '), tono);
  }
  setInterval(() => { if (!raiz.hidden && estado.ultimoEvento) refrescarEvento(); }, 1000);

  /* ---------- catálogo emergente ---------- */
  const LADOS = { izquierda: 'Mano izquierda', derecha: 'Mano derecha', ambas: 'Ambas manos', beta: 'Inclinar', gamma: 'Inclinar a un lado', alpha: 'Girar', vertical: 'Sacudida', tactil: 'Botón', neutral: 'Paro' };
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
            cat ? crear('span', { class: 'cat' }, `código ${cat.codigo ?? '—'}`)
              : cat === undefined ? crear('span', { class: 'cat', 'data-falta': 'pendiente' }, 'Catálogo sin cargar')
                : crear('span', { class: 'cat', 'data-falta': 'true' }, 'No está en el catálogo'))),
      );
    }));
  }
  function gestoDeComando(nombre) {
    if (!nombre) return null;
    return mapa.find((g) => [g.comando, ...(g.alternativas ?? [])].map(normal).includes(normal(nombre))) ?? null;
  }
  const dialogo = $('dlgCatalogo');
  $('abrirCatalogo').addEventListener('click', () => dialogo.showModal());
  $('cerrarCatalogo').addEventListener('click', () => dialogo.close());
  dialogo.addEventListener('click', (e) => { if (e.target === dialogo) dialogo.close(); });

  /* ---------- correlación: el WSS llega ANTES que el 201 ---------- */
  const coincide = (e, c) => Boolean(c && e && e.tipo === 'movimiento' && e.id_comando === c.id_comando && String(e.timestamp) === String(c.fecha_hora));
  function mostrarCorrelacion(e) {
    const ms = Math.round(e.t - estado.correlacion.t);
    evento(e, { coincide: ms });
    log('evento', `${e.simulado ? 'Simulador (sin red)' : 'WSS'} movimiento · ${e.comando} (código ${e.codigo}) · coincide con tu solicitud (${ms} ms)`);
    estado.correlacion = null;
  }

  /** Bitácora de eventos del controlador. */
  function alEventoControl(e, { refrescar }) {
    switch (e.tipo) {
      case 'estado':
        log(e.estado === 'ERROR' ? 'error' : 'aviso', `Estado → ${e.estado}${e.motivo ? ` (${e.motivo})` : ''}`);
        refrescar();
        break;
      case 'solicitado':
        estado.tSolicitud = performance.now();
        solicitud(e.comando, `POST enviado · ${hora(e.t)}`, e.comando === 'DETENER' ? 'mal' : 'espera');
        log(e.comando === 'DETENER' ? 'detener' : 'info', `Solicitado: ${e.comando}${e.gesto ? ` (${nombreGesto(e.gesto)})` : ''}`);
        break;
      case 'aceptado': {
        const r = e.respuesta ?? {};
        const ms = Math.round(performance.now() - estado.tSolicitud);
        solicitud(r.comando ?? e.comando, r.simulado ? 'Simulador · respuesta local, sin petición HTTP' : `HTTP 201 Creado · ${ms} ms · notificados ${r.notificados ?? '—'}`, 'bien');
        log('ok', r.simulado ? `Simulador: ${r.comando ?? e.comando} aplicado al gemelo (no se envió)` : `HTTP 201: ${r.comando ?? e.comando} registrado (id_comando ${r.id_comando ?? '—'})`);
        estado.correlacion = { id_comando: r.id_comando, fecha_hora: r.fecha_hora, t: estado.tSolicitud };
        const previo = estado.eventos.find((ev) => coincide(ev, estado.correlacion));
        if (previo) mostrarCorrelacion(previo);
        break;
      }
      case 'error': {
        const texto = e.error?.name === 'ApiError' ? mensajeDeError(e.error) : (e.error?.message ?? 'Error');
        solicitud(e.comando, `Error · ${texto}`, 'mal');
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

  /** Estado del controlador: chip y botón Armar/Desarmar. */
  function pintarEstado(snap, { nota } = {}) {
    const chip = $('estado');
    chip.dataset.estado = snap.estado;
    chip.textContent = snap.estado;
    const armado = ['ARMADO', 'ENVIANDO'].includes(snap.estado);
    const b = $('armar');
    b.setAttribute('aria-pressed', String(armado));
    b.querySelector('span').textContent = armado ? 'Desarmar' : (snap.estado === 'ERROR' ? 'Rearmar' : 'Armar');
    $('notaControl').textContent = nota
      ?? (snap.estado === 'ERROR' ? 'Hubo un fallo: se desarmó y se pidió DETENER. Revisa la consola y vuelve a armar.'
        : armado ? 'Armado: cada gesto estable se envía a la API. Esc = DETENER.'
          : !puedeEnviar() ? `No se puede armar: ${motivoNoEnvio()}`
            : 'Desarmado: no se envía nada. Pulsa «Armar» para enviar. Esc = DETENER.');
  }

  function indicadorLocal(tono, texto) {
    $('indLocal').dataset.tono = tono;
    $('indLocalTexto').textContent = texto;
  }
  function mini(nombre, [tono, texto]) {
    const el = raiz.querySelector(`[data-indicador-mini="${nombre}"]`);
    el.dataset.tono = tono;
    el.querySelector('b').textContent = texto;
  }

  return {
    $, estado, log, pasoGesto, pintarCatalogo, pintarEstado, indicadorLocal, alEventoControl,
    resolver, enviar, puedeEnviar, motivoNoEnvio, todos,
    fijarVehiculo(vehiculo) {
      estado.vehiculo = vehiculo;
      estado.catalogo = vehiculo?.comandos ?? null;
      const activos = estado.catalogo?.filter((c) => c.activo).length ?? 0;
      $('vehiculoInfo').textContent = vehiculo ? `${vehiculo.nombre} · ${activos} comandos activos en el catálogo real` : 'Vehículo sin cargar';
      pintarCatalogo();
    },
    fijarSalud({ api: a, rds }) {
      estado.api = a;
      mini('api', TONO_SALUD[a] ?? ['neutro', a]);
      mini('rds', TONO_SALUD[rds] ?? ['neutro', rds]);
    },
    fijarWs(nuevo) {
      estado.ws = nuevo;
      mini('ws', TONO_WS[nuevo] ?? ['neutro', nuevo]);
      refrescarEvento();
    },
    /** Evento del WebSocket compartido de la plataforma. */
    alEvento(e) {
      if (e.tipo === 'movimiento') {
        const ev = { ...e, t: performance.now() };
        estado.eventos = [ev, ...estado.eventos].slice(0, 10);
        if (coincide(ev, estado.correlacion)) { mostrarCorrelacion(ev); return; }
        evento(ev);
        if (!raiz.hidden) log('evento', `${e.simulado ? 'Simulador (sin red)' : 'WSS'} movimiento · ${e.comando} (código ${e.codigo})${e.origen ? ` · origen ${e.origen}` : ''}`);
      } else if (e.tipo === 'estado_inicial' && e.comando) {
        evento(e);
      }
    },
  };
}
