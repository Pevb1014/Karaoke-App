// Canto en vivo · interfaz. La lógica pesada vive en módulos aparte:
// music-engine (seguimiento musical), modes (formas de seguir), store
// (IndexedDB), lrclib (letras con tiempos), id3 (etiquetas del MP3).
import * as store from './store.js';
import * as lrclib from './lrclib.js';
import { readTags } from './id3.js';
import { analyze, pack, unpack, toBase64, fromBase64, FeatureExtractor, Smoother, Follower, SeqFollower, N, HOP, HOP_S, SR } from './music-engine.js';
import { words, canonical, sameLines } from './text-match.js';
import { spanishPhones } from './phones.js';
import { MicCapture } from './capture.js';
import { MusicMode, TrackMode, BrowserVoiceMode, LocalVoiceMode, matchText, matchPhones } from './modes.js';
import { migrateLegacy } from './migrate.js';
import { alignLyrics } from './align.js';
import { buildPptx } from './pptx.js';
import { alignTrack } from './pista.js';

const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const isTyping = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox';

const DEMO = {
  title: 'Prueba de seguimiento', artist: '',
  lyrics: 'Comienza un nuevo día\nEl cielo empieza a brillar\nCaminamos todos juntos\nNada nos puede parar\nCantamos con alegría\nLa música nos hace volar\nSeguimos nuestro camino\nHasta volver a empezar',
};
const DEFAULT_SETTINGS = { engine: 'music', lang: 'es-CO', key: 'auto', order: 'order', lead: 0.45, autoNext: false, font: innerWidth < 500 ? 28 : innerWidth < 960 ? 34 : 44, keepAudio: true, view: 'karaoke', ahead: 'auto', voiceAssist: true };

/* ── Estado ─────────────────────────────────────────────────────────── */
const app = {
  song: null, lines: [], refWords: [], phoneRefs: [], index: 0,
  settings: { ...DEFAULT_SETTINGS }, library: [], reps: null, models: {},
  mode: null, markDraft: [], stopwatch: 0, lastHeard: '', pendingPhone: null,

  hasMarks() { const m = this.song?.marks; return Array.isArray(m) && m.length === this.lines.length && m.length > 0; },

  // Llamadas desde los modos de seguimiento
  follow(i) { setIndex(i); },
  /** Si el seguimiento duda, se ven más versos próximos para no quedarse sin letra. */
  unsure(on) { if (seq.classList.contains('unsure') !== on) { seq.classList.toggle('unsure', on); fitLines(); } },
  progress(p) { setProgress(p); },
  say, status,
  songEnded,
  fail,
  stopped() { updateFollowButton(); releaseWake(); },
  heard: text => heard(text),
  heardPhones: text => heardPhones(text),
  level(rms) { meterValue = Math.max(meterValue * 0.7, Math.min(1, Math.sqrt(rms) * 4)); if (!meterFrame) meterFrame = requestAnimationFrame(() => { meterFrame = 0; $('micLevel').style.width = Math.round(meterValue * 100) + '%'; }); },
  modelReady(kind) { app.models[kind] = 'ready'; store.kv.set('models', app.models); updateFollowButton(); offlineInfo(); say('Modelo listo. Funciona sin Internet desde ahora.'); },
  getAudio: id => store.audio.get(id).catch(() => null),
  /** La voz de apoyo usa el modelo de «Sacar tiempos»: solo si ya está descargado. */
  voiceModelReady() { return this.models.align === 'ready'; },
};

let meterValue = 0, meterFrame = 0;

/* ── Mensajes y estado ──────────────────────────────────────────────── */
let lastStatus = '';
function status(msg, kind = '') {
  if (msg === lastStatus && $('dot').className === 'dot ' + kind) return;
  lastStatus = msg; $('status').textContent = msg; $('dot').className = 'dot ' + kind;
}
function say(msg, warn = false) {
  const el = $('message');
  el.textContent = msg || ''; el.hidden = !msg; el.className = 'message' + (warn ? ' warn' : '');
}
function note(id, msg, kind = '') { const el = $(id); el.textContent = msg; el.className = 'note' + (kind ? ' ' + kind : ''); }

/* ── Letra en pantalla ──────────────────────────────────────────────── */
const seq = $('seq'), MAX_LATER = 14;
// l0 anterior · l1 actual · l2 siguiente · l3… los que quepan (se ocultan los que no).
for (let i = 3; i < 3 + MAX_LATER; i++) { const p = document.createElement('p'); p.className = 'line later'; p.id = 'l' + i; seq.append(p); }
const slots = Array.from({ length: 3 + MAX_LATER }, (_, i) => $('l' + i));
// Tocar un verso visible lleva la letra ahí (corrige al seguimiento en vivo).
slots.forEach((el, k) => { if (k === 1) return; el.onclick = () => { if (!el.textContent || el.classList.contains('cue')) return; goTo(app.index - 1 + k); }; });
let progressValue = 0, progressFrame = 0;

function nextSongTitle() {
  const set = activeSet(), i = set ? set.songIds.indexOf(app.song?.id) : -1;
  const next = i >= 0 ? app.library.find(s => s.id === set.songIds[i + 1]) : null;
  return next ? next.title : '';
}
function render() {
  const { lines, index } = app;
  const empty = !app.library.length;
  $('songTitle').textContent = empty ? '' : [app.song?.title, app.song?.artist].filter(Boolean).join(' · ');
  $('homeEmpty').hidden = !empty && !!lines.length;
  $('homeEmptyText').textContent = empty ? 'Aún no tienes canciones. Agrégalas en Biblioteca (MP3, letra o búsqueda en internet).' : 'Esta canción no tiene letra todavía.';
  $('homeEmptyBtn').textContent = empty ? 'Ir a Biblioteca' : 'Agregar la letra';
  if (!lines.length || empty) {
    slots.forEach(s => { s.textContent = ''; s.classList.remove('cue'); });
  } else {
    const upcoming = nextSongTitle();
    slots.forEach((el, k) => {
      const i = index - 1 + k;
      let text = lines[i] || '', cue = false;
      if (!text && i === lines.length && upcoming && k > 1) { text = 'Siguiente canción: ' + upcoming; cue = true; }
      el.textContent = text; el.classList.toggle('cue', cue);
    });
  }
  $('count').textContent = lines.length && !empty ? 'Verso ' + (index + 1) + ' de ' + lines.length : '';
  $('bar').style.width = lines.length ? ((index + 1) / lines.length * 100) + '%' : '0';
  $('prev').disabled = index <= 0; $('next').disabled = index >= lines.length - 1;
  // Botón grande para pasar a la siguiente canción: aparece al final.
  const nb = $('nextSongBtn'), upcomingTitle = nextSongTitle();
  nb.hidden = !upcomingTitle || !(app.ended || (lines.length && index >= lines.length - 2));
  nb.textContent = 'Siguiente canción: ' + upcomingTitle + ' ›';
  nb.classList.toggle('ready', !!app.ended);
  $('pistaBtn').hidden = !app.song?.hasPista;
  fitLines();
  const all = $('all');
  if (!all.hidden) {
    all.querySelector('.now')?.classList.remove('now');
    const li = all.children[index];
    if (li) { li.classList.add('now'); li.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  }
  setProgress(0);
}
function buildFullView() {
  $('all').replaceChildren(...app.lines.map((line, i) => { const li = document.createElement('li'); li.textContent = line; li.onclick = () => goTo(i); return li; }));
}
function setIndex(i, { animate = true } = {}) {
  const to = Math.max(0, Math.min(app.lines.length - 1, i));
  if (to === app.index || !app.lines.length) return;
  const step = to - app.index;
  const gap = slots[2].offsetTop - slots[1].offsetTop;
  app.index = to;
  render();
  saveSession();
  if (animate && Math.abs(step) === 1 && gap > 0 && seq.animate && $('all').hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    seq.animate([{ transform: `translateY(${step * gap}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.7,.3,1)' });
  }
}
function setProgress(p) {
  progressValue = p;
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => { progressFrame = 0; slots[1].style.setProperty('--p', progressValue.toFixed(3)); });
}
/** Movimiento manual (botones, teclas, pedal): avisa al modo activo. */
function goTo(i) {
  if (!app.lines.length) return;
  setIndex(i);
  app.mode?.running && app.mode.seek(app.index);
}

/* ── Canción actual ─────────────────────────────────────────────────── */
function setLines(lyrics) {
  app.lines = canonical(lyrics).split('\n').filter(Boolean);
  app.refWords = app.lines.map(words);
  app.phoneRefs = app.lines.map(spanishPhones);
}
async function loadSong(song, { index = 0 } = {}) {
  if (app.song?.id !== song.id) {
    $('autoReport').hidden = true; note('autoStatus', AUTO_INFO); aligning?.cancel();
    store.kv.get(CKPT, null).then(c => { if (c?.songId === song.id && app.song?.id === song.id && !aligning) note('autoStatus', '«Sacar tiempos» quedó a medias (¿se suspendió el celular?). Púlsalo para continuar donde iba.'); }).catch(() => {});
  }
  app.song = song; app.ended = false;
  setLines(song.lyrics);
  app.index = Math.max(0, Math.min(app.lines.length - 1, index));
  app.markDraft = app.hasMarks() ? song.marks.slice() : [];
  app.stopwatch = 0; app.lastHeard = ''; app.pendingPhone = null;
  $('title').value = song.title || ''; $('artist').value = song.artist || ''; $('lyrics').value = app.lines.join('\n');
  $('edTitle').textContent = song.title || 'Canción nueva';
  buildFullView(); render(); renderRepNav(); showSongInfo(); showPista(); showMarks(); saveSession();
  await loadPlayer();
  if (app.mode?.running) await app.mode.songChanged();
  updateFollowButton();
}
function showSongInfo() {
  const s = app.song, bits = [];
  if (!app.library.some(x => x.id === s.id)) bits.push('Sin guardar.');
  if (s.fingerprint?.length) bits.push('Huella musical de ' + fmt(s.duration || 0) + (s.audioName ? ' (' + s.audioName + ')' : '') + '.');
  else bits.push('Sin audio de referencia.');
  if (s.hasAudio) bits.push('Audio guardado en el dispositivo.');
  note('audioStatus', bits.join(' '));
}
function readEditor() {
  return { title: $('title').value.trim() || 'Sin título', artist: $('artist').value.trim(), lyrics: canonical($('lyrics').value) };
}
async function saveSong(song = app.song, { quiet = false } = {}) {
  try {
    await store.songs.put(song);
    const i = app.library.findIndex(s => s.id === song.id);
    if (i >= 0) app.library[i] = song; else app.library.push(song);
    if (!quiet) note('songStatus', 'Guardada en este dispositivo.', 'ok');
    renderLists();
    showSongInfo();
    return true;
  } catch (e) { note('songStatus', 'No se pudo guardar: ' + e.message, 'error'); return false; }
}
$('saveSong').onclick = async () => {
  const ed = readEditor(), s = app.song;
  const linesChanged = canonical(s.lyrics) !== ed.lyrics;
  const newCount = ed.lyrics ? ed.lyrics.split('\n').length : 0;
  let marks = s.marks;
  if (linesChanged && marks && marks.length !== newCount) { marks = null; }
  const song = { ...s, ...ed, marks };
  await saveSong(song);
  await loadSong(song, { index: app.index });
  if (s.marks && !marks) note('songStatus', 'Guardada. Cambió el número de versos: vuelve a marcar los tiempos.', 'error');
};
$('newSong').onclick = async () => { stopFollowing(); await loadSong({ id: uid(), title: '', artist: '', lyrics: '', marks: null }); openEditor(); $('title').focus(); };

/* ── Audio de referencia (MP3) ──────────────────────────────────────── */
async function decode16k(file) {
  if (file.size > 150 * 1024 * 1024) throw new Error('El archivo supera 150 MB.');
  const data = await file.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  let buf;
  try { buf = await ctx.decodeAudioData(data); } catch { throw new Error('No se pudo leer el audio. Prueba con MP3, M4A o WAV.'); } finally { ctx.close().catch(() => {}); }
  if (buf.duration < 5 || buf.duration > 1200) throw new Error('El audio debe durar entre 5 segundos y 20 minutos.');
  const off = new OfflineAudioContext(1, Math.ceil(buf.duration * SR), SR);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  return { samples: out.getChannelData(0), duration: buf.duration };
}
/** Crea la huella, guarda el audio y busca letra con tiempos. */
async function importAudio(file, song, report) {
  report('Leyendo ' + file.name + '…');
  const [{ samples, duration }, tags] = await Promise.all([decode16k(file), readTags(file)]);
  lastSamples = { id: song.id, samples, duration };
  const frames = await analyze(samples, { onProgress: p => report('Analizando la música · ' + Math.round(p * 100) + '%') });
  if (frames.filter(Boolean).length < 30) throw new Error('El audio casi no tiene contenido musical.');
  song.fingerprint = pack(frames); song.duration = duration; song.audioName = file.name.slice(0, 200);
  if (!song.title) song.title = tags.title || 'Sin título';
  if (!song.artist && tags.artist) song.artist = tags.artist;
  if (song.marks && song.marks.at(-1) > duration + 1) song.marks = null;
  if (app.settings.keepAudio) {
    try { await store.audio.put(song.id, file); song.hasAudio = true; store.persist(); }
    catch { song.hasAudio = false; report('No hubo espacio para guardar el audio; la huella sí se guardó.'); }
  }
  let lrcNote = '';
  const needs = !canonical(song.lyrics) || !(song.marks?.length);
  if (needs && navigator.onLine) {
    report('Buscando la letra con tiempos en LRCLIB…');
    try {
      const found = await lrclib.findForAudio({ title: song.title, artist: song.artist, duration });
      lrcNote = found ? applyLrclib(song, found, { duration }) : 'LRCLIB no tiene esta canción; marca los tiempos a mano.';
    } catch (e) { lrcNote = 'No se pudo consultar LRCLIB (' + e.message + ').'; }
  } else if (needs) lrcNote = 'Sin Internet: marca los tiempos a mano o búscalos luego.';
  return { duration, lrcNote };
}
/** Aplica una letra de LRCLIB a una canción. Devuelve un resumen. */
function applyLrclib(song, found, { duration = song.duration, ask = false } = {}) {
  const mine = canonical(song.lyrics).split('\n').filter(Boolean), theirs = found.lyrics.split('\n');
  const timesFit = found.marks && (!duration || !found.duration || Math.abs(found.duration - duration) <= 3);
  if (!song.artist && found.artist) song.artist = found.artist;
  if (!mine.length) {
    song.lyrics = found.lyrics; song.marks = timesFit ? found.marks : null; song.source = found.source;
    return timesFit ? 'Letra y tiempos tomados de LRCLIB.' : 'Letra tomada de LRCLIB (sin tiempos que coincidan con este audio).';
  }
  if (sameLines(mine, theirs)) {
    if (timesFit) { song.marks = found.marks; return 'Tiempos de los versos tomados de LRCLIB.'; }
    return 'La letra coincide con LRCLIB, pero sin tiempos para este audio.';
  }
  if (ask && timesFit && confirm('LRCLIB tiene esta canción con tiempos, pero la letra es distinta a la tuya (' + theirs.length + ' versos frente a ' + mine.length + '). ¿Reemplazar tu letra por la de LRCLIB?')) {
    song.lyrics = found.lyrics; song.marks = found.marks; song.source = found.source;
    return 'Letra y tiempos reemplazados por los de LRCLIB.';
  }
  return 'LRCLIB tiene una letra distinta; se conservó la tuya. Marca los tiempos o usa «Buscar letra».';
}
$('audioFile').onchange = async () => {
  const file = $('audioFile').files[0]; $('audioFile').value = '';
  if (!file) return;
  stopFollowing();
  const song = { ...app.song, ...readEditor() };
  if (song.title === 'Sin título') song.title = '';
  $('audioFile').disabled = true;
  try {
    const { lrcNote } = await importAudio(file, song, m => note('audioStatus', m));
    await saveSong(song, { quiet: true });
    await loadSong(song, { index: 0 });
    const ready = app.hasMarks();
    note('audioStatus', 'Huella lista (' + fmt(song.duration) + '). ' + lrcNote + (ready ? ' Ya puedes pulsar 🎤 Escuchar.' : ''), ready ? 'ok' : '');
    afterNewAudio(ready);
  } catch (e) { note('audioStatus', e.message, 'error'); }
  finally { $('audioFile').disabled = false; }
};
$('keepAudio').onchange = () => { app.settings.keepAudio = $('keepAudio').checked; saveSettings(); };

/* ── Pista sin voz: se empareja con la original para cantar sin banda ── */
function showPista() {
  const s = app.song;
  $('removePista').hidden = !s.hasPista;
  if (!s.hasPista) { note('pistaStatus', ''); return; }
  const q = s.pistaQuality;
  note('pistaStatus', 'Pista: ' + (s.pistaName || 'guardada') + '.' + (s.pistaMap?.length ? ' Emparejada con la original' + (s.pistaShift ? ' (' + (s.pistaShift > 0 ? '+' : '−') + Math.abs(s.pistaShift) + ' semitonos)' : '') + (q != null && q < 0.5 ? '. Ojo: se parecen poco; revisa que la letra vaya a tiempo.' : '.') : ' Sin grabación original: se usan los tiempos tal cual.'), q != null && q < 0.5 ? 'error' : 'ok');
}
$('pistaFile').onchange = async () => {
  const file = $('pistaFile').files[0]; $('pistaFile').value = '';
  if (!file) return;
  stopFollowing();
  const song = { ...app.song, ...readEditor() };
  if (song.title === 'Sin título') song.title = '';
  $('pistaFile').disabled = true;
  try {
    note('pistaStatus', 'Leyendo ' + file.name + '…');
    const { samples, duration } = await decode16k(file);
    const frames = await analyze(samples, { onProgress: p => note('pistaStatus', 'Analizando la pista · ' + Math.round(p * 100) + '%') });
    if (frames.filter(Boolean).length < 30) throw new Error('La pista casi no tiene contenido musical.');
    if (song.fingerprint?.length) {
      note('pistaStatus', 'Emparejando con la grabación original…');
      await new Promise(r => setTimeout(r, 30));
      const m = alignTrack(unpack(song.fingerprint), frames);
      Object.assign(song, { pistaMap: m.map, pistaStep: m.step, pistaQuality: m.quality, pistaShift: m.shift });
    } else {
      // Sin original: la pista sirve también de huella para seguir a la banda.
      Object.assign(song, { pistaMap: null, pistaStep: null, pistaQuality: null, pistaShift: 0, fingerprint: pack(frames), duration, audioName: file.name.slice(0, 200) + ' (pista)' });
    }
    try { await store.audio.put(song.id + '#pista', file); store.persist(); }
    catch { throw new Error('No hubo espacio en el dispositivo para guardar la pista.'); }
    song.hasPista = true; song.pistaName = file.name.slice(0, 200);
    await saveSong(song, { quiet: true }); await loadSong(song, { index: app.index });
    if (!app.hasMarks()) note('pistaStatus', 'Pista guardada. Faltan los tiempos de los versos (3 · Tiempos) para que la letra la siga.' + (song.audioName?.endsWith('(pista)') ? ' Ojo: «Sacar tiempos» necesita la grabación con voz.' : ''), 'error');
  } catch (e) { note('pistaStatus', e.message, 'error'); }
  finally { $('pistaFile').disabled = false; }
};
$('removePista').onclick = async () => {
  if (!confirm('¿Quitar la pista sin voz de esta canción?')) return;
  stopFollowing();
  await store.audio.remove(app.song.id + '#pista').catch(() => {});
  const song = { ...app.song, hasPista: false, pistaMap: null, pistaStep: null, pistaQuality: null, pistaShift: 0, pistaName: '' };
  await saveSong(song, { quiet: true }); await loadSong(song, { index: app.index });
};

/* ── Buscar letra para la canción actual: muestra opciones para elegir ─ */
$('findLyrics').onclick = async () => {
  const ed = readEditor(), list = $('lyricsResults');
  const q = [ed.title === 'Sin título' ? '' : ed.title, ed.artist].filter(Boolean).join(' ');
  if (!q) { note('songStatus', 'Escribe el título (y mejor el artista) para buscar.', 'error'); return; }
  note('songStatus', 'Buscando en LRCLIB…'); list.hidden = true;
  try {
    const dur = app.song.duration || 0;
    const found = await lrclib.search(q);
    // Primero las que tienen tiempos y duran lo mismo que el MP3 cargado.
    const score = s => (s.marks ? 0 : 2) + (dur && s.duration ? Math.min(1, Math.abs(s.duration - dur) / 10) : 0.5);
    found.sort((a, b) => score(a) - score(b));
    if (!found.length) { note('songStatus', 'Sin resultados. Prueba con otras palabras, por ejemplo solo el título.', 'error'); return; }
    note('songStatus', found.length + ' resultados. Elige la versión que corresponde' + (dur ? ' (tu audio dura ' + fmt(dur) + ')' : '') + '.');
    list.replaceChildren(...found.map(f => {
      const fits = dur && f.duration && Math.abs(f.duration - dur) <= 3;
      const li = songItem({ ...f, fingerprint: null, hasAudio: false }, [['Usar', () => useFound(f), 'Usar ' + f.title]], { onOpen: () => useFound(f) });
      const main = li.querySelector('.main'), extra = document.createElement('small');
      extra.textContent = [f.duration ? fmt(f.duration) : '', fits ? '✓ misma duración que tu audio' : '', '«' + f.lyrics.split('\n')[0].slice(0, 60) + '…»'].filter(Boolean).join(' · ');
      main.append(extra);
      return li;
    }));
    list.hidden = false;
  } catch (e) { note('songStatus', e.message, 'error'); }
};
async function useFound(f) {
  const ed = readEditor(), mine = canonical(ed.lyrics);
  if (mine && mine !== canonical(f.lyrics) && !confirm('¿Reemplazar la letra actual por la de «' + f.title + '» (' + f.artist + ')?')) return;
  const dur = app.song.duration, fits = f.marks && (!dur || !f.duration || Math.abs(f.duration - dur) <= 3);
  const song = { ...app.song, title: ed.title === 'Sin título' ? f.title : ed.title, artist: ed.artist || f.artist, lyrics: f.lyrics, marks: fits ? f.marks : null, source: f.source };
  await saveSong(song, { quiet: true }); await loadSong(song, { index: 0 });
  $('lyricsResults').hidden = true;
  note('songStatus', 'Letra guardada' + (fits ? ' con los tiempos de cada verso.' : f.marks ? '. Sus tiempos son de una versión de otra duración: márcalos con tu audio.' : '. No trae tiempos: márcalos con tu audio.'), 'ok');
  if (!fits) $('marksCard').open = true;
}

/* ── Grabar la referencia con el micrófono ──────────────────────────── */
function wavBlob(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}
let recording = null;
$('recordRef').onclick = async () => {
  if (recording) return finishRecording();
  if (app.song.fingerprint?.length && !confirm('Esta canción ya tiene audio de referencia. ¿Reemplazarlo con una grabación nueva?')) return;
  stopFollowing(); player.pause();
  const mic = new MicCapture(), blocks = [];
  recording = { mic, blocks, started: 0, timer: 0 };
  mic.onblock = b => { if (!recording.started) recording.started = performance.now(); blocks.push(b); if (blocks.length * HOP > SR * 1200) finishRecording(); };
  mic.onended = () => finishRecording();
  try { await mic.start(); } catch (e) { recording = null; note('audioStatus', 'No se pudo usar el micrófono: ' + e.message, 'error'); return; }
  app.markDraft = []; app.stopwatch = 0; app.index = 0; render();
  $('recordRef').textContent = 'Terminar grabación'; $('recordRef').classList.add('active');
  $('marksCard').open = true; showMarks();
  recording.timer = setInterval(() => note('audioStatus', '● Grabando · ' + fmt(blocks.length * HOP / SR) + ' · pulsa «Marcar verso» (o M) cuando empiece cada verso.'), 500);
};
const recordingTime = () => recording ? recording.blocks.length * HOP / SR : 0;
async function finishRecording() {
  const r = recording; if (!r) return;
  recording = null; clearInterval(r.timer); r.mic.stop();
  $('recordRef').textContent = 'Grabar con el micrófono'; $('recordRef').classList.remove('active');
  const samples = new Float32Array(r.blocks.length * HOP);
  r.blocks.forEach((b, i) => samples.set(b, i * HOP));
  const duration = samples.length / SR;
  if (duration < 5) { note('audioStatus', 'La grabación es muy corta.', 'error'); showMarks(); return; }
  try {
    note('audioStatus', 'Analizando la grabación…');
    const frames = await analyze(samples, { onProgress: p => note('audioStatus', 'Analizando la grabación · ' + Math.round(p * 100) + '%') });
    if (frames.filter(Boolean).length < 30) throw new Error('Casi no se escuchó música. Acerca el micrófono al parlante o a la banda.');
    const song = { ...app.song, ...readEditor(), fingerprint: pack(frames), duration, audioName: 'Grabación ' + new Date().toLocaleDateString('es') };
    if (song.title === 'Sin título' && app.song.title) song.title = app.song.title;
    const d = app.markDraft;
    song.marks = d.length === app.lines.length && d.length ? d.slice() : (song.marks && song.marks.at(-1) <= duration ? song.marks : null);
    if (app.settings.keepAudio) { try { await store.audio.put(song.id, wavBlob(samples)); song.hasAudio = true; store.persist(); } catch { song.hasAudio = false; } }
    await saveSong(song, { quiet: true }); await loadSong(song);
    lastSamples = { id: song.id, samples, duration };
    const ready = app.hasMarks();
    note('audioStatus', 'Grabación lista (' + fmt(duration) + ').' + (ready ? ' Ya puedes pulsar 🎤 Escuchar.' : ' Faltan tiempos de los versos.'), ready ? 'ok' : '');
    afterNewAudio(ready);
  } catch (e) { note('audioStatus', e.message, 'error'); showMarks(); }
}

/* ── Tiempos de los versos ──────────────────────────────────────────── */
const player = $('player');
let playerUrl = null;
async function loadPlayer() {
  player.pause();
  if (playerUrl) { URL.revokeObjectURL(playerUrl); playerUrl = null; }
  const blob = app.song?.hasAudio ? await app.getAudio(app.song.id) : null;
  if (blob) { playerUrl = URL.createObjectURL(blob); player.src = playerUrl; player.hidden = false; }
  else { player.removeAttribute('src'); player.hidden = true; }
  $('playerNote').hidden = player.hidden; $('noPlayer').hidden = !player.hidden;
  showMarks();
}
function showMarks() {
  const total = app.lines.length, done = app.markDraft.length, complete = app.hasMarks() && !recording;
  $('marksStatus').textContent = !total ? 'Primero escribe la letra.' : complete ? 'Los ' + total + ' versos tienen tiempo. Reproduce el audio para comprobarlos.' : done + ' de ' + total + ' versos marcados.' + (recording ? ' Grabando: marca cada verso al empezar.' : player.hidden ? ' Sin audio: se usará cronómetro.' : '');
  $('nextToMark').textContent = complete || !total ? '' : 'Siguiente: ' + (app.lines[done] || '');
  $('markBtn').disabled = !total || (complete && !recording) || (recording && done >= total);
  $('undoMark').disabled = !done; $('clearMarks').disabled = !done;
  $('shiftEarlier').disabled = $('shiftLater').disabled = !complete;
}
async function commitMarks(marks, msg) {
  const song = { ...app.song, marks };
  app.song = song; app.markDraft = marks ? marks.slice() : [];
  await saveSong(song, { quiet: true });
  showMarks(); updateFollowButton();
  if (msg) note('marksStatus', msg, 'ok');
}
function markVerse() {
  if ($('markBtn').disabled) return;
  const d = app.markDraft;
  let t;
  if (recording) { if (!recording.started) return; t = recordingTime(); }
  else if (!player.hidden && player.src) t = player.currentTime;
  else { if (!app.stopwatch) app.stopwatch = performance.now(); t = (performance.now() - app.stopwatch) / 1000; }
  if (d.length && t - d.at(-1) < 0.15) return;
  d.push(t);
  setIndex(d.length - 1);
  if (d.length === app.lines.length && !recording) { app.stopwatch = 0; commitMarks(d.slice(), 'Tiempos completos y guardados.'); }
  else showMarks();
}
$('markBtn').onclick = markVerse;
$('undoMark').onclick = () => { app.markDraft.pop(); if (app.hasMarks()) commitMarks(null); showMarks(); };
$('clearMarks').onclick = () => { if (confirm('¿Borrar los tiempos de todos los versos?')) { app.stopwatch = 0; commitMarks(null); } };
const shiftAll = d => app.hasMarks() && commitMarks(app.song.marks.map(t => Math.max(0, +(t + d).toFixed(2))), 'Tiempos movidos ' + (d > 0 ? '+' : '') + d.toString().replace('.', ',') + ' s.');
$('shiftEarlier').onclick = () => shiftAll(-0.2);
$('shiftLater').onclick = () => shiftAll(0.2);
$('lrcApply').onclick = async () => {
  const timed = lrclib.parseLRC($('lrcText').value);
  if (!timed.length) { note('marksStatus', 'No se encontraron líneas con tiempos [mm:ss.xx].', 'error'); return; }
  const theirs = timed.map(x => x.text);
  if (sameLines(app.lines, theirs)) { await commitMarks(timed.map(x => x.time), 'Tiempos LRC aplicados.'); return; }
  if (!confirm('Las líneas del LRC no coinciden con la letra (' + theirs.length + ' frente a ' + app.lines.length + '). ¿Usar la letra del LRC?')) return;
  const song = { ...app.song, lyrics: theirs.join('\n'), marks: timed.map(x => x.time) };
  await saveSong(song, { quiet: true }); await loadSong(song);
};
/* ── Sacar tiempos del audio (alineación forzada con Whisper) ─────────── */
let lastSamples = null, aligning = null;
const AUTO_INFO = $('autoStatus').textContent;
/** Audio de la canción a 16 kHz: el recién cargado, el guardado o ninguno. */
async function songSamples(song) {
  if (lastSamples?.id === song.id) return lastSamples;
  const blob = song.hasAudio ? await app.getAudio(song.id) : null;
  if (!blob) return null;
  const d = await decode16k(blob);
  lastSamples = { id: song.id, ...d };
  return lastSamples;
}
/**
 * Transcribe con tiempos por palabra en un worker que se cierra al terminar.
 * Guarda cada tramo de 30 s en el dispositivo: si el celular se suspende y el
 * proceso se congela o la página se recarga, continúa donde iba.
 */
const CKPT = 'alignCheckpoint';
function transcribe(samples, onInfo, kind = 'align', songId = '') {
  return new Promise((resolve, reject) => {
    const sig = songId + '|' + kind + '|' + samples.length;
    let worker = null, lastSign = 0, finished = false, retries = 0, done = {}, started = false;
    const save = () => store.kv.set(CKPT, { sig, songId, done }).catch(() => {}); // un tramo cada pocos segundos: guardar ya
    const end = (f, x) => {
      if (finished) return; finished = true;
      worker?.terminate(); worker = null; aligning = null;
      if (!app.mode?.running) releaseWake();
      f(x);
    };
    // Un corte (pantalla apagada, red que se cae a mitad de la descarga del
    // modelo) no es definitivo: se espera a volver y se continúa.
    let waiting = false;
    const whenBack = () => new Promise(r => {
      const ok = () => document.visibilityState === 'visible' && navigator.onLine;
      if (ok()) return setTimeout(r, 1500);
      const check = () => { if (ok()) { removeEventListener('online', check); document.removeEventListener('visibilitychange', check); setTimeout(r, 1500); } };
      addEventListener('online', check); document.addEventListener('visibilitychange', check);
    });
    const retry = async err => {
      if (finished || waiting) return;
      if (retries++ >= 5) return end(reject, err);
      worker?.terminate(); worker = null; waiting = true;
      onInfo(document.hidden || !navigator.onLine ? 'En pausa: continúa al volver a la pantalla' + (navigator.onLine ? '' : ' y tener conexión') + '…' : 'Se interrumpió; continuando donde iba…');
      await whenBack();
      waiting = false;
      if (!finished) launch();
    };
    const launch = () => {
      worker?.terminate();
      worker = new Worker(new URL('../asr-worker.js?mode=' + kind, import.meta.url), { type: 'module', name: kind });
      lastSign = performance.now();
      worker.onerror = e => retry(new Error(e.message || 'No se pudo iniciar el reconocimiento.'));
      worker.onmessage = ({ data: d }) => {
        lastSign = performance.now();
        if (d.loading || d.ready) started = true;
        if (d.fatal) {
          // Sin modelo descargado y sin red no hay nada que hacer; cualquier
          // otro fallo (descarga cortada, proceso congelado) se reintenta.
          if (!navigator.onLine && !started && app.models[kind] !== 'ready' && !document.hidden) end(reject, new Error('Sin Internet y el modelo aún no está descargado. Conéctate una vez para descargarlo.'));
          else retry(new Error(d.fatal));
        }
        else if (d.loading) onInfo('Preparando el modelo · ' + d.loading);
        else if (d.ready) {
          if (app.models[kind] !== 'ready') { app.models[kind] = 'ready'; store.kv.set('models', app.models); offlineInfo(); }
          const n = Object.keys(done).length;
          onInfo(n ? 'Continuando donde iba…' : 'Escuchando la canción…');
          const copy = samples.slice();
          worker.postMessage({ id: 1, audio: copy, language: (app.settings.lang || 'es').slice(0, 2), done }, [copy.buffer]);
        } else if (d.window) { done[d.window] = d.chunks; save(); }
        else if (d.progress != null) onInfo('Escuchando la canción · ' + Math.round(d.progress * 100) + '%' + (document.hidden ? '' : ' · deja la pantalla encendida'));
        else if (d.id === 1) {
          if (d.error) retry(new Error(d.error));
          else { store.kv.remove(CKPT).catch(() => {}); end(resolve, d.words); }
        }
      };
    };
    aligning = {
      cancel: () => end(reject, new Error('Cancelado.')),
      // Sin noticias del worker por un buen rato mientras la pantalla estuvo apagada: se congeló.
      stalled: away => away > 15000 && performance.now() - lastSign > 15000,
      restart: () => { if (waiting) return; retries = 0; onInfo('Continuando donde iba…'); launch(); },
    };
    acquireWake(); // la pantalla encendida evita que el celular congele el proceso
    store.kv.get(CKPT, null).catch(() => null).then(saved => {
      if (finished) return;
      if (saved?.sig === sig && saved.done) done = saved.done;
      launch();
    });
  });
}
/** Tras cargar o grabar audio: si faltan tiempos, sacarlos (si el modelo ya está). */
function afterNewAudio(ready) {
  if (ready) return;
  $('marksCard').open = true;
  if (app.models.align === 'ready' || app.models['align-precise'] === 'ready') autoMarks({ auto: true });
  else note('autoStatus', 'Faltan los tiempos de los versos: pulsa «✨ Sacar tiempos del audio» (la primera vez descarga 76 MB; luego funciona sin Internet).');
}
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = x => Math.round(x * 100) + '%';
async function autoMarks({ auto = false, upgrade = false, redraft = false, draftText = '' } = {}) {
  const precise = upgrade || app.models['align-precise'] === 'ready';
  if (aligning) { aligning.cancel(); return; }
  if (recording) return;
  stopFollowing(); player.pause();
  const btn = $('autoMarks'), report = $('autoReport');
  const ed = readEditor(), song = { ...app.song, ...ed };
  if (song.title === 'Sin título') song.title = app.song.title || '';
  // Si corregiste el borrador antes de pedir el modelo preciso, se respeta
  // tu letra: solo se recalculan los tiempos.
  if (redraft && canonical(ed.lyrics) !== canonical(draftText)) redraft = false;
  const lines = redraft ? [] : canonical(ed.lyrics).split('\n').filter(Boolean);
  if (!auto && !upgrade && app.hasMarks() && sameLines(lines, app.lines) && !confirm('Esta canción ya tiene tiempos. ¿Sacarlos de nuevo desde el audio? (Verás qué cambia y podrás revisar la letra.)')) return;
  report.hidden = true; report.replaceChildren();
  let input;
  try { input = await songSamples(song); } catch (e) { note('autoStatus', e.message, 'error'); return; }
  if (!input) {
    note('autoStatus', 'El audio de esta canción no quedó guardado. Elige el MP3 otra vez (activa «guardar el audio» para no repetirlo).', 'error');
    $('audioFile').closest('details').open = true; return;
  }
  btn.textContent = 'Cancelar'; btn.classList.remove('primary');
  const t0 = performance.now();
  try {
    const chunks = await transcribe(input.samples, m => note('autoStatus', m), precise ? 'align-precise' : 'align', song.id);
    const r = alignLyrics(lines, chunks, { duration: input.duration });
    showAlignReport(r, song, lines, ((performance.now() - t0) / 1000), precise);
  } catch (e) { note('autoStatus', e.message === 'Cancelado.' ? 'Cancelado.' : 'No se pudieron sacar los tiempos: ' + e.message, e.message === 'Cancelado.' ? '' : 'error'); }
  finally { btn.textContent = '✨ Sacar tiempos del audio'; btn.classList.add('primary'); }
}
$('autoMarks').onclick = () => autoMarks();

async function applyAligned(song, lyrics, marks, msg) {
  const next = { ...song, lyrics: lyrics.join('\n'), marks: marks.slice() };
  await saveSong(next, { quiet: true }); await loadSong(next, { index: app.index });
  note('marksStatus', msg, 'ok'); updateFollowButton();
}
function showAlignReport(r, song, lines, secs, precise) {
  const report = $('autoReport'), parts = [], actions = [];
  const btn = (label, fn, primary) => { const b = document.createElement('button'); b.textContent = label; if (primary) b.className = 'primary'; b.onclick = fn; actions.push(b); };
  const took = ' (' + Math.round(secs) + ' s)';
  // El modelo preciso entiende bastante mejor voces con mucha música.
  const offerPrecise = (redraft = false) => {
    if (precise) return;
    parts.push('<p>El modelo preciso entiende mejor las voces difíciles (pesa 250 MB y tarda el doble; se descarga una vez).</p>');
    btn('Mejorar con el modelo preciso', () => { report.hidden = true; autoMarks({ upgrade: true, redraft, draftText: redraft ? r.draft.lines.join('\n') : '' }); });
  };
  if (r.verdict === 'novoice') {
    note('autoStatus', 'No se entendió voz cantada en el audio' + took + '. ¿Es instrumental o la voz está muy baja? Marca los tiempos a mano.', 'error');
    offerPrecise();
  } else if (!lines.length) {
    // Sin letra: borrador con lo que se entendió, ya con tiempos.
    applyAligned(song, r.draft.lines, r.draft.marks, 'Tiempos sacados del audio.');
    note('autoStatus', 'No había letra: se escribió un borrador con lo que se entendió' + took + '.', 'ok');
    parts.push('<p class="warn">Revisa y corrige la letra en «Canción»: el reconocimiento confunde palabras. Si no cambias el número de versos, los tiempos se conservan; si lo cambias, pulsa de nuevo «Sacar tiempos del audio».</p>');
    offerPrecise(true);
  } else if (r.verdict === 'mismatch') {
    note('autoStatus', 'La letra no parece ser de esta canción' + took + '.', 'error');
    parts.push('<p class="bad">Solo coincidió el ' + pct(r.coverage) + ' de las palabras. No se cambió nada.</p>');
    if (r.draft?.lines.length) {
      parts.push('<p>Se entendió:</p><ul>' + r.draft.lines.slice(0, 4).map(l => '<li>' + esc(l) + '</li>').join('') + (r.draft.lines.length > 4 ? '<li>…</li>' : '') + '</ul>');
      btn('Usar esto como letra', () => { if (confirm('¿Reemplazar tu letra por lo que se entendió del audio?')) { applyAligned(song, r.draft.lines, r.draft.marks, 'Letra y tiempos sacados del audio.'); report.hidden = true; } });
    }
    offerPrecise();
  } else {
    const ok = r.lines.filter(x => x.state === 'ok').length, weak = r.lines.filter(x => x.state === 'weak').length, none = r.lines.length - ok - weak;
    const had = app.hasMarks() && sameLines(lines, app.lines) ? app.song.marks : null;
    let diff = '';
    if (had) { const d = had.map((t, i) => Math.abs(t - r.marks[i])).sort((a, b) => a - b); diff = ' Con los tiempos que tenías, la diferencia típica es ' + d[d.length >> 1].toFixed(1).replace('.', ',') + ' s.'; }
    note('autoStatus', 'Tiempos sacados del audio' + took + '.' + diff, 'ok');
    parts.push('<p><span class="good">' + ok + ' versos ubicados con claridad</span>' + (weak ? ', <span class="warn">' + weak + ' con dudas</span>' : '') + (none ? ', <span class="bad">' + none + ' no se oyeron</span> (tiempo estimado)' : '') + '. La letra coincide en un ' + pct(r.coverage) + '.</p>');
    const listed = (state, title) => {
      const xs = r.lines.map((x, i) => x.state === state ? i : -1).filter(i => i >= 0);
      if (xs.length) parts.push('<p>' + title + '</p><ul>' + xs.slice(0, 6).map(i => '<li>' + (i + 1) + '. ' + esc(lines[i]) + ' · ' + fmt(r.marks[i]) + '</li>').join('') + (xs.length > 6 ? '<li>y ' + (xs.length - 6) + ' más</li>' : '') + '</ul>');
    };
    listed('none', 'No se oyeron (¿no se cantan en esta versión, o están escritos distinto?):');
    listed('weak', 'Con dudas (revisa la palabra o el tiempo):');
    if (r.coverage < 0.5) parts.push('<p class="warn">Coincide poco: puede que la letra sea de otra versión o tenga errores.</p>');
    if (r.verdict !== 'ok') offerPrecise();
    if (r.repeats.length) {
      const n = r.repeats.reduce((a, x) => a + x.items.length, 0);
      parts.push('<p class="warn">Se cantan ' + n + ' versos que no están escritos (repeticiones), por ejemplo:</p><ul>' + r.repeats.flatMap(x => x.items).slice(0, 4).map(it => '<li>' + esc(lines[it.line]) + ' · ' + fmt(it.start) + '</li>').join('') + '</ul><p>Si los agregas, la letra en pantalla seguirá también esas repeticiones.</p>');
      btn('Agregar las repeticiones', () => { applyAligned(song, r.expanded.lines, r.expanded.marks, 'Letra con repeticiones y tiempos guardada.'); report.hidden = true; }, true);
    }
    applyAligned(song, lines, r.marks, 'Tiempos sacados del audio. Reproduce el audio para comprobarlos.');
    if (had) btn('Volver a los tiempos anteriores', () => { applyAligned(song, lines, had, 'Se restauraron los tiempos anteriores.'); report.hidden = true; });
  }
  report.innerHTML = parts.join('');
  if (actions.length) { const row = document.createElement('div'); row.className = 'row'; row.append(...actions); report.append(row); }
  report.hidden = !parts.length && !actions.length;
}

// Al reproducir el audio del panel (sin seguimiento activo), la letra lo acompaña: sirve para revisar los tiempos.
player.onplay = () => { if (!app.mode?.running) say('Revisando los tiempos con el audio de Biblioteca. Esto no usa el micrófono: para el uso en vivo pulsa 🎤 Escuchar.'); };
player.onpause = () => { if (!app.mode?.running) say(''); };
player.ontimeupdate = () => {
  if (app.mode?.running || !app.hasMarks()) return;
  const m = app.song.marks, t = player.currentTime + app.settings.lead;
  let i = 0; while (i + 1 < m.length && m[i + 1] <= t) i++;
  setIndex(i);
};

/* ── Seguimiento ────────────────────────────────────────────────────── */
const trackAudio = new Audio();
const modes = {
  music: new MusicMode(app), pista: new TrackMode(app, trackAudio, { pista: true }), voice: new BrowserVoiceMode(app),
  whisper: new LocalVoiceMode(app, 'whisper'), phones: new LocalVoiceMode(app, 'phones'),
};
const ENGINE_INFO = {
  music: 'No reproduce nada: escucha con el micrófono lo que suena (instrumentos y voz) y lo compara con la huella del audio de referencia. Sigue a la banda aunque acelere, frene, pare o toque en otro tono. Sin Internet.',
  voice: 'Reconoce la voz con el servicio del navegador (Chrome lo envía a Internet). Funciona mejor sin música fuerte.',
  whisper: 'Reconocimiento de voz en este dispositivo. Descarga única (~40 MB); luego funciona sin Internet. Tarda 1–2 s en reaccionar.',
  phones: 'Experimental: reconoce sonidos del español. Descarga única grande (~320 MB). Mejor en computador.',
};
function engineInfo() {
  const e = app.settings.engine;
  $('engineInfo').textContent = ENGINE_INFO[e];
  $('orderInfo').textContent = app.settings.order === 'free'
    ? 'Libre: puede seguir si repiten o se saltan una parte, pero en canciones con partes que suenan igual (vallenato, coros repetidos) puede confundirse.'
    : 'En orden: la letra pasa verso por verso y la música solo marca el ritmo; no la confunden las partes que suenan igual. Si repiten o se saltan algo, corrige con ← →. Pulsa 🎤 Escuchar justo antes de que arranque la banda.';
  document.querySelectorAll('[data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(e); });
  $('modeBadge').textContent = app.mode === modes.pista ? 'Pista sin voz' : { music: 'Micrófono: música', voice: 'Micrófono: voz', whisper: 'Micrófono: voz', phones: 'Micrófono: voz' }[e];
}
function updateFollowButton() {
  const btn = $('follow'), mode = modes[app.settings.engine];
  const pista = app.mode === modes.pista, running = app.mode?.running && !pista;
  btn.classList.toggle('active', !!running); btn.classList.toggle('primary', !running);
  const e = app.settings.engine;
  btn.textContent = running ? 'Detener' : (e === 'whisper' || e === 'phones') && !mode.ready ? '🎤 Preparar y escuchar' : '🎤 Escuchar';
  const pb = $('pistaBtn'), pRun = pista && app.mode.running;
  pb.textContent = pRun ? '■ Parar pista' : '▶ Pista'; pb.classList.toggle('active', pRun);
  $('micMeter').hidden = !running || e === 'voice';
  if (!running) $('micLevel').style.width = '0';
  engineBadge();
}
function engineBadge() { $('modeBadge').textContent = app.mode === modes.pista ? 'Pista sin voz' : { music: 'Micrófono: música', voice: 'Micrófono: voz', whisper: 'Micrófono: voz', phones: 'Micrófono: voz' }[app.settings.engine] || ''; }
async function startFollowing(which = app.settings.engine) {
  // En vivo manda: nada pesado corre a la vez que el seguimiento.
  if (aligning) { aligning.cancel(); note('autoStatus', 'Se detuvo «Sacar tiempos» para escuchar en vivo. Vuelve a pulsarlo cuando termines.'); }
  const mode = modes[which];
  if (mode.ready === false && (which === 'music' || which === 'pista')) {
    say(mode.why() + ' Complétala en Biblioteca.', true);
    return;
  }
  app.mode = mode; player.pause();
  updateFollowButton(); status('Iniciando…');
  try {
    const ok = await mode.start();
    if (ok === false) { app.mode = null; updateFollowButton(); return; }
    acquireWake();
  } catch (e) { mode.stop(); app.mode = null; fail(e.code || 'start', e.message); }
  updateFollowButton();
}
function stopFollowing() {
  if (!app.mode) return;
  app.mode.stop(); app.mode = null;
  status('Detenido'); say(''); updateFollowButton(); releaseWake(); setProgress(0); app.unsure(false);
}
$('follow').onclick = () => { if (app.mode?.running && app.mode !== modes.pista) return stopFollowing(); stopFollowing(); startFollowing(); };
$('pistaBtn').onclick = () => { if (app.mode === modes.pista && app.mode.running) return stopFollowing(); stopFollowing(); startFollowing('pista'); };
const FAIL = {
  unsupported: 'Este navegador no permite esta función. Abre la app por HTTPS en Chrome, Edge o Safari.',
  'not-allowed': 'Sin permiso para el micrófono. Autorízalo en la configuración del sitio y del sistema.',
  'service-not-allowed': 'El navegador bloqueó el servicio de voz. Prueba Música en vivo o Whisper local.',
  'audio-capture': 'No se pudo usar el micrófono. Revisa el permiso y cierra otras apps que lo usen.',
  network: 'Sin conexión para el reconocimiento del navegador. Usa Música en vivo o Whisper local.',
  'language-not-supported': 'El idioma elegido no está disponible para la voz.',
  ended: 'La escucha de voz se cortó varias veces. Pulsa 🎤 Escuchar de nuevo.',
  nopista: 'No se encontró la pista guardada de esta canción. Vuelve a cargarla en Biblioteca.',
};
function fail(code, detail = '') {
  // Con la pantalla apagada el sistema corta el micrófono: no es un error,
  // se retoma solo al volver.
  if (code === 'audio-capture' && (document.hidden || hiddenAt) && app.mode) {
    app.mode.stop(); app.mode = null; resumeFollowing = true; releaseWake(); updateFollowButton();
    status('En pausa: pantalla apagada'); return;
  }
  app.mode?.stop(); app.mode = null; releaseWake(); updateFollowButton();
  status('Detenido', 'error');
  say((FAIL[code] || 'No se pudo iniciar el seguimiento.') + (detail && !FAIL[code] ? ' ' + detail : ''), true);
}
async function songEnded() {
  const set = activeSet(), i = set ? set.songIds.indexOf(app.song.id) : -1;
  const hasNext = i >= 0 && i < set.songIds.length - 1;
  if (app.settings.autoNext && hasNext) {
    say('Fin de la canción · pasando a la siguiente…');
    await openSongById(set.songIds[i + 1]);
    return;
  }
  if (app.mode === modes.pista) stopFollowing();
  app.ended = true; render();
  say(hasNext ? 'Fin de la canción. Cuando estén listos, pulsa «Siguiente canción».' : 'Fin de la canción.');
}

// Coincidencias de los modos de voz
function heard(text, simulate = false) {
  text = String(text || '').trim();
  if (!text) return;
  $('heard').textContent = text.split(/\s+/).slice(-16).join(' ').slice(-180);
  const key = words(text).slice(-12).join(' ');
  if (!simulate && key === app.lastHeard) return;
  if (!simulate) app.lastHeard = key;
  const m = matchText(text, app);
  if (!m) { $('match').textContent = 'Sin coincidencia suficiente. Se mantiene la posición.'; return; }
  setIndex(m.index);
  $('match').textContent = 'Coincidencia: verso ' + (m.index + 1) + ' · ' + Math.round(m.base * 100) + '% de similitud.';
  if (!simulate) say('Verso ' + (m.index + 1) + ' · «' + text.slice(-60) + '»');
}
function heardPhones(text) {
  text = String(text || '').trim();
  $('heard').textContent = text.slice(-180) || '—';
  if (!text) return;
  const m = matchPhones(text, app);
  if (!m) { app.pendingPhone = null; $('match').textContent = 'Sin coincidencia fonética suficiente.'; return; }
  if (Math.abs(m.index - app.index) > 2) {
    const p = app.pendingPhone;
    if (!p || Math.abs(p.index - m.index) > 1 || performance.now() - p.at > 12000) { app.pendingPhone = { index: m.index, at: performance.now() }; say('Posible salto al verso ' + (m.index + 1) + ' · esperando confirmación'); return; }
  }
  app.pendingPhone = null;
  setIndex(m.index);
  $('match').textContent = 'Coincidencia fonética: verso ' + (m.index + 1) + ' · ' + Math.round(m.quality * 100) + '%';
}
$('simulate').onclick = () => heard($('simulation').value, true);
$('simulation').onkeydown = e => { if (e.key === 'Enter') heard(e.target.value, true); };

// Probar el seguimiento musical con otra grabación (por ejemplo, un ensayo).
$('testRun').onclick = async () => {
  const file = $('testFile').files[0];
  if (!file) { $('match').textContent = 'Elige una grabación.'; return; }
  if (!app.song.fingerprint?.length) { $('match').textContent = 'Primero carga el MP3 de referencia de esta canción.'; return; }
  $('testRun').disabled = true;
  try {
    $('match').textContent = 'Leyendo…';
    const { samples } = await decode16k(file);
    const fx = new FeatureExtractor(), sm = new Smoother(), f = new (app.settings.order === 'free' ? Follower : SeqFollower)(unpack(app.song.fingerprint), { autoKey: app.settings.key === 'auto' });
    const buf = new Float32Array(N), total = Math.floor((samples.length - N) / HOP);
    let locked = 0, cpu = 0, est;
    for (let i = 0; i < total; i++) {
      buf.set(samples.subarray(i * HOP, i * HOP + N));
      let er = 0; for (let k = 0; k < N; k++) er += buf[k] * buf[k];
      const t0 = performance.now(); est = f.push(sm.push(fx.compute(buf)), false, Math.sqrt(er / N)); cpu += performance.now() - t0;
      if (est.locked && !est.silent) locked++;
      if (i % 300 === 0) { $('match').textContent = 'Analizando · ' + Math.round(i / total * 100) + '%'; await new Promise(r => setTimeout(r, 0)); }
    }
    $('match').textContent = 'Seguimiento firme en ' + Math.round(100 * locked / Math.max(1, total)) + '% del audio · posición final ' + fmt(est.seconds) + ' · tono ' + (est.shift > 6 ? est.shift - 12 : est.shift) + ' · ' + (cpu / Math.max(1, total)).toFixed(2) + ' ms por cuadro.';
  } catch (e) { $('match').textContent = e.message; }
  finally { $('testRun').disabled = false; }
};

/* ── Pantalla: controles, teclado, pantalla completa, pantalla encendida ─ */
$('prev').onclick = () => goTo(app.index - 1);
$('next').onclick = () => goTo(app.index + 1);
$('viewBtn').onclick = () => { app.settings.view = app.settings.view === 'full' ? 'karaoke' : 'full'; applyView(); saveSettings(); };
function applyView() {
  const full = app.settings.view === 'full';
  $('all').hidden = !full; seq.hidden = full;
  $('viewBtn').textContent = full ? 'Modo karaoke' : 'Letra completa'; $('viewBtn').setAttribute('aria-pressed', String(full));
  render();
}
/* Tamaño de letra con tope según la pantalla (que quepan ~13 letras por
   renglón y al menos el verso actual y el siguiente), y versos extra según
   lo que quepa: letra chica = más versos. */
const stage = $('stage');
function maxFont() {
  const w = stage.clientWidth - 2 * parseFloat(getComputedStyle(stage).paddingLeft || 0);
  const h = stage.clientHeight;
  if (!w || !h) return 110;
  return Math.max(24, Math.min(110, Math.floor(w / 7.5), Math.floor(h / 7)));
}
function setFont(v) {
  app.settings.font = v;
  const max = maxFont(), eff = Math.min(v, max);
  for (const id of ['font', 'fontCfg']) { $(id).max = String(max); $(id).value = String(eff); }
  $('fontOut').textContent = eff + ' px' + (v > max ? ' (tope de esta pantalla)' : '');
  document.documentElement.style.setProperty('--size', eff + 'px');
  fitLines();
}
$('font').oninput = $('fontCfg').oninput = e => { setFont(Number(e.target.value)); saveSettingsSoon(); };
let fitFrame = 0;
function fitLines() {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => { fitFrame = 0; fitNow(); });
}
function fitNow() {
  const a = app.settings.ahead, limit = a === 'auto' || a == null ? Infinity : Number(a) + (seq.classList.contains('unsure') ? 2 : 0);
  // l2 (siguiente) cuenta como 1; l3… como 2, 3…
  slots.slice(2).forEach((el, k) => el.classList.toggle('off', k + 1 > limit));
  if (!$('all').hidden || !stage.clientHeight) return;
  // offsetTop no se afecta por la animación de cambio de verso. Los versos miden desde
  // #seq (que por will-change es su offsetParent) y #seq desde .stage.
  const limitY = stage.clientHeight - parseFloat(getComputedStyle(stage).paddingBottom || 0) + 1;
  // Quita de abajo hacia arriba los que no caben (siempre quedan actual y siguiente).
  for (let k = slots.length - 1; k >= 3; k--) {
    const el = slots[k];
    if (el.classList.contains('off') || !el.textContent) continue;
    if (seq.offsetTop + el.offsetTop + el.offsetHeight <= limitY) break;
    el.classList.add('off');
  }
}
function applyAhead() { fitLines(); }
$('ahead').onchange = () => { const v = $('ahead').value; app.settings.ahead = v === 'auto' ? 'auto' : Number(v); applyAhead(); saveSettings(); };
new ResizeObserver(() => setFont(app.settings.font)).observe(stage);

/* Pantalla completa: API estándar, la de Safari (webkit) y, si no hay ninguna
   (iPhone), un modo propio que tapa todo con la letra. */
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
function setFullLabel() { const on = !!fsElement() || document.body.classList.contains('fakeFull'); $('fullBtn').textContent = on ? 'Salir' : 'Pantalla completa'; }
async function toggleFull() {
  const el = $('view-inicio');
  if (document.body.classList.contains('fakeFull')) { document.body.classList.remove('fakeFull'); return setFullLabel(); }
  try {
    if (fsElement()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else document.body.classList.add('fakeFull');
  } catch { document.body.classList.add('fakeFull'); }
  setFullLabel();
}
$('fullBtn').onclick = toggleFull;
document.addEventListener('fullscreenchange', setFullLabel);
document.addEventListener('webkitfullscreenchange', setFullLabel);
document.addEventListener('keydown', e => {
  if (isTyping()) return;
  const k = e.key, song = e.ctrlKey || e.metaKey || e.altKey;
  if (currentView !== 'inicio') { if (k.toLowerCase() === 'm' && currentView === 'cancion') markVerse(); return; }
  if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(k)) { e.preventDefault(); song ? navigateSong(-1) : goTo(app.index - 1); }
  else if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(k)) { e.preventDefault(); song ? navigateSong(1) : goTo(app.index + 1); }
  else if (k === ' ' && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); $('follow').click(); }
  else if (k.toLowerCase() === 'f') $('fullBtn').click();
});
let wake = null;
async function acquireWake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; } }
function releaseWake() { wake?.release().catch(() => {}); wake = null; }
/* ── Suspensión del celular ──────────────────────────────────────────
   Al apagarse la pantalla el sistema pausa o corta el micrófono y congela
   los procesos. Al volver: se reanuda la escucha (o se reinicia si el
   micrófono se perdió) y continúa «Sacar tiempos» donde iba. */
let resumeFollowing = false, hiddenAt = 0;
async function backToForeground() {
  const away = hiddenAt ? performance.now() - hiddenAt : 0;
  hiddenAt = 0;
  if (resumeFollowing && !app.mode) {
    resumeFollowing = false;
    await startFollowing();
    if (app.mode?.running) say('Se reanudó la escucha.');
  } else if (app.mode?.running) {
    acquireWake();
    const mic = app.mode.mic;
    if (mic && !mic.healthy && !(await mic.revive())) {
      // El micrófono no volvió: reiniciar el modo (la posición se conserva).
      app.mode.stop(); app.mode = null;
      await startFollowing();
    }
  }
  if (aligning?.stalled?.(away)) aligning.restart();
  else if (aligning) acquireWake();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') backToForeground();
  else hiddenAt = performance.now();
});
addEventListener('pageshow', e => { if (e.persisted) backToForeground(); });
// Chrome en Android congela las páginas en segundo plano (Page Lifecycle).
document.addEventListener('freeze', () => { hiddenAt ||= performance.now(); });
document.addEventListener('resume', () => backToForeground());

/* ── Secciones: Inicio, Biblioteca (lista y ficha), Repertorios, Configuración ─ */
// Cada sección tiene su dirección (#biblioteca, #cancion…): el botón Atrás
// del celular vuelve a la sección anterior en vez de cerrar la app.
let currentView = 'inicio';
const VIEWS = ['inicio', 'biblioteca', 'cancion', 'repertorios', 'config'];
function showView(name, { push = true } = {}) {
  if (!VIEWS.includes(name)) name = 'inicio';
  currentView = name;
  const tab = name === 'cancion' ? 'biblioteca' : name;
  for (const v of ['inicio', 'biblioteca', 'repertorios', 'config']) $('view-' + v).hidden = v !== tab;
  $('libHome').hidden = name === 'cancion'; $('songEditor').hidden = name !== 'cancion';
  document.querySelectorAll('.tabs button').forEach(b => b.toggleAttribute('aria-current', b.dataset.view === tab));
  document.body.dataset.view = tab;
  if (name !== 'inicio') { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); if (document.body.classList.contains('fakeFull')) { document.body.classList.remove('fakeFull'); setFullLabel(); } }
  if (name === 'cancion' && app.mode?.running && app.mode !== modes.music) stopFollowing();
  if (tab !== 'inicio') renderLists();
  if (name === 'config') offlineInfo();
  if (push && location.hash.slice(1) !== name) history.pushState(null, '', '#' + name);
  $('view-' + tab).scrollTop = 0;
}
addEventListener('popstate', () => showView(location.hash.slice(1) || 'inicio', { push: false }));
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => showView(b.dataset.view); });
function openEditor(card) {
  showView('cancion');
  if (card) { $(card).open = true; $(card).scrollIntoView({ block: 'start' }); }
}
$('backToLib').onclick = () => showView('biblioteca');
$('homeEmptyBtn').onclick = () => app.library.length ? openEditor('lyricsCard') : showView('biblioteca');
$('singSong').onclick = async () => { await saveIfEdited(); showView('inicio'); };
/** Si en la ficha quedó texto sin guardar, se guarda al salir a cantar. */
async function saveIfEdited() {
  const ed = readEditor(), s = app.song;
  if (ed.title !== (s.title || 'Sin título') || ed.artist !== (s.artist || '') || ed.lyrics !== canonical(s.lyrics)) await $('saveSong').onclick();
}
$('deleteSong').onclick = async () => { if (await deleteSong(app.song)) showView('biblioteca'); };
$('addToRepSel').onchange = async () => {
  const id = $('addToRepSel').value; $('addToRepSel').value = '';
  if (!id) return;
  const set = app.reps.sets.find(x => x.id === id);
  if (!app.library.some(x => x.id === app.song.id)) await saveSong({ ...app.song, ...readEditor() }, { quiet: true });
  if (!set.songIds.includes(app.song.id)) { set.songIds.push(app.song.id); await saveReps(); }
  note('edStatus', 'En el repertorio «' + set.name + '».', 'ok'); renderLists();
};

/* ── Ajustes ────────────────────────────────────────────────────────── */
let settingsTimer = 0;
function saveSettings() { store.kv.set('settings', app.settings).catch(() => {}); }
function saveSettingsSoon() { clearTimeout(settingsTimer); settingsTimer = setTimeout(saveSettings, 400); }
function applySettings() {
  const s = app.settings;
  $('engine').value = s.engine; $('lang').value = s.lang; $('key').value = s.key; $('lead').value = s.lead;
  $('order').value = s.order || 'order';
  $('leadOut').textContent = s.lead.toFixed(2).replace('.', ',') + ' s'; $('autoNext').checked = s.autoNext; $('voiceAssist').checked = s.voiceAssist !== false; voiceInfo(); $('keepAudio').checked = s.keepAudio;
  if (s.ahead === 3 && !s.aheadAuto) { s.ahead = 'auto'; s.aheadAuto = true; } // antes 3 era el valor por defecto
  setFont(s.font); $('ahead').value = String(s.ahead ?? 'auto'); applyAhead();
  engineInfo(); applyView(); updateFollowButton();
}
for (let k = -5; k <= 6; k++) if (k) $('key').add(new Option((k > 0 ? '+' : '−') + Math.abs(k) + ' semitono' + (Math.abs(k) > 1 ? 's' : ''), String(k)));
$('engine').onchange = () => { stopFollowing(); app.settings.engine = $('engine').value; engineInfo(); updateFollowButton(); saveSettings(); };
$('lang').onchange = () => { if (app.mode?.running) stopFollowing(); app.settings.lang = $('lang').value; saveSettings(); };
$('key').onchange = () => { app.settings.key = $('key').value; saveSettings(); if (app.mode === modes.music) app.mode.build(app.index); };
$('lead').oninput = () => { app.settings.lead = Number($('lead').value); $('leadOut').textContent = app.settings.lead.toFixed(2).replace('.', ',') + ' s'; if (app.mode?.cursor) app.mode.cursor.lead = app.settings.lead; saveSettingsSoon(); };
$('order').onchange = () => { app.settings.order = $('order').value; engineInfo(); saveSettings(); if (app.mode === modes.music && app.mode.running) app.mode.build(app.index); };
$('autoNext').onchange = () => { app.settings.autoNext = $('autoNext').checked; saveSettings(); };
$('voiceAssist').onchange = () => { app.settings.voiceAssist = $('voiceAssist').checked; saveSettings(); if (app.mode === modes.music && app.mode.running) app.mode.build(app.index); voiceInfo(); };
function voiceInfo() {
  note('voiceInfo', !app.settings.voiceAssist ? 'Apagado: la letra sigue solo a la música (y al ritmo cuando no hay acordes).'
    : app.voiceModelReady() ? 'Listo: cuando no hay música (a capela) o queda solo la voz, la app reconoce las palabras en el dispositivo, sin Internet, y ubica el verso.'
    : 'Falta el modelo de voz (76 MB, el mismo de «Sacar tiempos»). Descárgalo en «Descargas y uso sin Internet» o usando «Sacar tiempos» una vez.', app.settings.voiceAssist && !app.voiceModelReady() ? 'error' : '');
}

/* ── Repertorios y biblioteca ───────────────────────────────────────── */
const activeSet = () => app.reps?.sets.find(r => r.id === app.reps.active) || app.reps?.sets[0];
function saveReps() { return store.kv.set('reps', app.reps).catch(e => note('repStatus', 'No se pudo guardar: ' + e.message, 'error')); }
function renderRepNav() {
  const set = activeSet(); if (!set) return;
  const i = set.songIds.indexOf(app.song?.id);
  if ($('homeRep').options.length !== app.reps.sets.length || [...$('homeRep').options].some((o, k) => o.value !== app.reps.sets[k].id || o.text !== app.reps.sets[k].name)) $('homeRep').replaceChildren(...app.reps.sets.map(x => new Option(x.name, x.id)));
  $('homeRep').value = set.id;
  $('repCount').textContent = i >= 0 ? (i + 1) + ' de ' + set.songIds.length : set.songIds.length + ' canciones';
  $('songPrev').disabled = i <= 0; $('songNext').disabled = i < 0 || i >= set.songIds.length - 1;
}
async function openSongById(id, { index = 0 } = {}) {
  const song = app.library.find(s => s.id === id) || await store.songs.get(id);
  if (song) await loadSong(song, { index });
}
function navigateSong(delta) {
  const set = activeSet(), i = set.songIds.indexOf(app.song?.id), j = i + delta;
  if (i >= 0 && j >= 0 && j < set.songIds.length) openSongById(set.songIds[j]);
}
$('songPrev').onclick = () => navigateSong(-1);
$('songNext').onclick = () => navigateSong(1);
$('nextSongBtn').onclick = () => { say(''); navigateSong(1); };
// Cambiar de repertorio en Inicio: se abre su primera canción (si la actual no está en él).
$('homeRep').onchange = async () => {
  app.reps.active = $('homeRep').value; await saveReps();
  const set = activeSet();
  if (!set.songIds.includes(app.song?.id) && set.songIds.length) { stopFollowing(); await openSongById(set.songIds[0]); }
  renderLists();
};

function songTags(s) {
  const t = [];
  t.push(canonical(s.lyrics) ? ['letra', 'good'] : ['sin letra', 'warn']);
  t.push(s.fingerprint?.length ? ['audio', 'good'] : ['sin audio', 'warn']);
  if (canonical(s.lyrics)) t.push(s.marks?.length ? ['tiempos', 'good'] : ['sin tiempos', 'warn']);
  if (s.hasPista) t.push(['pista', 'good']);
  return t;
}
function songItem(s, actions, { current = false, onOpen } = {}) {
  const li = document.createElement('li'); if (current) li.className = 'current';
  const main = document.createElement('button'); main.className = 'main'; main.type = 'button';
  main.textContent = s.title || 'Sin título';
  const tags = document.createElement('span'); tags.className = 'tags';
  for (const [t, cls] of songTags(s)) { const tag = document.createElement('span'); tag.className = 'tag ' + cls; tag.textContent = (cls === 'good' ? '✓ ' : cls === 'warn' ? '⚠ ' : '') + t; tags.append(tag); }
  if (s.artist) { const sm = document.createElement('small'); sm.textContent = s.artist; main.append(sm); }
  main.append(tags);
  main.onclick = onOpen;
  li.append(main);
  for (const [label, fn, aria, disabled] of actions) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; if (aria) b.setAttribute('aria-label', aria); b.disabled = !!disabled; li.append(b); }
  return li;
}
const emptyItem = text => Object.assign(document.createElement('li'), { className: 'note', textContent: text });
const matches = (s, q) => !q || words(s.title + ' ' + (s.artist || '')).join(' ').includes(q);
const byTitle = (a, b) => (a.title || '').localeCompare(b.title || '', 'es');
async function singFromSet(id) { stopFollowing(); await openSongById(id); showView('inicio'); }
async function openInEditor(id) { if (app.song?.id !== id) { stopFollowing(); await openSongById(id); } openEditor(); }
/** Vuelve a dibujar las listas de Biblioteca y Repertorios (y el selector de Inicio). */
function renderLists() {
  if (!app.reps) return;
  const set = activeSet();
  $('repSelect').replaceChildren(...app.reps.sets.map(r => new Option(r.name, r.id))); $('repSelect').value = set.id;
  $('deleteRep').disabled = app.reps.sets.length < 2;
  $('addToRepSel').replaceChildren(new Option('+ Agregar a un repertorio…', ''), ...app.reps.sets.map(r => new Option((r.songIds.includes(app.song?.id) ? '✓ ' : '') + r.name, r.id)));
  const songsById = new Map(app.library.map(s => [s.id, s]));
  const list = set.songIds.map(id => songsById.get(id)).filter(Boolean);
  $('singRep').disabled = !list.length;
  $('repList').replaceChildren(...(list.length ? list.map((s, i) => songItem(s, [
    ['↑', () => moveInSet(i, -1), 'Subir ' + s.title, i === 0],
    ['↓', () => moveInSet(i, 1), 'Bajar ' + s.title, i === list.length - 1],
    ['✕', () => removeFromSet(s.id), 'Quitar ' + s.title + ' del repertorio'],
  ], { current: s.id === app.song?.id, onOpen: () => singFromSet(s.id) })) : [emptyItem('Repertorio vacío. Agrega canciones de la biblioteca (abajo).')]));
  const qa = words($('repAddFilter').value).join(' ');
  const avail = app.library.filter(s => !set.songIds.includes(s.id) && matches(s, qa)).sort(byTitle);
  $('repAddList').replaceChildren(...(avail.length ? avail.map(s => songItem(s, [['+ Agregar', () => addToSet(s.id), 'Agregar ' + s.title]], { onOpen: () => addToSet(s.id) }))
    : [emptyItem(app.library.length ? 'Todas las canciones ya están en este repertorio.' : 'Aún no hay canciones: agrégalas en Biblioteca.')]));
  const q = words($('libFilter').value).join(' ');
  const lib = app.library.filter(s => matches(s, q)).sort(byTitle);
  $('libList').replaceChildren(...(lib.length ? lib.map(s => songItem(s, [['🎤', () => singFromSet(s.id), 'Cantar ' + s.title]], { current: s.id === app.song?.id, onOpen: () => openInEditor(s.id) }))
    : [emptyItem(app.library.length ? 'Sin resultados.' : 'Aún no hay canciones. Agrega MP3, crea una canción nueva o búscala en internet.')]));
  renderRepNav();
}
$('libFilter').oninput = renderLists;
$('repAddFilter').oninput = renderLists;
async function mutateReps(fn) { fn(app.reps, activeSet()); await saveReps(); renderLists(); }
const moveInSet = (i, d) => mutateReps((r, set) => { const ids = set.songIds.filter(id => app.library.some(s => s.id === id)); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; set.songIds = ids; });
const removeFromSet = id => mutateReps((r, set) => { set.songIds = set.songIds.filter(x => x !== id); });
const addToSet = id => mutateReps((r, set) => { if (!set.songIds.includes(id)) set.songIds.push(id); });
$('repSelect').onchange = () => mutateReps(r => { r.active = $('repSelect').value; });
$('singRep').onclick = () => { const set = activeSet(); if (set.songIds.length) singFromSet(set.songIds.includes(app.song?.id) ? app.song.id : set.songIds[0]); };
$('createRep').onclick = () => {
  const name = $('newRep').value.trim().slice(0, 100);
  if (!name) { note('repStatus', 'Escribe un nombre.', 'error'); return; }
  const id = uid(); $('newRep').value = '';
  mutateReps(r => { r.sets.push({ id, name, songIds: [] }); r.active = id; });
  $('repAddCard').open = true;
};
$('renameRep').onclick = () => { const set = activeSet(), name = prompt('Nuevo nombre del repertorio', set.name)?.trim(); if (name) mutateReps((r, s) => { s.name = name.slice(0, 100); }); };
$('deleteRep').onclick = () => {
  const set = activeSet();
  if (app.reps.sets.length < 2 || !confirm('¿Eliminar el repertorio «' + set.name + '»? Las canciones siguen en la biblioteca.')) return;
  mutateReps(r => { r.sets = r.sets.filter(x => x.id !== set.id); r.active = r.sets[0].id; });
};
async function deleteSong(s) {
  if (!confirm('¿Eliminar «' + (s.title || 'Sin título') + '» del dispositivo (letra, tiempos, huella y audios)?')) return false;
  await store.songs.remove(s.id); await store.audio.remove(s.id).catch(() => {}); await store.audio.remove(s.id + '#pista').catch(() => {});
  app.library = app.library.filter(x => x.id !== s.id);
  await mutateReps(r => { for (const set of r.sets) set.songIds = set.songIds.filter(x => x !== s.id); });
  if (app.song?.id === s.id) {
    stopFollowing();
    const set = activeSet(), next = set.songIds[0] || app.library[0]?.id;
    if (next) await openSongById(next); else await loadSong({ id: uid(), title: '', artist: '', lyrics: '', marks: null });
  }
  note('libStatus', 'Se eliminó «' + (s.title || 'Sin título') + '».', 'ok');
  return true;
}
// Varios MP3 a la vez: cada uno se convierte en canción del repertorio.
$('addMp3').onclick = () => $('mp3Files').click();
$('mp3Files').onchange = async () => {
  const files = [...$('mp3Files').files]; $('mp3Files').value = '';
  let ok = 0;
  for (const [n, file] of files.entries()) {
    const song = { id: uid(), title: '', artist: '', lyrics: '', marks: null };
    try {
      const { lrcNote } = await importAudio(file, song, m => note('libStatus', (n + 1) + '/' + files.length + ' · ' + m));
      await saveSong(song, { quiet: true }); ok++;
      note('libStatus', (n + 1) + '/' + files.length + ' · ' + song.title + ': ' + lrcNote);
    } catch (e) { note('libStatus', file.name + ': ' + e.message, 'error'); }
  }
  note('libStatus', ok + ' de ' + files.length + ' audios agregados a la biblioteca. Revisa las marcas ⚠ (sin letra o sin tiempos) y agrégalas a un repertorio en Repertorios.', ok ? 'ok' : 'error');
};
// Búsqueda en LRCLIB
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  const q = $('query').value.trim(); if (!q) return;
  $('searchList').replaceChildren(); note('searchStatus', 'Buscando…');
  try {
    const found = await lrclib.search(q);
    note('searchStatus', found.length ? found.length + ' resultados.' : 'Sin resultados. Prueba con otras palabras.');
    $('searchList').replaceChildren(...found.map(s => {
      const view = { ...s, fingerprint: null, hasAudio: false };
      return songItem(view, [['Agregar', () => addFound(s), 'Agregar ' + s.title]], { onOpen: () => addFound(s) });
    }));
  } catch (err) { note('searchStatus', err.message, 'error'); }
};
async function addFound(s) {
  const song = { id: uid(), title: s.title, artist: s.artist, lyrics: s.lyrics, marks: s.marks, duration: s.duration, source: s.source };
  stopFollowing();
  await saveSong(song, { quiet: true }); await loadSong(song);
  openEditor('audioCard');
  note('edStatus', 'Agregada «' + s.title + '»' + (s.marks ? ' con tiempos.' : '.') + ' Carga su MP3 (2 · Audios) para seguir a la banda en vivo.', 'ok');
}
// Exportar / importar (incluye tiempos y huella; el audio no, por tamaño).
// Plan B: el repertorio como PowerPoint (por verso con tiempos, o estático por estrofas).
$('exportPptx').onclick = () => {
  const set = activeSet(), byId = new Map(app.library.map(s => [s.id, s]));
  const songs = set.songIds.map(id => byId.get(id)).filter(Boolean).map(s => {
    const lines = canonical(s.lyrics).split('\n').filter(Boolean);
    return { title: s.title, artist: s.artist || '', lines, marks: s.marks?.length === lines.length ? s.marks : null };
  }).filter(s => s.lines.length);
  if (!songs.length) { note('repStatus', 'El repertorio no tiene canciones con letra.', 'error'); return; }
  const r = buildPptx(songs, { name: set.name, lead: app.settings.lead, perSlide: $('pptxPer').value });
  const blob = new Blob([r.bytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = (set.name.replace(/[^\p{L}\p{N} _-]/gu, '_') || 'repertorio') + '.pptx'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  const untimed = songs.length - r.timed, fixed = $('pptxPer').value === 'static';
  note('repStatus', `PowerPoint listo: ${songs.length} canciones, ${r.slides} diapositivas.` + (fixed ? ' Se pasan con el control, el teclado o un toque.' : untimed ? ` ${untimed} sin tiempos de versos: esas avanzan solo con clic.` : ' Todas avanzan solas con los tiempos.'), 'ok');
};
$('exportRep').onclick = () => {
  const set = activeSet(), byId = new Map(app.library.map(s => [s.id, s]));
  const data = {
    format: 'canto-repertorio', version: 2, name: set.name,
    songs: set.songIds.map(id => byId.get(id)).filter(Boolean).map(s => ({
      title: s.title, artist: s.artist || '', lyrics: s.lyrics, ...(s.marks ? { marks: s.marks } : {}),
      ...(s.fingerprint?.length ? { fingerprint: toBase64(s.fingerprint), duration: s.duration } : {}),
    })),
  };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = (set.name.replace(/[^\p{L}\p{N} _-]/gu, '_') || 'repertorio') + '.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  note('repStatus', 'Repertorio exportado (' + Math.round(blob.size / 1024) + ' KB). En otro equipo funciona sin el MP3.', 'ok');
};
$('importRep').onclick = () => $('importFile').click();
$('importFile').onchange = async () => {
  const f = $('importFile').files[0]; $('importFile').value = ''; if (!f) return;
  try {
    if (f.size > 30e6) throw new Error('Archivo demasiado grande.');
    const data = JSON.parse(await f.text());
    if (data.format !== 'canto-repertorio' || !Array.isArray(data.songs)) throw new Error('No es un repertorio de Canto en vivo.');
    const ids = [];
    for (const x of data.songs.slice(0, 500)) {
      if (typeof x.title !== 'string' || typeof x.lyrics !== 'string') continue;
      const lyrics = canonical(x.lyrics), count = lyrics ? lyrics.split('\n').length : 0;
      const rawMarks = Array.isArray(x.marks) ? x.marks : Array.isArray(x.musicTimes) ? x.musicTimes : null;
      const marks = rawMarks && rawMarks.length === count && rawMarks.every((t, i) => Number.isFinite(t) && t >= 0 && (!i || t > rawMarks[i - 1])) ? rawMarks : null;
      let fingerprint = null;
      if (typeof x.fingerprint === 'string') { try { fingerprint = fromBase64(x.fingerprint); unpack(fingerprint); } catch { fingerprint = null; } }
      const existing = app.library.find(s => s.title === x.title.trim() && canonical(s.lyrics) === lyrics);
      const song = { ...(existing || { id: uid() }), title: x.title.trim().slice(0, 250), artist: String(x.artist || '').slice(0, 250), lyrics, marks: marks || existing?.marks || null, ...(fingerprint ? { fingerprint, duration: Number(x.duration) || fingerprint.length / 24 * HOP_S } : {}) };
      await saveSong(song, { quiet: true }); ids.push(song.id);
    }
    const id = uid();
    await mutateReps(r => { r.sets.push({ id, name: String(data.name || 'Importado').slice(0, 100), songIds: ids }); r.active = id; });
    note('repStatus', 'Importadas ' + ids.length + ' canciones.', 'ok');
  } catch (e) { note('repStatus', 'No se pudo importar: ' + e.message, 'error'); }
};

// Respaldo de todo: canciones (sin audios) y repertorios.
const songData = s => ({
  id: s.id, title: s.title, artist: s.artist || '', lyrics: s.lyrics, ...(s.marks ? { marks: s.marks } : {}),
  ...(s.fingerprint?.length ? { fingerprint: toBase64(s.fingerprint), duration: s.duration } : {}),
});
$('backupAll').onclick = () => {
  const data = { format: 'canto-respaldo', version: 1, date: new Date().toISOString(), songs: app.library.map(songData), reps: app.reps };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'canto-en-vivo-respaldo-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  note('backupStatus', 'Copia guardada: ' + app.library.length + ' canciones y ' + app.reps.sets.length + ' repertorios (' + Math.round(blob.size / 1024) + ' KB).', 'ok');
};
$('restoreAll').onclick = () => $('restoreFile').click();
$('restoreFile').onchange = async () => {
  const f = $('restoreFile').files[0]; $('restoreFile').value = ''; if (!f) return;
  try {
    if (f.size > 100e6) throw new Error('Archivo demasiado grande.');
    const data = JSON.parse(await f.text());
    if (data.format !== 'canto-respaldo' || !Array.isArray(data.songs)) throw new Error('No es una copia de Canto en vivo (para un repertorio suelto usa Repertorios → Importar).');
    let added = 0;
    for (const x of data.songs.slice(0, 5000)) {
      if (typeof x.id !== 'string' || typeof x.title !== 'string' || typeof x.lyrics !== 'string') continue;
      if (app.library.some(s => s.id === x.id)) continue; // lo que ya tienes no se toca
      const lyrics = canonical(x.lyrics), count = lyrics ? lyrics.split('\n').length : 0;
      const marks = Array.isArray(x.marks) && x.marks.length === count && x.marks.every((t, i) => Number.isFinite(t) && t >= 0 && (!i || t > x.marks[i - 1])) ? x.marks : null;
      let fingerprint = null;
      if (typeof x.fingerprint === 'string') { try { fingerprint = fromBase64(x.fingerprint); unpack(fingerprint); } catch { fingerprint = null; } }
      await saveSong({ id: x.id.slice(0, 60), title: x.title.slice(0, 250), artist: String(x.artist || '').slice(0, 250), lyrics, marks, ...(fingerprint ? { fingerprint, duration: Number(x.duration) || fingerprint.length / 24 * HOP_S } : {}) }, { quiet: true });
      added++;
    }
    const ids = new Set(app.library.map(s => s.id));
    let reps = 0;
    for (const r of (data.reps?.sets || []).slice(0, 200)) {
      if (typeof r?.name !== 'string' || !Array.isArray(r.songIds) || app.reps.sets.some(x => x.id === r.id)) continue;
      app.reps.sets.push({ id: String(r.id || uid()).slice(0, 60), name: r.name.slice(0, 100), songIds: r.songIds.filter(id => ids.has(id)) }); reps++;
    }
    await saveReps(); renderLists(); render();
    note('backupStatus', 'Restaurado: ' + added + ' canciones y ' + reps + ' repertorios nuevos (lo que ya tenías se conservó).', 'ok');
  } catch (e) { note('backupStatus', 'No se pudo restaurar: ' + e.message, 'error'); }
};

/* ── Sesión, sin conexión e instalación ─────────────────────────────── */
let sessionTimer = 0;
function saveSession() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => store.kv.set('session', { songId: app.library.some(s => s.id === app.song?.id) ? app.song.id : null, index: app.index }).catch(() => {}), 500);
}
function net() { const off = !navigator.onLine; $('netBadge').textContent = off ? 'Sin Internet' : 'En línea'; $('netBadge').className = 'badge' + (off ? ' off' : ''); offlineInfo(); }
addEventListener('online', net); addEventListener('offline', net);
/* Lista de lo que queda guardado en el dispositivo para usar sin Internet. */
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MODEL_FILES = {
  align: 'whisper-base_timestamped', 'align-precise': 'whisper-small_timestamped',
  whisper: 'whisper-tiny', phones: 'wav2vec2-lv-60-espeak-cv-ft-ONNX',
};
/** ¿Están los pesos del modelo en la caché del navegador? (los datos pueden borrarse aunque la app crea que no) */
async function modelCached(kind) {
  try {
    if (!('caches' in self)) return false;
    const keys = (await (await caches.open('transformers-cache')).keys()).map(r => r.url);
    const mine = keys.filter(u => u.includes('/' + MODEL_FILES[kind] + '/'));
    return mine.some(u => /encoder|model_quantized|model\.onnx/.test(u)) && (kind === 'phones' || mine.some(u => /decoder/.test(u)));
  } catch { return false; }
}
async function shellCached() {
  try { return !!navigator.serviceWorker?.controller && (await caches.keys()).some(k => k.startsWith('canto-shell-')); } catch { return false; }
}
async function offlineInfo() {
  const [shell, persisted, u, alignOk, preciseOk, whisperOk, phonesOk] = await Promise.all([
    shellCached(), navigator.storage?.persisted?.().catch(() => false) ?? false, store.usage(),
    modelCached('align'), modelCached('align-precise'), modelCached('whisper'), modelCached('phones'),
  ]);
  for (const [k, ok] of [['align', alignOk], ['align-precise', preciseOk], ['whisper', whisperOk], ['phones', phonesOk]]) {
    if (!ok && app.models[k] === 'ready') { delete app.models[k]; store.kv.set('models', app.models); }
  }
  const songs = app.library, ready = songs.filter(x => x.fingerprint?.length && x.marks?.length);
  const missing = songs.filter(x => !(x.fingerprint?.length && x.marks?.length));
  const item = (ok, text, hint = '', optional = false) => '<li class="' + (ok ? 'yes' : optional ? 'opt' : 'no') + '">' + (ok ? '✓ ' : optional ? '○ ' : '✗ ') + text + (hint && !ok ? '<small>' + hint + '</small>' : '') + '</li>';
  $('offlineList').innerHTML = [
    item(shell, 'App guardada en este dispositivo', 'Ábrela una vez con Internet y recárgala.'),
    item(standalone(), 'Instalada como app', isIOS() ? 'En iPhone: botón Compartir → «Agregar a inicio». Importante: si no la instalas, Safari puede borrar lo guardado tras 7 días sin abrirla.' : 'Menú del navegador → «Instalar app» o «Agregar a la pantalla principal».'),
    item(persisted, 'Datos protegidos contra limpieza automática', 'Pulsa «Dejar todo listo». Si el navegador no lo concede, instalar la app ayuda.'),
    item(songs.length && !missing.length, songs.length ? ready.length + ' de ' + songs.length + ' canciones listas para seguir en vivo (huella + tiempos)' : 'Aún no hay canciones guardadas',
      missing.length ? 'Faltan: ' + missing.slice(0, 3).map(x => '«' + esc(x.title) + '»').join(', ') + (missing.length > 3 ? ' y ' + (missing.length - 3) + ' más' : '') + '. Carga su MP3 y saca los tiempos mientras tengas Internet.' : ''),
    item(alignOk, 'Modelo para sacar tiempos del audio (76 MB)', 'Se descarga con «Dejar todo listo».'),
    item(preciseOk, 'Modelo preciso para sacar tiempos (250 MB)', 'Opcional: se descarga la primera vez que lo uses.', true),
    item(whisperOk, 'Whisper para «Escuchar solo la voz» (40 MB)', 'Opcional: se descarga la primera vez que uses ese modo.', true),
  ].join('');
  const all = shell && persisted && alignOk && songs.length && !missing.length;
  $('prepareOffline').textContent = all ? 'Todo listo ✓' : 'Dejar todo listo sin Internet';
  voiceInfo();
  $('offlineInfo').textContent = (u ? 'Espacio usado: ' + (u.used / 1048576).toFixed(0) + ' MB' + (u.quota ? ' de ' + (u.quota / 1073741824).toFixed(1) + ' GB disponibles.' : '.') : '');
}
/** Descarga el modelo para sacar tiempos sin procesar nada (queda guardado). */
function downloadModel(kind, onInfo) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../asr-worker.js?mode=' + kind, import.meta.url), { type: 'module', name: kind });
    w.onerror = e => { w.terminate(); reject(new Error(e.message || 'No se pudo descargar.')); };
    w.onmessage = ({ data: d }) => {
      if (d.loading) onInfo('Descargando el modelo · ' + d.loading);
      else if (d.ready) { w.terminate(); app.models[kind] = 'ready'; store.kv.set('models', app.models); resolve(); }
      else if (d.fatal) { w.terminate(); reject(new Error(d.fatal)); }
    };
  });
}
$('prepareOffline').onclick = async () => {
  const btn = $('prepareOffline'); btn.disabled = true;
  try {
    await store.persist();
    if (!navigator.serviceWorker?.controller) note('offlineInfo', 'Recarga la página una vez con Internet para guardar la app.', 'error');
    if (!(await modelCached('align'))) {
      if (!navigator.onLine) throw new Error('Conéctate a Internet para descargar el modelo (76 MB, una sola vez).');
      acquireWake();
      await downloadModel('align', m => note('offlineInfo', m + ' · deja la pantalla encendida'));
      if (!app.mode?.running) releaseWake();
    }
    await offlineInfo();
    if (!standalone()) $('offlineList').querySelector('li:nth-child(2)')?.scrollIntoView({ block: 'nearest' });
  } catch (e) {
    note('offlineInfo', navigator.onLine && !/Conéctate/.test(e.message) ? 'Se cortó la descarga (¿se bloqueó la pantalla o falló la red?). Vuelve a pulsar «Dejar todo listo».' : e.message, 'error');
    if (!app.mode?.running) releaseWake();
  } finally { btn.disabled = false; }
};
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; $('installBtn').hidden = false; });
$('installBtn').onclick = async () => { if (!installPrompt) return; const p = installPrompt; installPrompt = null; await p.prompt(); $('installBtn').hidden = true; };
// Si el navegador guarda la página para volver a ella (bfcache), se suelta
// el micrófono y se retoma al volver.
addEventListener('pagehide', e => { if (app.mode?.running && e.persisted) { stopFollowing(); resumeFollowing = true; } });

/* ── Arranque ───────────────────────────────────────────────────────── */
async function init() {
  status('Cargando…');
  try {
    const legacy = await migrateLegacy(store);
    const [settings, library, reps, session, models] = await Promise.all([
      store.kv.get('settings', null), store.songs.all(), store.kv.get('reps', null), store.kv.get('session', null), store.kv.get('models', {}),
    ]);
    app.settings = { ...DEFAULT_SETTINGS, ...(legacy?.settings || {}), ...(settings || {}) };
    if (!app.settings.v2) { if (app.settings.engine === 'track') app.settings.engine = 'music'; app.settings.v2 = true; saveSettings(); }
    // v3: entre canciones se pasa con botón (no sola) y la letra va en orden.
    if (!app.settings.v3) { app.settings.autoNext = false; app.settings.order = 'order'; app.settings.v3 = true; saveSettings(); }
    app.library = library; app.models = models || {};
    app.reps = reps?.sets?.length ? reps : { active: 'r1', sets: [{ id: 'r1', name: 'Mi repertorio', songIds: [] }] };
    if (!reps) await saveReps();
    if (!modes[app.settings.engine]) app.settings.engine = 'music'; // «Ensayo» pasó a Biblioteca
    applySettings(); showView(location.hash.slice(1) || 'inicio', { push: false });
    const last = session?.songId && library.find(s => s.id === session.songId);
    await loadSong(last || library[0] || { id: uid(), ...DEMO, marks: null }, { index: last ? session.index : 0 });
    if (legacy?.count) say('Se importaron ' + legacy.count + ' canciones de la versión anterior.');
    status('Listo');
  } catch (e) {
    status('Error', 'error'); say('No se pudo abrir el almacenamiento local: ' + e.message + '. Puedes usar la app, pero no se guardarán cambios.', true);
    app.reps = { active: 'r1', sets: [{ id: 'r1', name: 'Mi repertorio', songIds: [] }] }; applySettings();
    await loadSong({ id: uid(), ...DEMO, marks: null });
  }
  if (!window.SpeechRecognition && !window.webkitSpeechRecognition) $('engine').querySelector('[value=voice]').textContent += ' · no disponible aquí';
  net();
  if ('serviceWorker' in navigator && isSecureContext) {
    navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(offlineInfo).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', offlineInfo);
  }
}
init();
if (new URLSearchParams(location.search).has('debug')) globalThis.canto = { app, modes };
$('offlineCard').addEventListener('toggle', () => { if ($('offlineCard').open) offlineInfo(); });
