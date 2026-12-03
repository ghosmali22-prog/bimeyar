// Export plumbing only: callers render sheets at --bill-k:1 and wait for billFonts().
import { loadGlyphs, shapeRun } from './billglyph.js';
import { pdfDoc, pdfFromImages, pdfColor } from './billpdf.js';

const number = value => parseFloat(value) || 0;
const transparent = color => !color || color === 'transparent' || pdfColor(color)[3] === 0;
function scaleOf(element, sheet, styles) {
  let x = 1, y = 1;
  for (let e = element; e; e = e.parentElement) {
    const parts = styles(e).scale?.trim().split(/\s+/) || ['none'];
    if (parts[0] !== 'none') {
      const value = s => s.endsWith('%') ? parseFloat(s) / 100 : Number(s);
      x *= value(parts[0]); y *= value(parts[1] || parts[0]);
    }
    if (e === sheet) break;
  }
  return { x, y };
}

export function billDisplayList(sheetEl) {
  const doc = sheetEl.ownerDocument, win = doc.defaultView, base = sheetEl.getBoundingClientRect();
  const cache = new Map(), probes = new Map();
  const styles = e => {
    if (!cache.has(e)) cache.set(e, win.getComputedStyle(e));
    return cache.get(e);
  };
  const list = { w: 794, h: 1123, bg: styles(sheetEl).backgroundColor, items: [] };
  const baseline = (family, weight, size) => {
    const key = JSON.stringify([family, weight, size]);
    if (!probes.has(key)) {
      const span = doc.createElement('span'), marker = doc.createElement('i');
      span.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;white-space:pre;line-height:normal;font-family:${JSON.stringify(family)};font-weight:${weight};font-size:${size}px;`;
      span.append(doc.createTextNode('กA'));
      marker.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline;';
      span.append(marker); sheetEl.append(span);
      try {
        const range = doc.createRange(); range.selectNodeContents(span.firstChild);
        probes.set(key, marker.getBoundingClientRect().bottom - range.getBoundingClientRect().top);
      } finally { span.remove(); }
    }
    return probes.get(key);
  };
  const textNode = node => {
    const parent = node.parentElement, cs = styles(parent), scale = scaleOf(parent, sheetEl, styles);
    const family = cs.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, ''), size = number(cs.fontSize);
    const pre = /^(pre|break-spaces)/.test(cs.whiteSpace), source = node.data, range = doc.createRange();
    let fragment;
    const flush = () => {
      if (!fragment) return;
      let end = fragment.end;
      if (!pre) while (end > fragment.start && /[\t\n\r\f ]/.test(source[end - 1])) end--;
      let text = source.slice(fragment.start, end);
      if (!pre) text = text.replace(/[\t\n\r\f ]+/g, ' ');
      if (text) {
        range.setStart(node, fragment.start); range.setEnd(node, end);
        const rect = range.getBoundingClientRect();
        list.items.push({ t: 'text', x: rect.left - base.left, y: fragment.top - base.top + baseline(family, cs.fontWeight, size) * scale.y,
          size: size * scale.x, family, weight: number(cs.fontWeight) || 400, color: cs.color, text,
          ls: number(cs.letterSpacing) * scale.x, tnum: cs.fontVariantNumeric.includes('tabular-nums') });
      }
      fragment = null;
    };
    for (let i = 0; i < source.length;) {
      const char = String.fromCodePoint(source.codePointAt(i)), end = i + char.length;
      range.setStart(node, i); range.setEnd(node, end);
      const rects = [...range.getClientRects()], rect = rects.find(r => r.width > 0) || rects[0];
      const mark = /\p{M}|[\u200b-\u200d\ufeff]/u.test(char);
      if (pre && /[\n\r]/.test(char)) { flush(); i = end; continue; }
      if (rect && rect.height && (rect.width > 0 || mark)) {
        if (fragment && !mark && Math.abs(rect.top - fragment.top) > 1) flush();
        if (!fragment && rect.width > 0) fragment = { start: i, end, top: rect.top };
        else if (fragment) fragment.end = end;
      } else if (fragment) fragment.end = end;
      i = end;
    }
    flush();
  };
  const visit = element => {
    const cs = styles(element);
    if (element.hasAttribute('data-gone') || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return;
    const r = element.getBoundingClientRect(), x = r.left - base.left, y = r.top - base.top;
    const scale = scaleOf(element, sheetEl, styles);
    const rect = (x, y, w, h, color) => { if (w > 0 && h > 0 && !transparent(color)) list.items.push({ t: 'rect', x, y, w, h, color }); };
    if (element !== sheetEl) rect(x, y, r.width, r.height, cs.backgroundColor);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const width = number(cs[`border${side}Width`]) * (side === 'Left' || side === 'Right' ? scale.x : scale.y);
      if (cs[`border${side}Style`] !== 'solid' || !width) continue;
      const horizontal = side === 'Top' || side === 'Bottom';
      rect(x + (side === 'Right' ? r.width - width : 0), y + (side === 'Bottom' ? r.height - width : 0), horizontal ? r.width : width, horizontal ? width : r.height, cs[`border${side}Color`]);
    }
    if (element.tagName === 'IMG') list.items.push({ t: 'img', x, y, w: r.width, h: r.height, src: element.currentSrc || element.src });
    for (const child of [...element.childNodes]) {
      if (child.nodeType === 3) textNode(child);
      else if (child.nodeType === 1) visit(child);
    }
  };
  visit(sheetEl);
  return list;
}

async function loadImage(src) {
  const img = new Image();
  img.crossOrigin = 'anonymous'; img.src = src;
  await img.decode();
  return img;
}
const makeCanvas = (w, h) => {
  const canvas = document.createElement('canvas'); canvas.width = Math.ceil(w); canvas.height = Math.ceil(h); return canvas;
};
async function canvasList(list, scale, forceNative = false) {
  if (!(scale > 0 && Number.isFinite(scale))) throw Error('Invalid export scale');
  const canvas = makeCanvas(list.w * scale, list.h * scale), ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  if (list.bg) { ctx.fillStyle = list.bg; ctx.fillRect(0, 0, list.w, list.h); }
  for (const item of list.items) {
    if (item.t === 'rect') { ctx.fillStyle = item.color; ctx.fillRect(item.x, item.y, item.w, item.h); }
    else if (item.t === 'img') ctx.drawImage(await loadImage(item.src), item.x, item.y, item.w, item.h);
    else if (item.t === 'text') {
      ctx.fillStyle = item.color;
      let run;
      if (!forceNative) { try { run = await shapeRun(item); } catch { /* Browser fonts remain available when WASM/WOFF fails. */ } }
      if (run) {
        for (const g of run.glyphs) {
          ctx.save(); ctx.translate(item.x + g.x, item.y + g.y); ctx.scale(item.size / g.upem, -item.size / g.upem);
          ctx.fill(new Path2D(g.d)); ctx.restore();
        }
      } else {
        // A font shorthand carries OpenType tabular figures in browsers supporting it.
        canvas.style.fontVariantNumeric = item.tnum ? 'tabular-nums' : 'normal';
        ctx.font = `${item.weight} ${item.size}px "${item.family}"`;
        ctx.letterSpacing = `${item.ls || 0}px`; ctx.textBaseline = 'alphabetic';
        ctx.fillText(item.text, item.x, item.y);
      }
    }
  }
  return canvas;
}
export async function renderCanvas(list, scale = 1) { return canvasList(list, scale); }
const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('Canvas encoding failed')), type, quality));
const listsOf = sheets => Array.from(sheets, sheet => sheet.items ? sheet : billDisplayList(sheet));
export async function exportPng(sheets, scale = 2.5) {
  const blobs = [];
  for (const list of listsOf(sheets)) blobs.push(await toBlob(await renderCanvas(list, scale), 'image/png'));
  return blobs;
}
export async function exportPdf(sheets, meta = {}) {
  const lists = listsOf(sheets), shaped = [];
  try {
    await loadGlyphs();
    for (const list of lists) shaped.push(await Promise.all(list.items.map(item => item.t === 'text' ? shapeRun(item) : null)));
  } catch {
    const pages = [];
    for (const list of lists) {
      const canvas = await canvasList(list, 3.125, true), blob = await toBlob(canvas, 'image/jpeg', 0.92);
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height });
    }
    return { blob: new Blob([await pdfFromImages(pages, meta)], { type: 'application/pdf' }), mode: 'image' };
  }
  const doc = pdfDoc(meta);
  for (const [i, list] of lists.entries()) {
    const items = [];
    for (const item of list.items) {
      if (item.t !== 'img') { items.push(item); continue; }
      const img = await loadImage(item.src), canvas = makeCanvas(img.naturalWidth, img.naturalHeight), ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      items.push({ ...item, image: { w: canvas.width, h: canvas.height, rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data } });
    }
    await doc.page({ ...list, items }, shaped[i]);
  }
  return { blob: new Blob([doc.finish()], { type: 'application/pdf' }), mode: 'vector' };
}
