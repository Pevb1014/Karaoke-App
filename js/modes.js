// Formas de seguir la letra. Todas comparten la misma interfaz:
//   start() · stop() · songChanged() · seek(index) · running
// y se comunican con la app mediante `app.follow(index, info)`,
// `app.progress(fraction)`, `app.say(texto)` y `app.songEnded()`.
import { MicCapture } from './capture.js';
import { FeatureExtractor, Smoother, Follower, VerseCursor, SeqFollower, SeqCursor, N, HOP, HOP_S, unpack } from './music-engine.js';
import { findMatch } from './text-match.js';
import { locatePhones } from './phones.js';
import { mapTime } from './pista.js';
import { VoiceAssist } from './voice-assist.js';

const clock = () => performance.now();
const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

/* ── Música en vivo: micrófono + huella de la grabación ─────────────── */
export class MusicMode {
  constructor(app) { this.app = app; this.running = false; this.mic = null; }
  get ready() { const s = this.app.song; return !!(s?.fingerprint?.length && this.app.hasMarks()); }
  why() {
    const s = this.app.song;
    if (!s?.fingerprint?.length) return 'Carga el MP3 de esta canción (Canción → Audio) para crear su huella musical.';
    if (!this.app.hasMarks()) return 'Faltan los tiempos de los versos: márcalos mientras suena el MP3, o búscalos en LRCLIB.';
    return '';
  }
  build(startIndex) {
    const s = this.app.song;
    this.follower = null; this.cursor = null;
    if (!this.ready) { this.app.say(this.why(), true); this.app.status('Sin huella musical · avanza con ← →'); return; }
    const marks = s.marks, opts = this.app.settings;
    // «En orden» (por defecto): la letra avanza siempre hacia adelante y la
    // música solo marca la velocidad; no la confunden las partes repetidas.
    // «Libre»: busca en toda la canción (sigue repeticiones y saltos).
    this.ordered = opts.order !== 'free';
    this.follower = new (this.ordered ? SeqFollower : Follower)(unpack(s.fingerprint), {
      autoKey: opts.key === 'auto', shift: opts.key === 'auto' ? 0 : ((Number(opts.key) % 12) + 12) % 12,
      startSeconds: startIndex > 0 ? marks[startIndex] : 0, startSpread: startIndex > 0 ? 1.5 : (this.ordered ? 1 : 4),
      ...(this.ordered ? {} : FREE),
    });
    // Libre: los saltos lejanos se confirman ~1 s antes de mostrarse, y entre
    // versos con la misma letra se queda con el más cercano.
    this.cursor = new (this.ordered ? SeqCursor : VerseCursor)(marks, { lead: opts.lead, ...(this.ordered ? {} : { confirmFrames: 8, texts: this.app.lines }) });
    this.cursor.set(startIndex);
    this.sm.reset();
    // Voz de apoyo (a capela, o cuando la banda baja y queda la voz).
    this.va = opts.voiceAssist !== false && this.app.voiceModelReady?.() ? new VoiceAssist({ lines: this.app.lines, marks, duration: s.duration }) : null;
    this.voiceRing = this.va ? new Float32Array(16000 * 3.5) : null; this.voiceId = (this.voiceId || 0) + 1;
    this.endedAt = 0; this.nearEnd = false; this.locked = false;
  }
  async start() {
    if (this.running) return;
    this.fx = new FeatureExtractor(); this.sm = new Smoother();
    this.ring = new Float32Array(N); this.lastSay = 0;
    this.build(this.app.index);
    if (this.va) listener(this.app); // se prepara mientras arranca la banda
    this.mic = new MicCapture();
    this.mic.onblock = b => this.block(b);
    this.mic.onended = () => this.app.fail('audio-capture');
    this.running = true;
    try { await this.mic.start(); } catch (e) { this.running = false; throw e; }
    this.app.say(this.follower ? 'Escuchando la música… empieza a tocar.' : this.why(), !this.follower);
  }
  block(b) {
    this.ring.copyWithin(0, HOP); this.ring.set(b, N - HOP);
    let e = 0; for (let i = 0; i < b.length; i++) e += b[i] * b[i];
    this.app.level?.(Math.sqrt(e / b.length));
    if (!this.follower) return;
    const quiet = Math.sqrt(e / b.length) < 0.0015;
    // Volumen de la ventana analizada: distingue una pausa de la banda (baja
    // el volumen) de un pasaje sin acordes claros (percusión, saludos).
    let er = 0; for (let i = 0; i < N; i++) er += this.ring[i] * this.ring[i];
    const est = this.follower.push(this.sm.push(this.fx.compute(this.ring)), quiet, Math.sqrt(er / N));
    const v = this.cursor.update(est);
    if (v != null) this.app.follow(v, { source: 'music' });
    if (this.va) this.listenVoice(b, est, Math.sqrt(er / N));
    if (est.locked && !est.silent) {
      this.app.progress(this.cursor.progress(est.seconds));
      if (!this.locked) { this.locked = true; this.app.say(''); }
    }
    this.checkEnd(est);
    const t = clock();
    // ¿Duda? (buscando, o poca certeza): la pantalla muestra más versos.
    // Se activa al instante y se quita tras 1,5 s de seguridad.
    const doubt = this.ordered ? false : !est.silent && (!est.locked || est.confidence < 0.6);
    if (doubt) { this.sureSince = 0; this.app.unsure?.(true); }
    else if (!this.sureSince) this.sureSince = t;
    else if (t - this.sureSince > 1500) this.app.unsure?.(false);
    if (t - this.lastSay > 400) {
      this.lastSay = t;
      const shift = est.shift ? ' · tono ' + (est.shift > 6 ? est.shift - 12 : '+' + est.shift) : '';
      const msg = this.va?.listening && this.voiceSaid && t - this.voiceSaid < 4000 ? 'Siguiendo la voz · ' + fmt(est.seconds)
        : est.waiting ? 'Esperando que arranque la música…'
        : est.silent ? (this.ordered ? 'La música paró · la letra espera' : 'Esperando música…')
        : est.locked ? (this.ordered ? 'En orden · ' : 'Siguiendo · ') + fmt(est.seconds) + shift : 'Buscando la posición…';
      this.app.status(msg, est.locked && !est.silent ? 'live' : '');
    }
  }
  // Guarda los últimos 3,5 s y, si la música no ayuda pero hay sonido, pide
  // reconocer la voz (una consulta a la vez, como mucho una por segundo).
  listenVoice(b, est, rms) {
    const ring = this.voiceRing;
    ring.copyWithin(0, b.length); ring.set(b, ring.length - b.length);
    if (!this.va.frame(est, rms, clock() / 1000)) return;
    const w = listener(this.app);
    if (!w?.ready) { this.va.busy = false; return; }
    const audio = ring.slice(), id = this.voiceId, sent = clock();
    const stats = this.voiceStats ??= { asks: 0, moves: 0, ms: 0, last: '' };
    stats.asks++;
    w.onresult = d => {
      if (!this.running || id !== this.voiceId || !this.va) return;
      stats.ms += clock() - sent; stats.last = d.text || d.error || '';
      if (d.error) { this.va.busy = false; return; }
      const m = this.va.result(d.text || '', this.cursor.index, (clock() - sent) / 1000);
      if (m) stats.moves++;
      if (!m) return;
      this.voiceSaid = clock();
      this.follower.relocate?.(m.seconds, 0.6);
      if (m.verse !== this.cursor.index) { this.cursor.set(m.verse); this.app.follow(m.verse, { source: 'voice' }); }
    };
    w.worker.postMessage({ audio, id, language: (this.app.settings.lang || 'es').slice(0, 2) }, [audio.buffer]);
  }
  // Fin de la canción: pasó el último verso, llegó al final de la huella y
  // luego hubo silencio (o cambió la música) durante ~2,5 s.
  checkEnd(est) {
    const s = this.app.song, total = this.follower.M * HOP_S;
    if (est.locked && !est.silent && est.seconds > Math.max(s.marks.at(-1), total - 8)) this.nearEnd = true;
    if (!this.nearEnd) return;
    if (est.silent || !est.locked) { if (!this.endedAt) this.endedAt = clock(); else if (clock() - this.endedAt > 2500) { this.nearEnd = false; this.endedAt = 0; this.app.songEnded(); } }
    else this.endedAt = 0;
  }
  songChanged() { if (this.running) { this.build(0); if (this.follower) this.app.say('Canción cambiada · escuchando…'); } }
  seek(index) {
    if (!this.follower) return;
    // Ya sonando: reubicar sin olvidar el tono ni el volumen aprendidos.
    const t = this.app.song.marks[index];
    if (this.follower.relocate && this.follower.frames > 0) this.follower.relocate(t, 1.5); else this.follower.seek(t, 1.5);
    this.cursor.set(index); this.nearEnd = false; this.endedAt = 0;
  }
  stop() { this.running = false; this.mic?.stop(); this.mic = null; this.follower = null; this.va = null; }
}

/** Ajustes del modo libre (medidos con el repertorio vallenato). */
const FREE = { nearTwin: 0.6, forget: 0.998, keySwitch: 10 };

/* Modelo de voz de apoyo: uno solo, cargado al empezar a escuchar (desde la
   caché del dispositivo: es el mismo de «Sacar tiempos»). */
let listenW = null;
export function listener(app) {
  if (listenW) return listenW;
  const w = { worker: new Worker(new URL('../asr-worker.js?mode=listen', import.meta.url), { type: 'module', name: 'listen' }), ready: false, onresult: null };
  listenW = w;
  w.worker.onerror = () => { w.worker.terminate(); if (listenW === w) listenW = null; };
  w.worker.onmessage = ({ data: d }) => {
    if (d.fatal) { w.worker.terminate(); if (listenW === w) listenW = null; return; }
    if (d.ready) { w.ready = true; return; }
    if (d.loading) return;
    w.onresult?.(d);
  };
  return w;
}

/* ── Pista: reproduce el MP3 guardado; la letra va exacta ──────────── */
// Con `pista: true` reproduce la pista sin voz y traduce su tiempo al de la
// grabación original (los tiempos de los versos son de la original).
export class TrackMode {
  constructor(app, player, { pista = false } = {}) { this.app = app; this.player = player; this.pista = pista; this.running = false; this.url = null; this.loop = this.loop.bind(this); }
  get ready() { return this.app.hasMarks() && (!this.pista || !!this.app.song?.hasPista); }
  why() { return !this.app.hasMarks() ? 'Faltan los tiempos de los versos de esta canción.' : this.pista && !this.app.song?.hasPista ? 'Esta canción no tiene pista sin voz.' : ''; }
  async load() {
    const s = this.app.song;
    if (this.url) { URL.revokeObjectURL(this.url); this.url = null; }
    const blob = s?.id ? await this.app.getAudio(this.pista ? s.id + '#pista' : s.id) : null;
    if (this.pista && !blob) throw Object.assign(new Error('No se encontró la pista guardada. Vuelve a cargarla en Biblioteca.'), { code: 'nopista' });
    this.silent = !blob;
    if (blob) { this.url = URL.createObjectURL(blob); this.player.src = this.url; }
    else this.player.removeAttribute('src');
    this.t0 = 0; this.offset = 0;
  }
  now() {
    if (this.silent) return this.offset + (this.t0 ? (clock() - this.t0) / 1000 : 0);
    const s = this.app.song;
    return this.pista ? mapTime(s.pistaMap, s.pistaStep, this.player.currentTime) : this.player.currentTime;
  }
  /** Segundo de la pista en que suena el segundo `t` de la original. */
  toTrack(t) {
    const s = this.app.song, m = s.pistaMap;
    if (!this.pista || !m?.length) return t;
    let k = 0; while (k + 1 < m.length && m[k + 1] <= t) k++;
    const a = m[k], b = m[k + 1] ?? a + s.pistaStep;
    return (k + (b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 0)) * s.pistaStep;
  }
  async start() {
    if (!this.ready) { this.app.say(this.why(), true); return false; }
    await this.load();
    this.running = true;
    this.cursor = new VerseCursor(this.app.song.marks, { lead: this.app.settings.lead });
    await this.seek(this.app.index, true);
    this.app.say(this.silent ? 'Sin audio guardado: avance por tiempos (ensayo).' : this.pista ? 'Sonando la pista sin voz: la letra la sigue.' : 'Reproduciendo la grabación.');
    requestAnimationFrame(this.loop);
    return true;
  }
  async play() {
    if (this.silent) { this.t0 = clock(); return; }
    try { await this.player.play(); } catch (e) { this.app.say('No se pudo reproducir: ' + e.message, true); this.stop(); this.app.stopped(); }
  }
  async seek(index, autoplay = false) {
    if (!this.running) return;
    const target = index > 0 ? Math.max(0, this.app.song.marks[index] - 0.6) : 0;
    this.cursor?.set(index);
    if (this.silent) { this.offset = target; this.t0 = clock(); }
    else { this.player.currentTime = this.toTrack(target); if (autoplay) await this.play(); }
  }
  loop() {
    if (!this.running) return;
    const t = this.now(), lead = this.app.settings.lead;
    const v = this.cursor.verseAt(t + lead);
    if (v !== this.app.index) { this.cursor.set(v); this.app.follow(v, { source: 'track' }); }
    this.app.progress(this.cursor.progress(t));
    this.app.status((this.silent ? 'Ensayo · ' : this.pista ? 'Pista · ' : 'Grabación · ') + fmt(this.silent ? t : this.player.currentTime), 'live');
    const end = this.silent ? this.app.song.marks.at(-1) + 6 : null;
    if ((this.silent && t > end) || (!this.silent && this.player.ended)) { this.running = false; this.app.songEnded(); return; }
    requestAnimationFrame(this.loop);
  }
  async songChanged() {
    if (!this.running) return;
    this.running = false; this.player.pause();
    if (await this.start() === false) this.app.stopped();
  }
  stop() { this.running = false; this.player.pause(); }
}

/* ── Voz: reconocimiento del navegador (requiere Internet) ─────────── */
export class BrowserVoiceMode {
  constructor(app) { this.app = app; this.running = false; this.SR = window.SpeechRecognition || window.webkitSpeechRecognition; }
  get ready() { return !!this.SR; }
  why() { return this.SR ? '' : 'Este navegador no tiene reconocimiento de voz. Usa Chrome o elige Música en vivo.'; }
  async start() {
    if (!this.SR) throw Object.assign(new Error(this.why()), { code: 'unsupported' });
    if (!navigator.onLine) throw Object.assign(new Error('El reconocimiento del navegador necesita Internet. Usa Música en vivo o Whisper local.'), { code: 'network' });
    this.running = true; this.restarts = 0; this.last = '';
    this.open();
  }
  open() {
    const r = this.rec = new this.SR();
    r.lang = this.app.settings.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    const mine = () => this.rec === r && this.running;
    r.onstart = () => { if (mine()) { this.app.status('Escuchando la voz', 'live'); this.app.say('Escuchando · canta un verso'); } };
    r.onresult = e => {
      if (!mine()) return;
      this.restarts = 0;
      const parts = [];
      for (let k = Math.max(0, e.results.length - 3); k < e.results.length; k++) parts.push(e.results[k][0].transcript);
      this.app.heard(parts.join(' '));
    };
    r.onerror = e => {
      if (!mine()) return;
      if (e.error === 'no-speech' || e.error === 'aborted') return; // onend reinicia
      this.running = false; this.app.fail(e.error);
    };
    // Chrome corta la escucha cada cierto tiempo: se reanuda sola.
    r.onend = () => {
      if (!mine()) return;
      if (++this.restarts > 8) { this.running = false; this.app.fail('ended'); return; }
      setTimeout(() => { if (mine()) try { r.start(); } catch { this.open(); } }, 150);
    };
    r.start();
  }
  songChanged() {}
  seek() {}
  stop() { this.running = false; const r = this.rec; this.rec = null; try { r?.abort(); } catch { /* ya cerrado */ } }
}

/* ── Voz local: Whisper o modelo fonético en un worker ─────────────── */
const workers = {};
export class LocalVoiceMode {
  constructor(app, kind) { this.app = app; this.kind = kind; this.running = false; this.name = kind === 'phones' ? 'Fonético' : 'Whisper'; }
  get ready() { return workers[this.kind]?.ready === true; }
  why() { return ''; }
  prepare() {
    if (workers[this.kind]) return workers[this.kind].promise;
    const w = { worker: new Worker(new URL('../asr-worker.js?mode=' + this.kind, import.meta.url), { type: 'module', name: this.kind }), ready: false };
    workers[this.kind] = w;
    w.promise = new Promise((resolve, reject) => {
      w.worker.onerror = e => { delete workers[this.kind]; w.worker.terminate(); reject(new Error(e.message || 'No se pudo iniciar el modelo local.')); };
      w.worker.onmessage = ({ data: d }) => {
        if (d.fatal) { delete workers[this.kind]; w.worker.terminate(); reject(new Error(d.fatal)); return; }
        if (d.loading) { this.app.say('Preparando ' + this.name + ' · ' + d.loading); return; }
        if (d.ready) { w.ready = true; this.app.modelReady(this.kind); resolve(); return; }
        w.onresult?.(d);
      };
    });
    return w.promise;
  }
  async start() {
    this.running = true;
    this.app.status('Preparando ' + this.name + '…');
    await this.prepare();
    if (!this.running) return;
    const w = workers[this.kind];
    this.ring = new Float32Array(16000 * 3.5); this.filled = 0; this.since = 0; this.busy = false; this.id = 0;
    w.onresult = d => {
      this.busy = false;
      if (!this.running || d.id !== this.id) return;
      if (d.error) { this.app.say('Error de ' + this.name + ': ' + d.error, true); return; }
      if (this.kind === 'phones') this.app.heardPhones(d.text); else this.app.heard(d.text);
    };
    this.mic = new MicCapture({ filter: this.kind === 'phones' ? [110, 6500] : null });
    this.mic.onended = () => this.app.fail('audio-capture');
    this.mic.onblock = b => this.block(b);
    await this.mic.start();
    this.app.status(this.name + ' · escuchando', 'live');
    this.app.say('Escuchando · canta un verso…');
  }
  block(b) {
    const ring = this.ring;
    let e = 0; for (let i = 0; i < b.length; i++) e += b[i] * b[i];
    this.app.level?.(Math.sqrt(e / b.length));
    ring.copyWithin(0, b.length); ring.set(b, ring.length - b.length);
    this.filled = Math.min(ring.length, this.filled + b.length); this.since += b.length;
    // Una consulta por segundo con los últimos 3,5 s de audio.
    if (this.busy || this.since < 16000 || this.filled < 24000) return;
    this.since = 0;
    let sum = 0;
    for (let k = ring.length - 16000; k < ring.length; k++) sum += ring[k] * ring[k];
    if (Math.sqrt(sum / 16000) < 0.004) { this.app.say('Señal baja · acerca el micrófono a la voz'); return; }
    this.busy = true;
    const audio = ring.slice(-this.filled);
    workers[this.kind].worker.postMessage({ audio, id: ++this.id, language: this.app.settings.lang.split('-')[0] }, [audio.buffer]);
  }
  songChanged() { this.filled = 0; this.id++; }
  seek() {}
  stop() { this.running = false; this.mic?.stop(); this.mic = null; }
}

/* ── Utilidades de coincidencia compartidas por los modos de voz ───── */
export function matchText(text, app) {
  return findMatch(text, app.refWords, app.index);
}
export function matchPhones(text, app) {
  return locatePhones(text, app.phoneRefs, app.index);
}
