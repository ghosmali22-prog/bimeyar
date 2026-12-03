// Export regression tests; fake invoice data only. node tests/billexport.test.mjs
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { inflateSync, inflateRawSync } from 'node:zlib';
import { FONTS, woffToSfnt, loadGlyphs, shapeRun } from '../js/billglyph.js';
import { pdfDoc, pdfFromImages, svgPathToPdf } from '../js/billpdf.js';
import { zip, crc32 } from '../js/zip.js';
import { billDocx } from '../js/billdocx.js';
import { billDisplayList, exportPng, exportPdf, renderCanvas } from '../js/billexport.js';
import { billTotals, instPlan, instBill, bahtText } from '../js/bill.js';

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.error(`FAIL ${name}`, e); }
}
const arrayBuffer = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const hb = await loadGlyphs();
const sfnts = new Map();
const fontFiles = (await readdir(new URL('../assets/fonts/', import.meta.url))).filter(f => f.endsWith('.woff'));
for (const filename of fontFiles) await test(`WOFF checksums, directory and HarfBuzz: ${filename}`, async () => {
  const original = await readFile(new URL(`../assets/fonts/${filename}`, import.meta.url));
  const sfnt = await woffToSfnt(arrayBuffer(original)); sfnts.set(filename, sfnt);
  const v = new DataView(sfnt), count = v.getUint16(4), power = 2 ** Math.floor(Math.log2(count));
  assert.equal(v.getUint16(6), power * 16); assert.equal(v.getUint16(8), Math.log2(power)); assert.equal(v.getUint16(10), count * 16 - power * 16);
  let whole = 0, previous = 0;
  for (let i = 0; i < sfnt.byteLength; i += 4) whole = (whole + v.getUint32(i)) >>> 0;
  assert.equal(whole, 0xb1b0afba);
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16, tag = v.getUint32(p), off = v.getUint32(p + 8), length = v.getUint32(p + 12);
    assert.ok(tag > previous); previous = tag;
    assert.equal(off % 4, 0); assert.ok(off + length <= sfnt.byteLength);
    let sum = 0;
    for (let j = 0; j < length; j += 4) sum = (sum + (tag === 0x68656164 && j === 8 ? 0 : v.getUint32(off + j))) >>> 0;
    assert.equal(sum, v.getUint32(p + 4), `table checksum ${tag.toString(16)}`);
    for (let j = length; j < (length + 3 & ~3); j++) assert.equal(v.getUint8(off + j), 0);
  }
  const face = new hb.Face(new hb.Blob(sfnt));
  assert.ok(face.upem > 0); assert.ok(face.collectUnicodes().length > 0);
  const maxp = Array.from({ length: count }, (_, i) => 12 + i * 16).find(p => v.getUint32(p) === 0x6d617870);
  assert.ok(v.getUint16(v.getUint32(maxp + 8) + 4) > 0, 'maxp glyph count');
  const buffer = new hb.Buffer(), font = new hb.Font(face);
  buffer.addText(filename.includes('-thai-thai-') ? 'ก' : 'A'); buffer.guessSegmentProperties(); hb.shape(font, buffer);
  assert.ok(buffer.getGlyphInfos().some(g => g.codepoint > 0 && font.glyphToPath(g.codepoint).length > 0));
});
await test('invalid WOFF is rejected', async () => {
  await assert.rejects(woffToSfnt(new ArrayBuffer(44)), /Invalid WOFF/);
  await assert.rejects(woffToSfnt(new ArrayBuffer(2)));
});
await test('font faces mirror CSS including exact unicode ranges', async () => {
  const css = await readFile(new URL('../css/bill.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)];
  assert.equal(rules.length, FONTS.length); assert.equal(FONTS.length, fontFiles.length);
  for (const [, rule] of rules) {
    const family = rule.match(/font-family:\s*'([^']+)'/)[1], weight = +rule.match(/font-weight:\s*(\d+)/)[1];
    const filename = rule.match(/fonts\/([^)]*)\.woff2/)[1] + '.woff';
    const f = FONTS.find(f => f.url.pathname.endsWith(filename));
    assert.equal(f.family, family); assert.equal(f.weight, weight);
    assert.equal(f.unicodeRange, rule.match(/unicode-range:\s*([^;]+)/)?.[1] || 'U+0000-10FFFF');
  }
  assert.equal(loadGlyphs(), loadGlyphs());
});
function direct(text, filename, tnum = false) {
  const face = new hb.Face(new hb.Blob(sfnts.get(filename))), font = new hb.Font(face), buffer = new hb.Buffer();
  buffer.addText(text); buffer.guessSegmentProperties(); buffer.setLanguage('th'); hb.shape(font, buffer, tnum ? [new hb.Feature('tnum', 1)] : []);
  return { infos: buffer.getGlyphInfos(), positions: buffer.getGlyphPositions(), upem: face.upem, font };
}
for (const text of ['หนึ่งแสนสี่หมื่น', 'ผู้เอาประกันภัย']) await test(`Thai clusters/mark offsets match HarfBuzz: ${text}`, async () => {
  for (const family of ['IBM Plex Sans Thai', 'Noto Serif Thai']) {
    const filename = FONTS.find(f => f.family === family && f.weight === 400 && f.subset === 'thai').url.pathname.split('/').at(-1);
    const original = direct(text, filename), shaped = await shapeRun({ text, family, weight: 400, size: 20 });
    assert.equal(shaped.glyphs.length, original.infos.length);
    assert.ok(original.positions.some(p => p.xOffset || p.yOffset), 'mark positioning exists');
    let x = 0, y = 0;
    original.positions.forEach((p, i) => {
      assert.ok(Math.abs(shaped.glyphs[i].x - (x + p.xOffset * 20 / original.upem)) < 1e-9);
      assert.ok(Math.abs(shaped.glyphs[i].y - (y - p.yOffset * 20 / original.upem)) < 1e-9);
      assert.equal(shaped.glyphs[i].d, original.font.glyphToPath(original.infos[i].codepoint));
      x += p.xAdvance * 20 / original.upem; y -= p.yAdvance * 20 / original.upem;
    });
    assert.ok(Math.abs(shaped.width - x) < 1e-9);
    const spaced = await shapeRun({ text, family, weight: 400, size: 20, ls: 2 });
    assert.ok(Math.abs(spaced.width - shaped.width - (new Set(original.infos.map(i => i.cluster)).size - 1) * 2) < 1e-9);
  }
});
await test('tabular digits, nearest weight, mixed subsets and missing characters', async () => {
  const opts = { family: 'IBM Plex Sans Thai', weight: 400, size: 12, tnum: true };
  assert.equal((await shapeRun({ ...opts, text: '1' })).width, (await shapeRun({ ...opts, text: '0' })).width);
  assert.deepEqual(await shapeRun({ ...opts, text: '', ls: 10 }), { glyphs: [], width: 0 });
  const run = await shapeRun({ ...opts, text: 'กAก\u0303🙂', weight: 550 });
  assert.ok(run.glyphs.some(g => g.key.includes('thai-500'))); assert.ok(run.glyphs.some(g => g.key.includes('latin-500')));
  assert.ok(run.glyphs.at(-1).key.includes('latin-500:0'));
  const mixed = await shapeRun({ ...opts, text: 'กA', ls: 3 });
  assert.equal(mixed.width, (await shapeRun({ ...opts, text: 'ก' })).width + (await shapeRun({ ...opts, text: 'A' })).width + 3);
});

// Parse by xref and stream length, never by searching inside compressed bytes.
function parsePdf(data) {
  const raw = Buffer.from(data), string = raw.toString('latin1');
  assert.ok(string.startsWith('%PDF-1.7'));
  const start = +string.match(/startxref\n(\d+)\n%%EOF/)[1];
  assert.equal(string.slice(start, start + 4), 'xref');
  const lines = string.slice(start).split('\n'), count = +lines[1].split(' ')[1], objects = [], streams = [];
  assert.equal(lines[2], '0000000000 65535 f ');
  for (let id = 1; id < count; id++) {
    const offset = +lines[id + 2].slice(0, 10);
    assert.equal(string.slice(offset, offset + `${id} 0 obj`.length), `${id} 0 obj`);
    const next = id + 1 < count ? +lines[id + 3].slice(0, 10) : start;
    const object = string.slice(offset, next); objects.push(object);
    const marker = object.indexOf('\nstream\n');
    if (marker >= 0) {
      const dict = object.slice(0, marker), length = +dict.match(/\/Length (\d+)/)[1];
      const compressed = raw.subarray(offset + marker + 8, offset + marker + 8 + length);
      assert.equal(string.slice(offset + marker + 8 + length, offset + marker + 8 + length + 10), '\nendstream');
      streams.push({ dict, data: /\/FlateDecode/.test(dict) ? inflateSync(compressed) : compressed });
    }
  }
  return { objects, streams, string };
}
await test('PDF paths convert quadratic curves and close subpaths', () => {
  const path = svgPathToPdf('M0 0 Q3 3 6 0 L6 5 C6 6 3 8 0 5 Z');
  assert.match(path.content, /2 2 4 2 6 0 c/); assert.match(path.content, /h\nf$/);
  assert.deepEqual(path.bbox, [0, 0, 6, 8]);
  assert.throws(() => svgPathToPdf('M0 0 A1 1 0 0 0 2 2'), /Unsupported/);
});
await test('vector PDF xref, A4, streams, glyph reuse, color and RGBA soft mask', async () => {
  const text = { t: 'text', text: 'กก', family: 'IBM Plex Sans Thai', weight: 400, size: 20, x: 50, y: 100, color: '#141414' };
  const shaped = await shapeRun(text), doc = pdfDoc({ title: 'ทดสอบ (test) \\' });
  const list = { w: 794, h: 1123, bg: '#f6f4ef', items: [text, { t: 'rect', x: 20, y: 30, w: 100, h: 1, color: 'rgba(20, 20, 20, 0.5)' }, { t: 'img', x: 40, y: 50, w: 40, h: 20, image: { w: 2, h: 1, rgba: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 80) } }] };
  await doc.page(list, [shaped]); await doc.page({ ...list, items: [text] }, [shaped]);
  const pdf = parsePdf(doc.finish());
  assert.equal(pdf.objects.filter(o => /\/Type \/Page\b/.test(o)).length, 2);
  for (const page of pdf.objects.filter(o => /\/Type \/Page\b/.test(o))) assert.match(page, /\/MediaBox \[0 0 595.28 841.89\]/);
  assert.equal(pdf.objects.filter(o => /\/Subtype \/Form/.test(o)).length, 1);
  assert.match(pdf.string, /\/Producer \(Bimeyar\)/); assert.match(pdf.string, /\/Title <FEFF/);
  assert.match(pdf.string, /\/SMask \d+ 0 R/); assert.doesNotMatch(pdf.string, /\/JavaScript|\/URI|\/GoToR/);
  assert.ok(pdf.streams.every(s => /\/FlateDecode/.test(s.dict)));
  assert.deepEqual([...pdf.streams.find(s => /\/DeviceGray/.test(s.dict)).data], [255, 80]);
  assert.deepEqual([...pdf.streams.find(s => /\/DeviceRGB/.test(s.dict)).data], [255, 0, 0, 0, 255, 0]);
  const content = pdf.streams.find(s => /0\.75 0 0 -0\.75/.test(s.data.toString())).data.toString();
  assert.match(content, /0\.02 0 0 -0\.02 50 100 cm \/G\d+ Do/); assert.match(content, /20 30 100 1 re f/);
});
await test('image PDF preserves JPEG bytes and compresses page streams', async () => {
  const jpeg = Uint8Array.of(255, 216, 255, 217);
  const pdf = parsePdf(await pdfFromImages([{ jpeg, w: 2482, h: 3510 }, { jpeg, w: 2482, h: 3510 }]));
  assert.equal(pdf.streams.filter(s => /DCTDecode/.test(s.dict)).length, 2);
  assert.deepEqual([...pdf.streams.find(s => /DCTDecode/.test(s.dict)).data], [...jpeg]);
  assert.equal(pdf.streams.filter(s => /FlateDecode/.test(s.dict)).length, 2);
});

function unzip(input) {
  const b = Buffer.from(input), files = new Map();
  const end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  const count = b.readUInt16LE(end + 10), centralStart = b.readUInt32LE(end + 16);
  let p = centralStart;
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50); assert.equal(b.readUInt16LE(p + 8) & 0x800, 0x800);
    const method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), size = b.readUInt32LE(p + 20), originalSize = b.readUInt32LE(p + 24);
    const nameSize = b.readUInt16LE(p + 28), extraSize = b.readUInt16LE(p + 30), commentSize = b.readUInt16LE(p + 32), local = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nameSize).toString('utf8');
    assert.equal(b.readUInt32LE(local), 0x04034b50); assert.equal(b.readUInt16LE(local + 8), method); assert.equal(b.readUInt32LE(local + 14), crc);
    const offset = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), compressed = b.subarray(offset, offset + size);
    const data = method === 8 ? inflateRawSync(compressed) : compressed;
    assert.ok(method === 0 || method === 8); assert.equal(data.length, originalSize); assert.equal(crc32(data), crc);
    files.set(name, data); p += 46 + nameSize + extraSize + commentSize;
  }
  assert.equal(p, end); assert.equal(p - centralStart, b.readUInt32LE(end + 12));
  return files;
}
await test('ZIP CRC32 known vector and UTF-8/binary/empty round trip', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
  const files = [{ name: 'ภาษาไทย.xml', data: '<root>ทดสอบ &amp; text</root>' }, { name: 'binary', data: Uint8Array.of(0, 255, 123) }, { name: 'empty', data: '' }];
  const result = unzip(zip(files));
  for (const f of files) assert.deepEqual(result.get(f.name), Buffer.from(f.data));
  assert.equal(unzip(zip([])).size, 0);
});

// Small independent XML parser: balanced tags, unique quoted attributes, valid entities and one root.
function parseXml(source) {
  const stack = []; let root = 0, position = 0;
  const entity = s => assert.doesNotMatch(s, /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-f]+;)/i);
  for (const match of source.matchAll(/<[^>]*>/g)) {
    const text = source.slice(position, match.index); assert.ok(!text.includes('<')); entity(text);
    if (!stack.length) assert.ok(!text.trim());
    position = match.index + match[0].length;
    const token = match[0];
    if (token.startsWith('<?')) continue;
    const closing = token.startsWith('</'), self = token.endsWith('/>');
    const name = token.match(/^<\/?([\w:.-]+)/)?.[1]; assert.ok(name);
    if (closing) { assert.equal(token, `</${name}>`); assert.equal(stack.pop(), name); continue; }
    if (!stack.length) root++;
    const rest = token.slice(name.length + 1, self ? -2 : -1), attributes = new Set();
    let consumed = 0;
    for (const attr of rest.matchAll(/\s+([\w:.-]+)="([^"<]*)"/g)) {
      assert.equal(attr.index, consumed); consumed += attr[0].length;
      assert.ok(!attributes.has(attr[1])); attributes.add(attr[1]); entity(attr[2]);
    }
    assert.equal(rest.slice(consumed).trim(), '');
    if (!self) stack.push(name);
  }
  assert.equal(source.slice(position).trim(), ''); assert.equal(stack.length, 0); assert.equal(root, 1);
}
const input = [
  { plate: '70-1234', net: '84038.40', stamp: '337', vat: '5906.28', total: '90281.68' },
  { plate: '70-5678', net: '41434.06', final: '42000' }, { plate: '1กข-9012', net: '9378.22' },
];
const logoOptions = { logoPng: new Uint8Array(await readFile(new URL('../assets/rich-mark-invoice.png', import.meta.url))), logoW: 900, logoH: 360 };
function model(type = 'full', company = true, k = 2) {
  const totals = billTotals(input, { company }), inst = instPlan({ totals, company, n: 3, start: '2026-10-19' }).list;
  return { type, company, totals, inst, part: instBill({ plan: inst, totals, k }), rows: totals.rows.map((r, i) => ({ ...r, plate: input[i].plate, policyNo: `FAKE-${i + 1}`, start: '2026-10-19', end: '2027-10-19' })),
    cust: { name: 'FAKE & <ลูกค้า>', address: 'Test address\nSecond line' }, no: `BL-2569-TEST${type === 'part' ? '-'+k : ''}`, issue: '2026-11-30', due: '2026-12-30', vatRate: 7,
    insurer: { name: 'FAKE INSURER', address: 'Fake insurer address', taxId: 'FAKE-TAX' }, bank: { bank: 'FAKE BANK', name: 'FAKE ACCOUNT', no: '' },
    issuer: { name: 'RICH INSURANCE', person: 'FAKE PERSON', licence: 'FAKE-LICENCE', phone: 'FAKE-PHONE', signer: 'FAKE SIGNER' } };
}
const docFiles = async (vm, layout = {}) => unzip(new Uint8Array(await (await billDocx(vm, layout, logoOptions)).arrayBuffer()));
await test('DOCX valid XML/package, company totals/Thai words, fonts, A4, logo and no discount wording', async () => {
  const files = await docFiles(model()); assert.equal(files.size, 9);
  for (const [name, data] of files) if (/\.xml$|\.rels$/.test(name)) parseXml(data.toString());
  const document = files.get('word/document.xml').toString();
  assert.match(document, /141,419\.13/); assert.ok(document.includes(bahtText(14141913)));
  assert.doesNotMatch(document, /ส่วนลด|discount/i); assert.ok(document.includes('หัก ณ ที่จ่าย 1%'));
  assert.match(document, /FAKE &amp; &lt;ลูกค้า&gt;/); assert.match(document, /<w:br\/>/);
  assert.match(document, /w:pgSz w:w="11906" w:h="16838"/); assert.match(document, /w:background w:color="F6F4EF"/);
  assert.match(document, /w:szCs/); assert.match(document, /w:bidi="th-TH"/);
  assert.match(document, /<w:ind w:left="1248" w:right="1248"\/>/);
  assert.match(document, /<w:top w:val="single" w:sz="6"/);
  assert.match(files.get('word/settings.xml').toString(), /displayBackgroundShape/);
  assert.match(files.get('word/fontTable.xml').toString(), /Leelawadee UI/);
  assert.deepEqual(files.get('word/media/logo.png'), Buffer.from(logoOptions.logoPng));
  const order = ['INVOICE', 'เรียน', 'เบี้ยประกันภัยรถยนต์', 'ลำดับ', 'รวมทั้งสิ้น', 'ยอดชำระสุทธิ', 'หมายเหตุ', 'ข้อมูลการชำระเงิน', 'RICH INSURANCE', 'ผู้วางบิล', 'ผู้รับวางบิล'];
  let at = -1;
  for (const word of order) { const next = document.indexOf(`>${word}<`, at + 1); const actual = next >= 0 ? next : document.indexOf(word, at + 1); assert.ok(actual > at, word); at = actual; }
});
for (const company of [true, false]) for (const type of ['full', 'inst', 'part']) await test(`DOCX wording/order ${type} ${company ? 'company' : 'personal'}`, async () => {
  const vm = model(type, company), document = (await docFiles(vm)).get('word/document.xml').toString(); parseXml(document);
  assert.doesNotMatch(document, /ส่วนลด|discount/i);
  if (!company) assert.doesNotMatch(document, /1%|หมายเหตุ/);
  if (type === 'part') {
    assert.ok(document.includes('· งวดที่ 2/3')); assert.ok(document.includes('ยอดชำระงวดนี้')); assert.ok(document.includes('ชำระแล้ว'));
    assert.ok(document.indexOf('ยอดที่ต้องชำระทั้งหมด') < document.indexOf('ยอดชำระงวดนี้'));
    assert.ok(!document.includes('รวมทั้งสิ้น')); assert.ok(!document.includes('1%'));
    if (company) assert.ok(document.includes('งวดนี้ไม่มีการหักภาษี ณ ที่จ่าย'));
  }
  if (type === 'inst') { assert.ok(document.includes('ผ่อนชำระ')); assert.ok(document.includes('งวดแรกครบกำหนด')); if (company) assert.match(document, /41,478\.00/); }
});
await test('DOCX first part WHT, PRB, all text overrides and hidden blocks', async () => {
  const vm = model('part', true, 1); vm.prb = true;
  let document = (await docFiles(vm)).get('word/document.xml').toString();
  assert.ok(document.includes('เบี้ยประกันภัย พ.ร.บ.')); assert.ok(document.includes('หัก ณ ที่จ่าย 1%')); assert.ok(!document.includes('ชำระแล้ว'));
  const paper = await readFile(new URL('../js/billpaper.js', import.meta.url), 'utf8');
  const keys = [...new Set([...paper.matchAll(/K\.t\('([^']+)'/g)].map(m => m[1]).filter(k => k !== 'th.'))];
  keys.push(...['no', 'plate', 'policy', 'period', 'net', 'stamp', 'vat', 'total', 'wht', 'pay'].map(k => 'th.' + k));
  const text = Object.fromEntries(keys.map((key, i) => [key, `OVERRIDE_${i}_<&>`]));
  const allDocuments = [];
  for (const type of ['full', 'inst', 'part']) for (const k of [1, 2]) for (const prb of [true, false]) {
    const vm = model(type, true, k); vm.prb = prb;
    allDocuments.push((await docFiles(vm, { text })).get('word/document.xml').toString());
  }
  for (const [key, value] of Object.entries(text)) assert.ok(allDocuments.some(d => d.includes(value.replace('<&>', '&lt;&amp;&gt;'))), `override ${key}`);
  const hidden = ['logo', 'title', 'customer', 'docinfo', 'insurer', 'table', 'instbox', 'summary', 'total', 'notes', 'bank', 'issuer', 'sign_left', 'sign_right'];
  const files = await docFiles(model('inst'), { hidden }); document = files.get('word/document.xml').toString(); parseXml(document);
  assert.ok(!files.has('word/media/logo.png')); assert.doesNotMatch(document, /INVOICE|FAKE|141,419|ข้อมูลการชำระเงิน|ผู้วางบิล/);
  document = (await docFiles(model(), { text: { title: '', 'sign.l': '<&>"\'' } })).get('word/document.xml').toString();
  assert.ok(!document.includes('INVOICE')); assert.ok(document.includes('&lt;&amp;&gt;&quot;&apos;')); parseXml(document);
});

await test('browser exports are importable without a DOM', () => {
  for (const fn of [billDisplayList, renderCanvas, exportPng, exportPdf]) assert.equal(typeof fn, 'function');
});

await test('display list: measured fragments, combining marks, baseline, nested scales, borders and hidden blocks', () => {
  const rect = (left, top, width, height = 12) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const defaults = { scale: 'none', display: 'block', visibility: 'visible', backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(20, 20, 20)',
    fontFamily: '"IBM Plex Sans Thai", sans-serif', fontWeight: '500', fontSize: '12px', letterSpacing: '0.5px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'normal' };
  let doc;
  class Element {
    constructor(tag = 'div', style = {}, bounds = rect(100, 200, 20)) { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.childNodes = []; this.style = {}; this.css = { ...defaults, ...style }; this.bounds = bounds; this.ownerDocument = doc; }
    append(child) { this.childNodes.push(child); child.parentElement = this; }
    remove() { this.parentElement.childNodes.splice(this.parentElement.childNodes.indexOf(this), 1); }
    get firstChild() { return this.childNodes[0]; }
    hasAttribute(name) { return name === 'data-gone' && this.gone; }
    getBoundingClientRect() { return this.tagName === 'I' ? rect(0, 9, 0, 0) : this.bounds; }
  }
  const text = (data, boxes) => ({ nodeType: 3, data, boxes });
  doc = {
    defaultView: { getComputedStyle: e => e.css },
    createElement: tag => new Element(tag), createTextNode: data => text(data, [...data].map(() => rect(0, 0, 5))),
    createRange() {
      return { setStart(node, start) { this.node = node; this.start = start; }, setEnd(node, end) { this.node = node; this.end = end; },
        selectNodeContents(node) { this.node = node; this.start = 0; this.end = node.data.length; },
        getClientRects() { return this.node.boxes.slice(this.start, this.end); },
        getBoundingClientRect() { const boxes = this.getClientRects(); const left = Math.min(...boxes.map(b => b.left)), top = Math.min(...boxes.map(b => b.top)); return rect(left, top, Math.max(...boxes.map(b => b.right)) - left, Math.max(...boxes.map(b => b.bottom)) - top); } };
    },
  };
  const sheet = new Element('article', { backgroundColor: '#f6f4ef' }, rect(100, 200, 794, 1123));
  const parent = new Element('div', { scale: '2' }); sheet.append(parent);
  const child = new Element('div', { scale: '1.5 1.5', backgroundColor: '#fff', borderBottomWidth: '1px', borderBottomStyle: 'solid', borderBottomColor: '#141414' }, rect(160, 260, 100, 80)); parent.append(child);
  child.append(text('A  B \nกั', [rect(160, 260, 18), rect(178, 260, 9), rect(187, 260, 0), rect(187, 260, 18), rect(205, 260, 0), rect(205, 260, 0), rect(160, 300, 18), rect(178, 298, 0)]));
  for (const style of [{ display: 'none' }, { visibility: 'hidden' }, {}]) {
    const hidden = new Element('div', style); hidden.gone = !Object.keys(style).length; hidden.append(text('HIDDEN', [])); sheet.append(hidden);
  }
  const pg = new Element('span'); pg.className = 'pg'; pg.append(text('1/2', [rect(800, 1300, 5), rect(805, 1300, 5), rect(810, 1300, 5)])); sheet.append(pg);
  const image = new Element('img', {}, rect(120, 220, 80, 40)); image.src = 'fake.png'; sheet.append(image);
  const before = sheet.childNodes.length, list = billDisplayList(sheet);
  assert.equal(sheet.childNodes.length, before, 'baseline probes removed'); assert.equal(list.bg, '#f6f4ef');
  const texts = list.items.filter(i => i.t === 'text'); assert.deepEqual(texts.map(i => i.text), ['A B', 'กั', '1/2']);
  assert.equal(texts[0].x, 60); assert.equal(texts[0].y, 87); assert.equal(texts[0].size, 36); assert.equal(texts[0].ls, 1.5); assert.equal(texts[0].tnum, true);
  assert.equal(texts[1].y, 127, 'zero-width mark stays on base line');
  assert.ok(list.items.some(i => i.t === 'rect' && i.h === 3 && i.y === 137));
  assert.ok(list.items.some(i => i.t === 'img' && i.x === 20 && i.src === 'fake.png'));
});

async function canvasEnvironment(fn) {
  const old = { document: globalThis.document, Image: globalThis.Image, Path2D: globalThis.Path2D }, canvases = [];
  globalThis.Image = class { naturalWidth = 1; naturalHeight = 1; async decode() {} };
  globalThis.Path2D = class { constructor(d) { this.d = d; } };
  globalThis.document = { createElement(tag) {
    assert.equal(tag, 'canvas');
    const calls = [], context = { calls, getImageData: () => ({ data: Uint8Array.of(255, 0, 0, 100) }) };
    for (const name of ['scale', 'translate', 'save', 'restore', 'fill', 'fillRect', 'fillText', 'drawImage']) context[name] = (...args) => calls.push([name, ...args]);
    const canvas = { style: {}, width: 0, height: 0, getContext: () => context, toBlob(callback, type, quality) { calls.push(['toBlob', type, quality]); callback(new Blob([Uint8Array.of(255, 216, 255, 217)], { type })); } };
    canvases.push(canvas); return canvas;
  } };
  try { return await fn(canvases); } finally { for (const [key, value] of Object.entries(old)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
}
await test('canvas glyph transforms, PNG pages and vector exporter with image decoding', async () => {
  await canvasEnvironment(async canvases => {
    const list = { w: 794, h: 1123, bg: '#f6f4ef', items: [
      { t: 'rect', x: 0, y: 20, w: 300, h: 1, color: '#141414' },
      { t: 'text', x: 30, y: 80, text: 'ก', family: 'IBM Plex Sans Thai', size: 20, weight: 400, color: '#141414' },
      { t: 'img', x: 50, y: 120, w: 80, h: 40, src: 'fake.png' },
    ] };
    const canvas = await renderCanvas(list, 2); assert.equal(canvas.width, 1588); assert.equal(canvas.height, 2246);
    const calls = canvas.getContext().calls;
    assert.ok(calls.some(c => c[0] === 'scale' && c[1] === .02 && c[2] === -.02));
    assert.ok(calls.some(c => c[0] === 'translate' && c[1] === 30 && c[2] === 80)); assert.ok(calls.some(c => c[0] === 'drawImage'));
    const png = await exportPng([list, list]); assert.equal(png.length, 2); assert.ok(png.every(b => b.type === 'image/png'));
    assert.equal(canvases[1].width, 1985); assert.equal(canvases[1].height, 2808);
    const pdf = await exportPdf([list, list], { title: 'Fake canvas test' }); assert.equal(pdf.mode, 'vector'); assert.equal(pdf.blob.type, 'application/pdf');
    const parsed = parsePdf(new Uint8Array(await pdf.blob.arrayBuffer())); assert.equal(parsed.objects.filter(o => /\/Type \/Page\b/.test(o)).length, 2);
    assert.match(parsed.string, /\/SMask/); await assert.rejects(renderCanvas(list, 0), /scale/);
  });
});
await test('failed font fetch uses native canvas and 300dpi JPEG PDF fallback', async () => {
  const savedProcess = globalThis.process, savedFetch = globalThis.fetch;
  try {
    // Make the unused Cormorant 500 face take the browser fetch branch, with a failed request.
    globalThis.process = undefined; globalThis.fetch = async () => { throw Error('Font unavailable'); };
    await canvasEnvironment(async canvases => {
      const list = { w: 794, h: 1123, bg: '#f6f4ef', items: [{ t: 'text', x: 10, y: 40, text: 'Fallback', family: 'Cormorant Garamond', weight: 500, size: 20, color: '#141414', ls: 1 }] };
      const canvas = await renderCanvas(list, 1); assert.ok(canvas.getContext().calls.some(c => c[0] === 'fillText' && c[1] === 'Fallback'));
      const result = await exportPdf([list]); assert.equal(result.mode, 'image');
      const fallback = canvases.at(-1); assert.equal(fallback.width, 2482); assert.equal(fallback.height, 3510);
      assert.ok(fallback.getContext().calls.some(c => c[0] === 'toBlob' && c[1] === 'image/jpeg' && c[2] === .92));
      assert.match(parsePdf(new Uint8Array(await result.blob.arrayBuffer())).string, /\/DCTDecode/);
    });
  } finally { globalThis.process = savedProcess; globalThis.fetch = savedFetch; }
});

// Optional integration check using an installed Chromium, no npm/browser dependency.
const browser = process.env.BILL_EXPORT_BROWSER;
if (browser && browser !== 'external' && !existsSync(browser)) throw Error('BILL_EXPORT_BROWSER must point to Chromium or be external');
if (browser) await test('Chromium: actual DOM fragments, nested scale, vector/PNG and font-failure fallback', async () => {
  const browserCheck = async vm => {
    const check = (condition, message) => { if (!condition) throw Error(message); };
    const { billFonts, renderBill } = await import('/js/billpaper.js');
    const { billDisplayList, renderCanvas, exportPng, exportPdf } = await import('/js/billexport.js');
    await billFonts();
    const host = document.getElementById('host'); renderBill(host, vm);
    const sheet = host.querySelector('.bill-sheet'), list = billDisplayList(sheet);
    check(list.items.some(i => i.text === 'INVOICE'), 'invoice title');
    check(list.items.some(i => i.text === '141,419.13'), 'rendered total');
    const canvas = await renderCanvas(list, 1);
    check(canvas.width === 794 && canvas.height === 1123, 'canvas A4');
    const bg = canvas.getContext('2d').getImageData(0, 0, 1, 1).data;
    check(bg[0] === 246 && bg[1] === 244 && bg[2] === 239, 'paper RGB');
    const pdf = await exportPdf([sheet, sheet], { title: 'Fake browser bill' });
    check(pdf.mode === 'vector' && pdf.blob.type === 'application/pdf' && pdf.blob.size > 1000, 'vector export');
    const pngs = await exportPng([sheet, sheet], 2.5);
    check(pngs.length === 2 && pngs.every(b => b.type === 'image/png'), 'one PNG per page');
    const bitmap = await createImageBitmap(pngs[0]);
    check(bitmap.width === 1985 && bitmap.height === 2808, 'PNG dimensions'); bitmap.close();
    const fixture = document.createElement('article'); fixture.className = 'bill-sheet';
    fixture.style.cssText = 'display:block;padding:0';
    fixture.innerHTML = '<div style="position:absolute;left:30px;top:40px;translate:15px 20px;scale:2;transform-origin:top left"><div style="scale:1.5;transform-origin:top left;font-size:12px;border-bottom:1px solid #141414;background:#fff">A  B</div></div>'
      + '<div style="position:absolute;top:150px;width:75px;font-size:16px">Hello world Hello world</div>'
      + '<div style="position:absolute;top:300px;white-space:pre"> A  B\n C </div>'
      + '<div data-gone style="visibility:visible">HIDDEN_GONE</div><div style="display:none">HIDDEN_DISPLAY</div><div style="visibility:hidden">HIDDEN_VISIBILITY</div><span class="pg">1/2</span>';
    document.body.append(fixture);
    const captured = billDisplayList(fixture), texts = captured.items.filter(i => i.t === 'text');
    const scaled = texts.find(i => i.text === 'A B');
    check(scaled?.size === 36 && Math.abs(scaled.x - 45) < 1, 'nested scale/translate and collapsed spaces: ' + JSON.stringify(scaled));
    check(captured.items.some(i => i.t === 'rect' && i.h === 3), 'scaled border');
    check(texts.filter(i => i.text === 'Hello' || i.text === 'world').length === 4, 'wrapped line fragments: ' + JSON.stringify(texts));
    check(texts.some(i => i.text === ' A  B') && texts.some(i => i.text === ' C '), 'pre preserves spaces and lines');
    check(texts.some(i => i.text === '1/2'), 'page numbers kept');
    check(!texts.some(i => i.text.includes('HIDDEN')), 'hidden blocks skipped');
    // A fresh frame gets its own module cache. Fail only WOFF fetches; CSS WOFF2 remains loaded.
    const frame = document.createElement('iframe'); document.body.append(frame);
    const result = await new Promise((resolve, reject) => {
      const handler = event => { if (event.source !== frame.contentWindow) return; window.removeEventListener('message', handler); event.data.error ? reject(Error(event.data.error)) : resolve(event.data); };
      window.addEventListener('message', handler);
      frame.srcdoc = `<script type="module">try {
        const original = window.fetch; window.fetch = (url, ...args) => String(url).endsWith('.woff') ? Promise.reject(Error('test font unavailable')) : original(url, ...args);
        const {exportPdf} = await import('/js/billexport.js');
        const list = ${JSON.stringify({ w: 794, h: 1123, bg: '#f6f4ef', items: [{ t: 'text', text: 'Fallback ก', family: 'IBM Plex Sans Thai', size: 20, weight: 400, color: '#141414', x: 50, y: 100, ls: 0, tnum: false }] })};
        const result = await exportPdf([list]); parent.postMessage({mode:result.mode, size:result.blob.size}, '*');
      } catch(e) { parent.postMessage({error:String(e.stack)}, '*'); }<\/script>`;
    });
    check(result.mode === 'image' && result.size > 1000, 'JPEG PDF fallback');
    return { textFragments: list.items.filter(i => i.t === 'text').length, vectorBytes: pdf.blob.size, pngPages: pngs.length, fallbackBytes: result.size };
  };
  const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/bill.css"><div id="host" class="bill-host"></div><pre id="result"></pre><script type="module">let result; try { result = {ok:true,...await (${browserCheck.toString()})(${JSON.stringify(model())})}; } catch(e) {result = {error:String(e.stack)};} document.getElementById('result').textContent = btoa(unescape(encodeURIComponent(JSON.stringify(result)))); await fetch('/result', {method:'POST',body:JSON.stringify(result)});</script>`;
  const root = new URL('../', import.meta.url);
  let deliver;
  const delivered = new Promise(resolve => { deliver = resolve; });
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/result' && req.method === 'POST') {
        let data = ''; for await (const chunk of req) data += chunk;
        deliver(JSON.parse(data)); res.end('ok'); return;
      }
      if (path === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); return; }
      if (!/^\/(js|assets|css)\//.test(path) || path.includes('..')) { res.writeHead(404).end(); return; }
      res.setHeader('Content-Type', /\.m?js$/.test(path) ? 'text/javascript' : path.endsWith('.wasm') ? 'application/wasm' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream');
      res.end(await readFile(new URL(path.slice(1), root)));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = browser === 'external' ? null : await mkdtemp(join(tmpdir(), 'bimeyar-export-test-'));
  try {
    if (browser === 'external') {
      console.log(`BROWSER TEST URL: http://127.0.0.1:${server.address().port}/`);
      let timer;
      try {
        const result = await Promise.race([delivered, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('External browser timed out')), 60000); })]);
        assert.ok(result.ok, result.error); console.log('Browser export:', result);
      } finally { clearTimeout(timer); }
      return;
    }
    const output = await new Promise((resolve, reject) => {
      const child = spawn(browser, ['--headless', '--disable-gpu', '--in-process-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-extensions', `--user-data-dir=${profile}`, '--dump-dom', '--virtual-time-budget=15000', `http://127.0.0.1:${server.address().port}/`], { windowsHide: true });
      let stdout = '', stderr = '';
      const timer = setTimeout(() => { child.kill(); reject(Error('Chromium test timed out')); }, 45000);
      child.stdout.on('data', b => { stdout += b; }); child.stderr.on('data', b => { stderr += b; });
      child.on('error', e => { clearTimeout(timer); reject(e); });
      child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(stdout) : reject(Error(`Chromium exit ${code}: ${stderr.slice(-1000)}`)); });
    });
    const encoded = output.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
    assert.ok(encoded, `No browser result: ${output.slice(-1500)}`);
    const result = JSON.parse(Buffer.from(encoded, 'base64').toString());
    assert.ok(result.ok, result.error); console.log('Browser export:', result);
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    // Only remove the unique temporary profile created above, never a user browser profile.
    if (profile) {
      const target = resolve(profile), temp = resolve(tmpdir()) + sep;
      assert.ok(target.startsWith(temp) && target.slice(temp.length).startsWith('bimeyar-export-test-'));
      await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
});
else console.log('SKIP optional Chromium integration (set BILL_EXPORT_BROWSER to its executable or external).');

console.log(`\nbillexport: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
