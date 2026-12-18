// Alineación forzada: ubica cada verso de una letra conocida dentro de la
// transcripción (con tiempos por palabra) que Whisper saca del audio.
// También verifica la letra: cobertura, versos que no se oyen y partes que
// se cantan repetidas sin estar escritas. Sin dependencias de la interfaz.

import { words } from './text-match.js';

/** Ruido típico de Whisper sobre música que no es letra. */
const NOISE = /^[\[(].*[\])]$|^(música|musica|music|aplausos|risas)$/i;
const HALLUCINATION = /subt[ií]tulos|amara\.org|gracias por ver|suscr[ií]bete/i;

/** Normalización fonética sencilla del español: lo que suena igual, igual. */
export function sound(w) {
  return w.replace(/ch/g, '1').replace(/h/g, '').replace(/1/g, 'ch')
    .replace(/qu([ei])/g, 'k$1').replace(/gu([ei])/g, 'g$1').replace(/c([ei])/g, 's$1').replace(/c/g, 'k')
    .replace(/z/g, 's').replace(/v/g, 'b').replace(/ll/g, 'y').replace(/y$/, 'i').replace(/x/g, 'ks')
    .replace(/(.)\1+/g, '$1');
}

function lev(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(cur[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = cur;
  }
  return row[b.length];
}

/** Parecido 0..1 entre dos palabras ya normalizadas. */
export function wordSim(a, b) {
  if (a === b) return 1;
  const n = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) <= 2) return 0;
  return Math.max(0, 1 - lev(a, b) / n);
}

/** Limpia la salida de Whisper: [{w, s, e}] → palabras normalizadas con tiempos. */
export function cleanTranscript(chunks) {
  const out = [];
  for (const c of chunks || []) {
    const raw = String(c.w ?? c.text ?? '').trim();
    if (!raw || NOISE.test(raw) || HALLUCINATION.test(raw)) continue;
    const s = +c.s, e = +(c.e ?? c.s);
    for (const w of words(raw)) out.push({ raw, w, k: sound(w), s, e: Math.max(s, e) });
  }
  out.sort((a, b) => a.s - b.s);
  return out;
}

/**
 * Whisper alarga la primera palabra de cada frase hasta cubrir el silencio
 * previo; el final de la palabra sí es fiable. Estimamos su inicio real.
 */
function startOf(t) {
  const guess = 0.1 + 0.07 * t.w.length;
  return Math.max(t.s, t.e - guess);
}

const SHORT = 0.45; // peso de palabras de 1–2 letras (de, la, y…)

/**
 * Alineación global letra↔transcripción (Needleman-Wunsch semi-global:
 * los extremos de la transcripción son gratis, p. ej. intro instrumental).
 * @returns {Int32Array} para cada palabra de la letra, el índice en la
 *   transcripción o -1; y las similitudes.
 */
function alignWords(L, T) {
  const n = L.length, m = T.length, W = m + 1;
  const GAP_T = -0.3, GAP_L = -0.5;
  const score = new Float32Array((n + 1) * W), back = new Uint8Array((n + 1) * W);
  for (let i = 1; i <= n; i++) { score[i * W] = i * GAP_L; back[i * W] = 2; }
  for (let j = 1; j <= m; j++) { score[j] = 0; back[j] = 3; } // inicio libre
  const simAt = new Float32Array((n + 1) * W);
  for (let i = 1; i <= n; i++) {
    const a = L[i - 1];
    for (let j = 1; j <= m; j++) {
      const b = T[j - 1];
      const sim = wordSim(a.k, b.k), wt = a.k.length <= 2 ? SHORT : 1;
      simAt[i * W + j] = sim;
      const sub = sim >= 0.55 ? (sim * 2 - 0.6) * wt : -0.8;
      const d = score[(i - 1) * W + j - 1] + sub, u = score[(i - 1) * W + j] + GAP_L, l = score[i * W + j - 1] + (i === n ? 0 : GAP_T);
      if (d >= u && d >= l) { score[i * W + j] = d; back[i * W + j] = sim >= 0.55 ? 1 : 4; }
      else if (u >= l) { score[i * W + j] = u; back[i * W + j] = 2; }
      else { score[i * W + j] = l; back[i * W + j] = 3; }
    }
  }
  const map = new Int32Array(n).fill(-1), sims = new Float32Array(n);
  let i = n, j = m;
  while (i > 0 && j > 0) {
    const b = back[i * W + j];
    if (b === 1) { map[i - 1] = j - 1; sims[i - 1] = simAt[i * W + j]; i--; j--; }
    else if (b === 4) { i--; j--; }
    else if (b === 2) i--;
    else j--;
  }
  return { map, sims };
}

/** Mejor coincidencia local de un verso dentro de un tramo de la transcripción. */
function localMatch(lineW, T, from, to) {
  let best = null;
  for (let st = from; st < to; st++) {
    let j = st, got = 0, total = 0, first = -1, last = -1;
    for (const a of lineW) {
      const wt = a.k.length <= 2 ? SHORT : 1; total += wt;
      for (let x = j; x < Math.min(to, j + 3); x++) {
        const sim = wordSim(a.k, T[x].k);
        if (sim >= 0.6) { got += wt * sim; if (first < 0) first = x; last = x; j = x + 1; break; }
      }
    }
    const cov = total ? got / total : 0;
    if (first === st && (!best || cov > best.cov)) best = { cov, first, last };
  }
  return best;
}

/**
 * @param {string[]} lines versos de la letra (puede estar vacía)
 * @param {{w:string,s:number,e:number}[]} chunks palabras de Whisper con tiempos
 * @param {{duration?:number}} [opt]
 * @returns {{
 *   marks: number[]|null, lines: {start:number, conf:number, state:'ok'|'weak'|'none'}[],
 *   coverage:number, heard:number, verdict:'ok'|'partial'|'mismatch'|'novoice',
 *   repeats: {after:number, items:{line:number, start:number}[]}[],
 *   expanded: {lines:string[], marks:number[]}|null, draft: {lines:string[], marks:number[]}|null
 * }}
 */
export function alignLyrics(lines, chunks, opt = {}) {
  const T = cleanTranscript(chunks);
  const draft = T.length ? draftFromWords(T) : null;
  const base = { marks: null, lines: [], coverage: 0, heard: T.length, repeats: [], expanded: null, draft };
  if (T.length < 6) return { ...base, verdict: 'novoice' };
  if (!lines.length) return { ...base, verdict: 'ok' };

  const L = [], lineOf = [];
  lines.forEach((ln, li) => { for (const w of words(ln)) { L.push({ w, k: sound(w) }); lineOf.push(li); } });
  const { map, sims } = alignWords(L, T);

  // Por verso: confianza y primer ancla.
  const info = lines.map(() => ({ wt: 0, got: 0, anchor: -1, before: 0, start: null, conf: 0, state: 'none' }));
  for (let k = 0; k < L.length; k++) {
    const it = info[lineOf[k]], wt = L[k].k.length <= 2 ? SHORT : 1;
    it.wt += wt;
    if (map[k] >= 0) {
      it.got += wt * sims[k];
      if (it.anchor < 0 && (L[k].k.length > 2 || sims[k] === 1)) it.anchor = map[k];
    } else if (it.anchor < 0) it.before++;
  }
  const used = new Set(); for (const j of map) if (j >= 0) used.add(j);
  let coveredWt = 0, totalWt = 0;
  for (const it of info) {
    it.conf = it.wt ? it.got / it.wt : 0;
    coveredWt += it.got; totalWt += it.wt;
    if (it.anchor >= 0 && it.conf >= 0.25) {
      // Las primeras palabras mal oídas siguen en la transcripción, sin pareja:
      // si están pegadas al ancla, el verso empieza en ellas.
      let j = it.anchor, left = it.before * 3;
      while (left > 0 && j > 0 && !used.has(j - 1) && T[j].s - T[j - 1].e < 0.5) { j--; left--; }
      const prevEnd = j > 0 ? T[j - 1].e : 0;
      it.first = j;
      it.start = Math.max(prevEnd, startOf(T[j]) - (j === it.anchor ? 0.28 * it.before : 0), 0);
      it.state = it.conf >= 0.5 ? 'ok' : 'weak';
    }
  }
  const coverage = totalWt ? coveredWt / totalWt : 0;
  if (coverage < 0.2) return { ...base, coverage, verdict: 'mismatch', lines: info.map(x => ({ start: x.start ?? 0, conf: x.conf, state: 'none' })) };

  // Anclas fuera de orden: se descartan las de menor confianza.
  for (let i = 0; i < info.length; i++) {
    if (info[i].start == null) continue;
    for (let p = i - 1; p >= 0; p--) {
      if (info[p].start == null) continue;
      if (info[p].start >= info[i].start) { const drop = info[p].conf < info[i].conf ? p : i; info[drop].start = null; info[drop].state = 'none'; }
      break;
    }
  }
  const marks = interpolate(info, lines, opt.duration || T.at(-1).e + 2);

  // Partes cantadas que no están escritas (p. ej. coro repetido).
  // Cada verso se compara con su letra y también con cómo lo transcribió
  // Whisper la primera vez (suele equivocarse igual al repetirse).
  const lineW = lines.map(ln => words(ln).map(w => ({ w, k: sound(w) })));
  const heardW = info.map((it, i) => {
    if (it.state === 'none' || it.first == null) return [];
    const end = info.slice(i + 1).find(x => x.state !== 'none' && x.first != null)?.first ?? T.length;
    return T.slice(it.first, Math.min(end, it.first + lineW[i].length + 3));
  });
  const repeats = [];
  let j = 0;
  while (j < T.length) {
    if (used.has(j)) { j++; continue; }
    let r = j; while (r < T.length && !used.has(r)) r++;
    if (r - j >= 4) {
      const after = lastLineBefore(marks, T[j].s);
      const items = [];
      let p = j;
      while (p < r) {
        let best = null;
        lineW.forEach((lw, li) => {
          if (lw.length < 3) return;
          for (const ref of [lw, heardW[li]]) {
            if (ref.length < 3) continue;
            const m = localMatch(ref, T, p, Math.min(r, p + ref.length * 2 + 2));
            if (m && m.cov >= 0.6) { const rank = m.cov - 0.1 * (m.first - p); if (!best || rank > best.rank) best = { ...m, rank, line: li }; }
          }
        });
        if (!best) { p++; continue; }
        // El verso anterior suele venir justo antes (coro completo): se le
        // exige menos parecido si ocupa el hueco previo.
        const gapFrom = items.length ? items.at(-1).last + 1 : j, prevLine = best.line - 1;
        if (best.first - gapFrom >= 3 && prevLine >= 0 && lineW[prevLine].length >= 3 && items.at(-1)?.line !== prevLine) {
          const m = localMatch(lineW[prevLine], T, gapFrom, best.first);
          if (m && m.cov >= 0.45) items.push({ line: prevLine, first: m.first, last: m.last });
        }
        items.push({ line: best.line, first: best.first, last: best.last });
        p = best.last + 1;
      }
      // No es repetición si cae donde ya está ese mismo verso (solo se oyó a medias).
      const real = items.map(it => ({ line: it.line, start: +startOf(T[it.first]).toFixed(2) }))
        .filter(it => !(it.start >= marks[it.line] - 1.5 && it.start < (marks[it.line + 1] ?? marks[it.line] + 6)));
      if (real.length) repeats.push({ after, items: real });
    }
    j = r;
  }

  let expanded = null;
  if (repeats.length) {
    const outL = [], outM = [];
    const ins = new Map(); for (const r of repeats) ins.set(r.after, [...(ins.get(r.after) || []), ...r.items]);
    for (const it of ins.get(-1) || []) { outL.push(lines[it.line]); outM.push(it.start); }
    lines.forEach((ln, i) => {
      outL.push(ln); outM.push(marks[i]);
      for (const it of ins.get(i) || []) { outL.push(lines[it.line]); outM.push(it.start); }
    });
    const order = outM.map((t, i) => i).sort((a, b) => outM[a] - outM[b]);
    expanded = { lines: order.map(i => outL[i]), marks: monotone(order.map(i => outM[i])) };
  }

  const okLines = info.filter(x => x.state === 'ok').length;
  return {
    ...base, marks, coverage, repeats, expanded,
    lines: info.map((x, i) => ({ start: marks[i], conf: +x.conf.toFixed(2), state: x.state })),
    verdict: okLines >= info.length * 0.7 && coverage >= 0.5 ? 'ok' : 'partial',
  };
}

function lastLineBefore(marks, t) {
  let k = -1; for (let i = 0; i < marks.length; i++) if (marks[i] <= t) k = i; return k;
}

function monotone(m, gap = 0.2) {
  const out = m.map(x => +(+x).toFixed(2));
  for (let i = 1; i < out.length; i++) if (out[i] < out[i - 1] + gap) out[i] = +(out[i - 1] + gap).toFixed(2);
  return out;
}

/** Rellena versos sin ancla repartiendo el tiempo según su número de palabras. */
function interpolate(info, lines, duration) {
  const n = info.length, size = lines.map(l => Math.max(1, words(l).length));
  const known = info.map((x, i) => x.start != null ? i : -1).filter(i => i >= 0);
  const out = info.map(x => x.start);
  if (!known.length) return monotone(lines.map((_, i) => duration * i / n));
  // Ritmo de esta canción (s por palabra), aprendido de versos seguidos ubicados.
  const rates = [];
  for (let i = 0; i + 1 < n; i++) {
    if (info[i].state === 'ok' && info[i + 1].state === 'ok') { const d = info[i + 1].start - info[i].start; if (d > 0.5 && d < 10) rates.push(d / size[i]); }
  }
  rates.sort((a, b) => a - b);
  const pace = rates.length >= 3 ? Math.min(1, Math.max(0.2, rates[rates.length >> 1])) : 0.4;
  const len = i => size[i] * pace;
  // Antes de la primera ancla.
  for (let i = known[0] - 1; i >= 0; i--) out[i] = Math.max(0, out[i + 1] - len(i));
  // Entre anclas: si caben a ritmo normal, la primera mitad sigue a la ancla
  // anterior y la otra mitad precede a la siguiente (en medio suele haber un
  // tramo instrumental). Si no caben, se reparte en proporción.
  for (let q = 0; q < known.length - 1; q++) {
    const a = known[q], b = known[q + 1]; if (b - a < 2) continue;
    let need = 0; for (let i = a; i < b; i++) need += len(i);
    const span = out[b] - out[a];
    if (span > need * 1.3) {
      const k = b - a - 1, fwd = k >> 1;
      for (let i = a + 1; i <= a + fwd; i++) out[i] = out[i - 1] + len(i - 1);
      for (let i = b - 1; i > a + fwd; i--) out[i] = out[i + 1] - len(i);
    } else {
      let tot = 0; for (let i = a; i < b; i++) tot += size[i];
      let acc = 0;
      for (let i = a + 1; i < b; i++) { acc += size[i - 1]; out[i] = out[a] + span * acc / tot; }
    }
  }
  // Después de la última.
  for (let i = known.at(-1) + 1; i < n; i++) out[i] = Math.min(duration - 0.5, out[i - 1] + len(i - 1));
  return monotone(out);
}

/** Sin letra: arma versos con la transcripción, cortando en pausas y signos. */
export function draftFromWords(T) {
  const lines = [], marks = [];
  let cur = [], start = 0;
  const flush = () => {
    if (!cur.length) return;
    let txt = cur.join(' ').replace(/\s+([,.;:!?])/g, '$1').replace(/[,;:]$/, '').trim();
    txt = txt.charAt(0).toUpperCase() + txt.slice(1);
    lines.push(txt); marks.push(start); cur = [];
  };
  let lastRaw = null;
  for (let i = 0; i < T.length; i++) {
    const t = T[i], prev = T[i - 1];
    if (t.raw === lastRaw && prev && prev.s === t.s) continue; // mismo trozo con varias palabras
    const s = startOf(t);
    const pause = prev && s - prev.e > 0.7;
    const punct = prev && /[.!?;,]$/.test(prev.raw) && cur.length >= 4;
    if (cur.length && (pause || punct || cur.length >= 10)) flush();
    if (!cur.length) start = +s.toFixed(2);
    cur.push(t.raw.replace(/^[¿¡]?/, m => m)); lastRaw = t.raw;
  }
  flush();
  return { lines, marks: monotone(marks) };
}

/**
 * Whisper a veces entra en bucle y repite una frase decenas de veces. Deja
 * como mucho dos repeticiones seguidas de cualquier grupo de 1–8 palabras.
 * @returns {{chunks: any[], looped: boolean}}
 */
export function deloop(chunks) {
  const out = [], key = c => words(c.text).join(' ');
  let looped = false;
  for (let i = 0; i < chunks.length;) {
    let skip = 0;
    for (let n = 1; n <= 8 && !skip; n++) {
      if (out.length < 2 * n) continue;
      // ¿Lo que viene repite por tercera vez el grupo de n palabras anterior?
      let same = true;
      for (let k = 0; k < n && same; k++) {
        const a = key(out[out.length - n + k]), b = key(out[out.length - 2 * n + k]), c = chunks[i + k] && key(chunks[i + k]);
        same = a === b && a === c;
      }
      if (same) { skip = n; while (chunks[i + skip + n - 1] && Array.from({ length: n }, (_, k) => key(chunks[i + skip + k]) === key(chunks[i + k])).every(Boolean)) skip += n; }
    }
    if (skip) { looped = true; i += skip; continue; }
    out.push(chunks[i]); i++;
  }
  return { chunks: out, looped };
}

/**
 * Transcribe una canción entera por ventanas de 30 s (solapadas 6 s) con
 * tiempos por palabra. Las zonas donde Whisper falla (solo «[Música]», o en
 * bucle repitiendo una frase) se vuelven a escuchar en trozos de 12 s.
 * @param {(seg: Float32Array) => Promise<{text:string, timestamp:number[]}[]>} run
 * @param {Float32Array} audio a 16 kHz
 * @param {(p:number)=>void} [onProgress]
 * @param {{done?: Object<string, any[]>, onWindow?: (key:string, chunks:any[]) => void}} [resume]
 *   tramos ya transcritos y aviso de cada tramo nuevo, para continuar tras una interrupción
 */
export async function transcribeSong(run, audio, onProgress = () => {}, { done = {}, onWindow } = {}) {
  const SR = 16000, total = audio.length / SR, bad = [];
  const pass = async (from, to, win, step, report) => {
    const out = [];
    for (let off = from; off < to; off += step) {
      const end = Math.min(total, off + win), seg = audio.subarray(Math.floor(off * SR), Math.floor(end * SR));
      if (seg.length < SR / 2) break;
      // Tramos ya hechos (si se interrumpió, p. ej. al suspender el celular) no se repiten.
      const key = off.toFixed(2) + '/' + win;
      let raw = done[key];
      if (!raw) { raw = (await run(seg) || []).map(c => ({ text: c.text, timestamp: c.timestamp })); onWindow?.(key, raw); }
      const { chunks, looped } = deloop(raw);
      if (looped) bad.push([off, end]);
      const last = end >= Math.min(to, total) - 0.01, pad = (win - step) / 2;
      const lo = off === from ? -Infinity : off + pad, hi = last ? Infinity : off + win - pad;
      for (const c of chunks) {
        const s = c.timestamp[0] + off, e = (c.timestamp[1] ?? c.timestamp[0]) + off, m = (s + e) / 2;
        if (m >= lo && m < hi && m >= from && m < to) out.push({ w: String(c.text).trim(), s: +s.toFixed(2), e: +e.toFixed(2) });
      }
      report?.(end);
      if (last) break;
    }
    return out;
  };
  const words0 = await pass(0, total, 30, 24, end => onProgress(0.75 * end / total));
  // Zonas a repetir: huecos largos sin palabras reales y ventanas en bucle.
  const real = words0.filter(x => !NOISE.test(x.w) && !HALLUCINATION.test(x.w));
  let zones = bad.slice();
  let prev = 0;
  for (const x of [...real, { s: total, e: total }]) { if (x.s - prev > 14) zones.push([prev, x.s]); prev = Math.max(prev, x.e); }
  zones.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const z of zones) { const m = merged.at(-1); if (m && z[0] <= m[1]) m[1] = Math.max(m[1], z[1]); else merged.push([...z]); }
  const extra = [], zoneTotal = merged.reduce((a, [f, t]) => a + t - f, 0) || 1;
  let zoneDone = 0;
  for (const [f, t] of merged) {
    const got = await pass(Math.max(0, f - 1), t, 12, 9, end => onProgress(0.75 + 0.25 * Math.min(1, (zoneDone + end - f) / zoneTotal)));
    extra.push(...got.filter(x => (x.s + x.e) / 2 > f && (x.s + x.e) / 2 < t));
    zoneDone += t - f;
  }
  onProgress(1);
  const keep = words0.filter(x => !merged.some(([f, t]) => (x.s + x.e) / 2 > f && (x.s + x.e) / 2 < t));
  return [...keep, ...extra].sort((a, b) => a.s - b.s);
}
