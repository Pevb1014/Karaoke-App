// node tests/music.test.js — mide precisión y demora del seguidor musical.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FeatureExtractor, Smoother, Follower, VerseCursor, SeqFollower, SeqCursor, analyze, pack, unpack, N, HOP, SR, HOP_S } from '../js/music-engine.js';
import { makeSong, render, truthAt } from './synth.js';

const song = makeSong(11, 'IABABCBO'); // I 0-4, A 4-12, B 12-20, A 20-28, B 28-36, C 36-44, B 44-52, O 52-56
const sectionStarts = []; { let t = 0; for (const c of song.plan) { const len = c === 'I' || c === 'O' ? 4 : 8; sectionStarts.push({ c, t, len }); t += len; } }
// Posiciones musicalmente idénticas (mismo tipo de sección y mismo desfase).
function equivalents(ref) {
  const s = sectionStarts.find(x => ref >= x.t && ref < x.t + x.len); if (!s) return [ref];
  return sectionStarts.filter(x => x.c === s.c).map(x => x.t + (ref - s.t));
}

let refFrames;
async function reference() {
  if (!refFrames) refFrames = unpack(pack(await analyze(render(song, { noise: 0.003 }).samples, { yieldEvery: 0 })));
  return refFrames;
}

async function run(opts, followerOpts = {}, Cls = Follower, { post, rms = false } = {}) {
  const ref = await reference();
  const live = render(song, { timbre: [1, .8, .2, .4, .1, .2], noise: 0.02, voice: 0.6, seed: 9, ...opts });
  if (post) post(live.samples);
  const fx = new FeatureExtractor(), sm = new Smoother(), f = new Cls(ref, followerOpts);
  const buf = new Float32Array(N), rows = [];
  let cpu = 0;
  for (let i = 0; (i * HOP + N) <= live.samples.length; i++) {
    buf.set(live.samples.subarray(i * HOP, i * HOP + N));
    const t0 = performance.now();
    let e = 0; if (rms) for (let k = 0; k < N; k++) e += buf[k] * buf[k];
    const est = f.push(sm.push(fx.compute(buf)), false, rms ? Math.sqrt(e / N) : undefined);
    cpu += performance.now() - t0;
    const at = (i * HOP + N) / SR, truth = truthAt(live.truth, at - 0.128);
    const err = truth == null ? null : Math.min(...equivalents(truth).map(e => Math.abs(e - est.seconds)));
    rows.push({ at, truth, est, err });
  }
  return { rows, cpuPerFrame: cpu / rows.length, follower: f };
}
function summary(rows, from = 3) {
  const r = rows.filter(x => x.at >= from && x.err != null);
  const ok = r.filter(x => x.est.locked && x.err < 0.75).length;
  return { acc: ok / r.length, frames: r.length };
}
// Lo que ve el cantante: verso mostrado (versos cada 4 s) frente al real.
// Cuenta los segundos mostrando un verso equivocado (margen de ±0,6 s en
// los cambios de verso).
function display(rows, Cur = VerseCursor) {
  const marks = Array.from({ length: 14 }, (_, i) => i * 4), c = new Cur(marks);
  let wrong = 0;
  for (const x of rows) {
    c.update(x.est);
    if (x.truth == null) continue;
    const ok = equivalents(x.truth).flatMap(e => [-0.6, 0, 0.6].map(d => c.verseAt(e + c.lead + d)));
    if (!ok.includes(c.index)) wrong += HOP_S;
  }
  return wrong;
}
// Segundos desde `t` hasta que el error baja de 1 s de forma estable.
function relock(rows, t) {
  const after = rows.filter(x => x.at >= t);
  for (let i = 0; i < after.length; i++) if (after.slice(i, i + 4).every(x => x.err != null && x.err < 1 && x.est.locked)) return after[i].at - t;
  return Infinity;
}

test('misma versión, otro timbre, con voz y ruido', async () => {
  const { rows, cpuPerFrame } = await run({});
  const s = summary(rows);
  assert.ok(display(rows) < 0.5);
  console.log('  igual:', s, 'verso equivocado', display(rows).toFixed(2), 's, enganche inicial', relock(rows, 0).toFixed(2), 's · CPU/cuadro', cpuPerFrame.toFixed(2), 'ms');
  assert.ok(s.acc > 0.9);
});
for (const rate of [0.85, 1.15]) test('tempo ' + rate + '×', async () => {
  const { rows } = await run({ map: [{ from: 0, to: song.duration, rate }] });
  const s = summary(rows); console.log('  tempo', rate, s, 'verso equivocado', display(rows).toFixed(2), 's');
  assert.ok(display(rows) < 1);
  assert.ok(s.acc > 0.85);
});
test('banda en otro tono (+2 semitonos)', async () => {
  const { rows, follower } = await run({ shift: 2 });
  const s = summary(rows, 8); console.log('  +2 st:', s, 'tono detectado', follower.last.shift, 'enganche', relock(rows, 0).toFixed(2), 's');
  assert.equal(follower.last.shift, 2);
  assert.ok(s.acc > 0.85);
});
test('pausa de 4 s y retoma (modo en orden)', async () => {
  const { rows } = await run({ map: [{ from: 0, to: 22, rate: 1 }, { pause: 4 }, { from: 22, to: 56, rate: 1 }] }, {}, SeqFollower);
  const s = summary(rows); const r = relock(rows, 26);
  console.log('  pausa en orden:', s, 'reenganche', r.toFixed(2), 's', 'verso equivocado', display(rows, SeqCursor).toFixed(2), 's');
  assert.ok(display(rows, SeqCursor) < 1);
  // Este ruido sintético conserva algo de armonía, así que no se reconoce
  // como pausa: la letra sigue «a ritmo» (como un karaoke) sin pasar más de
  // un verso, y al volver la banda se corrige sola. (Con ruido de gente real
  // —benchmark con canciones— sí detecta la pausa y vuelve al punto.)
  const during = rows.filter(x => x.at > 22.6 && x.at < 26);
  assert.ok(during.every(x => x.est.seconds < 22 + 4));
  assert.ok(r < 1.5);
});
test('le bajan casi todo el volumen 9 s y lo vuelven a subir: alcanza a la canción', async () => {
  // La música sigue sonando (casi muda) de 18 a 27 s; al subir el volumen la
  // letra debe saltar a donde va la canción, no seguir desde donde quedó.
  const { rows } = await run({}, {}, SeqFollower, { rms: true, post: x => { for (let i = 18 * SR; i < 27 * SR; i++) x[i] *= 0.003; } });
  const r = relock(rows, 27);
  console.log('  volumen abajo y arriba: reenganche', r.toFixed(2), 's');
  assert.ok(r < 2.5);
  const after = rows.filter(x => x.at > 30 && x.err != null);
  assert.ok(after.filter(x => x.err < 1).length / after.length > 0.95);
});
test('repiten el coro (salto atrás 44→36)', async () => {
  const { rows } = await run({ map: [{ from: 0, to: 44, rate: 1 }, { from: 36, to: 56, rate: 1 }] });
  const r = relock(rows, 44); console.log('  salto atrás: reenganche', r.toFixed(2), 's', summary(rows), 'verso equivocado', display(rows).toFixed(2), 's');
  assert.ok(display(rows) < 2);
  assert.ok(r < 3);
});
test('se saltan una parte (14→38)', async () => {
  const { rows } = await run({ map: [{ from: 0, to: 14, rate: 1 }, { from: 38, to: 56, rate: 1 }] });
  // El acorde de destino también aparece en otras secciones: hay ambigüedad
  // real. Lo importante es no mostrar un verso equivocado mientras dura.
  const r = relock(rows, 14), w = display(rows); console.log('  salto adelante: reenganche', r.toFixed(2), 's', summary(rows), 'verso equivocado', w.toFixed(2), 's');
  assert.ok(r < 5);
  assert.ok(w < 3);
});
test('VerseCursor: avanza ya, filtra saltos y bordes', () => {
  const c = new VerseCursor([0, 4, 8, 12, 16], { lead: 0.5, confirmFrames: 3 });
  assert.equal(c.update({ seconds: 3.6, confidence: 0.9 }), 1); // anticipación
  assert.equal(c.update({ seconds: 3.4, confidence: 0.9 }), null); // borde: no retrocede
  assert.equal(c.update({ seconds: 2.5, confidence: 0.9 }), null); // claramente antes: confirma…
  assert.equal(c.update({ seconds: 2.6, confidence: 0.9 }), null);
  assert.equal(c.update({ seconds: 2.7, confidence: 0.9 }), 0);
  assert.equal(c.update({ seconds: 3.6, confidence: 0.9 }), 1);
  assert.equal(c.update({ seconds: 13, confidence: 0.9 }), null);
  assert.equal(c.update({ seconds: 13, confidence: 0.9 }), null);
  assert.equal(c.update({ seconds: 13, confidence: 0.9 }), 3);
  assert.equal(c.update({ seconds: 1, confidence: 0.2 }), null); // baja confianza
});

// La banda cambia de velocidad dentro de la canción (no a tempo constante).
test('tempo variable: frena, acelera y vuelve (cambios bruscos)', async () => {
  const map = [{ from: 0, to: 14, rate: 0.8 }, { from: 14, to: 30, rate: 1.2 }, { from: 30, to: 44, rate: 0.9 }, { from: 44, to: 56, rate: 1.15 }];
  const { rows } = await run({ map });
  const s = summary(rows), w = display(rows);
  console.log('  tempo variable brusco:', s, 'verso equivocado', w.toFixed(2), 's');
  assert.ok(s.acc > 0.85);
  assert.ok(w < 1);
});
test('tempo variable: acelera y frena poco a poco (cada 2 s)', async () => {
  const map = []; let t = 0, k = 0;
  while (t < 56) { const rate = 1 + 0.2 * Math.sin(k++ / 3); const to = Math.min(56, t + 2); map.push({ from: t, to, rate }); t = to; }
  const { rows } = await run({ map });
  const s = summary(rows), w = display(rows);
  console.log('  tempo variable gradual (0,8×–1,2×):', s, 'verso equivocado', w.toFixed(2), 's');
  assert.ok(s.acc > 0.85);
  assert.ok(w < 1);
});

/* ── Modo «en orden» (el de la app por defecto) ── */
for (const [name, opts, minAcc] of [
  ['igual', {}, 0.9],
  ['tempo 0,85×', { map: [{ from: 0, to: 56, rate: 0.85 }] }, 0.85],
  ['tempo 1,15×', { map: [{ from: 0, to: 56, rate: 1.15 }] }, 0.85],
  ['tempo variable brusco', { map: [{ from: 0, to: 14, rate: 0.8 }, { from: 14, to: 30, rate: 1.2 }, { from: 30, to: 44, rate: 0.9 }, { from: 44, to: 56, rate: 1.15 }] }, 0.85],
  ['otro tono (+2)', { shift: 2 }, 0.85],
]) test('en orden: ' + name, async () => {
  const { rows, cpuPerFrame } = await run(opts, {}, SeqFollower);
  const s = summary(rows, 8), w = display(rows, SeqCursor);
  console.log('  en orden ' + name + ':', s, 'verso equivocado', w.toFixed(2), 's · CPU/cuadro', cpuPerFrame.toFixed(2), 'ms');
  assert.ok(s.acc > minAcc);
  assert.ok(w < 1.5);
});
test('SeqCursor: solo avanza de a uno y nunca retrocede solo', () => {
  const c = new SeqCursor([0, 4, 8, 12], { lead: 0.5 });
  assert.equal(c.update({ seconds: 3.6 }), 1);
  assert.equal(c.update({ seconds: 1 }), null);       // no retrocede
  assert.equal(c.update({ seconds: 11.8 }), 2);       // de a un verso
  assert.equal(c.update({ seconds: 11.8 }), 3);
  assert.equal(c.update({ seconds: 20 }), null);      // fin
  c.set(2);
  assert.equal(c.update({ seconds: 5, silent: true, rewound: true }), 1); // la banda paró antes: deshace
});

test('en orden con vigilante: repiten una parte (44→36) y la letra vuelve sola', async () => {
  const { rows, follower } = await run({ map: [{ from: 0, to: 44, rate: 1 }, { from: 36, to: 56, rate: 1 }] }, {}, SeqFollower, { rms: true });
  const r = relock(rows, 44), w = display(rows, SeqCursor);
  console.log('  en orden, repiten: reenganche', r.toFixed(2), 's, saltos', follower.jumps, ', verso equivocado', w.toFixed(2), 's');
  assert.ok(follower.jumps >= 1);
  // Confirmar el salto toma ~3 s en canciones reales; en esta sintética, con
  // secciones muy parecidas, ~6 s.
  assert.ok(r < 7.5);
  assert.ok(w < 7.5);
});
test('en orden con vigilante: sin cambios de estructura no salta nunca', async () => {
  for (const opts of [{}, { map: [{ from: 0, to: song.duration, rate: 0.9 }] }]) {
    const { follower, rows } = await run(opts, {}, SeqFollower, { rms: true });
    assert.equal(follower.jumps, 0);
    assert.ok(display(rows, SeqCursor) < 1);
  }
});
test('VerseCursor: entre versos con la misma letra elige el más cercano', () => {
  const c = new VerseCursor([0, 4, 8, 12, 16, 20], { lead: 0, texts: ['a', 'Coro', 'b', 'c', 'coro', 'd'] });
  c.set(3);
  // La música dice «verso 1» (coro); la copia más cercana es la 4.
  for (let k = 0; k < 4; k++) c.update({ seconds: 5, confidence: 1 });
  assert.equal(c.index, 4);
});
