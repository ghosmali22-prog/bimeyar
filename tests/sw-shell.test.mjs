// v5.5: the service-worker shell lists every app file that exists (JS, CSS, bill fonts, harfbuzz), so no file of a new version
// can be served stale from the browser cache. Run: node tests/sw-shell.test.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('sw.js', root), 'utf8');
// evaluate the list part of sw.js (pure array expressions) without the service-worker globals
const head = src.slice(0, src.indexOf('const SHELL_PATHS'));
const { CACHE, SHELL } = new Function(head + '; return { CACHE, SHELL };')();
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL', m); } };

const app = readFileSync(new URL('js/config.js', root), 'utf8').match(/APP_VERSION = '([^']+)'/)[1];
ok(/^bimeyar-v\d+\.\d+\.\d+$/.test(CACHE), `cache name ${CACHE}`);
ok(CACHE >= 'bimeyar-v' + app, `cache ${CACHE} is not older than APP_VERSION ${app}`);
ok(new Set(SHELL).size === SHELL.length, 'no duplicates');
for (const p of SHELL) if (p !== './') ok(existsSync(new URL(p, root)), `listed file exists: ${p}`);
const need = [
  ...readdirSync(new URL('js/', root)).filter(f => f.endsWith('.js')).map(f => 'js/' + f),
  ...readdirSync(new URL('css/', root)).filter(f => f.endsWith('.css')).map(f => 'css/' + f),
  ...readdirSync(new URL('assets/fonts/', root)).filter(f => /\.woff2?$/.test(f)).map(f => 'assets/fonts/' + f),
  ...readdirSync(new URL('assets/vendor/harfbuzz/', root)).filter(f => /\.(m?js|wasm)$/.test(f)).map(f => 'assets/vendor/harfbuzz/' + f),
  'assets/rich-mark-invoice.png',
];
for (const p of need) ok(SHELL.includes(p), `in the shell: ${p}`);
console.log(bad ? `${bad} failures` : `sw shell: ${SHELL.length} files, all app files listed`);
process.exit(bad ? 1 : 0);
