// Layout editor of the bill (move / resize / hide / edit wording / undo / reset). Positions are A4 px (794x1123 sheet),
// independent of the zoom. The last edit of a bill type becomes that person's default for the next bill of the type.
import { cleanLayout, emptyLayout, moveBlock, sizeBlock, toggleBlock, setText, Undo, LAY_TYPES } from './billlayout.js';
import { PAGE } from './billpaper.js';

let x = null, E = null;
const $ = s => document.querySelector(s);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const host = () => $('#blHost');
const lay = () => E.layouts[E.type];

/** Person's defaults from the backend; a failed load never overwrites them. */
export async function loadLayouts() {
  await queue;                                            // the last edit of the bill just closed is saved first
  try { return { layouts: (await x.store().billLayoutGet()).layouts, ok: true }; } catch { return { layouts: null, ok: false }; }
}
/** Starts the editor for one bill. own = the layouts saved inside that bill (an old bill keeps its look). */
export function startEditor({ layouts, ok }, own, onChange) {
  E = { mode: '', sel: '', type: 'full', ok, onChange, layouts: {}, undo: {}, timer: 0, dirty: new Set(), drag: null, txt: null, store: x.store() };
  for (const k of LAY_TYPES) { E.layouts[k] = cleanLayout(own?.[k] || layouts?.[k] || emptyLayout()); E.undo[k] = new Undo(); }
  return E.layouts;
}
export function stopEditor() { if (E) { flush(); E = null; } }
export const layoutOf = type => E ? E.layouts[type] : emptyLayout();
export const allLayouts = () => E ? JSON.parse(JSON.stringify(E.layouts)) : null;

function put(next, remember = true) {
  if (same(next, lay())) return;
  if (remember) E.undo[E.type].push(lay());
  E.layouts[E.type] = next;
  touched();
}
function touched() {
  E.dirty.add(E.type);
  clearTimeout(E.timer); E.timer = setTimeout(flush, 1500);
  bar();
}
/** Saves the edited types as the defaults of the person (also when the bill is closed). */
async function flush() {
  const st = E; if (!st) return;
  clearTimeout(st.timer);
  if (!st.ok) { st.dirty.clear(); return; }
  const todo = [...st.dirty]; st.dirty.clear();
  // one save after the other (also across bills), so an older layout never lands after a newer one
  for (const k of todo) queue = queue.then(async () => {
    if (x.store() !== st.store) return;                   // signed out meanwhile
    try { await st.store.billLayoutSave(k, st.layouts[k]); if (E === st) note('ble.saved'); }
    catch {
      st.dirty.add(k);                                    // tried again with the next edit or when the bill is closed
      if (x.store() !== st.store) return;
      x.toast(x.t('ble.saveErr'), 'err'); if (E === st) note('ble.saveErr');
    }
  });
  await queue;
}
let queue = Promise.resolve();
const note = k => { const n = $('#beNote'); if (n) n.textContent = x.t(k); };

/* ---------- toolbar ---------- */
const b = (act, label, html, on) => `<button type="button" data-act="${act}" class="${on ? 'on' : ''}" aria-pressed="${!!on}" title="${x.t(label)}" aria-label="${x.t(label)}">${html}</button>`;
function barHtml() {
  const t = x.t, m = E.mode, gone = E.sel && lay().hidden.includes(E.sel);
  return `<div class="be-row"><div class="seg">${b('be-move', 'ble.move', `<b aria-hidden="true">✥</b><span>${t('ble.move')}</span>`, m === 'move')}${b('be-text', 'ble.text', `${x.icon('edit', 16)}<span>${t('ble.text')}</span>`, m === 'text')}</div>
    ${m ? `<div class="seg">${m === 'move' ? `${b('be-dn', 'ble.smaller', 'A−')}${b('be-up', 'ble.bigger', 'A+')}${b('be-hide', 'ble.hide', `<span>${t('ble.hide')}</span>`, gone)}` : ''}${b('be-undo', 'ble.undo', `<span>${t('ble.undo')}</span>`)}${b('be-reset', 'ble.reset', `<span>${t('ble.reset')}</span>`)}</div>` : ''}</div>
    ${m ? `<p class="be-help">${m === 'move' && E.sel ? `<b>${t('ble.sel')}: ${t('ble.b.' + E.sel)}</b> · ` : ''}${t(m === 'move' ? 'ble.helpMove' : 'ble.helpText')}</p><p class="be-help" id="beNote" role="status">${E.ok ? '' : t('ble.loadErr')}</p>` : ''}`;
}
export const editorBar = () => `<div class="be-bar" id="beBar">${E ? barHtml() : ''}</div>`;
function bar() {
  const el = $('#beBar'); if (!el || !E) return;
  const n = $('#beNote')?.textContent;
  el.innerHTML = barHtml();
  if (n && $('#beNote')) $('#beNote').textContent = n;
  const u = el.querySelector('[data-act="be-undo"]'); if (u) u.disabled = !E.undo[E.type].size;
  for (const a of ['be-dn', 'be-up', 'be-hide']) { const k = el.querySelector(`[data-act="${a}"]`); if (k) k.disabled = !E.sel; }
}
/** After every rendering of the sheets: the editing marks belong to the new elements. */
export function markEditor(type) {
  const h = host(); if (!h || !E) return;
  if (type !== E.type) { E.type = type; E.sel = ''; }
  if (E.sel && !h.querySelector(`[data-b="${E.sel}"]`)) E.sel = '';
  h.classList.toggle('be-mv', E.mode === 'move'); h.classList.toggle('be-tx', E.mode === 'text');
  h.querySelectorAll('[data-b]').forEach(el => el.classList.toggle('be-sel', E.mode === 'move' && el.dataset.b === E.sel));
  h.querySelectorAll('[data-t]').forEach(el => {
    if (E.mode === 'text') { el.setAttribute('contenteditable', 'plaintext-only'); if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true'; el.spellcheck = false; } else el.removeAttribute('contenteditable');
  });
  bar();
}
const select = k => { E.sel = k; markEditor(E.type); };
const redraw = () => E.onChange();

/* ---------- moving ---------- */
const scaleOf = el => (el.closest('.bill-sheet').getBoundingClientRect().width / PAGE.w) || 1;
function paint(k) {
  const p = lay().pos[k] || { x: 0, y: 0, s: 1 };
  host().querySelectorAll(`[data-b="${k}"]`).forEach(el => { el.style.translate = p.x || p.y ? `${p.x}px ${p.y}px` : ''; el.style.scale = p.s !== 1 ? p.s : ''; el.style.transformOrigin = p.s !== 1 ? 'top left' : ''; });
}
function down(e) {
  if (!E || E.mode !== 'move' || e.button > 0) return;
  const el = e.target.closest?.('#blHost [data-b]');
  if (!el) { if (e.target.closest?.('#blHost') && E.sel) select(''); return; }
  e.preventDefault();
  document.activeElement?.blur?.();
  select(el.dataset.b);
  E.drag = { id: e.pointerId, k: el.dataset.b, x: e.clientX, y: e.clientY, from: lay(), sc: scaleOf(el), el, moved: false };
  try { el.setPointerCapture(e.pointerId); } catch { }
}
function move(e) {
  const d = E?.drag; if (!d || d.id !== e.pointerId) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (!d.moved && Math.hypot(dx, dy) < 4) return;       // a tap only selects
  d.moved = true;
  E.layouts[E.type] = moveBlock(d.from, d.k, dx / d.sc, dy / d.sc);
  paint(d.k);
}
function up(e) {
  const d = E?.drag; if (!d || d.id !== e.pointerId) return;
  E.drag = null;
  if (e.type === 'pointercancel') { E.layouts[E.type] = d.from; paint(d.k); return; }
  if (d.moved && !same(d.from, lay())) { E.undo[E.type].push(d.from); touched(); }
}
function key(e) {
  if (!E || !host()) return;
  if (E.mode === 'text' && e.target.closest?.('#blHost [data-t]') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); return; }
  if (E.mode !== 'move' || !E.sel || E.drag || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  const m = e.shiftKey ? 10 : 1;
  put(moveBlock(lay(), E.sel, d[0] * m, d[1] * m)); paint(E.sel);
}

/* ---------- wording ---------- */
const txtEl = e => E?.mode === 'text' ? e.target.closest?.('#blHost [data-t]') : null;
function focusin(e) { const el = txtEl(e); if (el) E.txt = { k: el.dataset.t, from: lay(), type: E.type }; }
function input(e) {
  const el = txtEl(e); if (!el) return;
  const first = E.txt && E.txt.k === el.dataset.t && same(E.txt.from, lay());
  const next = setText(lay(), el.dataset.t, el.textContent, el.dataset.o);
  if (same(next, lay())) return;
  put(next, first);                                        // one undo step per visit to a text
}
function focusout(e) {
  if (!txtEl(e)) return;
  E.txt = null;
  // another wording may have the focus next: redraw only when the writing is over
  setTimeout(() => { if (E && !E.txt) redraw(); }, 0);
}
function paste(e) {
  if (!txtEl(e)) return;
  e.preventDefault();
  const s = (e.clipboardData?.getData('text/plain') || '').replace(/\s+/g, ' ');
  document.execCommand('insertText', false, s);
}

const setMode = m => { E.mode = E.mode === m ? '' : m; E.sel = ''; E.txt = null; redraw(); };
const ACTS = {
  'be-move'() { setMode('move'); },
  'be-text'() { setMode('text'); },
  'be-up'() { if (!E.sel) return x.toast(x.t('ble.none')); put(sizeBlock(lay(), E.sel, 1.08)); paint(E.sel); },
  'be-dn'() { if (!E.sel) return x.toast(x.t('ble.none')); put(sizeBlock(lay(), E.sel, 1 / 1.08)); paint(E.sel); },
  'be-hide'() { if (!E.sel) return x.toast(x.t('ble.none')); put(toggleBlock(lay(), E.sel)); redraw(); },
  'be-undo'() { const u = E.undo[E.type].pop(); if (!u) return; E.layouts[E.type] = u; touched(); redraw(); },
  'be-reset'() { put(emptyLayout()); E.sel = ''; redraw(); },   // Undo brings it back, so no question is needed
};
export function initEditor(ctx) {
  x = ctx;
  for (const [n, f] of [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['keydown', key], ['focusin', focusin], ['focusout', focusout], ['input', input], ['paste', paste]]) document.addEventListener(n, f, n === 'pointerdown' ? { passive: false } : undefined);
  return ACTS;
}
