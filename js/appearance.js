// v5.0 Appearance (purely visual; never customer data).
// - Display settings per signed-in person: theme preset (Black & Lime default, White & Blue, RICH Gold, Graphite),
//   Light / Dark / Auto, accent colour, text size, spacing, liquid glass values, glass quality, wallpaper.
//   Saved on the backend (prefsSave) and cached in localStorage so the next start paints them before the first
//   frame (the inline script in index.html reads `by_look`).
// - Colour + icon of each vehicle card: chosen (vehicle fields `vcolor` / `vtype`) or automatic and distinct.
// - Built-in wallpapers, generated on a canvas (no image files), used by js/glass.js and by the Simple glass mode.
// Colours are tokens in css/app.css per html[data-theme] (dark / light), html[data-look] (theme) and html[data-acc].

/** Same lists as PREF_LISTS in backend/Code.gs; the first value is the default. Old keys stay for old saved settings. */
export const PREF_LISTS = {
  preset: ['violet', 'rich', 'ocean', 'emerald', 'rose'],        // v4.10, kept for compatibility (not used by v5)
  accent: ['', 'violet', 'blue', 'teal', 'green', 'gold', 'orange', 'rose', 'lime'],
  card: ['glass', 'tint', 'solid'],                             // v4.10, kept for compatibility (not used by v5)
  fs: ['m', 's', 'l', 'xl'],
  density: ['comfortable', 'compact'],
  theme: ['lime', 'blue', 'gold', 'graphite'],
  scheme: ['dark', 'light', 'auto'],
  wall: ['', 'neon', 'aurora', 'ocean', 'gold', 'white', 'graphite', 'photo', 'sky', 'meadow', 'moss-layers', 'moss-tiles', 'glow-forest'],
  gq: ['liquid', 'simple'],
  gtint: ['white', 'smoked', 'lime'],
};
/** Liquid glass values: [min, max, default] (same as PREF_NUMS in backend/Code.gs). Defaults = the approved "iOS 26" preset. */
export const PREF_NUMS = { refr: [0, 100, 60], bezel: [6, 60, 32], ca: [0, 100, 30], blur: [0, 40, 5], tintA: [0, 50, 5], spec: [0, 100, 80], shadow: [0, 100, 55], thick: [0, 100, 85], corner: [12, 60, 36] };
export const GLASS_KEYS = Object.keys(PREF_NUMS);

/** Same as prefsClean in backend/Code.gs. */
export function cleanPrefs(p = {}) {
  const out = {};
  for (const k of Object.keys(PREF_LISTS)) {
    const v = String(p?.[k] ?? '');
    out[k] = PREF_LISTS[k].includes(v) ? v : PREF_LISTS[k][0];
  }
  for (const [k, [min, max, def]] of Object.entries(PREF_NUMS)) {
    const raw = p?.[k];   // only numbers and numeric strings count; true / [] / '  ' fall back to the default
    const n = (typeof raw === 'number' || typeof raw === 'string') && String(raw).trim() !== '' ? Number(raw) : NaN;
    out[k] = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
  }
  return out;
}
/**
 * v5.1.2 accent migration. Each theme owns its accent ('' = "From the theme"). A v4 account may still carry a v4
 * accent (e.g. 'violet') that would sit on top of the Black + neon lime look. Settings saved by v5.1.2+ carry a marker;
 * settings without it are v4 ones: their accent is dropped ONCE and saved once, an accent picked after that is kept.
 * The backend keeps only whitelisted keys (prefsClean), so the marker uses the two v4-only keys v5 never reads:
 * preset 'rose' + card 'solid' together (no backend change needed; only v4.10 would show them after a rollback).
 */
export const V5_MARK = { preset: 'rose', card: 'solid' };
export const isV5Prefs = p => !!p && p.preset === V5_MARK.preset && p.card === V5_MARK.card;
/** Settings as v5 saves them: cleaned + the marker. */
export const markV5 = p => ({ ...cleanPrefs(p), ...V5_MARK });
/** { prefs, changed }: changed = true when old settings were migrated and should be saved once. */
export function migratePrefs(p) {
  const c = cleanPrefs(p);
  if (isV5Prefs(c)) return { prefs: c, changed: false };
  return { prefs: { ...c, accent: '', ...V5_MARK }, changed: true };
}
export const DEFAULTS = cleanPrefs({});
export const GLASS_DEFAULTS = Object.fromEntries(GLASS_KEYS.map(k => [k, PREF_NUMS[k][2]]));
/**
 * v5.1.3 one-tap glass presets (Settings → Liquid glass). Only the glass look; the corner radius is left as chosen.
 * ios = the approved "iOS 26" defaults. Every value is inside PREF_NUMS (tested).
 */
export const GLASS_PRESETS = {
  ios: { ...Object.fromEntries(GLASS_KEYS.filter(k => k !== 'corner').map(k => [k, GLASS_DEFAULTS[k]])), gtint: 'white' },
  clear: { refr: 78, bezel: 26, ca: 38, blur: 0, tintA: 0, spec: 92, shadow: 42, thick: 78, gtint: 'white' },
  frosted: { refr: 34, bezel: 22, ca: 10, blur: 20, tintA: 16, spec: 58, shadow: 48, thick: 60, gtint: 'white' },
  strong: { refr: 100, bezel: 46, ca: 62, blur: 3, tintA: 6, spec: 100, shadow: 72, thick: 100, gtint: 'white' },
};
/** The preset id whose values the settings have now ('' = custom). */
export function glassPresetOf(p) {
  const c = cleanPrefs(p);
  return Object.keys(GLASS_PRESETS).find(id => Object.entries(GLASS_PRESETS[id]).every(([k, v]) => c[k] === v)) || '';
}

/** Theme presets: accent, the scheme it was designed for, its wallpaper and the swatch shown in Settings. */
export const THEMES = {
  lime: { scheme: 'dark', wall: 'moss-layers', swatch: ['#C8F53C', '#050607'] },
  blue: { scheme: 'light', wall: 'sky', swatch: ['#2D6BFF', '#EEF2FA'] },
  gold: { scheme: 'dark', wall: 'meadow', swatch: ['#E2B54E', '#0B2418'] },
  graphite: { scheme: 'dark', wall: 'glow-forest', swatch: ['#E5E5EA', '#1C1C1E'] },
};
/** v5.1 built-in photo wallpapers (the owner's photos in assets/wallpapers; each has a -thumb for the picker). */
export const PHOTO_WALLS = ['sky', 'meadow', 'moss-layers', 'moss-tiles', 'glow-forest'];
export const photoSrc = id => `assets/wallpapers/${id}.webp`;
export const photoThumb = id => `assets/wallpapers/${id}-thumb.webp`;
const photoCache = new Map();   // id -> Promise<HTMLImageElement> (memory only; the files themselves are app-shell files)
/** Loads one built-in photo wallpaper only when it is used, once per session. */
export function loadPhotoWall(id) {
  if (!PHOTO_WALLS.includes(id)) return Promise.resolve(null);
  if (!photoCache.has(id)) photoCache.set(id, new Promise(res => {
    const img = new Image(); img.decoding = 'async';
    img.onload = () => res(img); img.onerror = () => { photoCache.delete(id); res(null); };
    img.src = photoSrc(id);
  }));
  return photoCache.get(id);
}
/**
 * How much of a dark (dark scheme) or light (light scheme) veil a photo needs so text on glass stays readable.
 * lum = mean relative luminance 0..1 of the drawn photo. Returns { color, alpha }.
 */
export function veilFor(lum, scheme) {
  const L = Math.min(1, Math.max(0, +lum || 0));
  if (scheme === 'light') return { color: '255,255,255', alpha: +Math.min(.55, Math.max(.15, (.85 - L) * 1.1)).toFixed(3) };
  return { color: '0,0,0', alpha: +Math.min(.7, Math.max(.12, (L - .06) * 1.4)).toFixed(3) };
}
export const ACCENTS = { lime: '#C8F53C', blue: '#2D6BFF', gold: '#E2B54E', green: '#30D158', teal: '#40C8E0', violet: '#8F7CFF', orange: '#FF9F0A', rose: '#FF5C8A' };
export const FONT_ZOOM = { s: 0.92, m: 1, l: 1.1, xl: 1.2 };
/** Glass tint colours (rgb 0..1) for the shader. */
export const TINTS = { white: [1, 1, 1], smoked: [0, 0, 0], lime: [0.78, 0.96, 0.24] };
/** Background colour of the page before the wallpaper is drawn, per scheme and theme. */
export const PAGE_BG = { dark: { lime: '#050607', blue: '#060b18', gold: '#0b2418', graphite: '#111113' }, light: { lime: '#eef1e6', blue: '#eef2fa', gold: '#f4efe2', graphite: '#eceef2' } };

const darkMq = () => (globalThis.matchMedia ? globalThis.matchMedia('(prefers-color-scheme: dark)') : null);
/** 'dark' | 'light' for the chosen scheme (Auto follows the phone / computer). */
export function schemeOf(p) { const s = cleanPrefs(p).scheme; return s === 'auto' ? (darkMq()?.matches ? 'dark' : 'light') : s; }
/** The wallpaper id actually used ('' = the theme's own one). */
export function wallOf(p) { const c = cleanPrefs(p); return c.wall || THEMES[c.theme].wall; }

/** The small object cached in localStorage and read by the inline script in index.html (no flash). */
export function lookOf(p) {
  const c = cleanPrefs(p);
  return { v: 5, th: c.theme, sc: c.scheme, acc: c.accent, fs: c.fs, dn: c.density, gq: c.gq, corner: c.corner };
}

const LOOK = 'by_look', PREFS = 'by_prefs';
/** Applies the settings to the page and caches them for the next start. */
export function apply(p, doc = globalThis.document) {
  const c = cleanPrefs(p);
  if (doc) applyLook(lookOf(c), doc);
  try { localStorage.setItem(PREFS, JSON.stringify(c)); localStorage.setItem(LOOK, JSON.stringify(lookOf(c))); } catch { }
  return c;
}
/** The same steps as the small script at the top of index.html. */
export function applyLook(l, doc = globalThis.document) {
  const h = doc.documentElement;
  const set = (k, v) => (v ? h.setAttribute(k, v) : h.removeAttribute(k));
  const th = THEMES[l.th] ? l.th : 'lime';
  const sc = l.sc === 'light' || l.sc === 'dark' ? l.sc : l.sc === 'auto' ? (darkMq()?.matches ? 'dark' : 'light') : 'dark';
  set('data-theme', sc);
  set('data-look', th);
  set('data-acc', ACCENTS[l.acc] ? l.acc : '');
  set('data-fs', l.fs && l.fs !== 'm' ? l.fs : '');
  set('data-density', l.dn === 'compact' ? 'compact' : '');
  set('data-gq', l.gq === 'simple' ? 'simple' : 'liquid');
  h.style.setProperty('--corner', `${Math.min(60, Math.max(12, +l.corner || 36))}px`);
  h.style.colorScheme = sc;
  h.style.background = PAGE_BG[sc][th];
  const m = doc.querySelector?.('meta[name=theme-color]'); if (m) m.setAttribute('content', PAGE_BG[sc][th]);
}
export function cachedPrefs() {
  try { return migratePrefs(JSON.parse(localStorage.getItem(PREFS) || '{}')).prefs; } catch { return markV5(DEFAULTS); }
}

/* ---------- wallpapers (generated, like the approved glass lab) ---------- */
/** Per wallpaper id: a dark and a light version. blobs = [x, y, radius, colour], rib = the three glowing curves. */
export const WALLS = {
  neon: {
    dark: { bg: '#050607', blobs: [[.88, .05, .55, 'rgba(200,245,60,.75)'], [.05, .95, .55, 'rgba(20,217,122,.5)'], [.5, .55, .35, 'rgba(10,107,79,.6)']], rib: ['#E4FF7A', '#22E58A', '#C8F53C'] },
    light: { bg: '#eef1e6', blobs: [[.88, .05, .55, 'rgba(200,245,60,.55)'], [.05, .95, .55, 'rgba(20,217,122,.28)'], [.5, .55, .35, 'rgba(255,255,255,.8)']], rib: ['#B4E21E', '#22C57A', '#D9FF6A'] },
  },
  aurora: {
    dark: { bg: '#04080a', blobs: [[.2, .1, .6, 'rgba(61,219,181,.7)'], [.9, .85, .55, 'rgba(191,90,242,.55)'], [.6, .4, .3, 'rgba(100,210,255,.35)']], rib: ['#A7FFF0', '#BF5AF2', '#3DDBB5'] },
    light: { bg: '#eef4f6', blobs: [[.2, .1, .6, 'rgba(61,219,181,.45)'], [.9, .85, .55, 'rgba(191,90,242,.32)'], [.6, .4, .3, 'rgba(100,210,255,.3)']], rib: ['#6FE3CC', '#C88AF5', '#8ED8FF'] },
  },
  ocean: {
    dark: { bg: '#050b1a', blobs: [[.85, 0, .65, 'rgba(45,107,255,.7)'], [0, 1, .65, 'rgba(20,60,170,.65)'], [.5, .5, .3, 'rgba(100,170,255,.25)']], rib: ['#9CC3FF', '#2D6BFF', '#5E9BFF'] },
    light: { bg: '#dfe9ff', blobs: [[.85, 0, .65, 'rgba(80,150,255,.95)'], [0, 1, .65, 'rgba(45,107,255,.85)'], [.5, .5, .3, 'rgba(255,255,255,.7)']], rib: ['#ffffff', '#2D6BFF', '#9CC3FF'] },
  },
  gold: {
    dark: { bg: '#0b2418', blobs: [[.85, .1, .55, 'rgba(226,181,78,.8)'], [.1, .9, .6, 'rgba(27,120,70,.8)'], [.5, .5, .3, 'rgba(255,234,168,.25)']], rib: ['#FFEAA8', '#E2B54E', '#7FD49B'] },
    light: { bg: '#f4efe2', blobs: [[.85, .1, .55, 'rgba(226,181,78,.55)'], [.1, .9, .6, 'rgba(27,120,70,.3)'], [.5, .5, .3, 'rgba(255,255,255,.7)']], rib: ['#E2B54E', '#FFEAA8', '#7FD49B'] },
  },
  white: {
    dark: { bg: '#16181c', blobs: [[.8, .1, .5, 'rgba(255,255,255,.18)'], [.1, .9, .6, 'rgba(160,165,175,.2)'], [.5, .5, .3, 'rgba(255,255,255,.08)']], rib: ['#c9cdd6', '#8f949e', '#b9bec9'] },
    light: { bg: '#eceef2', blobs: [[.8, .1, .5, 'rgba(255,255,255,.9)'], [.1, .9, .6, 'rgba(200,205,215,.8)'], [.5, .5, .3, 'rgba(255,255,255,.6)']], rib: ['#c9cdd6', '#dfe2e8', '#b9bec9'] },
  },
  graphite: {
    dark: { bg: '#111113', blobs: [[.85, .05, .55, 'rgba(120,124,135,.45)'], [.05, .95, .55, 'rgba(70,74,84,.55)'], [.5, .55, .35, 'rgba(30,32,38,.6)']], rib: ['#E5E5EA', '#8E8E93', '#C7C7CC'] },
    light: { bg: '#e4e5e9', blobs: [[.85, .05, .55, 'rgba(255,255,255,.85)'], [.05, .95, .55, 'rgba(150,154,165,.45)'], [.5, .55, .35, 'rgba(255,255,255,.5)']], rib: ['#8E8E93', '#C7C7CC', '#AEAEB2'] },
  },
};
export const WALL_IDS = Object.keys(WALLS);

/** Mean relative luminance (0..1) of what is drawn on a 2D context, from a 16 × 16 sample. */
function meanLum(x, W, H) {
  try {
    const c = (globalThis.document || {}).createElement?.('canvas'); if (!c) return .4;
    c.width = 16; c.height = 16; const s = c.getContext('2d'); s.drawImage(x.canvas, 0, 0, W, H, 0, 0, 16, 16);
    const d = s.getImageData(0, 0, 16, 16).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (.2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  } catch { return .4; }
}
/**
 * Draws a wallpaper (or a photo, cover-fitted) into a 2D canvas of w × h device pixels.
 * Deterministic (no random): the same id + size always gives the same picture.
 */
export function drawWall(cv, { id = 'neon', scheme = 'dark', photo = null, dpr = 1 } = {}) {
  const W = cv.width, H = cv.height, x = cv.getContext('2d');
  if (!x || !W || !H) return;
  x.save();
  if (photo && photo.width && photo.height) {
    // "cover" (centre crop), then a soft veil so text stays readable on bright photos (dark scheme) / dark ones (light)
    const s = Math.max(W / photo.width, H / photo.height), w = photo.width * s, h = photo.height * s;
    x.fillStyle = scheme === 'light' ? '#fff' : '#000'; x.fillRect(0, 0, W, H);
    x.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
    const v = veilFor(meanLum(x, W, H), scheme);
    x.fillStyle = `rgba(${v.color},${v.alpha})`; x.fillRect(0, 0, W, H);
    x.restore(); return;
  }
  if (!WALLS[id]) { x.fillStyle = scheme === 'light' ? '#eef1e6' : '#050607'; x.fillRect(0, 0, W, H); x.restore(); return; }   // photo still loading
  const k = WALLS[id][scheme === 'light' ? 'light' : 'dark'];
  x.fillStyle = k.bg; x.fillRect(0, 0, W, H);
  for (const [cx, cy, r, c] of k.blobs) {
    const g = x.createRadialGradient(cx * W, cy * H, 0, cx * W, cy * H, r * Math.max(W, H));
    g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  }
  const curves = [[.96, .2, .26, .5, .06, 1.06, .42], [1, .22, .36, .54, .24, 1.06, .6], [1.03, .24, .53, .56, .38, 1.06, .8]];
  curves.forEach((c, i) => {
    x.beginPath(); x.moveTo(-.05 * W, c[0] * H); x.bezierCurveTo(c[1] * W, c[2] * H, c[3] * W, c[4] * H, c[5] * W, c[6] * H);
    x.strokeStyle = k.rib[i]; x.lineCap = 'round';
    x.lineWidth = (i ? 3 : 6) * dpr; x.shadowColor = k.rib[i]; x.shadowBlur = 30 * dpr; x.globalAlpha = .9; x.stroke();
    x.shadowBlur = 0; x.lineWidth = (i ? 1.5 : 2.5) * dpr; x.globalAlpha = 1; x.stroke();
  });
  x.globalAlpha = .5;
  for (let i = 0; i < 70; i++) {
    const px = (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1, py = (Math.sin(i * 78.233) * 12543.12 % 1 + 1) % 1, r = (1 + (i % 4)) * dpr;
    x.fillStyle = k.rib[i % 3]; x.beginPath(); x.arc(px * W, py * H, r, 0, 7); x.fill();
  }
  x.restore();
}

/**
 * Makes a background photo small enough to store: longest side ≤ 2560 px, WebP (JPEG where WebP cannot be written),
 * at most 1.5 MB. Runs on the device; nothing is uploaded before this. Returns { blob, mime } or null.
 */
export const BG_MAX = 1572864, BG_SIDE = 2560;
export async function shrinkPhoto(file, { max = BG_MAX, side = BG_SIDE, doc = globalThis.document } = {}) {
  let img;
  try { img = await createImageBitmap(file); } catch {
    const u = URL.createObjectURL(file);
    img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; }).catch(() => null);
    URL.revokeObjectURL(u);
  }
  if (!img || !img.width) return null;
  let scale = Math.min(1, side / Math.max(img.width, img.height));
  const cv = doc.createElement('canvas'), enc = (type, q) => new Promise(r => cv.toBlob(r, type, q));
  for (let round = 0; round < 6; round++) {
    cv.width = Math.max(1, Math.round(img.width * scale)); cv.height = Math.max(1, Math.round(img.height * scale));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    for (const q of [0.86, 0.78, 0.68, 0.58]) {
      let b = await enc('image/webp', q), mime = 'image/webp';
      if (!b || b.type !== 'image/webp') { b = await enc('image/jpeg', q); mime = 'image/jpeg'; }   // Safari: no WebP encoder
      if (b && b.size <= max) return { blob: b, mime };
    }
    scale *= 0.8;
  }
  return null;
}

/* ---------- vehicle cards: type icon + colour ---------- */
export const VTYPES = ['car', 'pickup', 'suv', 'van', 'truck', 'moto'];
/** Bright colours that read well on dark and light glass (index = vehicle field `vcolor`). */
export const VEH_COLORS = ['#ff8a5c', '#ffd166', '#2ee6a6', '#5ec8f2', '#ff6fb5', '#b8f35d', '#ff6b6b', '#c3a6ff'];

export function guessType(v = {}) {
  if (VTYPES.includes(v.vtype)) return v.vtype;
  const s = [v.model, v.brand, v.body].filter(Boolean).join(' ').toLowerCase();
  if (/motor|scooter|wave|click|pcx|scoopy|aerox|nmax|fino|จักรยานยนต์|มอเตอร์ไซ/.test(s)) return 'moto';
  if (/truck|บรรทุก|6 ล้อ|10 ล้อ|\bnp[rq]?\b|\bfr[rv]\b|hino|fuso/.test(s)) return 'truck';
  if (/\bvan\b|hiace|commuter|ventury|alphard|\bh-?1\b|staria|ตู้/.test(s)) return 'van';
  if (/d-?max|hilux|revo|vigo|ranger|triton|navara|bt-?50|colorado|pick-?up|กระบะ|pickup/.test(s)) return 'pickup';
  if (/fortuner|pajero|mu-?x|cr-?v|hr-?v|cx-?[3589]|everest|\bsuv\b|x-?trail|tucson|santa ?fe|rav4|corolla cross|xpander/.test(s)) return 'suv';
  return 'car';
}
const hashOf = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
/** { vehicleId: colour index } — chosen colours first, the others automatic and different from each other. */
export function vehicleColors(list = []) {
  const out = {}, used = new Set(), n = VEH_COLORS.length;
  for (const v of list) {
    const c = +v.vcolor;
    if (v.vcolor !== undefined && v.vcolor !== '' && Number.isInteger(c) && c >= 0 && c < n) { out[v.id] = c; used.add(c); }
  }
  for (const v of list) {
    if (v.id in out) continue;
    let c = hashOf(v.plate || v.id) % n;
    for (let k = 0; k < n && used.has(c); k++) c = (c + 1) % n;
    out[v.id] = c; used.add(c);
  }
  return out;
}
