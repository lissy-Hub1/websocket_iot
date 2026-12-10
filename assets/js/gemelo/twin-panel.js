/* Práctica 5.4 · Ventana del gemelo: UN solo visor (un contexto WebGL) para CONTROL, Monitoreo, Gestos, Sensores
   y Voz. Las peticiones siempre van a la API (sin modo simulador); el gemelo solo se mueve con eventos WSS válidos. */
import { crearMovimiento } from './twin-motion.js';
import { crearSincronizador } from './twin-sync.js';

const TEXTO_POSE = {
  inicial: 'Pose inicial · sin sensores',
  estimada: 'Pose estimada · sin sensores',
  desconocida: 'Pose desconocida · espera un evento',
};
const TONO_SALUD = { disponible: 'bien', no_disponible: 'mal', comprobando: 'espera', sin_verificar: 'neutro' };
const TONO_WS = { en_linea: 'bien', conectando: 'espera', reconectando: 'espera', desconectado: 'mal' };
const ABIERTO = 'rigos.gemelo.abierto';

/**
 * @param {{ panel: HTMLElement, lanzador?: HTMLElement, idVehiculo: number,
 *           detenerTodo: (motivo:string) => Promise<void>|void }} o
 */
export function crearGemelo({ panel, lanzador, idVehiculo, detenerTodo }) {
  const $ = (f) => panel.querySelector(`[data-g="${f}"]`);
  const movimiento = crearMovimiento();
  const enviados = new Map();       // id_comando → instante del POST (latencia POST → WSS)
  let latencia = null;              // { ms, comando }
  let ultimaInst = null;
  let visor = null;
  let cargando = null;
  let ultimoPintado = 0;
  let huboConexion = false;

  const sync = crearSincronizador({ movimiento, idVehiculo, alCambiar: pintar });

  /* ---------- pintar ---------- */
  function hace(t) {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    return s < 2 ? 'ahora' : s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
  }
  function pintar(inst = sync.instantanea()) {
    ultimaInst = inst;
    $('pose').textContent = TEXTO_POSE[inst.pose] ?? inst.pose;
    $('pose').dataset.tono = inst.pose === 'desconocida' ? 'espera' : inst.pose === 'estimada' ? 'bien' : 'neutro';
    const u = inst.ultimo;
    const activo = inst.activo?.codigo;
    $('ultimo').textContent = u ? `${u.comando}${u.fuente ? ` · ${u.fuente}` : ''} · ${hace(u.recibido)}` : '—';
    $('activo').textContent = activo ? `En curso: ${activo}` : 'Quieto';
    $('activo').dataset.tono = activo ? 'bien' : 'neutro';
    $('latencia').textContent = latencia ? `${latencia.ms} ms · POST → WSS` : 'esperando un evento';
    $('extras').textContent = [inst.luces && 'Luces encendidas', inst.musica && 'Música activa', inst.ignorados && `${inst.ignorados} eventos ignorados`].filter(Boolean).join(' · ');
    $('nota').textContent = 'El gemelo se mueve con los eventos WSS de la API. Sin sensores, la pose es estimada.';
  }
  function anunciar(texto) { $('anuncio').textContent = texto; }
  function led(nombre, tono, texto) { const el = $(nombre); el.dataset.tono = tono; el.title = texto; }

  /* ---------- visor (Three.js se carga al primer uso) ---------- */
  function cargarVisor() {
    if (visor || cargando) return cargando;
    panel.dataset.estado = 'cargando';
    cargando = import('./twin-model.js')
      .then(({ crearVisor }) => crearVisor({
        contenedor: $('lienzo'),
        movimiento,
        alProgreso: (h, t) => { $('cargaBarra').style.width = `${Math.round((h / t) * 100)}%`; $('cargaTexto').textContent = `Cargando modelo 3D… ${h}/${t} piezas`; },
        alCuadro: ({ fps, fin, codigo }) => {
          if (fin) { pintar(); if (fin === 'limite') anunciar(`${codigo}: llegó al límite de la articulación`); }
          const ahora = performance.now();
          if (ahora - ultimoPintado > 500) { ultimoPintado = ahora; $('fps').textContent = `${fps} FPS`; $('fps').dataset.tono = fps >= 30 ? 'bien' : fps >= 20 ? 'espera' : 'mal'; pintar(); }
        },
      }))
      .then((v) => { visor = v; panel.dataset.estado = 'listo'; return v; })
      .catch((error) => {
        console.error('Gemelo: no se pudo cargar el visor', error);
        panel.dataset.estado = 'error';
        $('cargaTexto').textContent = 'No se pudo cargar el visor 3D (Three.js o el modelo). Revisa tu conexión y recarga.';
        cargando = null;
      });
    return cargando;
  }

  /* ---------- barra ---------- */
  $('detener').addEventListener('click', () => {
    sync.detenerVisual('DETENER del gemelo');     // la animación se detiene ya, haya o no red (9.5)
    anunciar('DETENER');
    detenerTodo('DETENER desde el gemelo');
  });
  $('vista').addEventListener('click', () => visor?.restablecerVista());
  $('pose0').addEventListener('click', () => {
    if (!window.confirm('Esto solo reinicia el dibujo: el vehículo físico NO se mueve. ¿Continuar?')) return;
    visor?.restablecerPose();
    pintar();
  });
  const puedeCompleta = Boolean(panel.requestFullscreen);
  $('completa').addEventListener('click', async () => {
    if (puedeCompleta) {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await panel.requestFullscreen().catch(() => panel.classList.toggle('gemelo--completo'));
    } else panel.classList.toggle('gemelo--completo');   // iPhone: sin Fullscreen API para elementos
    setTimeout(() => visor?.ajustar(), 60);
  });
  document.addEventListener('fullscreenchange', () => {
    const on = document.fullscreenElement === panel;
    $('completa').setAttribute('aria-pressed', String(on));
    setTimeout(() => visor?.ajustar(), 60);
  });
  /* ---------- ventana emergente: botón flotante para abrirla, × para esconderla, se arrastra por la cabecera ---------- */
  const VISTAS = ['control', 'monitoreo', 'gestos', 'sensores', 'voz'];
  let abierto = false;
  let vista = 'control';
  try { abierto = localStorage.getItem(ABIERTO) === '1'; } catch { /* sin almacenamiento */ }
  function aplicarVisibilidad() {
    const operativa = VISTAS.includes(vista);
    panel.hidden = !(abierto && operativa);
    if (lanzador) lanzador.hidden = abierto || !operativa;
    if (!panel.hidden) { cargarVisor(); acomodar(); setTimeout(() => visor?.ajustar(), 30); }
  }
  function abrir(valor, { enfocar = false } = {}) {
    abierto = valor;
    try { localStorage.setItem(ABIERTO, valor ? '1' : '0'); } catch { /* sin almacenamiento */ }
    if (!valor && document.fullscreenElement === panel) document.exitFullscreen().catch(() => {});
    panel.classList.remove('gemelo--completo');
    aplicarVisibilidad();
    if (enfocar) (valor ? $('cerrar') : lanzador)?.focus();
  }
  $('cerrar').addEventListener('click', () => abrir(false, { enfocar: true }));
  lanzador?.addEventListener('click', () => abrir(true, { enfocar: true }));

  // Arrastrar por la cabecera (ratón o dedo). La posición se limita a la ventana.
  let arrastre = null;
  function acomodar() {
    if (!panel.style.left) return;
    const r = panel.getBoundingClientRect();
    panel.style.left = `${Math.min(Math.max(8, r.left), innerWidth - r.width - 8)}px`;
    panel.style.top = `${Math.min(Math.max(8, r.top), innerHeight - r.height - 8)}px`;
  }
  const cabecera = panel.querySelector('.gemelo-cabecera');
  cabecera.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button') || document.fullscreenElement || panel.classList.contains('gemelo--completo')) return;
    const r = panel.getBoundingClientRect();
    arrastre = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    cabecera.setPointerCapture(e.pointerId);
    panel.dataset.arrastrando = 'true';
  });
  cabecera.addEventListener('pointermove', (e) => {
    if (!arrastre || e.pointerId !== arrastre.id) return;
    Object.assign(panel.style, { left: `${e.clientX - arrastre.dx}px`, top: `${e.clientY - arrastre.dy}px`, right: 'auto', bottom: 'auto' });
    acomodar();
  });
  const soltar = () => { arrastre = null; delete panel.dataset.arrastrando; };
  cabecera.addEventListener('pointerup', soltar);
  cabecera.addEventListener('pointercancel', soltar);
  addEventListener('resize', acomodar);
  pintar();

  return {
    sync,

    /** La ventana solo existe en las vistas de operación (CONTROL, Monitoreo, Gestos, Sensores, Voz). */
    fijarVista(nueva) { vista = nueva; aplicarVisibilidad(); },

    /** Se llama al enviar cada movimiento (para medir la latencia POST → evento WSS). */
    alEnviar(comando) { enviados.set(comando.id, performance.now()); },

    /** Evento real del WSS compartido. */
    alEvento(e) {
      if (e?.tipo === 'movimiento' && enviados.has(e.id_comando)) {
        latencia = { ms: Math.round(performance.now() - enviados.get(e.id_comando)), comando: e.comando };
        enviados.delete(e.id_comando);
      }
      const r = sync.alEvento(e);
      if (r.aplicado && e.tipo === 'movimiento') anunciar(`Evento WSS: ${e.comando}`);
    },
    alWs(estado) {
      led('ledWs', TONO_WS[estado] ?? 'neutro', `WSS: ${estado}`);
      if (estado === 'en_linea') huboConexion = true;
      else if (huboConexion) sync.alPerderConexion();   // al arrancar todavía no hay pose que perder
    },
    alSalud({ api, rds }) {
      led('ledApi', TONO_SALUD[api] ?? 'neutro', `API: ${api}`);
      led('ledRds', TONO_SALUD[rds] ?? 'neutro', `RDS: ${rds}`);
    },
    fijarVehiculo(vehiculo) { sync.fijarCatalogo(vehiculo?.comandos ?? []); },
    instantanea: () => ultimaInst,
  };
}
