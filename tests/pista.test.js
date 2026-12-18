// node --test tests/pista.test.js — emparejar una pista sin voz con la original.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/music-engine.js';
import { alignTrack, mapTime } from '../js/pista.js';
import { makeSong, render, truthAt } from './synth.js';

const song = makeSong(11, 'IABABCBO');

async function check(opts, label) {
  const ref = await analyze(render(song, { noise: 0.003, voice: 0.6 }).samples, { yieldEvery: 0 });
  const live = render(song, { timbre: [1, .7, .3, .2], noise: 0.004, voice: 0, seed: 5, ...opts });
  const track = await analyze(live.samples, { yieldEvery: 0 });
  const t0 = performance.now();
  const r = alignTrack(ref, track);
  const ms = performance.now() - t0;
  let ok = 0, n = 0;
  for (let t = 1; t < live.duration - 1; t += 0.25) {
    const truth = truthAt(live.truth, t); if (truth == null) continue;
    n++; if (Math.abs(mapTime(r.map, r.step, t) - truth) < 0.5) ok++;
  }
  console.log(`  ${label}: ${(100 * ok / n).toFixed(0)}% a menos de 0,5 s · calidad ${(r.quality * 100).toFixed(0)}% · tono ${r.shift} · ${ms.toFixed(0)} ms`);
  return { acc: ok / n, r };
}

test('pista igual a la original (sin voz)', async () => {
  const { acc } = await check({}, 'igual');
  assert.ok(acc > 0.95);
});
test('pista más rápida, con 3 s de silencio al inicio y en otro tono', async () => {
  const { acc, r } = await check({ map: [{ pause: 3 }, { from: 0, to: song.duration, rate: 1.06 }], shift: 2 }, 'distinta');
  assert.ok(acc > 0.9);
  assert.equal(r.shift, 2);
});
test('pista que se salta la intro y repite el último coro', async () => {
  const { acc } = await check({ map: [{ from: 4, to: 52, rate: 0.97 }, { from: 44, to: 56, rate: 0.97 }] }, 'recortada');
  // Una repetición que la original no tiene no se puede ubicar en un solo
  // camino hacia adelante: basta con acertar en lo demás.
  assert.ok(acc > 0.75);
});
test('mapTime interpola y extiende al final', () => {
  assert.equal(mapTime([0, 1, 2], 0.5, 0.25), 0.5);
  assert.equal(mapTime([0, 1, 2], 0.5, 2), 3);
  assert.equal(mapTime(null, 0.5, 7), 7);
});
