// Coincidencia de texto reconocido con los versos. Tolera palabras mal oídas,
// saltos y repeticiones. Independiente de la interfaz.

export function words(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
}

export function canonical(s) {
  return String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).join('\n');
}

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(cur[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = cur;
  }
  return row[b.length];
}

function similarity(a, b) {
  if (a === b) return 1;
  if (Math.min(a.length, b.length) < 4) return 0;
  const d = editDistance(a, b);
  return d === 1 ? 0.78 : d === 2 && Math.min(a.length, b.length) >= 7 ? 0.65 : 0;
}

const COMMON = new Set('que para como con por una unos las los del pero este esta todo cuando donde porque'.split(' '));
const useful = w => w.length >= 3 && !COMMON.has(w);

/**
 * Busca el verso que mejor explica las últimas palabras oídas.
 * @param {string} spoken texto reconocido
 * @param {string[][]} reference palabras de cada verso
 * @param {number} current verso actual
 * @returns {{index:number, rank:number, base:number, n:number}|null}
 */
export function findMatch(spoken, reference, current) {
  const t = words(spoken).slice(-12);
  if (!t.length) return null;
  const hits = [];
  for (let index = 0; index < reference.length; index++) {
    const line = reference[index], delta = index - current, near = delta >= 0 && delta <= 3;
    let best = null;
    for (let end = t.length - 1; end >= Math.max(0, t.length - 2); end--) {
      for (let j = 0; j < line.length; j++) {
        const last = similarity(t[end], line[j]);
        if (last < 0.75) continue;
        let a = end, b = j, count = 1, strong = useful(line[j]) ? 1 : 0, exact = last === 1 ? 1 : 0, weight = last, gaps = 0;
        while (a > 0 && b > 0) {
          let pair = null;
          for (let x = 1; x <= Math.min(3, a); x++) for (let y = 1; y <= Math.min(4, b); y++) {
            const sim = similarity(t[a - x], line[b - y]);
            if (!sim) continue;
            const score = sim - 0.13 * (x + y - 2);
            if (!pair || score > pair.score) pair = { x, y, sim, score };
          }
          if (!pair) break;
          a -= pair.x; b -= pair.y; gaps += pair.x + pair.y - 2;
          count++; strong += +useful(line[b]); exact += +(pair.sim === 1); weight += pair.sim;
        }
        const single = count === 1 && near && delta <= 2 && end === t.length - 1 && exact && strong && line[j].length >= 6 && reference.filter(row => row.includes(line[j])).length === 1;
        if (!single && (count < 2 || !exact || !strong || (!near && (count < 3 || exact < 2 || end !== t.length - 1)))) continue;
        if (count === 2 && gaps > 0 && strong < 2) continue;
        const rank = weight + 0.38 * strong - 0.13 * gaps - 0.07 * Math.min(10, Math.abs(delta)) - (delta < 0 ? 0.55 : 0) - (t.length - 1 - end) * 2;
        if (!best || rank > best.rank) best = { index, rank, base: weight / (count + 0.25 * gaps), n: count };
      }
    }
    if (best) hits.push(best);
  }
  hits.sort((a, b) => b.rank - a.rank);
  return hits[0] || null;
}

/** ¿Dicen lo mismo dos listas de versos (ignorando tildes y signos)? */
export function sameLines(a, b) {
  return a.length === b.length && a.every((s, i) => words(s).join(' ') === words(b[i]).join(' '));
}
