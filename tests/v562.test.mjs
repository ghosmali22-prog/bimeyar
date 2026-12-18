// v5.6.2 review fixes (Codex gpt-6.3-astra findings). Synthetic data only. Run: node tests/v562.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend } from './fake-drive.mjs';

let checks = 0;
const ok = (v, m) => { assert.ok(v, m); checks++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const { B, Drive } = loadBackend('ACTIONS');
const user = { email: 'owner@example.com', name: 'TEST' };
const run = (a, req = {}) => B.ACTIONS[a].run(req, user, 'admin');
const anyone = id => Drive.Permissions.list(id).permissions.filter(p => p.type === 'anyone').length;

const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST' } });
const v = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-9999', policyStart: '2026-12-01' } });
const up = name => run('upload', { data: 'VEVTVA==', meta: { name, customerId: c.id, vehicleId: v.id, slot: '1' } });

/* 2a. a delete removes "anyone" even when it is on the second page of permissions */
{
  const f = up('PAGE2.pdf');
  for (let i = 0; i < 3; i++) Drive.Permissions.create({ type: 'user', role: 'reader', emailAddress: `u${i}@example.com` }, f.id);
  run('shareFile', { id: f.id });
  Drive.permPageSize = 2;   // the anyone grant is now on page 2
  run('deleteFile', { id: f.id });
  Drive.permPageSize = 0;
  eq(anyone(f.id), 0, 'anyone permission on page 2 removed');
}

/* 2b. delete -> restore -> share -> restore the restore (hidden again): the link is switched off again */
{
  const f = up('AGAIN.pdf');
  run('deleteFile', { id: f.id });
  const del = run('histList').items.find(h => h.kind === 'delete' && h.target.id === f.id);
  run('histRestore', { id: del.id });
  run('shareFile', { id: f.id });
  eq(anyone(f.id), 1, 'public after sharing again');
  const back = run('histList').items.find(h => h.kind === 'restore' && h.target.id === f.id);
  ok(back, 'restore line exists');
  run('histRestore', { id: back.id });
  eq(Drive.files[f.id].appProperties.del, '1', 'hidden again');
  eq(anyone(f.id), 0, 'and no longer public');
  ok(!Drive.files[f.id].appProperties.link, 'link tag cleared');
}

/* 3. share runs under the delete lock (source check: shareFile wraps withLock) */
{
  const gs = readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8');
  ok(/shareFile: \{\s*need: 'editor',\s*run: req => withLock\(/.test(gs), 'shareFile runs inside withLock');
}

/* 7. a form still open on "vehicle #1" after it was deleted creates nothing */
{
  const c2 = run('saveCustomer', { customer: { name: 'ทดสอบ LEGACY', plate: '99-8888', policyStart: '2026-10-01' } });
  run('deleteVehicle', { id: 'L:' + c2.id });
  const before = Object.keys(Drive.files).length;
  assert.throws(() => run('saveVehicle', { vehicle: { customerId: c2.id, plate: '99-7777', policyStart: '2026-10-01' }, fromLegacy: true }), { code: 'deleted' }); checks++;
  eq(Object.keys(Drive.files).length, before, 'no folder created');
  // a normal "new vehicle" save (not from vehicle #1) still works
  ok(run('saveVehicle', { vehicle: { customerId: c2.id, plate: '99-7777', policyStart: '2026-10-01' } }).id, 'normal save still works');
}

/* frontend: history cursor kept as a string; confirm never resumes after a lock; merge result checked */
{
  const trash = readFileSync(new URL('../js/trash.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  ok(/keep\.more = r\.more \|\| false/.test(trash) && !/keep\.more = !!r\.more/.test(trash), 'Show older keeps the cursor');
  ok(/S\.store !== store \? new Promise\(\(\) => \{ \}\)/.test(app), 'confirm halts after lock / sign-out');
  ok(/r\.deleted === false/.test(trash), 'merge result checked');
  ok(/prbStale: \(\) => \{ P\.data = null; S\.prbDash = null; \}/.test(app), 'PRB section reloads after a restore');
  const i18n = readFileSync(new URL('../js/i18n.js', import.meta.url), 'utf8');
  eq((i18n.match(/'dp\.kept':/g) || []).length, 3, 'dp.kept in en/th/fa');
}
console.log(`v5.6.2: ${checks} checks passed`);
