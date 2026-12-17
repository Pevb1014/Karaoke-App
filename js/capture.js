// Captura del micrófono a 16 kHz en bloques de 2048 muestras (128 ms).
// Usa AudioWorklet; si el navegador no lo tiene, ScriptProcessorNode.

export class MicCapture {
  constructor({ filter = null } = {}) { this.filter = filter; this.onblock = null; this.onended = null; this.running = false; }

  async start() {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('Este navegador no permite usar el micrófono aquí. Abre la app por HTTPS en Chrome, Edge o Safari.'), { code: 'unsupported' });
    this.running = true;
    try {
      // Sin cancelación de eco ni supresión de ruido: eliminarían la música.
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (!this.running) { this.stream.getTracks().forEach(t => t.stop()); return; }
      this.stream.getAudioTracks()[0].onended = () => { if (this.running) this.onended?.(); };
      const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.resume();
      let src = ctx.createMediaStreamSource(this.stream);
      if (this.filter) {
        const hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter();
        hp.type = 'highpass'; hp.frequency.value = this.filter[0]; lp.type = 'lowpass'; lp.frequency.value = this.filter[1];
        src.connect(hp); hp.connect(lp); src = lp;
      }
      // Ganancia 0: el nodo debe llegar al destino para procesarse, sin oírse.
      const mute = ctx.createGain(); mute.gain.value = 0; mute.connect(ctx.destination);
      if (ctx.audioWorklet) {
        await ctx.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));
        const node = this.node = new AudioWorkletNode(ctx, 'capture-16k', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
        node.port.onmessage = e => { if (this.running) { this.lastBlock = performance.now(); this.onblock?.(e.data); } };
        src.connect(node); node.connect(mute);
      } else this.legacy(ctx, src, mute);
    } catch (e) {
      this.stop();
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError') e.code = 'not-allowed';
      else if (e.name === 'NotFoundError' || e.name === 'NotReadableError') e.code = 'audio-capture';
      throw e;
    }
  }

  legacy(ctx, src, mute) {
    const ratio = ctx.sampleRate / 16000, out = new Float32Array(2048);
    let n = 0, phase = 0;
    const node = this.node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = e => {
      const x = e.inputBuffer.getChannelData(0);
      for (; phase < x.length; phase += ratio) {
        // Promedio simple como pasa-bajos al reducir la frecuencia.
        const i = Math.floor(phase), span = Math.max(1, Math.floor(ratio));
        let s = 0; for (let k = 0; k < span && i + k < x.length; k++) s += x[i + k];
        out[n++] = s / span;
        if (n === out.length) { if (this.running) { this.lastBlock = performance.now(); this.onblock?.(out.slice(0)); } n = 0; }
      }
      phase -= x.length;
    };
    src.connect(node); node.connect(mute);
  }

  /** ¿Sigue llegando audio? (al suspender el celular el sistema puede pausarlo o cortarlo) */
  get healthy() {
    const track = this.stream?.getAudioTracks()[0];
    return this.running && this.ctx?.state === 'running' && track?.readyState === 'live' && performance.now() - (this.lastBlock || 0) < 1500;
  }
  /** Intenta reanudar tras volver de la suspensión. Devuelve si lo logró. */
  async revive() {
    if (!this.running || !this.ctx) return false;
    try { await this.ctx.resume(); } catch { return false; }
    await new Promise(r => setTimeout(r, 700));
    return this.healthy;
  }

  stop() {
    this.running = false;
    try { this.node?.disconnect(); } catch { /* ya desconectado */ }
    if (this.node?.port) this.node.port.onmessage = null;
    this.node = null;
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    this.ctx?.close().catch(() => {}); this.ctx = null;
  }
}
