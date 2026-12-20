import assert from 'node:assert/strict';
import { loadBackend } from './fake-drive.mjs';

const { B, Drive, props, root } = loadBackend('ACTIONS, doPost, backupRun, backupPreview, backupRestore, backupDir, backupTrash, testAuth: email => { verify = () => ({ email }); json = x => x; }, spyGetFile: fn => { const orig = DriveApp.getFileById; DriveApp.getFileById = id => { fn(id); return orig(id); }; }');
const owner = { email: 'owner@example.com', name: 'TEST' };
props.ACL = JSON.stringify({ 'staff@example.com': 'staff', 'editor@example.com': 'editor' });
const post = (email, action, req = {}) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
const customer = B.ACTIONS.saveCustomer.run({ customer: { name: 'TEST CUSTOMER' } }, owner, 'admin');
Drive.files[customer.id].description = JSON.stringify({ phone: '0899999999', email: 'canary@example.invalid', lineId: 'canaryline', contact2: 'canary2', idNo: '1999999999999', address: 'address-canary', note: 'note-canary' });

let response = post('staff@example.com', 'list');
assert.equal(response.ok, true);
for (const token of ['0899999999', 'canary@example.invalid', 'canaryline', 'canary2', '1999999999999']) assert.equal(JSON.stringify(response).includes(token), false, token + ' redacted from list');
assert.equal(response.data.customers[0].address, 'address-canary', 'address is visible by default');
assert.equal(post('owner@example.com', 'staffHideSave', { hide: ['phone', 'address', 'phone', 'forged'] }).data.hide.includes('address'), true);
response = post('staff@example.com', 'list');
assert.equal(JSON.stringify(response).includes('address-canary'), false, 'configured address is redacted');
assert.equal(post('editor@example.com', 'list').data.customers[0].phone, '0899999999', 'editor response is unchanged');

for (const field of ['phone']) {
  for (const value of ['', 'x']) {
    post('staff@example.com', 'saveCustomer', { customer: { id: customer.id, name: 'TEST CUSTOMER', [field]: value } });
    assert.equal(JSON.parse(Drive.files[customer.id].description)[field], '0899999999', 'hidden existing field cannot be overwritten');
  }
}
const created = post('staff@example.com', 'saveCustomer', { customer: { name: 'NEW TEST', phone: 'new-phone-canary' } });
assert.equal(created.ok, true);
assert.equal(JSON.parse(Drive.files[created.data.id].description).phone, 'new-phone-canary', 'new customers may include hidden fields');
assert.equal(JSON.stringify(created).includes('new-phone-canary'), false, 'new customer response is redacted');
assert.equal(post('staff@example.com', 'me').data.staff, 1);
assert.deepEqual(post('staff@example.com', 'me').data.hide, ['phone', 'address']);

// Backup content is records-only, restoration checks the preview value, and its guarded trash helper rejects customer files.
const veh = B.ACTIONS.saveVehicle.run({ vehicle: { customerId: customer.id, plate: '99-1234', ym: '2026-12' } }, owner, 'admin');
const fRoot = B.ACTIONS.upload.run({ meta: { customerId: customer.id, name: 'root.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }, owner, 'admin');
const fSub = B.ACTIONS.upload.run({ meta: { customerId: customer.id, folder: 'policy', name: 'sub.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }, owner, 'admin');
const fSlot1 = B.ACTIONS.upload.run({ meta: { customerId: customer.id, vehicleId: veh.id, slot: '1', name: 'slot1.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }, owner, 'admin');
const fSlot55 = B.ACTIONS.upload.run({ meta: { customerId: customer.id, vehicleId: veh.id, slot: '5.5', name: 'slot55.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }, owner, 'admin');
const fCslot = B.ACTIONS.upload.run({ meta: { customerId: customer.id, cslot: 'id', name: 'cid.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }, owner, 'admin');
const outsideDir = Drive.Files.create({ name: 'outside', mimeType: 'application/vnd.google-apps.folder', parents: [root] });
const fOrphan = Drive.Files.create({ name: 'orphan.pdf', mimeType: 'application/pdf', parents: [outsideDir.id], appProperties: { bimeyar: 'item', kind: 'file', type: 'other' } });

let getIds = [], getFileCalls = 0;
const origFilesGet = Drive.Files.get;
Drive.Files.get = (...args) => { getIds.push(args[0]); return origFilesGet(...args); };
B.spyGetFile(() => { getFileCalls++; });

const backup = B.backupRun();
Drive.Files.get = origFilesGet;
const dirId = B.backupDir(false);
const unexpectedGets = getIds.filter(id => id !== root && id !== dirId && id !== backup.id && Drive.files[id]?.parents?.[0] !== root);
assert.deepEqual(unexpectedGets, [], 'backupRun must not make per-file/vehicle/folder Files.get calls');
assert.equal(getIds.filter(id => id === customer.id || id === veh.id || id === outsideDir.id || id === fOrphan.id).length, 0, 'backupRun must not call Files.get on customer/vehicle/orphan items');
assert.equal(getFileCalls, 0, 'backupRun without bills should not call DriveApp.getFileById');

const backupFile = Drive.files[backup.id];
const saved = JSON.parse(Buffer.from(Drive.blobs[backup.id]).toString('utf8'));
assert.equal(saved.v, 1);
assert.ok(saved.items.some(x => x.type === 'customer' && x.id === customer.id));
assert.equal(saved.items.find(x => x.type === 'vehicle' && x.id === veh.id)?.cid, customer.id, 'vehicle cid resolves to customer id');
for (const uf of [fRoot, fSub, fSlot1, fSlot55, fCslot]) {
  assert.equal(saved.items.find(x => x.type === 'file' && x.id === uf.id)?.cid, customer.id, `${uf.name} resolves to customer id`);
}
assert.equal(saved.items.some(x => x.id === fOrphan.id), false, 'outside/unresolvable file is skipped');
assert.ok(!JSON.stringify(saved).includes('VEVTVA=='), 'backup has no file payload');

assert.equal(backupFile.appProperties.at, saved.at, 'backup file stores at in appProperties');
assert.equal(backup.at, saved.at, 'backupMeta returns at from appProperties');

const backup2 = B.backupRun();
assert.equal(backup2.id, backup.id, 'same-day backup updates existing file');
const saved2 = JSON.parse(Buffer.from(Drive.blobs[backup.id]).toString('utf8'));
assert.equal(Drive.files[backup.id].appProperties.at, saved2.at, 'same-day update refreshes appProperties.at');

Drive.files[backup.id].size = '4321';
getFileCalls = 0;
let statusRes = post('owner@example.com', 'backupStatus');
assert.equal(statusRes.ok, true);
assert.equal(statusRes.data.last.at, saved2.at);
assert.equal(statusRes.data.last.size, 4321);
assert.equal(getFileCalls, 0, 'backupStatus must not download backup files');

delete Drive.files[backup.id].appProperties.at;
delete Drive.files[backup.id].size;
getFileCalls = 0;
statusRes = post('owner@example.com', 'backupStatus');
assert.equal(statusRes.ok, true);
assert.equal(statusRes.data.last.at, Drive.files[backup.id].createdTime);
assert.equal(statusRes.data.last.size, 0);
assert.equal(getFileCalls, 0, 'backupStatus fallback must not download backup files');
const customerJson = JSON.parse(Drive.files[customer.id].description);
customerJson.phone = 'changed-phone';
Drive.Files.update({ description: JSON.stringify(customerJson) }, customer.id);
const diff = B.backupPreview(backup.id).items.find(x => x.type === 'customer' && x.id === customer.id && x.field === 'phone');
assert.ok(diff);
const restored = B.backupRestore({ id: backup.id, keys: [diff.key], now: { [diff.key]: diff.now } }, owner);
assert.equal(JSON.parse(Drive.files[customer.id].description).phone, '0899999999');
assert.equal(B.ACTIONS.histRestore.run({ id: restored.id }, owner).entry.kind, 'restore');
assert.equal(JSON.parse(Drive.files[customer.id].description).phone, 'changed-phone', 'backup restore has an undo history entry');
assert.equal(B.backupTrash(customer.id, B.backupDir(false)), false, 'customer data cannot reach backup retention trash');
assert.equal(Drive.files[customer.id].trashed, undefined);

const denied = ['deleteCustomer','deleteVehicle','deleteFile','histList','histRestore','renameFiles','moveNew','restoreNames','cnoSwap','aclSet','aclRemove','billSettingsSave','blSeqReset','prbSeqReset','staffHideSave','backupRestore','backupNow','shareFile','prbShare','aiEditApply','aiEditUndo'];
for (const action of denied) assert.equal(post('staff@example.com', action, { id: 'missing' }).error, 'role', action);
for (const action of ['shareFile','prbShare','aiEditApply','aiEditUndo']) assert.equal(B.ACTIONS[action].need, 'editor');
{ // v6.0: a role the backend does not know (e.g. a typo, or 'staff' seen by an old version) never passes a rank check
  const keep = props.ACL;
  props.ACL = JSON.stringify({ ...JSON.parse(keep), 'odd@example.com': 'superuser' });
  for (const action of ['me', 'list', 'deleteCustomer', 'aclSet']) assert.equal(post('odd@example.com', action, { id: 'missing' }).error, 'forbidden', 'unknown role ' + action);
  props.ACL = keep;
}
// v6.0: Staff may remove a public link (it only reduces exposure); it is logged with role staff, not restorable
{
  const up = B.ACTIONS.upload.run({ meta: { customerId: customer.id, name: 'shared.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }, owner, 'admin');
  post('owner@example.com', 'shareFile', { id: up.id });
  assert.equal(post('staff@example.com', 'unshareFile', { id: up.id }).ok, true, 'staff may unshare');
  assert.equal(Drive.Permissions.list(up.id).permissions.some(p => p.type === 'anyone'), false, 'public link removed');
  const h = post('owner@example.com', 'histList', { role: 'staff' }).data;
  const line = (h.items || h).find(e => e.kind === 'unshare' && e.target.id === up.id);
  assert.ok(line, 'unshare is in the Staff history');
  assert.equal(line.role, 'staff'); assert.equal(line.by, 'staff@example.com'); assert.equal(line.target.label, 'shared.pdf');
  assert.equal(post('owner@example.com', 'histRestore', { id: line.id }).error, 'not_restorable', 'an unshare is never re-shared from history');
  const before = JSON.stringify(post('owner@example.com', 'histList', {}).data).split('"unshare"').length;
  post('staff@example.com', 'unshareFile', { id: up.id });   // nothing to remove: no extra line
  assert.equal(JSON.stringify(post('owner@example.com', 'histList', {}).data).split('"unshare"').length, before, 'no line when there was no link');
}
console.log('staff: role gates, hide settings, output redaction, and protected writes passed');
