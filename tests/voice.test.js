// node --test tests/voice.test.js — ubicar lo cantado en la letra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateSung, VoiceGate, VoiceAssist } from '../js/voice-assist.js';

const lines = ['La luna sale de noche', 'y el sol brilla en el día', 'canto para ti mi amor', 'mi corazón no te olvida', 'la luna sale de noche', 'y el sol brilla en el día', 'adiós mi tierra querida', 'me voy pero volveré'];
const marks = [5, 9, 13, 17, 21, 25, 29, 33];

test('lo oído ubica el verso y por dónde va', () => {
  const m = locateSung('sale de noche y el sol brilla', lines, marks, 0);
  assert.equal(m.verse, 1);
  assert.ok(m.seconds > 9 && m.seconds < 13);
});
test('tolera palabras mal oídas (como suena el canto)', () => {
  const m = locateSung('canto pa ti mi amol mi corason no', lines, marks, 1);
  assert.equal(m.verse, 3);
});
test('partes repetidas: elige la más cercana hacia adelante', () => {
  assert.equal(locateSung('la luna sale de noche', lines, marks, 3).verse, 4);
  assert.equal(locateSung('la luna sale de noche', lines, marks, 0).verse, 0);
});
test('no salta lejos ni con una sola palabra', () => {
  assert.equal(locateSung('me voy pero volveré', lines, marks, 0), null); // fuera de los versos cercanos
  assert.equal(locateSung('corazón', lines, marks, 2), null);
  assert.equal(locateSung('', lines, marks, 2), null);
});
test('VoiceGate: se activa con sonido y sin música que coincida', () => {
  const g = new VoiceGate();
  for (let i = 0; i < 20; i++) g.push({ fit: 0.9, paused: false, rms: 0.05 });
  assert.equal(g.active, false);
  for (let i = 0; i < 12; i++) g.push({ fit: 0.3, paused: false, rms: 0.05 });
  assert.equal(g.active, true);
  for (let i = 0; i < 12; i++) g.push({ fit: null, paused: true, rms: 0.001 });
  assert.equal(g.active, false); // silencio: nada que escuchar
});
test('VoiceAssist: corrige hacia atrás solo con evidencia clara', () => {
  const va = new VoiceAssist({ lines, marks });
  assert.equal(va.result('para ti', 5), null);               // 2 palabras: no basta
  assert.equal(va.result('canto para ti mi amor', 5)?.verse, 2); // se pasó de largo: vuelve
  assert.equal(va.result('mi corazón no te olvida', 4)?.verse, 3);
  assert.equal(va.result('adiós mi', 3), null);              // adelante lejos con 2 palabras: no
});
