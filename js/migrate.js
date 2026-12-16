// Importa una sola vez los datos de la versión anterior (localStorage):
// canciones guardadas, repertorios, tiempos musicales y ajustes.
// Las huellas antiguas no son compatibles con el motor nuevo: hay que volver
// a cargar el MP3, pero los tiempos de los versos se conservan.
import { canonical } from './text-match.js';

const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
function lyricsKey(lyrics) {
  let h = 2166136261;
  for (const c of canonical(lyrics)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return 'cantoCue-' + (h >>> 0);
}
const ENGINES = { browser: 'voice', local: 'whisper', phones: 'phones', music: 'music' };

export async function migrateLegacy(store) {
  if (await store.kv.get('migrated', false)) return null;
  let lib, reps, snap;
  try { lib = read('canto-song-library-v1'); reps = read('canto-repertoires-v1'); snap = read('canto-offline-snapshot-v1'); } catch { /* sin acceso */ }
  const songs = new Map(), uid = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const add = s => {
    if (!s || typeof s.title !== 'string' || typeof s.lyrics !== 'string') return null;
    const lyrics = canonical(s.lyrics); if (!lyrics) return null;
    const key = s.title.trim() + '\n' + lyrics;
    if (songs.has(key)) return songs.get(key).id;
    const count = lyrics.split('\n').length, marks = read(lyricsKey(lyrics) + '-music-marks-v1');
    const song = { id: uid(), title: s.title.trim() || 'Sin título', artist: String(s.artist || '').trim(), lyrics, marks: Array.isArray(marks) && marks.length === count && marks.every(Number.isFinite) ? marks : null };
    songs.set(key, song); return song.id;
  };
  (Array.isArray(lib) ? lib : []).forEach(add);
  const sets = [];
  if (reps && Array.isArray(reps.sets)) for (const r of reps.sets) {
    if (!r || typeof r.name !== 'string' || !Array.isArray(r.songs)) continue;
    sets.push({ id: typeof r.id === 'string' ? r.id : uid(), name: r.name, songIds: r.songs.map(add).filter(Boolean) });
  }
  if (snap?.lyrics) add({ title: snap.title || 'Sin título', lyrics: snap.lyrics });
  for (const s of songs.values()) await store.songs.put(s);
  const hasDemoOnly = songs.size === 1 && [...songs.values()][0].title === 'Prueba de seguimiento';
  if (sets.some(s => s.songIds.length)) await store.kv.set('reps', { active: sets.find(s => s.id === reps.active)?.id || sets[0].id, sets });
  const settings = {};
  if (snap) {
    if (ENGINES[snap.engine]) settings.engine = ENGINES[snap.engine];
    if (typeof snap.lang === 'string') settings.lang = snap.lang;
    if (Number(snap.font) >= 20) settings.font = Number(snap.font);
  }
  await store.kv.set('migrated', true);
  return { count: hasDemoOnly ? 0 : songs.size, settings };
}
