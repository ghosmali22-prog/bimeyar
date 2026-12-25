// v6.2: every text used by the new screens exists in English, Thai and Persian. Run: node tests/money-texts.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
const { MONEY_TEXT } = await import('../js/i18n-money.js');
const i18n = await import('../js/i18n.js');
const read = f => readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
for (const [k, v] of Object.entries(MONEY_TEXT)) { assert.ok(v.length === 3 && v.every(x => typeof x === 'string' && x.trim()), k); const vars = v.map(x => (x.match(/\{\w+\}/g) || []).sort().join()); assert.ok(/_1$/.test(k) || (vars[0] === vars[1] && vars[1] === vars[2]), 'placeholders: ' + k); }
const all = read('i18n.js') + read('i18n-money.js'), known = k => all.includes(`'${k}'`) || all.includes(`"${k}"`);
const missing = new Set();
for (const k of ['lp.btn', 'lp.pill', 'hs.t.lapse', 'cf.skip']) if (!known(k)) missing.add(k);   // used by app.js / history
for (const f of ['incomeui.js', 'quoteui.js', 'billui.js']) for (const m of read(f).matchAll(/\bt\('([\w.]+)'[,)]|\? '([a-z]{1,5}\.[\w.]+)' : '([a-z]{1,5}\.[\w.]+)'/g)) for (const k of m.slice(1)) if (k && !k.endsWith('.') && !known(k)) missing.add(f + ' ' + k);
for (const k of ['name', 'phone', 'lineId', 'plate', 'vehicle', 'ptype', 'start', 'note', 'status', 'cid', 'address', 'issue', 'validDays', 'mode', 'items', 'amount', 'date', 'policyNo', 'py']) if (!known('cf.' + k)) missing.add('cf.' + k);
assert.deepEqual([...missing], []);
assert.ok(i18n);
console.log(`money texts: ok (${Object.keys(MONEY_TEXT).length} texts, 3 languages)`);
