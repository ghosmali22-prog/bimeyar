// v5.8 "Download as…": converts a COPY of a file for download only. The original in Drive never changes.
// Pure helpers (tested in tests/convert.test.mjs): which formats a file offers, output names, render scale,
// a tiny JPEG-only PDF writer and a picture-only Word (.docx) writer. Browser helpers below them render PDF pages
// (pdf.js from viewer.js) and re-encode pictures with a canvas. Nothing is saved on the device.
import { zip } from './zip.js';

export const MAX_PAGES = 100;              // owner's limit for PDF -> pictures
export const MAX_PIXELS = 16e6;            // same canvas cap as the viewer
export const DPI = { normal: 200, high: 300, word: 150 };
const enc = new TextEncoder();

const WORD_MIME = new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
  'application/vnd.oasis.opendocument.text', 'application/rtf', 'text/rtf']);
const IMG_MIME = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/heic': 'heic', 'image/heif': 'heic' };
const extOf = name => (String(name || '').match(/\.([a-z0-9]{1,5})$/i)?.[1] || '').toLowerCase();

/** 'pdf' | 'image' | 'word' | '' from the file's type (name only when the type is missing or generic) */
export function fileKind({ mime = '', name = '' } = {}) {
  const m = String(mime).toLowerCase(), e = extOf(name);
  if (m === 'application/pdf') return 'pdf';
  if (IMG_MIME[m]) return 'image';
  if (WORD_MIME.has(m)) return 'word';
  if (!m || m === 'application/octet-stream') {
    if (e === 'pdf') return 'pdf';
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif'].includes(e)) return 'image';
    if (['docx', 'doc', 'odt', 'rtf'].includes(e)) return 'word';
  }
  return '';
}
/** the picture format of an image file ('jpg', 'png', …) */
export function imageExt({ mime = '', name = '' } = {}) {
  const e = extOf(name);
  return IMG_MIME[String(mime).toLowerCase()] || (e === 'jpeg' ? 'jpg' : e === 'heif' ? 'heic' : e);
}

/**
 * The "Download as…" choices for a file, in menu order. drive = the backend has convertFile (cloud + Version 30).
 * Each: { id, ext, drive?, lossy? } — lossy = the layout may change (shown with a warning line).
 */
export function optionsFor(file, { drive = false } = {}) {
  const k = fileKind(file);
  if (k === 'pdf') return [{ id: 'jpg', ext: 'jpg' }, { id: 'png', ext: 'png' }, { id: 'docx-img', ext: 'docx' },
    ...(drive ? [{ id: 'docx-ocr', ext: 'docx', drive: true, lossy: true }] : [])];
  if (k === 'image') {
    const x = imageExt(file);
    return [{ id: 'img-pdf', ext: 'pdf' }, ...(x !== 'jpg' ? [{ id: 'img-jpg', ext: 'jpg' }] : []), ...(x !== 'png' ? [{ id: 'img-png', ext: 'png' }] : [])];
  }
  if (k === 'word') return drive ? [{ id: 'word-pdf', ext: 'pdf', drive: true, lossy: true }] : [];
  return [];
}
export const canConvert = (file, o) => optionsFor(file, o).length > 0;

/** name without its extension; never empty, never a path */
export function baseName(name) {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim();
  return (s.replace(/\.[a-z0-9]{1,5}$/i, '').trim() || 'file').slice(0, 150);
}
/** "{base}.{ext}" or, for one page of many, "{base} - p01.{ext}" (padded to the page count) */
export function outName(name, ext, page = 0, pages = 1) {
  const b = baseName(name);
  if (!page || pages <= 1) return `${b}.${ext}`;
  return `${b} - p${String(page).padStart(Math.max(2, String(pages).length), '0')}.${ext}`;
}
export const zipName = (name, ext) => `${baseName(name)} (${ext.toUpperCase()}).zip`;

/** pdf.js scale for a page of w × h points at `dpi`, capped so the canvas stays under MAX_PIXELS */
export function pageScale(w, h, dpi) {
  const want = dpi / 72, cap = Math.sqrt(MAX_PIXELS / Math.max(1, w * h));
  return Math.max(0.1, Math.min(want, cap));
}
/** picture size capped to MAX_PIXELS (keeps the aspect ratio) */
export function fitPixels(w, h, max = MAX_PIXELS) {
  if (w * h <= max) return { w, h };
  const k = Math.sqrt(max / (w * h));
  return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) };
}
/** A4 page (points) turned to the picture's orientation, picture fitted inside a 18 pt margin */
export function a4Fit(w, h) {
  const land = w > h, W = land ? 842 : 595, H = land ? 595 : 842, m = 18;
  const k = Math.min((W - 2 * m) / w, (H - 2 * m) / h);
  const dw = w * k, dh = h * k;
  return { W, H, x: (W - dw) / 2, y: (H - dh) / 2, dw, dh };
}

/** JPEG size from its SOF marker (null when it is not a baseline/progressive JPEG) */
export function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[p + 5] << 8) | b[p + 6], w: (b[p + 7] << 8) | b[p + 8], c: b[p + 9] };
    p += 2 + len;
  }
  return null;
}
const num = n => (Math.round(n * 100) / 100).toString();
/**
 * PDF 1.4 with one JPEG per page. pages: [{ jpeg: Uint8Array, w, h (pixels), W, H (page, points), x, y, dw, dh }]
 * (x/y/dw/dh default to the full page). Greyscale JPEGs use DeviceGray.
 */
export function jpegPdf(pages) {
  const parts = [], offs = [];
  let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body, stream) => {
    offs[n] = len;
    put(`${n} 0 obj\n${body}\n`);
    if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
    put('endobj\n');
  };
  put('%PDF-1.4\n'); put(new Uint8Array([37, 0xe2, 0xe3, 0xcf, 0xd3, 10]));   // binary marker line
  const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  pages.forEach((p, i) => {
    const o = 3 + i * 3, W = p.W ?? p.w, H = p.H ?? p.h, x = p.x ?? 0, y = p.y ?? 0, dw = p.dw ?? W, dh = p.dh ?? H;
    const gray = jpegSize(p.jpeg)?.c === 1;
    const cs = `q ${num(dw)} 0 0 ${num(dh)} ${num(x)} ${num(y)} cm /Im0 Do Q`;
    obj(o, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Resources << /XObject << /Im0 ${o + 1} 0 R >> >> /Contents ${o + 2} 0 R >>`);
    obj(o + 1, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /${gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
    obj(o + 2, `<< /Length ${enc.encode(cs).length} >>`, enc.encode(cs));
  });
  const size = 3 + n * 3, xref = len;
  put(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let i = 1; i < size; i++) put(`${String(offs[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let p = 0;
  for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}

const WORD_MAX_TW = 31680;   // Word's largest page side (22 in)
/**
 * Word file with one picture per page ("exact look, not editable"). pages: [{ jpeg, W, H (points) }].
 * Each page becomes its own section sized to the PDF page, no margins.
 */
export function pictureDocx(pages) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sect = (w, h) => `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${w > h ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  const body = pages.map((p, i) => {
    let tw = Math.round(p.W * 20), th = Math.round(p.H * 20);
    const k = Math.min(1, WORD_MAX_TW / Math.max(tw, th));
    tw = Math.round(tw * k); th = Math.round(th * k);
    const cx = Math.round(tw * 635), cy = Math.round(th * 635);   // 1 twip = 635 EMU
    const id = i + 1, last = i === pages.length - 1;
    const pic = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${esc('Page ' + id)}"/>`
      + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
      + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="p${id}.jpg"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    // the page is 1 pt taller than the picture, so the picture never spills onto an empty extra page
    const s = sect(tw, th + 20);
    return { xml: `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>${last ? '' : s}</w:pPr>${pic}</w:p>`, last: s };
  });
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
    + `<w:body>${body.map(b => b.xml).join('')}${body.length ? body.at(-1).last : sect(11906, 16838)}</w:body></w:document>`;
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + pages.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p${i + 1}.jpg"/>`).join('') + '</Relationships>';
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: doc },
    { name: 'word/_rels/document.xml.rels', data: rels },
    ...pages.map((p, i) => ({ name: `word/media/p${i + 1}.jpg`, data: p.jpeg })),
  ]);
}

export const MIME = { jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

/* ---------------- browser part (canvas, pdf.js) ---------------- */

const cancelled = () => Object.assign(new Error('cancelled'), { code: 'cancelled' });
function canvasOf(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return c;
}
function toBytes(canvas, type, q) {
  return new Promise((res, rej) => canvas.toBlob(b => b ? b.arrayBuffer().then(a => res(new Uint8Array(a)), rej) : rej(new Error('encode')), type, q));
}
/** white under the picture: JPEG has no transparency (a transparent PNG would turn black) */
function paint(w, h, draw, white = true) {
  const c = canvasOf(w, h), x = c.getContext('2d');
  if (white) { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }
  draw(x);
  return c;
}
async function decodeImage(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch {
    // Safari before 17 has no options argument; a decoder failure (e.g. HEIC outside Safari) ends here
    try { return await createImageBitmap(blob); } catch { throw Object.assign(new Error('decode'), { code: 'cant_decode' }); }
  }
}

/**
 * Runs one conversion. ctx: { blob, file: {name, mime}, opt (an optionsFor item), quality: 'normal'|'high',
 * pdfjs: () => Promise<pdfjsLib>, drive: (to) => Promise<Blob>, progress(done, total), signal: { cancelled } }.
 * Returns { blob, name }.
 */
export async function convert(ctx) {
  const { blob, file, opt, progress = () => { }, signal = {} } = ctx;
  const check = () => { if (signal.cancelled) throw cancelled(); };
  if (opt.drive) {
    progress(0, 1);
    const out = await ctx.drive(opt.id === 'docx-ocr' ? 'docx' : 'pdf');
    check();
    return { blob: out, name: outName(file.name, opt.ext) };
  }
  if (opt.id.startsWith('img-')) {
    const bmp = await decodeImage(blob);
    check();
    const { w, h } = fitPixels(bmp.width, bmp.height);
    const toPng = opt.id === 'img-png';
    const c = paint(w, h, x => x.drawImage(bmp, 0, 0, w, h), !toPng);
    bmp.close?.();
    if (toPng) return { blob: new Blob([await toBytes(c, 'image/png')], { type: MIME.png }), name: outName(file.name, 'png') };
    const jpeg = await toBytes(c, 'image/jpeg', 0.92);
    if (opt.id === 'img-jpg') return { blob: new Blob([jpeg], { type: MIME.jpg }), name: outName(file.name, 'jpg') };
    const fit = a4Fit(w, h);
    return { blob: new Blob([jpegPdf([{ jpeg, w, h, ...fit }])], { type: MIME.pdf }), name: outName(file.name, 'pdf') };
  }
  // PDF -> pictures / picture Word
  const lib = await ctx.pdfjs();
  check();
  const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false }).promise;
  try {
    const n = doc.numPages;
    if (n > MAX_PAGES) throw Object.assign(new Error('pages'), { code: 'too_many_pages', pages: n });
    const word = opt.id === 'docx-img', ext = word ? 'jpg' : opt.ext;
    const dpi = word ? DPI.word : DPI[ctx.quality] || DPI.normal;
    const out = [];
    progress(0, n);
    for (let i = 1; i <= n; i++) {
      check();
      const page = await doc.getPage(i);
      const vp1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: pageScale(vp1.width, vp1.height, dpi) });
      const w = Math.max(1, Math.floor(vp.width)), h = Math.max(1, Math.floor(vp.height));
      const c = paint(w, h, () => { });
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: 'rgb(255,255,255)' }).promise;
      const bytes = await toBytes(c, MIME[ext], ext === 'jpg' ? 0.9 : undefined);
      c.width = c.height = 0;   // free the canvas memory at once (phones)
      page.cleanup();
      out.push({ bytes, W: vp1.width, H: vp1.height });
      progress(i, n);
    }
    check();
    if (word) return { blob: new Blob([pictureDocx(out.map(p => ({ jpeg: p.bytes, W: p.W, H: p.H })))], { type: MIME.docx }), name: outName(file.name, 'docx') };
    if (n === 1) return { blob: new Blob([out[0].bytes], { type: MIME[ext] }), name: outName(file.name, ext) };
    const z = zip(out.map((p, i) => ({ name: outName(file.name, ext, i + 1, n), data: p.bytes })));
    return { blob: new Blob([z], { type: MIME.zip }), name: zipName(file.name, ext) };
  } finally { doc.destroy(); }
}
