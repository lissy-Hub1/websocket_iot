/* Controlador de comandos de las fuentes alternativas (5.1 gestos y 5.2 sensores). Sin DOM y sin red:
   recibe el CANDIDATO de cada muestra (fotograma o lectura de sensor), aplica el filtro temporal, arbitra y
   decide CUÁNDO pedir un comando. El envío real lo hace un adaptador inyectado (`enviar`), que reutiliza el
   cliente REST de la plataforma (api/vehiculo.js): no se duplican contratos.

   Estados: DESARMADO · LOCAL (simulación, no envía) · ARMADO (envía a la API) · ENVIANDO · ERROR.
   Reglas de seguridad:
   - Inicia DESARMADO y en modo local. Para enviar hay que armar en modo real de forma explícita.
   - Un candidato se envía solo si se mantiene ESTABLE_MS (250 ms) y solo en la TRANSICIÓN (nunca por muestra).
   - DETENER tiene prioridad: los candidatos de paro o el botón lo piden de inmediato y anulan lo pendiente.
   - Datos inválidos, ambigüedad o conflicto durante PERDIDA_MS (200 ms) con un movimiento activo → DETENER.
   - Un solo movimiento activo: cambiar de dirección manda DETENER y luego el nuevo comando.
   - Si un envío falla: ERROR, se intenta DETENER y hay que rearmar a mano. Respuestas tardías se ignoran.
   - Un evento WSS o un 201 NO es ejecución física: aquí solo se habla de «solicitado» y «aceptado». */

export const ESTADOS = Object.freeze({ DESARMADO: 'DESARMADO', LOCAL: 'LOCAL', ARMADO: 'ARMADO', ENVIANDO: 'ENVIANDO', ERROR: 'ERROR' });
const INSEGUROS_BASE = ['SIN_MANOS', 'AMBIGUO', 'CONFLICTO', 'INVALIDO', 'SIN_DATOS'];

/**
 * @param {object} o
 * @param {{ESTABLE_MS:number, PERDIDA_MS:number}} o.cfg
 * @param {(clave:string) => ({nombre:string, tipo:'movimiento'|'pulso'|'detener'}|null)} o.resolver  clave → comando del catálogo
 * @param {(nombre:string, info:{esDetener:boolean, seq:number}) => Promise<any>} [o.enviar]  adaptador REST (modo real)
 * @param {(evento:object) => void} [o.alEvento]  bitácora: solicitado, aceptado, simulado, error, ignorado, estado
 * @param {string} [o.claveDetener]  clave que `resolver` traduce al comando DETENER del catálogo
 * @param {string[]} [o.candidatosParo]  candidatos que piden DETENER inmediato (p. ej. ambos puños)
 * @param {string[]} [o.inseguros]  candidatos que cuentan como pérdida de datos / ambigüedad
 */
export function crearControlador({
  cfg, resolver, enviar = async () => {}, alEvento = () => {},
  claveDetener = 'DETENER', candidatosParo = [], inseguros = INSEGUROS_BASE,
}) {
  const PARO = new Set(candidatosParo);
  const INSEGUROS = new Set(inseguros);
  let estado = ESTADOS.DESARMADO;
  let modo = 'LOCAL';            // 'LOCAL' | 'REAL'
  let activo = null;             // comando de MOVIMIENTO activo (nombre) o null
  let ultimoGesto = null;        // último candidato ya disparado (para no repetir pulsos)
  let pendiente = { intento: null, desde: 0 };
  let enVuelo = 0;               // peticiones en curso (no DETENER)
  let seq = 0;                   // invalida respuestas tardías
  let temporizadorPulso = null;  // DETENER programado tras un pulso temporizado (sacudida)

  const emitir = (e) => alEvento({ ...e, estado, modo, activo, t: Date.now() });
  const cambiarEstado = (nuevo, motivo) => { if (estado !== nuevo) { estado = nuevo; emitir({ tipo: 'estado', motivo }); } };
  const armado = () => estado === ESTADOS.LOCAL || estado === ESTADOS.ARMADO || estado === ESTADOS.ENVIANDO;
  let finPulso = null;           // resuelve la espera de pulsoCompleto si el pulso se cancela antes de tiempo
  const cancelarPulso = () => {
    clearTimeout(temporizadorPulso); temporizadorPulso = null;
    const fin = finPulso; finPulso = null; fin?.();
  };

  async function solicitar(nombre, { esDetener = false, gesto = null } = {}) {
    const mio = esDetener ? ++seq : seq;
    emitir({ tipo: 'solicitado', comando: nombre, gesto });
    if (modo === 'LOCAL') { emitir({ tipo: 'simulado', comando: nombre, gesto }); return true; }
    if (!esDetener) { enVuelo++; cambiarEstado(ESTADOS.ENVIANDO); }
    try {
      const respuesta = await enviar(nombre, { esDetener, seq: mio });
      if (mio !== seq && !esDetener) { emitir({ tipo: 'ignorado', comando: nombre, motivo: 'Respuesta tardía tras DETENER' }); return false; }
      emitir({ tipo: 'aceptado', comando: nombre, respuesta });
      return true;
    } catch (error) {
      emitir({ tipo: 'error', comando: nombre, error });
      if (!esDetener && mio === seq) fallar(`Falló el envío de ${nombre}`);
      return false;
    } finally {
      if (!esDetener) {
        enVuelo = Math.max(0, enVuelo - 1);
        if (estado === ESTADOS.ENVIANDO && enVuelo === 0) cambiarEstado(ESTADOS.ARMADO);
      }
    }
  }

  const comandoDetener = () => resolver(claveDetener);

  /** DETENER prioritario: no pasa por el filtro y anula lo pendiente. */
  async function detener(motivo = 'DETENER') {
    const comando = comandoDetener();
    cancelarPulso();
    seq++;
    const habia = activo;
    activo = null;
    ultimoGesto = 'DETENER';
    pendiente = { intento: null, desde: 0 };
    emitir({ tipo: 'detener', motivo, habia });
    if (!comando) { emitir({ tipo: 'error', comando: 'DETENER', error: new Error('El catálogo no tiene DETENER') }); return false; }
    if (estado === ESTADOS.DESARMADO && modo === 'LOCAL') return true;  // nada que detener en simulación desarmada
    return solicitar(comando.nombre, { esDetener: true, gesto: 'DETENER' });
  }

  function fallar(motivo) {
    const estabaReal = modo === 'REAL';
    cancelarPulso();
    activo = null;
    pendiente = { intento: null, desde: 0 };
    seq++;
    cambiarEstado(ESTADOS.ERROR, motivo);
    // Si REST sigue accesible se intenta DETENER; si no hay red, NO se afirma que se haya detenido.
    if (estabaReal) {
      const c = comandoDetener();
      if (c) solicitar(c.nombre, { esDetener: true, gesto: 'DETENER' });
    }
  }

  async function disparar(gesto) {
    const comando = resolver(gesto);
    if (!comando) { emitir({ tipo: 'sin_comando', gesto }); ultimoGesto = gesto; return; }
    if (comando.tipo === 'pulso') { ultimoGesto = gesto; await solicitar(comando.nombre, { gesto }); return; }
    if (activo === comando.nombre) { ultimoGesto = gesto; return; }      // ya activo: no se duplica
    if (enVuelo > 0) return;                                             // uno a la vez; se reintenta en la siguiente muestra
    ultimoGesto = gesto;
    if (activo) {                                                        // cambio de dirección: primero DETENER
      const d = comandoDetener();
      activo = null;
      if (d) await solicitar(d.nombre, { esDetener: true, gesto: 'CAMBIO' });
      if (!armado() || ultimoGesto !== gesto) return;                    // algo cambió mientras se detenía
    }
    activo = comando.nombre;
    const ok = await solicitar(comando.nombre, { gesto });
    if (!ok && activo === comando.nombre) activo = null;
  }

  return {
    get estado() { return estado; },
    get modo() { return modo; },
    get activo() { return activo; },
    get armado() { return armado(); },
    instantanea: () => ({ estado, modo, activo, pendiente: { ...pendiente }, ultimoGesto, pulso: Boolean(temporizadorPulso) }),

    /** Cambia entre simulación local y envío real. Siempre desarma (exige volver a armar). */
    cambiarModo(nuevo) {
      if (nuevo !== 'LOCAL' && nuevo !== 'REAL') return;
      this.desarmar('Cambio de modo');
      modo = nuevo;
      emitir({ tipo: 'modo' });
    },
    armar() {
      if (estado === ESTADOS.ENVIANDO) return;
      activo = null; ultimoGesto = null; pendiente = { intento: null, desde: 0 };
      cambiarEstado(modo === 'LOCAL' ? ESTADOS.LOCAL : ESTADOS.ARMADO, 'Armado manual');
    },
    /** Desarma; si había un movimiento activo (o un pulso en curso) pide DETENER (best effort). */
    desarmar(motivo = 'Desarmado') {
      const habia = activo || temporizadorPulso;
      cancelarPulso();
      seq++;
      activo = null; pendiente = { intento: null, desde: 0 };
      if (habia && modo === 'REAL') {
        const c = comandoDetener();
        if (c) solicitar(c.nombre, { esDetener: true, gesto: 'DESARME' });
      }
      cambiarEstado(ESTADOS.DESARMADO, motivo);
    },
    detener,
    fallar,

    /**
     * Pulso temporizado (sacudida de la 5.2): detiene lo activo, pide el comando y, tras `duracionMs`,
     * pide DETENER. El pulso lo simula la aplicación; el futuro watchdog debe garantizarlo el dispositivo.
     */
    async pulsoTemporizado(gesto, duracionMs) {
      if (!armado()) return false;
      const comando = resolver(gesto);
      if (!comando) { emitir({ tipo: 'sin_comando', gesto }); return false; }
      if (activo || temporizadorPulso) await detener('Sacudida: se detiene el movimiento anterior');
      if (!armado()) return false;
      pendiente = { intento: null, desde: 0 };
      ultimoGesto = gesto;
      const mio = seq;
      const ok = await solicitar(comando.nombre, { gesto });
      if (!ok || mio !== seq || !armado()) return ok;
      temporizadorPulso = setTimeout(() => {
        temporizadorPulso = null;
        if (mio === seq) detener(`Fin del pulso de ${duracionMs} ms`);
      }, duracionMs);
      return true;
    },

    /** Como pulsoTemporizado, pero ESPERA a que termine: movimiento → `duracionMs` → DETENER (y espera su respuesta).
        Sirve para encadenar pasos (secuencias de voz). Devuelve false si algo lo interrumpió (DETENER, fallo, desarme). */
    async pulsoCompleto(gesto, duracionMs) {
      const ok = await this.pulsoTemporizado(gesto, duracionMs);
      if (!ok || !temporizadorPulso) return false;
      const mio = seq;
      cancelarPulso();                                   // el DETENER lo manda este método (no el temporizador)
      await new Promise((r) => { finPulso = r; temporizadorPulso = setTimeout(() => { finPulso = null; r(); }, duracionMs); });
      temporizadorPulso = null;
      if (mio !== seq || !armado()) return false;        // un DETENER/fallo/desarme ya lo cortó
      return detener(`Fin del pulso de ${duracionMs} ms`);
    },

    /** Botones táctiles de mecanismos (luces, música): pulso inmediato, sin filtro. Requiere estar armado. */
    async comandoDirecto(gesto) {
      if (!armado()) { emitir({ tipo: 'ignorado', comando: gesto, motivo: 'Habilita el envío primero' }); return false; }
      const comando = resolver(gesto);
      if (!comando) { emitir({ tipo: 'sin_comando', gesto }); return false; }
      return solicitar(comando.nombre, { gesto });
    },

    /** Se llama con el candidato de cada muestra nueva. `ahora` en ms (monotónico). */
    actualizar(resultado, ahora) {
      const candidato = resultado?.candidato ?? 'SIN_DATOS';
      if (!armado()) return;
      if (PARO.has(candidato)) {
        if (ultimoGesto !== 'DETENER' || activo) detener(resultado?.motivo ?? 'Gesto de paro');
        return;
      }
      if (temporizadorPulso) return;                                      // durante el pulso no se interpreta
      const intento = INSEGUROS.has(candidato) ? 'INSEGURO' : candidato;
      if (pendiente.intento !== intento) pendiente = { intento, desde: ahora };
      const estable = ahora - pendiente.desde;

      if (intento === 'INSEGURO') {
        if (activo && estable >= cfg.PERDIDA_MS) detener(`${resultado?.motivo ?? candidato} (${cfg.PERDIDA_MS} ms)`);
        if (estable >= cfg.ESTABLE_MS) ultimoGesto = null;
        return;
      }
      if (intento === 'NEUTRO') {
        if (estable >= cfg.ESTABLE_MS) {
          if (activo) detener('Posición neutral');
          ultimoGesto = null;                                           // permite repetir un pulso después del reposo
        }
        return;
      }
      if (estable >= cfg.ESTABLE_MS && intento !== ultimoGesto) disparar(intento);
    },
  };
}
