// Fake documents, keys, providers, clock and cache only. No network or customer data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { billFromAi } from '../js/billai.js';
import { withConsent, setAiAsk } from '../js/aiconsent.js';

const gs = readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8');
const PDF = { mime: 'application/pdf', data: 'JVBERi0xLjQK' };
const JPG = { mime: 'image/jpeg', data: '/9j/4AAQSkZJRg==' };
const cell = (value, confidence = 0.9) => ({ value, confidence });
const keys = ['insurer', 'insurerAddress', 'insurerTaxId', 'insuredName', 'insuredAddress', 'policyNo', 'plate', 'province', 'start', 'end', 'net', 'stamp', 'vat', 'total'];
const fields = {
  insurer: cell('บริษัท ทดสอบประกันภัย จำกัด (มหาชน)'), insurerAddress: cell('ที่อยู่ทดสอบบริษัท'),
  insurerTaxId: cell('0000000000000'), insuredName: cell('บริษัท ทดสอบ จำกัด'), insuredAddress: cell('ที่อยู่ทดสอบลูกค้า'),
  policyNo: cell('00000-TEST/000001'), plate: cell('99-0001'), province: cell('กรุงเทพมหานคร'),
  start: cell('2569-01-01'), end: cell('2570-01-01'), net: cell('84038.40'), stamp: cell('337.00'),
  vat: cell('5906.28'), total: cell('90281.68'),
};
const claudeText = text => ({ code: 200, body: { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 }, content: [{ type: 'text', text }] } });
const claude = (f = fields) => claudeText('```json\n' + JSON.stringify({ fields: f }) + '\n```');
const gemini = (f = fields) => ({ code: 200, body: { usageMetadata: { totalTokenCount: 50 }, candidates: [{ content: { parts: [{ text: JSON.stringify({ fields: f }) }] } }] } });

function load({ claudeKey = 'fake-claude-key', geminiKey = 'fake-gemini-key', replies = {}, onSleep } = {}) {
  const props = { CLAUDE_API_KEY: claudeKey, GEMINI_API_KEY: geminiKey }, store = {}, calls = [], lines = [], puts = [], sleeps = [];
  let now = 0;
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const cache = { get: k => store[k]?.expires > now ? store[k].value : null,
    put(k, value, seconds) { puts.push({ k, seconds }); store[k] = { value, expires: now + seconds * 1000 }; },
    remove: k => { delete store[k]; } };
  const PropertiesService = { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) };
  const LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
  const Utilities = { DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (alg, s) => [...createHash('sha256').update(s).digest()],
    base64EncodeWebSafe: b => Buffer.from(b).toString('base64url'),
    sleep(ms) { sleeps.push(ms); now += ms; onSleep?.(cache, B); } };
  const UrlFetchApp = { fetch(url, opt) {
    const prov = url.includes('anthropic') ? 'claude' : 'gemini';
    calls.push({ prov, url, opt, body: JSON.parse(opt.payload) });
    const r = replies[prov]?.shift();
    if (!r) throw new Error('Missing fake reply');
    now += r.ms || 0;
    if (r.throw) throw new Error(r.throw);
    return { getResponseCode: () => r.code, getContentText: () => typeof r.body === 'string' ? r.body : JSON.stringify(r.body) };
  } };
  const B = new Function('PropertiesService', 'LockService', 'CacheService', 'Utilities', 'UrlFetchApp', 'console', 'Date',
    gs + '\nreturn { billAiRead, aiExtract, billAiNormalize, billAiCacheKey, aiCacheKey, ACTIONS, CLAUDE_MODEL, AI_FIELDS, BILL_AI_FIELDS, AI_MAX_BYTES };')(
    PropertiesService, LockService, { getScriptCache: () => cache }, Utilities, UrlFetchApp, { log: s => lines.push(String(s)) }, Clock);
  return { B, props, calls, lines, puts, sleeps, cache, log: () => JSON.parse(props.AI_LOG || '[]'), advance: ms => { now += ms; } };
}

test('helper maps all fields, BE dates, comma money, province and branch prefix', () => {
  const r = billFromAi({ fields: { ...fields, plate: cell('99-0001 กรุงเทพมหานคร'), net: cell('84,038.40') } });
  assert.deepEqual(r, {
    row: { plate: '99-0001', policyNo: 'TEST/000001', start: '2026-01-01', end: '2027-01-01', net: '84038.40', stamp: '337.00', vat: '5906.28', total: '90281.68' },
    insurer: { name: fields.insurer.value, address: fields.insurerAddress.value, taxId: '0000000000000' },
    cust: { name: fields.insuredName.value, address: fields.insuredAddress.value }, low: [],
  });
});

test('helper only flags returned fields below 0.6, including unknown confidence', () => {
  assert.deepEqual(billFromAi({ fields: { net: cell('0', 0.59), stamp: cell('1.2', 0.6), total: cell('bad', 0), insurer: cell('Test insurer', -1), insuredName: cell('Test insured', 'bad'), policyNo: { value: 'TEST' }, province: cell('Test province', 0) } }), {
    row: { policyNo: 'TEST', net: '0.00', stamp: '1.20' }, insurer: { name: 'Test insurer' }, cust: { name: 'Test insured' }, low: ['row.policyNo', 'row.net', 'insurer.name', 'cust.name'],
  });
});

test('helper rejects invalid dates and amounts without throwing on odd input', () => {
  const empty = { row: {}, insurer: {}, cust: {}, low: [] };
  for (const value of [undefined, null, false, 4, 'garbage', [], Symbol('test'), {}, { fields: null }, { fields: [] }, { fields: 'garbage' }]) assert.deepEqual(billFromAi(value), empty);
  for (const v of [null, {}, [], 12, false, Symbol('test'), '', ' ']) {
    assert.deepEqual(billFromAi({ fields: Object.fromEntries(keys.map(k => [k, cell(v)])) }), empty);
  }
  for (const v of ['2026-02-29', '2569-02-29', '2026-13-01', '2026-00-01', '2026-04-31', '2026-01-00', '01/01/2569', '2026-01-01 garbage', '9999-01-01']) assert.deepEqual(billFromAi({ fields: { start: cell(v) } }).row, {});
  for (const v of ['-1', '1.234', '1e3', 'NaN', 'Infinity', '฿10', '1000000000000']) assert.deepEqual(billFromAi({ fields: { net: cell(v) } }).row, {});
  assert.equal(billFromAi({ fields: { start: cell('2567-02-29'), end: cell('2024-02-29') } }).row.start, '2024-02-29');
  assert.equal(billFromAi({ fields: { end: cell('2024-02-29') } }).row.end, '2024-02-29');
});

test('backend action requires editor; Claude gets bill prompt and document/image blocks', () => {
  const t = load({ replies: { claude: [claude()] } });
  assert.equal(t.B.ACTIONS.billAiRead.need, 'editor');
  const r = t.B.ACTIONS.billAiRead.run({ files: [PDF, JPG] });
  assert.deepEqual(r, { fields, prov: 'claude', model: t.B.CLAUDE_MODEL });
  assert.equal(t.calls.length, 1);
  const body = t.calls[0].body, blocks = body.messages[0].content;
  assert.equal(body.model, t.B.CLAUDE_MODEL);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.deepEqual(blocks.slice(0, 2), [
    { type: 'document', source: { type: 'base64', media_type: PDF.mime, data: PDF.data } },
    { type: 'image', source: { type: 'base64', media_type: JPG.mime, data: JPG.data } },
  ]);
  for (const key of keys) assert.ok(blocks[2].text.includes(key + ': '));
  for (const text of ['Non-Motor', 'พ.ร.บ.', 'ผู้รับประโยชน์', 'เบี้ยตามความคุ้มครองหลัก', '2569 stays 2569', 'Never guess']) assert.ok(blocks[2].text.includes(text));
});

test('Claude failures never call Gemini without strict boolean consent', () => {
  for (const reply of [{ code: 401, body: '{}' }, { code: 529, body: '{}' }, { throw: 'Timeout' }, claudeText('not JSON'), { code: 200, body: { stop_reason: 'refusal' } }, { code: 200, body: { stop_reason: 'max_tokens' } }]) {
    for (const allowGemini of [undefined, false, 1, 'true']) {
      const t = load({ replies: { claude: Array(3).fill(reply), gemini: [gemini()] } });
      assert.throws(() => t.B.billAiRead({ files: [PDF], allowGemini }), { code: 'claude_failed' });
      assert.ok(t.calls.every(c => c.prov === 'claude'));
      assert.equal(t.calls.length, reply.code === 529 || reply.throw ? 3 : 1);
      assert.equal(t.log().at(-1).status, 'claude_failed');
      assert.ok(t.log().every(l => l.kind === 'bill' && l.allowGemini === false));
      assert.equal(t.cache.get(t.B.billAiCacheKey([PDF]) + ':run'), null);
    }
  }
});

test('explicit consent enables Gemini after Claude fails, with bill schema and cleaning', () => {
  const t = load({ replies: { claude: [{ code: 401, body: '{}' }], gemini: [gemini({ net: cell('10.00'), extra: cell('drop') })] } });
  const r = t.B.billAiRead({ files: [PDF], allowGemini: true });
  assert.equal(r.prov, 'gemini');
  assert.equal(r.fields.net.value, '10.00');
  assert.equal(r.fields.insurer.value, null);
  assert.deepEqual(Object.keys(r.fields), keys);
  assert.deepEqual(t.calls.map(c => c.prov), ['claude', 'gemini']);
  const body = t.calls[1].body;
  assert.deepEqual(body.generationConfig.responseJsonSchema.properties.fields.required, keys);
  assert.equal(body.contents[0].parts[0].inline_data.mime_type, PDF.mime);
});

test('missing keys and unsupported Claude file types follow existing consent rules', () => {
  assert.throws(() => load({ claudeKey: '', geminiKey: '' }).B.billAiRead({ files: [PDF] }), { code: 'ai_nokey' });
  for (const setup of [{ claudeKey: '', files: [PDF] }, { files: [{ mime: 'image/heic', data: 'AAAA' }] }]) {
    const t = load({ ...setup, replies: { gemini: [gemini()] } });
    assert.throws(() => t.B.billAiRead({ files: setup.files }), { code: 'claude_failed' });
    assert.equal(t.calls.length, 0);
    assert.equal(t.B.billAiRead({ files: setup.files, allowGemini: true }).prov, 'gemini');
  }
});

test('both providers whitelist and clean values and clamp confidence before caching', () => {
  const dirty = { insurer: cell('  Test insurer  ', 3), insurerAddress: cell('x'.repeat(1501)), insurerTaxId: cell('๐๐๐๐๐๐๐๐๐๐๐๐๐'), insuredName: cell({ private: 'drop' }), insuredAddress: cell('Test address', -2), policyNo: cell('x'.repeat(201)), plate: cell('๙๙-๐๐๐๑', 'bad'), province: cell('Test province', '0.4'), start: cell('2026/01/01'), end: cell('๒๕๗๐-๐๑-๐๑'), net: cell('1,000.00'), stamp: cell('1000000000000'), vat: cell('1.234'), total: cell('90281.68', 0.8), extra: cell('drop') };
  for (const prov of ['claude', 'gemini']) {
    const t = load({ claudeKey: prov === 'claude' ? 'fake-key' : '', replies: { [prov]: [prov === 'claude' ? claude(dirty) : gemini(dirty)] } });
    const r = t.B.billAiRead({ files: [PDF], allowGemini: prov === 'gemini' });
    assert.deepEqual(Object.keys(r), ['fields', 'prov', 'model']);
    assert.deepEqual(Object.keys(r.fields), keys);
    assert.deepEqual(r.fields.insurer, cell('Test insurer', 1));
    assert.deepEqual(r.fields.insuredAddress, cell('Test address', 0));
    assert.deepEqual(r.fields.plate, cell('99-0001', 0));
    assert.deepEqual(r.fields.province, cell('Test province', 0.4));
    assert.equal(r.fields.insurerTaxId.value, '0000000000000');
    assert.equal(r.fields.end.value, '2570-01-01');
    for (const k of ['insurerAddress', 'insuredName', 'policyNo', 'start', 'net', 'stamp', 'vat']) assert.deepEqual(r.fields[k], cell(null, 0));
    assert.deepEqual(JSON.parse(t.cache.get(t.B.billAiCacheKey([PDF]) + ':res')), r);
  }
  const t = load();
  for (const v of ['-1', '1e3', 'NaN', '1.234', '1000000000000', 12, {}, null]) assert.equal(t.B.billAiNormalize({ fields: { net: cell(v) } }).fields.net.value, null);
  for (const v of ['0', '12.3', '999999999999.99']) assert.equal(t.B.billAiNormalize({ fields: { net: cell(v) } }).fields.net.value, v);
  assert.equal(t.B.billAiNormalize({ fields: { insurerTaxId: cell('ID 000') } }).fields.insurerTaxId.value, null);
});

test('cache is bill-specific, expires after ten minutes, and never persists consent', () => {
  const t = load({ claudeKey: '', replies: { gemini: [gemini(), gemini()] } });
  assert.match(t.B.billAiCacheKey([PDF]), /^bl1_/);
  assert.match(t.B.aiCacheKey([PDF]), /^ai8_/);
  t.B.billAiRead({ files: [PDF], allowGemini: true });
  const hit = t.B.billAiRead({ files: [PDF] });
  assert.equal(hit.cached, true);
  assert.equal(t.calls.length, 1);
  assert.equal(t.log().at(-1).status, 'cache');
  assert.equal(t.log().at(-1).allowGemini, false);
  assert.throws(() => t.B.aiExtract({ files: [PDF] }), { code: 'claude_failed' });
  assert.throws(() => t.B.billAiRead({ files: [JPG] }), { code: 'claude_failed' });
  assert.ok(t.puts.some(p => p.k.endsWith(':res') && p.seconds === 600));
  t.advance(600000);
  assert.throws(() => t.B.billAiRead({ files: [PDF] }), { code: 'claude_failed' });
  t.B.billAiRead({ files: [PDF], allowGemini: true });
  assert.equal(t.calls.length, 2);
});

test('joining a running bill request reuses its result without a provider call', () => {
  const result = { fields, prov: 'claude', model: 'fake-model' };
  const t = load({ onSleep(cache, B) { cache.put(B.billAiCacheKey([PDF]) + ':res', JSON.stringify(result), 600); } });
  const key = t.B.billAiCacheKey([PDF]);
  t.cache.put(key + ':run', '1', 360);
  assert.deepEqual(t.B.billAiRead({ files: [PDF] }), { ...result, cached: true });
  assert.equal(t.calls.length, 0);
  assert.equal(t.log()[0].status, 'joined');
  assert.equal(t.log()[0].kind, 'bill');
  assert.equal(t.cache.get(key + ':run'), '1', 'joiner must not clear the owner marker');
});

test('stalled join returns busy and finished failed request can be retried', () => {
  const t = load();
  t.cache.put(t.B.billAiCacheKey([PDF]) + ':run', '1', 360);
  assert.throws(() => t.B.billAiRead({ files: [PDF] }), { code: 'ai_busy' });
  assert.equal(t.calls.length, 0);
  const u = load({ replies: { claude: [claude()] }, onSleep(cache, B) { cache.remove(B.billAiCacheKey([PDF]) + ':run'); } });
  u.cache.put(u.B.billAiCacheKey([PDF]) + ':run', '1', 360);
  assert.equal(u.B.billAiRead({ files: [PDF] }).prov, 'claude');
  assert.equal(u.calls.length, 1);
});

test('busy retries, fallback order and time budget match extraction', () => {
  const busy = { code: 529, body: '{}' };
  const t = load({ replies: { claude: [busy, busy, busy], gemini: [gemini()] } });
  assert.equal(t.B.billAiRead({ files: [PDF], allowGemini: true }).prov, 'gemini');
  assert.deepEqual(t.calls.map(c => c.prov), ['claude', 'claude', 'claude', 'gemini']);
  const u = load({ replies: { claude: [{ ...busy, ms: 46000 }], gemini: [gemini()] } });
  assert.throws(() => u.B.billAiRead({ files: [PDF], allowGemini: true }), { code: 'ai_busy' });
  assert.equal(u.calls.length, 1);
  const v = load({ replies: { claude: [{ ...busy, ms: 21000 }], gemini: [gemini()] } });
  assert.equal(v.B.billAiRead({ files: [PDF], allowGemini: true }).prov, 'gemini');
  assert.deepEqual(v.calls.map(c => c.prov), ['claude', 'gemini'], 'slow failure switches provider without retry');
  const w = load({ replies: { claude: Array(3).fill(busy), gemini: Array(9).fill({ code: 503, body: '{}' }) } });
  assert.throws(() => w.B.billAiRead({ files: [PDF], allowGemini: true }), { code: 'ai_busy' });
  assert.ok(w.calls.length <= 12);
});

test('bill files use the same maximum count, MIME whitelist and byte limit', () => {
  const t = load({ replies: { claude: [claude()] } });
  for (const req of [{}, { files: [] }, { files: [{ mime: 'text/plain', data: 'fake' }] }]) assert.throws(() => t.B.billAiRead(req), { code: 'bad_request' });
  assert.throws(() => t.B.billAiRead({ files: [{ ...PDF, data: 'A'.repeat(Math.floor(t.B.AI_MAX_BYTES / 0.75) + 1) }] }), { code: 'too_big' });
  assert.equal(t.calls.length, 0);
  t.B.billAiRead({ files: Array(9).fill(PDF) });
  assert.equal(t.calls[0].body.messages[0].content.length, 9, 'eight files plus prompt, like aiExtract');
});

test('logs include bill kind and attempt metadata, never values, filenames or keys', () => {
  const t = load({ replies: { claude: [claude()] } });
  t.B.billAiRead({ files: [{ ...PDF, name: 'private-fake-document.pdf' }] });
  t.B.billAiRead({ files: [PDF] });
  for (const entry of t.log()) {
    assert.equal(entry.kind, 'bill');
    assert.ok(entry.prov && entry.model && entry.status);
    assert.ok(Object.keys(entry).every(k => ['at', 'files', 'kb', 'allowGemini', 'kind', 'prov', 'model', 'status', 'ms', 'tokens', 'try', 'of', 'totalMs'].includes(k)));
  }
  const logged = t.props.AI_LOG + t.lines.join('\n');
  for (const value of [...Object.values(fields).map(x => x.value), PDF.data, 'fake-claude-key', 'fake-gemini-key', 'private-fake-document']) assert.ok(!logged.includes(value), value);
});

test('legacy aiExtract keeps response shape, schema, cache prefix and log fields', () => {
  for (const prov of ['claude', 'gemini']) {
    const answer = { docType: 'policy', docName: 'Test policy', slot: '1', fields: { nameTh: cell('Test insured') }, ptype: 'motor', nmtype: '', cslot: '' };
    const reply = prov === 'claude' ? claudeText(JSON.stringify(answer)) : { code: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } };
    const t = load({ claudeKey: prov === 'claude' ? 'fake-key' : '', replies: { [prov]: [reply, prov === 'claude' ? claude() : gemini()] } });
    const r = t.B.aiExtract({ files: [PDF], allowGemini: prov === 'gemini' });
    const expectedFields = prov === 'claude' ? Object.fromEntries(Object.keys(t.B.AI_FIELDS).map(k => [k, answer.fields[k] || cell(null, 0)])) : answer.fields;
    assert.deepEqual(r, { ...answer, fields: expectedFields, prov, model: prov === 'claude' ? t.B.CLAUDE_MODEL : 'gemini-3.1-flash-lite', tries: 1 });
    assert.equal(t.B.aiExtract({ files: [PDF] }).cached, true);
    assert.ok(t.log().every(l => !('kind' in l)));
    assert.ok(t.puts.some(p => p.k.startsWith('ai8_') && p.k.endsWith(':res')));
    if (prov === 'claude') assert.match(t.calls[0].body.messages[0].content.at(-1).text, /docType/);
    else assert.ok(t.calls[0].body.generationConfig.responseJsonSchema.properties.docType);
    assert.equal(t.B.billAiRead({ files: [PDF], allowGemini: prov === 'gemini' }).fields.net.value, fields.net.value);
    assert.equal(t.calls.length, 2, 'bill request does not reuse extraction cache');
  }
});

test('both stores use per-request consent; local mode without a hook reports ai_nokey', async () => {
  const failure = Object.assign(new Error('Claude failed'), { code: 'claude_failed' });
  const src = readFileSync(new URL('../js/store-remote.js', import.meta.url), 'utf8');
  const remoteClass = src.slice(src.indexOf('export class ApiStore')).replace('export class', 'class');
  const sent = [];
  const ApiStore = new Function('call', 'withConsent', remoteClass + '\nreturn ApiStore;')(async (...args) => {
    sent.push(args);
    if (!args[1].allowGemini) throw failure;
    return 'ok';
  }, withConsent);
  setAiAsk(async () => 'gemini');
  try {
    const remote = new ApiStore();
    assert.equal(await remote.billAiRead([PDF]), 'ok');
    assert.deepEqual(sent, [['billAiRead', { files: [PDF] }, null, 240000], ['billAiRead', { files: [PDF], allowGemini: true }, null, 240000]]);
    globalThis.localStorage = { getItem: () => null };
    const { LocalStore } = await import('../js/store-local.js');
    const local = new LocalStore();
    await assert.rejects(local.billAiRead([PDF]), { code: 'ai_nokey', message: 'AI needs the cloud' });
    const extras = [];
    globalThis.BIMEYAR_TEST_BILL_AI = async (files, extra) => {
      assert.deepEqual(files, [PDF]); extras.push(extra);
      if (extras.length === 1) throw failure;
      return 'fake result';
    };
    assert.equal(await local.billAiRead([PDF]), 'fake result');
    await local.billAiRead([PDF]);
    assert.deepEqual(extras, [{}, { allowGemini: true }, {}]);
    setAiAsk(async () => 'cancel');
    await assert.rejects(remote.billAiRead([JPG]), { code: 'ai_cancel' });
  } finally {
    delete globalThis.BIMEYAR_TEST_BILL_AI;
    delete globalThis.localStorage;
    setAiAsk(null);
  }
});
