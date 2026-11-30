// v5.0 (1.3b) Sliding selection on the tab bars: desktop section tabs, phone section pills, phone floating tab bar.
// - One accent pill per bar slides to the chosen tab with a real spring (sub-stepped simulation of position and
//   width) and stretches / squashes with its speed; it never jumps.
// - Mouse hover: a soft highlight slides under the hovered tab.
// - Press and drag across the bar: a liquid-glass lens ([data-glass], drawn by js/glass.js on top of the bar) follows
//   the pointer, clamped inside the bar; on release it snaps to the nearest tab and opens it. A tap selects directly.
// - Keyboard: ← / → move the selection. Reduced motion: a 150 ms ease instead of the spring (never a jump).
// Purely visual: the tabs keep their own data-act / click handling.
import { invalidate } from './glass.js';

/** Pure spring step (semi-implicit Euler, sub-stepped). Returns [x, v]. */
export function springStep(x, v, target, dt, { k = 520, c = 34, sub = 4 } = {}) {
  const h = dt / sub;
  for (let i = 0; i < sub; i++) { v += (k * (target - x) - c * v) * h; x += v * h; }
  return [x, v];
}
/** Pure: stretch along the motion and squash across it, from the speed in px/s. */
export function stretchOf(v) { const s = Math.min(1, Math.abs(v) / 2400); return { sx: 1 + s * 0.22, sy: 1 - s * 0.12 }; }
/**
 * Pure (v5.1.3): how the pill reaches a new target. 'snap' only for an explicit instant move or its first appearance;
 * reduced motion gets a short ease (EASE_MS), never a jump; otherwise the spring.
 */
export function motionFor({ instant = false, shown = true, reduced = false } = {}) {
  if (instant || !shown) return 'snap';
  return reduced ? 'ease' : 'spring';
}
/** Pure (v5.1.3): what a ResizeObserver call may do. While the pill is moving it only retargets (never snaps). */
export const resizeInstant = moving => !moving;
export const EASE_MS = 150;
/** Pure: ease-out cubic, t 0..1 (clamped). */
export function easeOut(t) { const p = Math.min(1, Math.max(0, t)); return 1 - (1 - p) ** 3; }
/** Pure: the index of the item whose centre is nearest to x. centres = [number]. */
export function nearest(centres, x) { let b = 0, d = Infinity; centres.forEach((c, i) => { const e = Math.abs(c - x); if (e < d) { d = e; b = i; } }); return b; }

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const bars = [];

export function attachSlider(bar, selector) {
  bar.classList.add('ts');
  const ind = document.createElement('i'); ind.className = 'ts-ind'; ind.setAttribute('aria-hidden', 'true');
  const hl = document.createElement('i'); hl.className = 'ts-hl'; hl.setAttribute('aria-hidden', 'true');
  bar.prepend(hl); bar.prepend(ind);
  const S = { x: 0, v: 0, w: 0, vw: 0, tx: 0, tw: 0, on: -1, raf: 0, last: 0, ease: null, shown: false, drag: null, lens: null, swallow: false };
  const items = () => [...bar.querySelectorAll(selector)].filter(b => b.offsetParent !== null);
  const geom = el => ({ x: el.offsetLeft, w: el.offsetWidth, y: el.offsetTop, h: el.offsetHeight });

  function paint() {
    const { sx, sy } = stretchOf(S.v);
    ind.style.width = `${Math.max(0, S.w)}px`;
    ind.style.transform = `translateX(${S.x}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
  }
  function tick(now) {
    S.raf = 0;
    if (S.ease) {   // reduced motion: a short ease from where the pill is to the target
      const e = easeOut((now - S.ease.t0) / EASE_MS);
      S.x = S.ease.x0 + (S.tx - S.ease.x0) * e; S.w = S.ease.w0 + (S.tw - S.ease.w0) * e; paint();
      if (e < 1) S.raf = requestAnimationFrame(tick); else { S.ease = null; S.x = S.tx; S.w = S.tw; paint(); }
      return;
    }
    const dt = Math.min(0.05, (now - (S.last || now)) / 1000 || 1 / 60); S.last = now;
    [S.x, S.v] = springStep(S.x, S.v, S.tx, dt);
    [S.w, S.vw] = springStep(S.w, S.vw, S.tw, dt);
    paint();
    if (Math.abs(S.x - S.tx) > 0.3 || Math.abs(S.v) > 2 || Math.abs(S.w - S.tw) > 0.3 || Math.abs(S.vw) > 2) S.raf = requestAnimationFrame(tick);
    else { S.x = S.tx; S.w = S.tw; S.v = S.vw = 0; S.last = 0; paint(); }
  }
  function moveTo(el, instant = false) {
    const g = geom(el);
    S.tx = g.x; S.tw = g.w;
    ind.style.top = `${g.y}px`; ind.style.height = `${g.h}px`;
    const mode = motionFor({ instant, shown: S.shown, reduced: reduced() });
    if (mode === 'snap') {
      if (S.raf) cancelAnimationFrame(S.raf);
      S.raf = 0; S.ease = null; S.last = 0; S.x = S.tx; S.w = S.tw; S.v = S.vw = 0; paint();
    } else if (mode === 'ease') {
      S.ease = { x0: S.x, w0: S.w, t0: performance.now() }; S.v = S.vw = 0;
      if (!S.raf) S.raf = requestAnimationFrame(tick);
    } else {
      S.ease = null;
      if (!S.raf) { S.last = 0; S.raf = requestAnimationFrame(tick); }
    }
    S.shown = true; ind.classList.add('show');
  }
  function sync(instant = false) {
    const list = items(), i = list.findIndex(b => b.classList.contains('on'));
    S.on = i;
    if (i < 0) { ind.classList.remove('show'); S.shown = false; return; }
    moveTo(list[i], instant);
  }
  const lx = e => e.clientX - bar.getBoundingClientRect().left + bar.scrollLeft;
  const centres = list => list.map(b => b.offsetLeft + b.offsetWidth / 2);

  bar.addEventListener('pointermove', e => {
    if (S.drag) {
      const dx = lx(e) - S.drag.x;
      if (!S.lens && Math.abs(dx) > 6) {   // the lens exists only while dragging
        S.lens = document.createElement('i'); S.lens.className = 'ts-lens'; S.lens.dataset.glass = '1'; S.lens.setAttribute('aria-hidden', 'true');
        const g = geom(S.drag.from); S.lens.style.top = `${g.y - 2}px`; S.lens.style.height = `${g.h + 4}px`;   // as in the glass lab
        bar.append(S.lens); ind.classList.add('drag'); bar.classList.add('dragging'); hl.classList.remove('show');
      }
      if (S.lens) {
        const w = S.drag.from.offsetWidth * 1.12, max = bar.scrollWidth - w, x = Math.max(0, Math.min(max, lx(e) - w / 2));
        S.lens.style.width = `${w}px`; S.lens.style.transform = `translateX(${x}px)`; S.drag.lx = x + w / 2;
        invalidate(150);
      }
      return;
    }
    if (e.pointerType !== 'mouse') return;
    const list = items(), b = e.target.closest?.(selector);
    if (!b || !list.includes(b) || list.indexOf(b) === S.on) { hl.classList.remove('show'); return; }
    const g = geom(b); hl.style.top = `${g.y}px`; hl.style.height = `${g.h}px`; hl.style.width = `${g.w}px`; hl.style.transform = `translateX(${g.x}px)`;
    hl.classList.add('show');
  });
  bar.addEventListener('pointerleave', () => hl.classList.remove('show'));
  bar.addEventListener('pointerdown', e => {
    const b = e.target.closest?.(selector); if (!b || e.button > 0) return;
    const list = items();
    S.drag = { x: lx(e), from: list[S.on] || b, lx: null, id: e.pointerId };
  });
  const end = e => {
    const d = S.drag; S.drag = null; if (!d) return;
    if (!S.lens) return;   // a plain tap: the normal click opens the tab
    S.lens.remove(); S.lens = null; ind.classList.remove('drag'); bar.classList.remove('dragging'); invalidate(300);
    const list = items(), k = nearest(centres(list), d.lx ?? lx(e));
    S.swallow = true;   // the click that follows the drag must not open the tab under the pointer-down
    setTimeout(() => { S.swallow = false; if (e.type !== 'pointercancel') list[k]?.click(); }, 0);
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  // while dragging, the pointer is captured by the bar (move outside it keeps working)
  bar.addEventListener('pointermove', e => { if (S.drag && S.lens && !bar.hasPointerCapture?.(e.pointerId)) try { bar.setPointerCapture(e.pointerId); } catch { } });
  bar.addEventListener('click', e => { if (S.swallow) { e.stopPropagation(); e.preventDefault(); } }, true);
  bar.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const list = items(); if (!list.length) return;
    const ltr = getComputedStyle(bar).direction !== 'rtl';
    const cur = Math.max(0, list.indexOf(document.activeElement) >= 0 ? list.indexOf(document.activeElement) : S.on);
    const k = Math.max(0, Math.min(list.length - 1, cur + ((e.key === 'ArrowRight') === ltr ? 1 : -1)));
    e.preventDefault(); list[k].focus(); list[k].click();
  });
  // v5.1.3: the bar resizes right after a tab click (the bold label changes the width of the auto-width #nav, the
  // page scrollbar can toggle after the new view renders). That used to call sync(true) and snap the moving pill:
  // now a resize while the pill moves only retargets it; a resize at rest (window resize) still places it at once.
  new ResizeObserver(() => sync(resizeInstant(!!S.raf))).observe(bar);
  const api = { bar, sync };
  bars.push(api);
  sync(true);
  return api;
}
/** Call after the selected tab changed (the bars read the `.on` class of their items). */
export function syncSliders() { for (const b of bars) b.sync(); }
