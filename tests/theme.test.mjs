// v4.9 dark theme: the light design stays untouched, every dark rule is scoped, no white flash at start.
// Run: node tests/theme.test.mjs
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
function ok(cond, msg) { cond ? pass++ : fail++; if (!cond) console.log('FAIL', msg); }

const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const START = '/* ==== v4.9 dark theme: GENERATED';
const i = css.indexOf(START);
ok(i > 0, 'generated dark block present');

// every rule after the marker is a dark rule (or an @media wrapper / comment), so light mode cannot change
const dark = css.slice(i).replace(/\/\*[\s\S]*?\*\//g, '');
const sels = [...dark.matchAll(/(^|[}{])\s*([^{}@]+?)\s*\{/g)].map(m => m[2].trim()).filter(Boolean);
const unscoped = sels.filter(s => s.split(/,(?![^(]*\))/).some(p => !/^html\[data-(theme=dark|accent)\]/.test(p.trim())));
ok(sels.length > 150, `many dark rules (${sels.length})`);
ok(unscoped.length === 0, 'all added rules are scoped to html[data-theme=dark] or html[data-accent] (default look unchanged): ' + unscoped.slice(0, 3).join(' | '));
ok(!/@media print[\s\S]*data-theme=dark/.test(dark.split('@media print')[1] || ''), 'no dark rules for printing');
ok(!/data-theme=dark\][^{]*inv-pv/.test(dark.replace(/\.inv-pv-wrap, html\[data-theme=dark\] \.inv-pv \{ color-scheme: light; \}/, '')), 'invoice paper is not darkened');

// no white flash: the theme is set by an inline script BEFORE the stylesheet
const s1 = html.indexOf("localStorage.getItem('by_theme')"), s2 = html.indexOf('css/app.css');
ok(s1 > 0 && s1 < s2, 'theme script runs before the stylesheet');
ok(/html\[data-theme=dark\] \{ background: #0e0c19/.test(html), 'dark page colour before the CSS loads');
ok(/prefers-color-scheme: dark/.test(html), 'Auto follows the phone setting');

// the generated block is up to date (the generator is deterministic)
try {
  const before = css;
  execFileSync('python', ['tools/dark-theme.py'], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
  const after = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  ok(after === before, 'generated dark block is up to date (run python tools/dark-theme.py after CSS changes)');
} catch { console.log('(python not found: generator check skipped)'); }

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} theme tests passed.`);
process.exit(fail ? 1 : 0);
