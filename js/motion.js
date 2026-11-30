// v5.1.3 page transitions (pure parts, tested in tests/motion.test.mjs). The old page fades out quickly, the new one
// fades / slides in by 8 px from the side of the tab that was chosen (mirrored in RTL). Only #view is animated
// (one element: no work per row on long lists), with transform + opacity only (no layout shift).
// Reduced motion: a plain fade.

/** Tab order of the pages (phone tab bar first, then the section tabs). Other pages have no direction. */
export const VIEW_ORDER = ['dash', 'customers', 'motor', 'nonmotor', 'prb', 'inv', 'payment'];

/** 1 = the new page is to the right (comes in from the right), -1 = to the left, 0 = unknown / same. RTL mirrored. */
export function viewDir(from, to, rtl = false, order = VIEW_ORDER) {
  const a = order.indexOf(from), b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return 0;
  return (b > a ? 1 : -1) * (rtl ? -1 : 1);
}

export const PAGE = { outMs: 90, inMs: 210, shift: 8, fadeOutMs: 80, fadeInMs: 150 };
const EASE_IN = 'cubic-bezier(.4, 0, 1, 1)', EASE_OUT = 'cubic-bezier(.2, .8, .2, 1)';

/** Web Animations keyframes for the old page (out) and the new one (in). dir from viewDir(). */
export function pageFrames(dir, reduced = false) {
  if (reduced) return {
    out: { frames: [{ opacity: 1 }, { opacity: 0 }], ms: PAGE.fadeOutMs, easing: 'linear' },
    in: { frames: [{ opacity: 0 }, { opacity: 1 }], ms: PAGE.fadeInMs, easing: 'linear' },
  };
  const s = PAGE.shift, d = Math.sign(dir);
  const from = d ? `translate3d(${d * s}px, 0, 0)` : `translate3d(0, ${s}px, 0)`;
  const to = d ? `translate3d(${-d * s / 2}px, 0, 0)` : 'translate3d(0, 0, 0)';
  return {
    out: { frames: [{ opacity: 1, transform: 'translate3d(0, 0, 0)' }, { opacity: 0, transform: to }], ms: PAGE.outMs, easing: EASE_IN },
    in: { frames: [{ opacity: 0, transform: from }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }], ms: PAGE.inMs, easing: EASE_OUT },
  };
}
