// Pure layout data. Keep the matching billLay* cleaners in Code.gs in sync.
export const LAY_TYPES = Object.freeze(['full', 'inst', 'part']);
export const LAY_BLOCKS = Object.freeze(['logo', 'title', 'customer', 'docinfo', 'insurer', 'table', 'instbox', 'summary', 'total', 'notes', 'bank', 'issuer', 'sign_left', 'sign_right']);
export function emptyLayout() { return { pos: {}, text: {}, hidden: [] }; }
// Descriptors avoid invoking accessors or reading anything from a prototype.
function own(x, k) {
  try {
    const d = x && typeof x === 'object' ? Object.getOwnPropertyDescriptor(x, k) : undefined;
    return d && Object.prototype.hasOwnProperty.call(d, 'value') ? d.value : undefined;
  }
  catch { return undefined; }
}
function keys(x) { try { return x && typeof x === 'object' ? Object.keys(x) : []; } catch { return []; } }
function number(x, fallback) {
  const n = typeof x === 'number' || typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
function textKey(k) { return typeof k === 'string' && /^[a-z0-9_.]{1,30}$/.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k); }
export function cleanLayout(x) {
  const out = emptyLayout(), pos = own(x, 'pos'), text = own(x, 'text'), hidden = own(x, 'hidden');
  for (const b of LAY_BLOCKS) {
    const p = own(pos, b);
    const v = { x: Math.round(Math.min(1200, Math.max(-1200, number(own(p, 'x'), 0)))) || 0,
      y: Math.round(Math.min(1200, Math.max(-1200, number(own(p, 'y'), 0)))) || 0,
      s: Math.round(Math.min(3, Math.max(0.3, number(own(p, 's'), 1))) * 100) / 100 };
    if (v.x || v.y || v.s !== 1) out.pos[b] = v;
  }
  let count = 0;
  for (const k of keys(text).sort()) {
    const v = own(text, k);
    if (!textKey(k) || typeof v !== 'string') continue;
    out.text[k] = v.replace(/\r\n|[\r\n]/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 300);
    if (++count === 80) break;
  }
  const selected = new Set();
  // Enumerate own indexes so sparse arrays cannot pick up inherited values.
  for (const k of keys(hidden)) if (/^(0|[1-9][0-9]*)$/.test(k)) {
    const b = own(hidden, k);
    if (LAY_BLOCKS.includes(b)) selected.add(b);
  }
  out.hidden = LAY_BLOCKS.filter(b => selected.has(b));
  return out;
}
export function cleanLayouts(x) { return Object.fromEntries(LAY_TYPES.map(t => [t, cleanLayout(own(x, t))])); }
export function moveBlock(l, b, dx, dy) {
  const out = cleanLayout(l);
  if (LAY_BLOCKS.includes(b)) {
    const p = out.pos[b] || { x: 0, y: 0, s: 1 };
    out.pos[b] = { ...p, x: p.x + number(dx, 0), y: p.y + number(dy, 0) };
  }
  return cleanLayout(out);
}
export function sizeBlock(l, b, factor) {
  const out = cleanLayout(l);
  if (LAY_BLOCKS.includes(b)) {
    const p = out.pos[b] || { x: 0, y: 0, s: 1 };
    out.pos[b] = { ...p, s: p.s * number(factor, 1) };
  }
  return cleanLayout(out);
}
export function toggleBlock(l, b) {
  const out = cleanLayout(l);
  if (LAY_BLOCKS.includes(b)) out.hidden = out.hidden.includes(b) ? out.hidden.filter(k => k !== b) : [...out.hidden, b];
  return cleanLayout(out);
}
export function setText(l, key, value, original) {
  const out = cleanLayout(l);
  if (textKey(key)) {
    if (value === original) delete out.text[key];
    else out.text[key] = value;
  }
  return cleanLayout(out);
}
export class Undo {
  #stack = [];
  #max;
  constructor(max = 60) { this.#max = Math.max(0, Math.floor(number(max, 60))); }
  push(layout) {
    const copy = cleanLayout(layout);
    if (!this.#max || JSON.stringify(copy) === JSON.stringify(this.#stack.at(-1))) return;
    this.#stack.push(copy);
    if (this.#stack.length > this.#max) this.#stack.shift();
  }
  pop() { return this.#stack.pop() || null; }
  get size() { return this.#stack.length; }
}
