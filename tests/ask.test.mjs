// v6.1.1 the magnifier at the top (ask) and the page "Policies expiring" (expiryPage). Synthetic data only.
// Run: node tests/ask.test.mjs
import assert from 'node:assert/strict';
import { ask } from '../js/assistant.js';
import { expiryPage } from '../js/dash.js';

let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const customers = [
  { id: 'C1', name: 'บริษัท ทดสอบ จำกัด', plate: '', phone: '0800000001', car: '' },
  { id: 'C2', name: 'นายสมมติ ใจดี', plate: '1กก 1234 กรุงเทพมหานคร', phone: '0800005678', car: '', policyStart: '2026-05-01' },
  { id: 'C3', name: 'Test Person', plate: '', phone: '', car: '' }];
const vehicles = [
  { id: 'a', customerId: 'C1', plate: '99-1234', ym: '2026-07' }, { id: 'd', customerId: 'C1', plate: '99-1234', ym: '2027-07' },
  { id: 'b', customerId: 'C1', plate: '99-5678', ym: '2026-12' }, { id: 'e', customerId: 'C3', plate: '2ขค 4321', ym: '2026-03' }];
const F = (id, customerId, vehicleId, name, type = 'policy', day = 1) => ({ id, customerId, vehicleId, name, type, note: '', mime: 'application/pdf', createdAt: `2026-0${day}-01T00:00:00Z`, expiry: '' });
const files = [F('f1', 'C1', 'a', 'policy one.pdf', 'policy', 1), F('f2', 'C1', 'd', 'policy two.pdf', 'policy', 2), F('f3', 'C1', 'b', 'other car.pdf', 'policy', 3), F('f4', 'C1', '', 'id card.pdf', 'id', 4),
  F('f5', 'C1', '', '99-1234 - ทดสอบ(07) - สลิป.pdf', 'payment', 5), F('f6', 'C2', '', '1กก 1234 - สมมติ(05) - กรมธรรม์.pdf', 'policy', 6), F('f7', 'C3', 'e', 'x.pdf'), F('f8', 'C3', '', '55-0001 slip.pdf', 'payment', 7)];
const go = q => { const r = ask(q, { customers, files, vehicles }); return [(r.vehicles || []).map(h => h.v.id), r.files.map(f => f.id), r.customers.map(c => c.id)]; };

for (const q of ['99-1234', '991234', '99 1234', ' 99-1234 ', '๙๙-๑๒๓๔', '۹۹۱۲۳۴']) eq(go(q), [['d', 'a'], ['f5', 'f2', 'f1'], []], `"${q}": the vehicle (newest first) and only its files`);
eq(ask('991234', { customers, files, vehicles }).vehicles[0].c.name, 'บริษัท ทดสอบ จำกัด', 'with its customer');
eq(go('5678'), [['b'], ['f3'], []], 'part of a plate: not the phone number of somebody else');
eq(go('99'), [['d', 'b', 'a'], ['f5', 'f3', 'f2', 'f1'], []], 'first digits: every matching vehicle');
for (const q of ['1กก 1234', '1กก1234', '1กก-1234', 'กก1234']) eq(go(q), [['L:C2'], ['f6'], []], `"${q}": Thai letters`);
for (const q of ['2ขค4321', '2ขค 4321', 'ขค 43']) eq(go(q), [['e'], ['f7'], []], q);
eq(go('99-9999'), [[], [], []], 'unknown plate: nothing, not every customer with a "99"');
eq(go('55-0001'), [[], ['f8'], []], 'no such vehicle, but a file with this number');
eq(ask('99-1234', { customers, files }).files.map(f => f.id).sort(), ['f5'], 'without a vehicle list: only the file named with the plate');
// everything else as before
eq(go('Test Person'), [[], ['f8', 'f7'], ['C3']], 'customer name'); eq(go('id card'), [[], ['f4'], []], 'type of file');
eq(go('0800005678'), [[], ['f6'], ['C2']], 'phone number'); eq(go('policy 99-5678')[0], [], 'a sentence stays a sentence');
eq(ask('new customer Somebody', { customers, files, vehicles }).action, { type: 'new-customer', name: 'Somebody' }); eq(go(''), [[], [], []]);

/* ---- the page "Policies expiring" ---- */
const R = [['motor', 200], ['motor', -40], ['prb', -2], ['nonmotor', 5], ['motor', 0], ['prb', 30], ['prb', 31]].map(([kind, d], i) => ({ kind, d, i }));
const pg = o => { const p = expiryPage(R, o); return p.groups.map(g => [g.k, ...g.rows.map(x => x.d)]); };
eq(pg(), [['expired', -2, -40], ['d7', 0, 5], ['d30', 30], ['later', 31, 200]], 'expired first (latest on top), then the nearest date');
eq(pg({ win: 'expired' }), [['expired', -2, -40]]); eq(pg({ win: 'd30' }), [['d7', 0, 5], ['d30', 30]], 'next 30 days: today up to day 30');
eq(pg({ kind: 'prb' }), [['expired', -2], ['d30', 30], ['later', 31]]); eq(pg({ kind: 'nonmotor', win: 'expired' }), []);
const c = expiryPage(R, { kind: 'motor', win: 'd30' });
eq([c.n, c.kinds, c.wins], [1, { '': 3, motor: 1, nonmotor: 1, prb: 1 }, { expired: 1, d30: 1, '': 3 }], 'each filter counts inside the other one');
console.log(`ask + expiry page: ${n} checks passed`);
