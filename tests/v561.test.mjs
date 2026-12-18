// v5.6.1 review fixes (synthetic data only). Run: node tests/v561.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend, FOLDER } from './fake-drive.mjs';

let checks = 0;
const ok = (v, m) => { assert.ok(v, m); checks++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };

/* 1. speed: the main list reads the folder index instead of one Drive call per parent folder */
{
  const { B, Drive } = loadBackend('ACTIONS, liveReset');
  const user = { email: 'owner@example.com', name: 'TEST' };
  const run = (a, req = {}) => B.ACTIONS[a].run(req, user, 'admin');
  const pdf = 'VEVTVA==';
  for (let i = 0; i < 15; i++) {
    const c = run('saveCustomer', { customer: { name: 'ทดสอบ ' + i } });
    for (let k = 0; k < 2; k++) {
      const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-' + String(1000 + i * 2 + k), policyStart: '2026-1' + k + '-01' } });
      for (const slot of ['1', '2', '4', '5.1']) run('upload', { data: pdf, meta: { name: 'f.pdf', customerId: c.id, vehicleId: v.id, slot } });
    }
  }
  const hidden = run('list').customers[3];
  run('deleteCustomer', { id: hidden.id });
  B.liveReset();
  const get = Drive.Files.get; let gets = 0;
  Drive.Files.get = (...a) => { gets++; return get(...a); };
  const r = run('list');
  Drive.Files.get = get;
  eq(r.customers.length, 14, 'hidden customer not listed');
  ok(!r.files.some(f => f.customerId === hidden.id), 'files of the hidden customer not listed');
  ok(!r.vehicles.some(v => v.customerId === hidden.id), 'vehicles of the hidden customer not listed');
  eq(r.files.length, 14 * 2 * 4, 'every live file listed');
  ok(gets <= 20, `list made ${gets} single Drive lookups (limit 20; was one per folder)`);
}

/* 3 + 4 + 5 in one backend */
const { B, Drive, props } = loadBackend('ACTIONS');
const user = { email: 'owner@example.com', name: 'TEST' };
const run = (a, req = {}) => B.ACTIONS[a].run(req, user, 'admin');

/* 5. deleting "vehicle #1": the history line exists before it is hidden, and Restore brings it back */
{
  const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST', plate: '99-9999', policyStart: '2026-10-01' } });
  run('deleteVehicle', { id: 'L:' + c.id });
  const h = run('histList').items.find(x => x.type === 'legacy' && x.kind === 'delete');
  ok(h, 'legacy delete has a history line');
  run('histRestore', { id: h.id });
  eq(run('list').customers.find(x => x.id === c.id).legacyHidden, '', 'vehicle #1 shown again');
}

/* 4. replaced photos / backgrounds (internal) never show in Trash & History */
{
  const c = run('saveCustomer', { customer: { name: 'ทดสอบ AVATAR' } });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]).toString('base64');
  try {
    run('avatarSet', { customerId: c.id, data: jpg, mime: 'image/jpeg' });
    run('avatarSet', { customerId: c.id, data: jpg, mime: 'image/jpeg' });
  } catch (e) { /* fake bytes may be refused: then nothing is internal-deleted either */ }
  const raw = Object.values(Drive.files).filter(f => f.appProperties.bimeyar === 'hist')
    .flatMap(f => JSON.parse(Buffer.from(Drive.blobs[f.id] || []).toString('utf8') || '[]'));
  ok(raw.some(x => x.extra && x.extra.internal), 'the replaced photo IS in the history file (audit)');
  ok(!run('histList').items.some(x => x.extra && x.extra.internal), 'but not in the Trash & History list');
}

/* 2. PRB delete buttons are admin-only in the app */
{
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  ok(!/canEdit\(\) \? prbButton\('prb-delete'/.test(app), 'no editor PRB delete button');
  ok(/isAdmin\(\) \? prbButton\('prb-delete'/.test(app), 'admin PRB delete button');
  ok(!/del\.drive/.test(app), 'no "Drive trash" text left');
}
console.log(`v5.6.1: ${checks} checks passed`);
