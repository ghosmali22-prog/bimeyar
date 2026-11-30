// v5.3.0 "Claude isn't responding" dialog. Asked EVERY time a request comes back with `claude_failed`
// (js/aiconsent.js serializes the asks). It is its own layer above #sheet-root, so the Smart upload / Edit with AI /
// พ.ร.บ. sheet underneath stays open and keeps its state. No "always" option on purpose (owner's decision).
import { t } from './i18n.js';
import { icon } from './util.js';

let root = null;
const layer = () => {
  if (root?.isConnected) return root;
  root = document.createElement('div');
  root.id = 'ask-root';
  document.body.appendChild(root);
  return root;
};

/** Resolves 'retry' | 'gemini' | 'cancel'. Esc and a tap outside = cancel. */
export function askClaudeFailed() {
  return new Promise(resolve => {
    const r = layer(), back = document.activeElement;
    r.innerHTML = `<div class="ask-ov" data-ask="cancel">
      <div class="ask" role="alertdialog" aria-modal="true" aria-labelledby="askT" aria-describedby="askD">
        <span class="ask-ic" aria-hidden="true">${icon('sparkle', 26)}</span>
        <h2 id="askT">${t('cfail.title')}</h2>
        <p id="askD">${t('cfail.text')}</p>
        <div class="ask-btns">
          <button type="button" class="btn primary" data-ask="retry">${t('cfail.retry')}</button>
          <button type="button" class="btn ghost" data-ask="gemini">${t('cfail.gemini')}</button>
          <button type="button" class="btn ask-cancel" data-ask="cancel">${t('btn.cancel')}</button>
        </div>
        <small class="ask-note">${icon('info', 14)}<span>${t('cfail.note')}</span></small>
      </div></div>`;
    const ov = r.firstElementChild, box = ov.firstElementChild;
    const btns = [...box.querySelectorAll('button')];
    requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('in')));
    btns[0].focus({ preventScroll: true });
    let done = false;
    const finish = v => {
      if (done) return; done = true;
      document.removeEventListener('keydown', key, true);
      ov.classList.remove('in');
      setTimeout(() => { if (ov.isConnected) ov.remove(); }, 260);
      try { back?.focus?.({ preventScroll: true }); } catch { /* element gone */ }
      resolve(v);
    };
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish('cancel'); }
      else if (e.key === 'Tab') {   // keep focus inside the dialog
        const i = btns.indexOf(document.activeElement), n = btns.length;
        e.preventDefault();
        btns[(i + (e.shiftKey ? -1 : 1) + n) % n].focus();
      }
    };
    document.addEventListener('keydown', key, true);
    ov.addEventListener('click', e => {
      const b = e.target.closest('[data-ask]');
      if (!b || (b === ov && e.target !== ov)) return;
      e.stopPropagation();
      finish(b.dataset.ask);
    });
  });
}
