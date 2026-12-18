// node --test tests/pptx.test.js — exportación del repertorio a PowerPoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPptx, zip, fitSize, stanzas, stanzaSize } from '../js/pptx.js';

// Lee un ZIP sin compresión (el que genera pptx.js).
function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder(), out = {};
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const size = v.getUint32(p + 18, true), nl = v.getUint16(p + 26, true);
    const name = dec.decode(bytes.subarray(p + 30, p + 30 + nl));
    out[name] = dec.decode(bytes.subarray(p + 30 + nl, p + 30 + nl + size));
    p += 30 + nl + size;
  }
  assert.equal(v.getUint32(bytes.length - 22, true), 0x06054b50, 'fin del ZIP');
  return out;
}

const songs = [
  { title: 'Primera', artist: 'Grupo', lines: ['Verso uno', 'Verso dos', 'Verso tres'], marks: [6, 10, 14.5] },
  { title: 'Sin tiempos & <cosas>', artist: '', lines: ['A', 'B'], marks: null },
];

test('una portada por canción, intro, un verso por diapositiva y cierre', () => {
  const r = buildPptx(songs, { lead: 0.5, perSlide: 'line' });
  // 1: portada + intro + 3 versos · 2: portada + 2 versos · fin
  assert.equal(r.slides, 5 + 3 + 1);
  assert.equal(r.timed, 1);
  const f = unzip(r.bytes);
  const slide = i => f[`ppt/slides/slide${i}.xml`];
  const adv = i => slide(i).match(/<p:transition[^>]*>/)[0];
  assert.match(adv(1), /advClick="1"\/>/);                 // portada: espera clic
  assert.doesNotMatch(adv(1), /advTm/);
  assert.match(adv(2), /advTm="5500"/);                    // intro: 6 − 0,5 s
  assert.match(adv(3), /advTm="4000"/);                    // verso 1 dura 4 s
  assert.match(adv(4), /advTm="4500"/);
  assert.doesNotMatch(adv(5), /advTm/);                    // último verso: espera clic
  assert.match(slide(5), /Siguiente canción: Sin tiempos &amp; &lt;cosas&gt;/);
  for (const i of [6, 7, 8, 9]) assert.doesNotMatch(adv(i), /advTm/); // sin tiempos: solo clic
  assert.match(slide(3), /Verso uno.*Verso dos/s);       // verso actual y el siguiente
  assert.match(f['ppt/presentation.xml'], /<p:sldId id="264" r:id="rId18"\/>/);
  assert.ok(f['[Content_Types].xml'].includes('/ppt/slides/slide9.xml'));
});
test('sin intro si el primer verso empieza enseguida', () => {
  const r = buildPptx([{ title: 'X', lines: ['a', 'b'], marks: [0.8, 3] }]);
  assert.equal(r.slides, 1 + 2 + 1);
});
test('ZIP con CRC correctos', async () => {
  const { crc32 } = await import('node:zlib');
  if (!crc32) return;
  const bytes = zip({ 'a.txt': 'hola ñandú', 'b/c.xml': '<x/>' }), v = new DataView(bytes.buffer);
  assert.equal(v.getUint32(14, true), crc32(Buffer.from('hola ñandú')));
});
test('letra más larga, letra más pequeña', () => {
  assert.ok(fitSize('corto') > fitSize('un verso bastante más largo que el anterior, con muchas palabras'));
});

test('estrofas: corta en los silencios largos y en grupos de hasta 4', () => {
  const lines = Array.from({ length: 10 }, (_, i) => 'r' + i);
  // renglones cada 3 s, con un instrumental de 12 s después del 5.º
  const marks = [0, 3, 6, 9, 12, 24, 27, 30, 33, 36];
  assert.deepEqual(stanzas(lines, marks), [[0, 1, 2], [3, 4], [5, 6, 7], [8, 9]]);   // 5 renglones → 3 + 2
  assert.deepEqual(stanzas(lines.slice(0, 6), null), [[0, 1, 2], [3, 4, 5]]);   // sin tiempos: grupos parejos
  assert.ok(stanzaSize(['corto']) > stanzaSize(['un renglón bastante más largo que el otro, con muchas palabras']));
});
test('estrofa por diapositiva: el renglón actual resaltado y aviso de la siguiente', () => {
  const r = buildPptx([{ title: 'X', lines: ['uno', 'dos', 'tres', 'cuatro', 'cinco'], marks: [5, 8, 11, 14, 17] }], { lead: 0 });
  assert.equal(r.slides, 1 + 1 + 5 + 1);
  const f = unzip(r.bytes), slide = i => f[`ppt/slides/slide${i}.xml`];
  // diapositiva 3 = renglón «uno»: la estrofa completa, «uno» en negrita y blanco
  assert.match(slide(3), /b="1"[^>]*><a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill>.*?<a:t>uno<\/a:t>/);
  assert.match(slide(3), /<a:t>dos<\/a:t>.*<a:t>tres<\/a:t>/s);
  assert.match(slide(3), /advTm="3000"/);
  assert.match(slide(5), /Sigue: cuatro/);                  // último de la estrofa
  assert.match(slide(7), /Fin del repertorio/);
});
