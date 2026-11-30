import assert from 'node:assert/strict';
import { ymOf, ymForVehicle, monthMismatches, vehiclesOf, detectVehicles, findVehicle, legacyVehicle } from '../js/vehicles.js';
import { loadBackend, FOLDER } from './fake-drive.mjs';

const { B, Drive, props, root, logs } = loadBackend(`ACTIONS, ymOf, assertVehicle, LockService,
  postAs: (req, email) => {
    verify = () => ({ email });
    json = value => value;
    return doPost({ postData: { contents: JSON.stringify(req) } });
  }`);
for (const [record, added, want] of [
  [{ policyStart: '2026-07-15', contractDate: '2026-06-01' }, '2026-05-01', '2026-07'],
  [{ contractDate: '2026-06-01' }, '2026-05-01', '2026-06'],
  [{}, '2026-05-01', '2026-05'],
  [{ policyStart: '2569-07-15', contractDate: '2026-06-01' }, '', '2026-07'],
  [{ policyStart: '2026-13-01', contractDate: '2569-06-01' }, '', '2026-06'],
  [{ policyStart: '2026-00-01', contractDate: '2026-99-01' }, '2026-05-01', '2026-05'],
]) {
  assert.equal(ymForVehicle(record, added), want);
  assert.equal(ymOf(record.policyStart, record.contractDate, added), want);
  assert.equal(B.ymOf({ ...record, createdAt: added }), want);
}
assert.equal(B.ymOf({}), '2026-11', 'fallback uses mocked Bangkok month');
assert.equal(B.ymOf({ policyStart: '2026-13-15' }), '2026-11');
assert.equal(ymOf('bad', '2026-00-01', '2026-13-01'), '');
const customer = { id: 'c', name: 'บริษัท ทดสอบ จำกัด', plate: '99-0001', policyStart: '2569-07-15', contractDate: '2026-06-01' };
const vehicles = [
  { id: 'v1', customerId: 'c', plate: '99-0001', ym: '2026-06', policyStart: '2569-07-15' },
  { id: 'v2', customerId: 'c', plate: '99-0001', ym: '2026-07', policyStart: '2026-07-15' },
  { id: 'v3', customerId: 'c', plate: '99-0001', ym: '2026-06', contractDate: '2026-07-01' },
  { id: 'v4', customerId: 'c', plate: '99-0001', ym: '2026-06', policyStart: '2026-13-15' },
  { id: 'L:c', customerId: 'c', plate: '99-0001', ym: '2026-06', policyStart: '2026-07-15' },
];
const beforeAudit = JSON.stringify({ customer, vehicles });
const want = [{ cid: 'c', cname: customer.name, vid: 'v1', plate: '99-0001', ym: '2026-06', want: '2026-07' }];
assert.deepEqual(monthMismatches([customer], vehicles), want);
assert.deepEqual(monthMismatches([customer], c => vehiclesOf(c, vehicles)), want);
assert.equal(JSON.stringify({ customer, vehicles }), beforeAudit, 'audit never mutates');
assert.equal(legacyVehicle(customer).ym, '2026-07');
assert.equal(detectVehicles(customer, []).vehicles[0].ym, '2026-07');
assert.equal(findVehicle(customer, '1', vehicles).vid, 'v2');
assert.deepEqual(monthMismatches([{ id: 'z', name: 'Z', vehicles: [{ ...vehicles[0], id: 'z' }] }, { id: 'a', name: 'A', vehicles: [{ ...vehicles[0], id: 'b', plate: 'B' }, { ...vehicles[0], id: 'a', plate: 'A' }] }]).map(v => v.vid), ['a', 'b', 'z']);

const user = { email: 'owner@example.com' }, A = B.ACTIONS;
const run = (action, req) => A[action].run(req, user, 'admin');
const rejects = (fn, code) => assert.throws(fn, e => e.code === code);
const c = run('saveCustomer', { customer: { name: 'บริษัท ทดสอบ จำกัด' } });
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', ym: '2026-06', policyStart: '2569-07-15', contractDate: '2026-05-01' } });
const oldMonth = B.assertVehicle(v.id).month;
const f = Drive.Files.create({ name: 'unchanged.pdf', mimeType: 'application/pdf', parents: [v.folders['1']], description: 'unchanged', appProperties: { bimeyar: 'item' } });
Drive.blobs[f.id] = [1, 2, 3];
// Exercise BE JSON directly, as old records may not have been normalized at save time.
const data = JSON.parse(Drive.files[v.id].description); data.policyStart = '2569-07-15';
Drive.files[v.id].description = JSON.stringify(data);
const snap = () => structuredClone(Drive.files);
let initial = snap();
for (const ym of ['2026-08', '2026-00', '2026-13', '2569-07', '', '2026-07-extra']) {
  rejects(() => run('vehicleMonthMove', { vehicleId: v.id, ym }), 'bad_request');
  assert.deepEqual(Drive.files, initial, 'invalid request changes nothing');
}
props.ACL = JSON.stringify({ 'editor@example.com': 'editor', 'viewer@example.com': 'viewer' });
for (const action of ['vehicleMonthMove', 'vehicleMonthUndo']) {
  assert.equal(A[action].need, 'admin');
  for (const email of ['editor@example.com', 'viewer@example.com']) {
    assert.equal(B.postAs({ action, vehicleId: v.id, ym: '2026-07' }, email).error, 'role');
    assert.deepEqual(Drive.files, initial, 'unauthorized action changes nothing');
  }
}
// Missing cached root must be recovered before the mutation lock, not inside it.
delete props.ROOT_ID;
let held = false;
B.LockService.getScriptLock = () => ({ waitLock() { assert.equal(held, false); held = true; }, releaseLock() { held = false; } });
const moved = run('vehicleMonthMove', { vehicleId: v.id, ym: '2026-07' });
assert.equal(moved.ym, '2026-07'); assert.equal(moved.id, v.id); assert.deepEqual(moved.folders, v.folders);
const target = B.assertVehicle(v.id).month;
assert.notEqual(target, oldMonth);
assert.deepEqual(Drive.files[v.id].parents, [target]);
assert.equal(Drive.files[v.id].appProperties.mmf, oldMonth);
assert.equal(Drive.files[v.id].appProperties.mmo, '2026-06');
assert.match(Drive.files[v.id].appProperties.mmb, /^mm\d+$/);
assert.equal(Drive.files[v.id].name, initial[v.id].name);
assert.equal(Drive.files[v.id].description, initial[v.id].description);
for (const [id, record] of Object.entries(initial)) if (id !== v.id) assert.deepEqual(Drive.files[id], record, 'all other folders/files untouched');
assert.deepEqual(Drive.blobs[f.id], [1, 2, 3]);
rejects(() => run('vehicleMonthMove', { vehicleId: v.id, ym: '2026-07' }), 'bad_request');
const undone = run('vehicleMonthUndo', { vehicleId: v.id });
assert.equal(undone.ym, '2026-06');
assert.deepEqual(Drive.files[v.id], initial[v.id], 'undo restores parent and tags exactly');
assert.ok(Drive.files[target] && !Drive.files[target].trashed, 'empty month retained');
rejects(() => run('vehicleMonthUndo', { vehicleId: v.id }), 'undo_unavailable');

// Same normalized plate in target: never merge, even when the spelling differs.
const duplicate = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99 0001', ym: '2026-07' } });
initial = snap();
rejects(() => run('vehicleMonthMove', { vehicleId: v.id, ym: '2026-07' }), 'conflict');
assert.deepEqual(Drive.files, initial);
Drive.files[duplicate.id].trashed = true;
run('vehicleMonthMove', { vehicleId: v.id, ym: '2026-07' });
const duplicateOld = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', ym: '2026-06' } });
initial = snap();
rejects(() => run('vehicleMonthUndo', { vehicleId: v.id }), 'conflict');
assert.deepEqual(Drive.files, initial);
Drive.files[duplicateOld.id].trashed = true;
const oldRecord = structuredClone(Drive.files[oldMonth]);
for (const mutate of [
  () => { delete Drive.files[oldMonth]; },
  () => { Drive.files[oldMonth].trashed = true; },
  () => { Drive.files[oldMonth].parents = [root]; },
  () => { Drive.files[oldMonth].appProperties.bimeyar = 'sub'; },
  () => { Drive.files[oldMonth].appProperties.month = '13'; },
]) {
  mutate(); initial = snap();
  rejects(() => run('vehicleMonthUndo', { vehicleId: v.id }), 'undo_unavailable');
  assert.deepEqual(Drive.files, initial);
  Drive.files[oldMonth] = structuredClone(oldRecord);
}
run('vehicleMonthUndo', { vehicleId: v.id });
// Forged vehicle, month, or customer chains are refused.
for (const [id, key, value] of [[v.id, 'bimeyar', 'item'], [oldMonth, 'bimeyar', 'sub'], [c.id, 'bimeyar', 'prbins']]) {
  const previous = Drive.files[id].appProperties[key]; Drive.files[id].appProperties[key] = value;
  rejects(() => run('vehicleMonthMove', { vehicleId: v.id, ym: '2026-07' }), 'not_found');
  Drive.files[id].appProperties[key] = previous;
}
assert.ok(logs.length >= 4);
assert.ok(logs.every(l => !l.includes('99-0001') && !l.includes(c.name) && !l.includes('unchanged.pdf')), 'move logs contain only IDs');

// Demo store: asynchronous transaction stand-in, files never rewritten.
globalThis.localStorage = { getItem: () => null };
const { LocalStore } = await import('../js/store-local.js');
const local = new LocalStore();
const records = { customers: [{ id: 'c', name: c.name }], vehicles: [{ id: 'v', customerId: 'c', plate: '99-0001', ym: '2026-06', policyStart: '2569-07-15' }], files: [{ id: 'f', vehicleId: 'v', name: 'unchanged.pdf' }] };
local.db = { transaction() {
  const tx = {};
  const req = fn => { const r = {}; queueMicrotask(() => { r.result = structuredClone(fn()); r.onsuccess(); }); return r; };
  tx.objectStore = name => ({
    getAll: () => req(() => records[name]), get: id => req(() => records[name].find(x => x.id === id)),
    put: value => req(() => { records[name][records[name].findIndex(x => x.id === value.id)] = structuredClone(value); setImmediate(() => tx.oncomplete()); return value.id; }),
  });
  return tx;
} };
const localInitial = structuredClone(records);
await assert.rejects(local.vehicleMonthMove('v', '2026-08'), e => e.code === 'bad_request');
assert.equal((await local.vehicleMonthMove('v', '2026-07')).ym, '2026-07');
assert.equal((await local.vehicleMonthUndo('v')).ym, '2026-06');
assert.deepEqual(records, localInitial);
await assert.rejects(local.vehicleMonthUndo('v'), e => e.code === 'undo_unavailable');
records.vehicles.push({ ...records.vehicles[0], id: 'duplicate', ym: '2026-07' });
await assert.rejects(local.vehicleMonthMove('v', '2026-07'), e => e.code === 'conflict');
records.vehicles.pop();
await local.vehicleMonthMove('v', '2026-07');
records.vehicles.push({ ...localInitial.vehicles[0], id: 'duplicate' });
await assert.rejects(local.vehicleMonthUndo('v'), e => e.code === 'conflict');
records.customers.length = 0;
await assert.rejects(local.vehicleMonthUndo('v'), e => e.code === 'not_found');
console.log('month: all checks passed');
