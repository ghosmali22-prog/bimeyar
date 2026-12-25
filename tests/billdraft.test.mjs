// v6.2 automatic bill drafts: js/billdraft.js with real WebCrypto and a small fake IndexedDB. Synthetic data only.
// Run: node tests/billdraft.test.mjs
import assert from 'node:assert/strict';

const data = new Map();
const put = [];
globalThis.indexedDB = { open() {
  const r = {};
  queueMicrotask(() => {
    const req = fn => { const q = {}; q.result = fn(); return q; };
    r.result = { createObjectStore() { }, close() { }, transaction() {
      const tx = { objectStore: () => ({
        get: k => req(() => data.get(k)), getAllKeys: () => req(() => [...data.keys()]),
        put: (v, k) => req(() => { put.push(k); data.set(k, v); }), delete: k => req(() => { data.delete(k); }), clear: () => req(() => { data.clear(); }) }) };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    } };
    r.onsuccess();
  });
  return r;
} };
let now = Date.UTC(2026, 11, 25);
Date.now = () => now;
const D = await import('../js/billdraft.js');
const DAY = 86400000, me = 'Editor@Example.com', other = 'second@example.com';
const form = { id: '', no: '', reqId: 'request_0001', name: 'ทดสอบ TEST', cid: 'cust-1', d: { rows: [{ plate: '99-0001', net: '1000' }] } };

/* 1. saved and opened again; nothing readable on the device */
assert.equal(await D.saveDraft(me, 'new:cust-1', form), true);
assert.deepEqual(await D.loadDraft(me, 'new:cust-1'), { ...form, slot: 'new:cust-1', at: now });
assert.ok(await D.loadDraft('editor@example.com', 'new:cust-1'), 'the e-mail is not case sensitive');
const raw = [...data].map(([k, v]) => k + JSON.stringify(v, (_, z) => z instanceof ArrayBuffer ? Buffer.from(z).toString('latin1') : z)).join('\n');
for (const s of ['TEST', '99-0001', 'cust-1', 'request_0001', 'example', 'ditor']) assert.ok(!raw.includes(s), 'readable on the device: ' + s);
const key = data.get('_key');
assert.equal(key.extractable, false);
await assert.rejects(crypto.subtle.exportKey('raw', key));

/* 2. a new iv for every save; the newest form wins */
const iv1 = [...data.entries()].find(([k]) => k !== '_key')[1].iv.join();
await Promise.all([D.saveDraft(me, 'new:cust-1', { ...form, name: 'A' }), D.saveDraft(me, 'new:cust-1', { ...form, name: 'B' })]);
assert.equal((await D.loadDraft(me, 'new:cust-1')).name, 'B');
assert.notEqual([...data.entries()].find(([k]) => k !== '_key')[1].iv.join(), iv1);

/* 3. another account never sees it, even when it copies the record to its own name */
assert.equal(await D.loadDraft(other, 'new:cust-1'), null);
await D.saveDraft(other, 'new:cust-1', { ...form, name: 'other' });
const names = [...data.keys()].filter(k => k !== '_key');
const mine = names.find(n => data.get(n).w !== data.get(names[1]).w) ?? names[0], theirs = names.find(n => n !== mine);
const keep = data.get(theirs);
data.set(theirs, { ...data.get(mine), w: keep.w });
assert.equal(await D.loadDraft(other, 'new:cust-1'), null, 'bound to the account inside the encryption');
data.set(theirs, keep);
assert.deepEqual((await D.listDrafts(other)).map(d => d.name), ['other']);
assert.equal(await D.loadDraft(me, 'new:cust-1'), null, 'a second account on this device removes the drafts of the first');

/* 4. 7 days, then gone from the device too */
await D.clearDrafts();
await D.saveDraft(me, 'bill:b1', { ...form, id: 'b1', no: 'BL-2569-0001' });
now += 7 * DAY - 1000;
assert.equal((await D.listDrafts(me)).length, 1);
now += 2000;
assert.equal(await D.loadDraft(me, 'bill:b1'), null);
assert.deepEqual(await D.listDrafts(me), []);
assert.deepEqual([...data.keys()], ['_key']);

/* 5. delete one / sign-out; a save that was still running can not come back */
D.saveDraft(me, 'new:a', form); D.saveDraft(me, 'new:b', form); await D.dropDraft(me, 'new:a');
assert.deepEqual((await D.listDrafts(me)).map(d => d.slot), ['new:b']);
D.saveDraft(me, 'new:c', form); await D.clearDrafts();
assert.equal(data.size, 0, 'sign-out removes the drafts and the key');

/* 6. no IndexedDB, or a damaged record: no draft, never an error */
await D.saveDraft(me, 'new:a', form);
for (const [k, v] of data) if (k !== '_key') data.set(k, { ...v, ct: new ArrayBuffer(8) });
assert.equal(await D.loadDraft(me, 'new:a'), null);
delete globalThis.indexedDB;
assert.equal(await D.saveDraft(me, 'new:a', form), false);
assert.deepEqual(await D.listDrafts(me), []);
await D.clearDrafts();
console.log('billdraft: ok');
