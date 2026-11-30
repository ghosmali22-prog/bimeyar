// v5.1.3 page transitions: pure parts, fake data only (no browser needed).
// Run: node tests/motion.test.mjs
import { viewDir, pageFrames, PAGE } from '../js/motion.js';

let pass = 0, fail = 0;
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); };

/* direction follows the tab order and mirrors in RTL; unknown pages have no direction */
for (const rtl of [false, true]) {
  eq(viewDir('dash', 'motor', rtl), rtl ? -1 : 1, `forward direction, rtl=${rtl}`);
  eq(viewDir('payment', 'motor', rtl), rtl ? 1 : -1, `backward direction, rtl=${rtl}`);
  eq(viewDir('motor', 'motor', rtl), 0, `same view, rtl=${rtl}`);
  for (const unknown of ['files', 'exp', 'quotes', 'dues']) {
    eq(viewDir(unknown, 'motor', rtl), 0, `unknown origin ${unknown}, rtl=${rtl}`);
    eq(viewDir('motor', unknown, rtl), 0, `unknown destination ${unknown}, rtl=${rtl}`);
  }
  const order = ['motor', 'files', 'dash'];
  eq(viewDir('dash', 'motor', rtl, order), rtl ? 1 : -1, `custom order reverses direction, rtl=${rtl}`);
  eq(viewDir('motor', 'files', rtl, order), rtl ? -1 : 1, `custom order includes files, rtl=${rtl}`);
  eq(viewDir('payment', 'motor', rtl, order), 0, `custom order excludes payment, rtl=${rtl}`);
}
eq(viewDir('dash', 'motor'), 1, 'default direction is LTR');

/* reduced motion is only a fade; normal motion never shifts more than 8 px */
for (const dir of [-1, 0, 1]) {
  const reduced = pageFrames(dir, true);
  for (const phase of ['out', 'in']) {
    const animation = reduced[phase];
    eq(animation.frames.map(f => f.opacity), phase === 'out' ? [1, 0] : [0, 1], `reduced ${dir} ${phase}: fade endpoints`);
    eq(animation.ms, phase === 'out' ? PAGE.fadeOutMs : PAGE.fadeInMs, `reduced ${dir} ${phase}: fade duration`);
    for (const [i, frame] of animation.frames.entries()) {
      eq(Object.keys(frame), ['opacity'], `reduced ${dir} ${phase} frame ${i}: opacity only`);
    }
  }

  const normal = pageFrames(dir, false);
  eq(pageFrames(dir), normal, `${dir}: normal motion by default`);
  eq(normal.in.frames[0].transform, dir ? `translate3d(${dir * 8}px, 0, 0)` : 'translate3d(0, 8px, 0)', `${dir}: enters from the correct axis and side by 8 px`);
  eq(normal.in.frames[0].opacity, 0, `${dir}: enters from transparent`);
  eq(normal.in.frames.at(-1), { opacity: 1, transform: 'translate3d(0, 0, 0)' }, `${dir}: enters fully visible at zero translation`);
  eq(normal.out.frames.at(-1).opacity, 0, `${dir}: exits transparent`);
  eq(normal.out.ms, 90, `${dir}: exit takes 90 ms`);
  eq(normal.in.ms, 210, `${dir}: entry takes 210 ms`);
  eq(normal.in.ms >= 150 && normal.in.ms <= 230, true, `${dir}: entry stays within 150-230 ms`);
  for (const phase of ['out', 'in']) {
    for (const [i, frame] of normal[phase].frames.entries()) {
      eq(Object.keys(frame).every(k => k === 'opacity' || k === 'transform'), true, `${dir} ${phase} frame ${i}: no layout properties`);
      const translation = /^translate3d\(([^)]+)\)$/.exec(frame.transform);
      const axes = translation ? translation[1].split(',').map(s => s.trim()) : [];
      eq(axes.length === 3 && axes.every(s => /^(?:0|[+-]?\d+(?:\.\d+)?px)$/.test(s) && Math.abs(parseFloat(s)) <= 8), true, `${dir} ${phase} frame ${i}: every translation is at most 8 px`);
    }
  }
}

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} motion tests passed.`);
process.exit(fail ? 1 : 0);
