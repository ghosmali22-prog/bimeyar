// v6.2 net income per sale: storage, one record per policy year, duplicate warning, undo, history kept when a vehicle is gone;
// and the canary proof that editor / staff / viewer / no access NEVER get any of it, whatever action they call.
// Synthetic data only. Run: node tests/income.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend } from './fake-drive.mjs';
import { cleanIncome, cleanAmount, sameSale, incomeTotals, incomeOfVehicle, satangOf, fmtSatang } from '../js/income.js';
import { LocalStore } from '../js/store-local.js';
import { lab } from './store-lab.mjs';

const env = loadBackend('ACTIONS, doPost, incomeClean, incomeSame, backupItems, testAuth: email => { verify = () => ({ email }); json = x => x; }');
const { B, Drive, props, cache, logs } = env;
props.ACL = JSON.stringify({ 'admin@example.com': 'admin', 'editor@example.com': 'editor', 'staff@example.com': 'staff', 'viewer@example.com': 'viewer' });
const post = (who, action, req = {}) => { B.testAuth(who + '@example.com'); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
const admin = (action, req) => { const r = post('admin', action, req); if (!r.ok) throw Object.assign(new Error(r.message), { code: r.error }); return r.data; };
const showErr = console.error; console.error = () => {};   // the backend logs every refused call
const bad = (fn, code) => assert.throws(fn, e => e.code === code, 'expected ' + code);

/* 1. pure helpers = backend */
for (const [a, b] of [['1,234.5', '1234.50'], ['0012', '12.00'], ['-300.05', '-300.05'], ['๑๒๓', '123.00'], ['0', ''], ['0.00', ''], ['', ''], ['1.234', ''], ['abc', ''], [null, ''], ['12345678901', '']]) assert.equal(cleanAmount(a), b, String(a));
assert.deepEqual([satangOf('1234.5'), satangOf('-0.05'), fmtSatang(123450), fmtSatang(-5), fmtSatang(0)], [123450, -5, '1,234.50', '-0.05', '0.00']);
for (const x of [{ amount: '1,000', date: '2026-12-01', ptype: 'motor', note: ' a\tb ', policyNo: 'P-1', start: '2027-01-05' }, { amount: '5', date: '2569-12-01', ptype: 'prb' }]) assert.deepEqual({ ...cleanIncome(x) }, { ...B.incomeClean(x) });
for (const x of [{}, null, { amount: '5', date: '', ptype: 'prb' }, { amount: '5', date: '2026-01-01', ptype: 'x' }, { amount: '0', date: '2026-01-01', ptype: 'motor' }]) { assert.equal(cleanIncome(x), null); bad(() => B.incomeClean(x), 'bad_request'); }

/* 2. one record per policy year: a renewal never replaces the year before */
const c = admin('saveCustomer', { customer: { name: 'ทดสอบ TEST' } }), c2 = admin('saveCustomer', { customer: { name: 'ทดสอบ 2', plate: '99-0009' } });
const v = admin('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', ym: '2025-12', policyStart: '2025-12-10' } });
const v2 = admin('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', ym: '2026-12', policyStart: '2026-12-10' } });
const other = admin('saveVehicle', { vehicle: { customerId: c2.id, plate: '99-0002', ym: '2026-12' } });
let n = 0;
const add = (x, more = {}) => admin('incomeSave', { reqId: 'income_req_' + (++n), income: { cid: c.id, vid: v.id, ptype: 'motor', date: '2025-12-11', start: '2025-12-10', amount: '7654321.09', note: 'NOTECANARY', policyNo: 'POLCANARY1', ...x }, ...more });
const y1 = add().income, y2 = add({ vid: v2.id, date: '2026-12-11', start: '2026-12-10', amount: '8765432.10', policyNo: 'POLCANARY2' }).income;
assert.deepEqual([y1.py, y2.py, y1.plate, y1.name, y1.by], ['2025', '2026', '99-0001', 'ทดสอบ TEST', 'admin@example.com']);
const items = () => admin('incomeList').items;
assert.equal(items().length, 2);
assert.equal(add({}, { reqId: 'income_req_1' }).income.id, y1.id, 'the same click sent twice = one record');
bad(() => add({ vid: other.id }), 'bad_request');
bad(() => add({ cid: 'missing_customer' }), 'not_found');
assert.equal(add({ cid: c2.id, vid: 'L:' + c2.id, policyNo: '', amount: '1' }).income.plate, '99-0009', 'vehicle #1 without making a folder');

/* 3. same policy + same year (or same car, type and year): asked first, saved only after "yes" */
const before = items().length;
for (const x of [{}, { policyNo: 'pol canary-1', ptype: 'prb' }, { policyNo: '' }, { policyNo: 'ANOTHER' }]) assert.equal(add(x).dup[0].id, y1.id);
assert.equal(items().length, before);
assert.ok(add({ ptype: 'prb', policyNo: '' }).income, 'another insurance type of the same car is no duplicate');
const twice = add({ note: 'on purpose' }, { confirm: true }).income; assert.ok(twice.id);
const pairs = items();
for (const a of pairs) for (const b of pairs) assert.equal(sameSale(a, b), B.incomeSame(a, b));

/* 4. edit + delete can be undone; an old screen can not overwrite a newer change */
const edit = (r, x, more) => admin('incomeSave', { id: r.id, was: r.upAt || r.at, income: { ...r, ...x }, ...more });
const e1 = edit(y1, { amount: '100', note: 'x', cid: c2.id, name: 'HACK', plate: 'HACK' });
assert.deepEqual([e1.income.amount, e1.income.cid, e1.income.name, e1.income.plate], ['100.00', c.id, 'ทดสอบ TEST', '99-0001'], 'who and which car never change');
bad(() => edit(y1, { amount: '200' }), 'changed');
assert.equal(edit(y2, { start: '2025-12-10' }).dup.length > 0, true, 'an edit into an existing policy year asks too');
assert.equal(admin('incomeUndo', { h: e1.h }).income.amount, '7654321.09');
bad(() => admin('incomeUndo', { h: e1.h }), 'undo_unavailable');
const d = admin('incomeDelete', { id: twice.id });
assert.equal(items().find(r => r.id === twice.id).del, '1');
bad(() => admin('incomeDelete', { id: twice.id }), 'deleted');
assert.ok(admin('incomeUndo', { h: d.h }).dup, 'bringing back a double asks first');
assert.equal(admin('incomeUndo', { h: d.h, confirm: true }).income.del, undefined);
assert.deepEqual(admin('incomeHist', { id: twice.id }).items.map(h => h.kind), ['restore', 'delete']);
assert.ok(Object.values(Drive.files).every(f => !f.trashed), 'nothing in the Drive trash');
// an admin can undo income only, never another history line
admin('saveCustomer', { customer: { id: c2.id, name: 'ทดสอบ 2', note: 'changed' } });
const ownerHist = post('owner', 'histList').data.items, custLine = ownerHist.find(h => h.type === 'customer');
assert.ok(custLine && ownerHist.some(h => h.type === 'income'));
bad(() => admin('incomeUndo', { h: custLine.id }), 'not_found');
assert.equal(post('admin', 'histList').error, 'role');

/* 5. vehicle moved, merged or deleted, customer deleted: the income history stays */
const count = items().length;
admin('vehMerge', { fromId: v.id, toId: v2.id, fileIds: [], deleteFrom: true });
admin('deleteVehicle', { id: v2.id });
admin('deleteCustomer', { id: c.id });
assert.equal(items().length, count);
assert.equal(items().find(r => r.id === y1.id).plate, '99-0001');
assert.ok(edit(items().find(r => r.id === y1.id), { note: 'NOTECANARY still editable' }).income);
const live = items().filter(r => !r.del);
assert.deepEqual(incomeOfVehicle(live, c.id, { id: 'new-record', plate: '99 0001' }).map(r => r.py)[0], '2026', 'found by plate after a move');

/* 6. totals by month and year, exact satang */
const T = incomeTotals([{ date: '2026-01-31', amount: '0.10', ptype: 'motor' }, { date: '2026-01-01', amount: '0.20', ptype: 'prb' }, { date: '2026-12-31', amount: '-0.05', ptype: 'motor' }, { date: '2025-12-31', amount: '9', ptype: 'motor' }], '2026');
assert.deepEqual([T.months[0], T.months[11], T.total, T.n, T.types.motor, T.years], [30, -5, 25, 3, 5, ['2026', '2025']]);

/* 7. CANARY: every action, every role below admin, many shapes: no amount, id, note, policy or even the word */
const secret = items(), histIds = ownerHist.filter(h => h.type === 'income').map(h => h.id);
const incFolder = Object.values(Drive.files).find(f => f.appProperties.bimeyar === 'incomes');
const TOK = ['7654321', '8765432', 'NOTECANARY', 'POLCANARY', ...secret.map(r => r.id), ...histIds, incFolder.id];
const f1 = admin('upload', { meta: { customerId: c2.id, vehicleId: other.id, slot: '1', name: 'p.pdf', mime: 'application/pdf' }, data: 'VEVTVA==' });
const ids = [secret[0].id, secret[1].id, incFolder.id, histIds[0], c2.id, other.id, f1.id];
const shapes = id => [{}, { id }, { h: id }, { id, cid: c2.id, customerId: c2.id }, { ids: [id] }, { customerId: id, vehicleId: id }, { file: { id } }, { customer: { id } }, { vehicle: { id, customerId: c2.id } }, { fileId: id, id },
  { q: 'POLCANARY' }, { q: 'income' }, { bill: { customerId: c2.id, cust: { name: 'x' }, rows: [{ vehicleId: id }], src: [{ id, name: 'n' }], n: 1 }, reqId: 'canary_' + id, view: 'main', pdf: '' }, { reqId: 'income_req_1', income: { cid: c2.id, amount: '1', date: '2026-01-01', ptype: 'motor' } }];
const err = console.error; console.error = (...a) => logs.push(a.join(' '));
const leaks = []; let calls = 0;
// what was sent in may come back as an echo; everything else may not
const check = (who, action, req, res) => { const s = JSON.stringify(res), sent = JSON.stringify(req); for (const k of TOK) if (s.includes(k) && !sent.includes(k)) leaks.push(`${who} ${action} ${sent.slice(0, 90)} → ${k}`); };
const actions = Object.keys(B.ACTIONS), incomeActs = actions.filter(a => a.startsWith('income'));
assert.deepEqual(incomeActs.sort(), ['incomeDelete', 'incomeHist', 'incomeList', 'incomeSave', 'incomeUndo']);
for (const a of incomeActs) assert.equal(B.ACTIONS[a].need, 'admin');
for (const who of ['editor', 'staff', 'viewer', 'nobody']) {
  const me = post(who, 'me'); assert.equal(JSON.stringify(me).includes('"inc"'), false, who + ' does not learn that it exists');
  for (const action of actions) for (const id of ids) for (const req of shapes(id)) {
    if (/^(createDeviceSession|prefsSave|bgSet)$/.test(action) && id !== ids[0]) continue;
    let res; try { res = post(who, action, req); } catch (e) { res = { thrown: String(e?.message) }; }
    calls++; check(who, action, req, res);
    if (incomeActs.includes(action)) assert.equal(res.error, who === 'nobody' ? 'forbidden' : 'role');
  }
}
console.error = err;
assert.deepEqual(leaks, [], 'income leaked:\n' + leaks.join('\n'));
const now = items(); assert.deepEqual(now, secret, 'nobody below admin changed or removed anything');
for (const k of TOK) assert.equal(JSON.stringify([cache, logs]).includes(k) && !ids.includes(k), false, 'never in the server cache or logs: ' + k);
assert.equal(admin('me').inc, 1);
assert.ok(TOK.slice(0, 4).every(k => JSON.stringify(now).includes(k)), 'the canaries are really there');
// for admins too: only the income actions return it, not lists, search, bills or files
for (const action of actions.filter(a => !incomeActs.includes(a))) for (const req of [{}, { id: secret[0].id }, { cid: c2.id }]) {
  console.error = () => {}; let res; try { res = post('admin', action, req); } catch { res = {}; } console.error = err; check('admin', action, req, res);
}
assert.deepEqual(leaks, []);

/* 8. the owner's backup has it (and only the owner gets backups) */
assert.equal(B.backupItems().filter(x => x.type === 'income').length, secret.length);
for (const a of actions.filter(a => a.startsWith('backup'))) assert.equal(B.ACTIONS[a].need, 'owner');

/* 9. never on a bill, a file or in this browser's storage; the screens check the role again */
const src = f => readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
for (const f of ['billui.js', 'billpaper.js', 'billexport.js', 'billdraft.js', 'store-remote.js']) assert.ok(!/income(Of|Totals|Box)|from '\.\/income/.test(src(f)), f);
assert.ok(!/localStorage|sessionStorage|indexedDB|caches\b/.test(src('incomeui.js').replace(/^\/\/.*$/gm, '')), 'memory only');
assert.match(src('incomeui.js'), /incomeOn\(\) \? fn\(el\) : undefined/);

/* 10. "this device only" mode follows the same rules */
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const L = new LocalStore(), lc = { id: 'c1', name: 'ทดสอบ', plate: '99-0001' };
L._assert = async (t, id) => { if (id !== 'c1') throw Object.assign(new Error(), { code: 'not_found' }); return lc; };
const la = (x, m = {}) => L.incomeSave({ reqId: 'local_' + (++n), income: { cid: 'c1', vid: 'L:c1', ptype: 'motor', date: '2026-01-02', amount: '10', ...x }, ...m });
const r1 = (await la()).income;
assert.ok((await la()).dup); assert.ok((await la({ start: '2027-01-02' })).income);
const le = await L.incomeSave({ id: r1.id, was: r1.at, income: { ...r1, amount: '20' } });
assert.equal((await L.incomeUndo({ h: le.h })).income.amount, '10.00');
const ld = await L.incomeDelete(r1.id); assert.equal((await L.incomeList()).find(r => r.id === r1.id).del, '1');
assert.equal((await L.incomeUndo({ h: ld.h })).income.del, undefined);

/* 11. live updates: every income write is in CHANGES as NO_NEWS; nobody gets a change number, a kind, an id or a reload, also not after an error */
{
  const W = lab(), { B: b } = W; W.props.ACL = JSON.stringify({ 'admin@example.com': 'admin', ...JSON.parse(W.props.ACL) });
  console.error = () => {};
  for (const a of Object.keys(b.ACTIONS).filter(a => /^income/.test(a) && !['incomeList', 'incomeHist'].includes(a))) assert.equal(b.CHANGES[a], b.NO_NEWS, a);
  const say = (who, action, req = {}) => W.post({ token: who, action, ...req }), as = (who, action, req) => { const r = say(who, action, req); assert.ok(r.ok, action + ' ' + r.message); return r; };
  const cc = as('admin', 'saveCustomer', { customer: { name: 'ทดสอบ' } }).data, vv = as('admin', 'saveVehicle', { vehicle: { customerId: cc.id, plate: '99-0001', ym: '2026-12' } }).data;
  const LOW = ['editor', 'staff', 'viewer'], stores = {}; for (const w of LOW) { stores[w] = W.store(w); await stores[w].init(); await stores[w].loadAll(); await stores[w].sync(+W.props.CHG_N); }
  const at = +W.props.CHG_N, seen = {}; for (const w of LOW) seen[w] = JSON.stringify([await stores[w].sync(at), as(w, 'list').data.rev, as(w, 'boot').data.list.rev]);
  const quiet = async (name, fn) => {
    const r = fn();
    assert.equal(r?.rev, undefined, name + ': no change number in the answer');
    assert.equal(+W.props.CHG_N, at, name + ': the shared number did not move');
    for (const w of LOW) assert.equal(JSON.stringify([await stores[w].sync(at), as(w, 'list').data.rev, as(w, 'boot').data.list.rev]), seen[w], `${name}: ${w} is told nothing`);
    return r;
  };
  const inc = { cid: cc.id, vid: vv.id, ptype: 'motor', date: '2026-12-01', amount: '7654321.09' };
  const made = (await quiet('save', () => as('admin', 'incomeSave', { reqId: 'income_live_1', income: inc }))).data.income;
  const ed2 = (await quiet('edit', () => as('admin', 'incomeSave', { id: made.id, was: made.at, income: { ...made, amount: '5' } }))).data;
  await quiet('undo', () => as('admin', 'incomeUndo', { h: ed2.h }));
  await quiet('delete', () => as('admin', 'incomeDelete', { id: made.id }));
  const line = () => as('owner', 'histList').data.items.find(h => h.type === 'income' && !h.undone);
  await quiet("the owner's Restore in Trash & History", () => as('owner', 'histRestore', { id: line().id }));
  await quiet('a refused save', () => { assert.equal(say('admin', 'incomeSave', { reqId: 'income_live_2', income: {} }).ok, false); });
  const up = W.Drive.Files.update, cr = W.Drive.Files.create; W.Drive.Files.update = W.Drive.Files.create = () => { throw new Error('Drive stopped'); };
  await quiet('Drive error while saving', () => { assert.equal(say('admin', 'incomeSave', { reqId: 'income_live_3', income: { ...inc, date: '2024-01-01' } }).ok, false); });
  await quiet('Drive error in Restore', () => { assert.equal(say('owner', 'histRestore', { id: line().id }).ok, false); });
  W.Drive.Files.update = up; W.Drive.Files.create = cr;
  // the owner restores income from a backup: silent too; together with a customer the customer's change is announced as always
  const key = `income:${made.id}:note`, itemsNow = () => as('admin', 'incomeList').data.items.find(r => r.id === made.id);
  const bk = as('owner', 'backupNow').data, bid = bk.id || as('owner', 'backupStatus').data.files?.[0]?.id || Object.values(W.Drive.files).find(f => f.appProperties.bimeyar === 'backup').id;
  as('admin', 'incomeSave', { id: made.id, was: itemsNow().upAt || itemsNow().at, income: { ...itemsNow(), amount: '9' } });
  await quiet('restore from a backup', () => { const r = as('owner', 'backupRestore', { id: bid, keys: [`income:${made.id}:amount`], now: { [`income:${made.id}:amount`]: '9.00' } }); assert.equal(r.data.restored, 1); return r; });
  assert.ok(!JSON.stringify(W.cache).includes(made.id)); assert.ok(as('admin', 'saveCustomer', { customer: { id: cc.id, note: 'x' } }).rev > at, 'the next normal save is announced');
  console.error = err;
}
console.log(`income: ok (${calls} calls below admin over ${actions.length} actions, nothing leaked)`);
