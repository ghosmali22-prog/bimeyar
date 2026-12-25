// The backend is deployed BEFORE the new app, so the app that is live now (v6.0.1) must work completely with it.
// tests/fixtures/store-remote-v6.0.1.js is the frozen, unchanged client of v6.0.1; it talks to the current backend/Code.gs.
// Synthetic data only. Run: node tests/compat-v601.test.mjs
import assert from 'node:assert/strict';
import { lab, file, OLD_STORE } from './store-lab.mjs';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (a, m) => { assert.ok(a, m); n++; };
const rejects = async (f, code, m) => { let e = null; try { await f(); } catch (x) { e = x; } assert.ok(e, m); assert.equal(e.code, code, m); n++; return e; };
const V601 = ['plate', 'province', 'brand', 'model', 'year', 'color', 'body', 'vin', 'engineNo', 'carValue', 'insurer', 'policyNo', 'policyType', 'coverage', 'premium',
  'contractDate', 'policyStart', 'policyExpiry', 'note', 'payDays', 'paid', 'paidDate', 'vtype', 'vcolor'];
const logErr = console.error; console.error = () => { };
const L = lab(), old = p => L.store(p, OLD_STORE, V601), O = old('owner'), E = old('editor'), New = L.store('owner');
const me = await O.init(); eq([me.email, me.role, me.owner, me.v], ['owner@example.com', 'admin', true, 4], 'sign-in'); eq(L.log.at(-1)[1], 'me', 'the old app does not use the new first request');

// customer, vehicle, files: the way the v6.0.1 forms send them (all fields, no `base`, no `uid`)
const c = await O.saveCustomer({ name: 'ทดสอบ เก่า', phone: '0800000001', note: 'n' }); ok(c.id && c.folders, 'customer');
const c1 = await O.saveCustomer({ id: c.id, name: 'ทดสอบ เก่า 2', phone: '', note: 'n' }); eq([c1.name, c1.phone, c1.note], ['ทดสอบ เก่า 2', '', 'n'], 'customer edit');
await rejects(() => O.saveCustomer({ id: c.id, name: '' }), 'bad_request', 'name needed');
const all = o => Object.fromEntries(V601.map(k => [k, o[k] || '']));
const v = await O.saveVehicle({ customerId: c.id, ym: '2026-05', ...all({ plate: '99-1111', insurer: 'INS', policyStart: '2026-05-01', policyExpiry: '2027-05-01' }) });
eq([Object.keys(v.folders).length, v.ym], [10, '2026-05'], 'a new vehicle has all its folders in the answer, as before');
// the NEW app adds พ.ร.บ. dates; a later save of the OLD app (all its own fields) must not remove them
await New.init(); await New.saveVehicle({ id: v.id, prbNo: 'P-1', prbStart: '2026-06-01', prbEnd: '2027-06-01', nmCargoNo: 'NM-1' }, { base: { prbNo: '' }, lite: true });
const v1 = await E.saveVehicle({ id: v.id, ...all({ plate: '99-1111', insurer: 'INS-2', policyStart: '2026-05-01', policyExpiry: '2027-05-01', color: 'แดง' }) });
eq([v1.insurer, v1.color, v1.prbNo, v1.prbEnd, v1.nmCargoNo, Object.keys(v1.folders).length], ['INS-2', 'แดง', 'P-1', '2027-06-01', 'NM-1', 10], 'old edit: no conflict question, the new fields stay');
const pc = await rejects(() => O.saveVehicle({ id: v.id, ...all({ plate: '99-2222' }) }), 'plate_confirm', 'plate change asks'); eq([pc.old, pc.new], ['99-1111', '99-2222']);
const v2 = await O.saveVehicle({ id: v.id, ...all({ plate: '99-2222', policyStart: '2026-07-01' }) }, { confirmPlate: true }); eq([v2.plate, v2.monthMove], ['99-2222', { from: '2026-05', to: '2026-07' }], 'plate + month question');
eq((await O.vehicleMonthMove(v.id, '2026-07')).ym, '2026-07', 'month move');
const up = (st, name, m = {}) => st.addFile(file(name), { name, orig: name, customerId: c.id, vehicleId: v.id, slot: '1', type: 'policy', expiry: '2027-05-01', note: 'a', ...m });
const [f, f2] = await Promise.all([up(O, 'a.pdf'), up(E, 'a.pdf')]);
eq([f.name, f2.name].sort(), ['a (2).pdf', 'a.pdf'], 'two uploads: no file replaces the other'); eq([f.vehicleId, f.vslot, f.customerId], [v.id, '1', c.id]);
const nm = await up(O, 'nm.pdf', { vehicleId: '', slot: '', cslot: 'nm' }); eq(nm.cslot, 'nm', 'customer folder');
const u = await O.updateFile({ ...f, name: 'b.pdf', type: 'claim', expiry: '', note: 'z', ptype: 'motor', nmtype: '' }); eq([u.name, u.expiry, u.note, u.ptype], ['b.pdf', '', 'z', 'motor'], 'file edit');
eq((await O.moveFile(f.id, { vehicleId: v.id, slot: '5.1' })).vslot, '5.1', 'file move');
ok((await O.getBlob(f.id)).size > 0, 'view / download'); ok(Object.keys(await O.thumbs([f.id, f2.id])).length === 2, 'thumbnails');
ok((await O.shareFile(f.id)).link, 'share'); eq((await O.unshareFile(f.id)).shared || false, false, 'stop sharing');

const all1 = await O.loadAll();
eq([all1.customers.length, all1.vehicles.length, all1.files.length, all1.cno.ready, Object.keys(all1.vehicles[0].folders).length], [1, 1, 3, false, 10], 'the list');
eq(all1.files.map(x => [x.id, x.vehicleId || '', x.vslot || '', x.cslot || '']).sort(), [[f.id, v.id, '5.1', ''], [f2.id, v.id, '1', ''], [nm.id, '', '', 'nm']].sort(), 'every file in its place');
ok(all1.vehicles[0].prbNo === 'P-1', 'unknown fields do no harm in the old app');
await O.cnoInit([c.id]); eq((await O.loadAll()).customers[0].no, 1, 'customer number');

// deletes, history, restore
await rejects(() => E.deleteFile(f2.id), 'role', 'an editor cannot delete');
await O.deleteFile(f2.id); eq((await O.loadAll()).files.length, 2); const h = await O.histList(); eq([h.items[0].kind, h.items[0].type], ['delete', 'file'], 'history line');
await O.histRestore(h.items[0].id); eq((await O.loadAll()).files.length, 3, 'restored');
await O.deleteVehicle(v.id); eq([(await O.loadAll()).vehicles.length, (await O.loadAll()).files.length], [0, 1], 'a hidden vehicle hides its files');
await O.histRestore((await O.histList()).items[0].id);
await O.deleteCustomer(c.id); eq((await O.loadAll()).customers.length, 0); await O.histRestore((await O.histList()).items[0].id); eq((await O.loadAll()).files.length, 3);

// team, display settings, company, พ.ร.บ., bills: the answers the old pages read
ok((await O.aclList()).length >= 4); await O.aclSet('new@example.com', 'staff'); await O.aclRemove('new@example.com');
await O.prefsSave({ look: 1 }); await O.saveSettings({ name: 'TEST CO' }); eq((await O.getSettings()).name, 'TEST CO', 'company'); eq((await O.prbList()).rows, [], 'พ.ร.บ. list'); eq((await O.billList()).bills, [], 'bills');
eq(await O.avatarList(), {}, 'photos'); ok('hide' in await O.staffHideGet());
const V = old('viewer'); await V.init(); ok((await V.loadAll()).customers.length === 1, 'viewer reads'); await rejects(() => V.saveCustomer({ name: 'x' }), 'role', 'viewer cannot save');
const S = old('staff'); const sm = await S.init(); ok(sm.hide.includes('phone')); ok(!('phone' in (await S.loadAll()).customers[0]), 'Staff: hidden field'); await rejects(() => S.shareFile(f.id), 'role', 'Staff: no public link');
await rejects(() => old('nobody').init(), 'forbidden', 'no access');

// the new app next to the old one: it is told about saves of the old app
const at = New.revs.n; await O.saveCustomer({ id: c.id, name: 'ทดสอบ เก่า 3' }); const news = await New.sync(at);
ok(news.full || news.customers.some(x => x.name === 'ทดสอบ เก่า 3'), 'a save of the old app reaches the new one');
console.error = logErr;
console.log(`v6.0.1 app with the new backend: ${n} passed`);
