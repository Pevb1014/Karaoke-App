// AudioWorklet: corre en el hilo de audio. Filtra y remuestrea el micrófono a
// 16 kHz y envía bloques de 2048 muestras (128 ms) al hilo principal.
// Menos demora y menos cortes que ScriptProcessorNode (obsoleto).

const TARGET = 16000, BLOCK = 2048, TAPS = 31;

class Capture16k extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET;
    // Pasa-bajos FIR (ventana de Hann) a 7 kHz para evitar aliasing.
    const fc = Math.min(0.45, 7000 / sampleRate), mid = (TAPS - 1) / 2;
    this.h = new Float32Array(TAPS);
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - mid, sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
      this.h[i] = sinc * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (TAPS - 1)));
      sum += this.h[i];
    }
    for (let i = 0; i < TAPS; i++) this.h[i] /= sum;
    this.hist = new Float32Array(TAPS);
    this.hp = 0;
    this.prev = 0;        // última muestra filtrada
    this.phase = 0;       // posición fraccional del siguiente punto de salida
    this.out = new Float32Array(BLOCK);
    this.n = 0;
    this.port.onmessage = e => { if (e.data === 'flush') this.n = 0; };
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    const { h, hist } = this, bypass = this.ratio <= 1.0001;
    for (let i = 0; i < ch.length; i++) {
      let y;
      if (bypass) y = ch[i];
      else {
        hist[this.hp] = ch[i];
        y = 0;
        for (let k = 0, j = this.hp; k < TAPS; k++) { y += h[k] * hist[j]; j = j ? j - 1 : TAPS - 1; }
        this.hp = (this.hp + 1) % TAPS;
      }
      // Interpolación lineal entre la muestra anterior y la actual.
      while (this.phase <= 1) {
        this.out[this.n++] = this.prev + (y - this.prev) * this.phase;
        if (this.n === BLOCK) { this.port.postMessage(this.out.slice(0)); this.n = 0; }
        this.phase += this.ratio;
      }
      this.phase -= 1;
      this.prev = y;
    }
    return true;
  }
}
registerProcessor('capture-16k', Capture16k);
