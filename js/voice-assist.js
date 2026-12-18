// Voz como apoyo del seguimiento musical. Sin dependencias de la interfaz.
//
// La música manda: cuando hay acordes que coinciden con la grabación, la
// posición sale de ahí (rápido y fiable). Cuando no (a capela, la banda
// baja y queda la voz), se reconocen las palabras de los últimos segundos y
// se buscan solo en los versos cercanos a donde va la canción: así una
// palabra mal oída no manda la letra a otra parte.
import { words } from './text-match.js';
import { sound, wordSim } from './align.js';

/**
 * Decide cuándo vale la pena escuchar la voz: hay sonido pero la música no
 * está ayudando (pausa del seguidor o poca coincidencia con la grabación).
 */
export class VoiceGate {
  constructor({ fitLow = 0.55, hold = 6 } = {}) { this.o = { fitLow, hold }; this.fit = 1; this.need = 0; this.loud = 0; }
  /** Un cuadro (128 ms): `fit` 0..1 parecido con la grabación; `paused` el seguidor parado; `rms` volumen. */
  push({ fit, paused, rms, resumed = false, floor = 0.004 }) {
    if (fit != null) this.fit = 0.85 * this.fit + 0.15 * fit;
    this.loud = rms > floor ? Math.min(8, this.loud + 1) : Math.max(0, this.loud - 3);
    // Recién retomada la música tras una pausa también se verifica con la voz:
    // es cuando más fácil se ubica mal (partes que suenan parecido).
    if (resumed) this.check = 30;
    else if (this.check > 0) this.check--;
    const weak = paused || this.fit < this.o.fitLow || this.check > 0;
    this.need = this.loud <= 3 ? 0 : weak ? Math.min(40, this.need + 1) : Math.max(0, this.need - 2);
    return this.active;
  }
  get active() { return this.need >= this.o.hold; }
}

/**
 * Ubica lo oído en la letra, solo cerca del verso actual.
 * @param {string} text lo que reconoció el modelo (últimos ~3,5 s)
 * @param {string[]} lines versos
 * @param {number[]} marks segundo en que empieza cada verso
 * @param {number} current verso actual
 * @returns {{verse:number, seconds:number, score:number, n:number}|null}
 *   `seconds` estima por dónde va el canto al terminar el texto oído.
 */
export function locateSung(text, lines, marks, current, { back = 1, ahead = 4, duration } = {}) {
  const heard = words(text).map(sound).slice(-10);
  if (heard.length < 2) return null;
  const from = Math.max(0, current - back), to = Math.min(lines.length - 1, current + ahead);
  // Palabras de los versos cercanos, cada una con su verso y su posición.
  const ref = [];
  for (let v = from; v <= to; v++) {
    const ws = words(lines[v]).map(sound);
    ws.forEach((w, k) => ref.push({ w, v, k, n: ws.length }));
  }
  if (!ref.length) return null;
  // Alineación local (Smith-Waterman) que termina en la última palabra oída
  // (o la penúltima: la última suele quedar cortada).
  const H = heard.length, R = ref.length, GAP = 0.45, MIN_SIM = 0.6;
  let prev = new Float32Array(R + 1), best = null;
  const cnt = new Uint8Array((H + 1) * (R + 1));
  for (let i = 1; i <= H; i++) {
    const cur = new Float32Array(R + 1);
    for (let j = 1; j <= R; j++) {
      const s = wordSim(heard[i - 1], ref[j - 1].w);
      const m = s >= MIN_SIM ? prev[j - 1] + (s - 0.35) * 1.6 : prev[j - 1] - 0.6;
      const v = Math.max(0, m, prev[j] - GAP, cur[j - 1] - GAP);
      cur[j] = v;
      cnt[i * (R + 1) + j] = v === 0 ? 0 : v === m ? Math.min(255, cnt[(i - 1) * (R + 1) + j - 1] + (s >= MIN_SIM ? 1 : 0)) : v === prev[j] - GAP ? cnt[(i - 1) * (R + 1) + j] : cnt[i * (R + 1) + j - 1];
      if (i >= H - 1 && v > 0) {
        const n = cnt[i * (R + 1) + j];
        // Más cerca de lo esperado, mejor (un poco).
        const dv = ref[j - 1].v - current, score = v - 0.12 * Math.abs(dv) - (dv < 0 ? 0.3 : 0) - (H - i) * 0.4;
        if (n >= 2 && (!best || score > best.score)) best = { score, j: j - 1, n };
      }
    }
    prev = cur;
  }
  if (!best || best.score < 1.2) return null;
  const r = ref[best.j], start = marks[r.v], end = marks[r.v + 1] ?? (duration || start + 4);
  return { verse: r.v, seconds: start + (end - start) * Math.min(1, (r.k + 1) / r.n), score: best.score, n: best.n };
}

/**
 * Une la voz al seguimiento musical. Por cada cuadro dice si conviene pedir
 * un reconocimiento; con el texto reconocido dice a qué verso y segundo ir.
 */
export class VoiceAssist {
  constructor({ lines, marks, duration, every = 1 } = {}) {
    this.lines = lines; this.marks = marks; this.duration = duration; this.every = every;
    this.gate = new VoiceGate(); this.gate.check = 0; this.lastAsk = -Infinity; this.busy = false; this.hits = 0;
  }
  /** @returns {boolean} pedir reconocimiento ahora (`now` en segundos). */
  frame(est, rms, now) {
    const on = this.gate.push({ fit: est?.fit, paused: !!est?.silent, rms, resumed: !!est?.resumed });
    if (!on || this.busy || now - this.lastAsk < this.every) return false;
    this.lastAsk = now; this.busy = true;
    return true;
  }
  get listening() { return this.gate.active; }
  /**
   * @param {string} text lo reconocido
   * @param {number} current verso en pantalla
   * @param {number} late segundos que pasaron desde que terminó el audio
   */
  result(text, current, late = 0) {
    this.busy = false;
    const m = locateSung(text, this.lines, this.marks, current, { duration: this.duration, back: 6 });
    if (!m) return null;
    // Hacia atrás: un verso con evidencia clara; más, solo con mucha (se pasó
    // de largo tras una pausa).
    if (m.verse < current && (m.n < 3 || (m.verse < current - 1 && m.n < 4))) return null;
    // Hacia adelante más de un verso: al menos 3 palabras seguidas.
    if (m.verse > current + 1 && m.n < 3) return null;
    this.hits++;
    return { verse: m.verse, seconds: m.seconds + late, n: m.n };
  }
}
