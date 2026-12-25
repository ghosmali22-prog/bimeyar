// The backend is deployed BEFORE the new app, so the app that is live now (v6.1.1) must work completely with it.
// tests/fixtures/store-remote-v6.1.1.js is the frozen, unchanged client of v6.1.1. Synthetic data only. Run: node tests/compat-v611.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lab, file, V611_STORE } from './store-lab.mjs';
import { applyNews } from '../js/live.js';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (a, m) => { assert.ok(a, m); n++; };
const errLog = console.error; console.error = () => { };
// 1. the complete live-update / safe-saving test of v6.1 with the frozen client
const out = execFileSync(process.execPath, [fileURLToPath(new URL('./sync.test.mjs', import.meta.url))], { env: { ...process.env, STORE: 'v6.1.1' }, encoding: 'utf8' });
ok(/sync tests: \d+ passed/.test(out), 'v6.1 behaviour with the frozen client');
// 2. every request the v6.1.1 app can send is still there
const src = readFileSync(V611_STORE, 'utf8'), acts = [...new Set([...src.matchAll(/\bcall\('(\w+)'|action: '(\w+)'/g)].map(m => m[1] || m[2]))], L = lab();
ok(acts.length > 50, 'actions of the old client: ' + acts.length); eq(acts.filter(a => !L.B.ACTIONS[a]), [], 'no action was removed or renamed');
// 3. the old app next to the new one: new records never appear in its lists and never stop it
const O = L.store('owner', V611_STORE), E = L.store('editor', V611_STORE), N = L.store('owner');
const me = await O.init(); eq([me.role, me.owner, me.v, me.sync, O.fast], ['admin', true, 4, 1, true], 'sign-in'); const S = await O.loadAll(); await E.init(); await E.loadAll(); await N.init();
const c = await O.saveCustomer({ name: 'ทดสอบ', phone: '0800000001' }), v = await O.saveVehicle({ customerId: c.id, plate: '99-1111', policyStart: '2026-01-05', policyExpiry: '2027-01-05', prbNo: 'P-1', prbEnd: '2027-01-09' }, { lite: true });
const f = await O.addFile(file(), { name: 'a.pdf', customerId: c.id, vehicleId: v.id, slot: '1', type: 'policy' });
const { prospect: p } = await N.prospectSave({ prospect: { name: 'ผู้สนใจ', plate: '99-2222', ptype: 'motor' }, reqId: 'compat_req_1' });
const { quote: q } = await N.quoteSave({ quote: { pid: p.id, name: 'ผู้สนใจ', ptype: 'motor', issue: '2026-12-25', items: [{ insurer: 'X', price: '100' }] }, reqId: 'compat_req_2' });
const { income: inc } = await N.incomeSave({ income: { cid: c.id, vid: v.id, amount: '100', date: '2026-12-01', ptype: 'motor' }, reqId: 'compat_req_3' });
const near = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), { lapse: lp } = await N.lapseSave({ lapse: { cid: c.id, vid: v.id, kind: 'prb', nm: '', end: near }, reqId: 'compat_req_4' });
const from = E.revs.n, news = await E.sync(from); ok(news.kinds.includes('quote') && news.kinds.includes('lapse') && !news.full, 'an unknown kind of news does no harm');
const lists = { customers: [], vehicles: [], files: [], invoices: [] }; applyNews(lists, news); eq([lists.customers.length, lists.vehicles.length, lists.files.length], [1, 1, 1], 'the old app still gets every normal change');
const all = await E.loadAll(); eq([all.customers.map(x => x.id), all.vehicles.map(x => x.id), all.files.map(x => x.id), all.invoices], [[c.id], [v.id], [f.id], []], 'the list holds only customers, vehicles and files');
eq([all.vehicles[0].prbEnd, (await N.lapseList()).map(l => l.id)], ['2027-01-09', [lp.id]], '"not renewed" is only a mark: the old app still shows the policy with its date');
for (const id of [p.id, q.id, inc.id, lp.id]) ok(!JSON.stringify(all).includes(id), 'new records are not in the old list');
const v2 = await E.saveVehicle({ id: v.id, color: 'แดง' }, { base: { color: '' }, lite: true }); eq([v2.color, v2.prbNo, v2.prbEnd], ['แดง', 'P-1', '2027-01-09'], 'an edit keeps the separate policies');
eq((await O.billList()).bills, [], 'bills'); eq((await O.prbList()).rows, [], 'พ.ร.บ.'); ok('hide' in await O.staffHideGet());
const hist = (await O.histList()).items; ok(hist.some(h => h.type === 'quote') && hist.some(h => h.type === 'lapse') && hist.every(h => h.target && Array.isArray(h.changes) && h.kind), 'the old history page can read every line');
await O.deleteFile(f.id); await O.histRestore((await O.histList()).items[0].id); eq((await O.loadAll()).files.length, 1, 'delete + restore'); ok(S.customers);
console.error = errLog;
console.log(`v6.1.1 app with the new backend: ${n} passed`);
