// v6.1: change marker + light check, two people at once, "sent twice = saved once", roles. Synthetic data only.
// Run: node tests/sync.test.mjs
import assert from 'node:assert/strict';
import { lab, file } from './store-lab.mjs';
import { applyNews, Revs, nextDelay, lease } from '../js/live.js';
import { Saver, limiter, newUid } from '../js/saver.js';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (a, m) => { assert.ok(a, m); n++; };
const rejects = async (f, code, m) => { let e = null; try { await f(); } catch (x) { e = x; } assert.ok(e, m + ': must be refused'); assert.equal(e.code, code, m); n++; return e; };
const logErr = console.error; console.error = () => { };   // refused requests are logged by the backend

/* ---- every action is classified: it changes shared data (CHANGES) or it does not (here) ---- */
{
  const { B } = lab();
  const QUIET = ['staffHideGet', 'backupStatus', 'backupSet', 'backupNow', 'backupPreview', 'histList', 'prbList', 'prbGetFile', 'prbSeqReset', 'prbImportPlan', 'me', 'boot', 'sync', 'vehicleFolders',
    'createDeviceSession', 'listMySessions', 'revokeSession', 'listAllSessions', 'revokeAny', 'list', 'aiEditList', 'restorePlan', 'oldFolders', 'getFile', 'convertFile', 'thumbs', 'getSettings',
    'billAiRead', 'aiExtract', 'aiUsage', 'aclList', 'avatarList', 'avatarGet', 'bgGet', 'bgSet', 'bgRemove', 'billSettingsGet', 'billList', 'billGet', 'blSeqReset', 'billLayoutGet', 'billLayoutSave', 'prefsGet', 'prefsSave',
    'billDraftCheck', 'quoteData', 'incomeList', 'incomeHist', 'lapseList'];
  const missing = Object.keys(B.ACTIONS).filter(a => !B.CHANGES[a] && !QUIET.includes(a));
  eq(missing, [], 'NEW ACTION: add one line to CHANGES in backend/Code.gs if it changes data other people see, else to QUIET in this test');
  eq(Object.keys(B.CHANGES).filter(a => !B.ACTIONS[a]), [], 'CHANGES names only real actions');
  eq(Object.keys(B.CHANGES).filter(a => QUIET.includes(a)), [], 'an action is in one list only');
}

/* ---- two people: B sees A's save with a light check, only the changed records are fetched ---- */
const L = lab(), A = L.store('owner'), E = L.store('editor');
await A.init(); eq(L.log.at(-1)[1], 'boot', 'sign-in and list in one request'); ok(A.fast, 'the backend says it knows the light check');
await A.loadAll(); eq(L.log.length, 1, 'the first list comes from the same request');
const c = await A.saveCustomer({ name: 'ทดสอบ หนึ่ง', phone: '0800000001' }), c2 = await A.saveCustomer({ name: 'ทดสอบ สอง' });
const v = await A.saveVehicle({ customerId: c.id, plate: '99-1111', policyStart: '2026-05-01', policyExpiry: '2027-05-01' });
const f = await A.addFile(file(), { name: 'a.pdf', customerId: c.id, vehicleId: v.id, slot: '1', type: 'policy', uid: newUid() });
await E.init(); const SE = await E.loadAll(); SE.invoices ||= [];
eq([SE.customers.length, SE.vehicles.length, SE.files.length], [2, 1, 1], 'the list is complete');
eq(E.revs.n, A.revs.n, "A's own saves count as known");
const news0 = await E.sync(E.revs.n); eq([news0.rev, news0.customers], [E.revs.n, undefined], 'nothing new');
let gets = 0; const g0 = L.Drive.Files.get, l0 = L.Drive.Files.list; L.Drive.Files.get = (...a) => { gets++; return g0(...a); }; L.Drive.Files.list = (...a) => { gets++; return l0(...a); };
const p0 = L.props; let reads = 0;
{ // the quick answer needs no Drive call and no Script Property
  const r = await E.sync(E.revs.n); eq([Object.keys(r), gets], [['rev'], 0], 'quick answer: only the number, no Drive call');
}
L.Drive.Files.get = g0; L.Drive.Files.list = l0;
await A.saveVehicle({ id: v.id, color: 'แดง' }, { base: { color: '' }, lite: true });
const n1 = await E.sync(E.revs.n);
eq([n1.vehicles.map(x => [x.id, x.color]), n1.customers, n1.files, n1.full], [[[v.id, 'แดง']], [], [], undefined], 'only the changed vehicle');
SE.vehicles[0].folders = { keep: 1 };
applyNews(SE, n1); eq([SE.vehicles.length, SE.vehicles[0].color, SE.vehicles[0].plate, SE.vehicles[0].folders], [1, 'แดง', '99-1111', { keep: 1 }], 'merged by id');
E.revs.reset(n1.rev);

/* ---- the same field changed by two people: nothing is overwritten, both values come back ---- */
await A.saveVehicle({ id: v.id, insurer: 'INS-A' }, { base: { insurer: '' }, lite: true });
const e1 = await rejects(() => E.saveVehicle({ id: v.id, insurer: 'INS-B', brand: 'BR' }, { base: { insurer: '', brand: '' }, lite: true }), 'edit_conflict', 'same field');
eq([e1.fields, e1.by], [[{ k: 'insurer', was: '', now: 'INS-A', mine: 'INS-B' }], 'owner@example.com'], 'both values and who');
const now = () => JSON.parse(L.Drive.files[v.id].description);
eq([now().insurer, now().brand], ['INS-A', undefined], 'the whole save stopped: nothing half-saved');
await E.saveVehicle({ id: v.id, brand: 'BR' }, { base: { brand: '' }, lite: true });
eq([now().insurer, now().brand], ['INS-A', 'BR'], 'another field: both changes stay');
await E.saveVehicle({ id: v.id, insurer: 'INS-B' }, { base: { insurer: 'INS-A' }, lite: true }); eq(now().insurer, 'INS-B', 'after the choice "my value"');
await A.saveCustomer({ id: c.id, phone: '0800000002' }, { base: { phone: '0800000001' } });
eq(L.Drive.files[c.id].name, 'ทดสอบ หนึ่ง', 'an edit without the name keeps the name');
await rejects(() => E.saveCustomer({ id: c.id, phone: '0800000003' }, { base: { phone: '0800000001' } }), 'edit_conflict', 'customer');
await rejects(() => E.saveCustomer({ id: c.id, name: '' }), 'bad_request', 'an empty name is still refused');
{ // an edit whose answer was lost: sending the same again is not a conflict with oneself
  L.net.drop = 'saveVehicle'; await rejects(() => E.saveVehicle({ id: v.id, model: 'M1' }, { base: { model: '' }, lite: true }), 'network', 'edit answer lost'); L.net.drop = null;
  await E.saveVehicle({ id: v.id, model: 'M1' }, { base: { model: '' }, lite: true }); eq(now().model, 'M1', 'the same edit again');
}
// a file is sent whole: fields this person did not touch keep the other person's value
await A.updateFile({ id: f.id, name: 'a.pdf', type: 'policy', expiry: '2027-05-01', note: '' }, { base: { name: 'a.pdf', type: 'policy', expiry: '', note: '' } });
const u2 = await E.updateFile({ id: f.id, name: 'b.pdf', type: 'policy', expiry: '', note: '' }, { base: { name: 'a.pdf', type: 'policy', expiry: '', note: '' } });
eq([u2.name, u2.expiry], ['b.pdf', '2027-05-01'], "only the name changed, the other person's date stays");

/* ---- sent twice = saved once ---- */
const filesNow = () => Object.values(L.Drive.files).filter(x => x.appProperties?.kind === 'file' && !x.appProperties.del).length;
{
  const before = filesNow(), uid = newUid(), meta = { name: 'x.pdf', customerId: c.id, vehicleId: v.id, slot: '2', type: 'policy', uid };
  L.net.drop = 'upload'; await rejects(() => E.addFile(file('X'), meta), 'network', 'the answer is lost'); L.net.drop = null;
  eq(filesNow(), before + 1, 'but the file was saved');
  const r = await E.addFile(file('X'), { ...meta, retry: true });
  eq([filesNow(), r.name, r.vehicleId, r.vslot], [before + 1, 'x.pdf', v.id, '2'], 'sent again: the saved file comes back, no second one');
  delete L.cache['up:' + uid];
  await E.addFile(file('X'), { ...meta, retry: true }); eq(filesNow(), before + 1, 'also when the cache was emptied (tag on the file)');
  const uid2 = newUid(); L.cache['up:' + uid2] = 'busy';
  await rejects(() => E.addFile(file('X'), { ...meta, uid: uid2, retry: true }), 'busy', 'the first request is still running');
  L.net.fail = 'upload'; const uid3 = newUid(); await rejects(() => E.addFile(file('Y'), { ...meta, uid: uid3 }), 'network', 'never arrived'); L.net.fail = null;
  await E.addFile(file('Y'), { ...meta, uid: uid3, retry: true }); eq(filesNow(), before + 2, 'sent again: saved');
  // the server stops before the file was made: the same uid can be used at once
  const cr = L.Drive.Files.create; L.Drive.Files.create = () => { throw new Error('Drive down'); };
  const uid4 = newUid(); await rejects(() => E.addFile(file('Z'), { ...meta, uid: uid4 }), 'server', 'Drive error'); L.Drive.Files.create = cr;
  await E.addFile(file('Z'), { ...meta, uid: uid4, retry: true }); eq(filesNow(), before + 3, 'the next try is not blocked');
  const cu = newUid(), cs = () => Object.values(L.Drive.files).filter(x => x.appProperties?.kind === 'customer').length, k = cs();
  L.net.drop = 'saveCustomer'; await rejects(() => E.saveCustomer({ name: 'ทดสอบ สาม' }, { uid: cu }), 'network', 'customer answer lost'); L.net.drop = null;
  const c3 = await E.saveCustomer({ name: 'ทดสอบ สาม' }, { uid: cu, retry: true }); eq([cs(), c3.name], [k + 1, 'ทดสอบ สาม'], 'one customer');
}

/* ---- delete, restore, access, cache lost ---- */
{
  E.revs.reset((await E.sync(-1)).rev);
  await A.deleteFile(f.id);
  const d = await E.sync(E.revs.n); eq(d.gone, [f.id], 'a deleted file disappears for others');
  await rejects(() => E.getBlob(f.id, true), 'deleted', 'and can no longer be read');
  const S2 = { customers: [{ id: 'c' }], vehicles: [{ id: 'v', customerId: 'c' }], files: [{ id: 'f', customerId: 'c' }, { id: 'g', customerId: 'k', vehicleId: 'v2' }], invoices: [] };
  applyNews(S2, { gone: ['c', 'v2'] }); eq([S2.customers, S2.vehicles, S2.files], [[], [], []], 'a deleted customer / vehicle takes its files off the screen');
  E.revs.reset(d.rev);
  await A.deleteCustomer(c2.id); await A.histRestore((await A.histList()).items[0].id);
  eq((await E.sync(E.revs.n)).full, 1, 'a restore: everybody loads the list again');
  E.revs.reset((await E.sync(-1)).rev);
  // a folder is hidden after its file was read: the remembered folder check does not let it through
  const r = await E.addFile(file('Q'), { name: 'q.pdf', customerId: c.id, vehicleId: v.id, slot: '3', type: 'policy' });
  await E.getBlob(r.id, true); await A.deleteVehicle(v.id); await rejects(() => E.getBlob(r.id, true), 'deleted', 'file of a deleted vehicle');
  // role taken away: the very next check is refused although the light check was allowed a moment ago
  const V = L.store('viewer'); await V.init(); await V.loadAll(); await V.sync(V.revs.n); await V.sync(V.revs.n);
  await A.aclRemove('viewer@example.com'); await rejects(() => V.sync(V.revs.n), 'forbidden', 'access removed');
  // cache lost: the number is still right, a client that is behind loads everything
  const at = (await E.sync(-1)).rev; delete L.cache.chg;
  eq((await E.sync(at)).full, undefined, 'cache lost, nothing changed: no reload'); await A.saveCustomer({ id: c.id, note: 'x' }); delete L.cache.chg;
  eq((await E.sync(at)).full, 1, 'cache lost, something changed: load again (never missed)');
}
/* ---- Staff: hidden fields never in the light check or the first request ---- */
{
  const St = L.store('staff'); const me = await St.init(), S0 = await St.loadAll();
  eq(me.email, 'staff@example.com', "the person's own sign-in answer is complete"); ok(!JSON.stringify(S0).includes('0800000002'), 'no phone in the first list');
  await A.saveCustomer({ id: c.id, phone: '0800000009' }); const r = await St.sync(St.revs.n);
  eq([r.customers.length, 'phone' in r.customers[0]], [1, false], 'the changed customer comes without the phone');
  await St.saveCustomer({ id: c.id, phone: '1', car: 'CAR' }, { base: { phone: '', car: '' } }); const d = JSON.parse(L.Drive.files[c.id].description);
  eq([d.phone, d.car], ['0800000009', 'CAR'], 'a hidden field is neither compared nor changed');
}
/* ---- no lock in time: the change is not missed ---- */
{
  const at = (await E.sync(-1)).rev; delete L.cache.quota;
  const { B, cache, props } = L; cache.chg = JSON.stringify({ n: +props.CHG_N, a: [] });
  B.changed('quote'); const r = await E.sync(at); eq(r.kinds, ['quote'], 'a new part of the app can use its own word');
  ok(!/ทดสอบ|0800/.test(cache.chg), 'the marker holds no customer data');
}
console.error = logErr;

/* ---- client: numbers, timing, one tab ---- */
{
  const r = new Revs(5); r.own(7); eq(r.n, 5, 'a gap: the check fetches it'); r.own(6); eq(r.n, 7); r.own(3); eq(r.n, 7);
  eq([nextDelay(0), nextDelay(6 * 60000), nextDelay(20 * 60000)], [12000, 30000, 60000]);
  const m = {}, st = { getItem: k => m[k] ?? null, setItem: (k, x) => { m[k] = x; } };
  eq([lease(st, 'k', 'a', 1000, 75000), lease(st, 'k', 'b', 13000, 75000), lease(st, 'k', 'a', 13000, 75000), lease(st, 'k', 'b', 100000, 75000)], [true, false, true, true], 'one tab asks; another takes over when it is gone');
}
/* ---- background saves ---- */
{
  const seen = [], sv = new Saver(j => seen.push(j.state)); let fail = true; const order = [];
  const j = sv.add({ key: 'r', run: async () => { order.push(1); if (fail) throw Object.assign(new Error('x'), { code: 'network' }); return 'ok'; }, fail: () => order.push('back'), start: () => order.push('show') });
  const j2 = sv.add({ key: 'r', run: async () => { order.push(2); return 2; } });
  await j.promise.catch(() => { }); await j2.promise;
  eq([j.state, j2.state, order, sv.open()], ['err', 'done', ['show', 1, 'back', 2], true], 'one after the other; a failed save stays and is not "done"');
  fail = false; await sv.go(j); eq([j.state, j.result, j.tries, sv.open()], ['done', 'ok', 2, false], 'tried again');
  let on = 0, top = 0; const lim = limiter(3);
  await Promise.all(Array.from({ length: 9 }, () => lim(async () => { top = Math.max(top, ++on); await new Promise(r => setTimeout(r, 3)); on--; })));
  eq(top, 3, 'at most 3 uploads at the same time'); eq(new Set(Array.from({ length: 500 }, newUid)).size, 500); ok(/^[\w-]{8,60}$/.test(newUid()));
}
console.log(`sync tests: ${n} passed`);
