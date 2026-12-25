// v6.2 prospects + quotations: own number series, never among the customers, convert without half / double customers, reminders,
// roles, undo. Synthetic data only. Run: node tests/quotes.test.mjs
import assert from 'node:assert/strict';
import { loadBackend, FOLDER } from './fake-drive.mjs';
import { lab } from './store-lab.mjs';
import { LocalStore } from '../js/store-local.js';
import { cleanProspect, cleanQuote, cleanItems, itemsOf, quoteTotal, nextQuoteNo, validUntil, anniversary, dealsOf, quoteAlerts, prospectMatches, startsOf, startFields } from '../js/quotes.js';

console.error = () => {};   // the backend logs every refused call
const ACL = JSON.stringify({ 'admin@example.com': 'admin', 'editor@example.com': 'editor', 'staff@example.com': 'staff', 'viewer@example.com': 'viewer' });
function world() {
  const env = loadBackend('ACTIONS, doPost, quoteClean, prospectMatches, cnoLive, backupItems, VFIELDS, testAuth: email => { verify = () => ({ email }); json = x => x; }');
  env.props.ACL = ACL;
  const post = (who, action, req = {}) => { env.B.testAuth(who + '@example.com'); return env.B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
  const as = who => (action, req) => { const r = post(who, action, req); if (!r.ok) throw Object.assign(new Error(r.message), { code: r.error }); return r.data; };
  return { ...env, post, as, ed: as('editor'), admin: as('admin') };
}
const bad = (fn, code) => assert.throws(fn, e => e.code === code, 'expected ' + code);
const W = world(), { B, Drive, props, post, ed, admin, as } = W;
let n = 0; const rq = () => 'quote_req_' + (++n);
const P = { name: 'ทดสอบ ผู้สนใจ', phone: '081-000-0001', lineId: '@test.line', plate: '99-0001', vehicle: 'Test Car', ptype: 'motor', start: '2027-01-10', note: 'memo' };
const Q = { name: 'ทดสอบ ผู้สนใจ', ptype: 'motor', issue: '2026-12-25', start: '2027-01-10', items: [{ insurer: 'บริษัท ทดสอบ จำกัด', cls: '1', price: '12,345.50' }, { insurer: 'B', price: '645.21' }] };

/* 1. cleaning + totals: app = backend */
for (const x of [Q, { ...Q, mode: 'compare', validDays: 45 }, { ...Q, validDays: 0 }, { ...Q, validDays: '7', issue: '2569-12-25', note: 'a\nb\tc' }]) assert.deepEqual({ ...B.quoteClean(x) }, cleanQuote(x));
for (const x of [{}, { ...Q, name: '' }, { ...Q, issue: '' }, { ...Q, items: [] }, { ...Q, items: [{ insurer: 'x' }] }, { ...Q, items: [{ price: '-5' }] }]) { assert.equal(cleanQuote(x), null); bad(() => B.quoteClean(x), 'bad_request'); }
assert.equal(quoteTotal(cleanQuote(Q)), 1299071); assert.equal(quoteTotal(cleanQuote({ ...Q, mode: 'compare' })), null, 'comparing insurers has no grand total');
assert.equal(cleanItems(Array(30).fill({ price: '1' })).length, 10); assert.equal(cleanProspect({ phone: '1' }), null);

/* 2. prospects are never customers: not in list, not in search data, not in the numbers */
const before = admin('saveCustomer', { customer: { name: 'ลูกค้า ทดสอบ', phone: '0810000009' } });
admin('cnoInit', { order: [before.id] });
const r1 = rq(), p1 = ed('prospectSave', { prospect: P, reqId: r1 }).prospect;
assert.equal(ed('prospectSave', { prospect: P, reqId: r1 }).prospect.id, p1.id, 'sent twice = one prospect');
const q1 = ed('quoteSave', { quote: { ...Q, pid: p1.id }, reqId: rq() }).quote;
const list = JSON.stringify(admin('list')); for (const s of ['ผู้สนใจ', p1.id, q1.id, 'QT-']) assert.ok(!list.includes(s), 'not in the customer list: ' + s);
assert.deepEqual(B.cnoLive().map(c => c.id), [before.id]);
const second = admin('saveCustomer', { customer: { name: 'ลูกค้า 2' } }); assert.deepEqual([admin('list').customers.find(c => c.id === before.id).no, second.no], [1, 2], 'customer numbers do not count prospects');
for (const id of [p1.id, q1.id]) for (const [a, r] of [['saveCustomer', { customer: { id, name: 'x' } }], ['deleteCustomer', { id }], ['saveVehicle', { vehicle: { customerId: id, plate: '1' } }], ['getFile', { id }]]) assert.equal(post('admin', a, r).ok, false, a);

/* 3. own number series */
props.BL_SEQ = '{"2569":41}'; props.INV_SEQ = '7'; props.PRB_SEQ = '3';
assert.equal(q1.no, 'QT-2569-0001');
const r2 = rq(), q2 = ed('quoteSave', { quote: { ...Q, pid: p1.id, mode: 'compare' }, reqId: r2 }).quote;
assert.deepEqual([q2.no, ed('quoteSave', { quote: { ...Q, pid: p1.id }, reqId: r2 }).quote.no], ['QT-2569-0002', 'QT-2569-0002'], 'one prospect, several quotations; no double');
assert.equal(ed('quoteSave', { quote: { ...Q, issue: '2027-01-01', cid: before.id }, reqId: rq() }).quote.no, 'QT-2570-0001', 'also for an existing customer');
admin('quoteDelete', { id: q2.id }); delete props.QT_SEQ;
assert.equal(ed('quoteSave', { quote: { ...Q, pid: p1.id }, reqId: rq() }).quote.no, 'QT-2569-0003', 'a deleted number is never used again, even when the counter is lost');
assert.deepEqual([props.BL_SEQ, props.INV_SEQ, props.PRB_SEQ], ['{"2569":41}', '7', '3'], 'the other series are untouched');
for (const x of [{}, { pid: p1.id, cid: before.id }]) bad(() => ed('quoteSave', { quote: { ...Q, ...x }, reqId: rq() }), 'bad_request');
bad(() => ed('quoteSave', { quote: { ...Q, cid: p1.id }, reqId: rq() }), 'not_found');
assert.deepEqual(nextQuoteNo({ 2569: 4 }, '2026-01-01', new Set(['QT-2569-0005'])), { no: 'QT-2569-0006', seq: { 2569: 6 } });

/* 4. edit, PDF, stale screens, undo by the owner */
const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
const q1b = ed('quoteSave', { id: q1.id, was: q1.at, quote: { ...Q, note: 'v2', cid: before.id, pid: '' }, pdf }).quote;
assert.deepEqual([q1b.no, q1b.pid, q1b.cid, q1b.note], [q1.no, p1.id, undefined, 'v2'], 'number and owner never change');
ed('quoteSave', { id: q1.id, was: q1b.upAt, quote: { ...Q, note: 'v2' }, pdf });
const pdfs = Object.values(Drive.files).filter(f => f.appProperties.bimeyar === 'quotepdf'); assert.equal(pdfs.length, 1, 'one PDF per quotation');
bad(() => ed('quoteSave', { id: q1.id, was: q1.at, quote: Q }), 'changed'); bad(() => ed('quoteSave', { id: q1.id, was: q1b.upAt, quote: Q, pdf: 'AAAA' }), 'bad_request');
const owner = as('owner'), hist = () => owner('histList').items;
owner('histRestore', { id: hist().find(h => h.kind === 'edit' && h.type === 'quote').id });
assert.equal(admin('quoteData').quotes.find(q => q.id === q1.id).note, undefined, 'edit undone');
owner('histRestore', { id: hist().find(h => h.kind === 'delete' && h.type === 'quote').id });
assert.ok(admin('quoteData').quotes.some(q => q.id === q2.id), 'delete undone');
admin('prospectDelete', { id: p1.id }); assert.ok(!admin('quoteData').quotes.some(q => q.pid === p1.id), 'quotations hide with their prospect');
owner('histRestore', { id: hist().find(h => h.kind === 'delete' && h.type === 'prospect').id }); assert.ok(admin('quoteData').quotes.some(q => q.id === q1.id));
assert.ok(['prospect', 'quote'].every(t => B.backupItems().some(x => x.type === t)));

/* 5. roles */
for (const [a, r] of [['prospectSave', { prospect: P, reqId: rq() }], ['quoteSave', { quote: Q, reqId: rq() }], ['prospectConvert', { id: p1.id }], ['quoteStatus', { id: q1.id, status: 'lost' }]]) assert.equal(post('viewer', a, r).error, 'role');
for (const who of ['editor', 'staff', 'viewer']) for (const a of ['prospectDelete', 'quoteDelete']) assert.equal(post(who, a, { id: q1.id }).error, 'role');
assert.ok(as('viewer')('quoteData').prospects.length); assert.equal(post('nobody', 'quoteData').error, 'forbidden');
const st = as('staff'), sp = st('quoteData').prospects.find(p => p.id === p1.id); assert.deepEqual([sp.name, sp.phone, sp.lineId], [P.name, undefined, undefined]);
const cur = admin('quoteData').prospects.find(p => p.id === p1.id);
st('prospectSave', { id: p1.id, was: cur.upAt || cur.at, prospect: { ...sp, vehicle: 'By Staff' } });
const after = admin('quoteData').prospects.find(p => p.id === p1.id); assert.deepEqual([after.vehicle, after.phone, after.lineId], ['By Staff', P.phone, P.lineId], 'a Staff edit keeps the hidden fields');

/* 6. convert: duplicate check, link, new, twice */
const dupC = admin('saveCustomer', { customer: { name: 'คุณ ทดสอบผู้สนใจ', phone: '+66 81 000 0001' } }), veh = admin('saveCustomer', { customer: { name: 'อื่น' } });
admin('saveVehicle', { vehicle: { customerId: veh.id, plate: '99 0001', ym: '2026-01' } });
const d = ed('prospectConvert', { id: p1.id }); assert.deepEqual(d.dup.map(x => [x.id, x.why]), [[dupC.id, ['name', 'phone']], [veh.id, ['plate']]]);
{ const l = admin('list'); assert.deepEqual(prospectMatches(after, l.customers, l.vehicles).map(x => [x.id, x.why]), d.dup.map(x => [x.id, x.why])); }
const cust = () => admin('list').customers.length, c0 = cust();
const snap = JSON.stringify(Drive.files[dupC.id]);
assert.equal(ed('prospectConvert', { id: p1.id, cid: dupC.id, car: false }).customer.id, dupC.id); assert.equal(JSON.stringify(Drive.files[dupC.id]), snap, 'linking changes nothing of the customer');
assert.equal(ed('prospectConvert', { id: p1.id, confirm: true }).customer.id, dupC.id, 'already converted'); assert.equal(cust(), c0);
const linked = admin('quoteData'); assert.equal(linked.prospects.find(p => p.id === p1.id).status, 'bought'); assert.ok(linked.quotes.some(q => q.pid === p1.id), 'the quotation history stays');

/* 7. convert with an error at EVERY single Drive write: never a visible half customer, never two; the retry finishes it */
let steps = 0, finished = false;
for (let fail = 1; !finished; fail++) {
  const w = world(); w.admin('saveCustomer', { customer: { name: 'A' } }); w.admin('cnoInit', { order: [] });
  const p = w.ed('prospectSave', { prospect: P, reqId: rq() }).prospect; w.ed('quoteSave', { quote: { ...Q, pid: p.id }, reqId: rq() });
  const F = w.Drive.Files, real = { create: F.create, update: F.update }; let k = 0;
  for (const m of ['create', 'update']) F[m] = (...a) => { if (++k === fail) throw new Error('Drive stopped'); return real[m](...a); };
  const r = w.post('editor', 'prospectConvert', { id: p.id }); finished = k < fail; Object.assign(F, real);
  const seen = w.admin('list'), made = seen.customers.filter(c => c.name === P.name);
  assert.ok(made.length <= 1);
  if (made.length) assert.ok(seen.vehicles.some(v => v.customerId === made[0].id && v.plate === '99-0001'), `step ${fail}: a visible customer is complete`);
  if (fail === 3) w.ed('prospectSave', { id: p.id, was: p.at, prospect: { ...P, plate: '99-0002' } });   // corrected between two tries
  const again = w.ed('prospectConvert', { id: p.id }), end = w.admin('list'), mine = end.customers.filter(c => c.name === P.name);
  assert.equal(mine.length, 1, `step ${fail}: one customer`); assert.equal(mine[0].id, again.customer.id); assert.equal(mine[0].no, 2, 'next customer number, used once');
  assert.deepEqual([mine[0].phone, mine[0].lineId, mine[0].note], [P.phone, P.lineId, P.note]);
  const vs = end.vehicles.filter(v => v.customerId === mine[0].id); assert.equal(vs.length, 1); assert.deepEqual([vs[0].plate, vs[0].model, vs[0].policyStart], [fail === 3 ? '99-0002' : '99-0001', 'Test Car', '2027-01-10']);
  const up = w.admin('upload', { meta: { customerId: mine[0].id, vehicleId: vs[0].id, slot: '1', name: 'p.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' }); assert.ok(up.id, 'usable at once');
  assert.equal(w.admin('quoteData').quotes.length, 1); steps++;
}
assert.ok(steps > 15);
{ // the start date goes to the field of its own insurance type (v6.1: separate dates)
  const w = world();
  for (const [ptype, key] of [['motor', 'policyStart'], ['prb', 'prbStart'], ['nonmotor', 'nmOtherStart']]) {
    const p = w.ed('prospectSave', { prospect: { ...P, name: 'T ' + ptype, phone: '', lineId: '', plate: '99-1' + ptype.length, ptype }, reqId: rq() }).prospect;
    const c = w.ed('prospectConvert', { id: p.id }).customer, v = w.admin('list').vehicles.find(x => x.customerId === c.id);
    assert.equal(v.policyStart, ptype === 'motor' ? P.start : '', ptype + ' never fills the Motor dates'); assert.equal(v[key], P.start);
  }
  const p = w.ed('prospectSave', { prospect: { name: 'No plate', vehicle: 'Car X' }, reqId: rq() }).prospect, c = w.ed('prospectConvert', { id: p.id }).customer;
  assert.equal(c.car, 'Car X');
}

/* 7b. separate dates of all three types, as confirmed on the screen */
{
  const w = world(), p = w.ed('prospectSave', { prospect: P, reqId: rq() }).prospect;
  for (const [ptype, issue, start] of [['motor', '2026-12-01', '2027-02-02'], ['prb', '2026-12-01', '2027-03-01'], ['prb', '2026-12-05', '2027-03-03']]) w.ed('quoteSave', { quote: { ...Q, pid: p.id, ptype, issue, start }, reqId: rq() });
  const s = startsOf(p, w.ed('quoteData').quotes); assert.deepEqual(s, { motor: '2027-01-10', nonmotor: '', prb: '2027-03-03' }, 'own date first, then the newest quotation of each type');
  assert.deepEqual(startFields({ ...s, x: '2027-01-01' }), { policyStart: '2027-01-10', prbStart: '2027-03-03' });
  const r = w.ed('prospectConvert', { id: p.id, starts: { motor: '', nonmotor: '2570-04-04', prb: s.prb } }), v = w.admin('list').vehicles.find(x => x.id === r.vehicleId);
  assert.deepEqual([v.policyStart, v.nmOtherStart, v.prbStart, v.policyExpiry], ['', '2027-04-04', '2027-03-03', ''], 'each in its own field; nothing invented');
}
/* 7c. link to a customer whose file does not have the plate: asked, one vehicle, nothing else changes */
{
  const w = world(), c = w.admin('saveCustomer', { customer: { name: 'ลูกค้าเดิม', phone: '0810000001', plate: '99-0009' } });
  const v0 = w.admin('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0002', ym: '2026-01', policyStart: '2026-01-05', insurer: 'KEEP' } });
  const mk = plate => w.ed('prospectSave', { prospect: { ...P, name: 'T ' + plate, plate }, reqId: rq() }).prospect, cars = () => w.admin('list').vehicles.filter(v => v.customerId === c.id).map(v => v.plate).sort();
  const before = JSON.stringify([w.Drive.files[c.id], w.Drive.files[v0.id]]), p = mk('99-0001'), nFiles = Object.keys(w.Drive.files).length;
  assert.deepEqual(w.ed('prospectConvert', { id: p.id, cid: c.id }), { askCar: { plate: '99-0001', vehicle: 'Test Car' } });
  assert.equal(Object.keys(w.Drive.files).length, nFiles, 'asking writes nothing'); assert.equal(w.admin('quoteData').prospects[0].status, 'waiting');
  const r = w.ed('prospectConvert', { id: p.id, cid: c.id, car: true, starts: { motor: '2027-01-10', prb: '2027-02-02' } });
  assert.deepEqual([r.customer.id, r.prospect.status, cars()], [c.id, 'bought', ['99-0001', '99-0002']]);
  const v = w.admin('list').vehicles.find(x => x.id === r.vehicleId); assert.deepEqual([v.policyStart, v.prbStart, v.model], ['2027-01-10', '2027-02-02', 'Test Car']);
  w.ed('prospectConvert', { id: p.id, cid: c.id, car: true }); assert.equal(cars().length, 2, 'again: no second vehicle');
  assert.equal(JSON.stringify([w.Drive.files[c.id], w.Drive.files[v0.id]]), before, 'customer and old vehicle unchanged');
  for (const plate of ['99 0002', '990002', '99-0009', '']) { const q = mk(plate); assert.equal(w.ed('prospectConvert', { id: q.id, cid: c.id, car: true }).prospect.status, 'bought'); } assert.equal(cars().length, 2, 'a plate that is there (any spelling, any month, also "vehicle #1") is not asked and not made again');
  const no = mk('99-0005'); assert.equal(w.ed('prospectConvert', { id: no.id, cid: c.id, car: false }).vehicleId, ''); assert.equal(cars().length, 2, '"only link" makes no vehicle');
  assert.ok(w.as('owner')('histList').items.some(h => h.type === 'vehicle' && h.kind === 'create' && h.target.id === r.vehicleId), 'in the history');
  // stopped at any Drive write: the next try never makes a second vehicle
  for (let fail = 1, end = false; !end; fail++) {
    const u = world(), k = u.admin('saveCustomer', { customer: { name: 'K' } }), z = u.ed('prospectSave', { prospect: P, reqId: rq() }).prospect, F = u.Drive.Files, real = { create: F.create, update: F.update }; let i = 0;
    for (const m of ['create', 'update']) F[m] = (...a) => { if (++i === fail) throw new Error('Drive stopped'); return real[m](...a); };
    u.post('editor', 'prospectConvert', { id: z.id, cid: k.id, car: true }); end = i < fail; Object.assign(F, real);
    u.ed('prospectConvert', { id: z.id, cid: k.id, car: true }); assert.equal(u.admin('list').vehicles.length, 1, 'step ' + fail); assert.equal(u.admin('quoteData').prospects[0].status, 'bought');
  }
}
/* 7d. live updates: other people see prospects, quotations and the converted customer */
{
  const L = lab(), A = L.store('owner'), E = L.store('editor'); await A.init(); await A.loadAll(); await E.init(); await E.loadAll();
  const news = async () => { const n = await E.sync(E.revs.n); E.revs.reset(n.rev); return n; };
  const { prospect: p } = await A.prospectSave({ prospect: P, reqId: rq() }); let nw = await news(); assert.deepEqual([nw.kinds, nw.customers, nw.full], [['quote'], [], undefined], 'only the quotations part');
  assert.equal(A.revs.n, E.revs.n, "one's own save is known");
  const { quote: q } = await A.quoteSave({ quote: { ...Q, pid: p.id }, reqId: rq() }); assert.deepEqual((await news()).kinds, ['quote']);
  await A.quoteStatus(q.id, 'lost'); assert.deepEqual((await news()).kinds, ['quote']); assert.ok(!/ผู้สนใจ|99-0001/.test(L.cache.chg), 'no data in the marker');
  const c = await A.saveCustomer({ name: P.name }); await news(); assert.ok((await A.prospectConvert({ id: p.id })).dup); assert.equal((await news()).kinds, undefined, 'only asked: no news');
  const r = await A.prospectConvert({ id: p.id, confirm: true }); nw = await news(); assert.deepEqual([nw.kinds, nw.customers.map(x => x.id), nw.vehicles.map(x => x.id)], [['quote'], [r.customer.id], [r.vehicleId]]); assert.notEqual(r.customer.id, c.id);
  await A.quoteDelete(q.id); assert.deepEqual((await news()).kinds, ['quote']); await A.prospectDelete(p.id); assert.deepEqual((await news()).kinds, ['quote']);
}
/* 7e. "this device only": same convert rules */
{
  const mem = new Map(); globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const S = new LocalStore(), db = { customers: [{ id: 'c1', name: 'K', plate: '99-0009' }], vehicles: [] }; let i = 0;
  S.loadAll = async () => ({ ...db, files: [], invoices: [] }); S.saveVehicle = async v => { const r = { id: 'v' + (++i), ...v }; db.vehicles.push(r); return r; }; S.saveCustomer = async c => { const r = { id: 'n' + (++i), ...c }; db.customers.push(r); return r; };
  const mk = async plate => (await S.prospectSave({ prospect: { ...P, plate }, reqId: rq() })).prospect, a = await mk('99-0001');
  assert.deepEqual(await S.prospectConvert({ id: a.id, cid: 'c1' }), { askCar: { plate: '99-0001', vehicle: 'Test Car' } }); assert.equal(db.vehicles.length, 0);
  assert.equal((await S.prospectConvert({ id: a.id, cid: 'c1', car: true, starts: { prb: '2027-02-02' } })).vehicleId, 'v1'); assert.deepEqual([db.vehicles[0].prbStart, db.vehicles[0].policyStart], ['2027-02-02', undefined]);
  for (const plate of ['990001', '99 0009']) assert.equal((await S.prospectConvert({ id: (await mk(plate)).id, cid: 'c1', car: true })).vehicleId, ''); assert.equal(db.vehicles.length, 1);
  assert.equal((await S.prospectConvert({ id: (await mk('99-0077')).id, confirm: true })).customer.id, 'n2'); assert.equal(db.customers.length, 2);
}

/* 8. reminders */
assert.equal(validUntil({ issue: '2026-12-25', validDays: 30 }), '2027-01-24');
assert.equal(anniversary('2027-01-10', '2027-01-15'), null, 'not in the first year');
assert.equal(anniversary('2027-01-10', '2027-12-10'), null); assert.deepEqual(anniversary('2027-01-10', '2027-12-11'), { due: '2028-01-10', days: 30 });
assert.deepEqual(anniversary('2027-01-10', '2028-02-09'), { due: '2028-01-10', days: -30 }); assert.equal(anniversary('2027-01-10', '2028-02-10'), null);
assert.equal(anniversary('2028-02-29', '2029-02-10').due, '2029-02-28'); assert.equal(anniversary('2024-06-01', '2027-06-01').days, 0);
const mk = (id, status, x = {}) => ({ id, name: id, status, ptype: 'motor', plate: '', at: '2026-01-05', ...x }), qt = (o, issue, x = {}) => ({ id: 'q' + o + issue, issue, validDays: 30, ptype: 'motor', at: issue, status: 'waiting', ...x });
const D = dealsOf([mk('w', 'waiting'), mk('b', 'bought'), mk('l', 'lost')], ['w', 'b', 'l'].map(p => qt(p, '2026-01-10', { pid: p }))), al = quoteAlerts(D, '2026-12-20');
assert.deepEqual([al.decide.map(x => x.key), al.again.map(x => [x.key, x.due]), al.waiting], [['w'], [['l', '2027-01-10']], 1], 'only "not bought" is reminded; expired + waiting asks for a decision');
const cq = [qt('c', '2026-01-10', { cid: 'c', plate: '1', status: 'lost' }), qt('c', '2026-01-12', { cid: 'c', plate: '1', status: 'bought' }), qt('c', '2026-02-01', { cid: 'c', plate: '1' })];
assert.equal(dealsOf([], cq)[0].status, 'bought'); assert.deepEqual(quoteAlerts(dealsOf([], cq), '2026-12-20'), { decide: [], again: [], waiting: 0 });
assert.equal(dealsOf([], [...cq, qt('c', '2027-01-02', { cid: 'c', plate: '1' })])[0].status, 'waiting', 'a new offer next year is a new decision');
assert.equal(itemsOf({ items: 'x' }).length, 0);
console.log(`quotes: ok (convert interrupted at ${steps} places)`);
