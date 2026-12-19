// v5.8.1 delete a bill (admin, soft delete). Synthetic data only. Run: node tests/billdelete.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBackend } from './fake-drive.mjs';

let checks = 0;
const eq = (a, b, m = '') => { assert.deepEqual(a, b, m); checks++; };
const throws = (fn, code) => { assert.throws(fn, e => e.code === code, 'expected ' + code); checks++; };

function setup() {
  const env = loadBackend('ACTIONS, billRead, doPost, testAuth: email => { verify = () => ({ email }); json = x => x; }');
  const { B, props } = env;
  const owner = { email: 'owner@example.com', name: 'TEST' };
  const run = (a, req = {}) => B.ACTIONS[a].run(req, owner, 'admin');
  const post = (email, action, req = {}) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...req }) } }); };
  props.ACL = JSON.stringify({ 'admin@example.com': 'admin', 'editor@example.com': 'editor', 'viewer@example.com': 'viewer' });
  const c = run('saveCustomer', { customer: { name: 'ทดสอบ TEST' } });
  const v1 = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-9999', ym: '2026-11' } });
  const v2 = run('saveVehicle', { vehicle: { customerId: c.id, plate: '99-0001', ym: '2026-11' } });
  const pdf = Buffer.from('%PDF-1.7\nSynthetic\n%%EOF').toString('base64');
  let serial = 0;
  const save = (extra = {}) => run('billSave', { reqId: 'request_' + (++serial), view: 'main', name: 'test', pdf, bill: {
    customerId: c.id, company: false, issue: '2026-11-30', due: '2026-12-30', vatRate: 7, cust: { name: 'ทดสอบ TEST', address: '' },
    rows: [{ net: '1000', plate: '99-9999', vehicleId: v1.id }, { net: '500', plate: '99-0001', vehicleId: v2.id }], n: 1 }, ...extra });
  return { ...env, owner, run, post, c, v1, v2, save };
}
const tags = (Drive, id) => Drive.files[id].appProperties;
const related = (Drive, r) => Object.values(Drive.files).filter(f => f.id === r.id || f.appProperties.blid === r.id);

/* 1. admin only, enforced in Code.gs (API calls of editor / viewer are refused) */
{
  const { B, post, save, Drive } = setup();
  eq(B.ACTIONS.billDelete.need, 'admin');
  const r = save();
  for (const email of ['editor@example.com', 'viewer@example.com']) {
    eq(post(email, 'billDelete', { id: r.id }).error, 'role');
    eq(tags(Drive, r.id).del, undefined, 'not hidden by a refused call');
  }
  eq(post('admin@example.com', 'billDelete', { id: r.id, no: r.no }).ok, true);
  eq(tags(Drive, r.id).del, '1');
  eq(post('admin@example.com', 'me').data.bdel, 1, 'me tells the app that billDelete exists');
}

/* 2. soft delete of record + PDF + shortcut, hidden in every list, history line, restore */
{
  const { B, Drive, run, save, c } = setup();
  const r = save(), other = save();
  const items = related(Drive, r);
  eq(items.map(f => f.appProperties.bimeyar).sort(), ['bill', 'billsc', 'item'], 'record + PDF + shortcut in the 2nd vehicle');
  const writes = [], update = Drive.Files.update, before = Object.keys(Drive.files);
  Drive.Files.update = (res, ...a) => { assert.notEqual(res.trashed, true, 'never the Drive trash'); writes.push(res); return update(res, ...a); };
  throws(() => run('billDelete', { id: r.id, no: 'BL-0000-0000' }), 'changed');
  eq(items.every(f => !f.appProperties.del), true, 'a stale number changes nothing');
  const out = run('billDelete', { id: r.id, no: r.no });
  eq([out.ok, out.no, out.hidden], [true, r.no, 3]);
  eq(before.every(id => Drive.files[id]), true, 'nothing removed');
  for (const f of items) { eq(f.appProperties.del, '1'); eq(!!f.trashed, false); eq(!!f.appProperties.delH, true); }
  eq(new Set(items.map(f => f.appProperties.delH)).size, 1, 'one history line for everything');
  eq(run('billList').bills.map(b => b.id), [other.id]);
  eq(run('billList', { cid: c.id }).bills.map(b => b.id), [other.id]);
  const files = run('list').files.map(f => f.id);
  eq(items.some(f => files.includes(f.id)), false, 'PDF / shortcut hidden in the customer files');
  throws(() => run('billGet', { id: r.id }), 'deleted');
  throws(() => run('billStatus', { id: r.id, paid: { main: '2026-12-01' } }), 'deleted');
  throws(() => run('billSave', { id: r.id, reqId: 'x_retry_1', view: 'main', name: 't', pdf: '', bill: B.billRead(other.id) }), 'deleted');
  throws(() => run('billDelete', { id: r.id }), 'deleted');
  const hist = run('histList').items.filter(h => h.type === 'bill' && h.kind === 'delete');
  eq(hist.length, 1);
  eq([hist[0].kind, hist[0].target.label, hist[0].target.cid, hist[0].extra.ops.length], ['delete', r.no, c.id, 3]);
  Drive.Files.update = update;
  const res = run('histRestore', { id: hist[0].id });
  eq(!!res.conflict, false);
  for (const f of items) eq(f.appProperties.del, undefined, 'restored: ' + f.appProperties.bimeyar);
  eq(run('billList').bills.map(b => b.id).sort(), [r.id, other.id].sort());
  eq(run('billGet', { id: r.id }).bill.no, r.no);
  eq(run('billStatus', { id: r.id, paid: { main: '2026-12-01' } }).status, 'paid');
  eq(run('list').files.some(f => f.id === r.pdfId), true);
}

/* 3. numbers are never given again (real and TEST series); counter reset stays refused */
{
  for (const test of [false, true]) {
    const { run, save, props, c } = setup();
    if (test) props.BL_TEST_CID = c.id;
    const p = test ? 'TEST-BL-2569-' : 'BL-2569-';
    const a = save(), b = save();
    eq([a.no, b.no], [p + '0001', p + '0002']);
    run('billDelete', { id: b.id });
    eq(save().no, p + '0003');
    run('billDelete', { id: a.id });
    eq(save().no, p + '0004');
    if (!test) throws(() => run('blSeqReset'), 'bad_request');
  }
  const { run, save, props } = setup();
  const a = save();
  props.BL_SEQ = '{}';   // even a lost counter never reuses a deleted number
  run('billDelete', { id: a.id });
  eq(save().no, 'BL-2569-0002');
}

/* 4. history first: when it cannot be written nothing is hidden */
{
  const { Drive, run, save } = setup();
  const r = save(), create = Drive.Files.create, update = Drive.Files.update;
  const histFail = (res, ...a) => { if (res?.appProperties?.bimeyar === 'hist' || res?.name?.startsWith?.('history-')) throw new Error('drive down'); return create(res, ...a); };
  Drive.Files.create = histFail;
  Drive.Files.update = (res, id, ...a) => { if (Drive.files[id]?.appProperties.bimeyar === 'hist') throw new Error('drive down'); return update(res, id, ...a); };
  throws(() => run('billDelete', { id: r.id }), 'server');
  eq(related(Drive, r).every(f => !f.appProperties.del), true);
}

/* 5. frontend wiring (static): admin + me.bdel, confirm with number + amount, Paid warning, i18n in 3 languages */
{
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../js/billui.js', import.meta.url), 'utf8');
  const i18n = readFileSync(new URL('../js/i18n.js', import.meta.url), 'utf8');
  const local = readFileSync(new URL('../js/store-local.js', import.meta.url), 'utf8');
  eq(/const billDelOk = \(\) => isAdmin\(\) && .*S\.me\?\.bdel/.test(app), true);
  eq(app.includes('data-act="bill-del"'), true);
  eq(ui.includes('data-act="bl-del"') && ui.includes("'bill.delQ'") && ui.includes("'bill.delPaid'"), true);
  for (const k of ['bill.del', 'bill.delQ', 'bill.delPaid', 'bill.delPartial', 'bill.deleting', 'bill.delDone', 'bill.delGone', 'bill.delErr', 'hs.t.bill'])
    eq(i18n.split(`'${k}':`).length - 1, 3, k + ' in en / th / fa');
  eq(/async billDelete\(id, no\)/.test(local) && local.includes("'histRestore', 'billDelete'"), true);
}

console.log(`billdelete: ${checks} checks passed`);

/* 6. Drive fails midway: the record is tagged last, so the bill stays listed and a second Delete finishes the job */
{
  const { Drive, run, save } = setup();
  const r = save(), update = Drive.Files.update;
  let n = 0;
  Drive.Files.update = (res, id, ...a) => { if (res?.appProperties?.del === '1' && ++n === 2) throw new Error('drive down'); return update(res, id, ...a); };
  assert.throws(() => run('billDelete', { id: r.id }), /drive down/);
  Drive.Files.update = update;
  if (Drive.files[r.id].appProperties.del) throw new Error('record must be tagged last');
  if (!run('billList').bills.some(b => b.id === r.id)) throw new Error('bill must stay listed');
  run('billDelete', { id: r.id });
  if (!related(Drive, r).every(f => f.appProperties.del === '1')) throw new Error('second delete hides the rest');
  if (run('billList').bills.length) throw new Error('hidden');
  console.log('billdelete: midway failure ok');
}
