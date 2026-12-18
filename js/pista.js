// Pista sin voz: la empareja con la grabación original para que los tiempos
// de los versos (que son de la original) sirvan al reproducir la pista, aunque
// dure distinto, empiece antes o después o esté en otro tono.
//
// Se compara la armonía de las dos (la misma huella que usa el seguimiento en
// vivo) con DTW: el mejor camino que avanza siempre hacia adelante en ambas.
// Al ir siempre hacia adelante no la confunden las partes que se repiten.
import { HOP_S } from './music-engine.js';

const NULL_COST = 0.55; // cuadro sin armonía: ni ayuda ni estorba

function meanChroma(frames) {
  const m = new Float64Array(12); let n = 0;
  for (const f of frames) if (f) { n++; for (let q = 0; q < 12; q++) m[q] += f[q]; }
  return n ? m.map(x => x / n) : m;
}
/** Semitonos que hay que mover la pista para que suene como la original. */
export function bestShift(refFrames, trackFrames) {
  const a = meanChroma(refFrames), b = meanChroma(trackFrames);
  let best = 0, bestV = -Infinity;
  for (let s = 0; s < 12; s++) {
    let v = 0; for (let q = 0; q < 12; q++) v += a[q] * b[(q + s) % 12];
    if (v > bestV) { bestV = v; best = s; }
  }
  return best;
}

/**
 * @param {Array<Float32Array|null>} refFrames huella de la original
 * @param {Array<Float32Array|null>} trackFrames huella de la pista
 * @returns {{ map: number[], step: number, quality: number, shift: number }}
 *   map[k] = segundo de la original que suena en el segundo k·step de la pista.
 */
export function alignTrack(refFrames, trackFrames, { step = 0.5 } = {}) {
  const n = trackFrames.length, m = refFrames.length;
  if (!n || !m) throw new Error('Audio vacío.');
  if (n * m > 40e6) throw new Error('El audio es demasiado largo para emparejarlo.');
  const shift = bestShift(refFrames, trackFrames);
  // Pista girada al tono de la original.
  const rot = trackFrames.map(f => {
    if (!f) return null;
    const r = new Float32Array(24);
    for (let q = 0; q < 12; q++) { r[q] = f[(q + shift) % 12]; r[12 + q] = f[12 + (q + shift) % 12]; }
    return r;
  });
  const cost = (i, j) => {
    const a = rot[i], b = refFrames[j];
    if (!a || !b) return NULL_COST;
    let x = 0, y = 0;
    for (let q = 0; q < 12; q++) { x += a[q] * b[q]; y += a[12 + q] * b[12 + q]; }
    return 1 - (0.78 * x + 0.22 * y);
  };
  // DTW por filas guardando solo de dónde se vino (0 diagonal, 1 arriba, 2 izquierda).
  const from = new Uint8Array(n * m);
  let prev = new Float64Array(m), cur = new Float64Array(m);
  for (let j = 0; j < m; j++) { const c = cost(0, j); prev[j] = (j ? prev[j - 1] : 0) + c; from[j] = 2; }
  for (let i = 1; i < n; i++) {
    const row = i * m;
    for (let j = 0; j < m; j++) {
      const c = cost(i, j);
      let best = prev[j] + c, how = 1;                       // la pista avanza, la original no
      if (j) {
        const d = prev[j - 1] + c * 1;                         // las dos avanzan
        if (d <= best) { best = d; how = 0; }
        const l = cur[j - 1] + c;                              // la original avanza, la pista no
        if (l < best) { best = l; how = 2; }
      }
      cur[j] = best; from[row + j] = how;
    }
    [prev, cur] = [cur, prev];
  }
  // Camino de vuelta: para cada cuadro de la pista, el promedio de la original.
  const sum = new Float64Array(n), cnt = new Uint32Array(n), match = new Float64Array(n);
  let i = n - 1, j = m - 1;
  while (i >= 0 && j >= 0) {
    sum[i] += j; cnt[i]++;
    if (rot[i] && refFrames[j]) match[i] = Math.max(match[i], 1 - cost(i, j));
    const how = from[i * m + j];
    if (i === 0 && j === 0) break;
    if (how === 0) { i--; j--; } else if (how === 1) i--; else j--;
  }
  const raw = Array.from(sum, (s, k) => cnt[k] ? s / cnt[k] * HOP_S : 0);
  // Calidad: parte de los cuadros con armonía que encajan bien.
  let good = 0, harm = 0;
  for (let k = 0; k < n; k++) if (rot[k]) { harm++; if (match[k] > 0.7) good++; }
  const quality = harm ? good / harm : 0;
  // Se resume cada `step` segundos (menos datos que guardar).
  const per = Math.max(1, Math.round(step / HOP_S)), map = [];
  for (let k = 0; k < n; k += per) map.push(+raw[k].toFixed(2));
  return { map, step: per * HOP_S, quality, shift: shift > 6 ? shift - 12 : shift };
}

/** Segundo de la original que suena en el segundo `t` de la pista. */
export function mapTime(map, step, t) {
  if (!map?.length) return t;
  const x = t / step, k = Math.floor(x);
  if (k >= map.length - 1) return map.at(-1) + (t - (map.length - 1) * step);
  if (k < 0) return map[0];
  return map[k] + (map[k + 1] - map[k]) * (x - k);
}
