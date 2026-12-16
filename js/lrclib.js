// LRCLIB (https://lrclib.net): base pública y gratuita de letras, muchas con
// el tiempo de cada verso. No requiere clave. Solo se usa con Internet.
import { canonical } from './text-match.js';

const API = 'https://lrclib.net/api/';
const HEADERS = { 'Lrclib-Client': 'Canto en vivo v4 (https://github.com/Pevb1014/Karaoke-App)' };
let waitUntil = 0;

async function call(path, params, timeout = 12000) {
  if (!navigator.onLine) throw new Error('Sin Internet.');
  if (Date.now() < waitUntil) throw new Error('Espera ' + Math.ceil((waitUntil - Date.now()) / 1000) + ' s antes de volver a buscar.');
  const url = new URL(path, API);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ac.signal, headers: HEADERS, cache: 'no-store' });
    if (res.status === 429) { waitUntil = Date.now() + (Number(res.headers.get('Retry-After')) || 60) * 1000; throw new Error('Demasiadas búsquedas seguidas. Espera un minuto.'); }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('LRCLIB respondió ' + res.status);
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('LRCLIB no respondió a tiempo.');
    throw e;
  } finally { clearTimeout(t); }
}

/** «[01:02.50] texto» → [{time, text}] */
export function parseLRC(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!stamps.length) continue;
    const lyric = line.replace(/\[[^\]]*\]/g, '').trim();
    if (!lyric) continue;
    for (const m of stamps) {
      const time = Number(m[1]) * 60 + Number(m[2].replace(':', '.'));
      if (Number.isFinite(time)) out.push({ time, text: lyric });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Resultado de LRCLIB → canción de la app (con tiempos si los trae). */
export function toSong(x) {
  if (!x || x.instrumental) return null;
  const timed = parseLRC(x.syncedLyrics);
  const lyrics = timed.length ? timed.map(l => l.text).join('\n') : canonical(x.plainLyrics);
  if (!lyrics) return null;
  return {
    title: String(x.trackName || x.name || '').trim(), artist: String(x.artistName || '').trim(),
    album: String(x.albumName || '').trim(), duration: Number(x.duration) || 0,
    lyrics, marks: timed.length ? timed.map(l => l.time) : null, source: 'lrclib:' + x.id,
  };
}

export async function search(q) {
  const data = await call('search', { q });
  return (Array.isArray(data) ? data : []).map(toSong).filter(Boolean).slice(0, 25);
}

/**
 * Busca la letra sincronizada que corresponde a un audio concreto: mismo
 * título y artista y duración parecida (±3 s), para que los tiempos sirvan.
 */
export async function findForAudio({ title, artist, duration }) {
  if (!title) return null;
  let list = await call('search', { track_name: title, artist_name: artist });
  if ((!Array.isArray(list) || !list.length) && artist) list = await call('search', { q: artist + ' ' + title });
  const songs = (Array.isArray(list) ? list : []).map(toSong).filter(Boolean);
  const close = s => !duration || !s.duration || Math.abs(s.duration - duration) <= 3;
  return songs.find(s => s.marks && close(s)) || songs.find(close) || null;
}
