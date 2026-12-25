// Bill screen (invoice v2): the form and the live A4 preview. The app passes what it needs in `x` (see initBill in app.js).
// Amounts in the state stay exactly as typed (baht text); js/bill.js does all the maths.
import { toSatang, fmt, billTotals, instPlan, instBill, instNo, dueDefault, isCompanyName, policyNoShort, plateShort, insurerKey, insurerOf, missingWhtNet, billName } from './bill.js';
import { DEF_SETTINGS } from './billset.js';
import { loadBillSettings, addInsurer } from './billsetui.js';
import { prepare } from './ai.js';
import { billFromAi } from './billai.js';
import { pickGroups, rowFor, suggestPicks, readPlan, folderTitle, readable } from './billpick.js';
import { FOLDERS, CSLOTS } from './config.js';
import { renderBill, billFonts, LOGO, PAGE } from './billpaper.js';
import { initEditor, loadLayouts, startEditor, stopEditor, layoutOf, editorBar, markEditor, allLayouts } from './billedit.js';
import { isoToday } from './dates.js';
import { saveDraft, loadDraft, listDrafts, dropDraft } from './billdraft.js';
import { srcList, srcRecord, srcRestore } from './billsrc.js';

const MONEY = ['net', 'stamp', 'vat', 'total', 'wht', 'final'];

let x = null, B = null, raf = 0, ro = null;
const $ = s => document.querySelector(s);
let opening = 0;
let SET = null;   // bill settings when the bill was opened
const set = () => SET || DEF_SETTINGS();

/** Table entry of an insurer: the same company written in full or short ("วิริยะประกันภัย") */
export { insurerOf } from './bill.js';

async function confirmInsurer() {
  const me = B, store = x.store();
  x.onClose(null); // the confirmation temporarily replaces the bill sheet
  const ok = await x.confirm(x.t('bill.mixedQ'), x.t('bill.addAnyway'), false);
  if (B !== me || x.store() !== store) return false;
  redraw();
  return ok;
}

const rowOf = v => ({ vehicleId: v.id, plate: plateShort(v.plate, v.province), policyNo: policyNoShort(v.policyNo), start: v.policyStart || '', end: v.policyExpiry || '',
  insurer: v.insurer || '', net: '', stamp: '', vat: '', total: v.premium || '', wht: '', final: '' });

const newReq = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

/** A bill saved before: its own data, bank, wording and layout (an old bill keeps its look). */
const paying = new Map();   // v5.7: bill id -> its running "paid" save (a reopened bill waits for it)
export async function openSavedBill(id, dr = null) {   // dr: 'new' = the saved bill, no question; a draft object = its form on top of the saved bill
  const store = x.store(), my = ++opening;
  await paying.get(id)?.catch(() => { });
  if (!dr) {
    const found = await loadDraft(who(), 'bill:' + id);
    if (x.store() !== store || my !== opening) return;
    if (found) return askDraft(found, () => openSavedBill(id, 'new'));
  }
  const [rec, setOk, lays] = await Promise.all([store.billGet(id), loadBillSettings().then(s => { SET = s; return true; }, () => { SET = null; return false; }), loadLayouts()]);
  if (x.store() !== store || my !== opening) return;
  if (!setOk) x.toast(x.t('bs.loadErr'), 'err');
  const r = rec.bill, k = v => v ?? '', form = dr && typeof dr === 'object' ? dr : null;
  stopEditor(); startEditor(lays, form?.layouts || r.layouts, () => preview());
  B = { tab: 'edit', view: 'main', err: '', id: rec.id, no: r.no, payable: r.t?.payable ?? 0, reqId: newReq(), ex: { open: false, done: [] }, paid: r.paid || {}, d: {
    customerId: r.customerId, company: !!r.company, issue: r.issue, due: r.due, dueTyped: true, vatRate: r.vatRate,
    cust: { name: k(r.cust?.name), address: k(r.cust?.address) }, insurer: { name: '', address: '', taxId: '', ...r.insurer },
    rows: (r.rows || []).map(w => ({ vehicleId: '', plate: '', policyNo: '', start: '', end: '', insurer: '', net: '', stamp: '', vat: '', total: '', wht: '', final: '', ...w })),
    n: r.n || 1, inst: r.inst || [], part: r.part || {}, bank: { bank: '', name: '', no: '', ...r.bank }, issuer: { ...set().issuer, ...r.issuer },
  } };
  B.sig = sig(); B.base = baseOf(r);
  startSources(form?.src || r.src);
  if (form) { B.sig = 'draft'; applyDraft(form); } else draftStart('bill:' + rec.id);
  draw();
}

export async function openBill(c, vid = '', dr = null) {   // dr: see openSavedBill
  const store = x.store(), my = ++opening;
  if (!dr) {
    const found = await loadDraft(who(), 'new:' + c.id);
    if (x.store() !== store || my !== opening) return;
    if (found) return askDraft(found, () => openBill(c, vid, 'new'));
  }
  const form = dr && typeof dr === 'object' ? dr : null;
  const [setOk, lays] = await Promise.all([loadBillSettings().then(s => { SET = s; return true; }, () => { SET = null; return false; }), loadLayouts()]);
  if (x.store() !== store || my !== opening) return;   // signed out, or another bill was opened meanwhile
  if (!setOk) x.toast(x.t('bs.loadErr'), 'err');
  stopEditor(); startEditor(lays, form?.layouts || null, () => preview());
  const s = set(), vs = x.vehicles(c.id), v = vs.find(i => i.id === vid) || (vid && x.allVehicles?.(c.id).find(i => i.id === vid)) || vs[0], issue = isoToday();   // v5.7: an older month's card opens ITS vehicle
  const ins = insurerOf(v?.insurer, s.insurers);
  B = { tab: 'edit', view: 'main', err: '', id: '', no: '', reqId: newReq(), ex: { open: false, done: [] }, paid: {}, d: {
    customerId: c.id, company: isCompanyName(c.name), issue, due: dueDefault(issue, s.creditDays), dueTyped: false, vatRate: s.vatRate,
    cust: { name: c.name || '', address: c.address || '' }, insurer: ins ? { ...ins } : { name: v?.insurer || '', address: '', taxId: '' },
    rows: v ? [rowOf(v)] : [rowOf({ id: '', plate: '' })], n: 1, inst: [], part: {},
    bank: { bank: '', name: '', no: '', ...(s.banks.find(b => b.def) || s.banks[0] || {}) }, issuer: { ...s.issuer },
  } };
  startSources(form?.src);
  if (form) applyDraft(form); else draftStart('new:' + c.id);
  draw();
}

/* ---------- v6.2 automatic draft (billdraft.js: encrypted, this device, this account, 7 days) ---------- */
const who = () => x.who?.() || '';
const DRAFT_MS = 500;
/** What the saved bill looks like without its payments / PDFs: tells whether someone changed it after the draft */
function baseOf(r) {
  const { paid, pdf, updatedAt, updatedBy, ...rest } = r || {}, s = JSON.stringify(rest);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
}
const fileNameOf = id => (x.files?.() || []).find(f => f.id === id)?.name || '';
const sources = me => srcList(me, fileNameOf);
const draftSig = () => JSON.stringify([B.d, allLayouts(), sources(B)]);
function draftStart(slot) { if (!x.canEdit?.()) return; B.slot = slot; B.who = who(); B.store = x.store(); B.sig0 = draftSig(); }
/** The draft's form on top of a freshly opened bill (number, payments and base stay those of the server) */
function applyDraft(dr) {
  const me = B;
  me.d = JSON.parse(JSON.stringify({ ...me.d, ...dr.d, customerId: me.d.customerId }));
  const known = new Set((x.allVehicles?.(me.d.customerId) || []).map(v => v.id)), first = x.customer(me.d.customerId)?.legacyHidden;
  for (const r of me.d.rows) if (r.vehicleId && !known.has(r.vehicleId)) r.vehicleId = r.vehicleId.startsWith('L:') && known.has(first) ? first : '';   // removed or converted meanwhile
  if (!me.id && dr.reqId) me.reqId = dr.reqId;   // the same request id: the server can never give this bill a second number
  me.view = dr.view || 'main';
  me.slot = dr.slot; me.who = who(); me.store = x.store(); me.sig0 = ''; me.drafted = true;
}
/** Called after every change (preview() runs then): saves half a second later, only when something really changed */
function draftSoon() {
  const me = B; if (!me?.slot) return;
  clearTimeout(me.dt); me.dt = setTimeout(() => draftNow(me), DRAFT_MS);
}
function draftNow(me = B) {
  if (!me?.slot || me !== B || me.store !== x.store()) return;   // signed out: nothing is written any more
  clearTimeout(me.dt);
  const now = draftSig();
  if (now === me.sig0) { if (me.drafted) { me.drafted = false; dropDraft(me.who, me.slot); } return; }
  if (now === me.dsig) return;
  me.dsig = now; me.drafted = true;
  saveDraft(me.who, me.slot, { v: 1, id: me.id, no: me.no, reqId: me.reqId, base: me.base || '', view: me.view, name: me.d.cust?.name || '', cid: me.d.customerId,
    d: me.d, layouts: allLayouts(), src: sources(me) });
}
/** The bill is saved on the server: its draft is not needed any more; later edits start a new one under the bill's id */
function draftDone(me, mark) {
  if (!me.slot) return;
  const store = me.store;
  clearTimeout(me.dt); dropDraft(me.who, me.slot);
  me.drafted = false; me.dsig = ''; me.sig0 = mark; me.base = '';
  me.slot = 'bill:' + me.id;
  store.billGet(me.id).then(r => { if (B === me && x.store() === store) { me.base = baseOf(r.bill); me.dsig = ''; draftSoon(); } }, () => { });   // what is saved now: a later draft can tell a foreign change
}
const ago = at => { const m = Math.max(0, Math.round((Date.now() - at) / 60000)); return m < 1 ? x.t('dr.now') : m < 60 ? x.t('dr.min', { n: m }) : m < 1440 ? x.t('dr.hour', { n: Math.round(m / 60) }) : x.t('dr.day', { n: Math.round(m / 1440) }); };
let ASK = null;
/** "Continue draft" / "Start new". Closing the question changes nothing: the draft stays. */
function askDraft(dr, fresh, changed = false) {
  ASK = { dr, fresh, store: x.store(), changed };
  const t = x.t, saved = !!dr.id;
  x.sheet({ title: t(changed ? 'dr.changedT' : 'dr.title'), cls: 'small', body: `<div class="dr-ask">${x.icon(changed ? 'alert' : 'history', 26)}<div>
      <b><bdi>${x.esc(dr.name || '—')}</bdi>${dr.no ? ` · <bdi dir="ltr">${x.esc(dr.no)}</bdi>` : ''}</b><small>${t('dr.saved', { x: ago(dr.at) })}</small></div></div>
      <p class="sh-text">${t(changed ? 'dr.changedQ' : saved ? 'dr.qSaved' : 'dr.q')}</p>`,
    foot: `<button type="button" class="btn ghost" data-act="bl-dr-new">${t(saved ? 'dr.openSaved' : 'dr.new')}</button><span class="sp"></span><button type="button" class="btn primary" data-act="bl-dr-go">${x.icon('edit', 16)}<span>${t('dr.go')}</span></button>` });
  x.onClose(() => { ASK = null; });
}
/** Continue: the server is asked first whether this bill already has a number (saved, or deleted meanwhile). */
async function resumeDraft(dr, sure = false) {
  const store = x.store(), cust = x.customer(dr.cid);
  if (!cust) return x.toast(x.t('dr.noCust'), 'err');
  let c;
  try { c = await store.billDraftCheck({ id: dr.id || '', reqId: dr.reqId || '', cid: dr.cid }); }
  catch (e) {
    if (x.store() === store) x.toast(x.t('dr.checkErr'), 'err');   // no answer: the draft stays as it is
    return false;
  }
  if (x.store() !== store) return;
  if (c.state === 'saved') {
    if (!sure && c.issued) {
      const rec = await store.billGet(c.id);
      if (x.store() !== store) return;
      if (dr.base !== baseOf(rec.bill)) return askDraft({ ...dr, id: c.id, no: c.no }, () => openSavedBill(c.id, 'new'), true);
    }
    await openSavedBill(c.id, dr);
    if (!dr.id) x.toast(x.t('dr.hasNo', { no: c.no }));
    return;
  }
  // 'free' = no number yet; 'deleted' = its number is used and stays used: the form becomes a NEW bill
  const next = c.state === 'deleted' ? { ...dr, id: '', no: '', base: '', reqId: newReq() } : dr;
  await openBill(cust, '', next);
  if (c.state === 'deleted') x.toast(x.t('dr.wasDeleted', { no: c.no || '' }), 'err');
}
/** Unfinished bills of this account on this device (Invoices page) */
export const billDrafts = async () => (await listDrafts(who())).filter(d => x.customer(d.cid));

/* ---------- v6.2 the source files of this bill: a bar above the form; a click shows the file next to the bill ---------- */
let fileHost = null, fileTop = [0, 0], srcAsk = '';
const wide = () => matchMedia('(min-width: 901px)').matches;
const myFile = id => (x.files?.() || []).find(f => f.id === id && f.customerId === B.d.customerId);
const fileShown = () => !!fileHost?.classList.contains('has-vw');
function startSources(src) { const s = srcRestore(src, myFile); B.pick = s.pick; B.up = s.up; B.lost = s.lost; }
/** Everything that can be opened, in bar order */
function srcItems() {
  return [...(B.pick?.ids || [])].map(myFile).filter(Boolean).map(f => ({ id: f.id, name: f.name, f }))
    .concat((B.up || []).map(u => ({ id: u.id, name: u.name, file: u.file })));
}
function srcHtml() {
  const t = x.t, items = srcItems(), lost = B.lost || [];
  if (!items.length && !lost.length) return '<div class="bl-src" id="blSrc" hidden></div>';
  const on = fileShown() ? B.shown : '';
  return `<div class="bl-src" id="blSrc" role="group" aria-label="${x.esc(t('src.title'))}"><b class="bl-src-t">${x.icon('folder', 15)}<span>${t('src.title')}</span></b><div class="bl-src-l">
    ${lost.map((l, k) => `<span class="bl-chip lost" title="${x.esc(l.name)}">${x.icon('alert', 15)}<span dir="auto">${x.esc(l.name || t('src.file'))}</span>${x.canEdit?.() ? `<button type="button" class="btn ghost sm" data-act="bl-src-again" data-k="${k}">${t('src.again')}</button>` : ''}<button type="button" class="icon-btn sm" data-act="bl-src-drop" data-k="${k}" aria-label="${x.esc(t('u.remove'))}">${x.icon('x', 13)}</button></span>`).join('')}
    ${items.map(i => `<button type="button" class="bl-chip${i.id === on ? ' on' : ''}" data-act="bl-src-open" data-id="${x.esc(i.id)}" aria-pressed="${i.id === on}" title="${x.esc(i.name)}">${x.icon('eye', 15)}<span dir="auto">${x.esc(i.name)}</span></button>`).join('')}</div>
    <input type="file" id="blSrcFile" accept="application/pdf,image/*" class="sr-only" tabindex="-1" aria-hidden="true" data-bl-again></div>`;
}
function paintSrc() { const el = $('#blSrc'); if (el && B) { const l = el.querySelector('.bl-src-l')?.scrollLeft || 0; el.outerHTML = srcHtml(); const n = $('#blSrc .bl-src-l'); if (n) n.scrollLeft = l; } }
function openSource(id) {
  const items = srcItems(), i = items.findIndex(f => f.id === id), me = B, dock = wide(); if (i < 0) return;
  if (dock && fileShown() && me.shown === id) return x.closeFile();   // the same chip again closes it
  if (dock) {
    if (!fileHost) {
      fileHost = document.createElement('div'); fileHost.className = 'bl-file'; fileHost.id = 'blFile';
      fileHost.addEventListener('scroll', e => { if (e.target.classList?.contains('vw-stage')) fileTop = [e.target.scrollTop, e.target.scrollLeft]; }, true);
    }
    $('#blFileSlot')?.append(fileHost);
  }
  me.shown = id;
  x.openFile(items, i, { host: dock ? fileHost : null, back: dock ? '' : x.t('src.back'),
    onShow: it => { if (B === me) { me.shown = it.id; fileTop = [0, 0]; paintSrc(); } },
    onGone: it => { if (B === me) { const f = items.find(z => z.id === it.id); if (f?.f && me.pick) { me.pick.ids.delete(it.id); (me.lost ||= []).push({ id: it.id, name: f.name, row: pickRow(it.id) }); paintSrc(); paintPick(); } } },
    onClose: () => { if (B === me) { paintSrc(); fit(); } } });
  paintSrc();
}
/** draw() replaces the whole sheet: the open file (pages, zoom, scroll) is carried over as it is */
function keepFile() { if (!fileShown()) return; const top = fileTop; $('#blFileSlot')?.append(fileHost); const st = fileHost.querySelector('.vw-stage'); if (st) st.scrollTo(top[1], top[0]); }
/** A device file for the bar only: never read by the AI again, so no field of the bill changes */
function addUpload(file) { const u = { id: 'u' + newReq().slice(0, 10), name: file.name || 'file', file }; (B.up ||= []).push(u); return u; }
function lostFound(k, file) { const l = B.lost?.[k]; if (!l) return; B.lost.splice(k, 1); const u = addUpload(file); draftSoon(); paintSrc(); openSource(u.id); }

/** Everything calculated from the form, or { err } (i18n key). */
function calc() {
  const d = B.d;
  try {
    const totals = billTotals(d.rows, { company: d.company, vatRate: d.vatRate });
    const start = d.rows.map(r => r.start).filter(Boolean).sort()[0] || d.issue;
    const edited = d.inst.map(i => ({ due: i?.due || undefined, pay: toSatang(i?.pay) ?? undefined }));
    const plan = instPlan({ totals, company: d.company, n: d.n, start, edited });
    return { totals, plan, part: k => instBill({ plan, totals, k, paidTyped: toSatang(d.part[k]?.paid), leftTyped: toSatang(d.part[k]?.left) }) };
  } catch (e) { return { err: e.key || 'bill.badAmount' }; }
}
export function viewModel(c = calc()) {
  const d = B.d, k = B.view === 'main' ? 0 : +B.view, no = B.no || 'BL-25xx-xxxx', plan = c.plan;
  const type = k ? 'part' : d.n > 1 ? 'inst' : 'full';
  return { type, company: d.company, vatRate: d.vatRate, no: k ? instNo(no, k) : no, issue: (k && d.part[k]?.issue) || d.issue,
    due: k ? plan.list[k - 1].due : d.n > 1 ? plan.list[0].due : d.due, cust: d.cust, insurer: d.insurer,
    rows: d.rows.map((r, i) => ({ ...r, ...c.totals.rows[i] })), totals: c.totals, inst: plan.list, part: k ? c.part(k) : null, bank: d.bank, issuer: d.issuer };
}

/* ---------- paid (saved bills only): the whole bill, or each instalment; a date per part, '' = not paid ---------- */
const STATUS_CLS = { paid: 'ok', partial: 'warn', unpaid: '' };
function payStatus() {
  const n = B.d.n, p = B.paid || {}, count = Array.from({ length: n }, (_, i) => p[i + 1]).filter(Boolean).length;
  return p.main || (n > 1 && count === n) || (n === 1 && p[1]) ? 'paid' : count ? 'partial' : 'unpaid';
}
function payHtml(c) {
  if (!B.id) return '';
  const t = x.t, d = B.d, p = B.paid || {}, edit = x.canEdit?.() && !B.payBusy, st = payStatus();
  const row = (key, label, amount, due) => {
    const on = p[key];
    return `<div class="bl-paid${on ? ' on' : ''}"><span class="bl-paid-l"><b>${label}</b><small>${[due ? `${t('inv.due')} <bdi>${x.fmtDay(due)}</bdi>` : '', on ? t('bill.paidOn', { d: `<bdi>${x.fmtDay(on)}</bdi>` }) : ''].filter(Boolean).join(' · ')}</small></span>
      ${amount != null ? `<span class="bl-paid-a">${fmt(amount)}</span>` : ''}
      ${B.payBusy === key ? `<span class="bl-saving" role="status"><span class="spin sm"></span>${t('bill.paySaving')}</span>` : edit ? (on ? `<button type="button" class="btn ghost sm" data-act="bl-paid" data-k="${key}" data-v="">${t('bill.undoPaid')}</button>`
        : `<button type="button" class="btn ghost sm bl-mark" data-act="bl-paid" data-k="${key}" data-v="1">${x.icon('check', 15)}<span>${t('inv.markPaid')}</span></button>`) : on ? x.icon('check', 17) : ''}</div>`;
  };
  const list = c.err ? [] : c.plan.list;
  const rows = d.n > 1 && !p.main ? list.map((l, i) => row(String(i + 1), `${t('bill.instK', { k: i + 1, n: d.n })}`, l.pay, l.due)).join('')
    : row('main', t('bill.whole'), c.err ? null : c.totals.payable, d.n > 1 ? '' : d.due);
  const all = d.n > 1 && B.payBusy === 'main' && !p.main ? `<p class="bl-saving" role="status"><span class="spin sm"></span>${t('bill.paySaving')}</p>` : d.n > 1 && edit && !p.main && st !== 'paid' ? `<button type="button" class="btn ghost sm block" data-act="bl-paid" data-k="main" data-v="1">${t('bill.allPaid')}</button>` : '';
  return `<fieldset class="fgroup bl-pay" id="blPayBox"><legend>${t('bill.payState')} <em class="pill st ${STATUS_CLS[st]}">${t('is.' + st)}</em>${B.payBusy ? ' <span class="spin sm" aria-hidden="true"></span>' : ''}</legend>${rows}${all}</fieldset>`;
}
async function setPaid(key, on) {
  if (!B?.id || B.payBusy || !x.canEdit?.()) return;
  const me = B, store = x.store(), date = on ? isoToday() : '';
  const send = { [key]: date };
  if (key === 'main' && !on) for (let k = 1; k <= me.d.n; k++) if (me.paid[k]) send[k] = '';   // "not paid" on the whole bill clears every part
  me.payBusy = key; paintPay();   // v5.7: the clicked row shows "Saving…" until Apps Script answers (a few seconds)
  try {
    const run = store.billStatus(me.id, send);
    paying.set(me.id, run);
    try { await run; } finally { if (paying.get(me.id) === run) paying.delete(me.id); }
    me.paid = { ...me.paid, ...send };
    if (x.store() === store) x.changed?.();   // lists refresh even if the sheet was closed meanwhile
    if (B !== me) return;
    x.toast(x.t(on ? 'bill.paidDone' : 'bill.unpaidDone'));
  } catch (er) { if (B === me) x.toast(x.t('bill.paidErr', { e: er.message || er.code || '' }), 'err'); }
  finally { if (B === me) { me.payBusy = false; paintPay(); } }
}
function paintPay() { const el = $('#blPayBox'); if (el && B) el.outerHTML = payHtml(calc()) || ''; }

/* ---------- form ---------- */
/** a field the AI filled keeps a mark until it is edited (low = the AI was not sure) */
const aiCls = path => B?.ai?.has(path) ? ` bl-ai${B.aiLow?.has(path) ? ' low' : ''}` : '';
const fld = (label, path, v, attrs = '') => `<label class="fld${aiCls(path)}"><span class="fl">${label}</span><input data-bl="${path}" value="${x.esc(v ?? '')}" ${attrs}></label>`;
const seg = (act, val, opts) => `<div class="seg">${opts.map(([v, l]) => `<button type="button" class="${String(v) === String(val) ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;

function rowCard(r, i, c) {
  const t = x.t, R = c.totals?.rows[i];
  const m = k => fld(t('bill.f.' + k), `rows.${i}.${k}`, r[k], `inputmode="decimal" dir="ltr" placeholder="${R ? fmt(k === 'final' ? R.payable : R[k]) : '0.00'}"`);
  return `<div class="bl-row"><div class="bl-row-h"><b><bdi>${x.esc(r.plate) || t('bill.row')}</bdi></b><span class="bl-pay" id="blPay${i}">${R ? fmt(R.payable) : ''}</span>
      <button type="button" class="icon-btn sm" data-act="bl-row-del" data-i="${i}" aria-label="${t('u.remove')}" ${B.d.rows.length < 2 ? 'disabled' : ''}>${x.icon('x', 15)}</button></div>
    <div class="bl-g3">${fld(t('cf.plate'), `rows.${i}.plate`, r.plate)}${fld(t('cf.policyNo'), `rows.${i}.policyNo`, r.policyNo, 'dir="ltr"')}${fld(t('cf.policyStart'), `rows.${i}.start`, r.start, 'type="date"')}${fld(t('cf.policyExpiry'), `rows.${i}.end`, r.end, 'type="date"')}${MONEY.filter(k => k !== 'wht' || B.d.company).map(m).join('')}</div>
    ${aiRowHtml(i)}
    <div class="bl-warn" id="blWarn${i}">${warnHtml(R)}</div></div>`;
}
/* ---------- read the amounts from the policy with AI (billAiRead): fills the form, nothing is saved before an export ---------- */
function aiRowHtml(i) {
  const t = x.t, busy = B.aiBusy === i, marked = [...(B.ai || [])].some(p => p.startsWith(`rows.${i}.`));
  if (!x.canEdit?.() || !x.store()?.billAiRead) return '';
  return `<div class="bl-airead">${marked ? `<p class="note">${x.icon('sparkle', 15)}<span>${t('bill.aiCheck')}</span></p>` : ''}
    <label class="btn ghost sm bl-aibtn${busy ? ' busy' : ''}"${B.aiBusy != null ? ' aria-disabled="true"' : ''}>${busy ? '<span class="spin sm"></span>' : x.icon('upload', 15)}<span>${t(busy ? 'bill.aiBusy' : 'bill.aiUpload')}</span>
      <input type="file" accept="application/pdf,image/*" multiple data-bl-ai="${i}" class="sr-only" ${B.aiBusy != null || B.pickBusy ? 'disabled' : ''}></label></div>`;
}

/* ---------- v5.7 choose the policy from the customer's saved files (grouped by vehicle and folder, preview) ---------- */
const MAX_PER_ROW = 8;   // billAiRead reads at most 8 files per request
function pickVehicles() { return x.allVehicles?.(B.d.customerId) || []; }
function pickRow(id) {
  const P = B.pick, f = (x.files?.() || []).find(z => z.id === id);
  if (Object.prototype.hasOwnProperty.call(P.rowOf, id)) return P.rowOf[id];
  return f ? rowFor(f, B.d.rows, pickVehicles()) : -1;
}
function pickOpen() {
  if (!B.pick || (!B.pick.ids.size && !B.pick.used)) {
    const sug = suggestPicks(x.files?.() || [], B.d.rows, pickVehicles(), B.d.customerId);
    B.pick = { open: true, ids: new Set(Object.keys(sug)), rowOf: { ...sug }, thumbs: {}, used: true };   // a suggestion keeps the row it was made for
  } else B.pick.open = true;
  paintPick(); draftSoon();
}
/** a row's name in the "For vehicle" list: plate + month (two records of one plate stay apart) */
function rowName(row, k) {
  const v = pickVehicles().find(i => i.id === row.vehicleId);
  return [row.plate || x.t('bill.row') + ' ' + (k + 1), v?.ym ? x.ymText(v.ym) : ''].filter(Boolean).join(' · ');
}
function pickTile(f, rows) {
  const t = x.t, P = B.pick, on = P.ids.has(f.id), r = on ? pickRow(f.id) : -1, url = P.thumbs[f.id] || f.thumb;
  const img = f.mime && /^image\//.test(f.mime) || /\.(jpe?g|png|webp)$/i.test(f.name || '');
  const thumb = url ? `<img src="${x.esc(url)}" alt="" loading="lazy">` : x.icon(img ? 'image' : 'file', 22);
  const when = (f.createdAt || f.at || '').slice(0, 10);
  return `<div class="bl-tile${on ? ' on' : ''}${on && r < 0 ? ' need' : ''}" data-id="${x.esc(f.id)}">
    <label class="bl-tile-main"><input type="checkbox" data-bl-pick="${x.esc(f.id)}" ${on ? 'checked' : ''} ${B.aiBusy != null || B.pickBusy ? 'disabled' : ''}>
      <span class="bl-thumb">${thumb}</span>
      <span class="bl-tt"><span class="bl-tname" dir="auto">${x.esc(f.name)}</span>${when ? `<small>${x.esc(x.fmtDay(when))}</small>` : ''}</span></label>
    <button type="button" class="icon-btn sm bl-tview" data-act="bl-pick-view" data-id="${x.esc(f.id)}" title="${t('bill.pickView')}" aria-label="${t('bill.pickView')}">${x.icon('eye', 16)}</button>
    ${on && (rows.length > 1 || r < 0) ? `<label class="fld bl-trow"><span class="fl">${t('bill.pickFor')}</span><select data-bl-pick-row="${x.esc(f.id)}" ${B.aiBusy != null || B.pickBusy ? 'disabled' : ''}>
      <option value="-1" ${r < 0 ? 'selected' : ''}>${t('bill.pickChoose')}</option>${rows.map((row, k) => `<option value="${k}" ${k === r ? 'selected' : ''}>${x.esc(rowName(row, k))}</option>`).join('')}</select></label>` : ''}
  </div>`;
}
function pickHtml() {
  const t = x.t;
  if (!x.canEdit?.() || !x.store()?.billAiRead) return '';
  const P = B.pick, rows = B.d.rows;
  if (!P?.open) {
    const n = (x.files?.() || []).filter(f => f.customerId === B.d.customerId).length;
    return `<div class="bl-pick" id="blPick"><div class="bl-pick-h">${x.icon('sparkle', 18)}<div><b>${t('bill.pickTitle')}</b><small>${t('bill.pickSub')}</small></div>
      <button type="button" class="btn primary sm" data-act="bl-pick-open" ${B.aiBusy != null || !n ? 'disabled' : ''}>${x.icon('folder', 15)}<span>${t('bill.pickOpen')}</span></button></div>
      ${n ? '' : `<p class="muted">${t('bill.pickNone')}</p>`}</div>`;
  }
  const groups = pickGroups(x.files?.() || [], pickVehicles(), B.d.customerId), lists = { folders: FOLDERS, cslots: CSLOTS };
  const gTitle = g => g.kind === 'vehicle' ? `<bdi dir="ltr">${x.esc(g.vehicle.plate || '—')}</bdi> · ${x.esc(x.ymText(g.vehicle.ym))}${rows.some(r => r.vehicleId === g.vehicle.id) ? ` <em class="bl-inbill">${t('bill.pickInBill')}</em>` : ''}`
    : t('bill.pickG.' + g.kind);
  const plan = readPlan(Object.fromEntries([...P.ids].map(id => [id, pickRow(id)])), rows.length);
  const n = P.ids.size, busy = B.aiBusy != null || !!B.pickBusy;
  return `<div class="bl-pick open" id="blPick"><div class="bl-pick-h">${x.icon('sparkle', 18)}<div><b>${t('bill.pickTitle')}</b><small>${t('bill.pickTip')}</small></div>
      <button type="button" class="icon-btn sm" data-act="bl-pick-close" aria-label="${t('btn.close')}">${x.icon('x', 16)}</button></div>
    <div class="bl-pick-list">${groups.length ? groups.map(g => `<section class="bl-pg"><h4>${g.kind === 'vehicle' ? x.icon('car', 15) : x.icon('folder', 15)}<span>${gTitle(g)}</span></h4>
      ${g.folders.map(fd => `<div class="bl-pf"><p class="bl-pf-h">${x.esc(folderTitle(g.kind, fd.slot, lists) || t('bill.pickG.other'))}</p>
        <div class="bl-tiles">${fd.files.map(f => pickTile(f, rows)).join('')}</div></div>`).join('')}</section>`).join('') : `<p class="muted">${t('bill.pickNone')}</p>`}</div>
    <div class="bl-pick-f"><span class="muted">${n ? t('bill.pickCount', { n, m: plan.plan.length }) : t('bill.pickZero')}</span><span class="sp"></span>
      <button type="button" class="btn primary" data-act="bl-pick-read" ${!n || busy ? 'disabled' : ''}>${busy ? '<span class="spin sm"></span>' : x.icon('sparkle', 16)}<span>${t(busy ? 'bill.aiBusy' : 'bill.pickRead')}</span></button></div>
  </div>`;
}
function paintPick() {
  const el = $('#blPick'); if (!el || !B) return;
  const top = el.querySelector('.bl-pick-list')?.scrollTop || 0, a = document.activeElement, focus = el.contains(a) ? (a.dataset.blPick ? `[data-bl-pick="${CSS.escape(a.dataset.blPick)}"]` : a.dataset.blPickRow ? `[data-bl-pick-row="${CSS.escape(a.dataset.blPickRow)}"]` : '') : '';
  el.outerHTML = pickHtml();
  const list = $('#blPick .bl-pick-list'); if (list) list.scrollTop = top;   // ticking a file keeps the list where it was
  if (focus) $('#blPick ' + focus)?.focus();
  pickThumbs();
  paintSrc();
}
/** Thumbnails of the shown tiles (cloud only; this device shows an icon). Memory only, like the app's tiles. */
const TH_BATCH = 24;   // the cloud store fetches at most 24 new thumbnails per call
async function pickThumbs() {
  const me = B; if (!me?.pick?.open || !x.thumbs) return;
  const ids = [...document.querySelectorAll('#blPick .bl-tile[data-id]')].map(e => e.dataset.id).filter(id => !(id in me.pick.thumbs) && !(x.files?.() || []).find(f => f.id === id)?.thumb);
  if (!ids.length) return;
  ids.forEach(id => { me.pick.thumbs[id] = ''; });
  try {
    const got = await x.thumbs(ids.slice(0, TH_BATCH)) || {};
    if (B !== me) return;
    let any = false;
    for (const [id, url] of Object.entries(got)) if (url) { me.pick.thumbs[id] = url; any = true; }
    if (any) for (const [id, url] of Object.entries(got)) {
      const box = document.querySelector(`#blPick .bl-tile[data-id="${CSS.escape(id)}"] .bl-thumb`);
      if (box && url) box.innerHTML = `<img src="${x.esc(url)}" alt="" class="fadein">`;
    }
    if (ids.length > TH_BATCH) { ids.slice(TH_BATCH).forEach(id => { delete me.pick.thumbs[id]; }); pickThumbs(); }
  } catch (e) { /* thumbnails are optional */ }
}
async function pickRead() {
  const me = B, P = me?.pick; if (!P || me.aiBusy != null || !P.ids.size) return;
  const { plan, missing } = readPlan(Object.fromEntries([...P.ids].map(id => [id, pickRow(id)])), me.d.rows.length);
  if (missing.length) { paintPick(); return x.toast(x.t('bill.pickNeedRow'), 'err'); }
  if (plan.some(p => p.ids.length > MAX_PER_ROW)) return x.toast(x.t('bill.pickMax', { n: MAX_PER_ROW }), 'err');
  if (me.ex.busy) return;
  me.pickBusy = true;   // v5.7: export waits until every row is read (no gap between rows)
  try {
    for (const p of plan) {
      if (B !== me) return;
      await aiRead(p.row, [], p.ids, true);
    }
  } finally { me.pickBusy = false; }
  if (B === me) { me.pick.open = false; redraw(); }
}
async function aiRead(i, files, savedIds = [], fromPick = false) {
  if (!B || B.aiBusy != null || B.ex.busy || (B.pickBusy && !fromPick) || (!files.length && !savedIds.length) || !B.d.rows[i]) return;
  if (files.length > MAX_PER_ROW || savedIds.length > MAX_PER_ROW) return x.toast(x.t('bill.pickMax', { n: MAX_PER_ROW }), 'err');   // Apps Script reads at most 8
  const me = B, store = x.store(), s = set();
  me.aiBusy = i; redraw();
  try {
    if (savedIds.length) {   // v5.7: files picked from this customer's saved files (downloaded to memory only)
      files = [];
      for (const id of savedIds) {
        const f = (x.files?.() || []).find(z => z.id === id && z.customerId === me.d.customerId && readable(z));   // only this customer's PDFs / photos
        if (!f) continue;
        const blob = await store.getBlob(f.id);
        if (B !== me || x.store() !== store) return;
        const good = t => /^(application\/pdf|image\/)/.test(t || '');
        const type = good(f.mime) ? f.mime : good(blob.type) ? blob.type : /\.pdf$/i.test(f.name) ? 'application/pdf' : /\.png$/i.test(f.name) ? 'image/png' : /\.webp$/i.test(f.name) ? 'image/webp' : 'image/jpeg';
        files.push(new File([blob], f.name, { type }));
      }
      if (!files.length) return;
    }
    const target = me.d.rows[i];
    const res = await store.billAiRead(await prepare(files));
    if (B !== me || x.store() !== store) return;
    if (me.d.rows[i] !== target) return x.toast(x.t('bill.aiNothing'), 'err');   // the row changed meanwhile: nothing is written
    const { row, insurer, cust, low } = billFromAi(res);
    const d = me.d, keys = Object.keys(row);
    if (!keys.length && !insurer.name) return x.toast(x.t('bill.aiNothing'), 'err');
    const other = insurer.name && d.insurer.name && insurerKey(d.insurer.name, s.insurers) !== insurerKey(insurer.name, s.insurers) && d.rows.some((r, k) => k !== i && (r.vehicleId || r.plate || r.net));
    if (other && !await confirmInsurer()) return;
    me.ai ||= new Set(); me.aiLow ||= new Set();
    const mark = (path, key) => { me.ai.add(path); if (low.includes(key)) me.aiLow.add(path); else me.aiLow.delete(path); };
    for (const k of keys) { d.rows[i][k] = row[k]; mark(`rows.${i}.${k}`, 'row.' + k); }
    if (keys.some(k => ['net', 'stamp', 'vat', 'total'].includes(k))) d.rows[i].final = '';   // a typed final amount belonged to the old figures
    if (insurer.name) {
      const hit = insurerOf(insurer.name, s.insurers);
      const next = hit ? { ...hit } : { name: insurer.name, address: insurer.address || '', taxId: insurer.taxId || '' };
      for (const k of ['name', 'address', 'taxId']) if (next[k] && next[k] !== d.insurer[k]) { d.insurer[k] = next[k]; mark(`insurer.${k}`, hit ? '' : 'insurer.' + k); }
      d.rows[i].insurer = next.name;
      me.newIns = hit ? null : next;
    }
    for (const k of ['name', 'address']) if (cust[k] && !String(d.cust[k] || '').trim()) { d.cust[k] = cust[k]; mark(`cust.${k}`, 'cust.' + k); }
    x.toast(x.t('bill.aiDone'));
  } catch (e) {
    if (B === me && e?.code !== 'ai_cancel') x.toast(e?.key ? x.t(e.key) : x.aiErr(e), 'err');
  } finally { if (B === me) { me.aiBusy = null; redraw(); } }
}
function newInsHtml() {
  const n = B.newIns;
  if (!n || insurerKey(n.name) !== insurerKey(B.d.insurer.name) || insurerOf(n.name, set().insurers)) return '';
  return `<div class="note bl-newins">${x.icon('info', 15)}<span>${x.t('bill.insNew')}</span>${x.admin?.() ? `<button type="button" class="btn ghost sm" data-act="bl-ins-add">${x.icon('plus', 15)}<span>${x.t('bill.insAdd')}</span></button>` : ''}</div>`;
}
function warnHtml(R) {
  if (!R) return '';
  const list = R.warn.some(w => w.f === 'net') ? R.warn.filter(w => w.f === 'net') : R.warn;
  return list.map(w => `<p class="note warn">${x.icon('alert', 15)}<span>${w.f === 'net' ? x.t('bill.w.net') : x.t(w.f === 'final' ? 'bill.w.final' : 'bill.w.diff', { f: x.t('bill.f.' + w.f), a: `<bdi>${fmt(w.got)}</bdi>`, b: `<bdi>${fmt(w.calc)}</bdi>` })}</span></p>`).join('');
}
function instForm(c) {
  const t = x.t, d = B.d;
  if (d.n < 2) return '';
  const k = B.view === 'main' ? 0 : +B.view, p = k && !c.err ? c.part(k) : null;
  return `${Array.from({ length: d.n }, (_, i) => { const L = c.plan?.list[i]; return `<div class="bl-inst"><b>${i + 1}</b>${fld(t('bill.instDue'), `inst.${i}.due`, d.inst[i]?.due || L?.due, 'type="date"')}${fld(t('bill.instPay'), `inst.${i}.pay`, d.inst[i]?.pay, `inputmode="decimal" dir="ltr" placeholder="${L ? fmt(L.pay) : ''}"`)}</div>`; }).join('')}
    <div id="blDiff">${diffHtml(c)}</div>
    <span class="fl">${t('bill.which')}</span>${seg('bl-view', B.view, [['main', t('bill.main')], ...Array.from({ length: d.n }, (_, i) => [i + 1, `${i + 1}/${d.n}`])])}
    ${p ? `<div class="bl-g3">${fld(t('bill.partIssue'), `part.${k}.issue`, d.part[k]?.issue || d.issue, 'type="date"')}${fld(t('bill.partPaid'), `part.${k}.paid`, d.part[k]?.paid, `inputmode="decimal" dir="ltr" placeholder="${fmt(p.paid)}"`)}${fld(t('bill.partLeft'), `part.${k}.left`, d.part[k]?.left, `inputmode="decimal" dir="ltr" placeholder="${fmt(p.left)}"`)}</div>` : ''}`;
}
function diffHtml(c) {
  if (c.err) return '';
  const k = B.view === 'main' ? 0 : +B.view;
  return (c.plan.diff ? `<p class="note warn">${x.icon('alert', 15)}<span>${x.t('bill.w.inst', { a: `<bdi>${fmt(c.plan.sum)}</bdi>`, b: `<bdi>${fmt(c.totals.payable)}</bdi>` })}</span></p>` : '')
    + (k && c.part(k).warn ? `<p class="note warn">${x.icon('alert', 15)}<span>${x.t('bill.w.part')}</span></p>` : '');
}
function sumHtml(c) {
  if (c.err) return `<p class="ferr">${x.icon('alert', 15)} ${x.t(c.err)}</p>`;
  const T = c.totals;
  return `<div><span>${x.t('bill.f.total')}</span><b>${fmt(T.total)}</b></div>${B.d.company ? `<div><span>${x.t('bill.f.wht')}</span><b>${fmt(T.wht)}</b></div>` : ''}<div class="tot"><span>${x.t('bill.payable')}</span><b>${fmt(T.payable)}</b></div>`;
}

function draw() {
  const t = x.t, d = B.d, c = calc(), s = set(), used = new Set(d.rows.map(r => r.vehicleId));
  const free = x.vehicles(d.customerId).filter(v => !used.has(v.id));
  x.sheet({ title: B.no ? x.t('bill.reopen', { no: `<bdi dir="ltr">${x.esc(B.no)}</bdi>` }) : t('bill.title'), sub: x.esc(d.cust.name), cls: 'bill', body: `
    <div class="seg bl-tabs"><button class="${B.tab === 'edit' ? 'on' : ''}" data-act="bl-tab" data-v="edit">${t('inv.tabEdit')}</button><button class="${B.tab === 'pv' ? 'on' : ''}" data-act="bl-tab" data-v="pv">${t('inv.tabPreview')}</button></div>
    ${srcHtml()}
    <div class="bl-cols" data-tab="${B.tab}"><form class="form bl-form" data-form="invoice" id="blForm" novalidate>
      <fieldset class="fgroup"><legend>${t('g.customer')}</legend>${seg('bl-co', d.company ? 1 : 0, [[1, t('bill.company')], [0, t('bill.personal')]])}
        ${fld(t('cf.name'), 'cust.name', d.cust.name)}<label class="fld${aiCls('cust.address')}"><span class="fl">${t('cf.address')}</span><textarea data-bl="cust.address" rows="2">${x.esc(d.cust.address)}</textarea></label></fieldset>
      <fieldset class="fgroup"><legend>${t('bill.doc')}</legend><div class="fgrid">${fld(t('inv.issue'), 'issue', d.issue, 'type="date"')}${fld(t('inv.due'), 'due', d.due, 'type="date"')}</div></fieldset>
      <fieldset class="fgroup"><legend>${t('cf.insurer')}</legend>${fld(t('cf.name'), 'insurer.name', d.insurer.name, 'list="blIns"')}<datalist id="blIns">${s.insurers.map(i => `<option value="${x.esc(i.name)}">`).join('')}</datalist>
        <label class="fld${aiCls('insurer.address')}"><span class="fl">${t('cf.address')}</span><textarea data-bl="insurer.address" rows="2">${x.esc(d.insurer.address)}</textarea></label>${fld(t('bill.taxId'), 'insurer.taxId', d.insurer.taxId, 'dir="ltr" inputmode="numeric"')}${newInsHtml()}</fieldset>
      <fieldset class="fgroup"><legend>${t('bill.rows')} (${d.rows.length})</legend>${pickHtml()}${d.rows.map((r, i) => rowCard(r, i, c)).join('')}
        ${free.length ? `<label class="fld"><span class="fl">${t('bill.addVehicle')}</span><select data-bl-add><option value="">—</option>${free.map(v => `<option value="${x.esc(v.id)}">${x.esc(x.vehLabel(v))}</option>`).join('')}</select></label>` : ''}
        <button type="button" class="btn ghost block" data-act="bl-row-add">${x.icon('plus', 17)}<span>${t('bill.addRow')}</span></button></fieldset>
      <fieldset class="fgroup"><legend>${t('bill.inst')}</legend>${seg('bl-n', d.n, Array.from({ length: s.maxInst }, (_, i) => [i + 1, i ? i + 1 : t('bill.once')]))}${instForm(c)}</fieldset>
      <fieldset class="fgroup"><legend>${t('bill.bank')}</legend>${s.banks.length ? `<select data-bl-bank>${s.banks.map((b, i) => `<option value="${i}" ${b.id === d.bank.id ? 'selected' : ''}>${x.esc(b.label)}</option>`).join('')}</select>` : `<p class="muted">${t('bill.noBank')}</p>`}</fieldset>
      <div class="totals" id="blSum">${sumHtml(c)}</div>
      ${payHtml(c)}
    </form><div class="bl-fileslot" id="blFileSlot"></div><div class="bl-pv"><div class="bl-pvtop">${editorBar()}${zoomBar()}</div><div class="bl-scroll" id="blScroll"><div class="bill-host" id="blHost"></div></div></div></div>`,
    foot: footHtml() });
  x.onClose(endBill);
  keepFile();
  $('.sheet.bill')?.classList.toggle('bl-full', FULL);
  preview();
}

/* ---------- preview size: the whole A4 page by default; positions stay in A4 px, so the editor works at every size ---------- */
const ZOOMS = ['page', 'width', '100'];
let ZOOM = (() => { try { const z = localStorage.getItem('by_bill_zoom'); return ZOOMS.includes(z) ? z : 'page'; } catch { return 'page'; } })();
let FULL = false;
const phone = () => matchMedia('(max-width: 900px)').matches;
const FULL_SVG = on => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${on
  ? '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>' : '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'}</svg>`;
function zoomBar() {
  const t = x.t, lab = { page: t('bill.zPage'), width: t('bill.zWidth'), 100: '100%' };
  return `<div class="bl-zoom" role="group" aria-label="${x.esc(t('bill.zoom'))}"><div class="seg">${ZOOMS.map(z => `<button type="button" class="${z === ZOOM ? 'on' : ''}" aria-pressed="${z === ZOOM}" data-act="bl-zoom" data-v="${z}">${lab[z]}</button>`).join('')}</div>
    <button type="button" class="icon-btn sm bl-fullb" data-act="bl-full" aria-pressed="${FULL}" title="${x.esc(t(FULL ? 'bill.fullExit' : 'bill.full'))}" aria-label="${x.esc(t(FULL ? 'bill.fullExit' : 'bill.full'))}">${FULL_SVG(FULL)}</button></div>`;
}
/** Scale of the sheets: fit the whole page (width AND height) / the width / 100 %. The phone always fits the width. */
function fit() {
  const sc = $('#blScroll'), host = $('#blHost'); if (!sc || !host) return;
  const cs = getComputedStyle(sc), mode = phone() && !FULL ? 'width' : ZOOM;
  const w = sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = sc.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  let k = mode === '100' ? 1 : w / PAGE.w;
  if (mode === 'page' && h > 0) k = Math.min(k, h / PAGE.h);
  k = Math.max(.15, Math.floor(k * 1000) / 1000);
  host.style.setProperty('--bill-k', k);
  host.dataset.zoom = mode;
}
function setZoom(z) {
  if (!ZOOMS.includes(z)) return;
  ZOOM = z; try { localStorage.setItem('by_bill_zoom', z); } catch { }
  const bar = $('.bl-zoom'); if (bar) bar.outerHTML = zoomBar();
  fit(); const sc = $('#blScroll'); if (sc) sc.scrollTo(0, 0);
}
function setFull(on) {
  FULL = !!on;
  $('.sheet.bill')?.classList.toggle('bl-full', FULL);
  const bar = $('.bl-zoom'); if (bar) bar.outerHTML = zoomBar();
  fit();
}
/** Redraw without losing the scroll position of the form (the whole sheet on the phone). */
function endBill() { draftNow(); clearTimeout(B?.dt); if (fileShown()) x.closeFile(); srcAsk = ''; B = null; FULL = false; stopEditor(); ro?.disconnect(); ro = null; cancelAnimationFrame(raf); raf = 0; }
function redraw() {
  const top = $('#blForm')?.scrollTop || 0, sh = $('.sheet.bill')?.scrollTop || 0;
  draw();
  if ($('#blForm')) $('#blForm').scrollTop = top;
  if ($('.sheet.bill')) $('.sheet.bill').scrollTop = sh;
}
function preview() {
  draftSoon();
  if (raf) return;
  raf = requestAnimationFrame(async () => {
    try { await billFonts(); } catch { /* offline: the fallback font is used */ }
    raf = 0;
    const host = $('#blHost'); if (!B || !host) return;
    const c = calc(); if (c.err) { host.innerHTML = `<p class="ferr">${x.icon('alert', 15)} ${x.t(c.err)}</p>`; return; }   // never an old bill
    const vm = viewModel(c);
    renderBill(host, vm, layoutOf(vm.type));
    fit();
    markEditor(vm.type);
    if (B.no && !B.ex.busy) paintFoot();   // "changed since the last export"
    const sc = $('#blScroll');
    if (sc && ro?.el !== sc) { ro?.disconnect(); ro = new ResizeObserver(() => fit()); ro.el = sc; ro.observe(sc); }
  });
}
/** After typing: only the calculated parts change, the field keeps the focus. */
function refresh() {
  const c = calc();
  $('#blSum').innerHTML = sumHtml(c);
  paintPay();
  if ($('#blDiff')) $('#blDiff').innerHTML = diffHtml(c);
  if (c.err) return preview();
  B.d.rows.forEach((r, i) => {
    const R = c.totals.rows[i], w = $('#blWarn' + i), p = $('#blPay' + i);
    if (w) w.innerHTML = warnHtml(R);
    if (p) p.textContent = fmt(R.payable);
    for (const k of MONEY) { const el = $(`[data-bl="rows.${i}.${k}"]`); if (el) el.placeholder = fmt(k === 'final' ? R.payable : R[k]); }
  });
  c.plan.list.forEach((l, i) => {
    const el = $(`[data-bl="inst.${i}.pay"]`); if (el) el.placeholder = fmt(l.pay);
    const du = $(`[data-bl="inst.${i}.due"]`); if (du && !B.d.inst[i]?.due && du !== document.activeElement) du.value = l.due;
  });
  preview();
}

function onInput(el) {
  const path = el.dataset?.bl; if (!path || !B) return;
  const d = B.d, ks = path.split('.');
  let o = d;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]] ??= {};
  o[ks.at(-1)] = el.value;
  if (B.ai?.delete(path)) { B.aiLow?.delete(path); el.closest('.fld')?.classList.remove('bl-ai', 'low'); }   // checked by the user
  if (path === 'due') d.dueTyped = true;
  if (path === 'issue' && !d.dueTyped) { d.due = dueDefault(d.issue, set().creditDays); const f = $('[data-bl="due"]'); if (f) f.value = d.due; }
  if (path === 'insurer.name') {
    const hit = insurerOf(el.value, set().insurers);
    if (hit) for (const k of ['address', 'taxId']) { d.insurer[k] = hit[k]; const f = $(`[data-bl="insurer.${k}"]`); if (f) f.value = hit[k]; }
  }
  refresh();
}
async function onChange(el) {
  if (!B) return;
  if (el.matches?.('input[data-bl-pick]')) { const P = B.pick; if (!P) return; const id = el.dataset.blPick; if (el.checked) P.ids.add(id); else { P.ids.delete(id); delete P.rowOf[id]; } if (el.checked && srcAsk) { B.lost = (B.lost || []).filter(l => l.id !== srcAsk); srcAsk = ''; } paintPick(); draftSoon(); return; }
  if (el.matches?.('select[data-bl-pick-row]')) { if (B.pick) { B.pick.rowOf[el.dataset.blPickRow] = +el.value; paintPick(); draftSoon(); } return; }
  if (el.matches?.('input[data-bl-again]')) { const file = el.files?.[0]; el.value = ''; if (file) lostFound(B.again, file); return; }
  if (el.matches?.('input[data-bl-ai]')) { const files = [...(el.files || [])]; el.value = ''; if (files.length <= MAX_PER_ROW && B.aiBusy == null && !B.ex.busy) files.forEach(addUpload); aiRead(+el.dataset.blAi, files); return; }
  if (el.matches?.('[data-bl-add]')) {
    if (B.aiBusy != null || B.pickBusy) { el.value = ''; return x.toast(x.t('bill.aiBusy'), 'err'); }   // v5.7: a late AI answer must land on its own row
    const v = x.vehicles(B.d.customerId).find(i => i.id === el.value); if (!v) return;
    const a = insurerKey(v.insurer, set().insurers), b = insurerKey(B.d.insurer.name, set().insurers);
    if (a && b && a !== b && !await confirmInsurer()) { el.value = ''; return; }
    if (a && !b) B.d.insurer = { name: v.insurer, address: '', taxId: '', ...(insurerOf(v.insurer, set().insurers) || {}) };
    if (B.d.rows.length === 1 && !B.d.rows[0].vehicleId && !B.d.rows[0].plate) B.d.rows = [];
    B.d.rows.push(rowOf(v)); redraw();
  } else if (/^rows\.\d+\.policyNo$/.test(el.dataset?.bl || '')) {   // typed / pasted with the branch prefix: the bill shows it without
    const i = +el.dataset.bl.split('.')[1], s = policyNoShort(el.value);
    if (B.d.rows[i] && s !== el.value) { B.d.rows[i].policyNo = el.value = s; preview(); }
  } else if (el.dataset?.bl === 'insurer.name') {   // short name typed: the bill prints the full registered name
    const hit = insurerOf(el.value, set().insurers);
    if (hit) { B.d.insurer.name = el.value = hit.name; preview(); }
  } else if (el.matches?.('[data-bl-bank]')) { B.d.bank = { ...set().banks[+el.value] }; preview(); }
}
/* ---------- export + save (phase 6): every export saves the bill and its ONE PDF per number; PNG / Word are only downloaded ---------- */
const FMTS = ['pdf', 'png', 'docx'];
const FL = { pdf: 'bill.exPdf', png: 'bill.exPng', docx: 'bill.exDocx' };
const sig = () => JSON.stringify([B.d, allLayouts()]);
const fmtBtn = f => `<button type="button" class="btn ${f === 'pdf' ? 'primary' : 'ghost'}" data-act="bl-ex-go" data-f="${f}">${x.t(FL[f])}</button>`;
function footHtml() {
  const t = x.t, E = B.ex, local = x.store()?.kind === 'local';
  const close = `<button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>`;
  if (E.busy) return `<span class="bl-exst" role="status"><span class="spin sm"></span><span>${t('bill.exBusy', { f: t(FL[E.busy]) })}</span></span><span class="sp"></span>`;
  const no = B.no ? `<span class="bl-exst"><b dir="ltr">${x.esc(B.no)}</b>${B.sig && B.sig !== sig() ? `<small>${t('bill.changedAfter')}</small>` : ''}</span>` : `<span class="bl-exst"><small>${t('bill.noNo')}</small></span>`;
  if (E.open) return `<div class="bl-ex"><p class="muted">${t(local ? 'bill.exHintLocal' : 'bill.exHint')}</p><div class="bl-exb">${FMTS.map(fmtBtn).join('')}</div></div><span class="sp"></span>${close}`;
  if (E.done.length) return `<div class="bl-ex">${no}<div class="bl-exb"><small>${t('bill.exAlso')}</small>${FMTS.filter(f => !E.done.includes(f)).map(fmtBtn).join('')}</div></div><span class="sp"></span>${close}`;
  const del = B.id && x.canDelete?.() ? `<button type="button" class="btn danger-ghost bl-del" data-act="bl-del" title="${x.esc(t('bill.del'))}">${x.icon('trash', 16)}<span>${t('bill.del')}</span></button>` : '';
  return `${no}${del}<span class="sp"></span>${close}<button type="button" class="btn primary" data-act="bl-ex">${x.icon('download', 17)}<span>${t('bill.export')}</span></button>`;
}
function paintFoot() { const f = $('.sheet.bill .sh-actions.foot'); if (f && B) f.innerHTML = footHtml(); }
/** What is saved: the form as typed; the instalment due dates as shown (the reminders use them), amounts only when typed. */
/** v5.7: an amount typed with Thai / Persian digits or 3 decimals is saved as the PDF shows it (latin, 2 decimals) */
function money(v) {
  try { const s = toSatang(v); return s == null ? '' : fmt(s).replace(/,/g, ''); } catch (e) { return v ?? ''; }
}
/** A deep copy: the PDF, both saves and the "saved" mark use the same snapshot, even if the form is edited meanwhile */
function data() {
  const c = calc(), inst = B.d.n > 1 ? Array.from({ length: B.d.n }, (_, i) => ({ due: B.d.inst[i]?.due || c.plan?.list[i]?.due || '', pay: money(B.d.inst[i]?.pay || '') })) : [];
  const d = JSON.parse(JSON.stringify({ ...B.d, inst, layouts: allLayouts(), prb: false, ...(srcRecord(sources(B)).length ? { src: srcRecord(sources(B)) } : {}) }));
  for (const r of d.rows || []) for (const k of MONEY) if (k in r) r[k] = money(r[k]);
  return d;
}
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
/** The bill at scale 1, off screen (the exports measure it); the editor's marks are not on it. */
async function renderOff(vm) {
  try { await billFonts(); } catch { /* measured with the fallback font */ }
  const host = document.createElement('div');
  host.className = 'bill-host';
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:794px;max-width:none;pointer-events:none;--bill-k:1';
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  renderBill(host, vm, layoutOf(vm.type));
  await Promise.all([...host.querySelectorAll('img')].map(i => i.decode().catch(() => { })));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  return { list: [...host.querySelectorAll('.bill-sheet')], done: () => host.remove() };
}
async function logoBytes() {
  const blob = await (await fetch(LOGO)).blob(), bmp = await createImageBitmap(blob);
  const r = { logoPng: new Uint8Array(await blob.arrayBuffer()), logoW: bmp.width, logoH: bmp.height }; bmp.close?.(); return r;
}
function fileName(no) {
  const d = B.d, r = d.rows.find(w => w.vehicleId) || d.rows[0] || {}, v = (x.allVehicles?.(d.customerId) || x.vehicles(d.customerId)).find(i => i.id === r.vehicleId);
  const month = +String(v?.ym || '').slice(5, 7) || +String(d.issue || '').slice(5, 7) || new Date().getMonth() + 1;
  return billName({ plate: r.plate || '', customer: x.customer(d.customerId) || d.cust.name, month, no });
}
async function doExport(f) {
  if (!B || B.ex.busy) return;
  if (B.aiBusy != null || B.pickBusy) return x.toast(x.t('bill.aiBusy'), 'err');   // v5.7: never export while the AI is still filling the form
  if (!exportReady()) return;
  const c = calc(); if (c.err) return x.toast(x.t(c.err), 'err');
  const me = B, store = x.store();
  B.ex.busy = f; B.ex.open = false; paintFoot();
  let off = null, ok = false;
  try {
    for (const r of me.d.rows) if (r.vehicleId) r.vehicleId = await x.realVid(r.vehicleId, me.d.customerId);   // the PDF goes into a real vehicle folder 4
    if (B !== me) return;
    if (!B.no) { const r = await store.billSave({ reqId: B.reqId, bill: data(), view: 'main', name: '', pdf: '' }); if (B !== me) return; B.id = r.id; B.no = r.no; }
    const vm = viewModel(calc()), saved = data(), mark = sig(), dmark = draftSig(), view = B.view === 'main' ? 'main' : String(B.view), name = fileName(vm.no);   // PDF, record and "saved" mark: one snapshot
    off = await renderOff(vm);
    const ex = await import('./billexport.js');
    const pdf = await ex.exportPdf(off.list, { title: vm.no });
    if (B !== me) return;   // closed or another bill opened meanwhile: nothing is saved from a stale screen
    try {
      await store.billSave({ id: me.id, reqId: me.reqId, bill: saved, view, name, pdf: await b64(pdf.blob) });
      if (B === me) { B.sig = mark; draftDone(me, dmark); }   // edits made during the export stay marked as not saved
      x.toast(x.t(store.kind === 'local' ? 'bill.saved' : 'bill.savedPdf', { no: '⁦' + vm.no + '⁩' }));   // toast escapes; LTR isolate for the number
    } catch (er) { x.toast(x.t('bill.saveErr', { e: er.message || er.code || '' }), 'err'); }   // the download still works
    if (pdf.mode === 'image') x.toast(x.t('bill.pdfImage'));
    const base = name.replace(/\.pdf$/i, '');
    if (f === 'pdf') x.download(pdf.blob, base + '.pdf');
    else if (f === 'png') { const pngs = await ex.exportPng(off.list); pngs.forEach((b, i) => x.download(b, base + (pngs.length > 1 ? ` (${i + 1})` : '') + '.png')); }
    else { const { billDocx } = await import('./billdocx.js'); x.download(await billDocx(vm, layoutOf(vm.type), await logoBytes()), base + '.docx'); }
    ok = true;
    x.changed?.();
  } catch (er) { x.toast(x.t('bill.exErr', { e: er.message || er.code || '' }), 'err'); }
  finally {
    off?.done();
    if (B === me) { B.ex.busy = ''; if (ok) B.ex.done = [f]; redraw(); }
  }
}

function exportReady() {
  try {
    if (missingWhtNet(B.d.rows, B.d.company)) { x.toast(x.t('bill.whtNetRequired'), 'err'); return false; }
    return true;
  } catch (e) { x.toast(x.t(e.key || 'bill.badAmount'), 'err'); return false; }
}
/* ---------- v5.8.1 delete a saved bill: admin only (Code.gs billDelete), soft delete, the owner restores it in Trash & History.
   The number is never given again. Used by the saved-bill window and by the bills list (data-* of the row). ---------- */
let deleting = false;
export async function deleteBill(info) {   // { id, no, payable (satang), status }
  const t = x.t, me = B, inWin = !!(me && me.id === info.id), store = x.store();
  if (deleting || !x.canDelete?.() || !info.id) return;
  if (inWin && (me.payBusy || me.ex.busy || me.aiBusy != null || me.pickBusy)) return x.toast(t('bill.aiBusy'), 'err');
  if (inWin) x.onClose(null);   // the confirmation temporarily replaces the bill sheet
  let amt = '';
  try { amt = fmt(info.payable || 0); } catch (e) { amt = ''; }
  const warn = info.status === 'paid' ? 'bill.delPaid' : info.status === 'partial' ? 'bill.delPartial' : '';
  const q = t('bill.delQ', { no: `<b dir="ltr">${x.esc(info.no)}</b>`, amt: `<b class="amt">${x.esc(amt)}</b>` })
    + (warn ? `<span class="bl-delwarn">${x.icon('alert', 16)}<span>${t(warn)}</span></span>` : '') + `<span class="bl-delsoft">${x.delTip()}</span>`;
  const ok = await x.confirm(q, t('bill.del'));
  if (x.store() !== store) return;
  if (!ok) { if (inWin && B === me) draw(); return; }
  deleting = true;
  x.toast(t('bill.deleting'));
  try {
    await store.billDelete(info.id, info.no);
    if (inWin && B === me) { clearTimeout(me.dt); me.slot = ''; endBill(); }
    dropDraft(who(), 'bill:' + info.id);
    x.changed?.();
    if (x.store() === store) x.toast(t('bill.delDone', { no: info.no }));
  } catch (e) {
    if (x.store() !== store) return;
    if (e?.code === 'deleted' || e?.code === 'not_found') { if (inWin && B === me) endBill(); x.changed?.(); x.toast(t('bill.delGone'), 'err'); }
    else { if (inWin && B === me) draw(); x.toast(t('bill.delErr', { e: e?.message || e?.code || '' }), 'err'); }
  } finally { deleting = false; }
}
const ACTS = {
  async 'bl-dr-go'(el) { const a = ASK; if (!a || a.store !== x.store()) return; ASK = null; x.onClose(null); el.disabled = true;
    if (await resumeDraft(a.dr, a.changed) === false && el.isConnected) { el.disabled = false; ASK = a; x.onClose(() => { ASK = null; }); } },
  async 'bl-dr-new'() { const a = ASK; if (!a || a.store !== x.store()) return; ASK = null; x.onClose(null); await dropDraft(who(), a.dr.slot); return a.fresh(); },
  async 'bl-dr-open'(el) { const dr = await loadDraft(who(), el.dataset.slot); return dr ? resumeDraft(dr) : x.changed?.(); },
  async 'bl-dr-del'(el) { const dr = await loadDraft(who(), el.dataset.slot); if (dr && !await x.confirm(x.t('dr.delQ', { x: `<b>${x.esc(dr.name || '—')}</b>` }), x.t('dr.del'))) return; await dropDraft(who(), el.dataset.slot); x.changed?.(); },
  'bl-src-open'(el) { if (B) openSource(el.dataset.id); },
  'bl-src-drop'(el) { if (B?.lost) { B.lost.splice(+el.dataset.k, 1); paintSrc(); draftSoon(); } },
  'bl-src-again'(el) {   // a device file: pick it again; a saved file that is gone: choose another one from the saved files
    const l = B?.lost?.[+el.dataset.k]; if (!l || !x.canEdit?.()) return;
    if (l.local) { B.again = +el.dataset.k; $('#blSrcFile')?.click(); return; }
    srcAsk = l.id; if (B.tab !== 'edit') { B.tab = 'edit'; redraw(); } pickOpen(); $('#blPick')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  },
  'bl-del'() { if (B?.id) return deleteBill({ id: B.id, no: B.no, payable: B.payable, status: payStatus() }); },
  'bill-del'(el) { return deleteBill({ id: el.dataset.id, no: el.dataset.no, payable: +el.dataset.amt || 0, status: el.dataset.st }); },
  'bl-pick-open'() { if (B && B.aiBusy == null) pickOpen(); },
  'bl-pick-close'() { if (B?.pick) { B.pick.open = false; paintPick(); } },
  'bl-pick-read'() { return pickRead(); },
  'bl-pick-view'(el) {   // preview in the full-screen viewer (memory only); the picked files of this customer, in list order
    const list = [...document.querySelectorAll('#blPick .bl-tile[data-id]')].map(e => (x.files?.() || []).find(f => f.id === e.dataset.id)).filter(Boolean);
    const i = list.findIndex(f => f.id === el.dataset.id);
    if (i >= 0) x.preview?.(list, i);
  },
  'bl-ex'() { if (!B) return; if (B.aiBusy != null || B.pickBusy) return x.toast(x.t('bill.aiBusy'), 'err'); if (exportReady()) { B.ex.open = true; paintFoot(); } },
  'bl-ex-go'(el) { return doExport(el.dataset.f); },
  'bl-tab'(el) { B.tab = el.dataset.v; draw(); },
  'bl-co'(el) { B.d.company = el.dataset.v === '1'; redraw(); },
  'bl-n'(el) { if (+el.dataset.v === B.d.n) return; B.d.n = +el.dataset.v; B.d.inst = []; B.d.part = {}; B.view = 'main'; redraw(); },
  'bl-view'(el) { B.view = el.dataset.v; redraw(); },
  'bl-row-add'() { B.d.rows.push(rowOf({ id: '', plate: '' })); redraw(); },
  'bl-row-del'(el) {
    if (B.d.rows.length < 2 || B.aiBusy != null || B.pickBusy) return;
    const del = +el.dataset.i;
    if (B.pick) {   // v5.7: files picked for the deleted row are unticked; the others stay on their (renumbered) rows
      const rowOf = {};
      for (const id of [...B.pick.ids]) {
        const r = pickRow(id);
        if (r === del) B.pick.ids.delete(id);
        else rowOf[id] = r < 0 ? -1 : r > del ? r - 1 : r;   // "choose…" stays "choose…"
      }
      B.pick.rowOf = rowOf;
    }
    B.d.rows.splice(del, 1);
    for (const p of [...(B.ai || [])]) if (p.startsWith('rows.')) { B.ai.delete(p); B.aiLow?.delete(p); }   // row numbers moved
    redraw();
  },
  async 'bl-ins-add'(el) {
    const me = B, n = me?.newIns; if (!n || !x.admin?.()) return;
    el.disabled = true;
    try {
      const added = await addInsurer(n, (a, b) => insurerKey(a) === insurerKey(b));
      SET = await loadBillSettings();
      if (B !== me) return;
      me.newIns = null; x.toast(x.t(added ? 'bill.insAdded' : 'bill.insThere')); redraw();
    } catch (e) { if (B === me) { el.disabled = false; x.toast(x.t('bill.insAddErr', { e: e?.message || e?.code || '' }), 'err'); } }
  },
  'bl-paid'(el) { return setPaid(el.dataset.k, el.dataset.v === '1'); },
  'bl-zoom'(el) { setZoom(el.dataset.v); },
  'bl-full'() { setFull(!FULL); },
};
export function initBill(ctx) {
  x = ctx;
  // Esc first leaves the full-screen preview (the app's own Esc handler skips a handled event)
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && FULL && B && !e.defaultPrevented) { e.preventDefault(); setFull(false); }
    else if (e.key === 'Escape' && B && fileShown() && fileHost.isConnected && !e.defaultPrevented) { e.preventDefault(); x.closeFile(); } }, true);
  window.addEventListener('pagehide', () => { if (B) draftNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && B) draftNow(); });
  document.addEventListener('input', e => onInput(e.target));
  document.addEventListener('change', e => onChange(e.target));
  return { ...ACTS, ...initEditor(ctx) };
}
