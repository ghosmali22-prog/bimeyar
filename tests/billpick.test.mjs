// v5.7 bill "choose from saved files" (pure). Synthetic data only. Run: node tests/billpick.test.mjs
import assert from 'node:assert/strict';
import { pickGroups, rowFor, suggestPicks, readPlan, readable, folderTitle } from '../js/billpick.js';
import { FOLDERS, CSLOTS } from '../js/config.js';

let n = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const C = 'c1';
const vehicles = [
  { id: 'L:c1', legacy: true, customerId: C, plate: '99-9999', ym: '2025-10' },
  { id: 'v1', customerId: C, plate: '99-9999', ym: '2026-10' },
  { id: 'v0', customerId: C, plate: '99-9999', ym: '2025-10' },
  { id: 'v2', customerId: C, plate: '99-8888', ym: '2026-11' },
];
const f = (id, o) => ({ id, customerId: C, name: id + '.pdf', mime: 'application/pdf', createdAt: '2026-11-0' + (o.d || 1) + 'T00:00:00Z', vehicleId: '', vslot: '', folder: '', cslot: '', ...o });
const files = [
  f('p1', { vehicleId: 'v1', vslot: '1', d: 2 }),
  f('p1old', { vehicleId: 'v1', vslot: '1', d: 1 }),
  f('car', { vehicleId: 'v1', vslot: '5.1', mime: 'image/jpeg', name: 'car.jpg' }),
  f('prev', { vehicleId: 'v0', vslot: '5.2' }),
  f('p2', { vehicleId: 'v2', vslot: '1' }),
  f('v3pol', { folder: 'policy' }),
  f('nm', { cslot: 'nm' }),
  f('loose', {}),
  f('bill', { vehicleId: 'v1', vslot: '4', bill: true }),
  f('inv', { vehicleId: 'v1', vslot: '4', invoice: true }),
  f('zip', { vehicleId: 'v1', vslot: '1', mime: 'application/zip', name: 'x.zip' }),
  f('other', { customerId: 'c2', vehicleId: 'vX', vslot: '1' }),
];

// readable: PDFs and photos only, never bills/invoices
eq(['p1', 'car', 'bill', 'inv', 'zip'].map(id => readable(files.find(x => x.id === id))), [true, true, false, false, false], 'readable');

// groups: vehicles (newest month first), then customer folders, v3, other; never another customer's file
const g = pickGroups(files, vehicles, C);
eq(g.map(x => x.key), ['v:v2', 'v:v1', 'v:v0', 'cslot', 'v3', 'other'], 'group order');
eq(g.find(x => x.key === 'v:v1').folders.map(x => x.slot), ['1', '5.1'], 'policy folder first');
eq(g.find(x => x.key === 'v:v1').folders[0].files.map(x => x.id), ['p1', 'p1old'], 'newest first');
eq(g.flatMap(x => x.folders.flatMap(y => y.files.map(z => z.id))).includes('other'), false, 'other customer never listed');
eq(g.flatMap(x => x.folders.flatMap(y => y.files.map(z => z.id))).some(id => ['bill', 'inv', 'zip'].includes(id)), false, 'no bills / invoices / zip');

// rows: one legacy row (vehicle #1) + one record row
const rows = [{ vehicleId: 'L:c1', plate: '99-9999' }, { vehicleId: 'v2', plate: '99-8888' }];
eq(rowFor(files.find(x => x.id === 'p2'), rows, vehicles), 1, 'same vehicle');
eq(rowFor(files.find(x => x.id === 'p1'), rows, vehicles), 0, 'legacy row matched by plate (renewal / record of the same plate)');
eq(rowFor(files.find(x => x.id === 'v3pol'), rows, vehicles), -1, 'v3 file with two rows: the user chooses');
eq(rowFor(files.find(x => x.id === 'v3pol'), [rows[0]], vehicles), 0, 'one row: that row');

// suggestions: newest folder-1 file of each row's vehicle / plate
eq(suggestPicks(files, rows, vehicles, C), { p1: 0, p2: 1 }, 'suggested picks');
eq(suggestPicks(files.filter(x => x.id !== 'p1' && x.id !== 'p1old'), [rows[0]], vehicles, C), { prev: 0 }, 'falls back to 5.2');

// v5.7 review: a bill for the 2025 record suggests the 2025 policy, not the newer 2026 one of the same plate
eq(suggestPicks(files, [{ vehicleId: 'v0', plate: '99-9999' }], vehicles, C), { prev: 0 }, 'own record first');
eq(suggestPicks(files.filter(x => x.id !== 'prev'), [{ vehicleId: 'v0', plate: '99-9999' }], vehicles, C), { p1: 0 }, 'same plate only when the record has none');

// final review: another vehicle's policy is never put on the only row by itself
eq(rowFor(files.find(x => x.id === 'p2'), [{ vehicleId: 'v1', plate: '99-9999' }], vehicles), -1, 'other plate, one row: the user chooses');
// final review: 2025 row without files + 2026 row of the same plate -> the 2026 row keeps its own policy, the 2025 row gets none from it
{
  const fs2 = [f('n1', { vehicleId: 'v1', vslot: '1', d: 3 }), f('n2', { vehicleId: 'v1', vslot: '1', d: 2 })];
  eq(suggestPicks(fs2, [{ vehicleId: 'v0', plate: '99-9999' }, { vehicleId: 'v1', plate: '99-9999' }], vehicles, C), { n1: 1 }, 'a record with its own row is not borrowed by another row');
}

// plan: grouped per row, missing rows reported
eq(readPlan({ p1: 0, p2: 1, v3pol: 0, nm: -1 }, 2), { plan: [{ row: 0, ids: ['p1', 'v3pol'] }, { row: 1, ids: ['p2'] }], missing: ['nm'] }, 'plan');
eq(readPlan({ a: 5 }, 2).missing, ['a'], 'row out of range');

// titles
eq(folderTitle('vehicle', '1', { folders: FOLDERS, cslots: CSLOTS }), '1. กรมธรรม์รถยนต์', 'vehicle folder title');
eq(folderTitle('v3', 'policy', { folders: FOLDERS, cslots: CSLOTS }), '01_กรมธรรม์', 'v3 folder title');
console.log(`billpick: ${n} checks passed`);
