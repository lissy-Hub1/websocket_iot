/* Práctica 5.4 · Panel del gemelo: UN solo visor (un contexto WebGL) que se mueve a la vista activa
   (CONTROL, Gestos, Sensores, Voz). Une la cinemática, la sincronización y el interruptor Simulador/Real.
   - SIMULADOR (predeterminado): intercepta api.registrarMovimiento; no sale ninguna petición de movimiento.
   - REAL: requiere autorización explícita; el gemelo solo se mueve con eventos WSS válidos. */
import { crearMovimiento } from './twin-motion.js';
import { crearSincronizador, MODOS } from './twin-sync.js';

const TEXTO_POSE = {
  simulada: 'Pose simulada',
  estimada: 'Pose estimada · sin sensores',
  desconocida: 'Pose desconocida · espera un evento',
};
const TONO_SALUD = { disponible: 'bien', no_disponible: 'mal', comprobando: 'espera', sin_verificar: 'neutro' };
const TONO_WS = { en_linea: 'bien', conectando: 'espera', reconectando: 'espera', desconectado: 'mal' };
const PLEGADO = 'rigos.gemelo.plegado';

/**
 * @param {{ panel: HTMLElement, idVehiculo: number, alEventoSimulado: (e:object) => void,
 *           detenerTodo: (motivo:string) => Promise<void>|void, alCambiarModo?: (modo:string) => void,
 *           avisar?: (tipo:string, texto:string) => void }} o
 */
export function crearGemelo({ panel, idVehiculo, alEventoSimulado, detenerTodo, alCambiarModo = () => {}, avisar = () => {} }) {
  const $ = (f) => panel.querySelector(`[data-g="${f}"]`);
  const movimiento = crearMovimiento();
  const enviados = new Map();       // id_comando → instante del POST (latencia POST → WSS en REAL)
  let latencia = null;              // { ms, comando }
  let ultimaInst = null;
  let visor = null;
  let cargando = null;
  let ultimoPintado = 0;
  let cambiando = false;

  const sync = crearSincronizador({ movimiento, idVehiculo, alCambiar: pintar });

  /* ---------- pintar ---------- */
  function hace(t) {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    return s < 2 ? 'ahora' : s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
  }
  function pintar(inst = sync.instantanea()) {
    ultimaInst = inst;
    const real = inst.modo === MODOS.REAL;
    panel.dataset.modo = inst.modo;
    document.documentElement.dataset.gemeloModo = inst.modo;
    $('modoSim').setAttribute('aria-pressed', String(!real));
    $('modoReal').setAttribute('aria-pressed', String(real));
    $('pose').textContent = TEXTO_POSE[inst.pose] ?? inst.pose;
    $('pose').dataset.tono = inst.pose === 'desconocida' ? 'espera' : inst.pose === 'estimada' ? 'bien' : 'neutro';
    const u = inst.ultimo;
    const activo = inst.activo?.codigo;
    $('ultimo').textContent = u ? `${u.comando}${u.fuente ? ` · ${u.fuente}` : ''} · ${hace(u.recibido)}` : '—';
    $('activo').textContent = activo ? `En curso: ${activo}` : 'Quieto';
    $('activo').dataset.tono = activo ? 'bien' : 'neutro';
    $('latencia').textContent = !real ? 'local (sin red)' : latencia ? `${latencia.ms} ms · POST → WSS` : 'esperando un evento';
    $('extras').textContent = [inst.luces && 'Luces encendidas', inst.musica && 'Música activa', inst.ignorados && `${inst.ignorados} eventos ignorados`].filter(Boolean).join(' · ');
    $('nota').textContent = real
      ? 'REAL: el gemelo se mueve solo con eventos WSS de la API. Sin sensores, la pose es estimada.'
      : 'SIMULADOR: tus mandos mueven solo el gemelo; no se envía nada al vehículo físico.';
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

  /* ---------- modalidad ---------- */
  async function cambiarModo(nuevo) {
    if (cambiando || nuevo === sync.modo) return;
    cambiando = true;
    try {
      // STOP al cambiar (8.1): se detiene en la modalidad que se deja (en REAL sale un DETENER real).
      sync.detenerVisual('cambio de modalidad');
      await detenerTodo(`Cambio a ${nuevo === MODOS.REAL ? 'Real' : 'Simulador'}`);
      sync.cambiarModo(nuevo);
      enviados.clear();
      latencia = null;
      alCambiarModo(nuevo);
      anunciar(nuevo === MODOS.REAL ? 'Modo Real activado: el vehículo físico recibirá tus órdenes.' : 'Modo Simulador: no se envía nada al vehículo.');
      avisar('info', nuevo === MODOS.REAL ? 'Modo REAL: las órdenes van al vehículo físico.' : 'Modo SIMULADOR: las órdenes solo mueven el gemelo.');
    } finally { cambiando = false; }
  }

  $('modoSim').addEventListener('click', () => cambiarModo(MODOS.SIMULADOR));
  $('modoReal').addEventListener('click', () => {
    if (sync.modo === MODOS.REAL) return;
    const dlg = $('dlgReal');
    $('confirmaReal').checked = false;
    $('aceptarReal').disabled = true;
    dlg.showModal();
  });
  $('confirmaReal').addEventListener('change', (e) => { $('aceptarReal').disabled = !e.target.checked; });
  $('aceptarReal').addEventListener('click', () => { $('dlgReal').close(); cambiarModo(MODOS.REAL); });
  $('cancelarReal').addEventListener('click', () => $('dlgReal').close());

  /* ---------- barra ---------- */
  $('detener').addEventListener('click', () => {
    sync.detenerVisual('DETENER del gemelo');     // la animación se detiene ya, haya o no red (9.5)
    anunciar('DETENER');
    detenerTodo('DETENER desde el gemelo');
  });
  $('vista').addEventListener('click', () => visor?.restablecerVista());
  $('pose0').addEventListener('click', () => {
    if (sync.modo === MODOS.REAL && !window.confirm('Esto solo reinicia el dibujo: el vehículo físico NO se mueve. ¿Continuar?')) return;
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
  function plegar(valor) {
    panel.dataset.plegado = String(valor);
    $('plegar').setAttribute('aria-expanded', String(!valor));
    $('plegar').setAttribute('aria-label', valor ? 'Mostrar el gemelo 3D' : 'Ocultar el gemelo 3D');
    try { localStorage.setItem(PLEGADO, valor ? '1' : '0'); } catch { /* sin almacenamiento */ }
    if (!valor) { cargarVisor(); setTimeout(() => visor?.ajustar(), 60); }
  }
  $('plegar').addEventListener('click', () => plegar(panel.dataset.plegado !== 'true'));
  let plegadoInicial = false;
  try { plegadoInicial = localStorage.getItem(PLEGADO) === '1'; } catch { /* sin almacenamiento */ }
  plegar(plegadoInicial);
  pintar();

  return {
    get modo() { return sync.modo; },
    sync,

    /** Mueve el panel a la ranura de la vista activa y carga el visor si está a la vista. */
    montar(ranura) {
      if (!ranura) return;
      if (panel.parentElement !== ranura) ranura.append(panel);
      if (panel.dataset.plegado !== 'true') cargarVisor();
      setTimeout(() => visor?.ajustar(), 0);
    },

    /** Interceptor de api.registrarMovimiento. En SIMULADOR responde localmente (sin red); en REAL deja pasar. */
    interceptar(comando, { origen }) {
      if (sync.modo === MODOS.REAL) { enviados.set(comando.id, performance.now()); return undefined; }
      const fecha = new Date().toISOString();
      sync.comandoLocal(comando.nombre, { fuente: origen });
      const respuesta = {
        id_vehiculo: idVehiculo, id_comando: comando.id, comando: comando.nombre, codigo: comando.codigo,
        origen, fecha_hora: fecha, notificados: 0, simulado: true,
      };
      // «Evento» local para cerrar el ciclo de la interfaz; NO va a MONITOREO (solo muestra lo persistido).
      setTimeout(() => alEventoSimulado({ tipo: 'movimiento', ...respuesta, timestamp: fecha }), 0);
      return Promise.resolve(respuesta);
    },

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
      if (estado !== 'en_linea') sync.alPerderConexion();
    },
    alSalud({ api, rds }) {
      led('ledApi', TONO_SALUD[api] ?? 'neutro', `API: ${api}`);
      led('ledRds', TONO_SALUD[rds] ?? 'neutro', `RDS: ${rds}`);
    },
    fijarVehiculo(vehiculo) { sync.fijarCatalogo(vehiculo?.comandos ?? []); },
    instantanea: () => ultimaInst,
  };
}
