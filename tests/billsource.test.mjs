// v6.2 source files of a bill + "continue draft" check + bills / BL numbers exactly as before. Synthetic data only.
// Run: node tests/billsource.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend } from './fake-drive.mjs';
import { srcList, srcRecord, srcRestore } from '../js/billsrc.js';
import { LocalStore } from '../js/store-local.js';

/* 1. the list: ticked files, device files, files that are gone; and back after a refresh */
const live = { f1: { id: 'f1', name: 'Policy.pdf' }, f2: { id: 'f2', name: 'Old.pdf' } };
const b = { pick: { ids: new Set(['f1', 'f2']), rowOf: { f1: 1 } }, up: [{ id: 'u1', name: 'scan.jpg', file: {} }], lost: [{ id: 'f9', name: 'Gone.pdf', row: 0 }] };
const list = srcList(b, id => live[id]?.name);
assert.deepEqual(list, [{ id: 'f1', name: 'Policy.pdf', row: 1 }, { id: 'f2', name: 'Old.pdf', row: -2 }, { id: 'u1', name: 'scan.jpg', row: -2, local: 1 }, { id: 'f9', name: 'Gone.pdf', row: 0 }]);
assert.deepEqual(srcRecord(list).map(s => s.id), ['f1', 'f2', 'f9'], 'device files are never written to the record');
const back = srcRestore(JSON.parse(JSON.stringify(list)), id => live[id]);
assert.deepEqual([[...back.pick.ids], back.pick.rowOf, back.lost.map(l => [l.id, l.name, !!l.local])], [['f1', 'f2'], { f1: 1 }, [['u1', 'scan.jpg', true], ['f9', 'Gone.pdf', false]]]);
for (const bad of [undefined, null, 'x', [null, {}]]) assert.deepEqual(srcRestore(bad, () => null), { pick: null, up: [], lost: [] });

/* 2. backend */
const { B, Drive, props } = loadBackend('ACTIONS, billClean, doPost, testAuth: email => { verify = () => ({ email }); json = x => x; }');
props.ACL = JSON.stringify({ 'editor@example.com': 'editor', 'viewer@example.com': 'viewer', 'staff@example.com': 'staff' });
const owner = { email: 'owner@example.com' }, run = (a, r = {}) => B.ACTIONS[a].run(r, owner, 'admin');
const post = (email, action, r = {}) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...r }) } }); };
const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST' } }), c2 = run('saveCustomer', { customer: { name: 'ทดสอบ 2' } });
const pdf = Buffer.from('%PDF-1.7\nSynthetic\n%%EOF').toString('base64');
const bill = { customerId: c.id, company: false, issue: '2026-11-30', due: '2026-12-30', vatRate: 7, cust: { name: 'ทดสอบ TEST', address: '' }, rows: [{ net: '1000', plate: '99-0001' }], n: 1 };
const save = (reqId, extra = {}, p = pdf) => run('billSave', { reqId, view: 'main', name: 'test', pdf: p, bill: { ...bill, ...extra } });

// exactly the v6.0.1 record: no new key on a bill without source files
const KEYS = ['v', 'customerId', 'company', 'issue', 'due', 'vatRate', 'cust', 'insurer', 'rows', 'n', 'inst', 'part', 'bank', 'issuer', 'layouts', 'prb', 't', 'dues'];
assert.deepEqual(Object.keys(B.billClean(bill)).sort(), [...KEYS].sort());
for (const src of [undefined, [], null, 'x', {}, [{ id: '../x' }, null, 4]]) assert.equal(JSON.stringify(B.billClean({ ...bill, src })), JSON.stringify(B.billClean(bill)));
const rec = B.billClean({ ...bill, src: [{ id: 'file_1', name: 'Policy.pdf', row: 0, secret: 1 }, { id: 'file_2', name: 'x'.repeat(500), row: 999 }] });
assert.deepEqual([rec.src[0], rec.src[1].name.length, rec.src[1].row], [{ id: 'file_1', name: 'Policy.pdf', row: 0 }, 200, -2]);
assert.equal(B.billClean({ ...bill, src: Array.from({ length: 60 }, (_, i) => ({ id: 'file' + i, name: 'n' })) }).src.length, 40);
assert.deepEqual({ ...rec, src: undefined }, { ...B.billClean(bill), src: undefined }, 'amounts and layout do not depend on the files');

// the BL series: one number per bill, in order, the draft check never takes one
const a = save('request_a1', { src: [{ id: 'file_1', name: 'Policy.pdf', row: 0 }] });
assert.equal(a.no, 'BL-2569-0001');
const seq = props.BL_SEQ, files = Object.keys(Drive.files).length;
const check = r => run('billDraftCheck', { cid: c.id, ...r });
assert.deepEqual(check({ reqId: 'request_zz' }), { state: 'free' });
assert.deepEqual(check({}), { state: 'free' });
assert.deepEqual(check({ reqId: 'request_a1' }), { state: 'saved', id: a.id, no: a.no, issued: true });
assert.deepEqual(check({ id: a.id }), { state: 'saved', id: a.id, no: a.no, issued: true });
assert.throws(() => check({ id: a.id, cid: c2.id }), e => e.code === 'bad_request');
assert.throws(() => check({ id: "x' or 1" }), e => e.code === 'bad_request');
assert.deepEqual([props.BL_SEQ, Object.keys(Drive.files).length], [seq, files], 'read only');
// export stopped after the number was made (no PDF yet): the draft continues with the SAME number
const half = save('request_half', {}, '');
assert.deepEqual([half.no, check({ reqId: 'request_half' }).issued], ['BL-2569-0002', false]);
assert.equal(save('request_half').no, 'BL-2569-0002');
// deleted meanwhile: known, its number stays used
run('billDelete', { id: half.id, no: half.no });
assert.deepEqual(check({ reqId: 'request_half' }), { state: 'deleted', no: 'BL-2569-0002' });
assert.deepEqual(check({ id: 'does_not_exist' }), { state: 'deleted', no: '' });
assert.equal(save('request_a3').no, 'BL-2569-0003');
assert.deepEqual(JSON.parse(props.BL_SEQ), { 2569: 3 });
assert.equal(post('viewer@example.com', 'billDraftCheck', { cid: c.id }).error, 'role');
for (const who of ['editor', 'staff']) assert.deepEqual(post(who + '@example.com', 'billDraftCheck', { cid: c.id, reqId: 'request_a3' }).data.no, 'BL-2569-0003');
assert.equal(post('viewer@example.com', 'me').data.bdraft, 1);

/* 3. "this device only" mode cleans the same way */
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const local = new LocalStore();
for (const src of [undefined, [], [{ id: 'file_1', name: ' Policy.pdf ', row: 0 }, { id: '../x', name: 'n' }, { id: 'file_2', name: 'x', row: 'a' }]])
  assert.deepEqual((await local._billClean({ ...bill, src })).src, B.billClean({ ...bill, src }).src);

/* 4. the screen: a file never goes through draw(), device files are never saved, Esc closes only the file */
const ui = readFileSync(new URL('../js/billui.js', import.meta.url), 'utf8');
const body = ui.slice(ui.indexOf('function openSource'), ui.indexOf('/** draw() replaces'));
assert.ok(body.length > 100 && !/\bdraw\(|redraw\(|B\.d\b/.test(body.replace(/B\.d\.customerId/g, '')), 'opening a file changes no field and draws no form');
console.log('billsource: ok');
