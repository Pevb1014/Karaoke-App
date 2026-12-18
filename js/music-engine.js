// Seguimiento musical local: compara la armonía que capta el micrófono con
// la huella de una grabación de referencia. No usa red ni modelos.
//
// 1. Cada 128 ms se calcula un vector de 24 valores: 12 clases de altura
//    (do, do#, …, si) de todo el espectro y 12 solo de los graves.
// 2. Un modelo oculto de Markov recorre TODA la referencia a la vez: en
//    cada cuadro la posición puede quedarse, avanzar 1 o 2 cuadros
//    (tempo de 0× a 2×) o, con probabilidad muy baja, saltar a cualquier
//    punto. Así sigue de forma continua, pero también encuentra a la banda
//    si repite un coro, se salta una parte o arranca en otro lugar.
// 3. Se ejecutan 12 modelos en paralelo, uno por transposición, para que
//    funcione aunque la banda toque en otro tono que la grabación.
// Todo cabe en ~2 ms por cuadro en un teléfono.

export const SR = 16000;
export const N = 4096;           // ventana de análisis (256 ms)
export const HOP = 2048;         // un cuadro nuevo cada 128 ms
export const HOP_S = HOP / SR;
export const DIM = 24;
const SMOOTH = 3;                // promedio causal de 3 cuadros

function makeFFT(n) {
  const levels = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0, j = i;
    for (let b = 0; b < levels; b++) { v = (v << 1) | (j & 1); j >>= 1; }
    rev[i] = v;
  }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] - im[b] * sin[k];
          const ti = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

/** Convierte bloques de N muestras a 16 kHz en vectores de armonía. */
export class FeatureExtractor {
  constructor({ minRms = 0.002 } = {}) {
    this.minRms = minRms;
    this.fft = makeFFT(N);
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    this.win = new Float64Array(N);
    for (let i = 0; i < N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    const bins = [], cls = [], wts = [], bass = [];
    for (let k = 1; k < N / 2; k++) {
      const hz = k * SR / N;
      if (hz < 55 || hz > 4200) continue;
      const midi = 69 + 12 * Math.log2(hz / 440), near = Math.round(midi), d = Math.abs(midi - near);
      if (d > 0.45) continue;
      bins.push(k); cls.push(((near % 12) + 12) % 12); wts.push(1 - 1.6 * d * d); bass.push(hz < 260 ? 1 : 0);
    }
    this.bins = Int32Array.from(bins); this.cls = Uint8Array.from(cls);
    this.wts = Float64Array.from(wts); this.bass = Uint8Array.from(bass);
  }
  /** @returns {Float32Array|null} null si es silencio o ruido sin altura. */
  compute(frame) {
    const { re, im, win } = this;
    let energy = 0;
    for (let i = 0; i < N; i++) { const x = frame[i] || 0; energy += x * x; re[i] = x * win[i]; im[i] = 0; }
    if (Math.sqrt(energy / N) < this.minRms) return null;
    this.fft(re, im);
    const out = new Float32Array(DIM);
    const { bins, cls, wts, bass } = this;
    for (let b = 0; b < bins.length; b++) {
      const k = bins[b], mag = Math.hypot(re[k], im[k]);
      const v = Math.log1p(mag) * wts[b];
      out[cls[b]] += v;
      if (bass[b]) out[12 + cls[b]] += v;
    }
    // Contraste armónico: el ruido y los aplausos reparten la energía por
    // igual entre las 12 notas; la música la concentra en algunas.
    let mean = 0, varc = 0;
    for (let p = 0; p < 12; p++) mean += out[p];
    mean /= 12;
    for (let p = 0; p < 12; p++) varc += (out[p] - mean) ** 2;
    const cv = mean > 0 ? Math.sqrt(varc / 12) / mean : 0;
    const strength = Math.max(0, Math.min(1, (cv - 0.17) / 0.12));
    if (strength < 0.08) return null;
    const v = normalize(out);
    if (v) v.strength = strength;
    return v;
  }
}

// Quita el componente plano (ruido, aplausos, voz hablada) y normaliza cada
// mitad. Devuelve null si no queda contenido armónico.
function normalize(v) {
  let ok = false;
  for (let h = 0; h < 2; h++) {
    let mean = 0;
    for (let p = 0; p < 12; p++) mean += v[h * 12 + p];
    mean /= 12;
    let sum = 0;
    for (let p = 0; p < 12; p++) { const x = Math.max(0, v[h * 12 + p] - 0.6 * mean); v[h * 12 + p] = x; sum += x * x; }
    const norm = Math.sqrt(sum);
    if (norm > 1e-6) { for (let p = 0; p < 12; p++) v[h * 12 + p] /= norm; if (h === 0) ok = true; }
    else for (let p = 0; p < 12; p++) v[h * 12 + p] = 0;
  }
  return ok ? v : null;
}

/** Promedio causal de los últimos cuadros (reduce ruido, añade ~1 cuadro de retardo). */
export class Smoother {
  constructor(size = SMOOTH) { this.size = size; this.hist = []; }
  reset() { this.hist = []; }
  push(v) {
    this.hist.push(v);
    if (this.hist.length > this.size) this.hist.shift();
    const acc = new Float32Array(DIM);
    let n = 0, strength = 0;
    for (const f of this.hist) if (f) { n++; strength += f.strength ?? 1; for (let j = 0; j < DIM; j++) acc[j] += f[j]; }
    if (!v || !n) return null;
    const out = normalize(acc);
    if (out) out.strength = Math.min(v.strength ?? 1, strength / n);
    return out;
  }
}

/** Analiza una señal completa (Float32Array mono a 16 kHz). */
export async function analyze(samples, { onProgress, signal, yieldEvery = 200 } = {}) {
  const fx = new FeatureExtractor(), sm = new Smoother(), frames = [];
  const buf = new Float32Array(N), total = Math.max(0, Math.floor((samples.length - N) / HOP) + 1);
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error('Operación cancelada.');
    buf.set(samples.subarray(i * HOP, i * HOP + N));
    frames.push(sm.push(fx.compute(buf)));
    if (yieldEvery && i % yieldEvery === 0) { onProgress?.(i / total); await new Promise(r => setTimeout(r, 0)); }
  }
  onProgress?.(1);
  return frames;
}

/** Huella compacta: 24 bytes por cuadro (~190 B/s). Un cuadro nulo = ceros. */
export function pack(frames) {
  const out = new Uint8Array(frames.length * DIM);
  frames.forEach((f, i) => { if (f) for (let j = 0; j < DIM; j++) out[i * DIM + j] = Math.round(Math.max(0, Math.min(1, f[j])) * 255); });
  return out;
}
export function unpack(bytes) {
  if (!bytes || bytes.length % DIM) throw new Error('Huella inválida');
  const frames = [];
  for (let i = 0; i < bytes.length; i += DIM) {
    let any = false;
    const f = new Float32Array(DIM);
    for (let j = 0; j < DIM; j++) { f[j] = bytes[i + j] / 255; if (f[j]) any = true; }
    frames.push(any ? f : null);
  }
  return frames;
}

const DEFAULTS = {
  beta: 9,          // cuán estricta es la comparación de armonía
  stay: 0.25, step: 0.5, skip: 0.25,   // movimientos por cuadro
  jump: 2e-4,       // probabilidad de salto a cualquier punto por cuadro
  forget: 0.97,     // memoria del puntaje de cada tono (~4 s)
  keySwitch: 4,     // ventaja necesaria (log) para cambiar de tono
  minStrength: 0,   // contraste armónico mínimo para mover la posición (0: la música
                    // real tiene muchos cuadros de armonía débil y no hay que congelarse)
};

/**
 * Seguidor de posición. `push(vector|null)` por cada cuadro de 128 ms.
 * @param {Array<Float32Array|null>} ref huella de referencia
 */
export class Follower {
  constructor(ref, opts = {}) {
    this.o = { ...DEFAULTS, ...opts };
    const M = this.M = ref.length;
    if (M < 8) throw new Error('Referencia demasiado corta');
    this.ref = new Float32Array(M * DIM);
    this.valid = new Uint8Array(M);
    ref.forEach((f, i) => { if (f) { this.ref.set(f, i * DIM); this.valid[i] = 1; } });
    this.shifts = opts.autoKey === false ? [opts.shift || 0] : Array.from({ length: 12 }, (_, i) => i);
    this.alpha = this.shifts.map(() => new Float64Array(M));
    this.score = new Float64Array(this.shifts.length);
    this.tmp = new Float64Array(M);
    this.rot = new Float32Array(DIM);
    this.prefix = new Float64Array(M + 1);
    this.active = 0;
    this.seek(opts.startSeconds ?? 0, opts.startSpread);
  }
  /** Reinicia la creencia alrededor de un instante (p. ej. al tocar «siguiente»). */
  seek(seconds = 0, spread = 2) {
    const c = seconds / HOP_S, sd = Math.max(1, spread / HOP_S), M = this.M;
    for (const a of this.alpha) {
      let sum = 0;
      for (let j = 0; j < M; j++) { a[j] = 0.15 / M + Math.exp(-0.5 * ((j - c) / sd) ** 2); sum += a[j]; }
      for (let j = 0; j < M; j++) a[j] /= sum;
    }
    this.score.fill(0);
    this.frames = 0; this.silence = 0;
    this.last = { frame: Math.max(0, Math.min(M - 1, Math.round(c))), seconds: Math.max(0, seconds), confidence: 0, shift: this.shifts[this.active], locked: false };
    return this.last;
  }
  push(obs) {
    // Sin música clara (silencio, pausa, ruido): mantener la posición.
    if (!obs || (obs.strength ?? 1) < this.o.minStrength) { this.silence++; this.last = { ...this.last, silent: true }; return this.last; }
    this.silence = 0; this.frames++;
    const { M, ref, valid, tmp, rot, o } = this;
    const beta = o.beta * Math.min(1, 0.4 + (obs.strength ?? 1));
    const pj = o.jump / M, stay = (1 - o.jump) * o.stay, step = (1 - o.jump) * o.step, skip = (1 - o.jump) * o.skip;
    for (let s = 0; s < this.shifts.length; s++) {
      const sh = this.shifts[s];
      for (let q = 0; q < 12; q++) { rot[q] = obs[(q + sh) % 12]; rot[12 + q] = obs[12 + (q + sh) % 12]; }
      const a = this.alpha[s];
      let total = 0;
      for (let j = 0; j < M; j++) {
        let sim = 0.35;
        if (valid[j]) {
          const base = j * DIM;
          let x = 0, y = 0;
          for (let q = 0; q < 12; q++) { x += rot[q] * ref[base + q]; y += rot[12 + q] * ref[base + 12 + q]; }
          sim = 0.78 * x + 0.22 * y;
        }
        const prior = stay * a[j] + (j ? step * a[j - 1] : 0) + (j > 1 ? skip * a[j - 2] : 0) + pj;
        const v = prior * Math.exp(beta * (sim - 1));
        tmp[j] = v; total += v;
      }
      if (!(total > 0)) { a.fill(1 / M); continue; }
      for (let j = 0; j < M; j++) a[j] = tmp[j] / total;
      this.score[s] = this.score[s] * o.forget + Math.log(total);
    }
    if (this.shifts.length > 1) {
      let best = this.active;
      for (let s = 0; s < this.shifts.length; s++) if (this.score[s] > this.score[best]) best = s;
      if (best !== this.active && this.score[best] - this.score[this.active] > o.keySwitch) this.active = best;
    }
    this.last = this.estimate();
    return this.last;
  }
  estimate() {
    const a = this.alpha[this.active], M = this.M, P = this.prefix;
    for (let j = 0; j < M; j++) P[j + 1] = P[j] + a[j];
    const w = 3, wide = 8;
    let best = 0, bestMass = -1;
    for (let j = 0; j < M; j++) {
      const m = P[Math.min(M, j + w + 1)] - P[Math.max(0, j - w)];
      if (m > bestMass) { bestMass = m; best = j; }
    }
    // Gemelos (partes que suenan igual): entre los picos casi tan probables como
    // el mejor, quedarse con el más cercano a donde iba.
    if (this.o.nearTwin && this.last && this.frames > 0) {
      const from = this.last.frame, limit = bestMass * this.o.nearTwin;
      let pick = best;
      for (let j = 0; j < M; j += 2) {
        if (Math.abs(j - from) >= Math.abs(pick - from)) continue;
        const m = P[Math.min(M, j + w + 1)] - P[Math.max(0, j - w)];
        if (m >= limit) pick = j;
      }
      best = pick;
    }
    const confidence = P[Math.min(M, best + wide + 1)] - P[Math.max(0, best - wide)];
    // Media local ponderada: posición con resolución menor que un cuadro.
    let num = 0, den = 0;
    for (let j = Math.max(0, best - w); j <= Math.min(M - 1, best + w); j++) { num += j * a[j]; den += a[j]; }
    const frame = den ? num / den : best;
    return { frame, seconds: frame * HOP_S, confidence, shift: this.shifts[this.active], locked: confidence >= 0.5, silent: false };
  }
}

/**
 * Seguidor «en orden» (modo karaoke). Mismo modelo que `Follower`, pero:
 *  - solo considera una ventana cercana a donde va (3 s atrás, 5 s adelante),
 *    así un coro idéntico más adelante o atrás no lo puede confundir;
 *  - nunca salta lejos;
 *  - si la armonía no es clara, sigue avanzando al ritmo que llevaba (como un
 *    karaoke) en vez de congelarse; solo se detiene tras ~2,5 s sin música
 *    (la banda paró).
 */
const SEQ = { beta: 9, stay: 0.25, step: 0.5, skip: 0.25, jump: 0, back: 24, ahead: 40, hold: 20, minStrength: 0, forget: 0.998, keySwitch: 10, startFrames: 8, pauseStrength: 0, resumeFrames: 2, pauseLevel: 0.6, hushLevel: 0.4, boostFrames: 25, boostAhead: 240, boostJump: 0.0002, hushStrength: 0.5,
  // Vigilante de saltos (ver watchJump)
  watch: true, wDecay: 0.96, wBias: 0.5, wMargin: 4, wTwin: 0.85, wFrames: 4, wGap: 60, wKeyAge: 80, wKeyLead: 20, wRel: 0.3, wRace: 24, wWin: 8 };
export class SeqFollower extends Follower {
  constructor(ref, opts = {}) { super(ref, { ...SEQ, ...opts }); }
  seek(seconds = 0, spread = 2) {
    const r = super.seek(seconds, spread);
    this.centers = this.shifts.map(() => r.frame); this.nullRun = 0; this.strongRun = 0; this.snap = null; this.started = 0; this.startSnap = null; this.paused = false; this.boost = 0;
    this.L = new Float32Array(this.M); this.L2 = new Float32Array(this.M); this.sims = new Float32Array(this.M); this.cand = null; this.race = null; this.jumps = 0;
    this.shifts.forEach((_, s) => this.window(s));
    this.last = { ...this.last, locked: true };
    return this.last;
  }
  /**
   * Mueve la posición sin reiniciar lo aprendido (tono, volumen de la música),
   * por ejemplo cuando la voz dice en qué verso van. Si la música está en
   * pausa, sigue en pausa: al volver, se retoma desde aquí.
   */
  relocate(seconds, spread = 1) {
    const c = seconds / HOP_S, sd = Math.max(1, spread / HOP_S), M = this.M;
    for (const a of this.alpha) { let sum = 0; for (let j = 0; j < M; j++) { a[j] = Math.exp(-0.5 * ((j - c) / sd) ** 2); sum += a[j]; } for (let j = 0; j < M; j++) a[j] /= sum || 1; }
    this.centers = this.shifts.map(() => Math.max(0, Math.min(M - 1, Math.round(c))));
    this.shifts.forEach((_, s) => this.window(s));
    this.snap = null; this.nullRun = 0; this.cand = null; this.race = null; this.L?.fill(0);
    this.last = { ...this.last, frame: this.centers[0], seconds: Math.max(0, seconds) };
  }
  // Cada tono tiene su propia ventana: mientras se descubre el tono, los
  // equivocados no arrastran la posición del correcto.
  window(s) {
    const M = this.M, c = Math.round(this.centers[s]), a = this.alpha[s];
    const lo = Math.max(0, c - this.o.back), hi = Math.min(M - 1, c + this.ahead());
    let sum = 0;
    for (let j = 0; j < M; j++) { if (j < lo || j > hi) a[j] = 0; else sum += a[j]; }
    if (sum > 0) for (let j = lo; j <= hi; j++) a[j] /= sum;
    else for (let j = lo; j <= hi; j++) a[j] = 1 / (hi - lo + 1);
  }
  // Al retomar tras una pausa, se busca mucho más adelante por un rato: la
  // música pudo seguir sonando bajita mientras parecía parada.
  ahead() { return this.boost > 0 ? this.o.boostAhead : this.o.ahead; }
  center(s) {
    const a = this.alpha[s], M = this.M, w = 3;
    let best = 0, mass = -1, run = 0;
    for (let j = 0; j < M; j++) { run += a[j] - (j > 2 * w ? a[j - 2 * w - 1] : 0); if (run > mass) { mass = run; best = j - w; } }
    return Math.max(0, best);
  }
  /**
   * @param {Float32Array|null} obs
   * @param {boolean} quiet sin sonido (no solo sin armonía)
   * @param {number} [rms] volumen del cuadro: con él, una pausa exige además
   *   que el volumen baje (una intro de percusión no es una pausa)
   */
  push(obs, quiet = false, rms) {
    const o = this.o;
    const weak = quiet || !obs || (obs.strength ?? 1) < o.minStrength;
    // Volumen típico de la música: promedio lento de todo lo que suena
    // mientras no hay pausa (ni el comienzo de una).
    if (rms != null && !this.paused && this.nullRun <= 3 && !quiet && rms > 0.003) this.level = this.level ? 0.995 * this.level + 0.005 * rms : rms;
    // Sin volumen de referencia todavía (al arrancar), solo el silencio casi
    // total cuenta como pausa.
    const softer = rms == null || (this.level ? rms < o.pauseLevel * this.level : rms < 0.01);
    // Para decidir si la banda paró cuenta también la armonía débil (ruido de
    // gente, aplausos), aunque esos cuadros sí se usan para ubicarse.
    // Muy por debajo del volumen de la música: pausa aunque se cuele algo de
    // armonía (ruido, gente hablando).
    const hushed = rms != null && this.level && rms < o.hushLevel * this.level && !(obs && (obs.strength ?? 0) >= o.hushStrength);
    const faint = hushed || ((weak || (obs.strength ?? 1) < o.pauseStrength) && (quiet || softer));
    // Al empezar un tramo sin armonía se guarda dónde iba: si resulta ser una
    // pausa de la banda, se vuelve a ese punto en vez de haber seguido de largo.
    // Un cuadro suelto con armonía (ruido, una voz) no borra el punto
    // guardado: hacen falta 3 seguidos para darlo por música de nuevo.
    // En pausa: hacen falta `resumeFrames` cuadros seguidos con música para
    // retomar; un cuadro suelto (ruido, alguien que habla) no mueve la letra.
    if (this.paused) {
      if (faint) this.strongRun = 0; else this.strongRun++;
      if (this.strongRun < o.resumeFrames) { this.silence++; this.last = { ...this.last, silent: true }; return this.last; }
      this.paused = false; this.nullRun = 0; this.snap = null; this.boost = o.boostFrames;
    }
    if (faint) { if (!this.nullRun && !(this.strongRun < 3 && this.snap)) this.snap = { alpha: this.alpha.map(a => a.slice()), centers: this.centers.slice(), last: this.last }; this.nullRun++; this.strongRun = 0; }
    else { this.nullRun = 0; if (++this.strongRun >= 3) this.snap = null; }
    // Arranque: hasta oír ~1 s de música se avanza «a prueba»; si era ruido
    // (vuelve a no haber música), se regresa al punto de partida.
    if (this.started < o.startFrames) {
      if (!this.startSnap) this.startSnap = { alpha: this.alpha.map(a => a.slice()), centers: this.centers.slice(), last: this.last };
      this.started = weak ? Math.max(0, this.started - 1) : this.started + 1;
      this.nullRun = 0; this.snap = null;
      if (weak && !this.started) {
        this.startSnap.alpha.forEach((a, s) => this.alpha[s].set(a)); this.centers = this.startSnap.centers.slice();
        this.last = { ...this.startSnap.last, silent: true, waiting: true, rewound: true }; return this.last;
      }
      if (weak) { this.last = { ...this.last, silent: true, waiting: true }; return this.last; }
    } else this.startSnap = null;
    if (this.nullRun > o.hold) {
      this.paused = true; this.strongRun = 0;
      if (this.snap) {
        this.snap.alpha.forEach((a, s) => this.alpha[s].set(a));
        this.centers = this.snap.centers; this.shifts.forEach((_, s) => this.window(s));
        this.last = { ...this.snap.last, rewound: true }; this.snap = null;
      }
      this.silence++; this.last = { ...this.last, silent: true }; return this.last;
    }
    this.silence = 0; this.frames++;
    const { ref, valid, tmp, rot, M } = this;
    const beta = weak ? 0 : o.beta * Math.min(1, 0.4 + (obs.strength ?? 1));
    const far = this.ahead(), boosting = this.boost > 0 && !weak;
    for (let s = 0; s < this.shifts.length; s++) {
      if (!weak) {
        const sh = this.shifts[s];
        for (let q = 0; q < 12; q++) { rot[q] = obs[(q + sh) % 12]; rot[12 + q] = obs[12 + (q + sh) % 12]; }
      }
      const a = this.alpha[s], cs = Math.round(this.centers[s]);
      const lo = Math.max(0, cs - o.back), hi = Math.min(M - 1, cs + far + 2);
      // Durante el refuerzo, una pizca de probabilidad «salta» a cualquier punto
      // más adelante: solo gana si la música de verdad está allá.
      const edge = cs + o.ahead, jumpP = boosting && hi > edge ? o.boostJump / (hi - edge) : 0;
      let total = 0, fit = 0;
      for (let j = lo; j <= hi; j++) {
        let sim = 1;
        if (!weak) {
          sim = 0.35;
          if (valid[j]) {
            const base = j * 24;
            let x = 0, y = 0;
            for (let q = 0; q < 12; q++) { x += rot[q] * ref[base + q]; y += rot[12 + q] * ref[base + 12 + q]; }
            sim = 0.78 * x + 0.22 * y;
          }
          if (s === this.active && Math.abs(j - cs) <= 4 && sim > fit) fit = sim;
        }
        let prior = o.stay * a[j] + (j ? o.step * a[j - 1] : 0) + (j > 1 ? o.skip * a[j - 2] : 0);
        if (j > edge) prior += jumpP;
        const v = prior * Math.exp(beta * (sim - 1));
        tmp[j] = v; total += v;
      }
      if (s === this.active) this.fit = weak ? null : fit;
      if (!(total > 0)) continue;
      for (let j = lo; j <= hi; j++) a[j] = tmp[j] / total;
      this.centers[s] = this.center(s); this.window(s);
      if (!weak) { this.score[s] = this.score[s] * o.forget + Math.log(total); if (s === this.active) this.llMain = Math.log(total); }
    }
    if (this.boost > 0) this.boost--;
    if (!weak && this.shifts.length > 1) {
      let best = this.active;
      for (let s = 0; s < this.shifts.length; s++) if (this.score[s] > this.score[best]) best = s;
      if (best !== this.active && this.score[best] - this.score[this.active] > o.keySwitch) { this.active = best; this.keyAge = 0; this.L.fill(0); this.cand = null; this.race = null; }
    }
    this.keyAge = (this.keyAge || 0) + (weak ? 0 : 1);
    // Solo con el tono ya claro: con el tono equivocado todo se parece a todo.
    let jumped = false;
    if (o.watch && !weak && this.started >= o.startFrames && this.keyAge > o.wKeyAge && this.keySure()) jumped = this.watchJump(obs, beta);
    const est = this.estimate();
    this.last = { ...est, locked: true, weak, fit: this.fit, resumed: this.boost > 0, jumped };
    return this.last;
  }
  /**
   * Vigilante de saltos: la banda repitió o se saltó una parte.
   * Compara el cuadro con TODA la canción (solo el tono activo) y acumula, para
   * cada punto, cuánto viene coincidiendo de forma sostenida, con tempo libre
   * (alineación local tipo Smith-Waterman, que se olvida sola).
   * Salta solo si un tramo lejano le gana con claridad al tramo cercano
   * durante `wFrames` cuadros. Si hay tramos «gemelos» casi igual de buenos
   * (partes que suenan igual), elige el más cercano a donde iba; y si ese
   * gemelo es el cercano, no se mueve.
   */
  keySure() {
    if (this.shifts.length < 2) return true;
    let second = -Infinity;
    for (let s = 0; s < this.shifts.length; s++) if (s !== this.active && this.score[s] > second) second = this.score[s];
    return this.score[this.active] - second > this.o.wKeyLead;
  }
  watchJump(obs, beta) {
    const o = this.o, M = this.M, { ref, valid, rot, sims } = this;
    const sh = this.shifts[this.active];
    for (let q = 0; q < 12; q++) { rot[q] = obs[(q + sh) % 12]; rot[12 + q] = obs[12 + (q + sh) % 12]; }
    let mean = 0;
    for (let j = 0; j < M; j++) {
      let sim = 0.35;
      if (valid[j]) {
        const base = j * 24; let x = 0, y = 0;
        for (let q = 0; q < 12; q++) { x += rot[q] * ref[base + q]; y += rot[12 + q] * ref[base + 12 + q]; }
        sim = 0.78 * x + 0.22 * y;
      }
      sims[j] = sim; mean += sim;
    }
    mean /= M;
    if (this.race && this.runRace(beta)) return true;
    let sd = 0; for (let j = 0; j < M; j++) sd += (sims[j] - mean) ** 2;
    sd = Math.sqrt(sd / M) || 1;
    const L = this.L, P = this.L2; P.set(L);
    let best = 0;
    for (let j = 0; j < M; j++) {
      const prev = Math.max(P[j], j ? P[j - 1] : 0, j > 1 ? P[j - 2] : 0);
      const v = o.wDecay * prev + (sims[j] - mean) / sd - o.wBias;
      L[j] = v > 0 ? v : 0;
      if (L[j] > L[best]) best = j;
    }
    const cs = Math.round(this.centers[this.active]);
    const lo = Math.max(0, cs - o.back), hi = Math.min(M - 1, cs + this.ahead());
    let near = 0; for (let j = lo; j <= hi; j++) if (L[j] > near) near = L[j];
    const top = L[best];
    if ((best >= lo && best <= hi) || top - near < Math.max(o.wMargin, o.wRel * top)) { this.cand = null; return false; }
    // Gemelos: otros picos lejos del mejor con puntaje parecido.
    let pick = best;
    const twin = top * o.wTwin;
    for (let j = 0; j < M; j++) {
      if (L[j] < twin || Math.abs(j - best) < o.wGap) continue;
      if (Math.abs(j - cs) < Math.abs(pick - cs)) pick = j;
    }
    if (pick >= lo && pick <= hi) { this.cand = null; return false; }
    if (this.race) return false;
    if (this.cand && Math.abs(this.cand.j - pick) < 12) { this.cand.n++; this.cand.j = pick; }
    else this.cand = { j: pick, n: 1 };
    if (this.cand.n < o.wFrames) return false;
    // Prueba: un segundo seguidor arranca en el candidato y compite con el
    // actual durante `wRace` cuadros; gana si explica mejor lo que se oye.
    const lo2 = Math.max(0, pick - 16), hi2 = Math.min(M - 1, pick + 56), a = new Float64Array(hi2 - lo2 + 1);
    for (let j = lo2; j <= hi2; j++) a[j - lo2] = Math.exp(-0.5 * ((j - pick) / 4) ** 2);
    this.race = { lo: lo2, hi: hi2, a, ll: 0, llMain: 0, n: 0 };
    this.cand = null;
    return false;
  }
  /** Avanza la prueba del candidato; true si ganó (y ya se saltó). */
  runRace(beta) {
    const o = this.o, r = this.race, a = r.a, sims = this.sims, n = a.length;
    let total = 0;
    const prev = a.slice();
    let sum0 = 0; for (let k = 0; k < n; k++) sum0 += prev[k];
    for (let k = 0; k < n; k++) {
      const prior = (o.stay * prev[k] + (k ? o.step * prev[k - 1] : 0) + (k > 1 ? o.skip * prev[k - 2] : 0)) / (sum0 || 1);
      const v = prior * Math.exp(beta * (sims[r.lo + k] - 1));
      a[k] = v; total += v;
    }
    if (!(total > 0)) { this.race = null; return false; }
    for (let k = 0; k < n; k++) a[k] /= total;
    r.ll += Math.log(total); r.llMain += this.llMain; r.n++;
    if (r.n < o.wRace) return false;
    this.race = null;
    if (r.ll - r.llMain < o.wWin) return false;
    let best = 0; for (let k = 1; k < n; k++) if (a[k] > a[best]) best = k;
    const pick = r.lo + best, L = this.L;
    // Saltar: conserva tono y volumen aprendidos.
    this.cand = null; this.jumps++;
    const keepL = L.slice();
    this.relocate(pick * HOP_S, 0.5);
    this.L.set(keepL);
    return true;
  }
}

/**
 * Convierte la posición musical en el verso a mostrar, con anticipación y
 * protección contra parpadeos. `marks[i]` = segundo en que empieza el verso i.
 */
export class VerseCursor {
  constructor(marks, { lead = 0.45, minConfidence = 0.5, confirmFrames = 3, texts = null } = {}) {
    this.marks = marks; this.lead = lead; this.minConfidence = minConfidence; this.confirmFrames = confirmFrames;
    this.index = 0; this.pending = null;
    // Versos con la misma letra (coros repetidos): da igual en cuál copia va la
    // música, así que se elige la más cercana al verso actual.
    this.twins = null;
    if (texts) {
      const key = t => String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9ñ ]+/g, '').replace(/\s+/g, ' ').trim();
      const groups = new Map();
      texts.forEach((t, i) => { const k = key(t); if (k) (groups.get(k) || groups.set(k, []).get(k)).push(i); });
      this.twins = texts.map((t, i) => groups.get(key(t)) || [i]);
    }
  }
  nearestTwin(target, cur = this.index) {
    const g = this.twins?.[target];
    if (!g || g.length < 2) return target;
    let best = target;
    for (const i of g) { const d = Math.abs(i - cur), bd = Math.abs(best - cur); if (d < bd || (d === bd && i > best)) best = i; }
    return best;
  }
  verseAt(seconds) {
    const m = this.marks;
    let lo = 0, hi = m.length - 1;
    if (seconds < m[0]) return 0;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (m[mid] <= seconds) lo = mid; else hi = mid - 1; }
    return lo;
  }
  set(index) { this.index = index; this.pending = null; }
  /** @returns {number|null} nuevo verso, o null si no hay cambio. */
  update(est) {
    if (!est || est.silent || est.confidence < this.minConfidence) { this.pending = null; return null; }
    const cur = this.index, target = this.nearestTwin(this.verseAt(est.seconds + this.lead), cur);
    if (target === cur) { this.pending = null; return null; }
    // Avance normal al verso siguiente: inmediato.
    if (target === cur + 1) { this.index = target; this.pending = null; return target; }
    // Retroceso de un verso justo en el borde: suele ser ruido, se ignora.
    if (target === cur - 1 && est.seconds + this.lead > this.marks[cur] - 0.5) return null;
    // Saltos mayores: deben repetirse varios cuadros seguidos.
    if (this.pending && this.pending.index === target) {
      if (++this.pending.count >= this.confirmFrames) { this.index = target; this.pending = null; return target; }
    } else this.pending = { index: target, count: 1 };
    return null;
  }
  /** Fracción (0–1) recorrida del verso actual, para resaltar la línea. */
  progress(seconds) {
    const m = this.marks, i = this.index, start = m[i], end = m[i + 1] ?? (start + 4);
    return Math.max(0, Math.min(1, (seconds + this.lead - start) / Math.max(0.5, end - start)));
  }
}

/**
 * Cursor «en orden»: la letra solo avanza, de a un verso, cuando la posición
 * pasa el inicio del siguiente. Solo salta (atrás o adelante) cuando el
 * vigilante de saltos del seguidor lo confirma (`est.jumped`).
 */
export class SeqCursor extends VerseCursor {
  update(est) {
    if (!est) return null;
    // La banda paró y el seguidor volvió atrás: deshacer un avance de más.
    if (est.rewound && !this.rewoundSeen) {
      this.rewoundSeen = true;
      const v = Math.min(this.index, this.verseAt(est.seconds + this.lead));
      if (v !== this.index) { this.index = v; return v; }
    }
    if (est.silent) return null;
    this.rewoundSeen = false;
    // El vigilante confirmó que la banda repitió o se saltó una parte: ir directo.
    if (est.jumped) { const v = this.verseAt(est.seconds + this.lead); if (v !== this.index) { this.index = v; return v; } return null; }
    const next = this.index + 1;
    if (next >= this.marks.length || est.seconds + this.lead < this.marks[next]) return null;
    this.index = next; return next;
  }
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export function fromBase64(s) {
  const raw = atob(s), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
