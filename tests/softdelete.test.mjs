import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend, FOLDER } from './fake-drive.mjs';

const { B, Drive, props, root } = loadBackend('ACTIONS, assertCustomer, assertVehicle, assertFile, prbAssertFile, prbAssertInsured, doPost, testAuth: email => { verify = () => ({ email }); json = x => x; }');
const user = { email: 'owner@example.com', name: 'TEST' };
const run = (a, req = {}) => B.ACTIONS[a].run(req, user, 'admin');
const post = (email, action, req = {}) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
props.ACL = JSON.stringify({ 'admin@example.com': 'admin', 'editor@example.com': 'editor', 'viewer@example.com': 'viewer' });
for (const action of ['deleteCustomer', 'deleteVehicle', 'deleteFile', 'prbDelete', 'prbDeleteInsured']) {
  assert.equal(B.ACTIONS[action].need, 'admin');
  for (const email of ['editor@example.com', 'viewer@example.com']) assert.equal(post(email, action, { id: 'L:fake' }).error, 'role');
}
for (const action of ['histList', 'histRestore']) {
  assert.equal(B.ACTIONS[action].need, 'owner');
  for (const email of ['admin@example.com', 'editor@example.com', 'viewer@example.com']) assert.equal(post(email, action).error, 'role');
}
assert.equal(post(user.email, 'histList').ok, true);
assert.equal(Object.values(Drive.files).some(f => f.appProperties.bimeyar === 'history'), false, 'history reads create nothing');
const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST', plate: '99-9999' } });
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-9999', policyStart: '2026-12-01' } });
const f = run('upload', { data: 'VEVTVA==', meta: { name: 'TEST.pdf', customerId: c.id, vehicleId: v.id, slot: '5.1' } });
const writes = [], update = Drive.Files.update;
Drive.Files.update = (res, ...args) => { assert.notEqual(res.trashed, true); writes.push(res); return update(res, ...args); };
run('deleteFile', { id: f.id });
assert.equal(Drive.files[f.id].appProperties.del, '1');
assert.ok(Drive.files[f.id].appProperties.delAt && Drive.files[f.id].appProperties.delH);
assert.throws(() => B.assertFile(f.id), { code: 'deleted' });
assert.equal(run('list').files.length, 0);
run('histRestore', { id: Drive.files[f.id].appProperties.delH });
run('deleteVehicle', { id: v.id });
assert.throws(() => B.assertVehicle(v.id), { code: 'deleted' });
assert.throws(() => B.assertFile(f.id), { code: 'deleted' });
assert.equal(run('list').vehicles.length, 0);
assert.equal(run('list').files.length, 0);
assert.throws(() => run('upload', { data: 'VEVTVA==', meta: { customerId: c.id, vehicleId: v.id, slot: '1' } }), { code: 'deleted' });
assert.throws(() => run('saveVehicle', { vehicle: { id: v.id, note: 'TEST' } }), { code: 'deleted' });
run('histRestore', { id: Drive.files[v.id].appProperties.delH });
run('cnoInit', { order: [c.id] });
run('deleteCustomer', { id: c.id });
assert.throws(() => B.assertCustomer(c.id), { code: 'deleted' });
assert.throws(() => B.assertVehicle(v.id), { code: 'deleted' });
assert.throws(() => B.assertFile(f.id), { code: 'deleted' });
assert.equal(run('list').customers.length, 0);
assert.equal(run('list').files.length, 0);
const c2 = run('saveCustomer', { customer: { name: 'บริษัท ทดสอบ จำกัด' } });
assert.equal(c2.no, 2, 'deleted number remains reserved');
assert.throws(() => run('cnoSwap', { id: c2.id, from: 2, to: 1 }), { code: 'taken' });
run('deleteVehicle', { id: 'L:' + c2.id });
assert.equal(JSON.parse(Drive.files[c2.id].description).legacyHidden, '1');

const pr = Drive.Files.create({ name: 'TEST PRB', mimeType: FOLDER, parents: [root], appProperties: { bimeyar: 'prbroot' } });
props.PRB_ROOT_ID = pr.id;
const ins = Drive.Files.create({ name: 'ทดสอบ TEST', mimeType: FOLDER, parents: [pr.id], appProperties: { bimeyar: 'prbins' } });
const row = Drive.Files.create({ name: 'TEST.pdf', mimeType: 'application/pdf', parents: [ins.id], appProperties: { bimeyar: 'prb', kind: 'prb' } });
assert.throws(() => run('prbDeleteInsured', { id: ins.id }), { code: 'bad_request' });
run('prbDelete', { id: row.id });
assert.throws(() => B.prbAssertFile(row.id), { code: 'deleted' });
assert.equal(run('prbList').rows.length, 0);
run('prbDeleteInsured', { id: ins.id });
assert.throws(() => B.prbAssertInsured(ins.id), { code: 'deleted' });
assert.equal(run('prbList').insured.length, 0);
assert.ok(writes.length);
assert.equal(Object.values(Drive.files).some(f => f.trashed), false);
const source = readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8');
const trash = source.split('\n').filter(l => /trashed\s*:\s*true/.test(l));
// two temporary Google Docs of the old invoice builder + v5.8 convTrash (tmp copies only, see tests/convert-backend.test.mjs)
assert.equal(trash.length, 4, 'only temporary Google Docs and guarded backup retention may go to trash');
assert.equal(source.slice(source.indexOf('function convTrash'), source.indexOf('function convSweep')).split('\n').filter(l => /trashed: true \}, id\); \} catch \(e\) \{ return false; \}/.test(l)).length, 1, 'one guarded convTrash line');
assert.equal(trash.filter(l => /trashed: true \}, id\); \} catch \(e\) \{ return false; \} return true/.test(l)).length, 1, 'one guarded backupTrash line');
assert.ok(trash.every(l => /try \{ Drive.Files.update\(\{ trashed: true \}, (id|docId)\); \} catch/.test(l)));
console.log('softdelete: permissions, lists, assertions, numbering, PRB and no-trash checks passed');

/* v5.6 review fix: a deleted customer's shared files stop being public (anyone-with-the-link removed) */
{
  const c2 = run('saveCustomer', { customer: { name: 'ทดสอบ SHARE' } });
  const v2 = run('saveVehicle', { vehicle: { customerId: c2.id, plate: '99-9997', policyStart: '2026-12-01' } });
  const f2 = run('upload', { data: 'VEVTVA==', meta: { name: 'SHARE.pdf', customerId: c2.id, vehicleId: v2.id, slot: '1' } });
  run('shareFile', { id: f2.id });
  assert.equal(Drive.files[f2.id].appProperties.link, '1', 'shared');
  assert.ok(Drive.Permissions.list(f2.id).permissions.some(p => p.type === 'anyone'), 'public before the delete');
  run('deleteCustomer', { id: c2.id });
  assert.ok(!Drive.files[f2.id].appProperties.link, 'link tag removed');
  assert.equal(Drive.Permissions.list(f2.id).permissions.filter(p => p.type === 'anyone').length, 0, 'anyone permission removed');
  assert.equal(Drive.files[f2.id].trashed, undefined, 'never trashed');
  console.log('unshare on customer delete: ok');
}
