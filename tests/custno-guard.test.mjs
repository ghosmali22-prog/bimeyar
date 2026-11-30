// v5.4 customer numbers: a customer whose folder description is not a JSON object is never overwritten. Fake data only.
import assert from 'node:assert/strict';
import { loadBackend } from './fake-drive.mjs';

const { B, Drive, props } = loadBackend('ACTIONS');
const A = B.ACTIONS, user = { email: 'owner@example.com' };
const run = (action, req = {}) => A[action].run(req, user, 'admin');

const good = run('saveCustomer', { customer: { name: 'Test A', phone: '0800000000' } }).id;
const bad = run('saveCustomer', { customer: { name: 'Test B' } }).id;
const empty = run('saveCustomer', { customer: { name: 'Test C' } }).id;
Drive.files[bad].description = 'plain text note, not JSON';
Drive.files[empty].description = '';

const r = run('cnoInit', { order: [good, bad, empty] });
assert.deepEqual(r.done, [{ id: good, no: 1 }, { id: empty, no: 2 }], 'unreadable customer skipped, others numbered');
assert.deepEqual(r.skipped, [bad]);
assert.equal(r.more, 0, 'a skipped customer does not keep the app looping');
assert.equal(Drive.files[bad].description, 'plain text note, not JSON', 'unreadable description untouched');
assert.equal(JSON.parse(Drive.files[good].description).phone, '0800000000');
assert.equal(props.CNO_SEQ, '2');

console.log('custno-guard: ok');
