// Minimal PDF 1.7 writer. All geometry is in sheet px, all glyph outlines in font units.
const enc = new TextEncoder();
const bytes = s => enc.encode(s);
const n = x => {
  if (!Number.isFinite(x)) throw Error('Non-finite PDF coordinate');
  return String(+x.toFixed(6));
};
const join = chunks => {
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
};
const deflate = async data => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
const utf16 = text => '<FEFF' + Array.from(String(text ?? ''), c => {
  let s = '';
  for (let i = 0; i < c.length; i++) s += c.charCodeAt(i).toString(16).padStart(4, '0');
  return s;
}).join('') + '>';

export function pdfColor(value = '#000000') {
  if (value === 'transparent') return [0, 0, 0, 0];
  if (value.startsWith('#')) {
    let hex = value.slice(1);
    if (hex.length <= 4) hex = [...hex].map(c => c + c).join('');
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).concat(hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1);
  }
  const parts = value.match(/[\d.]+%?/g);
  if (!parts || parts.length < 3) throw Error(`Unsupported PDF color: ${value}`);
  return parts.slice(0, 3).map(c => parseFloat(c) / (c.endsWith('%') ? 100 : 255)).concat(parts[3] == null ? 1 : parseFloat(parts[3]) / (parts[3].endsWith('%') ? 100 : 1));
}

/** HarfBuzz emits M/L/Q/C/Z; accept repeated and relative commands as well. */
export function svgPathToPdf(d) {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, cmd, x = 0, y = 0, sx = 0, sy = 0;
  const ops = [], points = [[0, 0]];
  const take = () => {
    const value = Number(tokens[i++]);
    if (!Number.isFinite(value)) throw Error('Invalid glyph path');
    return value;
  };
  const point = relative => {
    const p = [take() + (relative ? x : 0), take() + (relative ? y : 0)];
    points.push(p); return p;
  };
  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) cmd = tokens[i++];
    const upper = cmd?.toUpperCase(), relative = cmd !== upper;
    if (upper === 'Z') { ops.push('h'); x = sx; y = sy; cmd = undefined; continue; }
    if (upper === 'M' || upper === 'L') {
      [x, y] = point(relative); ops.push(`${n(x)} ${n(y)} ${upper === 'M' ? 'm' : 'l'}`);
      if (upper === 'M') { sx = x; sy = y; cmd = relative ? 'l' : 'L'; }
    } else if (upper === 'Q') {
      const [qx, qy] = point(relative), [ex, ey] = point(relative);
      ops.push([x + (qx - x) * 2 / 3, y + (qy - y) * 2 / 3, ex + (qx - ex) * 2 / 3, ey + (qy - ey) * 2 / 3, ex, ey].map(n).join(' ') + ' c');
      x = ex; y = ey;
    } else if (upper === 'C') {
      const a = point(relative), b = point(relative), c = point(relative);
      ops.push([...a, ...b, ...c].map(n).join(' ') + ' c'); [x, y] = c;
    } else if (upper === 'H' || upper === 'V') {
      if (upper === 'H') x = take() + (relative ? x : 0); else y = take() + (relative ? y : 0);
      points.push([x, y]); ops.push(`${n(x)} ${n(y)} l`);
    } else throw Error(`Unsupported glyph path command: ${cmd}`);
  }
  const bounds = points.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [0, 0, 0, 0]);
  return { content: ops.join('\n') + '\nf', bbox: bounds };
}

function writer(meta = {}) {
  const objects = [null, null], pages = [], glyphs = new Map(), alphas = new Map();
  const add = value => { objects.push(value); return objects.length; };
  const stream = async (dict, data, compress = true) => {
    const payload = compress ? await deflate(typeof data === 'string' ? bytes(data) : data) : data;
    return add(join([bytes(`<< ${dict} /Length ${payload.length}${compress ? ' /Filter /FlateDecode' : ''} >>\nstream\n`), payload, bytes('\nendstream')]));
  };
  const image = async img => {
    const { w, h } = img;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) throw Error('Invalid image dimensions');
    const base = `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 8 /ColorSpace /DeviceRGB`;
    if (img.jpeg) return stream(base + ' /Filter /DCTDecode', img.jpeg, false);
    if (img.rgba?.length !== w * h * 4) throw Error('Invalid RGBA image');
    const rgb = new Uint8Array(w * h * 3), alpha = new Uint8Array(w * h);
    let transparent = false;
    for (let i = 0; i < w * h; i++) {
      rgb.set(img.rgba.subarray(i * 4, i * 4 + 3), i * 3); alpha[i] = img.rgba[i * 4 + 3];
      transparent ||= alpha[i] < 255;
    }
    const mask = transparent ? await stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 8 /ColorSpace /DeviceGray`, alpha) : null;
    return stream(base + (mask ? ` /SMask ${mask} 0 R` : ''), rgb);
  };
  const page = async (list, shaped = []) => {
    const resources = new Map(), states = new Map(), ops = ['q', '0.75 0 0 -0.75 0 841.89 cm'];
    const paint = color => {
      const [r, g, b, a] = pdfColor(color);
      if (!alphas.has(a)) alphas.set(a, add(`<< /Type /ExtGState /ca ${n(a)} /CA ${n(a)} >>`));
      const id = alphas.get(a), name = `A${id}`; states.set(name, id);
      return `/${name} gs ${[r, g, b].map(n).join(' ')} rg`;
    };
    if (list.bg) ops.push(`${paint(list.bg)} 0 0 ${n(list.w)} ${n(list.h)} re f`);
    for (const [i, item] of list.items.entries()) {
      if (item.t === 'rect') ops.push(`${paint(item.color)} ${[item.x, item.y, item.w, item.h].map(n).join(' ')} re f`);
      else if (item.t === 'text') {
        const run = shaped instanceof Map ? shaped.get(item) ?? shaped.get(i) : shaped[i];
        if (!run) throw Error('Missing shaped text');
        ops.push(paint(item.color));
        for (const g of run.glyphs) {
          if (!glyphs.has(g.key)) {
            const path = svgPathToPdf(g.d);
            glyphs.set(g.key, await stream(`/Type /XObject /Subtype /Form /FormType 1 /BBox [${path.bbox.map(n).join(' ')}] /Resources << >>`, path.content));
          }
          const id = glyphs.get(g.key), name = `G${id}`, scale = item.size / (g.upem || run.upem);
          resources.set(name, id);
          ops.push(`q ${n(scale)} 0 0 ${n(-scale)} ${n(item.x + g.x)} ${n(item.y + g.y)} cm /${name} Do Q`);
        }
      } else if (item.t === 'img') {
        const id = await image(item.image || item), name = `I${id}`;
        resources.set(name, id);
        ops.push(`${paint('#000')} q ${n(item.w)} 0 0 ${n(-item.h)} ${n(item.x)} ${n(item.y + item.h)} cm /${name} Do Q`);
      }
    }
    ops.push('Q');
    const content = await stream('', ops.join('\n'));
    const refs = map => [...map].map(([name, id]) => `/${name} ${id} 0 R`).join(' ');
    pages.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << ${refs(resources)} >> /ExtGState << ${refs(states)} >> >> /Contents ${content} 0 R >>`));
  };
  const finish = () => {
    objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] >>`;
    const info = add(`<< /Title ${utf16(meta.title)} /Author ${utf16(meta.author ?? 'RICH INSURANCE')} /Producer (Bimeyar) >>`);
    const chunks = [bytes('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n')], offsets = [0];
    let length = chunks[0].length;
    objects.forEach((object, i) => {
      offsets.push(length);
      const part = join([bytes(`${i + 1} 0 obj\n`), typeof object === 'string' ? bytes(object) : object, bytes('\nendobj\n')]);
      chunks.push(part); length += part.length;
    });
    chunks.push(bytes(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${length}\n%%EOF\n`));
    return join(chunks);
  };
  return { page, finish };
}

/** await doc.page(list, shapedByItemIndex); doc.finish() -> Uint8Array. Images carry item.image={w,h,rgba}. */
export function pdfDoc(meta = {}) { return writer(meta); }
export async function pdfFromImages(pages, meta = {}) {
  const doc = pdfDoc(meta);
  for (const image of pages) await doc.page({ w: 794, h: 1123, items: [{ t: 'img', x: 0, y: 0, w: 794, h: 1123, image }] });
  return doc.finish();
}
