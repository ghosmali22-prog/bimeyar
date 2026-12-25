// v6.2 "Not renewed" (تمدید نکرد): only that insurance leaves the lists, previous customers, yearly reminder, automatic end,
// take back, roles, nothing else is ever changed. Synthetic data only. Run: node tests/lapses.test.mjs
import assert from 'node:assert/strict';
import { loadBackend } from './fake-drive.mjs';
import { LocalStore } from '../js/store-local.js';
import { openLapses, lapseOf, lapseOfVehicle, lapseAlerts, dealsFor, nextStart } from '../js/lapses.js';
import { expiringAll } from '../js/dash.js';
import { dealsOf, quoteAlerts } from '../js/quotes.js';
import { addDays, isoToday } from '../js/dates.js';

console.error = () => { };
const T = isoToday(), day = n => addDays(T, n);
let n = 0; const rq = () => 'lapse_req_' + (++n);
const kinds = (rows, f = x => x) => rows.map(f).sort();

/* 1. the rules (pure) */
{
  const C = [{ id: 'C1', name: 'A' }, { id: 'C2', name: 'B' }], today = '2026-12-25';
  const v = { id: 'V1', customerId: 'C1', plate: '99-0001', vin: 'FAKEVIN0001', ym: '2026-01', policyNo: 'M1', policyStart: '2026-01-05', policyExpiry: '2027-01-05', prbNo: 'P1', prbStart: '2025-12-20', prbEnd: '2026-12-20', nmCarrierNo: 'N1', nmCarrierEnd: '2026-12-30', nmCargoNo: 'N2', nmCargoEnd: '2027-01-02' };
  const d = { customers: C, vehicles: [v], files: [], prbRows: [], prbReady: true };
  const see = (marks, over = {}) => { const x = { ...d, ...over }, open = openLapses(marks, x); return { open, ...expiringAll({ renew: x.vehicles.filter(z => z.policyExpiry && !lapseOfVehicle(open, z)).map(z => ({ c: C[0], v: z, exp: z.policyExpiry, d: 11 })), vehicles: x.vehicles, files: x.files, prbRows: x.prbRows, today, hide: (r, z) => !!lapseOf(open, r, z) }) }; };
  const name = x => x.kind + (x.nm ? ':' + x.nm : '');
  const all = ['motor', 'nonmotor:cargo', 'nonmotor:carrier', 'prb'];
  assert.deepEqual(kinds(see([]).rows, name), all);
  const mk = (kind, nm, end, more = {}) => ({ id: 'l' + kind + nm, cid: 'C1', vid: 'V1', plate: '99-0001', kind, nm, end, ...more });
  const marks = [mk('motor', '', '2027-01-05'), mk('nonmotor', 'cargo', '2027-01-02'), mk('nonmotor', 'carrier', '2026-12-30'), mk('prb', '', '2026-12-20')];
  marks.forEach((m, i) => { const s = see([m]); assert.deepEqual(kinds(s.rows, name), all.filter((_, j) => j !== i), 'only this one leaves: ' + all[i]); assert.equal(s.soon.length + s.expired.length, 3, 'and its counter'); });
  const P = marks[3], open = (m, over) => openLapses([m], { ...d, ...over }).length;
  // a newer policy of the same car and type ends the mark by itself
  assert.equal(open(P, { vehicles: [v, { id: 'V2', customerId: 'C1', plate: '99 0001', ym: '2026-12', prbNo: 'P2', prbEnd: '2027-12-24' }] }), 0, 'a new record of the plate');
  assert.equal(open(P, { vehicles: [{ ...v, prbEnd: '2027-12-20' }] }), 0, 'written over in the same record');
  assert.equal(open(P, { vehicles: [v, { id: 'V2', customerId: 'C1', plate: '99-0001', ym: '2026-12', prbNo: 'P2', prbStart: '2026-12-24' }] }), 0, 'new start, no end date yet');
  assert.equal(open(P, { files: [{ id: 'f', customerId: 'C1', vehicleId: 'V1', vslot: '3', expiry: '2027-12-24' }] }), 0, 'a file with a later end');
  assert.equal(open(P, { prbRows: [{ id: 'r', vin: 'FAKEVIN0001', end: '2027-12-24' }] }), 1, 'a mark without the chassis compares the plate'); assert.equal(open({ ...P, vin: v.vin }, { prbRows: [{ id: 'r', vin: 'FAKEVIN0001', end: '2027-12-24' }] }), 0, 'a พ.ร.บ. section record');
  // … but not another type, another car, another customer or an older policy
  assert.equal(open(P, { vehicles: [v, { id: 'V2', customerId: 'C1', plate: '99-0001', ym: '2026-12', policyNo: 'M2', policyExpiry: '2028-01-05' }] }), 1);
  assert.equal(open(P, { vehicles: [v, { id: 'V2', customerId: 'C1', plate: '99-0002', prbEnd: '2027-12-24' }, { id: 'V3', customerId: 'C2', plate: '99-0001', prbEnd: '2027-12-24' }] }), 1);
  assert.equal(open(P, { vehicles: [{ ...v, prbEnd: '2025-12-20' }] }), 1);
  assert.equal(open(marks[2], { vehicles: [{ ...v, nmCargoEnd: '2028-01-01' }] }), 1, 'another kind of Non-Motor');
  assert.equal(open(P, { vehicles: [] }), 0, 'car deleted: not shown'); assert.equal(open(P, { customers: [C[1]] }), 0, 'customer deleted');
  // next year: marked again with the newer end date
  const y2 = { ...v, prbEnd: '2027-12-20' }; assert.deepEqual(openLapses([P, { ...P, id: 'b', end: '2027-12-20' }], { ...d, vehicles: [y2] }).map(l => l.id), ['b']);
  // an old พ.ร.บ. in the Motor fields, "vehicle #1", customer without a car
  const old = { id: 'V9', customerId: 'C1', plate: '99-0009', policyType: 'พ.ร.บ.', policyNo: 'x', policyExpiry: '2026-12-28' };
  assert.ok(lapseOfVehicle([mk('prb', '', '2026-12-28', { vid: 'V9', plate: '99-0009' })], old)); assert.ok(!lapseOfVehicle([mk('motor', '', '2026-12-28', { vid: 'V9', plate: '99-0009' })], old));
  assert.equal(openLapses([mk('motor', '', '2027-01-05', { vid: 'L:C1', plate: '' })], { ...d, customers: [{ id: 'C1', legacyHidden: 'V1' }] })[0].vid, 'V1');
  const lone = { id: 'z', cid: 'C2', kind: 'motor', end: '2026-12-01' }; assert.equal(open(lone, { legacy: { C2: '2026-12-01' } }), 1); assert.equal(open(lone, { legacy: { C2: '2027-12-01' } }), 0);
  assert.ok(lapseOf([lone], { kind: 'motor', nm: '', cid: 'C2', vid: '', exp: '2026-12-01' }));
  // พ.ร.บ. section rows without a car: by record, chassis, or plate + province
  const rows = [{ id: 'r1', insuredId: 'I1', plate: '1กก 1', province: 'กรุงเทพ', end: '2026-12-26' }, { id: 'r2', insuredId: 'I2', plate: '1กก 1', province: 'ชลบุรี', end: '2026-12-27' }];
  const R = { id: 'lr', rowId: 'r1', insuredId: 'I1', plate: '1กก 1', province: 'กรุงเทพ', kind: 'prb', end: '2026-12-26' };
  assert.deepEqual(see([R], { prbRows: rows, vehicles: [] }).rows.map(x => x.row.id), ['r2'], 'the same number in another province stays');
  assert.equal(open(R, { prbRows: [...rows, { id: 'r3', plate: '1กก1', province: 'กรุงเทพ', end: '2027-12-26' }] }), 0); assert.equal(open(R, { prbRows: [rows[1]] }), 0, 'record deleted'); assert.equal(open(R, { prbRows: [], prbReady: false }), 1, 'not loaded yet');
  assert.equal(open(R, { prbRows: rows, vehicles: [{ id: 'V5', customerId: 'C2', plate: '1กก 1', prbStart: '2026-12-26' }] }), 0, 'became a customer and bought');

  // reminder: every year, 30 days before; "still did not buy" = next year again
  const due = (t, l = P, deals = []) => lapseAlerts([l], deals, t)[0]?.due;
  assert.deepEqual(['2026-12-25', '2027-11-19', '2027-11-20', '2027-12-20', '2028-01-19', '2028-01-20', '2028-11-20', '2030-12-01'].map(t => due(t)), [undefined, undefined, '2027-12-20', '2027-12-20', '2027-12-20', undefined, '2028-12-20', '2030-12-20']);
  assert.equal(due('2027-12-01', { ...P, skip: '2027-12-20' }), undefined); assert.equal(due('2028-12-01', { ...P, skip: '2027-12-20' }), '2028-12-20');
  // a quotation of this season makes it quiet and never gives a second reminder
  const Q = (o = {}) => ({ id: 'q', cid: 'C1', name: 'A', plate: '99-0001', ptype: 'prb', issue: '2027-12-01', start: '2027-12-20', validDays: 30, status: 'waiting', items: '[]', ...o });
  for (const status of ['waiting', 'bought', 'lost']) assert.equal(due('2027-12-05', P, dealsOf([], [Q({ status })])), undefined, status);
  assert.equal(due('2027-12-05', P, dealsOf([], [Q({ status: 'lost', issue: '2027-06-20' })])), '2027-12-20', 'an old "no" does not stop the reminder'); assert.equal(due('2028-12-05', P, dealsOf([], [Q({ status: 'lost' })])), '2028-12-20');
  assert.equal(due('2027-12-05', P, dealsOf([], [Q({ ptype: 'motor' })])), '2027-12-20'); assert.equal(due('2027-12-05', marks[2], dealsOf([], [Q({ ptype: 'nonmotor' })])), '2027-12-30', 'Non-Motor: only a quotation made from this mark'); assert.equal(due('2027-12-05', marks[2], dealsOf([], [Q({ ptype: 'nonmotor', lid: marks[2].id })])), undefined);
  assert.equal(quoteAlerts(dealsOf([], [Q({ status: 'lost', issue: '2026-12-26', start: '2026-12-26' })]), '2027-12-05').again.filter(z => !dealsFor(P, [z]).length).length, 0);
  assert.deepEqual([nextStart(P, '2026-12-10'), nextStart(P, '2027-02-01'), nextStart(P, '2027-12-01')], ['2026-12-20', '', '2027-12-20']);
}

/* 2. the server */
const env = loadBackend('ACTIONS, CHANGES, doPost, backupItems, testAuth: email => { verify = () => ({ email }); json = x => x; }');
env.props.ACL = JSON.stringify({ 'admin@example.com': 'admin', 'editor@example.com': 'editor', 'staff@example.com': 'staff', 'viewer@example.com': 'viewer' });
const { B, Drive, props } = env, post = (who, action, req = {}) => { B.testAuth(who + '@example.com'); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
const as = who => (a, r) => { const x = post(who, a, r); if (!x.ok) throw Object.assign(new Error(x.message), { code: x.error }); return x.data; };
const admin = as('admin'), ed = as('editor'), st = as('staff'), vw = as('viewer'), owner = as('owner'), bad = (fn, code) => assert.throws(fn, e => e.code === code, code);
assert.equal(vw('me').lapse, 1);
const c = admin('saveCustomer', { customer: { name: 'ลูกค้า ทดสอบ', phone: '0810000001', lineId: 'canaryline', email: 'canary@example.invalid' } }), c2 = admin('saveCustomer', { customer: { name: 'อื่น' } });
const v = admin('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', brand: 'Test', model: 'Car', policyNo: 'M1', policyExpiry: day(10), prbNo: 'P1', prbEnd: day(5) } });
const f = admin('upload', { meta: { customerId: c.id, vehicleId: v.id, slot: '3', name: 'p.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' });
const row = admin('prbUpload', { insured: { name: 'ผู้เอาประกัน ทดสอบ', taxId: '1999999999999' }, row: { prbNo: 'PRB-1', plate: '99-0077', province: 'กรุงเทพ', brand: 'Test', end: day(3) }, meta: { name: 'r.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }).row;
const old = () => JSON.stringify(Object.values(Drive.files).filter(x => !/^(app|history|hist|lapses|lapse|quotes|quote|prospects|prospect)$/.test(x.appProperties?.bimeyar || '')).map(x => ({ ...x, modifiedTime: '' })));
const keys = ['BL_SEQ', 'INV_SEQ', 'PRB_SEQ', 'QT_SEQ', 'ACL', 'ROOT_ID', 'CNO_SEQ'], pr = () => JSON.stringify(keys.map(k => props[k])), before = old(), p0 = pr();
const L = { cid: c.id, vid: v.id, kind: 'prb', nm: '', end: day(5), no: 'P1', insurer: 'บริษัท ทดสอบ จำกัด', note: 'memo' };
const r1 = rq(), l1 = ed('lapseSave', { lapse: L, reqId: r1 }).lapse;
assert.deepEqual([l1.name, l1.plate, l1.vehicle, l1.end, l1.note, l1.phone, l1.lineId], ['ลูกค้า ทดสอบ', '99-0001', 'Test Car', day(5), 'memo', undefined, undefined], 'name and plate come from the records, no contact data');
assert.equal(ed('lapseSave', { lapse: L, reqId: r1 }).lapse.id, l1.id, 'sent twice'); assert.equal(admin('lapseSave', { lapse: L, reqId: rq() }).lapse.id, l1.id, 'two people at once = one mark');
assert.notEqual(ed('lapseSave', { lapse: { ...L, kind: 'motor', end: day(10) }, reqId: rq() }).lapse.id, l1.id);
const l3 = st('lapseSave', { lapse: { rowId: row.id, kind: 'prb', end: day(3) }, reqId: rq() }).lapse; assert.deepEqual([l3.cid, l3.name, l3.plate, l3.rowId], [undefined, 'ผู้เอาประกัน ทดสอบ', '99-0077', row.id]);
assert.equal(vw('list').lapses.length, 3); assert.equal(vw('lapseList').lapses.length, 3); assert.equal(admin('list').customers.length, 2, 'no new customer');
for (const [x, code] of [[{ ...L, kind: 'x' }, 'bad_request'], [{ ...L, kind: 'nonmotor', nm: 'zz' }, 'bad_request'], [{ ...L, end: '' }, 'bad_request'], [{ ...L, end: day(60) }, 'bad_request'], [{ ...L, cid: c2.id }, 'bad_request'], [{ kind: 'prb', end: day(3) }, 'bad_request'],
  [{ rowId: row.id, kind: 'prb', end: day(4) }, 'changed'], [{ rowId: row.id, kind: 'motor', end: day(3) }, 'bad_request'], [{ ...L, cid: 'nope_nope_nope' }, 'not_found'], [{ rowId: f.id, kind: 'prb', end: day(3) }, 'not_found']]) bad(() => ed('lapseSave', { lapse: x, reqId: rq() }), code);
// edit: note + "still did not buy"
const e1 = ed('lapseSave', { id: l1.id, was: l1.at, note: 'v2', skip: day(20) }).lapse; assert.deepEqual([e1.note, e1.skip, e1.end], ['v2', day(20), day(5)]);
bad(() => ed('lapseSave', { id: l1.id, was: l1.at, note: 'x' }), 'changed'); bad(() => ed('lapseSave', { id: l1.id, was: e1.upAt, skip: day(400) }), 'bad_request');
// quotations and the prospect remember the mark; a made-up id is ignored
const Q = { name: 'x', ptype: 'prb', issue: T, items: [{ insurer: 'X', price: '100' }] };
assert.equal(ed('quoteSave', { quote: { ...Q, cid: c.id, lid: l1.id }, reqId: rq() }).quote.lid, l1.id); assert.ok(!('lid' in ed('quoteSave', { quote: { ...Q, cid: c.id, lid: 'made_up' }, reqId: rq() }).quote));
const p = ed('prospectSave', { prospect: { name: 'ผู้เอาประกัน ทดสอบ', plate: '99-0077', ptype: 'prb', lid: l3.id }, reqId: rq() }).prospect; assert.equal(p.lid, l3.id);
assert.equal(ed('prospectSave', { id: p.id, was: p.at, prospect: { ...p, phone: '0810000002' } }).prospect.lid, l3.id);
// history: every step, and the owner can restore
const hist = () => owner('histList').items.filter(h => h.type === 'lapse');
assert.deepEqual(kinds(hist(), h => h.kind), ['create', 'create', 'create', 'edit']);
owner('histRestore', { id: hist().find(h => h.kind === 'edit').id }); assert.equal(vw('lapseList').lapses.find(l => l.id === l1.id).note, 'memo');
ed('lapseUndo', { id: l1.id }); assert.deepEqual([vw('list').lapses.some(l => l.id === l1.id), Drive.files[l1.id].trashed || false], [false, false], 'taken back, softly'); bad(() => ed('lapseUndo', { id: l1.id }), 'deleted');
owner('histRestore', { id: hist().find(h => h.kind === 'delete').id }); assert.ok(vw('list').lapses.some(l => l.id === l1.id));
ed('lapseUndo', { id: l1.id }); assert.notEqual(ed('lapseSave', { lapse: L, reqId: rq() }).lapse.id, l1.id, 'marked again after taking back');
bad(() => ed('lapseUndo', { id: c.id }), 'not_found'); bad(() => ed('lapseUndo', { id: v.id }), 'not_found'); bad(() => ed('lapseSave', { id: v.id, was: '', note: 'x' }), 'not_found');
assert.ok(B.backupItems().some(x => x.type === 'lapse' && x.id === l3.id));
assert.equal(old(), before, 'no customer, vehicle, policy, date or file was changed'); const p1 = JSON.parse(pr()), pb = JSON.parse(p0); p1[3] = pb[3]; assert.deepEqual(p1, pb, 'no other number series, no access list');
// roles
for (const a of ['lapseSave', 'lapseUndo']) assert.equal(post('viewer', a, { id: l3.id }).error, 'role'); assert.equal(post('nobody', 'lapseList').error, 'forbidden');
for (const s of [JSON.stringify(st('list').lapses), JSON.stringify(st('lapseList')), JSON.stringify(st('quoteData'))]) for (const k of ['0810000001', '0810000002', 'canaryline', 'canary@', '1999999999999']) assert.ok(!s.includes(k), 'Staff: ' + k);
admin('staffHideSave', { hide: ['phone', 'note'] }); const s3 = st('lapseList').lapses.find(l => l.cid && l.kind === 'prb'); assert.equal(s3.note, undefined);
st('lapseSave', { id: s3.id, was: s3.upAt || s3.at, note: '', skip: day(9) }); assert.equal(admin('lapseList').lapses.find(l => l.id === s3.id).note, 'memo', 'a hidden note is never cleared by Staff');
// live news; a deleted customer hides its marks and brings them back; a broken mark never stops the list
const rev = post('viewer', 'sync', { rev: -1 }).data.rev; ed('lapseUndo', { id: s3.id }); assert.deepEqual(post('viewer', 'sync', { rev }).data.kinds, ['lapse']);
admin('deleteCustomer', { id: c.id }); assert.deepEqual([vw('list').lapses.map(l => l.id), vw('lapseList').lapses.map(l => l.id)], [[l3.id], [l3.id]]);
Drive.files[l3.id].description = '{broken'; assert.equal(vw('list').customers.length, 1);

/* 2b. the optional daily e-mail leaves marked policies out too (the fake "today" there is 2026-11-21) */
{
  const w = loadBackend('ACTIONS, dailyExpiryDigest'), u = { email: 'owner@example.com' }, go = (a, r) => w.B.ACTIONS[a].run(r, u, 'admin'), mails = []; globalThis.MailApp = { sendEmail: m => mails.push(m.htmlBody) };
  const k = go('saveCustomer', { customer: { name: 'K', plate: '99-0004', policyExpiry: '2026-12-02' } }), mk = (plate, more = {}) => go('saveVehicle', { vehicle: { customerId: k.id, plate, policyExpiry: '2026-12-01', ...more } }).id;
  const ids = [mk('99-0001'), mk('99-0002', { policyType: 'พ.ร.บ.' }), mk('99-0003')], seen = () => { w.B.dailyExpiryDigest(); return [...mails.at(-1).matchAll(/99-\d{4}/g)].map(m => m[0]).sort(); };
  assert.deepEqual(seen(), ['99-0001', '99-0002', '99-0003', '99-0004']);
  for (const [vid, kind, end] of [[ids[0], 'motor', '2026-12-01'], [ids[1], 'prb', '2026-12-01'], [ids[2], 'prb', '2026-12-01'], ['L:' + k.id, 'motor', '2026-12-02']]) go('lapseSave', { lapse: { cid: k.id, vid, kind, end }, reqId: rq() });
  assert.deepEqual(seen(), ['99-0003'], 'a พ.ร.บ. mark does not hide the Motor policy');
}

/* 3. demo mode has the same rules */
{
  const mem = new Map(); globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, x) => mem.set(k, String(x)), removeItem: k => mem.delete(k) };
  const S = new LocalStore(), db = { customers: [{ id: 'c1', name: 'K', phone: '0810000001' }], vehicles: [{ id: 'v1', customerId: 'c1', plate: '99-0001', brand: 'Test', model: 'Car', prbEnd: day(5) }], files: [], invoices: [] };
  S.s = name => ({ get: id => { const r = {}; queueMicrotask(() => { r.result = structuredClone(db[name].find(x => x.id === id)); r.onsuccess(); }); return r; }, getAll: () => { const r = {}; queueMicrotask(() => { r.result = structuredClone(db[name]); r.onsuccess(); }); return r; } });
  mem.set('by_prb', JSON.stringify({ insured: [{ id: 'i1', name: 'INS' }], rows: [{ id: 'r1', insuredId: 'i1', plate: '99-0077', end: day(3) }], invoices: [] }));
  const X = { cid: 'c1', vid: 'v1', kind: 'prb', end: day(5), note: 'memo' }, snap = JSON.stringify(db), a = (await S.lapseSave({ lapse: X, reqId: rq() })).lapse;
  assert.deepEqual([a.name, a.plate, a.vehicle, a.phone], ['K', '99-0001', 'Test Car', undefined]); assert.equal((await S.lapseSave({ lapse: X, reqId: rq() })).lapse.id, a.id);
  const b = (await S.lapseSave({ lapse: { rowId: 'r1', kind: 'prb', end: day(3) }, reqId: rq() })).lapse; assert.deepEqual([b.name, b.plate, b.cid], ['INS', '99-0077', undefined]);
  for (const [x, code] of [[{ ...X, end: day(60) }, 'bad_request'], [{ rowId: 'r1', kind: 'prb', end: day(4) }, 'changed'], [{ ...X, vid: 'nope' }, 'not_found'], [{ kind: 'prb', end: day(3) }, 'bad_request']]) await assert.rejects(S.lapseSave({ lapse: x, reqId: rq() }), e => e.code === code);
  const e2 = (await S.lapseSave({ id: a.id, was: a.at, note: 'v2', skip: day(20) })).lapse; assert.deepEqual([e2.note, e2.skip], ['v2', day(20)]); await assert.rejects(S.lapseSave({ id: a.id, was: 'old', note: 'x' }), e => e.code === 'changed');
  assert.equal((await S.loadAll()).lapses.length, 2); await S.lapseUndo(a.id); assert.deepEqual((await S.lapseList()).map(l => l.id), [b.id]);
  const h = (await S.histList()).items; assert.deepEqual(kinds(h, x => x.type + ' ' + x.kind), ['lapse create', 'lapse create', 'lapse delete', 'lapse edit']); await S.histRestore(h.find(x => x.kind === 'delete').id); assert.equal((await S.lapseList()).length, 2);
  assert.equal(JSON.stringify(db), snap);
}
console.log('not renewed: rules, server, roles, demo mode: ok');
