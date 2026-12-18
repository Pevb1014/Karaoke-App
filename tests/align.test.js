import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alignLyrics, sound, wordSim, transcribeSong, deloop } from '../js/align.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/whisper-base-words.json', import.meta.url)));
const sung = fx.sung, words = fx.words;
const maxErr = (marks, truth) => Math.max(...marks.map((t, i) => Math.abs(t - truth[i])));

test('normalización fonética', () => {
  assert.equal(sound('hay'), sound('ay'));
  assert.equal(sound('vaya'), sound('baya'));
  assert.equal(sound('quédate'.normalize('NFD').replace(/[\u0300-\u036f]/g, '')), 'kedate');
  assert.ok(wordSim(sound('amanecer'), sound('amaneser')) === 1);
});

test('tiempos de cada verso con la letra completa (±0,35 s)', () => {
  const lyr = sung.slice(0, 10);
  const r = alignLyrics(lyr.map(x => x.text), words, { duration: 80 });
  assert.equal(r.verdict, 'ok');
  const e = maxErr(r.marks, lyr.map(x => x.start));
  console.log('  error máximo', e.toFixed(2), 's · cobertura', r.coverage.toFixed(2));
  assert.ok(e < 0.35);
  assert.ok(r.marks.every((t, i) => !i || t > r.marks[i - 1]));
});

test('detecta el coro cantado de más y propone la letra completa', () => {
  const lyr = sung.slice(0, 10);
  const r = alignLyrics(lyr.map(x => x.text), words);
  assert.equal(r.repeats.length, 1);
  assert.deepEqual(r.repeats[0].items.map(x => x.line), [8, 9]);
  assert.equal(r.expanded.lines.length, 12);
  assert.ok(maxErr(r.expanded.marks, sung.map(x => x.start)) < 0.35);
});

test('coro escrito una sola vez: aparecen sus repeticiones', () => {
  const r = alignLyrics(sung.slice(0, 8).map(x => x.text), words);
  assert.deepEqual(r.repeats.flatMap(x => x.items.map(i => i.line)), [4, 5, 4, 5]);
  assert.equal(r.expanded.lines.length, 12);
  assert.ok(maxErr(r.expanded.marks, sung.map(x => x.start)) < 0.35);
});

test('verso escrito que no se canta queda marcado como no oído', () => {
  const lyr = sung.slice(0, 10).map(x => x.text);
  lyr.splice(3, 0, 'Esta línea no se canta en esta versión');
  const r = alignLyrics(lyr, words);
  assert.equal(r.lines[3].state, 'none');
  assert.ok(r.marks[3] > r.marks[2] && r.marks[3] < r.marks[4]);
});

test('letra de otra canción: no corresponde', () => {
  const r = alignLyrics(['Bésame bésame mucho', 'como si fuera esta noche la última vez', 'que tengo miedo a perderte', 'perderte después'], words);
  assert.equal(r.verdict, 'mismatch');
  assert.equal(r.marks, null);
});

test('sin letra: borrador desde la transcripción con tiempos', () => {
  const r = alignLyrics([], words);
  assert.ok(r.draft.lines.length >= 10);
  assert.ok(maxErr(r.draft.marks.slice(0, 4), sung.slice(0, 4).map(x => x.start)) < 0.35);
});

test('sin voz: lo dice', () => {
  const r = alignLyrics(['hola mundo'], [{ w: '[Música]', s: 0, e: 30 }, { w: '(Música)', s: 30, e: 60 }]);
  assert.equal(r.verdict, 'novoice');
});

test('transcripción por ventanas: sin duplicados y reintenta zonas dadas por «[Música]»', async () => {
  // Audio falso de 80 s: una «palabra» cada 2 s en tiempo absoluto. La ventana
  // que empieza en 48 s responde solo «[Música]» (falla típica de Whisper).
  const SR = 16000, audio = new Float32Array(80 * SR);
  const calls = [];
  const run = async seg => {
    const off = Math.round(seg.byteOffset / 4 / SR * 100) / 100, len = seg.length / SR;
    calls.push([off, len]);
    if (off === 48 && len === 30) return [{ text: '[Música]', timestamp: [0, 30] }];
    const out = [];
    for (let t = Math.ceil(off / 2) * 2; t < off + len - 0.4; t += 2) out.push({ text: 'w' + t, timestamp: [t - off, t - off + 0.3] });
    return out;
  };
  const words = await transcribeSong(run, audio);
  const names = words.map(x => x.w);
  assert.equal(new Set(names).size, names.length, 'sin palabras repetidas');
  for (let t = 0; t < 79; t += 2) assert.ok(names.includes('w' + t), 'falta w' + t);
  assert.ok(calls.some(([, len]) => len === 12), 'hubo segunda pasada fina');
});

test('corta los bucles de Whisper', () => {
  const ch = 'la llena que cruzar ser para la llena que cruzar ser para la llena que cruzar ser para la llena que cruzar fin'.split(' ').map((text, i) => ({ text, timestamp: [i, i + 0.2] }));
  const { chunks, looped } = deloop(ch);
  assert.ok(looped);
  assert.equal(chunks.map(c => c.text).join(' '), 'la llena que cruzar ser para la llena que cruzar ser para la llena que cruzar fin'); // el resto incompleto se queda
  const normal = 'no no no te vayas'.split(' ').map((text, i) => ({ text, timestamp: [i, i + 0.2] }));
  assert.equal(deloop(normal).chunks.map(c => c.text).join(' '), 'no no te vayas');
});
