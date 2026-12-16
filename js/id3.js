// Lee título y artista de un archivo de audio: etiquetas ID3v2 del MP3 o,
// si no hay, el nombre del archivo («Artista - Título.mp3»).

function decodeText(bytes) {
  const enc = bytes[0], body = bytes.subarray(1);
  let text;
  if (enc === 1 || enc === 2) {
    let le = enc === 1, start = 0;
    if (enc === 1 && body.length >= 2) {
      if (body[0] === 0xFF && body[1] === 0xFE) { le = true; start = 2; } else if (body[0] === 0xFE && body[1] === 0xFF) { le = false; start = 2; }
    }
    text = new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(body.subarray(start, start + ((body.length - start) & ~1)));
  } else text = new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(body);
  return text.replace(/\0[\s\S]*$/, '').trim();
}

export function parseID3(buf) {
  const b = new Uint8Array(buf), tags = {};
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return tags;
  const major = b[3], flags = b[5];
  const size = (b[6] & 0x7f) << 21 | (b[7] & 0x7f) << 14 | (b[8] & 0x7f) << 7 | (b[9] & 0x7f);
  let p = 10;
  const end = Math.min(b.length, 10 + size);
  if (flags & 0x40 && major >= 3) {
    const ext = major === 4 ? ((b[p] & 0x7f) << 21 | (b[p + 1] & 0x7f) << 14 | (b[p + 2] & 0x7f) << 7 | (b[p + 3] & 0x7f)) : ((b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]) + 4);
    p += ext;
  }
  const wanted = major === 2 ? { TT2: 'title', TP1: 'artist', TAL: 'album' } : { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
  const idLen = major === 2 ? 3 : 4, headLen = major === 2 ? 6 : 10;
  while (p + headLen <= end) {
    const id = String.fromCharCode(...b.subarray(p, p + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let len;
    if (major === 2) len = b[p + 3] << 16 | b[p + 4] << 8 | b[p + 5];
    else if (major === 4) len = (b[p + 4] & 0x7f) << 21 | (b[p + 5] & 0x7f) << 14 | (b[p + 6] & 0x7f) << 7 | (b[p + 7] & 0x7f);
    else len = (b[p + 4] << 24 | b[p + 5] << 16 | b[p + 6] << 8 | b[p + 7]) >>> 0;
    const start = p + headLen;
    if (len <= 0 || start + len > end) break;
    if (wanted[id]) { try { tags[wanted[id]] = decodeText(b.subarray(start, start + len)); } catch { /* etiqueta dañada */ } }
    p = start + len;
  }
  return tags;
}

export function fromFileName(name) {
  const base = String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/^\d{1,3}[\s.\-]+/, '').trim();
  const parts = base.split(/\s+-\s+/);
  return parts.length >= 2 ? { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() } : { title: base };
}

export async function readTags(file) {
  let tags = {};
  try { tags = parseID3(await file.slice(0, 512 * 1024).arrayBuffer()); } catch { /* sin etiquetas */ }
  const guess = fromFileName(file.name);
  return { title: tags.title || guess.title || '', artist: tags.artist || guess.artist || '', album: tags.album || '' };
}
