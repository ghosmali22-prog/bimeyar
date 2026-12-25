// v6.1 plate search: only the matching vehicles, same result for 99-1234 / 991234 / "99 1234" (synthetic data).
// Run: node tests/search.test.mjs
import assert from 'node:assert/strict';
import { plateQuery, plateHits, searchVehicles } from '../js/vehicles.js';

let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const C = [{ id: 'C1', name: 'บริษัท ทดสอบ จำกัด', nick: 'k.aaa' }, { id: 'C2', name: 'นายสมมติ ใจดี', plate: '1กก 1234 กรุงเทพมหานคร', policyStart: '2026-02-01', phone: '0800009955' }];
const V = [
  { id: 'a', customerId: 'C1', plate: '99-1234', ym: '2026-07', vin: 'FAKE000000111' },
  { id: 'b', customerId: 'C1', plate: '99-5678', ym: '2026-12' },
  { id: 'c', customerId: 'C1', plate: '88-0001 นศ', ym: '2026-03' },
  { id: 'd', customerId: 'C1', plate: '99-1234', ym: '2027-07' },
];
const ids = q => searchVehicles(q, C, V).map(h => h.v.id).sort();

for (const q of ['99-1234', '991234', '99 1234', ' 99-1234 ', '๙๙-๑๒๓๔', '۹۹۱۲۳۴']) eq(ids(q), ['a', 'd'], `"${q}": only this plate (both years)`);
eq(ids('99'), ['a', 'b', 'd'], 'partial plate');
eq(ids('5678'), ['b'], 'last digits');
eq(ids('20'), [], '"20" is not the year 2026');
eq(ids('07'), [], '"07" is not July');
eq(ids('12'), ['L:C2', 'a', 'd'], '"12" is not December: only plates with 12');
eq(ids('1กก1234'), ['L:C2'], 'Thai letters without the space');
eq(ids('1กก 1234'), ['L:C2'], 'Thai letters with the space');
eq(ids('880001'), ['c'], 'plate saved with a province');
eq(ids('88-0001').length, 1);
eq(plateHits('99-1234', C, V)[0].c.id, 'C1', 'the hit carries its customer');
// everything else as before
eq(ids('ทดสอบ'), ['a', 'b', 'c', 'd'], 'customer name: all their vehicles');
eq(ids('k.aaa').length, 4, 'nickname');
eq(ids('July 2026'), ['a'], 'month in words');
eq(ids('2026-07'), ['a'], 'month as a number'); eq(ids('07/2026'), ['a'], 'month 07/2026');
eq(ids('2027'), ['d'], 'a whole year');
eq(ids('FAKE000000111'), ['a'], 'chassis');
for (const q of ['', '1', 'ทดสอบ', '2026-07', '12/2026', '0800009955', 'July 2026', 'FAKE00011', 'k.aaa', 'กก']) eq(plateQuery(q), '', `"${q}" is not a plate`);
eq(plateQuery('99-1234'), '991234');
console.log(`search: ${n} checks passed`);
