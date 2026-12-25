// v5.2 inline file viewer: PDFs drawn by pdf.js at the device pixel ratio (page navigation, pinch / button / ctrl+wheel
// zoom), images at full resolution with zoom, swipe / arrows between the files of the list.
// Files come from the backend as before (the caller's `load`); nothing is saved on the device: blobs and object URLs
// live only while the viewer shows them. pdf.js is loaded from cdnjs at an exact version and checked against its
// SHA-384 (fetch integrity) before it runs; the service worker never caches it (other origin, see sw.js).
import { icon, esc } from './util.js';
import { t, num } from './i18n.js';

export const PDFJS_VERSION = '4.10.38';
const CDN = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/`;
export const PDFJS_SRI = {
  'pdf.min.mjs': 'sha384-+0ti2moQlmLN7WZHE2RHIf5lV8hHxhxEalN0il3YZceG26fUPyOkR0hp9daxk1i7',
  'pdf.worker.min.mjs': 'sha384-ToeVvShCxKc6CEvhHeMt0Q8A06pSPDbAlngO9nokrDmh914gk/pYd0N7D0a4Lz2o',
};
// pdf.js 4.10 uses Promise.withResolvers (Safari < 17.4 lacks it): added in front of both modules
const POLY = 'if(!Promise.withResolvers)Promise.withResolvers=function(){let a,b;const p=new Promise((x,y)=>{a=x;b=y});return{promise:p,resolve:a,reject:b}};\n';
const MAX_PX = 16e6;          // iOS refuses canvases above ~16.7 M pixels
const ZMIN = 0.5, ZMAX = 6;
export const clampZoom = z => Math.min(ZMAX, Math.max(ZMIN, Math.round(z * 1000) / 1000));
/** Device pixels per PDF point for a page of w × h points at `scale` CSS px per point, capped by the canvas limit */
export function outScale(w, h, scale, dpr) {
  const want = scale * Math.min(dpr || 1, 3);
  const cap = Math.sqrt(MAX_PX / Math.max(1, w * h));
  return Math.min(want, cap);
}

let libP = null;
/** v5.8: the same pinned, SRI-checked pdf.js for "Download as…" (convert.js) */
export const pdfjs = () => loadPdfJs();
function loadPdfJs() {
  return libP ||= (async () => {
    const get = async f => {
      const r = await fetch(CDN + f, { integrity: PDFJS_SRI[f], credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors' });
      if (!r.ok) throw new Error('pdf.js ' + r.status);
      return r.text();
    };
    const [main, worker] = await Promise.all([get('pdf.min.mjs'), get('pdf.worker.min.mjs')]);
    const url = URL.createObjectURL(new Blob([POLY, main], { type: 'text/javascript' }));
    let lib;
    try { lib = await import(/* @vite-ignore */ url); } finally { URL.revokeObjectURL(url); }
    const wurl = URL.createObjectURL(new Blob([POLY, worker], { type: 'text/javascript' }));
    lib.GlobalWorkerOptions.workerPort = new Worker(wurl, { type: 'module' });
    return lib;
  })().catch(e => { libP = null; throw e; });
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let V = null;   // the one open viewer
export const viewerOpen = () => !!V;
export const viewerItem = () => V?.items[V.index] || null;
export const viewerDocked = () => !!V?.host;
/** silent = the app re-renders or changes page: no onClose callback, no history step back */
export function closeViewer(silent = false) { V?.close(silent); }

/**
 * opts: { host?: Element (docked inside the page; else full screen), items: [{ id, name, mime, pdf, image, sub }],
 *         index, load(item) -> Promise<Blob>, share?(item), details?(item), canShare?(item), convert?(item, button),
 *         canConvert?(item), onClose?(), back?: text of a visible Back button (v6.2) }
 */
export function openViewer(opts) {
  if (V && V.host === (opts.host || null) && V.host) return V.reuse(opts);
  V?.close(true);
  V = new Viewer(opts);
  return V;
}

class Viewer {
  constructor(o) {
    this.o = o; this.host = o.host || null; this.items = o.items; this.index = Math.max(0, Math.min(o.index || 0, o.items.length - 1));
    this.zoom = 1; this.pages = []; this.token = 0; this.urls = [];
    this.dock = !!this.host;
    const el = this.el = document.createElement('section');
    el.className = `vw ${this.dock ? 'vw-dock' : 'vw-full'}`;
    el.setAttribute('role', this.dock ? 'region' : 'dialog');
    if (!this.dock) el.setAttribute('aria-modal', 'true');
    el.innerHTML = this.shell();
    this.stage = el.querySelector('.vw-stage'); this.box = el.querySelector('.vw-pages');
    if (this.dock) { this.host.replaceChildren(el); this.host.classList.add('has-vw'); }
    else {
      this.prevFocus = document.activeElement;
      document.body.append(el);
      document.documentElement.classList.add('vw-lock');
      history.pushState({ vw: 1 }, '', location.href);   // the phone's back button closes the viewer
      this.pushed = true;
      requestAnimationFrame(() => el.classList.add('in'));
      el.querySelector('[data-vw=close]').focus({ preventScroll: true });
    }
    this.bind();
    this.show(this.index);
  }
  reuse(o) { this.o = o; this.items = o.items; this.show(Math.max(0, Math.min(o.index || 0, o.items.length - 1))); return this; }
  shell() {
    const b = (k, ic, label, cls = '') => `<button type="button" class="vw-b ${cls}" data-vw="${k}" title="${esc(label)}" aria-label="${esc(label)}">${icon(ic, 18)}</button>`;
    return `<header class="vw-bar">${this.o.back ? `<button type="button" class="btn ghost sm vw-back" data-vw="close">${icon('chev', 16)}<span>${esc(this.o.back)}</span></button>` : ''}
        <div class="vw-title"><b></b><small></small></div>
        <div class="vw-ctrl">
          <div class="vw-grp vw-pg">${b('pprev', 'chev', t('vw.prevPage'), 'flip')}<span class="vw-pn" aria-live="polite"></span>${b('pnext', 'chev', t('vw.nextPage'))}</div>
          <div class="vw-grp vw-zm">${b('zout', 'zoomout', t('vw.zoomOut'))}<button type="button" class="vw-pct" data-vw="fit" title="${esc(t('vw.fit'))}" aria-label="${esc(t('vw.fit'))}"></button>${b('zin', 'zoomin', t('vw.zoomIn'))}</div>
        </div>
        <div class="vw-acts">${b('convert', 'download', t('cv.title'), 'vw-conv')}${b('share', 'link', t('sh.copy'), 'vw-share')}${b('details', 'info', t('vw.details'), 'vw-det')}${b('close', 'x', t('btn.close'), 'vw-close')}</div>
      </header>
      <div class="vw-stage" tabindex="0"><div class="vw-pages"></div></div>
      <button type="button" class="vw-nav prev" data-vw="fprev" aria-label="${esc(t('vw.prevFile'))}">${icon('chev', 22)}</button>
      <button type="button" class="vw-nav next" data-vw="fnext" aria-label="${esc(t('vw.nextFile'))}">${icon('chev', 22)}</button>
      <footer class="vw-foot">${icon('eye', 14)}<span>${esc(t('sec.viewHint'))}</span></footer>`;
  }
  bind() {
    const el = this.el, st = this.stage;
    el.addEventListener('click', e => {
      const k = e.target.closest('[data-vw]')?.dataset.vw; if (!k) return;
      const it = this.items[this.index];
      ({
        close: () => this.close(), pprev: () => this.page(-1), pnext: () => this.page(1), fprev: () => this.file(-1), fnext: () => this.file(1),
        zin: () => this.setZoom(this.zoom * 1.25), zout: () => this.setZoom(this.zoom / 1.25), fit: () => this.setZoom(1),
        share: () => this.o.share?.(it), details: () => this.o.details?.(it),
        convert: () => this.o.convert?.(it, e.target.closest('[data-vw]')),
      })[k]?.();
    });
    this.onKey = e => {
      if (!this.dock || el.contains(document.activeElement)) {
        if (e.target.closest?.('input, textarea, select')) return;
        const rtl = document.documentElement.dir === 'rtl', k = e.key;
        if (k === 'Escape' && !this.dock) { e.preventDefault(); this.close(); }
        else if ((k === 'ArrowRight' || k === 'ArrowLeft') && !this.overflowX()) { e.preventDefault(); this.file((k === 'ArrowRight') !== rtl ? 1 : -1); }
        else if (k === 'PageDown') { e.preventDefault(); this.page(1); }
        else if (k === 'PageUp') { e.preventDefault(); this.page(-1); }
        else if (k === '+' || k === '=') { e.preventDefault(); this.setZoom(this.zoom * 1.25); }
        else if (k === '-') { e.preventDefault(); this.setZoom(this.zoom / 1.25); }
        else if (k === '0') { e.preventDefault(); this.setZoom(1); }
        else if (k === 'Tab' && !this.dock) this.trap(e);
      }
    };
    document.addEventListener('keydown', this.onKey);
    this.onPop = () => { if (this.pushed) { this.pushed = false; this.close(); } };
    addEventListener('popstate', this.onPop);
    // trackpad pinch / ctrl + wheel
    st.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = st.getBoundingClientRect();
      this.setZoom(this.zoom * Math.exp(-e.deltaY / 220), e.clientX - r.left, e.clientY - r.top, true);
    }, { passive: false });
    st.addEventListener('dblclick', e => { const r = st.getBoundingClientRect(); this.setZoom(this.zoom > 1.05 ? 1 : 2.5, e.clientX - r.left, e.clientY - r.top); });
    // touch: two fingers = pinch (the page scales live, then is drawn again sharp); one finger sideways = next file
    let pinch = null, sw = null, lastTap = 0;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    st.addEventListener('touchstart', e => {
      if (e.touches.length === 2) {
        const [a, b] = e.touches, r = this.box.getBoundingClientRect(), sr = st.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
        pinch = { d0: dist(a, b), s: 1, mx: mx - sr.left, my: my - sr.top };
        this.box.style.transformOrigin = `${mx - r.left}px ${my - r.top}px`;
        sw = null;
      } else if (e.touches.length === 1) sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), ox: this.overflowX() };
    }, { passive: true });
    st.addEventListener('touchmove', e => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      pinch.s = Math.min(ZMAX / this.zoom, Math.max(ZMIN / this.zoom, dist(e.touches[0], e.touches[1]) / pinch.d0));
      this.box.style.transform = `scale(${pinch.s})`;
    }, { passive: false });
    st.addEventListener('touchend', e => {
      if (pinch && e.touches.length < 2) {
        const p = pinch; pinch = null;
        this.box.style.transform = ''; this.box.style.transformOrigin = '';
        if (Math.abs(p.s - 1) > 0.02) this.setZoom(this.zoom * p.s, p.mx, p.my);
        sw = null; return;
      }
      if (!sw || e.touches.length) return;
      const c = e.changedTouches[0], dx = c.clientX - sw.x, dy = c.clientY - sw.y, dt = performance.now() - sw.t, start = sw; sw = null;
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && dt < 300) {   // double tap = zoom in / back to fit
        const now = performance.now();
        if (now - lastTap < 320) { const r = st.getBoundingClientRect(); this.setZoom(this.zoom > 1.05 ? 1 : 2.5, c.clientX - r.left, c.clientY - r.top); lastTap = 0; }
        else lastTap = now;
        return;
      }
      if (!start.ox && Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy) && dt < 700) {
        const rtl = document.documentElement.dir === 'rtl';
        this.file((dx < 0) !== rtl ? 1 : -1);
      }
    }, { passive: true });
    st.addEventListener('touchcancel', () => { pinch = null; sw = null; this.box.style.transform = ''; }, { passive: true });
    st.addEventListener('scroll', () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.syncPage(); }); }, { passive: true });
    this.ro = new ResizeObserver(() => { const w = st.clientWidth; if (w && w !== this.lastW) { this.lastW = w; this.layout(); } });
    this.ro.observe(st);
  }
  trap(e) {
    const f = [...this.el.querySelectorAll('button:not([hidden]):not([disabled]), [tabindex="0"]')].filter(x => x.offsetParent);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  overflowX() { return this.stage.scrollWidth > this.stage.clientWidth + 2; }

  /* ---------- files ---------- */
  file(d) {
    const n = this.items.length; if (n < 2) return;
    const next = this.index + d; if (next < 0 || next >= n) return this.bump(d);
    const rtl = document.documentElement.dir === 'rtl', dir = (d > 0) !== rtl ? -1 : 1;
    if (!reduced() && this.box.animate) {
      this.box.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${dir * 40}px)`, opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' })
        .finished.then(() => { if (!this.closed) this.show(next, -dir); }, () => { });
    } else this.show(next);
  }
  bump(d) {   // end of the list: a small elastic nudge
    if (reduced() || !this.box.animate) return;
    const rtl = document.documentElement.dir === 'rtl', x = ((d > 0) !== rtl ? -1 : 1) * 14;
    this.box.animate([{ transform: 'none' }, { transform: `translateX(${x}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.34,1.45,.64,1)' });
  }
  async show(i, from = 0) {
    if (this.closed) return;
    const tok = ++this.token, it = this.items[i];
    this.index = i; this.zoom = 1;
    this.teardown();
    const el = this.el;
    el.querySelector('.vw-title b').textContent = it.name || '';
    el.querySelector('.vw-title b').title = it.name || '';
    el.querySelector('.vw-title small').textContent = [it.sub, this.items.length > 1 ? `${num(i + 1)} / ${num(this.items.length)}` : ''].filter(Boolean).join(' · ');
    el.setAttribute('aria-label', it.name || '');
    el.querySelector('.vw-share').hidden = !(this.o.share && (this.o.canShare ? this.o.canShare(it) : true));
    el.querySelector('.vw-det').hidden = !this.o.details;
    el.querySelector('.vw-conv').hidden = !(this.o.convert && (this.o.canConvert ? this.o.canConvert(it) : true));
    el.querySelector('[data-vw=fprev]').hidden = el.querySelector('[data-vw=fnext]').hidden = this.items.length < 2;
    el.querySelector('[data-vw=fprev]').disabled = i === 0;
    el.querySelector('[data-vw=fnext]').disabled = i === this.items.length - 1;
    el.classList.remove('is-pdf', 'is-img', 'multi');
    this.box.style.transform = ''; this.box.getAnimations?.().forEach(a => a.cancel());
    this.box.innerHTML = `<div class="vw-msg"><span class="spin"></span><p>${esc(t('vw.loading'))}</p></div>`;
    this.stage.scrollTo(0, 0);
    this.syncCtrl();
    this.o.onShow?.(it);
    let blob;
    try { blob = await this.o.load(it); } catch (e) { if (tok === this.token) this.fail(); throw e; }
    if (tok !== this.token) return;
    if (!blob) return this.fail();
    try {
      if (it.image) await this.showImage(blob, tok);
      else if (it.pdf) await this.showPdf(blob, tok);
      else this.box.innerHTML = `<div class="vw-msg">${icon('file', 34)}<p>${esc(t('vw.noPreview'))}</p></div>`;
    } catch (e) { if (tok === this.token) { console.error(e); this.pdfFallback(blob, it); } return; }
    if (tok !== this.token) return;
    if (from && !reduced() && this.box.animate) this.box.animate([{ transform: `translateX(${from * 40}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  fail() { this.box.innerHTML = `<div class="vw-msg">${icon('alert', 34)}<p>${esc(t('vw.error'))}</p></div>`; }
  /** pdf.js could not load (offline CDN, very old browser): the browser's own PDF view, from a blob typed as PDF */
  pdfFallback(blob, it) {
    if (!it.pdf) return this.fail();
    const u = this.url(new Blob([blob], { type: 'application/pdf' }));
    this.box.innerHTML = `<iframe class="vw-frame" src="${u}" title="${esc(it.name || '')}"></iframe>`;
  }
  url(b) { const u = URL.createObjectURL(b); this.urls.push(u); return u; }
  teardown() {
    this.io?.disconnect();
    for (const p of this.pages) p.task?.cancel?.();
    this.pages = [];
    // the shared worker port must finish the old document before the next one starts (pdf.js "worker is being destroyed")
    if (this.doc) this.destroying = Promise.resolve(this.doc.destroy?.()).catch(() => { });
    this.doc = null; this.img = null;
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
  }

  async showImage(blob, tok) {
    const src = this.url(blob);
    const img = new Image(); img.decoding = 'async'; img.alt = ''; img.draggable = false;
    img.src = src;
    await img.decode().catch(() => new Promise((res, rej) => { img.onload = res; img.onerror = rej; }));
    if (tok !== this.token) return;
    this.img = { el: img, w: img.naturalWidth || 1, h: img.naturalHeight || 1 };
    const wrap = document.createElement('div'); wrap.className = 'vw-page vw-imgp'; wrap.append(img);
    this.box.replaceChildren(wrap);
    this.el.classList.add('is-img');
    this.layout();
  }
  async showPdf(blob, tok) {
    const lib = await loadPdfJs();
    await this.destroying;
    if (tok !== this.token) return;
    const data = new Uint8Array(await blob.arrayBuffer());
    const doc = await lib.getDocument({ data, isEvalSupported: false, enableXfa: false, disableAutoFetch: true, disableStream: true }).promise;
    if (tok !== this.token) { doc.destroy(); return; }
    this.doc = doc;
    const p1 = await doc.getPage(1); if (tok !== this.token) return;
    const vp = p1.getViewport({ scale: 1 });
    const frag = document.createDocumentFragment();
    this.pages = Array.from({ length: doc.numPages }, (_, i) => {
      const el = document.createElement('div'); el.className = 'vw-page'; el.dataset.n = i + 1;
      el.setAttribute('aria-label', t('vw.page', { n: num(i + 1), m: num(doc.numPages) }));
      frag.append(el);
      return { n: i + 1, w: vp.width, h: vp.height, el, page: i ? null : p1, done: 0 };
    });
    this.box.replaceChildren(frag);
    this.el.classList.add('is-pdf');
    this.el.classList.toggle('multi', doc.numPages > 1);
    this.io = new IntersectionObserver(es => { for (const x of es) x.target._vis = x.isIntersecting; this.renderSoon(0); }, { root: this.stage, rootMargin: '600px 0px' });
    for (const p of this.pages) this.io.observe(p.el);
    this.layout();
  }

  /* ---------- size, zoom, pages ---------- */
  fitScale() {
    const cs = getComputedStyle(this.stage);
    const w = this.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = this.stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (this.img) return Math.min(w / this.img.w, h / this.img.h, 1) || 1;
    const maxW = Math.max(1, ...this.pages.map(p => p.w));
    return Math.min(w / maxW, 2.2) || 1;   // fit to width (a wide desk never blows a page up more than 2.2×)
  }
  layout() {
    if (!this.img && !this.pages.length) return;
    const s = this.fitScale() * this.zoom;
    this.scale = s;
    if (this.img) { this.img.el.style.width = `${Math.round(this.img.w * s)}px`; this.img.el.style.height = `${Math.round(this.img.h * s)}px`; }
    for (const p of this.pages) { p.el.style.width = `${Math.floor(p.w * s)}px`; p.el.style.height = `${Math.floor(p.h * s)}px`; }
    this.box.classList.toggle('zoomed', this.zoom > 1.01);
    this.syncCtrl();
    this.renderSoon(120);
  }
  setZoom(z, cx, cy, quick = false) {
    z = clampZoom(z);
    if (z === this.zoom || (!this.img && !this.pages.length)) return;
    const st = this.stage;
    if (cx == null) { cx = st.clientWidth / 2; cy = st.clientHeight / 2; }
    const ox = this.box.offsetLeft, oy = this.box.offsetTop;
    const x = st.scrollLeft + cx - ox, y = st.scrollTop + cy - oy, r = z / this.zoom;
    this.zoom = z;
    this.layout();
    st.scrollLeft = x * r + this.box.offsetLeft - cx;
    st.scrollTop = y * r + this.box.offsetTop - cy;
    if (!quick) this.syncPage();
  }
  renderSoon(ms) { clearTimeout(this.rt); this.rt = setTimeout(() => this.render(), ms); }
  async render() {
    const tok = this.token, dpr = devicePixelRatio || 1;
    for (const p of this.pages) {
      if (!p.el._vis || !this.doc || p.busy) continue;
      let os = 0;
      try {
        if (!p.page) {
          p.busy = -1;
          p.page = await this.doc.getPage(p.n);
          if (tok !== this.token) return;
          // the real size of this page (the layout first assumed page 1's size)
          const vp0 = p.page.getViewport({ scale: 1 });
          if (Math.abs(vp0.width - p.w) > 0.5 || Math.abs(vp0.height - p.h) > 0.5) { p.w = vp0.width; p.h = vp0.height; p.el.style.width = `${Math.floor(p.w * this.scale)}px`; p.el.style.height = `${Math.floor(p.h * this.scale)}px`; }
        }
        os = outScale(p.w, p.h, this.scale, dpr);   // from the page's own size, so the canvas cap always holds
        if (Math.abs(p.done - os) < 0.01) { p.busy = 0; continue; }
        p.busy = os;
        const vp = p.page.getViewport({ scale: os });
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        p.task?.cancel?.();
        p.task = p.page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, intent: 'display' });
        await p.task.promise;
        if (tok !== this.token) return;
        const old = p.el.querySelector('canvas');
        c.className = old ? '' : 'fadein';
        if (old) old.replaceWith(c); else p.el.append(c);
        p.done = os;
      } catch (e) { if (e?.name !== 'RenderingCancelledException') console.error(e); }
      finally {
        p.busy = 0;
        // the zoom changed while this page was drawing: draw it again at the new size
        if (tok === this.token && p.done && Math.abs(p.done - outScale(p.w, p.h, this.scale, dpr)) > 0.01) this.renderSoon(60);
      }
    }
  }
  current() {
    if (!this.pages.length) return 1;
    const mid = this.stage.scrollTop + this.stage.clientHeight * 0.35;
    let n = 1;
    for (const p of this.pages) { if (p.el.offsetTop <= mid) n = p.n; else break; }
    return n;
  }
  page(d) {
    if (!this.pages.length) return;
    const n = Math.min(this.pages.length, Math.max(1, this.current() + d));
    const el = this.pages[n - 1].el;
    this.stage.scrollTo({ top: el.offsetTop - 12, behavior: reduced() ? 'auto' : 'smooth' });
  }
  syncPage() {
    const pn = this.el.querySelector('.vw-pn'); if (!pn) return;
    const n = this.current(), m = this.pages.length || 1;
    pn.textContent = `${num(n)} / ${num(m)}`;
    this.el.querySelector('[data-vw=pprev]').disabled = n <= 1;
    this.el.querySelector('[data-vw=pnext]').disabled = n >= m;
  }
  syncCtrl() {
    const pct = this.el.querySelector('.vw-pct');
    if (pct) pct.textContent = `${num(Math.round(this.zoom * 100))}%`;
    this.el.querySelector('[data-vw=zout]').disabled = this.zoom <= ZMIN + 1e-3;
    this.el.querySelector('[data-vw=zin]').disabled = this.zoom >= ZMAX - 1e-3;
    this.syncPage();
  }

  close(silent = false) {
    if (V !== this) return;
    V = null; this.token++; this.closed = true;
    clearTimeout(this.rt); cancelAnimationFrame(this.raf);
    this.box.getAnimations?.().forEach(a => a.cancel());
    this.teardown(); this.ro?.disconnect();
    document.removeEventListener('keydown', this.onKey);
    removeEventListener('popstate', this.onPop);
    if (this.dock) { this.host.classList.remove('has-vw'); this.el.remove(); }
    else {
      document.documentElement.classList.remove('vw-lock');
      const el = this.el;
      if (reduced() || silent) el.remove();
      else { el.classList.remove('in'); el.classList.add('out'); setTimeout(() => el.remove(), 260); }
      // silent = the app is changing page itself: the extra history entry stays (going back there is harmless)
      if (this.pushed && !silent) history.back();
      this.pushed = false;
      if (!silent) this.prevFocus?.focus?.({ preventScroll: true });
    }
    if (!silent) this.o.onClose?.();
  }
}
