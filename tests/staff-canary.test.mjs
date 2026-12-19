// v6.0 proof: a Staff user can NEVER read a hidden field, whatever action they call directly through the API.
// Plants canary values in every place customer contact data can live, then calls EVERY action of Code.gs as Staff
// (several request shapes per action, all ids of the test data) and checks no response contains a canary.
// Synthetic data only. Run: node tests/staff-canary.test.mjs
import assert from 'node:assert/strict';
import { loadBackend } from './fake-drive.mjs';

const { B, Drive, props } = loadBackend('ACTIONS, doPost, staffRedact, testAuth: email => { verify = () => ({ email }); json = x => x; }');
const owner = { email: 'owner@example.com', name: 'TEST' };
props.ACL = JSON.stringify({ 'staff@example.com': 'staff', 'editor@example.com': 'editor' });
const post = (email, action, req = {}) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
const run = (action, req) => B.ACTIONS[action].run(req, owner, 'admin');

const CANARY = { phone: '0899999999', email: 'canary@example.invalid', lineId: 'canaryline', contact2: 'canary-two', idNo: '1999999999999' };
const TOKENS = Object.values(CANARY);

// customer with every hidden field + a vehicle + files (one with a note) + an old RI invoice with cust.phone
const c = run('saveCustomer', { customer: { name: 'TEST CANARY', ...CANARY, address: 'addr-canary', note: 'note-canary' } });
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-9999', ym: '2026-12', note: 'vnote-canary' } });
const f = run('upload', { meta: { customerId: c.id, vehicleId: v.id, slot: '1', name: 'p.pdf', mime: 'application/pdf', note: 'fnote-canary' }, data: 'VEVTVA==' });
const inv = run('upload', { meta: { customerId: c.id, vehicleId: v.id, slot: '4', name: 'inv.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' });
Object.assign(Drive.files[inv.id].appProperties, { kind: 'invoice', invNo: 'RI-2569-0001', status: 'unpaid' });
Drive.files[inv.id].description = JSON.stringify({ no: 'RI-2569-0001', customerId: c.id, cust: { name: 'TEST CANARY', phone: CANARY.phone, address: 'addr-canary' }, items: [] });
// a file whose free-text description contains the customer's JSON (worst case: a JSON string inside a string)
const g = run('upload', { meta: { customerId: c.id, name: 'g.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' });
Drive.files[g.id].description = JSON.stringify({ cust: CANARY });

// a พ.ร.บ. insured with a tax ID (= ID number of a person), made directly in the fake Drive
const { root } = loadBackend.last || {};
const rootId = Object.values(Drive.files).find(x => x.appProperties?.bimeyar === 'root').id;
const prbRootId = Drive.Files.create({ name: 'พ.ร.บ.', mimeType: 'application/vnd.google-apps.folder', parents: [rootId], appProperties: { bimeyar: 'prbroot' } }).id;
props.PRB_ROOT_ID = prbRootId;
Drive.Files.create({ name: 'TEST INSURED', mimeType: 'application/vnd.google-apps.folder', parents: [prbRootId], appProperties: { bimeyar: 'prbins', ik: 'x' },
  description: JSON.stringify({ name: 'TEST INSURED', taxId: '3999999999999', address: 'ins-addr' }) });
const pl = run('prbList', {}); assert.ok(JSON.stringify(pl).includes('3999999999999'), 'insured tax ID planted ' + JSON.stringify(pl).slice(0, 200));
TOKENS.push('3999999999999');
const ids = [c.id, v.id, f.id, inv.id, g.id, 'missing'];
const shapes = id => [{}, { id }, { id, cid: c.id, customerId: c.id }, { customerId: c.id, vehicleId: v.id },
  { ids: [id] }, { file: { id } }, { customer: { id } }, { vehicle: { id } }, { invoice: { id }, id }, { q: 'TEST' }, { q: '0899' }];

const leaks = [], seen = new Set();
const check = (who, action, req, res) => {
  const s = JSON.stringify(res);
  for (const tok of TOKENS) if (s.includes(tok)) leaks.push(`${who} ${action} ${JSON.stringify(req).slice(0, 80)} → ${tok}`);
};
const logErr = console.error; console.error = () => {};   // the backend logs every refused / bad request
let calls = 0;
for (const action of Object.keys(B.ACTIONS)) {
  for (const id of ids) for (const req of shapes(id)) {
    const key = action + JSON.stringify(req); if (seen.has(key)) continue; seen.add(key);
    let res; try { res = post('staff@example.com', action, req); } catch (e) { res = { thrown: String(e && e.message) }; }
    calls++; check('staff', action, req, res);
  }
}
console.error = logErr;
assert.deepEqual(leaks, [], 'hidden values reached Staff:\n' + leaks.join('\n'));

// the canaries are really there (otherwise the test proves nothing): the editor gets them
const ed = JSON.stringify(post('editor@example.com', 'list')) + JSON.stringify(post('editor@example.com', 'prbList'));
assert.ok(TOKENS.every(t => ed.includes(t)), 'editor sees the planted values');
// stored values were never changed by all those Staff calls
const now = JSON.parse(Drive.files[c.id].description);
for (const [k, val] of Object.entries(CANARY)) assert.equal(now[k], val, 'stored ' + k + ' unchanged');
assert.equal(JSON.parse(Drive.files[inv.id].description).cust.phone, CANARY.phone, 'old invoice phone unchanged');

// crafted write: Staff updates the old invoice with a cust object that has no phone (or a fake one)
post('staff@example.com', 'updateInvoice', { id: inv.id, invoice: { cust: { name: 'TEST CANARY', phone: '' }, status: 'paid' } });
post('staff@example.com', 'updateInvoice', { id: inv.id, invoice: { cust: { name: 'TEST CANARY', phone: '0811111111' } } });
assert.equal(JSON.parse(Drive.files[inv.id].description).cust.phone, CANARY.phone, 'Staff cannot clear / change the invoice phone');

// a Staff file edit that sends no note (note hidden) keeps the stored note
post('owner@example.com', 'staffHideSave', { hide: [...Object.keys(CANARY), 'note'] });
post('staff@example.com', 'updateFile', { file: { id: f.id, name: 'p.pdf', type: 'policy', expiry: '' } });
assert.equal(B.ACTIONS.list.run({}, owner, 'admin').files.find(x => x.id === f.id).note, 'fnote-canary', 'hidden file note kept');
// company data inside bill settings / records is never redacted (the insurer's tax ID and address print on bills)
assert.deepEqual(B.staffRedact('billGet', { insurer: { name: 'บริษัท ทดสอบ จำกัด', taxId: '0105555555555', address: 'co-addr' }, cust: { name: 'X', taxId: '1', phone: '2' } }, ['phone', 'idNo', 'address']),
  { insurer: { name: 'บริษัท ทดสอบ จำกัด', taxId: '0105555555555', address: 'co-addr' }, cust: { name: 'X' } });

// note + address hidden too: nothing of them reaches Staff either
post('owner@example.com', 'staffHideSave', { hide: [...Object.keys(CANARY), 'note', 'address'] });
console.error = () => {};
for (const action of ['list', 'getFile', 'thumbs', 'billList', 'prbList']) {
  for (const id of ids) {
    const res = post('staff@example.com', action, { id, ids: [id] });
    const s = JSON.stringify(res);
    for (const tok of ['addr-canary', 'note-canary', 'vnote-canary', 'fnote-canary']) assert.equal(s.includes(tok), false, `${action} leaks ${tok}`);
  }
}
console.log(`staff-canary: ${calls} Staff calls over ${Object.keys(B.ACTIONS).length} actions, no hidden value leaked`);
