// Exporta un repertorio a PowerPoint (.pptx), sin librerías ni Internet.
//
// Es el «plan B» por si falla el seguimiento: muestra la estrofa entera
// (hasta 4 renglones) con el renglón que se canta resaltado; o, si se
// prefiere, un renglón grande y el siguiente más pequeño.
//  - Cada canción empieza con una portada con un botón «► Empezar»: se
//    pulsa cuando arranca la banda (tocar en otro lado no avanza; el
//    teclado y el control remoto sí).
//  - Si la canción tiene tiempos, los versos pasan solos al ritmo de la
//    grabación; un clic adelanta y ← retrocede, por si la banda va
//    distinto.
//  - El último verso de cada canción espera un clic: no se pasa sola a la
//    siguiente canción.
//  - Las canciones sin tiempos avanzan solo con clic.
//  - Con 2 o más canciones, la primera diapositiva es un ÍNDICE: tocar una
//    canción salta a su portada; y cada diapositiva tiene un botón
//    «☰ Canciones» para volver al índice (cambiar de canción en cualquier
//    momento, por ejemplo si la banda cambia el orden).
// PowerPoint no escucha: si la banda va más rápido o más lento que la
// grabación, alguien corrige con el clic.

const EMU = 914400;                        // por pulgada
const W = Math.round(13.333 * EMU), H = 7.5 * EMU;   // 16:9

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const CT = 'application/vnd.openxmlformats-officedocument.';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // caracteres de control no permitidos en XML
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/* ── Diapositivas ───────────────────────────────────────────────────── */
const COLORS = { bg: '0E0F16', now: 'FFFFFF', next: '8C93A8', done: '4E5466', title: 'BBF76B', small: '8C93A8' };

/** Tamaño de letra (centésimas de punto) según el largo del verso: calculado
 *  para que quepa sin depender del ajuste automático (PowerPoint y
 *  LibreOffice lo aplican distinto). */
export function fitSize(text, big = true) {
  const n = String(text).length;
  if (!big) return n <= 40 ? 3200 : n <= 70 ? 2800 : 2400;
  return n <= 22 ? 7200 : n <= 34 ? 6000 : n <= 50 ? 5400 : n <= 90 ? 4400 : n <= 140 ? 3600 : 2800;
}

let shapeId = 1, slideLinks = [];
/** `link`: clave del destino ('index' o 'song:N'); toda la caja es clicable.
 *  `fill`/`line`: fondo y borde (para que se vea como botón). */
function textBox(name, { x, y, w, h }, text, { size, color, bold = false, italic = false, anchor = 'ctr', link = null, fill = null, line = null, align = 'ctr' }) {
  const id = ++shapeId;
  let click = '';
  if (link === 'next') click = '<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=nextslide"/>';
  else if (link) { slideLinks.push(link); click = `<a:hlinkClick r:id="rId${slideLinks.length + 1}" action="ppaction://hlinksldjump"/>`; }
  const fillXml = fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : '<a:noFill/>';
  const lineXml = line ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${line}"/></a:solidFill></a:ln>` : '';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}">${click}</p:cNvPr><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="${fill || line ? 'roundRect' : 'rect'}"><a:avLst/></a:prstGeom>${fillXml}${lineXml}</p:spPr>`
    + `<p:txBody><a:bodyPr wrap="square" lIns="91440" rIns="91440" anchor="${anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>`
    + (Array.isArray(text) ? text : [{ text, color, bold, italic, align }]).map(p => paragraph(p, size)).join('') + '</p:txBody></p:sp>';
}
/** Un renglón centrado; `space` = espacio antes (centésimas de punto). */
function paragraph({ text, color, bold = false, italic = false, space = 0, align = 'ctr' }, size) {
  return `<a:p><a:pPr algn="${align}">${space ? `<a:spcBef><a:spcPts val="${space}"/></a:spcBef>` : ''}</a:pPr><a:r><a:rPr lang="es-CO" sz="${size}" b="${bold ? 1 : 0}" i="${italic ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>${esc(text)}</a:t></a:r></a:p>`;
}

/** @param {number|null} advMs avanzar solo tras estos ms (null: solo con clic) */
function slideXml(shapes, advMs, { back = true, click = true } = {}) {
  shapeId = 1; slideLinks = [];
  // Botón para volver al índice (se agrega al final: queda encima de todo).
  if (back && hasIndex) shapes = [...shapes, ['Índice', { x: 0.15 * EMU, y: H - 0.62 * EMU, w: 1.9 * EMU, h: 0.46 * EMU }, '☰ Canciones', { size: 1400, color: COLORS.small, link: 'index', line: '3A3F52' }]];
  const body = shapes.map(s => textBox(...s)).join('');
  const links = slideLinks;
  // click=false: tocar la pantalla no avanza (solo los botones, el teclado o un control remoto).
  const tr = advMs != null ? `<p:transition advClick="1" advTm="${Math.max(0, Math.round(advMs))}"/>` : `<p:transition advClick="${click ? 1 : 0}"/>`;
  const xml = XML + `<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${COLORS.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
    + `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`
    + body + `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${tr}</p:sld>`;
  return { xml, links };
}
let hasIndex = false;

/** Índice: cada canción es un botón que salta a su portada (1 o 2 columnas). */
function indexSlide(songs, name) {
  const n = songs.length, cols = n > 8 ? 2 : 1, rows = Math.ceil(n / cols);
  const top = 1.45 * EMU, avail = H - top - 0.85 * EMU, gap = 0.12 * EMU;
  const rowH = Math.min(0.85 * EMU, (avail - gap * (rows - 1)) / rows);
  const colW = (W - 2 * M - (cols - 1) * 0.3 * EMU) / cols;
  const size = Math.max(1400, Math.min(2800, Math.round(rowH / EMU * 72 * 0.5) * 100));
  const shapes = [
    ['Repertorio', box(0.35 * EMU, 0.7 * EMU), name || 'Repertorio', { size: 3600, color: COLORS.title, bold: true }],
    ['Ayuda', box(0.95 * EMU, 0.45 * EMU), 'Toca una canción para ir a ella', { size: 1400, color: COLORS.small, italic: true }],
  ];
  songs.forEach((song, k) => {
    const c = Math.floor(k / rows), r = k % rows;
    const label = `${k + 1}.  ${song.title || 'Sin título'}${song.artist ? '  ·  ' + song.artist : ''}`;
    shapes.push([`Canción ${k + 1}`, { x: M + c * (colW + 0.3 * EMU), y: top + r * (rowH + gap), w: colW, h: rowH }, label,
      { size, color: COLORS.now, link: 'song:' + k, fill: '1B1D29', line: '3A3F52', align: 'l' }]);
  });
  return slideXml(shapes, null, { back: false, click: false });
}

const M = 0.4 * EMU;                     // margen lateral
const box = (y, h) => ({ x: M, y, w: W - 2 * M, h });

function titleSlide(song, pos, total) {
  return slideXml([
    ['Canción', box(0.9 * EMU, 0.6 * EMU), `Canción ${pos} de ${total}`, { size: 2400, color: COLORS.small }],
    ['Título', box(1.6 * EMU, 2.0 * EMU), song.title || 'Sin título', { size: fitSize(song.title || '', true), color: COLORS.title, bold: true }],
    ['Artista', box(3.6 * EMU, 0.8 * EMU), song.artist || '', { size: 3200, color: COLORS.now }],
    ['Primer verso', box(4.45 * EMU, 0.9 * EMU), song.lines[0] ? '♪ ' + song.lines[0] : '', { size: fitSize(song.lines[0] || '', false), color: COLORS.next, italic: true }],
    // Se pulsa cuando arranca la banda. Tocar en otro lado no avanza.
    ['Empezar', { x: (W - 4.2 * EMU) / 2, y: 5.55 * EMU, w: 4.2 * EMU, h: 1.0 * EMU }, '►  Empezar', { size: 4000, color: COLORS.bg, bold: true, link: 'next', fill: COLORS.title }],
  ], null, { click: false });
}
function verseSlide(song, now, next, advMs, foot) {
  return slideXml([
    ['Canción', box(0.25 * EMU, 0.5 * EMU), song.title || '', { size: 1600, color: COLORS.small }],
    ['Verso', box(1.0 * EMU, 3.6 * EMU), now, { size: fitSize(now, true), color: COLORS.now, bold: true }],
    ['Siguiente', box(4.8 * EMU, 1.6 * EMU), next, { size: fitSize(next, false), color: COLORS.next, italic: true, anchor: 't' }],
    ['Pie', box(6.75 * EMU, 0.5 * EMU), foot, { size: 1400, color: COLORS.small }],
  ], advMs);
}

/* ── Estrofas ── */
const MAX_LINES = 4;
/** Reparte n renglones en grupos parejos de a lo sumo `max` (6 → 3+3). */
function balanced(n, max = MAX_LINES) {
  const k = Math.ceil(n / max), out = [];
  for (let g = 0; g < k; g++) out.push(Math.floor(n / k) + (g < n % k ? 1 : 0));
  return out;
}
/**
 * Agrupa los renglones en estrofas para mostrar varios a la vez. La letra
 * guardada no conserva líneas en blanco, así que se usan los tiempos: una
 * pausa o un instrumental largo entre dos renglones empieza estrofa nueva.
 * Sin tiempos, de a 4. @returns {number[][]} índices de renglones por grupo
 */
export function stanzas(lines, marks) {
  const runs = [];
  let cur = [];
  if (marks) {
    const d = marks.slice(1).map((t, i) => t - marks[i]), med = [...d].sort((a, b) => a - b)[d.length >> 1] || 0;
    lines.forEach((_, i) => { cur.push(i); if (i < d.length && d[i] > Math.max(1.8 * med, med + 3)) { runs.push(cur); cur = []; } });
  } else cur = lines.map((_, i) => i);
  if (cur.length) runs.push(cur);
  return runs.flatMap(run => { let o = 0; return balanced(run.length).map(n => run.slice(o, o += n)); });
}
/** Tamaño para que el renglón más largo del grupo quepa en una línea. */
export function stanzaSize(group) {
  // ×1,1: el renglón actual va en negrita, que ocupa más ancho.
  const n = Math.max(...group.map(t => String(t).length)) * 1.1;
  return n <= 32 ? 5400 : n <= 37 ? 4800 : n <= 42 ? 4200 : n <= 50 ? 3600 : n <= 60 ? 3000 : n <= 75 ? 2400 : 2000;
}
/** La estrofa entera; el renglón que se canta (`cur`, −1: ninguno) resaltado. */
function stanzaSlide(song, group, cur, advMs, foot, after) {
  const size = stanzaSize(group);
  const paras = group.map((text, k) => ({ text, color: k === cur ? COLORS.now : k < cur ? COLORS.done : COLORS.next, bold: k === cur, space: k ? Math.round(size * 0.35) : 0 }));
  return slideXml([
    ['Canción', box(0.25 * EMU, 0.5 * EMU), song.title || '', { size: 1600, color: COLORS.small }],
    ['Estrofa', box(0.85 * EMU, 5.3 * EMU), paras, { size }],
    ['Después', box(6.15 * EMU, 0.6 * EMU), after || '', { size: 2000, color: COLORS.small, italic: true }],
    ['Pie', box(6.85 * EMU, 0.45 * EMU), foot, { size: 1400, color: COLORS.small }],
  ], advMs);
}

/* ── Estática: varias estrofas por diapositiva, sin tiempos ── */
const STATIC_LINES = 8;
/** Junta estrofas completas en diapositivas de hasta `max` renglones. */
export function packStanzas(groups, max = STATIC_LINES) {
  const out = [];
  for (const g of groups) {
    const cur = out.at(-1);
    if (cur && cur.flat().length + g.length <= max) cur.push(g); else out.push([g]);
  }
  return out;
}
/** Tamaño que cabe a lo ancho (renglón más largo) y a lo alto (renglones y
 *  espacios entre estrofas), en centésimas de punto. */
export function staticSize(lines, gaps) {
  const n = Math.max(...lines.map(t => String(t).length)) * 1.05;
  const byWidth = n <= 26 ? 5400 : n <= 32 ? 4800 : n <= 37 ? 4200 : n <= 44 ? 3600 : n <= 52 ? 3000 : n <= 65 ? 2600 : 2200;
  const byHeight = Math.floor(5.45 * 72 / (1.2 * lines.length + 0.75 * gaps)) * 100;
  return Math.max(1800, Math.min(byWidth, byHeight));
}
function staticSlide(song, slideGroups, foot, after) {
  const all = slideGroups.flat(), size = staticSize(all, slideGroups.length - 1);
  const paras = slideGroups.flatMap((g, gi) => g.map((text, k) => ({ text, color: COLORS.now, space: k ? Math.round(size * 0.2) : gi ? Math.round(size * 0.9) : 0 })));
  return slideXml([
    ['Canción', box(0.25 * EMU, 0.5 * EMU), song.title || '', { size: 1600, color: COLORS.small }],
    ['Letra', box(0.8 * EMU, 5.45 * EMU), paras, { size }],
    ['Después', box(6.25 * EMU, 0.55 * EMU), after || '', { size: 2000, color: COLORS.small, italic: true }],
    ['Pie', box(6.85 * EMU, 0.45 * EMU), foot, { size: 1400, color: COLORS.small }],
  ], null);
}

/**
 * @param {{title:string, artist?:string, lines:string[], marks?:number[]|null}[]} songs
 * @param {{name?:string, lead?:number, perSlide?:'stanza'|'line'}} opts
 *   lead: segundos de anticipación · perSlide: estrofa entera (por defecto) o un renglón
 * @returns {{bytes: Uint8Array, slides: number, timed: number}}
 */
export function buildPptx(songs, { name = 'Repertorio', lead = 0.45, perSlide = 'stanza' } = {}) {
  const slides = [], targets = {};
  let timed = 0;
  hasIndex = songs.length > 1;
  if (hasIndex) { targets.index = 1; slides.push(indexSlide(songs, name)); }
  songs.forEach((song, k) => {
    targets['song:' + k] = slides.length + 1;
    const lines = song.lines.filter(Boolean), marks = song.marks?.length === lines.length ? song.marks : null;
    if (marks && perSlide !== 'static') timed++;
    const nextTitle = songs[k + 1]?.title;
    slides.push(titleSlide({ ...song, lines }, k + 1, songs.length));
    const endText = nextTitle ? 'Siguiente canción: ' + nextTitle : 'Fin del repertorio';
    if (perSlide === 'static') {
      const pages = packStanzas(stanzas(lines, marks).map(g => g.map(i => lines[i])));
      pages.forEach((pg, pi) => {
        const after = pi === pages.length - 1 ? endText : 'Sigue: ' + pages[pi + 1][0][0];
        slides.push(staticSlide(song, pg, `${pi + 1} / ${pages.length}`, after));
      });
      return;
    }
    if (perSlide === 'stanza') {
      // Una diapositiva por renglón (para que el tiempo de cada uno funcione),
      // pero cada una muestra la estrofa entera con el renglón actual resaltado.
      const groups = stanzas(lines, marks);
      if (marks && marks[0] - lead > 1) slides.push(stanzaSlide(song, groups[0].map(i => lines[i]), -1, (marks[0] - lead) * 1000, 'Intro', ''));
      groups.forEach((g, gi) => g.forEach((i, k) => {
        const last = i === lines.length - 1, lastOfGroup = k === g.length - 1;
        const after = last ? endText : lastOfGroup ? 'Sigue: ' + lines[groups[gi + 1][0]] : '';
        const adv = marks && !last ? (marks[i + 1] - marks[i]) * 1000 : null;
        slides.push(stanzaSlide(song, g.map(j => lines[j]), k, adv, `${i + 1} / ${lines.length}`, after));
      }));
      return;
    }
    // Intro: desde el clic de la portada hasta el primer verso.
    if (marks && marks[0] - lead > 1) slides.push(verseSlide(song, '♪', lines[0], (marks[0] - lead) * 1000, 'Intro'));
    lines.forEach((line, i) => {
      const last = i === lines.length - 1;
      const next = last ? endText : lines[i + 1];
      const adv = marks && !last ? (marks[i + 1] - marks[i]) * 1000 : null;
      slides.push(verseSlide(song, line, next, adv, `${i + 1} / ${lines.length}`));
    });
  });
  slides.push(slideXml([['Fin', box(2.6 * EMU, 2.2 * EMU), 'Fin del repertorio', { size: 6000, color: COLORS.title, bold: true }]], null));
  hasIndex = false;
  return { bytes: zip(packageFiles(slides, name, targets)), slides: slides.length, timed, index: !!targets.index };
}

/* ── Paquete OOXML ──────────────────────────────────────────────────── */
function packageFiles(slides, name, targets = {}) {
  const f = {};
  const n = slides.length;
  f['[Content_Types].xml'] = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/ppt/presentation.xml" ContentType="${CT}presentationml.presentation.main+xml"/>`
    + `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}presentationml.slideMaster+xml"/>`
    + `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}presentationml.slideLayout+xml"/>`
    + `<Override PartName="/ppt/theme/theme1.xml" ContentType="${CT}theme+xml"/>`
    + `<Override PartName="/ppt/presProps.xml" ContentType="${CT}presentationml.presProps+xml"/>`
    + `<Override PartName="/ppt/viewProps.xml" ContentType="${CT}presentationml.viewProps+xml"/>`
    + `<Override PartName="/ppt/tableStyles.xml" ContentType="${CT}presentationml.tableStyles+xml"/>`
    + `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`
    + `<Override PartName="/docProps/app.xml" ContentType="${CT}extended-properties+xml"/>`
    + slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${CT}presentationml.slide+xml"/>`).join('')
    + '</Types>';
  f['_rels/.rels'] = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + `<Relationship Id="rId1" Type="${REL}officeDocument" Target="ppt/presentation.xml"/>`
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + `<Relationship Id="rId3" Type="${REL}extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  f['docProps/core.xml'] = XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${esc(name)}</dc:title><dc:creator>Canto en vivo</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  f['docProps/app.xml'] = XML + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Canto en vivo</Application><Slides>${n}</Slides></Properties>`;
  f['ppt/presentation.xml'] = XML + `<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>`
    + '<p:sldIdLst>' + slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join('') + '</p:sldIdLst>'
    + `<p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="${H}" cy="${W}"/></p:presentation>`;
  f['ppt/_rels/presentation.xml.rels'] = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + `<Relationship Id="rId1" Type="${REL}slideMaster" Target="slideMasters/slideMaster1.xml"/>`
    + `<Relationship Id="rId2" Type="${REL}theme" Target="theme/theme1.xml"/>`
    + `<Relationship Id="rId3" Type="${REL}presProps" Target="presProps.xml"/>`
    + `<Relationship Id="rId4" Type="${REL}viewProps" Target="viewProps.xml"/>`
    + `<Relationship Id="rId5" Type="${REL}tableStyles" Target="tableStyles.xml"/>`
    + slides.map((_, i) => `<Relationship Id="rId${i + 10}" Type="${REL}slide" Target="slides/slide${i + 1}.xml"/>`).join('')
    + '</Relationships>';
  // Presentación: usar los tiempos, sin bucle.
  f['ppt/presProps.xml'] = XML + `<p:presentationPr ${NS}><p:showPr showNarration="1" useTimings="1"><p:present/><p:sldAll/><p:penClr><a:prstClr val="red"/></p:penClr></p:showPr></p:presentationPr>`;
  f['ppt/viewProps.xml'] = XML + `<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`;
  f['ppt/tableStyles.xml'] = XML + '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>';
  const emptyTree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>';
  f['ppt/slideMasters/slideMaster1.xml'] = XML + `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${COLORS.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${emptyTree}</p:cSld>`
    + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
    + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>';
  f['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + `<Relationship Id="rId1" Type="${REL}slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}theme" Target="../theme/theme1.xml"/></Relationships>`;
  f['ppt/slideLayouts/slideLayout1.xml'] = XML + `<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${emptyTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  f['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;
  f['ppt/theme/theme1.xml'] = THEME;
  slides.forEach(({ xml, links }, i) => {
    f[`ppt/slides/slide${i + 1}.xml`] = xml;
    f[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`
      + links.map((key, k) => `<Relationship Id="rId${k + 2}" Type="${REL}slide" Target="slide${targets[key]}.xml"/>`).join('') + '</Relationships>';
  });
  return f;
}

const solid = c => `<a:solidFill><a:schemeClr val="${c}"/></a:solidFill>`;
const THEME = XML + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Canto"><a:themeElements>'
  + '<a:clrScheme name="Canto"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="0E0F16"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2>'
  + '<a:accent1><a:srgbClr val="BBF76B"/></a:accent1><a:accent2><a:srgbClr val="8C93A8"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6>'
  + '<a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme>'
  + '<a:fontScheme name="Canto"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
  + '<a:fmtScheme name="Canto"><a:fillStyleLst>' + solid('phClr').repeat(3) + '</a:fillStyleLst>'
  + '<a:lnStyleLst>' + [9525, 25400, 38100].map(w => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${solid('phClr')}<a:prstDash val="solid"/></a:ln>`).join('') + '</a:lnStyleLst>'
  + '<a:effectStyleLst>' + '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) + '</a:effectStyleLst>'
  + '<a:bgFillStyleLst>' + solid('phClr').repeat(3) + '</a:bgFillStyleLst></a:fmtScheme>'
  + '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

/* ── ZIP (sin compresión) ───────────────────────────────────────────── */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  // Fecha fija DOS (1/1/2024) para que el archivo sea reproducible.
  const dosTime = 0, dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, content] of Object.entries(files)) {
    const nm = enc.encode(name), data = typeof content === 'string' ? enc.encode(content) : content, crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nm.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nm, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, nm.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const cSize = central.reduce((a, b) => a + b.length, 0), count = Object.keys(files).length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true); end.setUint32(12, cSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let o = 0; for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}
