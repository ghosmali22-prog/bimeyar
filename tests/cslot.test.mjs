// Customer documents: synthetic Drive and IndexedDB only; no network or real customer data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend, FOLDER } from './fake-drive.mjs';
import { CSLOTS } from '../js/config.js';

let passed = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); passed++; };
const rejects = (fn, code = 'bad_request') => { assert.throws(fn, e => e.code === code); passed++; };
const rejectsAsync = async (fn, code = 'bad_request') => { await assert.rejects(fn, e => e.code === code); passed++; };
const { B, Drive, root } = loadBackend('ACTIONS, ownerOf, assertFile, assertCustomer, appChild, cslotDirVerified, aiEditOne, CSLOTS, CDOCS_NAME, ensureSubs, vehicleSlots, prbImportSource');
const A = B.ACTIONS, user = { email: 'owner@example.com' };
const run = (action, req = {}) => A[action].run(req, user, 'admin');
const customer = () => run('saveCustomer', { customer: { name: 'บริษัท ทดสอบ จำกัด' } });
const c = customer(), other = customer();
const cdocs = (id, create) => { B.assertCustomer(id); return B.appChild(id, 'cdocs', B.CDOCS_NAME, create === true); };
const cslot = (id, slot, create) => { B.assertCustomer(id); return B.cslotDirVerified(id, slot, create); };
const folder = (parent, name, tags = {}, mimeType = FOLDER) => Drive.Files.create({ name, mimeType, parents: [parent], appProperties: tags });
const file = parent => folder(parent, 'existing.pdf', { bimeyar: 'item', kind: 'file' }, 'application/pdf');
const upload = (meta = {}) => run('upload', { data: 'eA==', meta: { customerId: c.id, name: 'scan.pdf', type: 'id', mime: 'application/pdf', ...meta } });
const snap = () => JSON.stringify(Drive.files);
const cdirs = () => Object.values(Drive.files).filter(f => ['cdocs', 'cslot'].includes(f.appProperties?.bimeyar));
const old = file(c.id), oldState = structuredClone(Drive.files[old.id]);
const lookalike = folder(c.id, B.CDOCS_NAME);
const lookFile = file(lookalike.id);
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', ym: '2026-11' } });
const otherV = run('saveVehicle', { vehicle: { customerId: other.id, plate: '99-0001', ym: '2026-11' } });
eq(cdirs().length, 0, 'saving customers and vehicles creates no customer-document folders');
let before = snap();
run('list'); run('migrateFolders', { dryRun: true }); B.ensureSubs(c.id, true); B.vehicleSlots(v.id, false);
eq(cdocs(c.id, false), '', 'read of missing cdocs');
eq(cslot(c.id, 'id', false), '', 'read of missing cslot');
eq(cslot(c.id, 'id', 1), '', 'truthy values do not authorize creation');
eq(snap(), before, 'all read paths create and change nothing');
run('migrateFolders', { dryRun: false }); B.ensureSubs(c.id, false); B.vehicleSlots(v.id, true);
run('saveCustomer', { customer: { id: c.id, name: c.name } });
eq(cdirs().length, 0, 'migrations and customer saves never create cdocs');

const f = upload({ cslot: 'id', name: 'scan?.pdf', orig: 'original.pdf', note: 'test note', expiry: '2027-11-30' });
const cd = cdocs(c.id, false), slot = cslot(c.id, 'id', false);
eq(cdirs().length, 2, 'first upload creates only cdocs and the chosen slot');
eq([Drive.files[cd].name, Drive.files[cd].parents, Drive.files[cd].appProperties], [B.CDOCS_NAME, [c.id], { bimeyar: 'cdocs' }], 'cdocs name and tags');
eq([Drive.files[slot].name, Drive.files[slot].parents, Drive.files[slot].appProperties], [B.CSLOTS.id, [cd], { bimeyar: 'cslot', slot: 'id' }], 'cslot name and tags');
eq([f.cslot, f.folder, f.vehicleId, f.vslot, f.customerId, f.name, f.orig, f.note], ['id', '', '', '', c.id, 'scan.pdf', 'original.pdf', 'test note'], 'upload routing and metadata');
eq(Drive.files[f.id].appProperties, { bimeyar: 'item', kind: 'file', type: 'id', expiry: '2027-11-30', by: user.email, at: f.at }, 'same upload tags');
eq(upload({ cslot: 'id' }).name, 'scan (2).pdf', 'second upload reuses folders and makes the name unique');
eq(cdirs().length, 2, 'no duplicate folders');
eq(Drive.files[lookalike.id].appProperties, {}, 'untagged lookalike is never adopted');
eq(run('list').files.find(x => x.id === f.id).cslot, 'id', 'list includes cslot files');
eq(run('list').files.find(x => x.id === old.id).cslot, '', 'legacy files have an empty cslot');
eq(B.ownerOf(Drive.files[f.id]), { customer: c.id, slot: '', cslot: 'id' }, 'owner validates the full chain');
rejects(() => B.assertFile(lookFile.id), 'not_found');
for (const s of CSLOTS) eq(B.CSLOTS[s.slot], s.th, 'frontend and backend slot names match');
for (const bad of ['unknown', 'constructor', '__proto__', null, false, 0, {}, ['id']]) rejects(() => upload({ cslot: bad }));
for (const conflict of [{ vehicleId: v.id }, { slot: '1' }, { folder: 'docs' }, { kind: 'invoice' }, { invoice: 'TEST' }]) rejects(() => upload({ cslot: 'cert', ...conflict }));
rejects(() => upload({ cslot: 'id', customerId: lookalike.id }), 'not_found');
before = snap();
rejects(() => run('createInvoice', { invoice: { customerId: c.id, cslot: 'cert' } }));
eq(snap(), before, 'invoice creation is rejected before writes');

// Duplicated tagged folders are readable, but new writes deterministically reuse the oldest.
const dupCd = folder(c.id, 'duplicate', { bimeyar: 'cdocs' });
const dupSlot = folder(cd, 'duplicate', { bimeyar: 'cslot', slot: 'id' });
const duplicateFile = file(dupSlot.id);
eq(cdocs(c.id, true), cd, 'oldest cdocs wins');
eq(cslot(c.id, 'id', true), slot, 'oldest cslot wins');
eq(run('list').files.find(x => x.id === duplicateFile.id).cslot, 'id', 'valid duplicate branches remain visible');
const untaggedSlot = folder(cd, B.CSLOTS.cert);
const cert = upload({ cslot: 'cert' }), nm = upload({ cslot: 'nm' });
eq(Drive.files[untaggedSlot.id].appProperties, {}, 'untagged slot never adopted');
eq(Drive.files[Drive.files[cert.id].parents[0]].name, B.CSLOTS.cert, 'certificate folder name');
eq(Drive.files[Drive.files[nm.id].parents[0]].name, B.CSLOTS.nm, 'non-motor folder name');

// Invalid chains must be refused by both direct file access and listing.
const invalid = [];
for (const parent of [lookalike.id, c.id, root, dupCd.id]) {
  const invalidSlot = folder(parent, B.CSLOTS.id, { bimeyar: 'cslot', slot: parent === dupCd.id ? 'bad' : 'id' });
  invalid.push(file(invalidSlot.id));
}
const fakeCd = folder(c.id, B.CDOCS_NAME, { bimeyar: 'cdocs' }, 'text/plain');
invalid.push(file(folder(fakeCd.id, B.CSLOTS.id, { bimeyar: 'cslot', slot: 'id' }).id));
invalid.push(file(folder(cd, B.CSLOTS.id, { bimeyar: 'cslot', slot: 'id' }, 'text/plain').id));
for (const x of invalid) {
  rejects(() => B.assertFile(x.id), 'not_found');
  eq(run('list').files.some(f => f.id === x.id), false, 'list excludes invalid chains');
}
Drive.Files.update({ trashed: true }, cd);
rejects(() => B.ownerOf(Drive.files[f.id]), 'not_found');
rejects(() => run('moveFile', { id: f.id, folder: 'docs' }), 'not_found');
eq(run('list').files.some(x => x.id === f.id), false, 'trashed cdocs are excluded');
Drive.Files.update({ trashed: false }, cd);
Drive.Files.update({ trashed: true }, slot);
rejects(() => B.ownerOf(Drive.files[f.id]), 'not_found');
Drive.Files.update({ trashed: false }, slot);
const otherFile = upload({ customerId: other.id, cslot: 'id' });
const otherSlot = Drive.files[otherFile.id].parents[0];
rejects(() => run('moveFile', { id: f.id, cslot: otherSlot }));
rejects(() => run('moveFile', { id: f.id, vehicleId: otherV.id, slot: '1' }));
rejects(() => run('moveFile', { id: f.id, cslot: 'id', vehicleId: otherV.id }));

const movable = upload({ vehicleId: v.id, slot: '1', name: 'move.pdf', note: 'Keep this note', orig: 'original-move.pdf' });
const moveDescription = Drive.files[movable.id].description;
eq(run('moveFile', { id: movable.id, cslot: 'cert' }).cslot, 'cert', 'move from vehicle into cslot');
eq(Drive.files[movable.id].description, moveDescription, 'move into cslot leaves description unchanged');
eq(run('moveFile', { id: movable.id, vehicleId: v.id, slot: '5.5' }).cslot, '', 'move out into vehicle clears cslot');
run('moveFile', { id: movable.id, cslot: 'id' });
eq(run('moveFile', { id: movable.id, folder: 'docs' }).folder, 'docs', 'move out into v3 folder');
eq(run('list').files.find(x => x.id === movable.id).cslot, '', 'list clears cslot after move out');
eq(Drive.files[movable.id].description, moveDescription, 'moves out of and between cslots leave description unchanged');
const fresh = customer(), freshFile = file(fresh.id);
run('moveFile', { id: freshFile.id, cslot: 'nm' });
eq(Drive.files[freshFile.id].description, undefined, 'moving a file without a description does not add one');
eq(B.ownerOf(Drive.files[freshFile.id]), { customer: fresh.id, slot: '', cslot: 'nm' }, 'first move lazily creates its own customer folders');
const inv = file(c.id);
Drive.Files.update({ appProperties: { kind: 'invoice' }, description: '{"no":"TEST"}' }, inv.id);
before = snap();
rejects(() => run('moveFile', { id: inv.id, cslot: 'nm' }));
eq(snap(), before, 'invoice move refusal makes no changes');
before = snap();
eq(run('moveNew', { batch: 'MOVECSLOT', items: [{ id: f.id, vehicleId: v.id, slot: '1', name: 'changed.pdf' }] }).rows[0].status, 'cslot', 'move tool skips customer files');
eq(run('aiEditApply', { batch: 'aiCSLOT01', customerId: c.id, items: [{ id: f.id, vehicleId: v.id, slot: '1', name: 'changed.pdf' }] }).rows[0].status, 'cslot', 'AI refuses customer file moves');
eq(snap(), before, 'bulk tools did not move or rename the cslot file');
eq(run('aiEditApply', { batch: 'aiCSLOT02', customerId: c.id, items: [{ id: f.id, name: 'renamed.pdf' }] }).rows[0].moved, false, 'AI rename-only allowed');
eq(Drive.files[f.id].parents, [slot], 'rename preserves cslot');
eq(run('aiEditUndo', { batch: 'aiCSLOT02' }).done, 1, 'rename can be undone');
eq(Drive.files[f.id].name, f.name, 'undo restores name');
eq(Drive.files[old.id], oldState, 'existing unrelated file never moved or renamed');

// A supplied customer destination is invalid even when empty or otherwise falsy.
for (const id of [f.id, movable.id]) {
  for (const value of ['id', '', undefined, null, false, 0, {}, ['id']]) {
    before = snap();
    const item = { id, cslot: value, name: 'must-not-change.pdf' };
    rejects(() => B.aiEditOne(id, item, 'aiCSLOT03', c.id));
    eq(run('aiEditApply', { batch: 'aiCSLOT03', customerId: c.id, items: [item] }).rows[0].status, 'error', 'AI action rejects an explicit cslot');
    eq(snap(), before, 'rejected AI destination changes nothing');
  }
}

// Direct restore requests must respect a manual move into customer documents.
const restoreFile = upload({ folder: 'docs', name: 'before-restore.pdf' });
eq(run('moveNew', { batch: 'MOVECSLOT2', items: [{ id: restoreFile.id, vehicleId: v.id, slot: '1', name: 'after-move.pdf' }] }).rows[0].status, 'ok', 'move tool records original name and folder');
Drive.Files.update({}, restoreFile.id, null, { addParents: slot, removeParents: Drive.files[restoreFile.id].parents[0] });
eq(run('restorePlan').some(x => x.id === restoreFile.id), false, 'restore plan excludes the manually moved cslot file');
const restored = run('restoreNames', { batch: 'RESTCSLOT1', items: [{ id: restoreFile.id, back: true }] }).rows[0];
eq([restored.status, restored.name, restored.moved], ['ok', 'before-restore.pdf', false], 'restore permits renaming but refuses moving out of cslot');
eq(Drive.files[restoreFile.id].parents, [slot], 'restore leaves manually moved file in id folder');

const prbSource = upload({ vehicleId: v.id, slot: '3', name: 'prb.pdf' });
eq(run('prbImportPlan').map(x => x.id), [prbSource.id], 'PRB import only includes vehicle folder 3');
rejects(() => B.prbImportSource(f.id));
before = snap(); run('list'); cslot(c.id, 'id', false);
eq(snap(), before, 'reads of existing cslots also change nothing');
run('deleteCustomer', { id: c.id });
for (const id of [cd, slot, f.id, cert.id, nm.id]) eq(Drive.Files.get(id).trashed, false, 'customer deletion leaves the cslot subtree intact');
eq(Drive.Files.get(otherFile.id).trashed, false, 'another customer remains intact');

// Resolve the root before locking, even when its cached id needs to be recovered.
{
  const locked = loadBackend('ACTIONS, LockService, PropertiesService');
  const actions = locked.B.ACTIONS;
  const customer = actions.saveCustomer.run({ customer: { name: 'Lock order test' } }, user);
  const source = locked.Drive.Files.create({ name: 'move.pdf', mimeType: 'application/pdf', parents: [customer.id], appProperties: { bimeyar: 'item', kind: 'file' } });
  let held = false, acquisitions = 0;
  locked.B.LockService.getScriptLock = () => ({
    waitLock() { assert.equal(held, false, 'script lock must not be acquired re-entrantly'); held = true; acquisitions++; },
    releaseLock() { held = false; },
  });
  const scriptProperties = locked.B.PropertiesService.getScriptProperties;
  locked.B.PropertiesService.getScriptProperties = () => {
    const properties = scriptProperties();
    return { ...properties, getProperty(key) {
      if (key === 'ROOT_ID' && acquisitions > 1) assert.equal(held, false, 'root must not be resolved inside the folder lock');
      return properties.getProperty(key);
    } };
  };
  for (const action of ['upload', 'moveFile']) {
    delete locked.props.ROOT_ID;
    acquisitions = 0;
    const result = action === 'upload'
      ? actions.upload.run({ data: 'eA==', meta: { customerId: customer.id, cslot: 'id', name: 'scan.pdf' } }, user)
      : actions.moveFile.run({ id: source.id, cslot: 'nm' }, user);
    eq(result.cslot, action === 'upload' ? 'id' : 'nm', action + ' succeeds with a non-reentrant lock');
    eq(acquisitions, action === 'upload' ? 3 : 1, action + ' serializes mutations without reacquiring the script lock');
    eq(held, false, action + ' releases its locks');
  }
}

// LocalStore uses the real methods with an asynchronous, structured-cloning IndexedDB stand-in.
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { LocalStore } = await import('../js/store-local.js');
const local = new LocalStore(), stores = {};
local.s = name => {
  const data = stores[name] ||= new Map();
  const request = fn => { const r = {}; queueMicrotask(() => { r.result = structuredClone(fn()); r.onsuccess(); }); return r; };
  return { get: id => request(() => data.get(id)), getAll: () => request(() => [...data.values()]), put: (v, id = v.id) => request(() => { data.set(id, structuredClone(v)); return id; }), delete: id => request(() => data.delete(id)) };
};
const lc = await local.saveCustomer({ name: 'บริษัท ทดสอบ จำกัด' });
const lv = await local.saveVehicle({ customerId: lc.id, plate: '99-9999' });
const blob = new Blob(['test'], { type: 'application/pdf' });
const lm = { customerId: lc.id, name: 'scan.pdf', cslot: 'id' };
const lf = await local.addFile(blob, lm);
eq([lf.cslot, lf.folder, lf.vehicleId, lf.vslot], ['id', '', '', ''], 'local cslot upload');
eq((await local.addFile(blob, lm)).name, 'scan (2).pdf', 'local name uniqueness within cslot');
eq((await local.addFile(blob, { ...lm, cslot: 'cert' })).name, 'scan.pdf', 'different cslots have separate names');
await rejectsAsync(() => local.addFile(blob, { ...lm, vehicleId: v.id }));
await rejectsAsync(() => local.addFile(blob, { ...lm, cslot: 'bad' }));
await rejectsAsync(() => local.addFile(blob, { ...lm, kind: 'invoice' }));
await rejectsAsync(() => local.addFile(blob, { ...lm, customerId: 'missing' }), 'not_found');
eq((await local.moveFile(lf.id, { cslot: 'nm' })).cslot, 'nm', 'local move between cslots');
eq((await local.moveFile(lf.id, { vehicleId: lv.id, slot: '1' })).cslot, '', 'local move to vehicle clears cslot');
eq((await local.moveFile(lf.id, { cslot: 'id' })).vehicleId, '', 'local move clears vehicle');
eq((await local.moveFile(lf.id, 'docs')).cslot, '', 'local move to v3 clears cslot');
await local.moveFile(lf.id, { cslot: 'id' });
eq((await local.moveNew('MOVECSLOT', [{ id: lf.id, vehicleId: v.id, slot: '1' }])).rows[0].status, 'cslot', 'local bulk move skips cslot');
eq((await local.aiEditApply('aiCSLOT01', lc.id, [{ id: lf.id, vehicleId: v.id, slot: '1' }])).rows[0].status, 'cslot', 'local AI move skips cslot');
eq((await local.aiEditApply('aiCSLOT02', lc.id, [{ id: lf.id, name: 'rename.pdf' }])).rows[0].status, 'ok', 'local AI rename is allowed');
eq((await local.loadAll()).files.find(x => x.id === lf.id).cslot, 'id', 'local rename keeps cslot');
const li = await local.addFile(blob, { customerId: lc.id, name: 'invoice.pdf', invoice: 'TEST' });
await rejectsAsync(() => local.moveFile(li.id, { cslot: 'cert' }));
await rejectsAsync(() => local.createInvoice({ cslot: 'nm' }));
eq((await local.loadAll()).files.find(x => x.id === li.id).cslot, '', 'old local files have empty cslot');
await local.deleteCustomer(lc.id);
eq((await local.loadAll()).files.length, 0, 'local deletion removes customer files');

// Exercise remote payloads without authentication or network access.
const remoteSource = readFileSync(new URL('../js/store-remote.js', import.meta.url), 'utf8');
const remoteClass = remoteSource.slice(remoteSource.indexOf('export class ApiStore')).replace('export class', 'class');
const calls = [];
const ApiStore = new Function('call', 'b64', 'MAX_UPLOAD_MB', remoteClass + '\nreturn ApiStore;')((action, req) => { calls.push({ action, req }); return req; }, async () => 'eA==', 25);
const remote = new ApiStore();
await remote.addFile(blob, lm);
eq(calls.at(-1).req.meta.cslot, 'id', 'remote upload passes cslot');
await remote.addFile(blob, { customerId: lc.id });
eq(calls.at(-1).req.meta.cslot, '', 'remote legacy upload sends empty cslot');
await remote.moveFile('test', { cslot: 'nm' });
eq(calls.at(-1), { action: 'moveFile', req: { id: 'test', cslot: 'nm' } }, 'remote cslot move payload');
await remote.moveFile('test', { vehicleId: v.id, slot: '1' });
eq(calls.at(-1).req, { id: 'test', vehicleId: v.id, slot: '1' }, 'remote vehicle moves preserved');
await remote.moveFile('test', 'docs');
eq(calls.at(-1).req, { id: 'test', folder: 'docs' }, 'remote v3 moves preserved');
console.log(`All ${passed} customer-slot tests passed.`);
