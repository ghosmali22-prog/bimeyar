// Synthetic bank data only. Assertions deliberately do not print settings.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { DEF_SETTINGS, cleanSettings, parseImport, mergeBanks } from '../js/billset.js';
import { loadBackend, FOLDER } from './fake-drive.mjs';

let checks = 0;
const eq = (a, b, message) => { checks++; assert.ok(isDeepStrictEqual(a, b), message); };
const code = fn => { try { fn(); return 'ok'; } catch (e) { return e.code || 'error'; } };
const env = loadBackend('ACTIONS, billSetClean, assertCustomer, assertFile, doPost, LockService, testAuth: email => { verify = () => ({ email }); json = x => x; }');
const { B, Drive, props, root, logs } = env;
const get = () => B.ACTIONS.billSettingsGet.run({});
const save = (settings, rev) => B.ACTIONS.billSettingsSave.run({ settings, rev });
const sample = { banks: [{ id: 'fake', label: 'Test', bank: 'Fake Bank', no: '000-0-00000-0', def: true }] };

const first = DEF_SETTINGS(); first.issuer.name = ''; first.insurers[0].name = ''; first.banks.push({});
eq(DEF_SETTINGS().issuer.name, 'RICH INSURANCE', 'defaults are fresh');
eq(DEF_SETTINGS().banks, [], 'default arrays are fresh');
eq(cleanSettings(null), DEF_SETTINGS(), 'null defaults');
eq(cleanSettings({ insurers: [] }).insurers, [], 'explicit empty insurers');
const dirty = cleanSettings({ ...sample, unknown: 'omit', issuer: { name: ' \u0000<script>alert(1)</script> ' },
  banks: [{ id: 'bad id', label: ' x ', def: true }, { id: 'bank_1', bank: ' b ', def: true }, { id: 'bank_1', no: '000-0-00000-0' }, {}],
  vatRate: 7.126, creditDays: 500, reminderDays: -1, maxInst: 0 });
eq(dirty.issuer.name, '<script>alert(1)</script>', 'XSS remains plain text');
eq(dirty.banks.map(b => b.id), ['bank_2', 'bank_1', 'bank_3'], 'unique deterministic IDs reserve valid IDs');
eq(dirty.banks.map(b => b.def), [true, false, false], 'one default');
eq([dirty.vatRate, dirty.creditDays, dirty.reminderDays, dirty.maxInst], [7.13, 30, 3, 6], 'numeric limits');
eq(Object.hasOwn(dirty, 'unknown'), false, 'whitelist');
const capped = cleanSettings({ banks: Array.from({ length: 25 }, () => ({ label: 'x'.repeat(250), bank: 'x'.repeat(250), name: 'x'.repeat(250), no: '0'.repeat(250), card: '0'.repeat(250), promptpay: '0'.repeat(250), note: 'x'.repeat(250) })),
  insurers: Array.from({ length: 65 }, () => ({ name: 'x'.repeat(400), address: 'x'.repeat(400), taxId: '0'.repeat(40) })), issuer: { name: 'x'.repeat(200) } });
eq([capped.banks.length, capped.insurers.length, capped.issuer.name.length], [20, 60, 160], 'collection and issuer caps');
eq(['label', 'bank', 'name', 'no', 'card', 'promptpay', 'note'].map(k => capped.banks[0][k].length), [60, 100, 120, 40, 40, 40, 200], 'bank caps');
eq(['name', 'address', 'taxId'].map(k => capped.insurers[0][k].length), [160, 300, 20], 'insurer caps');

// Reproducible randomized malformed and valid input, without logging any input.
let seed = 48271;
const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const values = [undefined, null, false, true, {}, [], '', ' \u0000text\u007f ', '000-0-00000-0', '<img src=x onerror=alert(1)>', 'x'.repeat(401), -1, 0, 7.123, 999, NaN, Infinity];
const value = () => values[rand(values.length)];
for (let i = 0; i < 500; i++) {
  const row = () => Object.fromEntries(['id', 'label', 'bank', 'name', 'no', 'card', 'promptpay', 'note', 'def', 'address', 'taxId'].map(k => [k, k === 'id' ? ['same', 'bad id', 'bank_1', '__proto__', value()][rand(5)] : value()]));
  const x = { rev: value(), banks: rand(5) ? Array.from({ length: rand(30) }, row) : value(),
    insurers: rand(5) ? Array.from({ length: rand(70) }, row) : value(), issuer: { name: value(), person: value(), licence: value(), phone: value(), signer: value() },
    vatRate: value(), creditDays: value(), reminderDays: value(), maxInst: value() };
  eq(cleanSettings(x), B.billSetClean(x), 'front/back randomized parity ' + i);
  eq(cleanSettings(cleanSettings(x)), cleanSettings(x), 'cleaner idempotence ' + i);
}

const imported = parseImport('# comment\n\nMain | Fake | Test | 000-0-00000-0 | 0000 0000 0000 0000 | note\ninvalid\nOther\tFake\tTest\t0000000001\t0000000000');
eq(imported.bad, [4], 'line numbers include blanks/comments');
eq(imported.banks.map(b => [b.no, b.card, b.promptpay]), [['000-0-00000-0', '0000 0000 0000 0000', ''], ['0000000001', '', '0000000000']], 'import preserves zeros and classifies payment');
for (const data of [sample.banks, sample]) eq(parseImport(JSON.stringify(data)).banks[0].no, '000-0-00000-0', 'JSON import');
eq(parseImport('{bad').bad, [1], 'malformed JSON');
eq(parseImport('{}').bad, [1], 'invalid JSON shape');
eq(parseImport('[null,{}]').bad, [1, 2], 'invalid JSON rows');
const original = cleanSettings(sample).banks, snapshot = JSON.stringify(original);
const merged = mergeBanks(original, [{ no: '0000000000', label: 'Updated', bank: '', id: 'ignored', def: false },
  { label: 'updated', note: 'Note' }, { label: 'New', no: '0000000001', id: 'fake', def: true }]);
eq([merged.length, merged[0].id, merged[0].def, merged[0].bank, merged[0].note], [2, 'fake', true, 'Fake Bank', 'Note'], 'merge updates only nonempty fields and retains identity/default');
eq(merged[1].id !== 'fake', true, 'appended IDs are new');
eq(JSON.stringify(original), snapshot, 'merge is pure');
eq(mergeBanks(Array.from({ length: 21 }, (_, i) => ({ id: 'b' + i, label: 'B' + i })), [{ label: 'extra' }]).length, 22, 'merge never removes existing banks');

const before = JSON.stringify([Drive.files, Drive.blobs, props]);
eq(get(), { settings: null }, 'missing settings');
eq(JSON.stringify([Drive.files, Drive.blobs, props]), before, 'get writes nothing');
const cold = loadBackend(); delete cold.props.ROOT_ID;
eq(cold.B.ACTIONS.billSettingsGet.run({}), { settings: null }, 'get without root');
eq(Object.keys(cold.Drive.files).length, 1, 'get does not create root');

props.ACL = JSON.stringify({ 'viewer@example.com': 'viewer', 'editor@example.com': 'editor' });
const request = (email, action, extra = {}) => { B.testAuth(email); return B.doPost({ postData: { contents: JSON.stringify({ action, ...extra }) } }); };
for (const action of ['billSettingsGet', 'billSettingsSave']) eq(request('viewer@example.com', action, { settings: sample, rev: 0 }).error, 'role', 'viewer denied ' + action);
eq(request('editor@example.com', 'billSettingsSave', { settings: sample, rev: 0 }).error, 'role', 'editor save denied');
eq(request('editor@example.com', 'billSettingsGet').data, { settings: null }, 'editor read allowed');
let locked = false, locks = 0;
B.LockService.getScriptLock = () => ({ waitLock() { assert.ok(!locked, 'no nested locks'); locked = true; locks++; }, releaseLock() { locked = false; } });
const create = Drive.Files.create, update = Drive.Files.update;
Drive.Files.create = (...args) => { assert.ok(locked, 'creation is locked'); return create(...args); };
Drive.Files.update = (...args) => { assert.ok(locked, 'update is locked'); return update(...args); };
for (let rev = 0; rev < 5; rev++) {
  const result = request('owner@example.com', 'billSettingsSave', { settings: { ...sample, creditDays: rev }, rev });
  eq(result.ok, true, 'admin save');
  eq(result.data.settings.rev, rev + 1, 'revision increments');
  eq(get().settings.creditDays, rev, 'updated blob is read');
}
eq(locks, 10, 'per save: one lock for the save, one for the change marker (v6.1)');
const all = Object.values(Drive.files), file = all.find(f => f.appProperties.bimeyar === 'billset');
const dir = all.find(f => f.appProperties.bimeyar === 'bills'), app = all.find(f => f.appProperties.bimeyar === 'app');
eq([file.name, file.parents, dir.name, dir.parents, app.name, app.parents], ['settings.json', [dir.id], 'bills', [app.id], '_app', [root]], 'storage root chain');
eq(all.filter(f => f.appProperties.bimeyar === 'billset').length, 1, 'five saves use one file');
eq(code(() => save(sample, 0)), 'changed', 'revision conflict');
eq(code(() => save(sample, '5')), 'changed', 'strict revision type');
for (const f of [file, dir, app]) {
  eq(code(() => B.assertCustomer(f.id)), 'not_found', 'settings are not customers');
  eq(code(() => B.assertFile(f.id)), 'not_found', 'settings are not customer files');
}
eq(request('viewer@example.com', 'getFile', { id: file.id }).error, 'not_found', 'viewer cannot use generic file read');
eq(Object.values(props).some(v => String(v).includes('000-0-00000-0')), false, 'no bank data in properties');
eq(logs, [], 'no bank data logged');
for (const invalid of ['{broken', 'null', '[]', '{}', '{"rev":-1}']) {
  Drive.blobs[file.id] = [...Buffer.from(invalid)];
  const state = JSON.stringify([Drive.files, Drive.blobs]);
  eq(code(get), 'server', 'corrupt get refuses');
  eq(code(() => save(sample, 5)), 'server', 'corrupt save refuses');
  eq(JSON.stringify([Drive.files, Drive.blobs]), state, 'corrupt file never overwritten');
}
Drive.Files.create = create; Drive.Files.update = update;
// A similarly tagged file outside the verified chain must not be adopted.
const isolated = loadBackend();
isolated.Drive.Files.create({ name: 'settings.json', mimeType: 'application/json', parents: [isolated.root], appProperties: { bimeyar: 'billset' } });
eq(isolated.B.ACTIONS.billSettingsGet.run({}), { settings: null }, 'foreign settings ignored');
isolated.Drive.files[isolated.root].appProperties.bimeyar = 'item';
eq(code(() => isolated.B.ACTIONS.billSettingsGet.run({})), 'not_found', 'wrong root tag rejected');

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
globalThis.navigator ||= { language: 'en' };
const { LocalStore } = await import('../js/store-local.js');
const local = new LocalStore();
eq(await local.billSettingsGet(), { settings: null }, 'local missing');
eq(mem.size, 0, 'local read does not write');
eq((await local.billSettingsSave(sample, 0)).settings.rev, 1, 'local save');
eq((await new LocalStore().billSettingsGet()).settings.rev, 1, 'local persistence');
await assert.rejects(local.billSettingsSave(sample, 0), { code: 'changed' }); checks++;
const concurrent = await Promise.allSettled([local.billSettingsSave(sample, 1), local.billSettingsSave(sample, 1)]);
eq(concurrent.map(r => r.status), ['fulfilled', 'rejected'], 'local concurrent revision guard');
eq(concurrent[1].reason.code, 'changed', 'local conflict code');
mem.set('by_billset', '{broken');
await assert.rejects(local.billSettingsGet(), { code: 'server' }); checks++;
await assert.rejects(local.billSettingsSave(sample, 2), { code: 'server' }); checks++;
eq(mem.get('by_billset'), '{broken', 'local corrupt value preserved');
// Exercise remote wrappers without a network request or authentication.
const source = readFileSync(new URL('../js/store-remote.js', import.meta.url), 'utf8');
for (const [name, args] of [['billSettingsGet', []], ['billSettingsSave', [sample, 4]]]) {
  const method = source.match(new RegExp('  ' + name + '\\([^\\n]+'))[0].trim();
  const remote = new Function('call', 'return ({' + method + '});')((...values) => values);
  eq(remote[name](...args), name.endsWith('Get') ? [name] : [name, { settings: sample, rev: 4 }], 'remote request forwarding');
}
console.log(`All ${checks} bill settings checks passed (including 500 randomized parity cases).`);
