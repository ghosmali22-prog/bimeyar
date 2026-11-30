// v5.1.2 accent migration: a v4 accent (e.g. 'violet') is dropped once, an accent picked in v5 Settings is kept,
// and the marker survives the backend whitelist (prefsClean). Fake data only. Run: node tests/accent-migration.test.mjs
import { loadBackend } from './fake-drive.mjs';
import * as A from '../js/appearance.js';

let pass = 0, fail = 0;
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); };

const { B } = loadBackend('ACTIONS, PREF_LISTS, PREF_NUMS, prefsClean');
const me = { email: 'look@example.com' };
const save = p => B.ACTIONS.prefsSave.run({ prefs: p }, me);
const get = () => B.ACTIONS.prefsGet.run({}, me);

/* 1. a v4 account: violet accent, no marker -> accent dropped, marker added, saved once */
const v4 = { preset: 'violet', accent: 'violet', card: 'glass', fs: 'l' };
save(v4);
let m = A.migratePrefs(get());
eq(m.changed, true, 'v4 settings are migrated');
eq(m.prefs.accent, '', 'the v4 accent is dropped (the look owns its accent)');
eq(m.prefs.fs, 'l', 'other settings are kept');
eq(m.prefs.theme, 'lime', 'still Black + neon lime');
eq(A.isV5Prefs(m.prefs), true, 'marker set');
save(m.prefs);
m = A.migratePrefs(get());
eq(m.changed, false, 'after saving once, nothing to migrate (the marker survives the backend whitelist)');
eq(A.lookOf(m.prefs).acc, '', 'the cached look has no accent -> data-acc removed');

/* 2. an accent picked in Settings after the migration is kept */
const picked = A.markV5({ ...m.prefs, accent: 'violet' });
save(picked);
m = A.migratePrefs(get());
eq([m.changed, m.prefs.accent], [false, 'violet'], 'a v5 accent choice is kept');
eq(A.migratePrefs(A.markV5({ accent: 'lime', theme: 'gold' })).prefs.accent, 'lime', 'markV5 settings are never migrated');

/* 3. edge cases */
eq(A.migratePrefs({}).changed, true, 'a new account (no settings) is marked once');
eq(A.migratePrefs({}).prefs.accent, '', 'default accent');
eq(A.migratePrefs({ preset: 'rose', accent: 'gold' }).prefs.accent, '', 'half a marker is not a marker');
eq(A.migratePrefs({ card: 'solid', accent: 'gold' }).prefs.accent, '', 'half a marker is not a marker (card)');
eq(A.migratePrefs(null).prefs.accent, '', 'null settings');
eq(Object.keys(A.markV5({ evil: 1 })).sort(), Object.keys(A.DEFAULTS).sort(), 'markV5 adds no new keys (backend whitelist)');
eq(B.prefsClean(A.markV5({ accent: 'teal' })), A.markV5({ accent: 'teal' }), 'frontend and backend agree on marked settings');
eq(A.V5_MARK.preset !== B.PREF_LISTS.preset[0] && A.V5_MARK.card !== B.PREF_LISTS.card[0], true, 'marker is not the v4 default');

/* 4. local cache: cachedPrefs() migrates (no save in demo mode) */
const store = {};
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
store.by_prefs = JSON.stringify({ accent: 'violet', theme: 'lime' });
eq(A.cachedPrefs().accent, '', 'cached v4 accent dropped');
store.by_prefs = JSON.stringify(A.markV5({ accent: 'rose' }));
eq(A.cachedPrefs().accent, 'rose', 'cached v5 accent kept');
store.by_prefs = '{bad';
eq(A.isV5Prefs(A.cachedPrefs()), true, 'broken cache -> marked defaults');

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} accent migration tests passed.`);
process.exit(fail ? 1 : 0);
