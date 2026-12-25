// v6.2 net income screens (owner + admins). The data comes only from the income* actions (admin on the server), lives in this
// module's memory only, and is dropped on lock / sign-out / another account. Nothing here is written to the device.
import { incomeOfVehicle, incomeTotals, fmtSatang, satangOf, cleanIncome, INCOME_TYPES } from './income.js';

let x = null, D = null, F = null, H = null;   // D = data of one store, F = form, H = changes of one record
const P = { year: '', month: -1, gone: false };
const $ = s => document.querySelector(s);
const TYPE = { motor: 'Motor', nonmotor: 'Non‑Motor', prb: 'พ.ร.บ.' };
const newReq = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
/** Only an admin whose backend has the income actions; everyone else gets no hint that this exists */
export const incomeOn = () => !!x && x.admin() && !!x.store()?.incomeList && (x.store().kind === 'local' || !!x.me()?.inc);
export function resetIncome() { D = null; F = null; H = null; Object.assign(P, { year: '', month: -1, gone: false }); }

function data() {
  if (!incomeOn()) return null;
  if (!D || D.store !== x.store()) { D = { store: x.store(), items: null, at: 0, err: false }; }
  if (!D.busy && !D.err && (!D.items || Date.now() - D.at > 300000)) load();
  return D;
}
async function load() {
  const me = D; if (!me || me.busy) return;
  me.busy = true;
  try { me.items = await me.store.incomeList(); me.at = Date.now(); me.err = false; }
  catch (e) { if (D === me) { me.err = !me.items; me.at = Date.now(); if (e?.code !== 'role') x.handleError(e); } }
  me.busy = false;
  if (D === me && me.store === x.store()) x.redraw();
}
const live = () => (D?.items || []).filter(r => r.del !== '1');
const yearText = y => x.be() ? String(+y + 543) : String(y);
const typeChip = k => `<em class="kchip k-${k}" ${k === 'prb' ? 'lang="th"' : ''}>${TYPE[k]}</em>`;
const amt = r => `<b class="amt${satangOf(r.amount) < 0 ? ' neg' : ''}" dir="ltr">${fmtSatang(satangOf(r.amount))}</b>`;

/* ---------- in an open vehicle card ---------- */
export function incomeBox(c, v) {
  const d = data(); if (!d) return '';
  const { t, esc, icon } = x, list = d.items ? incomeOfVehicle(live(), c.id, v) : [];
  return `<section class="inc-box"><header><span class="fico">${icon('wallet', 16)}</span><div><b>${t('inc.title')}</b><small>${icon('lock', 12)} ${t('inc.private')}</small></div>
      <button type="button" class="btn ghost sm" data-act="inc-add" data-cid="${esc(c.id)}" data-vid="${esc(v.id)}">${icon('plus', 15)}<span>${t('inc.add')}</span></button></header>
    ${d.err ? `<p class="none">${t('inc.loadErr')} <button type="button" class="btn ghost sm" data-act="inc-retry">${t('dr.retry')}</button></p>` : !d.items ? `<p class="none"><span class="spin sm"></span></p>`
      : list.length ? `<div class="inc-list">${list.map(r => `<button type="button" class="inc-row" data-act="inc-open" data-id="${esc(r.id)}"><span class="inc-y">${yearText(r.py)}</span><span class="cmain">${typeChip(r.ptype)}<small>${x.fmtDay(r.date)}${r.note ? ` · <bdi>${esc(r.note)}</bdi>` : ''}</small></span>${amt(r)}${icon('chev', 15)}</button>`).join('')}</div>`
        : `<p class="none">${t('inc.none')}</p>`}</section>`;
}

/* ---------- Payment page: totals per month and year ---------- */
export function incomePage() {
  const el = $('#incpage'); if (!el) return;
  const d = data(); if (!d) { el.innerHTML = ''; return; }
  const { t, esc, icon } = x;
  if (d.err) { el.innerHTML = `<div class="empty"><div class="gate-ico">${icon('wallet', 34)}</div><h3>${t('inc.loadErr')}</h3><div class="gate-actions"><button class="btn ghost" data-act="inc-retry">${t('dr.retry')}</button></div></div>`; return; }
  if (!d.items) { el.innerHTML = `<p class="none"><span class="spin sm"></span> ${t('team.loading')}</p>`; return; }
  const now = String(new Date().getFullYear()), all = live(), gone = d.items.filter(r => r.del === '1');
  const years = [...new Set([now, ...incomeTotals(all, now).years])].sort().reverse();
  if (!years.includes(P.year)) P.year = now;
  const T = incomeTotals(all, P.year), max = Math.max(1, ...T.months.map(Math.abs));
  const rows = (P.gone ? gone : all.filter(r => r.date.slice(0, 4) === P.year && (P.month < 0 || +r.date.slice(5, 7) - 1 === P.month))).sort((a, b) => b.date.localeCompare(a.date) || String(b.at).localeCompare(String(a.at)));
  const shown = rows.reduce((s, r) => s + satangOf(r.amount), 0);
  el.innerHTML = `<p class="inc-note">${icon('lock', 15)}<span>${t('inc.privateLong')}</span></p>
    <div class="inc-top"><div class="mchips" role="group" aria-label="${esc(t('inc.year'))}">${years.map(y => `<button type="button" class="${y === P.year ? 'on' : ''}" data-act="inc-year" data-v="${y}" aria-pressed="${y === P.year}">${yearText(y)}</button>`).join('')}</div>
      <span class="sp"></span><button type="button" class="btn ghost" data-act="go" data-view="dues">${icon('clock', 17)}<span>${t('pd.title')}</span></button><button type="button" class="btn primary" data-act="inc-pick">${icon('plus', 17)}<span>${t('inc.add')}</span></button></div>
    <div class="inc-sum"><article class="card inc-total"><small>${t('inc.total', { y: yearText(P.year) })}</small><b class="${T.total < 0 ? 'neg' : ''}" dir="ltr">${fmtSatang(T.total)} <i>฿</i></b><span>${t('inc.count', { n: T.n })}</span>
        <ul>${INCOME_TYPES.map(k => `<li>${typeChip(k)}<span dir="ltr">${fmtSatang(T.types[k])}</span></li>`).join('')}</ul></article>
      <article class="card inc-months" role="group" aria-label="${esc(t('inc.byMonth'))}">${T.months.map((m, i) => `<button type="button" class="inc-m${P.month === i ? ' on' : ''}" data-act="inc-month" data-v="${i}" aria-pressed="${P.month === i}"><span>${esc(x.monthText(i))}</span><i class="bar"><i class="${m < 0 ? 'neg' : ''}" style="width:${(Math.abs(m) / max * 100).toFixed(1)}%"></i></i><b dir="ltr">${m ? fmtSatang(m) : '–'}</b></button>`).join('')}</article></div>
    <div class="inc-h"><h2>${P.gone ? t('inc.deleted') : P.month < 0 ? yearText(P.year) : `${esc(x.monthText(P.month))} ${yearText(P.year)}`}</h2>${P.gone ? '' : `<span dir="ltr">${fmtSatang(shown)} ฿</span>`}<span class="sp"></span>
      ${gone.length || P.gone ? `<button type="button" class="btn ghost sm" data-act="inc-gone" aria-pressed="${P.gone}">${icon(P.gone ? 'x' : 'trash', 15)}<span>${t(P.gone ? 'inc.back' : 'inc.deleted')}${P.gone ? '' : ` (${x.num(gone.length)})`}</span></button>` : ''}</div>
    <div class="explist">${rows.map(r => `<div class="erow card inc-erow"><span class="ft">${icon('wallet', 19)}</span>
      <button type="button" class="emain" data-act="${P.gone ? 'inc-hist' : 'inc-open'}" data-id="${esc(r.id)}"><b><bdi>${esc(r.name || '—')}</bdi>${r.plate ? ` · <bdi dir="ltr">${esc(r.plate)}</bdi>` : ''}</b><small>${typeChip(r.ptype)} ${x.fmtDay(r.date)} · ${t('inc.py', { y: yearText(r.py) })}${r.policyNo ? ` · <bdi dir="ltr">${esc(r.policyNo)}</bdi>` : ''}${r.note ? ` · <bdi>${esc(r.note)}</bdi>` : ''}${x.vehicleGone(r) ? ` · <em>${t('inc.vehGone')}</em>` : ''}</small></button>
      ${amt(r)}${P.gone ? `<button type="button" class="btn ghost sm" data-act="inc-undo" data-h="${esc(r.delH || '')}">${icon('history', 15)}<span>${t('hs.restore')}</span></button>` : ''}</div>`).join('') || `<div class="empty"><div class="gate-ico">${icon('wallet', 34)}</div><h3>${t('inc.none')}</h3><p>${t('inc.noneText')}</p></div>`}</div>`;
}

/* ---------- form ---------- */
function openForm(v) { F = { store: x.store(), reqId: newReq(), busy: false, ...v }; drawForm(); }
function drawForm(bad = false) {
  const { t, esc, icon } = x, r = F.v, vs = F.id ? [] : x.vehiclesOf(r.cid);
  const inp = (label, name, val, attrs = '') => `<label class="fld"><span class="fl">${label}</span><input name="${name}" value="${esc(val || '')}" ${attrs}></label>`;
  x.sheet({ title: t(F.id ? 'inc.edit' : 'inc.new'), sub: `<bdi>${esc(r.name || '')}</bdi>${r.plate ? ` · <bdi dir="ltr">${esc(r.plate)}</bdi>` : ''}`, body: `<form class="form" id="incForm" novalidate>
      <p class="note">${icon('lock', 15)}<span>${t('inc.privateLong')}</span></p>
      ${F.id ? '' : `<label class="fld"><span class="fl">${t('vh.car')}</span><select name="vid">${vs.map(v => `<option value="${esc(v.id)}" ${v.id === r.vid ? 'selected' : ''}>${esc([v.plate || t('vh.noPlate'), x.ymText(v.ym)].join(' · '))}</option>`).join('')}<option value="" ${r.vid ? '' : 'selected'}>${t('inc.noVeh')}</option></select></label>`}
      <label class="fld${bad ? ' bad' : ''}"><span class="fl">${t('cf.amount')} (฿)</span><input name="amount" value="${esc(r.amount || '')}" inputmode="decimal" dir="ltr" autocomplete="off" placeholder="0.00"></label>
      <div class="inc-g2">${inp(t('cf.date'), 'date', r.date, 'type="date"')}
        <label class="fld"><span class="fl">${t('cf.ptype')}</span><select name="ptype">${INCOME_TYPES.map(k => `<option value="${k}" ${k === r.ptype ? 'selected' : ''}>${TYPE[k]}</option>`).join('')}</select></label>
        ${inp(t('cf.policyNo'), 'policyNo', r.policyNo, 'dir="ltr" autocomplete="off"')}${inp(t('cf.policyStart'), 'start', r.start, 'type="date"')}</div>
      <p class="muted">${t('inc.yearHint')}</p>
      <label class="fld"><span class="fl">${t('cf.note')}</span><textarea name="note" rows="2" maxlength="500">${esc(r.note || '')}</textarea></label></form>`,
    foot: `${F.id ? `<button type="button" class="btn danger-ghost" data-act="inc-del" data-id="${esc(F.id)}">${icon('trash', 16)}<span>${t('btn.delete')}</span></button><button type="button" class="btn ghost" data-act="inc-hist" data-id="${esc(F.id)}">${icon('history', 16)}<span>${t('inc.hist')}</span></button>` : ''}<span class="sp"></span>
      <button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button type="button" class="btn primary" data-act="inc-save" id="incSave">${t('btn.save')}</button>` });
  x.onClose(() => { F = null; });
  const f = $('#incForm');
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); ACTS['inc-save'](); });
  f.elements.vid?.addEventListener('change', e => { read(); fill(e.target.value); drawForm(); });
}
function read() { const f = $('#incForm'); if (f && F) for (const k of ['vid', 'amount', 'date', 'ptype', 'policyNo', 'start', 'note']) if (f.elements[k]) F.v[k] = f.elements[k].value.trim(); }
/** policy data of the chosen vehicle (the user can change it) */
function fill(vid) { const v = x.vehiclesOf(F.v.cid).find(z => z.id === vid); Object.assign(F.v, { vid: v?.id || '', plate: v?.plate || '', policyNo: v?.policyNo || '', start: v?.policyStart || '' }); }
function put(r) { if (!D?.items || !r) return; const i = D.items.findIndex(z => z.id === r.id); if (i < 0) D.items.push(r); else D.items[i] = r; }
const dupText = list => list.slice(0, 3).map(r => `<b dir="ltr">${fmtSatang(satangOf(r.amount))} ฿</b> · ${TYPE[r.ptype]} · ${x.t('inc.py', { y: yearText(r.py) })} · ${x.fmtDay(r.date)}`).join('<br>');
async function save(confirm = false) {
  const { t } = x, me = F; if (!me || me.busy) return;
  if (!cleanIncome(me.v)) { drawForm(!me.v.amount || !cleanIncome({ ...me.v, date: '2026-01-01', ptype: 'motor' })); return x.toast(t('inc.bad'), 'err'); }
  me.busy = true; const b = $('#incSave'); if (b) b.disabled = true;
  let r;
  try { r = await me.store.incomeSave({ id: me.id || '', was: me.was || '', reqId: me.reqId, income: me.v, confirm }); }
  catch (e) {
    me.busy = false; if (b?.isConnected) b.disabled = false;
    if (x.store() !== me.store) return;
    if (e.code === 'changed') { x.toast(t('inc.changed'), 'err'); return load(); }
    return x.handleError(e);
  }
  if (x.store() !== me.store) return;
  me.busy = false;
  if (r.dup) {
    x.onClose(null);
    const ok = await x.confirm(`${t('inc.dupQ')}<br><br>${dupText(r.dup)}`, t('inc.dupOk'), false);
    if (x.store() !== me.store) return;
    F = me; drawForm();
    return ok ? save(true) : undefined;
  }
  put(r.income); x.close(); x.toast(t('t.saved')); x.redraw();
}
async function undo(h, confirm = false) {
  const { t } = x, store = x.store(); if (!h) return;
  let r;
  try { r = await store.incomeUndo({ h, confirm }); } catch (e) { if (x.store() === store) { if (e.code === 'undo_unavailable') x.toast(t('inc.undone'), 'err'); else x.handleError(e); } return; }
  if (x.store() !== store) return;
  if (r.conflict) return x.toast(t('inc.undoNewer'), 'err');
  if (r.dup) { x.onClose(null); if (await x.confirm(`${t('inc.dupQ')}<br><br>${dupText(r.dup)}`, t('hs.restore'), false) && x.store() === store) return undo(h, true); return; }
  put(r.income); if (P.gone && !(D?.items || []).some(z => z.del === '1')) P.gone = false;
  x.close(); x.toast(t('hs.done')); x.redraw();
}
const val = (k, v) => !v ? '—' : k === 'ptype' ? TYPE[v] || v : /^\d{4}-\d{2}-\d{2}$/.test(v) ? x.fmtDay(v) : k === 'amount' ? fmtSatang(satangOf(v)) : k === 'py' ? yearText(v) : v;
async function hist(id) {
  const { t, esc, icon } = x, store = x.store(), rec = D?.items?.find(r => r.id === id); if (!rec) return;
  let list; try { list = await store.incomeHist(id); } catch (e) { return x.store() === store && x.handleError(e); }
  if (x.store() !== store) return;
  x.onClose(null);
  x.sheet({ title: t('inc.hist'), sub: `<bdi>${esc(rec.name || '')}</bdi>${rec.plate ? ` · <bdi dir="ltr">${esc(rec.plate)}</bdi>` : ''}`, body: list.length ? `<div class="hs-list">${list.map(h => `<div class="hs-row ${h.undone ? 'done' : ''}"><span class="hs-ic k-${esc(h.kind)}">${icon(h.kind === 'delete' ? 'trash' : h.kind === 'restore' ? 'history' : 'edit', 16)}</span>
      <div class="hs-txt"><p>${t('hs.k.' + h.kind)}${h.changes.filter(c => c.k !== 'del').map(c => ` · ${esc(t('cf.' + c.k))} <bdi>${esc(val(c.k, c.old))}</bdi> → <bdi>${esc(val(c.k, c.new))}</bdi>`).join('')}</p><small>${esc(h.by || '')} · ${x.fmtDay(h.at.slice(0, 10))}</small></div>
      ${h.undone ? '' : `<button type="button" class="btn ghost sm" data-act="inc-undo" data-h="${esc(h.id)}">${icon('history', 15)}<span>${t('hs.restore')}</span></button>`}</div>`).join('')}</div>` : `<p class="sh-text">${t('hs.none')}</p>`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` });
}
/** New record for a customer / vehicle (also from the customer picker) */
export function incomeAdd(cid, vid = '') {
  const c = x.customer(cid); if (!c || !incomeOn()) return;
  data();
  const vs = x.vehiclesOf(cid), v = vs.find(z => z.id === vid) || (vs.length === 1 ? vs[0] : null);
  openForm({ id: '', v: { cid, name: c.name, date: x.today(), ptype: 'motor', amount: '', note: '' } }); fill(v?.id || ''); drawForm();
  setTimeout(() => $('#incForm input[name=amount]')?.focus(), 350);
}
const ACTS = {
  'inc-add'(el) { incomeAdd(el.dataset.cid, el.dataset.vid); },
  'inc-pick'() { x.pickCustomer(); },
  'inc-open'(el) { const r = live().find(z => z.id === el.dataset.id); if (r) openForm({ id: r.id, was: r.upAt || r.at, v: { ...r } }); },
  'inc-save'() { read(); return save(); },
  async 'inc-del'(el) {
    const id = el.dataset.id, store = x.store(), r = live().find(z => z.id === id); if (!r) return;
    x.onClose(null); F = null;
    if (!await x.confirm(x.t('inc.delQ', { x: `<b dir="ltr">${fmtSatang(satangOf(r.amount))} ฿</b>` }), x.t('btn.delete')) || x.store() !== store) return;
    const o = await store.incomeDelete(id); if (x.store() !== store) return;
    put({ ...r, del: '1', delH: o.h }); x.close(); x.toast(x.t('inc.deletedOk')); x.redraw();
  },
  'inc-hist'(el) { return hist(el.dataset.id); },
  'inc-undo'(el) { return undo(el.dataset.h); },
  'inc-year'(el) { Object.assign(P, { year: el.dataset.v, month: -1, gone: false }); incomePage(); },
  'inc-month'(el) { const m = +el.dataset.v; Object.assign(P, { month: P.month === m ? -1 : m, gone: false }); incomePage(); },
  'inc-gone'() { P.gone = !P.gone; incomePage(); },
  'inc-retry'() { if (D) { D.err = false; D.at = 0; } x.redraw(); },
};
export function initIncome(ctx) {
  x = ctx;
  // every action again checks that this account may use it
  return Object.fromEntries(Object.entries(ACTS).map(([k, fn]) => [k, el => incomeOn() ? fn(el) : undefined]));
}
