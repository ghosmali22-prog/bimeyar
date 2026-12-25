// Caches ONLY the app shell (HTML, CSS, JS, icons) so the app opens fast like an installed app.
// Customer data never goes into this cache: API calls go to script.google.com (another origin) and are
// never touched here, and only the files listed below are ever stored.
// v5.2: pdf.js comes from cdnjs (another origin): never cached here; customer files are never cached either.
const CACHE = 'bimeyar-v6.2.0';
// v5.5 bills: every file the bill screen and its exports load (JS, CSS, logo, fonts for preview + PDF/Word, the harfbuzz shaper),
// so a phone never keeps an old copy from the browser cache. tests/sw-shell.test.mjs checks the list against the repo.
const BILL = ['css/bill.css', 'assets/rich-mark-invoice.png', 'assets/vendor/harfbuzz/index.mjs', 'assets/vendor/harfbuzz/harfbuzz.js', 'assets/vendor/harfbuzz/harfbuzz.wasm',
  ...['bill', 'billdocx', 'billedit', 'billexport', 'billglyph', 'billlayout', 'billpaper', 'billpdf', 'billpick', 'billset', 'billsetui', 'billui', 'billai', 'zip'].map(f => `js/${f}.js`),
  ...['cormorant-garamond-latin-500', 'cormorant-garamond-latin-600',
    ...[400, 500, 600, 700].flatMap(w => [`ibm-plex-sans-thai-latin-${w}`, `ibm-plex-sans-thai-thai-${w}`]),
    ...[400, 500].flatMap(w => [`noto-serif-thai-latin-${w}`, `noto-serif-thai-thai-${w}`])].flatMap(f => [`assets/fonts/${f}-normal.woff2`, `assets/fonts/${f}-normal.woff`])];
// v6.2 bill drafts + source files, net income, prospects + quotations
const MONEY = ['css/money.css', ...['i18n-money', 'billdraft', 'billsrc', 'income', 'incomeui', 'quotes', 'quotepaper', 'quoteui', 'lapses'].map(f => `js/${f}.js`)];
const SHELL = ['./', 'index.html', 'css/app.css', 'css/print.css', ...BILL, ...MONEY, 'js/glass.js', 'js/tabslide.js', 'js/motion.js', 'js/sections.js', 'js/viewer.js', 'js/convert.js', 'js/convertui.js', 'js/app.js', 'js/util.js', 'js/i18n.js', 'js/config.js', 'js/store-local.js', 'js/store-remote.js',
  'js/live.js', 'js/saver.js', 'js/auth.js', 'js/assistant.js', 'js/demo.js', 'js/invoice.js', 'js/validate.js', 'js/ai.js', 'js/aiconsent.js', 'js/aiask.js', 'js/custno.js', 'js/naming.js', 'js/device.js', 'js/vehicles.js', 'js/policies.js', 'js/trash.js', 'js/backupui.js', 'js/history.js', 'js/dates.js', 'js/prb.js', 'js/dash.js', 'js/appearance.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'icons/favicon-64.png', 'assets/rich-mark-128.png', 'assets/rich-logo-320.png', 'assets/rich-mark-transparent.png', 'assets/rich-logo-transparent.png',
  // v5.1 built-in photo wallpapers (the owner's photos; app files, not customer data) and their picker thumbnails
  ...['sky', 'meadow', 'moss-layers', 'moss-tiles', 'glow-forest'].flatMap(w => [`assets/wallpapers/${w}.webp`, `assets/wallpapers/${w}-thumb.webp`])];
const SHELL_PATHS = new Set(SHELL.map(p => new URL(p, self.registration.scope).pathname));

// cache: 'reload' = download fresh from the server, never from the browser's HTTP cache
// (otherwise a new version can be installed with the old files).
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(p => new Request(p, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Own shell files only; everything else (Google sign-in, the backend, fonts) passes through untouched.
// Network first, cache when offline.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL_PATHS.has(url.pathname)) return;
  e.respondWith(
    // no-cache = always ask the server if the file changed, so a new version is never hidden by the browser cache
    // Fetch by URL: a page-navigation request cannot be copied with new options (that throws and would serve the old cache).
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(url.pathname, copy)); }
      return r;
    }).catch(() => caches.match(url.pathname).then(r => r || caches.match(new URL('index.html', self.registration.scope).pathname)))
  );
});
