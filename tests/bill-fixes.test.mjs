// Synthetic records only; no customer data or network access.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as bill from '../js/bill.js';
import { billFromAi, policyFiles } from '../js/billai.js';
import * as billpick from '../js/billpick.js';
import { cleanSettings, DEF_SETTINGS } from '../js/billset.js';
import { loadBackend } from './fake-drive.mjs';
import { withConsent, setAiAsk } from '../js/aiconsent.js';

const insurers = [{ id: 'test', name: 'บริษัท ทดสอบประกันภัย จำกัด (มหาชน)', aliases: ['Example Insurance Public Company Limited'] }];
test('Unicode, legal words, punctuation and table aliases match without merging unknown insurers', () => {
  for (const name of ['ทดสอบ', 'บจก. ทดสอบ ประกันภัย', 'บมจ. ทดสอบ จำกัด มหาชน', 'บริษัท [ทดสอบประกันภัย] (จํากัด) [มหาชน]', 'Example Insurance Co.,Ltd.']) {
    assert.equal(bill.insurerKey(name, insurers), 'ทดสอบ');
    assert.equal(bill.insurerOf(name, insurers), insurers[0]);
  }
  assert.equal(bill.insurerKey('Café Insurance'), bill.insurerKey('Cafe\u0301 Insurance'));
  assert.equal(bill.insurerKey('นำประกันภัย'), bill.insurerKey('น\u0e4d\u0e32ประกันภัย'));
  assert.equal(bill.sameInsurer([{ insurer: 'ทดสอบ' }, { insurer: 'Example Insurance' }], insurers), true);
  assert.equal(bill.sameInsurer([{ insurer: 'ทดสอบ' }, { insurer: 'Other Insurance' }], insurers), false);
  assert.equal(bill.insurerOf('', insurers), null);
});

test('optional aliases survive backend save/load; old settings and malformed aliases remain compatible', () => {
  const { B } = loadBackend('ACTIONS, billSetClean');
  for (const aliases of [undefined, null, {}, [], [' Test ', 'Test', 4, null], 'Thai | English Co.,Ltd.\nOther', Array(25).fill('x'.repeat(200))]) {
    const raw = { insurers: [{ name: '' }, { name: 'Test', ...(aliases === undefined ? {} : { aliases }) }] };
    const clean = cleanSettings(raw);
    assert.deepEqual(B.billSetClean(raw), clean);
    const saved = B.ACTIONS.billSettingsSave.run({ settings: raw, rev: B.ACTIONS.billSettingsGet.run({}).settings?.rev || 0 });
    assert.deepEqual(saved.settings.insurers, clean.insurers);
    assert.deepEqual(B.ACTIONS.billSettingsGet.run({}).settings.insurers, clean.insurers);
  }
});

const file = (id, overrides = {}) => ({ id, customerId: 'fake-c', vehicleId: 'fake-v', vslot: '1', mime: 'application/pdf', name: 'Synthetic.pdf', createdAt: '2026-01-01', ...overrides });
const files = [file('old'), file('new', { vslot: '5.2', createdAt: '2026-02-01' }), file('wrong-v', { vehicleId: 'other' }), file('wrong-c', { customerId: 'other' }), file('receipt', { vslot: '4' }), file('text', { mime: 'text/plain', name: 'Test.txt' })];
test('policy choices belong to this vehicle and customer, both slots, newest first, without mutating the source', () => {
  assert.deepEqual(policyFiles(files, 'fake-c', 'fake-v').map(f => f.id), ['new', 'old']);
  assert.equal(files[0].id, 'old');
  assert.deepEqual(policyFiles(files, 'fake-c', ''), []);
});

const uiSource = readFileSync(new URL('../js/billui.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace(/^export \{.*;\r?\n/gm, '').replace(/\bexport /g, '');
function harness({ company = false, rows, confirm = true, store = {} } = {}) {
  const log = { asks: [], toasts: [], prepared: [], reads: [], draws: 0 };
  const deps = { ...bill, billFromAi, policyFiles, DEF_SETTINGS, ...billpick, FOLDERS: [], CSLOTS: [], isoToday: () => '2026-01-01',
    localStorage: { getItem: () => null }, document: { querySelector: () => null },
    prepare: async f => { log.prepared.push(f); return [{ mime: 'application/pdf', data: 'SYNTHETIC' }]; } };
  const ui = new Function(...Object.keys(deps), uiSource + `
    redraw = () => { log.draws++; }; preview = () => {}; paintFoot = () => {};
    return { setup(ctx, state, settings, logger) { x = ctx; B = state; SET = settings; log = logger; },
      onChange, aiRead, aiRowHtml, doExport, setPaid, pickRead, money, actions: ACTS, get: () => B };
    var log;
  `)(...Object.values(deps));
  const state = { d: { company, customerId: 'fake-c', insurer: { name: 'ทดสอบ' }, cust: {}, rows: rows || [{ vehicleId: 'fake-v', insurer: 'ทดสอบ', net: '', total: '100' }] }, ex: { done: [] } };
  const ctx = { store: () => store, files: () => files, vehicles: () => [{ id: 'other', insurer: 'Different Insurance' }],
    t: s => s, esc: s => String(s), icon: () => '', canEdit: () => true, onClose: () => {},
    confirm: async (...a) => { log.asks.push(a); return confirm; }, toast: (...a) => log.toasts.push(a), aiErr: e => e.message };
  ui.setup(ctx, state, { insurers }, log);
  return { ui, state, log, ctx, store };
}
const add = () => ({ value: 'other', matches: s => s === '[data-bl-add]', dataset: {} });
test('different insurer confirmation allows or cancels vehicle addition; aliases need no confirmation', async () => {
  for (const accepted of [true, false]) {
    const h = harness({ confirm: accepted }); await h.ui.onChange(add());
    assert.equal(h.log.asks.length, 1); assert.equal(h.state.d.rows.length, accepted ? 2 : 1);
  }
  const h = harness(); h.ctx.vehicles = () => [{ id: 'other', insurer: 'Example Insurance Co., Ltd.' }];
  await h.ui.onChange(add()); assert.equal(h.log.asks.length, 0); assert.equal(h.state.d.rows.length, 2);
});

test('saved-file and upload reads share preparation, Claude-first consent, and fill reviewed fields', async () => {
  const attempts = [], fetched = [];
  const store = { getBlob: async id => { fetched.push(id); return new Blob(['synthetic'], { type: 'application/pdf' }); },
    billAiRead: files => withConsent(async extra => {
      attempts.push(extra);
      if (!extra.allowGemini) throw Object.assign(new Error('test'), { code: 'claude_failed' });
      return { fields: { net: { value: '100', confidence: 1 } } };
    }) };
  setAiAsk(async () => 'gemini');
  try {
    const h = harness({ store });
    // v5.7: saved files are chosen in the picker above the rows; each row keeps only the optional upload
    assert.doesNotMatch(h.ui.aiRowHtml(0), /data-bl-policy/);
    assert.match(h.ui.aiRowHtml(0), /type="file"/);
    await h.ui.aiRead(0, [], ['new']);
    assert.deepEqual(fetched, ['new']); assert.equal(h.state.d.rows[0].net, '100.00');
    await h.ui.aiRead(0, [], ['old', 'wrong-v']);   // any vehicle of the SAME customer may be picked for a row
    assert.deepEqual(fetched, ['new', 'old', 'wrong-v']);
    await h.ui.aiRead(0, [new File(['synthetic'], 'Upload.pdf', { type: 'application/pdf' })]);
    assert.equal(h.log.prepared.length, 3);
    assert.deepEqual(attempts, [{}, { allowGemini: true }, {}, { allowGemini: true }, {}, { allowGemini: true }]);
    await h.ui.aiRead(0, [], ['wrong-c', 'text']); assert.equal(fetched.length, 3, 'never another customer, never a non-PDF/photo');
  } finally { setAiAsk(null); }
});

test('AI mismatching insurer can be accepted or cancelled without changing rows on cancel', async () => {
  for (const accepted of [true, false]) {
    const h = harness({ confirm: accepted, rows: [{ vehicleId: 'fake-v', net: '' }, { plate: '99-0001', net: '10' }],
      store: { billAiRead: async () => ({ fields: { insurer: { value: 'Different Insurance', confidence: 1 }, net: { value: '100', confidence: 1 } } }) } });
    await h.ui.aiRead(0, [new File(['synthetic'], 'Test.pdf')]);
    assert.equal(h.log.asks.length, 1); assert.equal(h.state.d.rows[0].net, accepted ? '100.00' : '');
    assert.equal(h.state.aiBusy, null);
  }
});

test('company export guards every format and opening export, including saved bills; personal warning remains', async () => {
  for (const key of ['stamp', 'vat', 'total', 'wht', 'final']) {
    for (const value of ['1', '0']) {
      const rows = [{ net: '10' }, { net: ' ', [key]: value }];
      assert.equal(bill.missingWhtNet(rows, true), true);
      assert.equal(bill.missingWhtNet(rows, false), false);
      const h = harness({ company: true, rows }); h.state.id = 'saved';
      h.ui.actions['bl-ex'](); assert.equal(h.state.ex.open, undefined);
      for (const f of ['pdf', 'png', 'docx']) await h.ui.doExport(f);
      assert.equal(h.log.toasts.length, 4); assert.ok(h.log.toasts.every(t => t[0] === 'bill.whtNetRequired'));
    }
  }
  assert.equal(bill.missingWhtNet([{ net: '0', total: '10' }, {}], true), false);
  const h = harness(); h.ui.actions['bl-ex'](); assert.equal(h.state.ex.open, true);
  assert.ok(bill.rowCalc({ total: '100' }).warn.some(w => w.f === 'net'));
});

/* v5.7.0 review fixes (Codex gpt-6.3-astra findings) */
test('deleting a bill row unticks the files picked for it and keeps the others on their renumbered row', () => {
  const h = harness({ rows: [{ vehicleId: 'fake-v', plate: '99-0001' }, { vehicleId: 'other', plate: '99-0002' }] });
  h.ctx.allVehicles = () => [{ id: 'fake-v', plate: '99-0001' }, { id: 'other', plate: '99-0002' }];
  h.state.pick = { open: false, ids: new Set(['old', 'wrong-v']), rowOf: {}, thumbs: {} };
  h.ui.actions['bl-row-del']({ dataset: { i: '0' } });
  assert.deepEqual([...h.state.pick.ids], ['wrong-v'], 'the deleted row policy is no longer picked');
  assert.deepEqual(h.state.pick.rowOf, { 'wrong-v': 0 });
  assert.equal(h.state.d.rows.length, 1);
});

test('export waits while the AI fills the form; uploads above 8 files are refused before reading', async () => {
  const h = harness(); h.state.aiBusy = 0;
  h.ui.actions['bl-ex'](); assert.equal(h.state.ex.open, undefined);
  await h.ui.doExport('pdf'); assert.equal(h.state.ex.busy, undefined);
  assert.ok(h.log.toasts.every(t => t[0] === 'bill.aiBusy') && h.log.toasts.length === 2);
  const h2 = harness({ store: { billAiRead: async () => { throw new Error('must not be called'); } } });
  await h2.ui.aiRead(0, Array.from({ length: 9 }, (_, i) => new File(['synthetic'], `T${i}.pdf`)));
  assert.equal(h2.log.prepared.length, 0); assert.equal(h2.log.toasts[0][0], 'bill.pickMax');
  const h3 = harness(); h3.state.pickBusy = true;
  await h3.ui.aiRead(0, [new File(['synthetic'], 'T.pdf')]); assert.equal(h3.log.prepared.length, 0, 'no single-row read during a picker read');
});

test('marking paid refreshes the lists even when the bill sheet was closed meanwhile', async () => {
  let release, changed = 0;
  const store = { billStatus: () => new Promise(r => { release = r; }) };
  const h = harness({ store }); h.ctx.changed = () => changed++;
  h.state.id = 'synthetic-bill'; h.state.paid = {}; h.state.d.n = 1;
  const p = h.ui.setPaid('main', true);
  assert.equal(h.state.payBusy, 'main');
  h.ui.setup(h.ctx, { d: { rows: [] }, ex: {} }, { insurers }, h.log);   // another sheet is open now
  release({}); await p;
  assert.equal(changed, 1);
});

/* v5.7.0 final review (Codex gpt-6.3-astra) */
test('saved amounts use latin digits and 2 decimals, like the PDF', () => {
  const h = harness();
  assert.equal(h.ui.money('۱۲۳'), '123.00', 'Persian digits');
  assert.equal(h.ui.money('๑,๒๓๔.5'), '1234.50', 'Thai digits with a comma');
  assert.equal(h.ui.money('123.456'), '123.46', 'rounded like the PDF');
  assert.equal(h.ui.money(''), '');
  const src = readFileSync(new URL('../js/billui.js', import.meta.url), 'utf8');
  assert.match(src, /JSON\.parse\(JSON\.stringify\(\{ \.\.\.B\.d/, 'the record is a deep copy of the form');
  assert.match(src, /B\.sig = mark/, 'the saved mark is the snapshot');
});

test('a late AI answer is not written when its row was replaced meanwhile; adding a vehicle waits for the AI', async () => {
  let release;
  const store = { billAiRead: () => new Promise(r => { release = r; }) };
  const h = harness({ store, rows: [{ vehicleId: '', plate: '', net: '' }] });
  const p = h.ui.aiRead(0, [new File(['synthetic'], 'T.pdf')]);
  await new Promise(r => setTimeout(r, 0));
  await h.ui.onChange(add()); assert.equal(h.state.d.rows[0].vehicleId, '', 'no row replacement while reading');
  h.state.d.rows[0] = { vehicleId: 'other', net: '' };   // replaced anyway (e.g. an old screen)
  release({ fields: { net: { value: '100', confidence: 1 } } }); await p;
  assert.equal(h.state.d.rows[0].net, '', 'nothing written on the new row');
});
