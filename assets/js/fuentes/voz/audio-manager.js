/* Gestor de audio (práctica 5.3). Única pieza que toca el micrófono:
   - getUserMedia({audio:true}) desde un clic; MediaRecorder con un MIME comprobado por isTypeSupported.
   - Acumula los fragmentos, se detiene solo a los MAX_SEGUNDOS y libera las pistas (se apaga el indicador del micro).
   - Expone el nivel de audio (AnalyserNode) para dibujar la onda.
   - Al terminar convierte la grabación a WAV PCM mono 16 kHz (formato que aceptan Gemini y Whisper), porque el
     MIME real del navegador (webm/opus en Chrome, mp4 en Safari) no lo aceptan todos los proveedores.
   No guarda nada: el audio solo vive en memoria hasta enviarse. */

export class ErrorAudio extends Error {}

const MENSAJES = {
  NotAllowedError: 'Permiso de micrófono denegado. Actívalo en el candado de la barra de direcciones o usa el texto de prueba.',
  NotFoundError: 'No se encontró ningún micrófono. Usa el texto de prueba.',
  NotReadableError: 'El micrófono está ocupado por otra aplicación.',
  SecurityError: 'El navegador bloqueó el micrófono (se necesita HTTPS).',
};
const CANDIDATOS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];

export function microfonoDisponible() {
  return Boolean(globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);
}

/** Primer MIME que el navegador puede grabar (o '' para el predeterminado). */
export function mimeCompatible() {
  return CANDIDATOS.find((t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) ?? '';
}

/** Convierte un AudioBuffer a WAV PCM 16 bits mono a la tasa pedida (re-muestreo lineal). Función pura. */
export function aWav(canales, tasaOrigen, tasaDestino) {
  const n = canales[0].length;
  const mono = new Float32Array(n);
  for (const c of canales) for (let i = 0; i < n; i++) mono[i] += c[i] / canales.length;
  const largo = Math.max(1, Math.floor((n * tasaDestino) / tasaOrigen));
  const muestras = new Int16Array(largo);
  for (let i = 0; i < largo; i++) {
    const x = (i * tasaOrigen) / tasaDestino; const a = Math.floor(x); const b = Math.min(a + 1, n - 1);
    const v = mono[a] + (mono[b] - mono[a]) * (x - a);
    muestras[i] = Math.max(-1, Math.min(1, v)) * 0x7fff;
  }
  const buffer = new ArrayBuffer(44 + muestras.byteLength);
  const d = new DataView(buffer);
  const texto = (o, s) => [...s].forEach((ch, i) => d.setUint8(o + i, ch.charCodeAt(0)));
  texto(0, 'RIFF'); d.setUint32(4, 36 + muestras.byteLength, true); texto(8, 'WAVE');
  texto(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, tasaDestino, true); d.setUint32(28, tasaDestino * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  texto(36, 'data'); d.setUint32(40, muestras.byteLength, true);
  new Int16Array(buffer, 44).set(muestras);
  return new Uint8Array(buffer);
}

/** Nivel RMS (0–1) de un arreglo de muestras de tiempo (Uint8 centrado en 128). Función pura. */
export function nivelRms(datos) {
  let suma = 0;
  for (const v of datos) { const x = (v - 128) / 128; suma += x * x; }
  return Math.sqrt(suma / Math.max(1, datos.length));
}

/**
 * @param {{maxSegundos:number, tasaWav:number, alNivel?:(datos:Uint8Array)=>void, alFin?:(motivo:string)=>void}} o
 */
export function crearGestorAudio({ maxSegundos, tasaWav, alNivel = () => {}, alFin = () => {} }) {
  let stream = null; let grabador = null; let contexto = null; let analizador = null;
  let trozos = []; let temporizador = null; let animacion = null; let inicio = 0; let picoNivel = 0;
  let resolverFin = null;

  function liberar() {
    clearTimeout(temporizador); cancelAnimationFrame(animacion);
    stream?.getTracks().forEach((p) => p.stop());            // libera el micrófono
    contexto?.close().catch(() => {});
    stream = null; contexto = null; analizador = null;
  }

  function dibujar() {
    if (!analizador) return;
    const datos = new Uint8Array(analizador.fftSize);
    analizador.getByteTimeDomainData(datos);
    picoNivel = Math.max(picoNivel, nivelRms(datos));
    alNivel(datos);
    animacion = requestAnimationFrame(dibujar);
  }

  return {
    get grabando() { return grabador?.state === 'recording'; },
    get segundos() { return grabador ? (performance.now() - inicio) / 1000 : 0; },

    /** Pide el micrófono y empieza a grabar (debe llamarse desde un clic). */
    async iniciar() {
      if (!microfonoDisponible()) throw new ErrorAudio('Este navegador o contexto no permite grabar audio (se necesita HTTPS). Usa el texto de prueba.');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      } catch (e) {
        throw new ErrorAudio(MENSAJES[e.name] ?? `No se pudo abrir el micrófono (${e.name}).`);
      }
      const mime = mimeCompatible();
      grabador = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      trozos = []; picoNivel = 0;
      grabador.ondataavailable = (e) => { if (e.data?.size) trozos.push(e.data); };
      const terminado = new Promise((r) => { resolverFin = r; });
      grabador.onstop = () => resolverFin?.();
      contexto = new AudioContext();
      analizador = contexto.createAnalyser();
      analizador.fftSize = 1024;
      contexto.createMediaStreamSource(stream).connect(analizador);
      grabador.start(250);
      inicio = performance.now();
      temporizador = setTimeout(() => { if (grabador?.state === 'recording') { grabador.stop(); alFin('limite'); } }, maxSegundos * 1000);
      dibujar();
      this._terminado = terminado;
      return { mime: grabador.mimeType || mime || 'predeterminado' };
    },

    /** Detiene y devuelve { wav: Uint8Array, segundos, mime, pico } listo para enviar. */
    async finalizar() {
      if (!grabador) throw new ErrorAudio('No hay grabación en curso.');
      const segundos = Math.min(maxSegundos, (performance.now() - inicio) / 1000);
      if (grabador.state === 'recording') grabador.stop();
      await this._terminado;
      const mime = grabador.mimeType;
      const pico = picoNivel;
      grabador = null;
      liberar();
      const blob = new Blob(trozos, { type: mime });
      trozos = [];
      if (!blob.size) throw new ErrorAudio('La grabación quedó vacía.');
      const decodificador = new AudioContext();
      try {
        const buf = await decodificador.decodeAudioData(await blob.arrayBuffer());
        const canales = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
        return { wav: aWav(canales, buf.sampleRate, tasaWav), segundos, mime, pico };
      } catch {
        throw new ErrorAudio('No se pudo procesar el audio grabado.');
      } finally {
        decodificador.close().catch(() => {});
      }
    },

    /** Cancela sin enviar nada y libera el micrófono. */
    cancelar() {
      if (grabador?.state === 'recording') { grabador.onstop = null; grabador.stop(); }
      grabador = null; trozos = [];
      liberar();
    },
  };
}
