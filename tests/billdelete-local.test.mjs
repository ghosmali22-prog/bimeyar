// v5.8.1 delete a bill in "This device only" mode (LocalStore). Synthetic data only. Run: node tests/billdelete-local.test.mjs
import assert from 'node:assert/strict';
import { LocalStore } from '../js/store-local.js';

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const tables = Object.fromEntries(['customers', 'vehicles', 'files', 'blobs', 'invoices'].map(k => [k, new Map()]));
const local = new LocalStore();
local.db = { transaction() {
  const tx = {};
  const request = fn => { const r = {}; queueMicrotask(() => { r.result = structuredClone(fn()); r.onsuccess?.(); setImmediate(() => tx.oncomplete?.()); }); return r; };
  tx.objectStore = name => ({ get: id => request(() => tables[name].get(id)), getAll: () => request(() => [...tables[name].values()]),
    put: (v, key = v.id) => request(() => { tables[name].set(key, v instanceof Blob ? v : structuredClone(v)); return key; }) });
  return tx;
} };
const c = await local.saveCustomer({ name: 'ทดสอบ TEST' });
const v = await local.saveVehicle({ customerId: c.id, plate: '99-9999', ym: '2026-11' });
const pdf = Buffer.from('%PDF-1.7\nSynthetic\n%%EOF').toString('base64');
let n = 0;
const save = () => local.billSave({ reqId: 'local_request_' + (++n), view: 'main', name: 'test', pdf, bill: {
  customerId: c.id, company: false, issue: '2026-11-30', due: '2026-12-30', vatRate: 7, cust: { name: 'ทดสอบ TEST', address: '' },
  rows: [{ net: '1000', plate: '99-9999', vehicleId: v.id }], n: 1 } });
const a = await save(), b = await save();
assert.notEqual(a.no, b.no);
const pdfOf = id => [...tables.files.values()].find(f => f.kind === 'bill' && f.blid === id);
assert.ok(pdfOf(b.id));
await assert.rejects(local.billDelete(b.id, 'BL-0000-0000'), e => e.code === 'changed');
const out = await local.billDelete(b.id, b.no);
assert.deepEqual([out.ok, out.hidden], [true, 2]);
assert.equal(pdfOf(b.id).del, '1');
assert.deepEqual((await local.billList()).bills.map(x => x.id), [a.id]);
await assert.rejects(local.billGet(b.id), e => e.code === 'deleted');
await assert.rejects(local.billStatus(b.id, { main: '2026-12-01' }), e => e.code === 'deleted');
await assert.rejects(local.billDelete(b.id), e => e.code === 'deleted');
const third = await save();
assert.equal(third.no.slice(-4), String(Number(b.no.slice(-4)) + 1).padStart(4, '0'), 'deleted number is not given again');
const h = (await local.histList()).items.find(h => h.type === 'bill');
assert.deepEqual([h.kind, h.target.label, h.extra.ops.length], ['delete', b.no, 2]);
const r = await local.histRestore(h.id);
assert.ok(!r.conflict);
assert.equal(pdfOf(b.id).del, undefined);
assert.equal((await local.billGet(b.id)).bill.no, b.no);
assert.deepEqual((await local.billList()).bills.map(x => x.id).sort(), [a.id, b.id, third.id].sort());
assert.equal((await local.billStatus(b.id, { main: '2026-12-01' })).status, 'paid');
console.log('billdelete-local: ok');
