// Genera canciones sintéticas para probar el seguimiento musical sin
// grabaciones reales: acordes con timbre, bajo, ritmo, una «voz» y ruido.
import { SR } from '../js/music-engine.js';

export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hz = m => 440 * 2 ** ((m - 69) / 12);

/** Estructura: secciones con progresiones distintas (A=estrofa, B=coro, …). */
export function makeSong(seed = 7, plan = 'IABABCBO') {
  const r = rng(seed), progs = {};
  const chord = () => { const root = 48 + Math.floor(r() * 12), minor = r() < 0.4; return [root, root + (minor ? 3 : 4), root + 7]; };
  for (const c of new Set(plan)) progs[c] = Array.from({ length: c === 'I' || c === 'O' ? 2 : 4 }, chord);
  const events = []; let t = 0;
  for (const c of plan) for (const ch of progs[c]) { events.push({ t, dur: 2, notes: ch, section: c }); t += 2; }
  return { events, duration: t, plan };
}

/**
 * Renderiza. `map` describe la interpretación en vivo como tramos:
 * [{from, to, rate}] en segundos de la referencia, o {pause: seg}.
 */
export function render(song, { map = null, shift = 0, timbre = [1, .5, .33, .25, .2], noise = 0.01, voice = 0, seed = 3, gain = 0.25 } = {}) {
  const r = rng(seed);
  const segs = map || [{ from: 0, to: song.duration, rate: 1 }];
  let total = 0; for (const s of segs) total += s.pause ?? (s.to - s.from) / s.rate;
  const out = new Float32Array(Math.ceil(total * SR));
  const truth = []; // [liveSec, refSec|null] cada 50 ms
  let live = 0;
  for (const s of segs) {
    if (s.pause) { for (let k = 0; k < s.pause; k += 0.05) truth.push([live + k, null]); live += s.pause; continue; }
    const len = (s.to - s.from) / s.rate, n0 = Math.floor(live * SR), n = Math.floor(len * SR);
    for (let k = 0; k < len; k += 0.05) truth.push([live + k, s.from + k * s.rate]);
    for (let i = 0; i < n; i++) {
      const tr = s.from + (i / SR) * s.rate; // tiempo de referencia
      const ev = song.events.find(e => tr >= e.t && tr < e.t + e.dur); if (!ev) continue;
      const beat = ((tr - ev.t) % 0.5) / s.rate, env = Math.exp(-beat * 3) * 0.8 + 0.2;
      const tt = (n0 + i) / SR;
      let x = 0;
      for (const m of ev.notes) { const f = hz(m + shift); for (let h = 0; h < timbre.length; h++) x += timbre[h] * Math.sin(2 * Math.PI * f * (h + 1) * tt) * env; }
      const fb = hz(ev.notes[0] - 12 + shift); x += 0.9 * Math.sin(2 * Math.PI * fb * tt) * env + 0.3 * Math.sin(4 * Math.PI * fb * tt) * env;
      if (voice) { const m = ev.notes[Math.floor(tr * 2) % 3] + 12 + shift; x += voice * Math.sin(2 * Math.PI * hz(m) * tt + 0.3 * Math.sin(2 * Math.PI * 5.5 * tt)); }
      out[n0 + i] = gain * x / 6;
    }
    live += len;
  }
  for (let i = 0; i < out.length; i++) out[i] += noise * (r() * 2 - 1);
  return { samples: out, truth, duration: total };
}

export function truthAt(truth, sec) {
  const i = Math.min(truth.length - 1, Math.max(0, Math.round(sec / 0.05)));
  return truth[i][1];
}

export function wav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return buf;
}
