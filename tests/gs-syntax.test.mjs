// Apps Script rejects BigInt even when Node can parse it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Script } from 'node:vm';

// Keep executable template substitutions; discard literal text, comments and regex bodies.
function executable(source) {
  let i = 0, out = '';
  const quoted = quote => {
    i++;
    while (i < source.length) {
      const c = source[i++];
      if (c === '\\') i++;
      else if (c === quote) break;
    }
    out += ' ';
  };
  const template = () => {
    i++;
    while (i < source.length) {
      const c = source[i++];
      if (c === '\\') i++;
      else if (c === '`') break;
      else if (c === '$' && source[i] === '{') { i++; code(true); }
    }
    out += ' ';
  };
  const code = (substitution = false) => {
    let canRegex = true, previous = '', braces = 0;
    const parens = [];
    while (i < source.length) {
      const c = source[i], next = source[i + 1];
      if (/\s/.test(c)) { out += c; i++; continue; }
      if (c === '/' && next === '/') {
        i += 2; while (i < source.length && !/[\r\n]/.test(source[i])) i++;
        out += ' '; continue;
      }
      if (c === '/' && next === '*') {
        const end = source.indexOf('*/', i + 2);
        i = end < 0 ? source.length : end + 2; out += ' '; continue;
      }
      if (c === '"' || c === "'") { quoted(c); canRegex = false; previous = 'literal'; continue; }
      if (c === '`') { template(); canRegex = false; previous = 'literal'; continue; }
      if (c === '/' && canRegex) {
        i++; let inClass = false;
        while (i < source.length) {
          const r = source[i++];
          if (r === '\\') i++;
          else if (r === '[') inClass = true;
          else if (r === ']') inClass = false;
          else if (r === '/' && !inClass) break;
        }
        while (i < source.length && /[a-z]/i.test(source[i])) i++;
        out += ' '; canRegex = false; previous = 'literal'; continue;
      }
      const word = source.slice(i).match(/^(?:[\p{ID_Start}_$][\p{ID_Continue}$]*|\d[\w.]*)/u)?.[0];
      if (word) {
        out += word; i += word.length;
        canRegex = /^(?:return|throw|case|delete|void|typeof|new|in|of|yield|await|else|do)$/.test(word);
        previous = word; continue;
      }
      i++;
      if (c === '}' && substitution && braces === 0) { out += ' '; return; }
      out += c;
      if (c === '(') { parens.push(/^(?:if|while|for|with|switch|catch)$/.test(previous)); canRegex = true; }
      else if (c === ')') canRegex = parens.pop() || false;
      else if (c === '{') { braces++; canRegex = true; }
      else if (c === '}') { braces--; canRegex = true; }
      else if ((c === '+' || c === '-') && next === c) { out += source[i++]; }
      else canRegex = c !== ']' && c !== '.';
      previous = c;
    }
  };
  code();
  return out;
}

let checks = 0;
const noBigInt = source => {
  const code = executable(source);
  assert.doesNotMatch(code, /\b\d[\d_]*n\b/, 'Apps Script cannot use BigInt literals');
  assert.doesNotMatch(code, /\bBigInt\b/, 'Apps Script cannot use the BigInt identifier');
};
for (const source of [
  '// 1n BigInt\n/* 2n BigInt */ const x = "3n BigInt";',
  "const x = '4n BigInt'; const y = `5n BigInt ${1 + 2}`;",
  'const x = /BigInt|6n|[\\/]/g; if (x) /7n/.test(x);',
  'const x = 10 / 2 / 5; const y = `escaped \\` BigInt`;',
]) { noBigInt(source); checks++; }
for (const source of [
  'const x = 0n;', 'const x = 24_999n;', 'const x = BigInt(1);',
  'const x = `${1n}`;', 'const x = `${`${BigInt(2)}`}`;',
  'const x = 10 / BigInt(2);', 'if (true) /ignored/.test("x"); const x = 2n;',
]) { assert.throws(() => noBigInt(source)); checks++; }

const source = readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8');
noBigInt(source); checks += 2;
new Script(source, { filename: 'backend/Code.gs' }); checks++;
const require = createRequire(import.meta.url);
let acornPath;
try { acornPath = require.resolve('acorn'); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
if (acornPath) { require(acornPath).parse(source, { ecmaVersion: 'latest', sourceType: 'script' }); checks++; }
console.log(`All ${checks} Apps Script syntax checks passed.`);
