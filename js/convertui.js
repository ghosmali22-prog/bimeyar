// v5.8 "Download as…" panel: the formats a file offers (one honest line under each), progress with Cancel,
// then download (desktop) or Save / Share (phone: a fresh tap, so the share sheet is allowed). Its own layer above
// the full-screen viewer and the sheets, so neither has to close. The original file is only read, never changed.
import { icon, esc } from './util.js';
import { t, num } from './i18n.js';
import { convert, optionsFor } from './convert.js';

const LABEL = { jpg: 'cv.jpg', png: 'cv.png', 'docx-img': 'cv.docxImg', 'docx-ocr': 'cv.docxOcr', 'img-pdf': 'cv.imgPdf', 'img-jpg': 'cv.imgJpg', 'img-png': 'cv.imgPng', 'word-pdf': 'cv.wordPdf' };
const KNOWN = { too_many_pages: 'cv.tooMany', too_big: 'cv.tooBig', cant_decode: 'cv.decode', convert_failed: 'cv.failed', busy: 'cv.busy', not_found: 'cv.gone', deleted: 'cv.gone' };
let P = null;   // the one open panel

export const convertOpen = () => !!P;
export function closeConvert() { P?.close(); }

/**
 * o: { file: { id, name, mime }, drive: boolean, load(): Promise<Blob>, driveConvert(to): Promise<Blob>, pdfjs(),
 *      fail(error) (unknown errors: the app's toast / sign-in handling), done(name) (toast) }
 */
export function openConvert(o) {
  P?.close();
  const opts = optionsFor(o.file, { drive: o.drive });
  if (!opts.length) return null;
  P = new Panel(o, opts);
  return P;
}

class Panel {
  constructor(o, opts) {
    this.o = o; this.opts = opts; this.quality = 'normal'; this.signal = { cancelled: false };
    this.prevFocus = document.activeElement;
    const el = this.el = document.createElement('div');
    el.className = 'cv-layer';
    el.innerHTML = `<div class="cv-scrim" data-cv="close"></div><section class="cv" role="dialog" aria-modal="true" aria-labelledby="cvTitle" tabindex="-1"></section>`;
    this.box = el.querySelector('.cv');
    document.body.append(el);
    this.menu();
    requestAnimationFrame(() => el.classList.add('in'));
    el.addEventListener('click', e => this.click(e));
    this.onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      else if (e.key === 'Tab') this.trap(e);
    };
    document.addEventListener('keydown', this.onKey, true);
  }
  head(title) {
    return `<header class="cv-h"><span class="cv-ico">${icon('download', 20)}</span><div><h2 id="cvTitle">${esc(title)}</h2><small><bdi>${esc(this.o.file.name)}</bdi></small></div>
      <button type="button" class="cv-x" data-cv="close" aria-label="${esc(t('btn.close'))}">${icon('x', 18)}</button></header>`;
  }
  menu(errKey = '', vars) {
    const pdfPics = this.opts.some(x => x.id === 'jpg');
    this.box.innerHTML = `${this.head(t('cv.title'))}
      <div class="cv-list" role="list">${this.opts.map(x => `<button type="button" class="cv-opt ${x.lossy ? 'lossy' : ''}" role="listitem" data-cv="go" data-id="${x.id}">
        <span class="cv-ext">${x.ext.toUpperCase()}</span><span class="cv-txt"><b>${esc(t(LABEL[x.id]))}</b>
        <small>${x.lossy ? icon('alert', 13) : icon('check', 13)}<span>${esc(t(LABEL[x.id] + '.n'))}</span></small></span>${icon('chev', 16)}</button>`).join('')}</div>
      ${pdfPics ? `<div class="cv-q" role="radiogroup" aria-label="${esc(t('cv.quality'))}"><span>${esc(t('cv.quality'))}</span>
        ${['normal', 'high'].map(q => `<button type="button" role="radio" aria-checked="${this.quality === q}" class="${this.quality === q ? 'on' : ''}" data-cv="q" data-q="${q}">${esc(t('cv.q.' + q))}</button>`).join('')}</div>` : ''}
      ${errKey ? `<p class="cv-err" role="alert">${icon('alert', 15)}<span>${esc(t(errKey, vars))}</span></p>` : ''}
      <p class="cv-foot">${icon('info', 13)}<span>${esc(t('cv.orig'))}</span></p>`;
    this.box.focus({ preventScroll: true });   // the dialog itself: no option looks pre-selected; Tab reaches them
  }
  working(opt) {
    this.box.innerHTML = `${this.head(t('cv.working'))}
      <div class="cv-prog"><div class="cv-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div>
      <p class="cv-step" aria-live="polite">${esc(opt.drive ? t('cv.drive') : t('cv.loading'))}</p></div>
      <div class="cv-acts"><button type="button" class="btn ghost" data-cv="cancel">${esc(t('btn.cancel'))}</button></div>`;
    this.box.querySelector('[data-cv=cancel]').focus({ preventScroll: true });
    this.box.querySelector('.cv-bar').classList.toggle('indef', true);
  }
  progress(done, total) {
    const bar = this.box.querySelector('.cv-bar'), step = this.box.querySelector('.cv-step');
    if (!bar || total <= 1 && !done) return;
    bar.classList.remove('indef');
    const pct = Math.round(done / Math.max(1, total) * 100);
    bar.querySelector('i').style.width = pct + '%'; bar.setAttribute('aria-valuenow', pct);
    if (total > 1) step.textContent = t('cv.page', { a: num(Math.min(total, done + (done < total ? 1 : 0))), b: num(total) });
  }
  ready(out) {
    this.out = out;
    this.box.innerHTML = `${this.head(t('cv.ready'))}
      <div class="cv-done"><span class="cv-ok">${icon('check', 22)}</span><b><bdi>${esc(out.name)}</bdi></b></div>
      <div class="cv-acts"><button type="button" class="btn ghost" data-cv="close">${esc(t('btn.close'))}</button>
      <button type="button" class="btn primary" data-cv="save">${icon(canShare(out) ? 'share' : 'download', 17)}<span>${esc(t('cv.save'))}</span></button></div>`;
    this.box.querySelector('[data-cv=save]').focus({ preventScroll: true });
  }
  async click(e) {
    const b = e.target.closest('[data-cv]'); if (!b || this.busy && b.dataset.cv !== 'cancel') return;
    const k = b.dataset.cv;
    if (k === 'close') return this.close();
    if (k === 'cancel') { this.signal.cancelled = true; this.busy = false; return this.menu(); }
    if (k === 'q') { this.quality = b.dataset.q; for (const x of this.box.querySelectorAll('[data-cv=q]')) { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); } return; }
    if (k === 'save') return this.save();
    if (k === 'go') return this.go(this.opts.find(x => x.id === b.dataset.id));
  }
  async go(opt) {
    if (!opt) return;
    const signal = this.signal = { cancelled: false };
    this.busy = true;
    this.working(opt);
    try {
      const blob = opt.drive ? null : await this.o.load();
      if (signal.cancelled || this.closed) return;
      const out = await convert({ blob, file: this.o.file, opt, quality: this.quality, pdfjs: this.o.pdfjs, drive: to => this.o.driveConvert(to),
        signal, progress: (d, n) => { if (!signal.cancelled && !this.closed) this.progress(d, n); } });
      if (signal.cancelled || this.closed) return;
      this.busy = false;
      // desktop: save at once; phone (share sheet available): one more tap, the share sheet needs a fresh user gesture
      if (canShare(out)) this.ready(out);
      else { download(out.blob, out.name); this.o.done?.(out.name); this.close(); }
    } catch (err) {
      if (signal.cancelled || this.closed || err?.code === 'cancelled') return;
      this.busy = false;
      const key = KNOWN[err?.code];
      if (key) this.menu(key, { n: num(err.pages || 0) });
      else { this.close(); this.o.fail?.(err); }
    }
  }
  async save() {
    const out = this.out; if (!out) return;
    const file = new File([out.blob], out.name, { type: out.blob.type });
    try { await navigator.share({ files: [file], title: out.name }); this.close(); }
    catch (e) { if (e?.name !== 'AbortError') { download(out.blob, out.name); this.o.done?.(out.name); this.close(); } }
  }
  trap(e) {
    const f = [...this.box.querySelectorAll('button:not([disabled])')];
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }
  close() {
    if (this.closed) return;
    this.closed = true; this.signal.cancelled = true; this.out = null;
    document.removeEventListener('keydown', this.onKey, true);
    this.el.classList.remove('in'); this.el.classList.add('out');
    setTimeout(() => this.el.remove(), 220);
    if (P === this) P = null;
    try { this.prevFocus?.focus?.({ preventScroll: true }); } catch { }
  }
}

function canShare(out) {
  try { return !!navigator.canShare && matchMedia('(pointer: coarse)').matches && navigator.canShare({ files: [new File([out.blob], out.name, { type: out.blob.type })] }); }
  catch { return false; }
}
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
