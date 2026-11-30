// v5.4 customer numbers: backend (fake Drive) + the app's pure helpers. Fake data only.
import assert from 'node:assert/strict';
import { loadBackend } from './fake-drive.mjs';
import { noOf, custNos, sortByNo, nextFreeInfo } from '../js/custno.js';

/* ---------------- backend ---------------- */
const { B, Drive, props } = loadBackend('ACTIONS');
const A = B.ACTIONS, user = { email: 'owner@example.com' };
const run = (action, req = {}) => A[action].run(req, user, 'admin');
const rejects = (fn, code) => assert.throws(fn, e => e.code === code, 'expected ' + code);
const snap = () => structuredClone(Drive.files);
const json = id => JSON.parse(Drive.files[id].description || '{}');
const liveNos = () => run('list').customers.map(c => c.no).filter(Boolean);
const noDup = () => { const a = liveNos(); assert.equal(new Set(a).size, a.length, 'no duplicate numbers'); };

for (const k of ['cnoInit', 'cnoSwap', 'cnoUndo']) assert.equal(A[k].need, 'admin', k + ' is admin only');

// before the numbering: no numbers, also for new customers
const names = ['Test D', 'Test B', 'Test A', 'Test C', 'บริษัท ทดสอบ จำกัด'];
const ids = names.map(name => run('saveCustomer', { customer: { name, phone: '0800000000', no: 77 } }).id);
assert.ok(run('list').customers.every(c => c.no === 0), 'not numbered before the migration');
assert.equal(run('list').cno.ready, false);
assert.equal(json(ids[0]).no, undefined, 'a client cannot set no through saveCustomer');

// migration keeps the order the app shows (here: reversed creation order, one id left out → after)
const order = [ids[4], ids[2], ids[0], ids[3]];
const tags = ids.map(id => JSON.stringify([Drive.files[id].name, Drive.files[id].appProperties, Drive.files[id].parents]));
const r1 = run('cnoInit', { order: [...order, 'not-a-customer', 42] });
assert.deepEqual(r1.done, [...order, ids[1]].map((id, i) => ({ id, no: i + 1 })));
assert.equal(r1.more, 0); assert.equal(props.CNO_SEQ, '5');
assert.equal(json(ids[0]).phone, '0800000000', 'other JSON fields untouched');
assert.deepEqual(ids.map(id => JSON.stringify([Drive.files[id].name, Drive.files[id].appProperties, Drive.files[id].parents])), tags, 'name, tags, parents untouched');
let before = snap();
assert.deepEqual(run('cnoInit', { order }).done, [], 'second run changes nothing');
assert.deepEqual(Drive.files, before);
assert.equal(run('list').cno.ready, true);

// new customer = next number; editing keeps it; a trashed customer keeps its number (no reuse)
const n6 = run('saveCustomer', { customer: { name: 'Test E' } });
assert.equal(n6.no, 6);
const e6 = run('saveCustomer', { customer: { id: n6.id, name: 'Test E2', note: 'x', no: 1 } });
assert.equal(e6.no, 6, 'edit keeps the number, `no` from the client ignored');
run('deleteCustomer', { id: n6.id });
assert.equal(run('saveCustomer', { customer: { name: 'Test F' } }).no, 7, 'trashed #6 is never reused');
noDup();

// swap #5 (ids[1]) → 1 (ids[4] holds 1): they swap; stale requests refused
const c1 = ids[4], c5 = ids[1];
before = snap();
rejects(() => run('cnoSwap', { id: c5, to: 1, from: 4, other: c1 }), 'changed');
rejects(() => run('cnoSwap', { id: c5, to: 1, from: 5, other: '' }), 'changed');
rejects(() => run('cnoSwap', { id: c5, to: 1, from: 5, other: ids[2] }), 'changed');
for (const to of [0, 8, -1, 1.5, 'x', '', 5]) rejects(() => run('cnoSwap', { id: c5, to, from: 5, other: '' }), 'bad_request');
rejects(() => run('cnoSwap', { id: n6.id, to: 1, from: 6, other: c1 }), 'not_found');
// #6 belongs to the trashed customer: not free
rejects(() => run('cnoSwap', { id: c5, to: 6, from: 5, other: '' }), 'taken');
assert.deepEqual(Drive.files, before, 'refusals change nothing');
const s1 = run('cnoSwap', { id: c5, to: 1, from: 5, other: c1 });
assert.deepEqual(s1.a.map(e => [e.id, e.from, e.to]), [[c5, 5, 1], [c1, 1, 5]]);
assert.equal(json(c5).no, 1); assert.equal(json(c1).no, 5); noDup();
assert.equal(run('list').cno.last.b, s1.b);

// undo puts both back and removes CNO_LAST
const u = run('cnoUndo');
assert.deepEqual(u.a.map(e => [e.id, e.from, e.to]), [[c5, 1, 5], [c1, 5, 1]]);
assert.equal(json(c5).no, 5); assert.equal(json(c1).no, 1); noDup();
assert.ok(!props.CNO_LAST);
rejects(() => run('cnoUndo'), 'undo_unavailable');

// swap into an empty number: only the moving customer changes
const f7 = run('list').customers.find(c => c.no === 7);
props.CNO_SEQ = '8';   // a number above every customer (8) that nobody holds, live or trashed
const s2 = run('cnoSwap', { id: f7.id, to: 8, from: 7, other: '' });
assert.equal(s2.a.length, 1, 'only one customer changes');
assert.equal(json(f7.id).no, 8); noDup();
// undo refused when the number changed meanwhile
Drive.files[f7.id].description = JSON.stringify({ ...json(f7.id), no: 9 });
before = snap();
rejects(() => run('cnoUndo'), 'changed');
assert.deepEqual(Drive.files, before);
Drive.files[f7.id].description = JSON.stringify({ ...json(f7.id), no: 8 });
run('cnoUndo'); assert.equal(json(f7.id).no, 7);

// two live customers with the same number (hand-edited) → swap refused
Drive.files[ids[3]].description = JSON.stringify({ ...json(ids[3]), no: 2 });
const two = run('list').customers.find(c => c.no === 1);
rejects(() => run('cnoSwap', { id: two.id, to: 2, from: 1, other: ids[3] }), 'conflict');
Drive.files[ids[3]].description = JSON.stringify({ ...json(ids[3]), no: 4 });

// more than 150 customers in one run → `more`, the next call finishes; no duplicates
{
  const T = loadBackend('ACTIONS'), R = (a, q = {}) => T.B.ACTIONS[a].run(q, user, 'admin');
  const many = Array.from({ length: 160 }, (_, i) => R('saveCustomer', { customer: { name: 'Test ' + i } }).id);
  const a = R('cnoInit', { order: many });
  assert.equal(a.done.length, 150); assert.equal(a.more, 10);
  const b = R('cnoInit', { order: many });
  assert.equal(b.done.length, 10); assert.equal(b.more, 0);
  const nos = R('list').customers.map(c => c.no);
  assert.deepEqual([...nos].sort((x, y) => x - y), Array.from({ length: 160 }, (_, i) => i + 1));
  assert.deepEqual(many.map(id => JSON.parse(T.Drive.files[id].description).no), Array.from({ length: 160 }, (_, i) => i + 1), 'order kept');
  // no customers at all: the migration still marks itself done, the first customer gets #1
  const E = loadBackend('ACTIONS');
  assert.equal(E.B.ACTIONS.cnoInit.run({ order: [] }, user, 'admin').seq, 0);
  assert.equal(E.B.ACTIONS.saveCustomer.run({ customer: { name: 'Test' } }, user, 'admin').no, 1);
}

/* ---------------- app helpers (js/custno.js) ---------------- */
const byName = (a, b) => a.name.localeCompare(b.name, 'en');
// before the migration: the numbers are exactly today's row numbers (name order)
const pre = [{ id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'a', name: 'A' }];
assert.deepEqual(sortByNo(pre, byName).map(c => c.id), ['a', 'b', 'c']);
assert.deepEqual([...custNos(pre, byName)], [['a', 1], ['b', 2], ['c', 3]]);
// numbered first (by number), unnumbered after them in name order, continuing after the highest number
const mix = [{ id: 'x', name: 'X', no: 2 }, { id: 'y', name: 'Y', no: 1 }, { id: 'a', name: 'A' }, { id: 'z', name: 'Z', no: '9' }];
assert.deepEqual(sortByNo(mix, byName).map(c => c.id), ['y', 'x', 'z', 'a']);
assert.equal(custNos(mix, byName).get('a'), 10);
assert.equal(noOf({ no: '12' }), 12); assert.equal(noOf({ no: 0 }), 0); assert.equal(noOf({ no: 'x' }), 0); assert.equal(noOf({ no: 1.5 }), 0);
assert.deepEqual(pre, [{ id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'a', name: 'A' }], 'helpers never mutate');
// the number dialog: who holds the target number
assert.deepEqual(nextFreeInfo(mix, 'x', 1), { ok: true, holder: mix[1], top: 9 });
assert.deepEqual(nextFreeInfo(mix, 'x', 5), { ok: true, holder: null, top: 9 });
assert.equal(nextFreeInfo(mix, 'x', 2).ok, false, 'same number');
assert.equal(nextFreeInfo(mix, 'x', 10).ok, false, 'above the highest number');
assert.equal(nextFreeInfo(mix, 'a', 1).ok, false, 'customer without a number');

console.log('custno tests ok');
