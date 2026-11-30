// v5.0 liquid glass renderer and sliding tabs: the pure parts (no browser needed).
// Run: node tests/glass.test.mjs
import { pickRects, effectiveBezel, MAX_RECTS, canvasBox, rectOnCanvas } from '../js/glass.js';
import { springStep, stretchOf, nearest } from '../js/tabslide.js';
import * as A from '../js/appearance.js';

let pass = 0, fail = 0;
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); };

/* glass rects: at most 16, by priority, drawn topmost-first (later DOM elements first) */
const items = Array.from({ length: 30 }, (_, i) => ({ el: 'e' + i, pri: i % 3 === 0 ? 1 : 5 }));
const got = pickRects(items);
eq(got.length, MAX_RECTS, 'at most 16 glass shapes');
eq(got.filter(x => x.pri === 1).length, 10, 'all priority-1 surfaces are kept');
eq(got.map(x => x.i), [...got.map(x => x.i)].sort((a, b) => b - a), 'later DOM elements first (topmost first)');
eq(pickRects([{ el: 'bar', pri: 1 }, { el: 'lens', pri: 1 }]).map(x => x.el), ['lens', 'bar'], 'a lens inside the bar is drawn above the bar');

/* the bezel never exceeds the corner radius or 70 % of the half height (keeps shapes round) */
eq(effectiveBezel(32, 36, 200, 100), 32, 'big card: the chosen bezel');
eq(effectiveBezel(32, 20, 200, 100), 20, 'never wider than the corner radius');
eq(Math.round(effectiveBezel(32, 22, 100, 22) * 10) / 10, 15.4, 'a pill: 70 % of its half height');
eq(effectiveBezel(32, 0, 10, 1), 2, 'minimum 2 px');

/* v5.1.2: canvases are sized from their own box (no scrollbar), rects are relative to that box */
{
  // measured live: innerWidth 581, canvas (clientWidth) 566 -> a 15 px scrollbar
  const box = canvasBox({ left: 0, top: 0, width: 566, height: 800 }, 566, 800);
  eq(box, { x: 0, y: 0, w: 566, h: 800 }, 'box = the canvas rect, not innerWidth');
  const W = 566 * 2, H = 800 * 2, btn = { left: 500, top: 12, width: 44, height: 44 };
  eq(rectOnCanvas(btn, box, W, H), [1000, 24, 88, 88], 'a top-bar button maps 1:1 (dpr 2), no squeeze, no shift');
  eq(canvasBox({ left: 0, top: 0, width: 0, height: 0 }, 566, 700), { x: 0, y: 0, w: 566, h: 700 }, 'empty rect -> documentElement.clientWidth / clientHeight');
  eq(canvasBox(null, 0, 0), { x: 0, y: 0, w: 1, h: 1 }, 'never zero');
  eq(rectOnCanvas({ left: 30, top: 70, width: 10, height: 10 }, { x: 10, y: 20, w: 100, h: 100 }, 200, 200), [40, 100, 20, 20], 'offset canvas box');
  const { readFileSync } = await import('node:fs'); const src = readFileSync(new URL('../js/glass.js', import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  eq(/innerWidth|innerHeight/.test(src), false, 'glass.js never sizes from innerWidth / innerHeight');
  eq(/new ResizeObserver[\s\S]{0,80}observe\(document\.documentElement\)/.test(src), true, 'redraws when the scrollbar appears / disappears');
}

/* spring: reaches the target, overshoots a little (iOS feel), stretch grows with speed */
let x = 0, v = 0, peak = 0;
for (let i = 0; i < 120; i++) { [x, v] = springStep(x, v, 100, 1 / 60); peak = Math.max(peak, x); }
eq(Math.abs(x - 100) < 0.5, true, 'spring settles on the target in 2 s');
eq(peak > 100 && peak < 115, true, 'small overshoot');
eq(stretchOf(0), { sx: 1, sy: 1 }, 'no stretch at rest');
eq(stretchOf(5000).sx > 1.2 && stretchOf(5000).sy < 0.9, true, 'stretched along, squashed across when fast');
eq(stretchOf(-800).sx, stretchOf(800).sx, 'same stretch in both directions');
eq(nearest([20, 80, 140], 100), 1, 'snaps to the nearest tab');

/* appearance: wallpapers exist for both schemes, defaults = approved iOS 26 preset */
for (const id of A.WALL_IDS) eq(!!(A.WALLS[id].dark && A.WALLS[id].light), true, `wallpaper ${id} has a dark and a light version`);
eq(A.PREF_LISTS.wall.filter(w => w && w !== 'photo'), [...A.WALL_IDS, ...A.PHOTO_WALLS], 'settings list = generated + photo wallpapers');
eq(A.GLASS_DEFAULTS, { refr: 60, bezel: 32, ca: 30, blur: 5, tintA: 5, spec: 80, shadow: 55, thick: 85, corner: 36 }, 'approved "iOS 26" glass values');
eq(['lime', 'blue', 'gold', 'graphite'].map(th => A.wallOf({ theme: th })), ['moss-layers', 'sky', 'meadow', 'glow-forest'], 'default photo wallpaper per theme');
eq(A.PHOTO_WALLS.map(A.photoSrc).concat(A.PHOTO_WALLS.map(A.photoThumb)).every(p => /^assets\/wallpapers\/[a-z-]+(-thumb)?\.webp$/.test(p)), true, 'photo paths');
{ const { readFileSync, existsSync } = await import('node:fs'); const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const id of A.PHOTO_WALLS) { eq(existsSync(new URL('../' + A.photoSrc(id), import.meta.url)) && existsSync(new URL('../' + A.photoThumb(id), import.meta.url)), true, `${id}: photo + thumb exist`); }
  eq(A.PHOTO_WALLS.every(id => sw.includes(`'${id}'`)), true, 'photo wallpapers are in the service-worker shell list'); }
/* readability veil: bright photos get a stronger dark veil (dark scheme); dark photos a stronger light veil (light scheme) */
eq(A.veilFor(.9, 'dark').alpha > A.veilFor(.2, 'dark').alpha, true, 'dark scheme: brighter photo -> darker veil');
eq(A.veilFor(.2, 'light').alpha > A.veilFor(.9, 'light').alpha, true, 'light scheme: darker photo -> lighter veil');
eq([A.veilFor(1, 'dark').alpha <= .7, A.veilFor(0, 'dark').alpha >= .1, A.veilFor(0, 'light').alpha <= .55], [true, true, true], 'veil stays soft (never hides the photo)');
eq(A.veilFor(.45, 'dark').alpha >= .5, true, 'a bright photo (white tiles) gets a clear dark veil in dark mode');
eq([A.veilFor(.5, 'dark').color, A.veilFor(.5, 'light').color], ['0,0,0', '255,255,255'], 'dark veil in dark, light veil in light');
eq(A.wallOf({ theme: 'gold', wall: 'aurora' }), 'aurora', 'a chosen wallpaper wins');
eq(A.cleanPrefs({ bezel: 999, corner: 'x', wall: '../bad' }).bezel, 60, 'glass values are clamped');
eq(A.cleanPrefs({ wall: '../bad' }).wall, '', 'unknown wallpaper -> from the theme');
for (const k of A.PREF_LISTS.theme) eq(!!A.THEMES[k] && !!A.PAGE_BG.dark[k] && !!A.PAGE_BG.light[k], true, `theme ${k} complete`);

/* v5.1.3: reduced-motion easing, resize retargeting, and glass presets */
{
  const { motionFor, resizeInstant, easeOut, EASE_MS } = await import('../js/tabslide.js');
  eq(motionFor({ instant: true }), 'snap', 'explicit instant move snaps');
  eq(motionFor({ shown: false }), 'snap', 'first appearance snaps');
  eq(motionFor({ reduced: true }), 'ease', 'reduced motion eases');
  eq(motionFor(), 'spring', 'default motion is a spring');
  eq(motionFor({ reduced: true, instant: true }), 'snap', 'instant wins over reduced motion');
  eq(resizeInstant(true), false, 'resize while moving never snaps');
  eq(resizeInstant(false), true, 'resize at rest is instant');
  eq(easeOut(0), 0, 'ease starts at zero');
  eq(easeOut(1), 1, 'ease ends at one');
  eq(easeOut(-0.5), 0, 'ease clamps below zero');
  eq(easeOut(1.5), 1, 'ease clamps above one');
  for (let i = 1; i <= 10; i++) {
    eq(easeOut(i / 10) > easeOut((i - 1) / 10), true, `ease increases from ${(i - 1) / 10} to ${i / 10}`);
  }
  eq(easeOut(0.5) > 0.5, true, 'ease-out advances more than halfway at midpoint');
  eq(EASE_MS, 150, 'reduced-motion ease takes 150 ms');
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../js/tabslide.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
  eq(/new\s+ResizeObserver\s*\(\s*\(\s*\)\s*=>\s*sync\s*\(\s*true\s*\)\s*\)/.test(src), false, 'ResizeObserver never unconditionally calls sync(true)');

  const ids = Object.keys(A.GLASS_PRESETS);
  eq([...ids].sort(), ['clear', 'frosted', 'ios', 'strong'], 'four named glass presets');
  for (const [id, preset] of Object.entries(A.GLASS_PRESETS)) {
    eq(Object.hasOwn(preset, 'corner'), false, `${id}: leaves corner radius alone`);
    eq(A.PREF_LISTS.gtint.includes(preset.gtint), true, `${id}: tint is whitelisted`);
    for (const [key, value] of Object.entries(preset)) {
      if (key === 'gtint') continue;
      const range = A.PREF_NUMS[key];
      eq(!!range && Number.isInteger(value) && value >= range[0] && value <= range[1], true, `${id}.${key}: integer inside preference limits`);
    }
  }
  const { corner, ...glassDefaults } = A.GLASS_DEFAULTS;
  const { gtint, ...iosValues } = A.GLASS_PRESETS.ios;
  const sortedEntries = obj => Object.entries(obj).sort(([a], [b]) => a.localeCompare(b));
  eq(sortedEntries(iosValues), sortedEntries(glassDefaults), 'iOS numeric values equal glass defaults without corner');
  eq(gtint, A.DEFAULTS.gtint, 'iOS tint equals the default tint');
  eq(A.glassPresetOf({ ...A.DEFAULTS }), 'ios', 'default preferences match iOS');
  eq(A.glassPresetOf({ ...A.DEFAULTS, ...A.GLASS_PRESETS.frosted }), 'frosted', 'frosted preferences match frosted');
  eq(A.glassPresetOf({ ...A.DEFAULTS, refr: 61 }), '', 'one changed value becomes custom');
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      eq(JSON.stringify(sortedEntries(A.GLASS_PRESETS[ids[i]])) === JSON.stringify(sortedEntries(A.GLASS_PRESETS[ids[j]])), false, `${ids[i]} and ${ids[j]} are distinct`);
    }
  }
  const cleaned = A.cleanPrefs({ ...A.GLASS_PRESETS.strong });
  for (const [key, value] of Object.entries(A.GLASS_PRESETS.strong)) {
    eq(cleaned[key], value, `strong.${key}: survives preference cleaning and whitelist rules`);
  }
}

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} glass tests passed.`);
process.exit(fail ? 1 : 0);
