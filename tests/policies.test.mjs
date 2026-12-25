// v6.1 task B: a พ.ร.บ. / Non-Motor policy fills only its own fields; files in any order give the same result.
import assert from 'node:assert/strict';
import { VFIELDS, POLICY_FIELDS, findVehicle, polKeys, policiesOf, detectVehicles } from '../js/vehicles.js';
import { planBatch, policyDiff, fieldsToSave, composeVehicle, docKind, docRank, newVehicle, basicFrom } from '../js/policies.js';
import { loadBackend } from './fake-drive.mjs';

let n = 0; const ok = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const today = '2026-07-01';
const doc = (docType, slot, v, extra = {}) => ({ docType, slot, ptype: '', nmtype: '', cslot: '', values: { ...(docType === 'prb' ? { policyType: 'พ.ร.บ.' } : {}), ...v }, conf: Object.fromEntries(Object.keys(v).map(k => [k, 0.95])), notes: {}, receipt: {}, prb: {}, ...extra });
const motor = (o = {}) => doc('policy', '1', { plate: '99-1234', vin: 'FAKEVIN0001', brand: 'BRAND-M', model: 'MODEL-M', insurer: 'INS-M', policyNo: 'M-1', policyType: 'ชั้น 1', premium: '15000', policyStart: '2026-06-10', policyExpiry: '2027-06-10', insuredName: 'ทดสอบ เอ', ...o });
const prb = (o = {}, p = {}) => doc('prb', '3', { plate: '99 1234', vin: 'FAKEVIN0001', brand: 'BRAND-P', model: 'MODEL-P', insurer: 'INS-P', policyNo: 'P-1', premium: '600', policyStart: '2026-05-01', policyExpiry: '2027-05-01', insuredName: 'บริษัท ลีสซิ่งทดสอบ จำกัด', ...o }, { prb: { total: 645.21, ...p } });
const cargo = (nmtype, o = {}) => doc('policy', '2', { plate: '99-1234', brand: 'BRAND-N', insurer: 'INS-N', policyNo: 'N-' + nmtype, premium: '3000', policyStart: '2026-06-15', policyExpiry: '2027-06-15', insuredName: 'ทดสอบ เอ', ...o }, { ptype: 'nonmotor', nmtype });
const reg = (o = {}) => doc('registration', '5.1', { plate: '99-1234', vin: 'FAKEVIN0001', brand: 'BRAND-R', color: 'ขาว', ...o });
const row = (d, name) => ({ file: { name }, n: d, ai: 'done', cid: '', vkey: '', slot: '', picked: {}, cconf: 'none', vconf: 'none', sconf: 'none', conf: 'none', ptype: '', nmtype: '' });
const perms = a => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
/** The result of a batch, files arriving in this order one after the other (as the AI finishes) */
function run(docs, { customers = [], vehicles = [], fixedCid = '' } = {}) {
  const u = { items: [], newCust: {}, newVeh: {}, smart: !fixedCid, fixedCid };
  for (const [name, d] of docs) { u.items.push(row(d, name)); planBatch(u, { customers, vehicles, today }); }
  const by = Object.fromEntries(u.items.map(it => [it.file.name, { cid: it.cid, vkey: it.vkey, slot: it.slot, route: !!it.prbRoute, ask: it.ask, diff: it.nameDiff, conf: it.conf }]));
  return { by: Object.fromEntries(Object.entries(by).sort()), veh: Object.fromEntries(Object.entries(u.newVeh).map(([k, x]) => [k, { ym: x.ym, data: x.data }]).sort()), cust: Object.fromEntries(Object.entries(u.newCust).map(([k, x]) => [k, x.data]).sort()) };
}
const sameInAnyOrder = (docs, ctx, m) => { const all = perms(docs).map(p => run(p, ctx)); for (const r of all) assert.deepEqual(r, all[0], m); n++; return all[0]; };

// 1) new vehicle from Motor + พ.ร.บ. + Carrier + Cargo + registration: 120 orders, one result
{
  const r = sameInAnyOrder([['a', motor()], ['b', prb()], ['c', cargo('carrier')], ['d', cargo('cargo')], ['e', reg()]], {}, 'any order, same result');
  const v = Object.values(r.veh);
  ok(v.length, 1, 'one vehicle, although the start months differ');
  ok(v[0].ym, '2026-06', 'month of the Motor policy');
  const d = v[0].data;
  ok([d.brand, d.insurer, d.policyNo, d.premium, d.policyStart, d.policyExpiry], ['BRAND-M', 'INS-M', 'M-1', '15000', '2026-06-10', '2027-06-10'], 'Motor is the source of truth');
  ok([d.prbNo, d.prbInsurer, d.prbStart, d.prbEnd, d.prbPremium], ['P-1', 'INS-P', '2026-05-01', '2027-05-01', '645.21'], 'พ.ร.บ. in its own fields');
  ok([d.nmCarrierNo, d.nmCargoNo, d.nmCarrierEnd], ['N-carrier', 'N-cargo', '2027-06-15'], 'carrier and cargo never overwrite each other');
  ok(d.color, 'ขาว', 'registration fills what Motor does not say');
  ok(d.basicFrom, undefined, 'no mark when Motor is there');
  ok(Object.keys(r.cust).length, 1, 'the leasing company of the พ.ร.บ. is no second customer');
  ok([r.by.b.route, !!r.by.b.diff, r.by.b.conf], [false, true, 'low'], 'the other printed name is shown');
}
// 2) only a พ.ร.บ.: empty plate, VIN, brand only, marked
{
  const r = run([['b', prb()]], { customers: [{ id: 'C1', name: 'ทดสอบ เอ' }], fixedCid: 'C1' }), d = Object.values(r.veh)[0].data;
  ok(Object.keys(d).sort(), ['basicFrom', 'brand', 'plate', 'prbEnd', 'prbInsurer', 'prbNo', 'prbPremium', 'prbStart', 'vin'].sort(), 'nothing else is filled');
  ok(d.basicFrom, 'prb:plate,vin,brand');
  ok(basicFrom(d, 'brand'), 'prb');
}
const C = [{ id: 'C1', name: 'ทดสอบ เอ' }];
const M = { id: 'V1', customerId: 'C1', plate: '99-1234', vin: 'FAKEVIN0001', ym: '2026-06', brand: 'BRAND-M', insurer: 'INS-M', policyNo: 'M-1', policyType: 'ชั้น 1', premium: '15000', policyStart: '2026-06-10', policyExpiry: '2027-06-10' };
const P = { id: 'V2', customerId: 'C1', plate: '99-1234', vin: 'FAKEVIN0001', ym: '2026-05', brand: 'BRAND-P', prbNo: 'P-1', prbInsurer: 'INS-P', prbStart: '2026-05-01', prbEnd: '2027-05-01', basicFrom: 'prb:plate,vin,brand' };
// 3) a พ.ร.บ. on a vehicle that has Motor
{
  const d = policyDiff(M, prb(), { slot: '3' });
  ok(d.map(x => x.key).sort(), ['prbEnd', 'prbInsurer', 'prbNo', 'prbPremium', 'prbStart'], 'only its own fields are suggested');
  ok(policyDiff({ ...M, brand: '', vin: '' }, prb(), { slot: '3' }).every(x => x.key.startsWith('prb')), true, 'Motor exists: not even empty basics');
  ok(policyDiff(M, cargo('cargo'), { slot: '2' }).every(x => x.key.startsWith('nmCargo')), true, 'Non-Motor: only its kind');
  ok(policyDiff(M, prb(), { slot: '1' }).every(x => x.key.startsWith('prb')), true, 'also when the user puts it in folder 1');
  ok(policyDiff({ ...M, ...P, id: 'V1', policyNo: 'M-1', basicFrom: '' }, prb({ policyNo: 'P-2', policyStart: '2027-05-01', policyExpiry: '2028-05-01' }), { slot: '3' }), Object.assign([], { other: true }), "last year's พ.ร.บ. is never replaced");
  const doubt = policyDiff(M, { ...prb({ policyExpiry: '2057-05-01' }), notes: { policyExpiry: 'v.order' } }, { slot: '3' });
  ok(doubt.find(x => x.key === 'prbEnd').on, false, 'a doubtful date is not ticked');
}
// 4) Motor arrives at a พ.ร.บ.-only record: Motor wins, shown, mark gone, พ.ร.บ. untouched
{
  const rows = policyDiff(P, motor({ policyStart: '2026-06-10' }), { slot: '1' }), f = fieldsToSave(P, rows.filter(x => x.on));
  ok(rows.find(x => x.key === 'brand').on, true); ok(f.brand, 'BRAND-M');
  ok(f.basicFrom, 'prb:plate,vin', 'the brand is Motor data now');
  ok(Object.keys(f).some(k => k.startsWith('prb')), false);
  const old = { ...M, policyType: 'พ.ร.บ.', policyNo: 'P-0', policyStart: '2025-06-01', policyExpiry: '2026-06-01', insurer: 'INS-P' };
  const g = fieldsToSave(old, policyDiff(old, motor(), { slot: '1' }).filter(x => x.on));
  ok([g.prbNo, g.prbStart, g.prbEnd, g.policyNo], ['P-0', '2025-06-01', '2026-06-01', 'M-1'], 'an old พ.ร.บ. in the Motor fields is kept in its own fields');
}
// 5) which record: same insurance year, renewal, unclear
{
  const at = (s, e, list, slot = '3', no = 'P-9') => { const f = findVehicle({ plate: '991234', policyNo: no, policyStart: s, policyExpiry: e }, slot, list); return f.vid || (f.ask ? 'ask:' + f.ask.join() : f.add ? 'new ' + f.ym : ''); };
  ok(at('2026-05-01', '2027-05-01', [M]), 'V1', 'another start month, same year -> same record');
  ok(at('2027-05-20', '2028-05-20', [M]), 'new 2027-05', "next year's renewal -> new record");
  ok(at('2027-06-10', '2028-06-10', [M]), 'new 2027-06');
  ok(at('2026-12-10', '2027-12-10', [M]), 'ask:V1', 'half a year: ask');
  ok(at('2024-06-10', '2025-06-10', [M]), 'ask:V1', 'an older one: ask');
  ok(at('2026-06-10', '2027-06-10', [{ ...M, prbNo: 'P-8', prbStart: '2025-09-01', prbEnd: '2026-09-01' }]), 'ask:V1', "the record holds last year's พ.ร.บ.: ask, never replace");
  ok(at('2026-05-01', '2027-05-01', [P], '3', 'P-1'), 'V2', 'the same policy again');
  ok(at('2027-05-01', '2028-05-01', [P]), 'new 2027-05', 'renewal of a พ.ร.บ.-only record');
  ok(at('2026-06-10', '2027-06-10', [P], '1', 'M-1'), 'V2', 'Motor joins the waiting พ.ร.บ. record');
  ok(at('2027-06-10', '2028-06-10', [M], '1', 'M-2'), 'new 2027-06', 'Motor renewal as before');
  ok(at('', '', [M]), 'V1', 'no date read, one record');
  ok(at('', '', [M, { ...M, id: 'V0', ym: '2025-06', policyStart: '2025-06-10', policyExpiry: '2026-06-10' }]), 'ask:V1,V0');
  ok(at('2026-05-01', '2027-05-01', [M, { ...M, id: 'V0', ym: '2025-06', policyStart: '2025-06-10', policyExpiry: '2026-06-10' }]), 'V1', 'two years: the one it overlaps most');
}
// 6) existing vehicle, two batches in both orders end the same
{
  const save = (v, d, slot) => ({ ...v, ...fieldsToSave(v, policyDiff(v, d, { slot }).filter(x => x.on)) });
  const first = { id: 'X', customerId: 'C1', ym: '2026-06', plate: '99-1234' };
  const a = save(save(save(first, motor(), '1'), prb(), '3'), cargo('cargo'), '2'), b = save(save(save(first, cargo('cargo'), '2'), prb(), '3'), motor(), '1');
  delete a.basicFrom; delete b.basicFrom;
  ok(b, a, 'saved one by one in another order: the same data');
}
// 7) batch into an existing customer, with a renewal of both, any order
{
  const r = sameInAnyOrder([['m2', motor({ policyNo: 'M-2', policyStart: '2027-06-10', policyExpiry: '2028-06-10' })], ['p2', prb({ policyNo: 'P-2', policyStart: '2027-05-01', policyExpiry: '2028-05-01' })], ['p1', prb()], ['r', reg()]], { customers: C, vehicles: [M] }, 'renewal batch');
  ok([r.by.p1.vkey, r.by.m2.vkey, r.by.p2.vkey === r.by.m2.vkey], ['V1', 'N:C1|991234|2027-06', true], "this year's พ.ร.บ. to the old record, next year's to the new one");
}
// 8) what the user typed or picked stays when more files arrive
{
  const u = { items: [row(prb(), 'p')], newCust: {}, newVeh: {}, smart: false, fixedCid: 'C1' }, ctx = { customers: C, vehicles: [], today };
  planBatch(u, ctx); const a = Object.values(u.newVeh)[0]; a.ok = true; a.edit = { vin: 'TYPED' };
  u.items.push(row(motor(), 'm')); planBatch(u, ctx); const b = Object.values(u.newVeh);
  ok([b.length, b[0].data.vin, b[0].data.brand, b[0].ok, b[0].ym], [1, 'TYPED', 'BRAND-M', false, '2026-06']);
  u.items[0].picked.veh = true; u.items[0].vkey = newVehicle(u, {}, 'C1', { plate: '99-1234' }, '2026-05', true); planBatch(u, ctx);
  ok([u.items[0].vkey, u.items[1].vkey.startsWith('N:')], ['N:C1|991234|2026-05', true]);
}
// 9) พ.ร.บ. alone from the Smart upload: to its vehicle when known, else to the พ.ร.บ. section as before
ok(run([['p', prb()]]).by.p.route, true);
ok(run([['p', prb()]], { customers: C, vehicles: [M] }).by.p, { cid: 'C1', vkey: 'V1', slot: '3', route: false, ask: null, diff: 'บริษัท ลีสซิ่งทดสอบ จำกัด', conf: 'low' });
// 10) move tool: a พ.ร.บ. gives no Motor data
{
  const own = composeVehicle([{ n: prb(), slot: '3' }]);
  const d = detectVehicles(C[0], [{ id: 'f', customerId: 'C1', name: 'scan.pdf' }], [], { f: { ...prb().values, _own: own } }).vehicles[0].data;
  ok([d.insurer, d.policyNo, d.prbNo, d.basicFrom], [undefined, undefined, 'P-1', 'prb:plate,vin,brand']);
}
ok(docKind(prb(), '1').kind, 'prb'); ok(docRank({ n: motor(), slot: '1' }, { n: prb(), slot: '3' }) < 0, true);
// 11) backend: same field list, per-field merge, old records unchanged, only filled fields are sent
{
  const { B, Drive } = loadBackend('ACTIONS, VFIELDS, POLICY_KEYS'), user = { email: 'owner@example.com' };
  ok([...B.POLICY_KEYS].sort(), [...POLICY_FIELDS].sort());
  for (const k of VFIELDS) assert.ok(k in B.VFIELDS, k + ' is missing in Code.gs');
  const c = B.ACTIONS.saveCustomer.run({ customer: { name: 'ทดสอบ เอ' } }, user);
  const v = B.ACTIONS.saveVehicle.run({ vehicle: { customerId: c.id, plate: '99-1234', policyNo: 'M-1', policyStart: '2026-06-10', policyExpiry: '2027-06-10' } }, user);
  ok('prbNo' in v, false, 'an old record looks exactly as before');
  B.ACTIONS.saveVehicle.run({ vehicle: { id: v.id, prbNo: 'P-1', prbStart: '2026-05-01', prbEnd: '2027-05-01' } }, user);
  const w = B.ACTIONS.saveVehicle.run({ vehicle: { id: v.id, nmCargoNo: 'N-1' } }, user), j = JSON.parse(Drive.files[v.id].description);
  ok([w.prbEnd, w.nmCargoNo, w.policyExpiry, w.policyNo, j.prbNo], ['2027-05-01', 'N-1', '2027-06-10', 'M-1', 'P-1']);
  assert.throws(() => B.ACTIONS.saveVehicle.run({ vehicle: { id: v.id, prbEnd: '2026-01-01' } }, user), /Expiry/); n++;
}
ok(polKeys('nonmotor', 'pa').no, 'nmPaNo'); ok(policiesOf(P).map(x => x.kind), ['prb']);
console.log(n + ' checks passed');
