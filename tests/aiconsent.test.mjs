import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setAiAsk, withConsent } from '../js/aiconsent.js';

const failure = Object.assign(new Error('Claude failed'), { code: 'claude_failed' });
const calls = [];
let choices = ['retry', 'retry'];
setAiAsk(async e => { assert.equal(e, failure); return choices.shift(); });
assert.equal(await withConsent(async extra => { calls.push(extra); if (calls.length < 3) throw failure; return 'ok'; }), 'ok');
assert.deepEqual(calls, [{}, {}, {}]);

calls.length = 0;
setAiAsk(async () => 'gemini');
assert.equal(await withConsent(async extra => { calls.push(extra); if (!extra.allowGemini) throw failure; return 'gemini'; }), 'gemini');
await withConsent(async extra => { calls.push(extra); });
assert.deepEqual(calls, [{}, { allowGemini: true }, {}]);
let asked = 0;
setAiAsk(async () => { asked++; return 'gemini'; });
await assert.rejects(withConsent(async () => { throw failure; }), e => e === failure);
assert.equal(asked, 1, 'error on consented request propagates without another dialog');
for (const choice of ['cancel', undefined, 'always']) {
  setAiAsk(async () => choice);
  await assert.rejects(withConsent(async () => { throw failure; }), e => e.code === 'ai_cancel' && e.message === 'cancelled');
}
setAiAsk(null);
await assert.rejects(withConsent(async () => { throw failure; }), e => e === failure);
setAiAsk(() => assert.fail('must not ask for other errors'));
const other = new Error('offline');
await assert.rejects(withConsent(async () => { throw other; }), e => e === other);

// Both requests fail together; the second dialog cannot open until the first settles.
let active = 0, maximum = 0;
const order = [], releases = [];
setAiAsk(e => new Promise(resolve => {
  order.push(e.request); maximum = Math.max(maximum, ++active);
  releases.push(choice => { active--; resolve(choice); });
}));
const seen = [[], []];
const jobs = [0, 1].map(request => withConsent(async extra => {
  seen[request].push(extra);
  if (seen[request].length === 1) throw Object.assign(new Error('failed'), { code: 'claude_failed', request });
  return request;
}));
const tick = () => new Promise(resolve => setImmediate(resolve));
await tick(); assert.deepEqual(order, [0]);
releases.shift()('retry');
await tick(); assert.deepEqual(order, [0, 1]);
releases.shift()('gemini');
assert.deepEqual(await Promise.all(jobs), [0, 1]);
assert.equal(maximum, 1);
assert.deepEqual(seen, [[{}, {}], [{}, { allowGemini: true }]]);

// A rejected dialog releases the queue too.
asked = 0;
setAiAsk(async () => { if (++asked === 1) throw other; return 'cancel'; });
const settled = await Promise.allSettled([0, 1].map(() => withConsent(async () => { throw failure; })));
assert.equal(settled[0].reason, other); assert.equal(settled[1].reason.code, 'ai_cancel');

// Exercise real store wiring with a fake sender; no auth or network.
const src = readFileSync(new URL('../js/store-remote.js', import.meta.url), 'utf8');
const remoteClass = src.slice(src.indexOf('export class ApiStore')).replace('export class', 'class');
const sent = [];
const ApiStore = new Function('call', 'withConsent', remoteClass + '\nreturn ApiStore;')(async (...args) => {
  sent.push(args);
  if (args[0] === 'aiExtract' && !args[1].allowGemini) throw failure;
  return args[1];
}, withConsent);
setAiAsk(async () => 'gemini');
const remote = new ApiStore(), files = [{ mime: 'application/pdf', data: 'test' }];
await remote.aiExtract(files);
assert.deepEqual(sent, [['aiExtract', { files }, null, 240000], ['aiExtract', { files, allowGemini: true }, null, 240000]]);
await remote.vehicleMonthMove('vehicle', '2026-07');
await remote.vehicleMonthUndo('vehicle');
assert.deepEqual(sent.slice(-2), [['vehicleMonthMove', { vehicleId: 'vehicle', ym: '2026-07' }], ['vehicleMonthUndo', { vehicleId: 'vehicle' }]]);
globalThis.localStorage = { getItem: () => null };
const { LocalStore } = await import('../js/store-local.js');
const extras = [];
globalThis.BIMEYAR_TEST_AI = async (received, extra) => { assert.equal(received, files); extras.push(extra); if (extras.length === 1) throw failure; return 'ok'; };
assert.equal(await new LocalStore().aiExtract(files), 'ok');
await new LocalStore().aiExtract(files);
assert.deepEqual(extras, [{}, { allowGemini: true }, {}]);
delete globalThis.BIMEYAR_TEST_AI;
setAiAsk(null);
console.log('aiconsent: all checks passed');
