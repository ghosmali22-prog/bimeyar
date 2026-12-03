// Local WOFF outlines and HarfBuzz shaping, shared by the PNG and PDF exporters.
const align4 = n => (n + 3) & ~3;
export async function woffToSfnt(input) {
  const v = new DataView(input);
  if (v.byteLength < 44 || v.getUint32(0) !== 0x774f4646) throw Error('Invalid WOFF 1.0 font');
  const count = v.getUint16(12), length = v.getUint32(16);
  if (!count || 44 + count * 20 > input.byteLength) throw Error('Invalid WOFF directory');
  const out = new ArrayBuffer(length), d = new DataView(out), bytes = new Uint8Array(out);
  const power = 2 ** Math.floor(Math.log2(count));
  d.setUint32(0, v.getUint32(4)); d.setUint16(4, count);
  d.setUint16(6, power * 16); d.setUint16(8, Math.log2(power)); d.setUint16(10, count * 16 - power * 16);
  let offset = 12 + 16 * count, head;
  const entries = Array.from({ length: count }, (_, i) => 44 + i * 20).sort((a, b) => v.getUint32(a) - v.getUint32(b));
  for (const [i, p] of entries.entries()) {
    const start = v.getUint32(p + 4), compressed = v.getUint32(p + 8), original = v.getUint32(p + 12);
    if (compressed > original || start + compressed > input.byteLength || offset + align4(original) > length) throw Error('Invalid WOFF table');
    let table = new Uint8Array(input.slice(start, start + compressed));
    if (compressed < original) table = new Uint8Array(await new Response(new Blob([table]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    if (table.length !== original) throw Error('Invalid WOFF table length');
    const q = 12 + i * 16;
    d.setUint32(q, v.getUint32(p)); d.setUint32(q + 4, v.getUint32(p + 16));
    d.setUint32(q + 8, offset); d.setUint32(q + 12, original); bytes.set(table, offset);
    if (v.getUint32(p) === 0x68656164) { head = offset; d.setUint32(head + 8, 0); }
    offset += align4(original);
  }
  if (offset !== length) throw Error('Invalid sfnt length');
  if (head != null) {
    let sum = 0;
    for (let p = 0; p < length; p += 4) sum = (sum + d.getUint32(p)) >>> 0;
    d.setUint32(head + 8, (0xb1b0afba - sum) >>> 0);
  }
  return out;
}

const thai = 'U+02D7, U+0303, U+0331, U+0E01-0E5B, U+200C-200D, U+25CC';
const latin = 'U+0000-00FF, U+2000-200B, U+200E-206F';
export const FONTS = Object.freeze([
  ...[400, 500, 600, 700].flatMap(weight => ['thai', 'latin'].map(subset => ({ family: 'IBM Plex Sans Thai', weight, subset, unicodeRange: subset === 'thai' ? thai : latin + ', U+20AC, U+2122', name: 'ibm-plex-sans-thai' }))),
  ...[400, 500].flatMap(weight => ['thai', 'latin'].map(subset => ({ family: 'Noto Serif Thai', weight, subset, unicodeRange: subset === 'thai' ? thai : latin, name: 'noto-serif-thai' }))),
  ...[500, 600].map(weight => ({ family: 'Cormorant Garamond', weight, subset: 'latin', unicodeRange: 'U+0000-10FFFF', name: 'cormorant-garamond' })),
].map(({ name, ...f }) => Object.freeze({ ...f, id: `${name}-${f.subset}-${f.weight}`, url: new URL(`../assets/fonts/${name}-${f.subset}-${f.weight}-normal.woff`, import.meta.url) })));

let loading;
const faces = new Map(), paths = new Map();
// The vendor entry point initializes WASM relative to its own import.meta.url.
export function loadGlyphs() {
  return loading ||= import(new URL('../assets/vendor/harfbuzz/index.mjs', import.meta.url).href);
}
async function loadFace(face) {
  if (!faces.has(face.id)) faces.set(face.id, (async () => {
    const hb = await loadGlyphs();
    let data;
    if (face.url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
      const bytes = await (await import('node:fs/promises')).readFile(face.url);
      data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    } else {
      const response = await fetch(face.url);
      if (!response.ok) throw Error(`Font fetch failed: ${response.status}`);
      data = await response.arrayBuffer();
    }
    const blob = new hb.Blob(await woffToSfnt(data)), hbFace = new hb.Face(blob), font = new hb.Font(hbFace);
    return { blob, face: hbFace, font, upem: hbFace.upem };
  })());
  return faces.get(face.id);
}
function covers(face, cp) {
  return face.unicodeRange.split(',').some(s => {
    const [a, b = a] = s.trim().slice(2).split('-').map(x => parseInt(x, 16));
    return cp >= a && cp <= b;
  });
}

/** Glyph paths use font units; positions and width use CSS px. upem accompanies each glyph. */
export async function shapeRun({ text, family, weight = 400, size, ls = 0, tnum = false }) {
  const hb = await loadGlyphs();
  let candidates = FONTS.filter(f => f.family === family);
  if (!candidates.length) candidates = FONTS.filter(f => f.family === 'IBM Plex Sans Thai');
  const nearest = candidates.reduce((a, b) => Math.abs(b.weight - +weight) < Math.abs(a.weight - +weight) ? b : a).weight;
  candidates = candidates.filter(f => f.weight === nearest);
  const fallback = candidates.find(f => f.subset === 'latin'), runs = [];
  for (const char of String(text)) {
    const previous = runs.at(-1), mark = /\p{M}|[\u200c\u200d]/u.test(char);
    const face = mark && previous ? previous.face : candidates.find(f => covers(f, char.codePointAt(0))) || fallback;
    if (previous?.face === face) previous.text += char;
    else runs.push({ text: char, face });
  }
  const glyphs = [];
  let x = 0, y = 0;
  for (const [ri, run] of runs.entries()) {
    const { font, upem } = await loadFace(run.face), buffer = new hb.Buffer(), scale = size / upem;
    buffer.addText(run.text); buffer.guessSegmentProperties(); buffer.setLanguage('th');
    hb.shape(font, buffer, tnum ? [new hb.Feature('tnum', 1)] : []);
    const infos = buffer.getGlyphInfos(), positions = buffer.getGlyphPositions();
    for (const [i, info] of infos.entries()) {
      const p = positions[i], key = `${run.face.id}:${info.codepoint}`;
      if (!paths.has(key)) paths.set(key, font.glyphToPath(info.codepoint));
      glyphs.push({ key, d: paths.get(key), x: x + p.xOffset * scale, y: y - p.yOffset * scale, upem });
      x += p.xAdvance * scale; y -= p.yAdvance * scale;
      if ((i + 1 < infos.length && infos[i + 1].cluster !== info.cluster) || (i + 1 === infos.length && ri + 1 < runs.length)) x += ls;
    }
  }
  return { glyphs, width: x };
}
