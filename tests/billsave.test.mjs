// Synthetic customer and policy data only. Run: node tests/billsave.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { billTotals, toSatang, stampOf, vatOf, whtOf } from '../js/bill.js';
import { loadBackend, FOLDER } from './fake-drive.mjs';

let checks = 0;
const eq = (a, b, message = '') => { assert.deepEqual(a, b, message); checks++; };
const throws = (fn, code = 'bad_request') => { assert.throws(fn, e => e.code === code); checks++; };
const rejects = async (promise, code = 'bad_request') => { await assert.rejects(promise, e => e.code === code); checks++; };
const env = loadBackend('ACTIONS, blTotals, blToSatang, blStampOf, blVatOf, blWhtOf, blSum, blHalfUp, billClean, billSummary, billBaht, billPdfBytes, assertCustomer, assertFile, DriveApp, LockService, doPost, testAuth: email => { verify = () => ({ email }); json = x => x; }');
const { B, Drive, props, root, logs, cache } = env;
const user = { email: 'owner@example.com' };
const run = (action, req = {}) => B.ACTIONS[action].run(req, user);
const customer = run('saveCustomer', { customer: { name: 'บริษัท ทดสอบ จำกัด' } });
const other = run('saveCustomer', { customer: { name: 'บริษัท ทดสอบ จำกัด' } });
const vehicle = (cid, ym) => run('saveVehicle', { vehicle: { customerId: cid, plate: '99-0001', ym } });
const first = vehicle(customer.id, '2026-10'), second = vehicle(customer.id, '2026-11'), third = vehicle(customer.id, '2026-12');
const foreign = vehicle(other.id, '2026-11');
const inputs = [{ net: '84038.40', stamp: '337', vat: '5906.28', total: '90281.68', wht: '843.75' },
  { net: '41434.06', final: '42000' }, { net: '9378.22' }];
const bill = { customerId: customer.id, company: true, issue: '2026-11-30', due: '2026-12-30', vatRate: 7,
  cust: { name: 'บริษัท ทดสอบ จำกัด', address: 'Test address' }, rows: inputs.map((r, i) => ({ ...r, plate: '99-0001', vehicleId: [first, second, third][i].id })),
  n: 3, inst: [{ due: '2026-12-01', pay: '41478' }, { due: '2026-12-31', pay: '49970.56' }, { due: '2027-01-30', pay: '49970.57' }],
  bank: { id: 'fake', label: 'Fake bank', no: '000-0-00000-0' } };
const pdf = Buffer.from('%PDF-1.7\nSynthetic test PDF\n%%EOF').toString('base64');
let serial = 0;
const save = (extra = {}) => run('billSave', { reqId: 'request_' + (++serial), bill, view: 'main', name: 'test', pdf, ...extra });
const recordFiles = () => Object.values(Drive.files).filter(f => f.appProperties.bimeyar === 'bill' && !f.trashed);
const pdfFiles = () => Object.values(Drive.files).filter(f => f.appProperties.kind === 'bill' && !f.trashed && f.appProperties.del !== '1');
const shortcuts = () => Object.values(Drive.files).filter(f => f.appProperties.bimeyar === 'billsc' && !f.trashed);

// Four isolated regressions for the billSave review findings.
function billFixture() {
  const e = loadBackend('ACTIONS, PropertiesService, LockService, billPdfFile');
  const act = (action, req) => e.B.ACTIONS[action].run(req, user);
  const cid = act('saveCustomer', { customer: { name: 'Regression customer' } }).id;
  const vehicles = ['2026-10', '2026-11', '2026-12'].map(ym => act('saveVehicle', { vehicle: { customerId: cid, plate: 'TEST', ym } }));
  const input = { ...bill, customerId: cid, rows: vehicles.map(v => ({ net: '100', vehicleId: v.id })) };
  return { ...e, cid, vehicles, save: extra => act('billSave', { reqId: 'regression_request', bill: input, view: 'main', name: 'regression', pdf, ...extra }),
    records: () => Object.values(e.Drive.files).filter(f => f.appProperties.bimeyar === 'bill'),
    pdfs: () => Object.values(e.Drive.files).filter(f => f.appProperties.kind === 'bill' && !f.trashed) };
}
const regressionFailures = [];
for (const [name, test] of [
  ['persisted request id survives cache loss and rejects trashed retries', () => {
    const e = billFixture();
    let held = false;
    e.B.LockService.getScriptLock = () => ({ waitLock() { held = true; }, releaseLock() { held = false; } });
    const list = e.Drive.Files.list;
    e.Drive.Files.list = opts => {
      if (opts.q.includes("key='brq'")) { assert.ok(held, 'request lookup owns lock'); assert.ok(!opts.q.includes('trashed=false')); }
      return list(opts);
    };
    const first = e.save({ pdf: '' });
    eq(e.Drive.files[first.id].appProperties.brq, 'regression_request');
    delete e.cache.blq_regression_request;
    const before = e.props.BL_SEQ, retry = e.save({ pdf: '' });
    eq([retry.id, retry.no, e.props.BL_SEQ, e.records().length], [first.id, first.no, before, 1]);
    e.Drive.files[first.id].trashed = true;
    delete e.cache.blq_regression_request;
    throws(() => e.save({ pdf: '' }), 'not_found');
    eq([e.props.BL_SEQ, e.records().length], [before, 1]);
  }],
  ['sequence is persisted only after record creation in both series', () => {
    for (const testSeries of [false, true]) {
      const e = billFixture(), key = testSeries ? 'BL_TEST_SEQ' : 'BL_SEQ', prefix = testSeries ? 'TEST-BL-' : 'BL-';
      if (testSeries) e.props.BL_TEST_CID = e.cid;
      let held = false;
      e.B.LockService.getScriptLock = () => ({ waitLock() { held = true; }, releaseLock() { held = false; } });
      const create = e.Drive.Files.create;
      e.Drive.Files.create = (meta, ...args) => {
        if (meta.appProperties?.bimeyar === 'bill') { assert.ok(held); throw new Error('create failed'); }
        return create(meta, ...args);
      };
      assert.throws(() => e.save({ pdf: '' }), /create failed/); checks++;
      eq([e.props[key], e.records().length], [undefined, 0]);
      e.Drive.Files.create = create;
      const getProps = e.B.PropertiesService.getScriptProperties;
      e.B.PropertiesService.getScriptProperties = () => ({ ...getProps(), setProperty(k, v) {
        if (k === key) { assert.ok(held); eq(e.records().length, 1); throw new Error('counter failed'); }
        return getProps().setProperty(k, v);
      } });
      assert.throws(() => e.save({ pdf: '' }), /counter failed/); checks++;
      e.B.PropertiesService.getScriptProperties = getProps;
      eq(e.props[key], undefined);
      const record = e.records()[0];
      eq(record.appProperties.blNo, prefix + '2569-0001');
      delete e.cache.blq_regression_request;
      eq(e.save({ pdf: '' }).id, record.id);
      e.Drive.files[record.id].trashed = true;
      eq(e.save({ reqId: 'another_request', pdf: '' }).no, prefix + '2569-0002');
      eq(JSON.parse(e.props[key]), { 2569: 2 });
    }
  }],
  ['PDF read failures propagate without creating a replacement', () => {
    const e = billFixture(), first = e.save(), get = e.Drive.Files.get;
    for (const error of [new Error('403 forbidden'), new Error('429 quota exceeded'), new Error('503 unavailable')]) {
      e.Drive.Files.get = (id, opts) => {
        if (id === first.pdfId) { assert.ok(opts.fields.endsWith(',trashed')); throw error; }
        return get(id, opts);
      };
      assert.throws(() => e.save({ id: first.id }), actual => actual === error); checks++;
      eq(e.pdfs().length, 1);
    }
    for (const error of [new Error('404'), new Error('File not found: missing'), Object.assign(new Error('missing'), { code: 404 })]) {
      e.Drive.Files.get = () => { throw error; };
      eq(e.B.billPdfFile('missing', first.id, first.no, e.cid), null);
    }
    e.Drive.Files.get = get;
    e.Drive.files[first.pdfId].appProperties.blid = 'unrelated';
    eq(e.B.billPdfFile(first.pdfId, first.id, first.no, e.cid), null);
    e.Drive.files[first.pdfId].appProperties.blid = first.id;
    eq(e.B.billPdfFile(first.pdfId, first.id, first.no, 'another_customer'), null);
  }],
  ['trashed PDFs recover in place and replacement shortcuts track their PDF', () => {
    const e = billFixture(), first = e.save();
    const sc = () => Object.values(e.Drive.files).filter(f => f.appProperties.bimeyar === 'billsc' && !f.trashed);
    eq(sc().every(f => f.appProperties.pid === first.pdfId), true);
    const oldShortcuts = structuredClone(sc());
    e.Drive.files[first.pdfId].trashed = true;
    eq(e.B.billPdfFile(first.pdfId, first.id, first.no, e.cid), null);
    eq(e.save({ id: first.id }).pdfId, first.pdfId);
    eq([e.Drive.files[first.pdfId].trashed, e.pdfs().length], [false, 1]);
    eq(sc(), oldShortcuts);
    // A missing stored ID still discovers the matching trashed PDF by tags.
    const record = JSON.parse(Buffer.from(e.Drive.blobs[first.id]).toString());
    record.pdf.main = 'deleted_id';
    e.Drive.blobs[first.id] = [...Buffer.from(JSON.stringify(record))];
    e.Drive.files[first.pdfId].trashed = true;
    eq(e.save({ id: first.id }).pdfId, first.pdfId);
    eq(e.pdfs().length, 1);
    // Legacy shortcuts remain sufficient; stale pid shortcuts need a new target.
    delete e.Drive.files[oldShortcuts[0].id].appProperties.pid;
    const legacy = structuredClone(sc());
    delete e.Drive.files[first.pdfId];
    const replacement = e.save({ id: first.id });
    eq(replacement.pdfId !== first.pdfId, true);
    eq(sc().length, 3);
    eq(sc().filter(f => f.appProperties.pid === replacement.pdfId).length, 1);
    eq(legacy.map(f => e.Drive.files[f.id]), legacy);
    eq(e.save({ id: first.id }).pdfId, replacement.pdfId);
    eq(sc().length, 3);
    eq(e.pdfs().length, 1);
    // Older saves may have left a trashed original alongside a live replacement.
    const current = e.Drive.files[replacement.pdfId];
    current.trashed = true;
    const live = e.Drive.Files.create({ name: current.name, mimeType: current.mimeType, parents: current.parents,
      appProperties: current.appProperties });
    eq(e.save({ id: first.id }).pdfId, live.id);
    eq(current.trashed, true);
    eq(e.pdfs().length, 1);
  }],
]) {
  try { test(); } catch (error) { regressionFailures.push(new Error(name, { cause: error })); }
}
if (regressionFailures.length) throw new AggregateError(regressionFailures, 'billSave review regressions');

// Read paths never create the settings/records folder, even without a cached root.
const cold = loadBackend(); delete cold.props.ROOT_ID;
eq(cold.B.ACTIONS.billList.run({}), { bills: [] });
eq(Object.keys(cold.Drive.files).length, 1);
eq(run('billList'), { bills: [] });
eq(recordFiles().length, 0);
props.INV_SEQ = '{"2026":91}'; props.PRB_SEQ = '{"2026":17}';
let held = false, mutations = 0;
B.LockService.getScriptLock = () => ({ waitLock() { assert.equal(held, false, 'no nested lock'); held = true; }, releaseLock() { held = false; } });
const create = Drive.Files.create, update = Drive.Files.update;
Drive.Files.create = (...args) => { assert.ok(held, 'creation owns lock'); mutations++; return create(...args); };
Drive.Files.update = (...args) => { assert.ok(held, 'write owns lock'); mutations++; return update(...args); };
const a = save({ reqId: 'stable_request' });
eq(a.no, 'BL-2569-0001');
eq(a.summary.payable, 14141913);
eq(a.summary.dues, bill.inst.map(r => r.due));
eq(a.summary.status, 'unpaid');
eq(cache.blq_stable_request, a.id);
const rec = run('billGet', { id: a.id }).bill;
eq(rec.t, { net: 13485068, stamp: 54100, vat: 947742, total: 14486910, wht: 135391, payable: 14141913 });
eq(rec.bank.no, '000-0-00000-0');
eq(rec.prb, false);
eq(rec.v, 2);
const dir = Object.values(Drive.files).find(f => f.appProperties.bimeyar === 'bills');
eq(Drive.files[a.id].parents, [dir.id]);
eq(Drive.files[a.id].name, 'bill_BL-2569-0001.json');
eq(Drive.files[dir.parents[0]].parents, [root]);
eq(Drive.files[a.pdfId].parents, [first.folders['4']]);
eq(Drive.files[a.pdfId].name, 'test.pdf');
eq(Drive.files[a.pdfId].description, 'Bill BL-2569-0001');
eq(Drive.files[a.pdfId].appProperties, { bimeyar: 'item', kind: 'bill', type: 'payment', invNo: a.no, blid: a.id, status: 'unpaid', total: '141419.13', by: user.email, at: rec.updatedAt, expiry: '' });
eq(shortcuts().map(f => f.parents[0]).sort(), [second.folders['4'], third.folders['4']].sort());
eq(shortcuts().every(f => f.shortcutDetails.targetId === a.pdfId && f.name === 'test.pdf'), true);
const retry = save({ reqId: 'stable_request' });
eq([retry.id, retry.no, retry.pdfId], [a.id, a.no, a.pdfId]);
for (let i = 0; i < 10; i++) {
  const out = save({ id: a.id, name: 'must-not-rename.pdf', bill: { ...bill, issue: '2027-01-01', no: 'forged', createdBy: 'forged' } });
  eq([out.no, out.pdfId], [a.no, a.pdfId]);
}
eq(pdfFiles().length, 1);
eq(Drive.revisions[a.pdfId], 11);
eq(Drive.files[a.pdfId].name, 'test.pdf');
eq(Drive.files[a.pdfId].parents, [first.folders['4']]);
eq(shortcuts().length, 2);
eq(run('billGet', { id: a.id }).bill.createdAt, rec.createdAt);
eq(run('billGet', { id: a.id }).bill.createdBy, rec.createdBy);
const part = save({ id: a.id, view: '2', name: 'part.pdf' });
eq(Drive.files[part.pdfId].appProperties.invNo, a.no + '-2');
eq(shortcuts().length, 2);
eq(run('billGet', { id: a.id }).bill.pdf, { main: a.pdfId, '2': part.pdfId });
const secondBill = save({ pdf: '' });
eq(secondBill.no, 'BL-2569-0002');
eq(secondBill.pdfId, '');
eq(pdfFiles().length, 2);
eq(save({ pdf: '', bill: { ...bill, issue: '2027-01-01' } }).no, 'BL-2570-0001');
props.BL_SEQ = JSON.stringify({ 2569: 0 });
eq(save({ pdf: '' }).no, 'BL-2569-0003', 'skip existing numbers after counter loss');
props.BL_SEQ = JSON.stringify({ 2569: 9999 });
eq(save({ pdf: '' }).no, 'BL-2569-10000', 'sequence does not wrap');
eq([props.INV_SEQ, props.PRB_SEQ], ['{"2026":91}', '{"2026":17}']);
const unchanged = structuredClone(Drive.blobs[a.pdfId]);
save({ id: a.id, pdf: '', bill: { ...bill, cust: { name: bill.cust.name, address: 'Updated' } } });
eq(Drive.blobs[a.pdfId], unchanged, 'record-only save leaves PDF content');
eq(Drive.revisions[a.pdfId], 11);

// List reads only summaries, not record blobs, and sorts/caps before returning.
const getBlob = B.DriveApp.getFileById;
B.DriveApp.getFileById = () => { throw new Error('list must not read content'); };
const listed = run('billList', { cid: customer.id }).bills;
eq(listed.length, 5);
eq(listed.at(-1).id, a.id);
eq(Object.hasOwn(listed[0], 'bank'), false);
eq(run('billList', { cid: other.id }), { bills: [] });
B.DriveApp.getFileById = getBlob;
eq(run('billGet', { id: a.id }).bill.cust.address, 'Updated');

// Status only changes tags and the record; dates merge and may be cleared.
for (const [paid, status] of [[{ '1': '2026-12-01' }, 'partial'], [{ '2': '2026-12-31', '3': '2027-01-30' }, 'paid'],
  [{ '2': '', '3': '' }, 'partial'], [{ main: '2026-12-01' }, 'paid'], [{ main: '', '1': '' }, 'unpaid']]) {
  const result = run('billStatus', { id: a.id, paid });
  eq(result.status, status);
  eq([a.id, a.pdfId, part.pdfId].map(id => Drive.files[id].appProperties.status), [status, status, status]);
  eq(Drive.blobs[a.pdfId], unchanged);
  eq(Drive.revisions[a.pdfId], 11);
}
for (const paid of [null, [], { '7': '' }, { main: '2026-02-30' }, { main: true }]) throws(() => run('billStatus', { id: a.id, paid }));
for (const extra of [{ reqId: '' }, { reqId: 'short' }, { reqId: 'invalid request' }, { view: '7' }, { view: '' }, { pdf: 'eA==' }, { pdf: '%%%%' }, { pdf: null },
  { bill: { ...bill, cust: { name: '' } } }, { bill: { ...bill, rows: [] } }, { bill: { ...bill, rows: [{ net: '-1' }] } },
  { bill: { ...bill, n: 7 } }, { bill: { ...bill, vatRate: 31 } }, { bill: { ...bill, rows: [{ vehicleId: foreign.id }] } },
  { bill: { ...bill, rows: [{ vehicleId: 'missing_vehicle_id' }] } }, { id: a.id, bill: { ...bill, customerId: other.id } }]) {
  const count = mutations;
  throws(() => save(extra));
  eq(mutations, count, 'invalid request has no Drive writes');
}
throws(() => B.billPdfBytes(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(8 * 1048576)]).toString('base64')));
eq(B.billPdfBytes(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(8 * 1048576 - 5)]).toString('base64')).length, 8 * 1048576);
eq(B.billBaht(Number.MAX_SAFE_INTEGER), '90071992547409.91');
eq(B.billBaht(-1), '-0.01');

// Generic file tools cannot consume records/shortcuts, and preserve bill PDF metadata.
Drive.Files.create = create; Drive.Files.update = update;
for (const id of [a.id, shortcuts()[0].id]) {
  throws(() => B.assertCustomer(id), 'not_found');
  throws(() => B.assertFile(id), 'not_found');
}
throws(() => run('updateInvoice', { id: a.pdfId }), 'not_found');
const updatedFile = run('updateFile', { file: { id: a.pdfId, name: 'changed', note: 'never write this', ptype: 'motor' } });
eq(Drive.files[a.pdfId].description, 'Bill ' + a.no);
eq(Drive.files[a.pdfId].name, 'test.pdf');
eq([updatedFile.invoice, updatedFile.bill, updatedFile.note], ['', a.no, '']);
throws(() => run('moveFile', { id: a.pdfId, cslot: 'id' }));
throws(() => run('upload', { meta: { customerId: customer.id, kind: 'bill', cslot: 'id' }, data: pdf }));
eq(run('renameFiles', { batch: 'billprotect', items: [{ id: a.pdfId, name: 'changed.pdf' }] }).rows[0].status, 'invoice');
eq(run('restorePlan').some(f => f.id === a.pdfId), false);
const foreignRecord = Drive.Files.create({ name: 'foreign.json', mimeType: 'application/json', appProperties: { ...Drive.files[a.id].appProperties }, parents: [root] });
throws(() => run('billGet', { id: foreignRecord.id }), 'not_found');
throws(() => save({ id: foreignRecord.id }), 'not_found');
Drive.files[foreignRecord.id].trashed = true;

// Permission checks through the normal doPost dispatcher.
props.ACL = JSON.stringify({ 'viewer@example.com': 'viewer', 'editor@example.com': 'editor' });
const post = (email, action, req) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
for (const action of ['billSave', 'billStatus', 'blSeqReset']) eq(post('viewer@example.com', action, {}).error, 'role');
for (const action of ['billList', 'billGet']) eq(post('viewer@example.com', action, { id: a.id }).ok, true);
eq(post('editor@example.com', 'blSeqReset', {}).error, 'role');
eq(post('editor@example.com', 'billStatus', { id: a.id, paid: {} }).ok, true);

// Soft-deleted PDFs stay deleted; exports make a new PDF without overwriting the old one.
run('deleteFile', { id: a.pdfId });
eq(run('billGet', { id: a.id }).bill.no, a.no);
const replacement = save({ id: a.id });
eq(replacement.pdfId !== a.pdfId, true);
eq(Drive.files[a.pdfId].appProperties.del, '1');
eq(shortcuts().length, 4, 'new PDF gets new shortcuts; old ones are preserved');
delete Drive.files[replacement.pdfId];
const missingReplacement = save({ id: a.id });
eq(missingReplacement.pdfId !== replacement.pdfId, true);
eq(shortcuts().length, 6, 'permanent deletion requires shortcuts to the replacement PDF');
Drive.files[missingReplacement.pdfId].appProperties.blid = secondBill.id;
const badReplacement = save({ id: a.id });
eq(badReplacement.pdfId !== missingReplacement.pdfId, true);
eq(Drive.files[missingReplacement.pdfId].appProperties.blid, secondBill.id, 'foreign PDF untouched');
const noVehicle = save({ bill: { ...bill, rows: [{ net: '100', vehicleId: 'L:' + customer.id }], n: 1 }, name: 'fallback.PDF' });
eq(Drive.files[Drive.files[noVehicle.pdfId].parents[0]].appProperties.slot, 'pay');
eq(Drive.files[noVehicle.pdfId].name, 'fallback.PDF');
eq(noVehicle.summary.dues, [bill.due]);

// Failure after PDF creation is recoverable without an extra number or PDF.
const originalUpdate = Drive.Files.update;
let failOnce = true;
Drive.Files.update = (meta, id, blob, opt) => {
  if (failOnce && Drive.files[id]?.appProperties.bimeyar === 'bill' && blob) { failOnce = false; throw new Error('synthetic failure'); }
  return originalUpdate(meta, id, blob, opt);
};
assert.throws(() => save({ reqId: 'interrupted_request' })); checks++;
const failedId = cache.blq_interrupted_request, failedNo = Drive.files[failedId].appProperties.blNo;
const recovered = save({ reqId: 'interrupted_request' });
eq([recovered.id, recovered.no], [failedId, failedNo]);
eq(pdfFiles().filter(f => f.appProperties.blid === failedId).length, 1);
Drive.Files.update = originalUpdate;
// The same recovery also works when an old, trashed PDF ID is still stored.
run('deleteFile', { id: recovered.pdfId });
failOnce = true;
Drive.Files.update = (meta, id, blob, opt) => {
  if (failOnce && id === recovered.id && blob) { failOnce = false; throw new Error('synthetic failure'); }
  return originalUpdate(meta, id, blob, opt);
};
assert.throws(() => save({ id: recovered.id })); checks++;
const replacementOrphan = pdfFiles().find(f => f.appProperties.blid === recovered.id);
eq(save({ id: recovered.id }).pdfId, replacementOrphan.id);
eq(pdfFiles().filter(f => f.appProperties.blid === recovered.id).length, 1);
Drive.Files.update = originalUpdate;
throws(() => run('blSeqReset'));
for (const f of recordFiles()) Drive.files[f.id].trashed = true;
throws(() => run('blSeqReset'), 'bad_request');                       // trashed BL bills still block the reset (they could be restored)
throws(() => run('billGet', { id: a.id }), 'not_found');
// a trashed number is never given again, even when BL_SEQ is behind
{ const all = Object.values(Drive.files).filter(f => f.appProperties.bimeyar === 'bill').map(f => f.appProperties.blNo);
  props.BL_SEQ = JSON.stringify({ 2569: 0 });
  const fresh = run('billSave', { reqId: 'trash-reuse-01', bill, view: 'main', name: '', pdf: '' });
  eq(all.includes(fresh.no), false, 'trashed numbers are skipped'); Drive.files[fresh.id].trashed = true; }
// test series: the test customer gets TEST-BL-… from its own counter; the real BL_SEQ never moves
{ const before = props.BL_SEQ;
  props.BL_TEST_CID = bill.customerId;
  const t1 = run('billSave', { reqId: 'test-series-01', bill, view: 'main', name: '', pdf: '' });
  const t2 = run('billSave', { reqId: 'test-series-02', bill, view: 'main', name: '', pdf: '' });
  eq([t1.no, t2.no], ['TEST-BL-2569-0001', 'TEST-BL-2569-0002'], 'test numbers');
  eq(props.BL_SEQ, before, 'real counter untouched by tests');
  delete props.BL_TEST_CID; }
// only TEST bills (live or trashed) -> the reset is allowed
for (const f of Object.values(Drive.files)) if (/^BL-/.test(f.appProperties.blNo || '')) delete Drive.files[f.id];   // simulate "never existed" (the app itself never deletes)
eq(run('blSeqReset'), { ok: true }, 'reset allowed when only TEST bills exist');
eq(props.BL_SEQ, undefined);
eq(logs, [], 'no customer data logged');

const many = loadBackend(), manyDir = many.Drive.Files.create({ name: 'bills', mimeType: FOLDER,
  parents: [many.Drive.Files.create({ name: '_app', mimeType: FOLDER, parents: [many.root], appProperties: { bimeyar: 'app' } }).id], appProperties: { bimeyar: 'bills' } }).id;
const manyCustomer = many.B.ACTIONS.saveCustomer.run({ customer: { name: '????? TEST' } }, user);
for (let i = 0; i < 505; i++) many.Drive.Files.create({ name: 'test.json', mimeType: 'application/json', parents: [manyDir], description: JSON.stringify({ no: String(i) }), appProperties: { bimeyar: 'bill', cid: manyCustomer.id } });
eq(many.B.ACTIONS.billList.run({}).bills.length, 500);
eq(many.B.ACTIONS.billList.run({}).bills[0].no, '504');

// Calculation parity includes both customer types, overrides and 2000 seeded inputs.
for (const company of [false, true]) eq(B.blTotals(inputs, { company }), billTotals(inputs, { company }));
let seed = 1979;
const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const rates = [7, 7.5, 0, 30, 1];
for (let i = 0; i < 2000; i++) {
  const nearLimit = i % 10 === 0;
  const rows = Array.from({ length: 1 + rand(8) }, () => nearLimit
    ? { net: `999999999999.${String(99 - rand(10)).padStart(2, '0')}` }
    : Object.fromEntries(['net', 'stamp', 'vat', 'total', 'wht', 'final']
      .map(k => [k, rand(3) ? (rand(100000000) / 100).toFixed(2) : ''])));
  // At trillion-baht scale only zero tax keeps base * basisPoints in the safe integer range.
  const rate = i % 2 ? rates[i % rates.length] : rand(3001) / 100;
  const opt = { company: nearLimit ? false : !!rand(2), vatRate: nearLimit ? 0 : i % 3 ? rate : String(rate) };
  eq(B.blTotals(rows, opt), billTotals(rows, opt), 'random calculation ' + i);
}
// Parsing rounds from decimal digits, including long fractions and safe-integer boundaries.
for (const v of [null, '', '0', '.0049999999999999999999', '.005', '1.999',
  '0001.00500000000000000001', '1.' + '0'.repeat(400), Number.MIN_VALUE,
  1e-7, 1e-2, '90071992547409.904', '90071992547409.905', '90071992547409.914']) {
  eq(B.blToSatang(v), toSatang(v));
}
for (const v of ['90071992547409.915', '90071992547409.92', '1e3', '1,23', '-.01', NaN, Infinity, 1e21, {}, true]) {
  throws(() => B.blToSatang(v));
}
const max = Number.MAX_SAFE_INTEGER;
for (const n of [0, 1, 24999, 25000, 25001, max - 1, max]) eq(B.blStampOf(n), stampOf(n));
for (const n of [0, 1, 49, 50, 51, max - 1, max]) {
  for (const d of [1, 2, 3, 100, 10000, max]) {
    eq(B.blHalfUp(n, d), Number((BigInt(n) * 2n + BigInt(d)) / (2n * BigInt(d))));
  }
}
for (const rate of rates) {
  const bp = rate * 100, base = bp ? Math.floor(max / bp) : max;
  for (const n of [0, 1, base - 1, base]) eq(B.blVatOf(n, 0, String(rate)), vatOf(n, 0, rate));
  if (bp) {
    throws(() => B.blVatOf(base + 1, 0, rate));
    throws(() => B.blTotals([{ net: '999999999999.99' }], { vatRate: rate }));
  }
}
eq(B.blVatOf(10000, 0, '7.5000'), vatOf(10000, 0, '7.5000'));
eq(B.blWhtOf(12345, 100), whtOf(12345, 100));
throws(() => B.blTotals([{ net: '999999999999.99' }], { company: true, vatRate: 0 }));
throws(() => B.blVatOf(1, 0, '7.501'));
throws(() => B.blVatOf(max, 1, 0));
throws(() => B.blSum([max, 1, -1]));
throws(() => B.blSum([-max, -1]));
eq(B.blSum([max, -max, 1]), 1);
for (const [n, d] of [[1, 0], [-1, 2], [1, -2], [1.5, 2], [max + 1, 2]]) throws(() => B.blHalfUp(n, d));
for (const n of [max + 1, NaN, Infinity, 1.5, '1']) throws(() => B.billBaht(n));
eq(B.billBaht(-max), '-90071992547409.91');
eq(B.billBaht(0), '0.00');
for (const v of ['฿ ๑,๒๓๔.๕๐', '۱۲۳.۴۵', '١٢٣.٤٥', 1e-7, 1.005, '90071992547409.91']) {
  eq(B.blTotals([{ net: v, stamp: '0' }], { vatRate: 0 }), billTotals([{ net: v, stamp: '0' }], { vatRate: 0 }));
}
for (const rows of [[{ net: '-1' }], [{ net: {} }], [{ net: '90071992547409.92' }], Array(200).fill({ net: '999999999999.99' })]) {
  assert.throws(() => billTotals(rows)); checks++;
  throws(() => B.blTotals(rows));
}

// Cleaner caps, whitelists, dates, money normalization and record/summary byte limits.
const dirty = { ...bill, unknown: 'omit', no: 'forged', prb: true, paid: { main: '2026-01-01' }, issue: '2026-02-30',
  cust: { name: bill.cust.name, address: 'x'.repeat(450), extra: 'omit' }, rows: [{ net: '1,234.50', stamp: 'not money', final: '0', plate: '99-0001', vehicleId: '' }],
  layouts: { full: { text: { title: 'x'.repeat(500), constructor: 'omit' } } } };
const cleaned = B.billClean(dirty);
eq(cleaned.issue, '2026-11-21');
eq([cleaned.cust.address.length, cleaned.layouts.full.text.title.length], [400, 400]);
eq([cleaned.rows[0].net, cleaned.rows[0].stamp, cleaned.rows[0].final], ['1234.50', '', '0']);
eq(['unknown', 'no', 'paid'].some(k => Object.hasOwn(cleaned, k)), false);
eq(Object.hasOwn(cleaned.layouts.full.text, 'constructor'), false);
eq(B.billClean({ ...bill, rows: Array(201).fill({ net: '0' }), inst: Array(7).fill({}) }).rows.length, 200);
const large = { ...bill, rows: Array(200).fill({ plate: 'ท'.repeat(200), policyNo: 'ท'.repeat(200), insurer: 'ท'.repeat(160) }),
  layouts: Object.fromEntries(['full', 'inst', 'part'].map(t => [t, { text: Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['t' + i, 'ท'.repeat(400)])) }])) };
throws(() => B.billClean(large));
const summary = B.billSummary({ ...rec, rows: Array.from({ length: 30 }, (_, i) => ({ vehicleId: String(i) + 'ท'.repeat(78) })) });
eq(Buffer.byteLength(JSON.stringify(summary)) <= 4096, true);
eq(summary.vids.length <= 20, true);

// Local mode uses normal file metadata and blob stores; records have their own persistent key.
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const { LocalStore } = await import('../js/store-local.js');
const local = new LocalStore();
const tables = { customers: new Map([[customer.id, customer], [other.id, other]]), vehicles: new Map([first, second, third, foreign].map(v => [v.id, v])), files: new Map(), blobs: new Map() };
local.db = { transaction() {
  const tx = {};
  const request = fn => { const r = {}; queueMicrotask(() => { r.result = structuredClone(fn()); r.onsuccess?.(); setImmediate(() => tx.oncomplete?.()); }); return r; };
  tx.objectStore = name => ({ get: id => request(() => tables[name].get(id)), getAll: () => request(() => [...tables[name].values()]),
    put: (v, key) => request(() => { tables[name].set(key ?? v.id, structuredClone(v)); return key ?? v.id; }) });
  return tx;
} };
eq(await local.billList(), { bills: [] });
eq(mem.size, 0);
const localBill = await local.billSave({ reqId: 'local_request', bill, view: 'main', name: 'local', pdf });
eq(localBill.no, 'BL-2569-0001');
eq((await local.billGet(localBill.id)).bill.t, rec.t);
eq(tables.files.get(localBill.pdfId).vslot, '4');
eq(tables.files.get(localBill.pdfId).bill, localBill.no);
eq(tables.files.get(localBill.pdfId).invoice, '');
eq((await local.billSave({ reqId: 'local_request', bill, view: 'main', name: 'changed', pdf })).pdfId, localBill.pdfId);
eq(tables.files.get(localBill.pdfId).name, 'local.pdf');
const concurrent = await Promise.all(Array.from({ length: 10 }, () => local.billSave({ reqId: 'concurrent_request', bill, view: 'main', name: 'concurrent', pdf })));
eq(new Set(concurrent.map(r => r.id)).size, 1);
eq(tables.files.size, 2);
const localPart = await local.billSave({ id: localBill.id, bill, view: '2', name: 'part', pdf });
eq(tables.files.get(localPart.pdfId).bill, localBill.no + '-2');
eq((await local.billStatus(localBill.id, { main: '2026-12-01' })).status, 'paid');
eq(tables.files.get(localPart.pdfId).status, 'paid');
eq(await tables.blobs.get(localBill.pdfId).text(), Buffer.from(pdf, 'base64').toString());
tables.files.delete(localBill.pdfId);
eq((await local.billSave({ id: localBill.id, bill, view: 'main', name: 'replaced', pdf })).pdfId !== localBill.pdfId, true);
eq((await Object.assign(new LocalStore(), { db: local.db }).billGet(localBill.id)).bill.no, localBill.no);
eq((await local.billList(other.id)).bills, []);
await rejects(local.blSeqReset());
await rejects(local.billStatus(localBill.id, { main: '2026-02-30' }));
await rejects(local.billSave({ reqId: 'foreign_request', bill: { ...bill, rows: [{ vehicleId: foreign.id }] }, view: 'main', name: 'test', pdf }));
await rejects(local.billSave({ id: localBill.id, bill: { ...bill, customerId: other.id }, view: 'main', name: 'test', pdf }));
await rejects(local.billSave({ reqId: 'invalid_request', bill, view: 'main', name: 'test', pdf: 'eA==' }));
await rejects(local.billSave({ reqId: 'invalid_request', bill: { ...bill, rows: [{ net: '-1' }] }, view: 'main', pdf: '' }));
const localClean = await local._billClean({ ...dirty, issue: '2026-11-21' });
eq(localClean, cleaned, 'local cleaner matches server');
await rejects(local._billClean(large));
mem.set('by_bills', '{bad');
await rejects(local.billGet(localBill.id), 'server');
eq(mem.get('by_bills'), '{bad');
mem.delete('by_bills');
eq(await local.blSeqReset(), { ok: true });
eq(mem.has('by_blseq'), false);
// Exercise the queue fallback, including hostile-but-valid request IDs and a rejected operation.
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'en' } });
const fallbackSaves = await Promise.all(Array.from({ length: 3 }, () => local.billSave({ reqId: '__proto__', bill, view: 'main', name: 'test', pdf: '' })));
eq(new Set(fallbackSaves.map(r => r.id)).size, 1);
await rejects(local.blSeqReset());
eq((await local.billSave({ reqId: '__proto__', bill, view: 'main', name: 'test', pdf: '' })).id, fallbackSaves[0].id);

// Remote wrappers: forwarding, timeout, cache invalidation, no network/authentication.
const remoteSource = readFileSync(new URL('../js/store-remote.js', import.meta.url), 'utf8');
const calls = [];
const Remote = new Function('call', 'return ' + remoteSource.slice(remoteSource.indexOf('export class ApiStore')).replace('export class', 'class'))(async (...args) => {
  calls.push(args);
  return args[0] === 'billSave' ? { pdfId: 'p1', summary: { pdf: { main: 'p1', '2': 'p2' } } } : args[0] === 'billStatus' ? { pdf: { main: 'p1', '2': 'p2' } } : {};
});
const remote = new Remote();
for (const method of ['billSave', 'billStatus']) {
  for (const id of ['p1', 'p2', 'keep']) { remote.blobCache.set(id, 1); remote.thumbCache.set(id, 1); }
  await (method === 'billSave' ? remote.billSave({ bill }) : remote.billStatus('record', { main: '' }));
  eq([...remote.blobCache.keys()], ['keep']); eq([...remote.thumbCache.keys()], ['keep']);
}
eq(calls[0], ['billSave', { bill }, null, 240000]);
eq(calls[1], ['billStatus', { id: 'record', paid: { main: '' } }]);
await remote.billList('customer'); await remote.billGet('record'); await remote.blSeqReset();
eq(calls.slice(2), [['billList', { cid: 'customer' }], ['billGet', { id: 'record' }], ['blSeqReset']]);
console.log(`All ${checks} bill save checks passed (including 2000 randomized calculation parity cases).`);
