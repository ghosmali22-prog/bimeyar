// v5.8 "Download as…" backend (convertFile): temporary copy only in root/_app/tmp, original never changed,
// copy moved to the trash at once, nothing else ever trashed. Synthetic data only. Run: node tests/convert-backend.test.mjs
import assert from 'node:assert/strict';
import { loadBackend, FOLDER } from './fake-drive.mjs';

let checks = 0;
const ok = (v, m) => { assert.ok(v, m); checks++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const throws = (fn, code, m) => { let e; try { fn(); } catch (x) { e = x; } eq(e && e.code, code, m); };

const fetched = [];
let status = 200, outBytes = [80, 75, 3, 4];
globalThis.ScriptApp = { getOAuthToken: () => 'TOKEN' };
globalThis.UrlFetchApp = { fetch: (url, o) => { fetched.push({ url, o }); return { getResponseCode: () => status, getBlob: () => ({ getBytes: () => outBytes }) }; } };

const { B, Drive, root, cache } = loadBackend('ACTIONS');
const user = { email: 'staff@example.com', name: 'TEST' };
const run = (a, req = {}, role = 'admin') => B.ACTIONS[a].run(req, user, role);
eq(B.ACTIONS.convertFile.need, 'viewer', 'every signed-in role may convert (download only)');

const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST' } });
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-9999', policyStart: '2026-12-01' } });
const up = (name, mime, size = 1000) => { const f = run('upload', { data: 'VEVTVA==', meta: { name, customerId: c.id, vehicleId: v.id, slot: '1' } }); Object.assign(Drive.files[f.id], { mimeType: mime, size: String(size) }); return f; };
const DOCXM = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const word = up('99-9999 - TEST - word.docx', DOCXM), pdf = up('99-9999 - TEST - policy.pdf', 'application/pdf'), img = up('photo.jpg', 'image/jpeg');
const snap = id => JSON.stringify(Drive.files[id]);
const before = { word: snap(word.id), pdf: snap(pdf.id) };
const tmpFiles = () => Object.values(Drive.files).filter(f => (f.appProperties || {}).bimeyar === 'tmp' && f.mimeType !== FOLDER);

/* Word -> PDF */
{
  const r = run('convertFile', { id: word.id, to: 'pdf' }, 'viewer');
  eq([r.mime, r.data], ['application/pdf', Buffer.from(outBytes).toString('base64')], 'PDF returned as base64');
  eq(Drive.lastCopy.res.mimeType, 'application/vnd.google-apps.document', 'copied as a Google Doc');
  eq(Drive.lastCopy.opt.ocrLanguage, undefined, 'no OCR for Word');
  ok(/\/export\?mimeType=application%2Fpdf$/.test(fetched.at(-1).url) && fetched.at(-1).o.headers.Authorization === 'Bearer TOKEN', 'exported as PDF');
  const tmp = tmpFiles();
  eq(tmp.length, 1, 'one temporary copy');
  eq(tmp[0].trashed, true, 'temporary copy moved to the trash at once');
  const dir = Drive.files[tmp[0].parents[0]], app = Drive.files[dir.parents[0]];
  eq([dir.appProperties.bimeyar, dir.name, app.appProperties.bimeyar, app.parents[0]], ['tmp', 'tmp', 'app', root], 'copy lives in root/_app/tmp only');
  ok(!dir.trashed && !app.trashed, 'tmp and _app folders stay');
}
/* PDF -> editable Word with Thai OCR */
{
  const r = run('convertFile', { id: pdf.id, to: 'docx' }, 'viewer');
  eq(r.mime, DOCXM, 'docx returned');
  eq(Drive.lastCopy.opt.ocrLanguage, 'th', 'Thai OCR');
  ok(/mimeType=application%2Fvnd\.openxmlformats/.test(fetched.at(-1).url), 'exported as docx');
  eq(tmpFiles().every(f => f.trashed), true, 'every temporary copy in the trash');
}
/* originals never change; nothing but tmp copies is ever trashed */
eq([snap(word.id), snap(pdf.id)], [before.word, before.pdf], 'originals unchanged');
eq(Object.values(Drive.files).filter(f => f.trashed).every(f => (f.appProperties || {}).bimeyar === 'tmp' && f.appProperties.conv === '1'), true, 'only tmp copies trashed');

/* refusals */
throws(() => run('convertFile', { id: img.id, to: 'pdf' }), 'bad_request', 'image -> pdf is done in the browser');
throws(() => run('convertFile', { id: word.id, to: 'docx' }), 'bad_request', 'Word -> Word refused');
throws(() => run('convertFile', { id: pdf.id, to: 'exe' }), 'bad_request', 'unknown format refused');
throws(() => run('convertFile', { id: root, to: 'pdf' }), 'not_found', 'a folder / non-item refused');
{
  const big = up('big.docx', DOCXM, 20 * 1048576 + 1);
  throws(() => run('convertFile', { id: big.id, to: 'pdf' }), 'too_big', 'over 20 MB refused');
  const outside = Drive.Files.create({ name: 'x.docx', mimeType: DOCXM, parents: [root], appProperties: { bimeyar: 'item' } });
  throws(() => run('convertFile', { id: outside.id, to: 'pdf' }), 'not_found', 'file outside a customer folder refused');
  const gone = up('gone.docx', DOCXM);
  run('deleteFile', { id: gone.id });
  throws(() => run('convertFile', { id: gone.id, to: 'pdf' }), 'deleted', 'soft-deleted file refused');
}
/* a failed export still trashes the copy */
{
  status = 500;
  const n = tmpFiles().length;
  throws(() => run('convertFile', { id: word.id, to: 'pdf' }), 'convert_failed', 'export failure reported');
  eq([tmpFiles().length, tmpFiles().every(f => f.trashed)], [n + 1, true], 'copy trashed after a failure');
  status = 200;
}
/* convTrash never touches anything that is not a tmp copy directly in the tmp folder */
{
  const dir = tmpFiles()[0].parents[0];
  const stray = Drive.Files.create({ name: 'stray', mimeType: 'application/pdf', parents: [dir], appProperties: { bimeyar: 'item' } });
  const elsewhere = Drive.Files.create({ name: 'tmp-elsewhere', mimeType: 'application/pdf', parents: [root], appProperties: { bimeyar: 'tmp', conv: '1' } });
  const noConv = Drive.Files.create({ name: 'tmp-noconv', mimeType: 'application/pdf', parents: [dir], appProperties: { bimeyar: 'tmp' } });
  const B2 = loadBackend('convTrash').B;   // the helper alone, on its own fake Drive, to call it directly
  ok(typeof B2.convTrash === 'function', 'helper exists');
  // run the sweep through a conversion with old leftovers
  Object.assign(Drive.files[stray.id], { createdTime: '2000-01-01T00:00:00Z' });
  Object.assign(Drive.files[elsewhere.id], { createdTime: '2000-01-01T00:00:00Z' });
  Object.assign(Drive.files[noConv.id], { createdTime: '2000-01-01T00:00:00Z' });
  const left = Drive.Files.create({ name: 'tmp-old', mimeType: 'application/vnd.google-apps.document', parents: [dir], appProperties: { bimeyar: 'tmp', conv: '1' } });
  Object.assign(Drive.files[left.id], { createdTime: '2000-01-01T00:00:00Z' });
  run('convertFile', { id: word.id, to: 'pdf' });
  eq(Drive.files[left.id].trashed, true, 'old leftover copy swept');
  eq([Drive.files[stray.id].trashed, Drive.files[elsewhere.id].trashed, Drive.files[noConv.id].trashed], [undefined, undefined, undefined], 'nothing else trashed');
}
/* rate limit: 30 per hour per person */
{
  Object.keys(cache).filter(k => k.startsWith('cv_')).forEach(k => { cache[k] = '30'; });
  throws(() => run('convertFile', { id: word.id, to: 'pdf' }), 'busy', 'rate limited');
}
eq(run('me', {}, 'viewer').conv, 1, 'me tells the app that convertFile exists');
console.log(`convert-backend: ${checks} checks passed`);
