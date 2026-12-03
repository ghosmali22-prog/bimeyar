// Bill settings (Settings -> Bill settings): bank accounts, issuer, VAT / days / instalments, insurers.
// The data lives in the backend only (root/_app/bills/settings.json); nothing is kept on the device in cloud mode.
import { DEF_SETTINGS, cleanSettings, parseImport, mergeBanks } from './billset.js';

let x = null, cur = null, curStore = null, D = null, dirty = false, msg = '';
const $ = s => document.querySelector(s);
const copy = o => JSON.parse(JSON.stringify(o));
const newId = () => 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** The settings of this session (loaded once per sign-in, or again with fresh). */
export async function loadBillSettings(fresh = false) {
  const store = x.store();
  if (!fresh && cur && curStore === store) return cur;
  const r = await store.billSettingsGet();
  if (x.store() !== store) throw new Error('changed');
  cur = { ...DEF_SETTINGS(), ...(r?.settings || {}) }; curStore = store;
  return cur;
}

/** Admin: adds an insurer read from a policy to the insurer table (fresh settings first, so nothing newer is overwritten).
 *  Returns false when the same insurer is already there. */
export async function addInsurer(ins, same) {
  const store = x.store();
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await loadBillSettings(true);
    if (s.insurers.some(i => same(i.name, ins.name))) return false;
    const next = cleanSettings({ ...s, insurers: [...s.insurers, { id: newId(), name: ins.name, address: ins.address || '', taxId: ins.taxId || '' }] });
    try {
      const r = await store.billSettingsSave(next, s.rev || 0);
      if (x.store() === store) { cur = { ...DEF_SETTINGS(), ...r.settings }; curStore = store; }
      return true;
    } catch (e) { if (e?.code !== 'changed' || attempt) throw e; }   // changed meanwhile: read again once
  }
  return false;
}

const f = (path, label, v, attrs = '') => `<label class="fld"><span class="fl">${x.t(label)}</span><input data-bs="${path}" value="${x.esc(v ?? '')}" ${attrs} ${x.admin() ? '' : 'disabled'}></label>`;
const btn = (act, label, ico, i = '', cls = 'ghost block') => x.admin() ? `<button type="button" class="btn ${cls}" data-act="${act}" data-i="${i}">${x.icon(ico, 17)}<span>${x.t(label)}</span></button>` : '';

function bankCard(b, i) {
  return `<div class="bl-row"><div class="bl-row-h"><b><bdi>${x.esc(b.label || b.bank || '—')}</bdi></b>${b.def ? `<em class="bs-def">${x.t('bs.def')}</em>` : btn('bs-def', 'bs.makeDef', 'check', i, 'ghost sm')}
      <span class="sp"></span>${btn('bs-del', 'bs.del', 'trash', i, 'danger-ghost sm')}</div>
    <div class="bl-g3">${f(`banks.${i}.label`, 'bs.label', b.label)}${f(`banks.${i}.bank`, 'bs.bank', b.bank)}${f(`banks.${i}.name`, 'bs.acc', b.name)}${f(`banks.${i}.no`, 'bs.no', b.no, 'dir="ltr" inputmode="numeric" autocomplete="off"')}${f(`banks.${i}.card`, 'bs.card', b.card, 'dir="ltr" inputmode="numeric" autocomplete="off"')}${f(`banks.${i}.promptpay`, 'bs.pp', b.promptpay, 'dir="ltr" inputmode="numeric" autocomplete="off"')}</div>${f(`banks.${i}.note`, 'bs.note', b.note)}</div>`;
}
function insCard(v, i) {
  return `<div class="bl-row"><div class="bl-row-h"><b><bdi>${x.esc(v.name || '—')}</bdi></b><span class="sp"></span>${btn('bs-ins-del', 'bs.del', 'trash', i, 'danger-ghost sm')}</div>
    ${f(`insurers.${i}.name`, 'bs.insName', v.name)}${f(`insurers.${i}.aliases`, 'bs.aliases', Array.isArray(v.aliases) ? v.aliases.join(' | ') : v.aliases)}${f(`insurers.${i}.address`, 'cf.address', v.address)}${f(`insurers.${i}.taxId`, 'bill.taxId', v.taxId, 'dir="ltr" inputmode="numeric"')}</div>`;
}
/* Admin: reset the BL-… counter (blSeqReset). The backend refuses while ANY BL bill exists, also one in the Drive trash.
   Two taps (the second within 5 s) instead of a confirm sheet, so this sheet and its unsaved edits stay. */
let seq = { armed: false, busy: false, msg: '', bad: false }, seqTimer = 0;
function seqHtml() {
  const t = x.t, s = seq;
  return `<p class="muted">${t('bs.counterHint')}</p>
    <button type="button" class="btn ${s.armed ? 'danger' : 'danger-ghost'} block" data-act="bs-seq-reset" ${s.busy ? 'disabled' : ''}>${s.busy ? '<span class="spin sm"></span>' : x.icon(s.armed ? 'alert' : 'history', 17)}<span>${t(s.armed ? 'bs.counterSure' : 'bs.counterReset')}</span></button>
    ${s.msg ? `<p class="note${s.bad ? ' warn' : ''}" role="status">${x.icon(s.bad ? 'alert' : 'check', 15)}<span>${t(s.msg)}</span></p>` : ''}`;
}
const paintSeq = () => { const el = $('#bsSeq'); if (el) el.innerHTML = seqHtml(); };
async function seqReset() {
  if (!x.admin() || seq.busy) return;
  clearTimeout(seqTimer);
  if (!seq.armed) { seq = { armed: true, busy: false, msg: '', bad: false }; paintSeq(); seqTimer = setTimeout(() => { seq.armed = false; paintSeq(); }, 5000); return; }
  const store = x.store();
  seq = { armed: false, busy: true, msg: '', bad: false }; paintSeq();
  try { await store.blSeqReset(); if (x.store() === store) seq = { armed: false, busy: false, msg: 'bs.counterDone', bad: false }; }
  catch (e) {
    if (x.store() !== store) return;
    const exists = e?.code === 'bad_request' || /bills exist/i.test(e?.message || '');
    seq = { armed: false, busy: false, msg: exists ? 'bs.counterRefused' : 'bs.counterErr', bad: true };
  }
  paintSeq();
}
function draw() {
  const t = x.t, ro = !x.admin(), top = $('.sheet.bs')?.scrollTop || 0, sec = (title, body) => `<fieldset class="fgroup"><legend>${t(title)}</legend>${body}</fieldset>`;
  x.sheet({ title: t('bs.title'), sub: t(ro ? 'bs.subRo' : 'bs.sub'), cls: 'wide bs', body: `<form class="form" data-form="invoice" id="bsForm" novalidate>
    ${sec('bs.banks', `${D.banks.length ? D.banks.map(bankCard).join('') : `<p class="muted">${t('bs.noBank')}</p>`}${btn('bs-add', 'bs.addBank', 'plus')}
      ${ro ? '' : `<details class="bs-imp"${msg ? ' open' : ''}><summary>${t('bs.import')}</summary><p class="muted">${t('bs.importHint')}</p><textarea id="bsImp" rows="4" dir="ltr" autocomplete="off" spellcheck="false"></textarea>${btn('bs-import', 'bs.importGo', 'download')}${msg ? `<p class="note">${x.icon('info', 15)}<span>${x.esc(msg)}</span></p>` : ''}</details>`}`)}
    ${sec('bs.issuer', `<div class="bl-g3">${f('issuer.name', 'bs.iName', D.issuer.name)}${f('issuer.person', 'bs.iPerson', D.issuer.person)}${f('issuer.licence', 'bs.iLic', D.issuer.licence, 'dir="ltr"')}${f('issuer.phone', 'bs.iPhone', D.issuer.phone, 'dir="ltr"')}</div>${f('issuer.signer', 'bs.iSigner', D.issuer.signer)}`)}
    ${sec('bs.numbers', `<div class="bl-g3">${f('vatRate', 'bs.vat', D.vatRate, 'type="number" min="0" max="30" step="0.01"')}${f('creditDays', 'bs.credit', D.creditDays, 'type="number" min="0" max="365"')}${f('reminderDays', 'bs.remind', D.reminderDays, 'type="number" min="0" max="60"')}${f('maxInst', 'bs.max', D.maxInst, 'type="number" min="1" max="6"')}</div>`)}
    ${sec('bs.insurers', `${D.insurers.map(insCard).join('')}${btn('bs-ins-add', 'bs.addIns', 'plus')}`)}
    ${ro ? '' : sec('bs.counter', `<div id="bsSeq">${seqHtml()}</div>`)}</form>`,
    foot: ro ? '' : `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button type="button" class="btn primary" data-act="bs-save" id="bsGo">${x.icon('check', 18)}<span>${t('btn.save')}</span></button>` });
  if ($('.sheet.bs')) $('.sheet.bs').scrollTop = top;
  x.onClose(() => {
    if (!dirty) { D = null; return; }
    // after the closing sheet is gone: ask once, "cancel" opens the unsaved changes again
    const store = x.store(), mine = D, alive = () => D && D === mine && x.store() === store && store;
    setTimeout(async () => { if (!alive()) { if (D === mine) { D = null; dirty = false; } return; } if (await x.confirm(x.t('bs.unsaved'), x.t('bs.discard'))) { D = null; dirty = false; } else setTimeout(() => { if (alive()) draw(); else if (D === mine) { D = null; dirty = false; } }, 340); }, 340);
  });
}
/** A question inside the sheet: the question replaces it, then the settings come back. */
async function ask(text, label) {
  x.onClose(null);
  const ok = await x.confirm(text, label);
  return ok;
}

const ACTS = {
  'bs-seq-reset'() { return seqReset(); },
  async 'bill-settings'() {
    try { await loadBillSettings(true); } catch (e) { x.toast(x.t('bs.loadErr'), 'err'); return; }
    D = copy(cur); dirty = false; msg = ''; clearTimeout(seqTimer); seq = { armed: false, busy: false, msg: '', bad: false }; draw();
  },
  'bs-add'() { D.banks.push({ id: newId(), label: '', bank: '', name: '', no: '', card: '', promptpay: '', note: '', def: !D.banks.length }); dirty = true; draw(); },
  'bs-def'(el) { D.banks.forEach((b, i) => { b.def = i === +el.dataset.i; }); dirty = true; draw(); },
  async 'bs-del'(el) {
    const i = +el.dataset.i, b = D.banks[i];
    if (await ask(x.t('bs.delBankQ', { x: `<b>${x.esc(b.label || b.bank)}</b>` }), x.t('bs.del'))) { D.banks.splice(i, 1); if (b.def && D.banks[0]) D.banks[0].def = true; dirty = true; }
    setTimeout(draw, 340);
  },
  'bs-ins-add'() { D.insurers.push({ id: newId(), name: '', address: '', taxId: '' }); dirty = true; draw(); },
  async 'bs-ins-del'(el) {
    const i = +el.dataset.i;
    if (await ask(x.t('bs.delInsQ', { x: `<b>${x.esc(D.insurers[i].name)}</b>` }), x.t('bs.del'))) { D.insurers.splice(i, 1); dirty = true; }
    setTimeout(draw, 340);
  },
  'bs-import'() {
    const text = $('#bsImp').value, r = parseImport(text);
    D.banks = cleanSettings({ ...D, banks: mergeBanks(D.banks, r.banks) }).banks;
    if (r.banks.length) dirty = true;
    msg = x.t('bs.imported', { n: r.banks.length }) + (r.bad.length ? ' ' + x.t('bs.importBad', { x: r.bad.join(', ') }) : '');
    draw();
    if (r.bad.length) $('#bsImp').value = text;   // keep the text so the unread lines can be corrected
  },
  async 'bs-save'(el) {
    const store = x.store(), mine = D, form = $('#bsForm');
    el.disabled = true; if (form) form.inert = true;       // no edits while saving
    try {
      const r = await store.billSettingsSave(cleanSettings(D), cur.rev || 0);
      if (x.store() !== store) return;                      // signed out meanwhile: nothing of this session is kept
      cur = { ...DEF_SETTINGS(), ...r.settings }; curStore = store;
      if (D !== mine) return;
      dirty = false; D = null;
      if ($('#bsForm')) { x.onClose(null); x.close(); }
      x.toast(x.t('bs.saved'));
    } catch (e) {
      if (x.store() !== store) return;
      el.disabled = false; if (form) form.inert = false;
      if (e?.code !== 'changed' || D !== mine) throw e;
      await loadBillSettings(true); D = copy(cur); dirty = false; draw(); x.toast(x.t('bs.conflict'), 'err');
    }
  },
};
export function initBillSettings(ctx) {
  x = ctx;
  document.addEventListener('input', e => {
    const p = e.target.dataset?.bs; if (!p || !D) return;
    const ks = p.split('.'); let o = D;
    for (const k of ks.slice(0, -1)) o = o[k];
    if (!o) return;
    o[ks.at(-1)] = e.target.value; dirty = true;
  });
  return ACTS;
}
