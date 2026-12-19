// v5.8 "Download as…" pure helpers (js/convert.js). Synthetic data only. Run: node tests/convert.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileKind, imageExt, optionsFor, canConvert, baseName, outName, zipName, pageScale, fitPixels, a4Fit, jpegSize, jpegPdf, pictureDocx, MAX_PIXELS } from '../js/convert.js';

let checks = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const ok = (v, m) => { assert.ok(v, m); checks++; };
const ids = (f, o) => optionsFor(f, o).map(x => x.id);
const DOCXM = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/* kinds and menus */
eq(fileKind({ mime: 'application/pdf', name: 'a.bin' }), 'pdf', 'pdf by type');
eq(fileKind({ mime: '', name: 'A.PDF' }), 'pdf', 'pdf by name when the type is missing');
eq(fileKind({ mime: 'text/html', name: 'evil.pdf' }), '', 'a renamed HTML file is never treated as a PDF');
eq(fileKind({ mime: 'image/jpeg' }), 'image', 'jpeg');
eq(fileKind({ mime: DOCXM }), 'word', 'docx');
eq(fileKind({ mime: 'application/octet-stream', name: 'x.doc' }), 'word', 'doc by name');
eq(fileKind({ mime: 'application/zip', name: 'x.zip' }), '', 'zip: nothing');
eq(imageExt({ mime: 'image/jpeg' }), 'jpg', 'jpg ext');
eq(ids({ mime: 'application/pdf' }), ['jpg', 'png', 'docx-img'], 'PDF without the backend: browser formats only');
eq(ids({ mime: 'application/pdf' }, { drive: true }), ['jpg', 'png', 'docx-img', 'docx-ocr'], 'PDF with Version 30: + editable Word');
eq(optionsFor({ mime: 'application/pdf' }, { drive: true }).find(x => x.id === 'docx-ocr').lossy, true, 'editable Word is marked: layout may break');
eq(optionsFor({ mime: 'application/pdf' }).find(x => x.id === 'docx-img').lossy, undefined, 'picture Word keeps the look');
eq(ids({ mime: 'image/jpeg' }), ['img-pdf', 'img-png'], 'JPG: PDF + PNG');
eq(ids({ mime: 'image/png' }), ['img-pdf', 'img-jpg'], 'PNG: PDF + JPG');
eq(ids({ mime: 'image/webp' }), ['img-pdf', 'img-jpg', 'img-png'], 'WebP: all three');
eq(ids({ mime: DOCXM }), [], 'Word needs the backend');
eq(ids({ mime: DOCXM }, { drive: true }), ['word-pdf'], 'Word -> PDF with Version 30');
eq(optionsFor({ mime: DOCXM }, { drive: true })[0].lossy, true, 'Word -> PDF is marked');
eq([canConvert({ mime: 'text/plain' }, { drive: true }), canConvert({ mime: 'image/png' })], [false, true], 'canConvert');

/* names */
eq(baseName('99-0001 - ทดสอบ(12) - กรมธรรม์.pdf'), '99-0001 - ทดสอบ(12) - กรมธรรม์', 'Thai base name kept');
eq(baseName('../a/b:c.pdf'), '.. a b c', 'no path characters');
eq(baseName('.pdf'), 'file', 'never empty');
eq(outName('policy.pdf', 'jpg'), 'policy.jpg', 'one page');
eq(outName('policy.pdf', 'jpg', 3, 12), 'policy - p03.jpg', 'page padded');
eq(outName('policy.pdf', 'png', 7, 100), 'policy - p007.png', '3-digit padding for 100 pages');
eq(zipName('policy.pdf', 'jpg'), 'policy (JPG).zip', 'zip name');

/* scale and size caps */
eq(pageScale(595, 842, 200), 200 / 72, 'A4 at 200 DPI');
ok(pageScale(5000, 5000, 300) ** 2 * 25e6 <= MAX_PIXELS + 1, 'huge page capped to the canvas limit');
eq(fitPixels(1000, 800), { w: 1000, h: 800 }, 'small picture unchanged');
const big = fitPixels(8000, 6000);
ok(big.w * big.h <= MAX_PIXELS && Math.abs(big.w / big.h - 8000 / 6000) < 0.01, 'big picture capped, aspect kept');
const fp = a4Fit(4000, 3000);
eq([fp.W, fp.H], [842, 595], 'landscape picture on landscape A4');
ok(fp.dw <= 842 - 36 + 1e-6 && fp.dh <= 595 - 36 + 1e-6 && Math.abs(fp.dw / fp.dh - 4 / 3) < 1e-6, 'fits inside the margin, aspect kept');

/* a real tiny JPEG (1x1 grey baseline) */
const jpeg = new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
eq(jpegSize(jpeg), { w: 1, h: 1, c: 1 }, 'JPEG size read from SOF');
eq(jpegSize(new Uint8Array([1, 2, 3])), null, 'not a JPEG');

/* PDF writer: every xref offset points at its object; one page per picture */
{
  const pdf = jpegPdf([{ jpeg, w: 1, h: 1, W: 595, H: 842, x: 18, y: 18, dw: 559, dh: 559 }, { jpeg, w: 1, h: 1 }]);
  const txt = Buffer.from(pdf).toString('latin1');
  ok(txt.startsWith('%PDF-1.4\n%'), 'header');
  ok(txt.trimEnd().endsWith('%%EOF'), 'trailer');
  const start = +txt.match(/startxref\n(\d+)/)[1];
  eq(txt.slice(start, start + 4), 'xref', 'startxref points at xref');
  const rows = txt.slice(start).split('\n').slice(3).filter(l => / 00000 n $/.test(l)).map(l => +l.slice(0, 10));
  eq(rows.length, 1 + 1 + 2 * 3, 'catalog + pages + 3 objects per page');
  rows.forEach((o, i) => eq(txt.slice(o, o + String(i + 1).length + 6), `${i + 1} 0 obj`, `object ${i + 1} offset`));
  eq((txt.match(/\/Type \/Page /g) || []).length, 2, 'two pages');
  ok(txt.includes('/MediaBox [0 0 595 842]') && txt.includes('/ColorSpace /DeviceGray'), 'A4 page, grey JPEG as DeviceGray');
  const s1 = txt.indexOf('/Filter /DCTDecode /Length ' + jpeg.length + ' >>\nstream\n');
  ok(s1 > 0, 'image stream length = JPEG length');
}

/* picture Word: a valid ZIP with the parts Word needs; page size follows the PDF page, capped at 22 in */
{
  const bytes = pictureDocx([{ jpeg, W: 595, H: 842 }, { jpeg, W: 2000, H: 1000 }]);
  const txt = Buffer.from(bytes).toString('latin1');
  ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/media/p1.jpg', 'word/media/p2.jpg'].forEach(n => ok(txt.includes(n), n));
  ok(txt.includes('<w:pgSz w:w="11900" w:h="16860"/>'), 'A4 page in twips (+1 pt so the picture never spills)');
  ok(txt.includes('w:w="31680"') && txt.includes('w:orient="landscape"'), 'oversized page capped to 22 in, landscape');
  eq((txt.match(/<w:sectPr>/g) || []).length, 2, 'one section per page');
  eq((txt.match(/r:embed="rId\d"/g) || []).length, 2, 'two pictures');
}

/* app wiring: shell lists the new files; the viewer exports the pinned pdf.js; the tile button is never inside the tile button */
{
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  ok(sw.includes("'js/convert.js', 'js/convertui.js'"), 'sw shell lists convert files');
  ok(/export const pdfjs = \(\) => loadPdfJs\(\);/.test(readFileSync(new URL('../js/viewer.js', import.meta.url), 'utf8')), 'pdf.js shared, same SRI');
  ok(/<\/button>\$\{cv\}<\/div>`;/.test(app), 'tile convert button is a sibling of the tile button');
  const i18n = readFileSync(new URL('../js/i18n.js', import.meta.url), 'utf8');
  for (const k of ['cv.jpg', 'cv.png', 'cv.docxImg', 'cv.docxOcr', 'cv.imgPdf', 'cv.imgJpg', 'cv.imgPng', 'cv.wordPdf']) {
    ok(i18n.includes(`'${k}':`) && i18n.includes(`'${k}.n':`), `${k} has a title and a one-line note`);
  }
}
console.log(`convert: ${checks} checks passed`);
