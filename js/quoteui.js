// v6.2 quotations (ใบเสนอราคา) and prospects: page, sheets, form with live preview, PDF, "Convert to customer", reminders.
// Prospects are never mixed with S.customers. Everything lives in this module's memory and is dropped on lock / sign-out.
import { DEAL_STATUS, PTYPES, VALID_DAYS, MAX_ITEMS, cleanProspect, cleanQuote, itemsOf, quoteTotal, validUntil, addDay, dealsOf, quoteAlerts, startsOf } from './quotes.js';
import { fmtSatang, satangOf } from './income.js';
import { renderQuote } from './quotepaper.js';
import { billFonts, PAGE } from './billpaper.js';
import { DEF_SETTINGS } from './billset.js';

let x = null, D = null, Q = null, PF = null, CV = null, SET = null, raf = 0, ro = null;
const KEEP = new Map();   // an unsaved quotation form that was closed by accident (this session only)
const L = { f: 'all', q: '' };
const $ = s => document.querySelector(s);
const TYPE = { motor: 'Motor', nonmotor: 'Non‑Motor', prb: 'พ.ร.บ.' };
const TONE = { waiting: 'warn', bought: 'ok', lost: 'bad' };
const newReq = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
export const quotesOn = () => !!x && !!x.store()?.quoteData && (x.store().kind === 'local' || !!x.me()?.qt);
export function resetQuotes() { D = null; Q = null; PF = null; CV = null; SET = null; KEEP.clear(); Object.assign(L, { f: 'all', q: '' }); }

function data() {
  if (!quotesOn()) return null;
  if (!D || D.store !== x.store()) D = { store: x.store(), v: null, at: 0, err: false };
  if (!D.busy && !D.err && (!D.v || Date.now() - D.at > 300000)) load();
  return D;
}
/** The list was loaded again, or somebody else saved a quotation / prospect (live update): fresh data; an open form is left alone */
export function staleQuotes(now = false) { if (!D?.v) return; D.at = 0; if (now) load(true); }
async function load(soft = false) {
  const me = D; if (!me) return;
  if (me.busy) { if (soft) me.again = true; return; }
  me.busy = true;
  try { me.v = await me.store.quoteData(); me.at = Date.now(); me.err = false; }
  catch (e) { me.at = Date.now(); if (D === me) { me.err = !me.v; x.handleError(e); } }
  me.busy = false;
  if (D !== me || me.store !== x.store()) return;
  if (soft) x.softDraw(); else x.redraw();
  if (me.again) { me.again = false; load(true); }
}
const deals = () => D?.v ? dealsOf(D.v.prospects, D.v.quotes.filter(q => !q.cid || x.customer(q.cid))) : [];
const put = (k, r) => { if (!D?.v || !r) return; const a = D.v[k], i = a.findIndex(z => z.id === r.id); if (i < 0) a.push(r); else a[i] = r; };
const drop = (k, id) => { if (D?.v) D.v[k] = D.v[k].filter(z => z.id !== id); };
const chip = k => `<em class="kchip k-${k}" ${k === 'prb' ? 'lang="th"' : ''}>${TYPE[k]}</em>`;
const pill = s => `<em class="pill ${TONE[s]}">${x.t('qs.' + s)}</em>`;
const plateOf = p => p ? ` · <bdi dir="ltr">${x.esc(p)}</bdi>` : '';
const sum = q => { const n = quoteTotal(q); return n == null ? x.t('qt.offers', { n: itemsOf(q).length }) : `<span dir="ltr">${fmtSatang(n)} ฿</span>`; };

/* ---------- dashboard card ---------- */
export function quoteCard(head) {
  const { t, num } = x, d = data(), off = !quotesOn();
  const a = d?.v ? quoteAlerts(deals(), x.today()) : null, n = a ? a.decide.length + a.again.length : 0;
  const rows = a ? [...a.decide.map(z => ({ z, s: t('qt.expired', { x: x.fmtDay(z.until) }) })), ...a.again.map(z => ({ z, s: t('qt.remind', { x: x.fmtDay(z.due) }) }))].slice(0, 3) : [];
  return `<article data-glass="4" class="card chart c-quote" data-act="go" data-view="quotes" style="--i:0">${head}
    <div class="ch-big">${a ? `<b>${num(n)}</b><span>${t('qt.need')}</span>` : `<i class="ch-dash"></i><span>${off ? t('ch.notSet') : ''}</span>`}</div>
    ${rows.length ? `<div class="qt-cardrows">${rows.map(r => `<button type="button" data-act="qt-deal" data-key="${x.esc(r.z.key)}"><b><bdi>${x.esc(r.z.name)}</bdi></b><small>${r.s}</small></button>`).join('')}</div>` : a ? '' : '<div class="ch-skel" aria-hidden="true"><i></i><i></i><i></i></div>'}
    <p class="ch-foot">${a ? t('qt.waitingN', { n: a.waiting }) + ' · ' : ''}${t('ch.quotesFoot')}</p></article>`;
}

/* ---------- page ---------- */
export function quotePage() {
  const el = $('#qtpage'); if (!el) return;
  const { t, esc, icon, num } = x, d = data(); if (!d) { el.innerHTML = ''; return; }
  if (d.err) { el.innerHTML = `<div class="empty"><div class="gate-ico">${icon('file', 34)}</div><h3>${t('qt.loadErr')}</h3><div class="gate-actions"><button class="btn ghost" data-act="qt-retry">${t('dr.retry')}</button></div></div>`; return; }
  if (!d.v) { el.innerHTML = `<p class="none"><span class="spin sm"></span> ${t('team.loading')}</p>`; return; }
  const all = deals(), a = quoteAlerts(all, x.today()), key = L.q.toLowerCase();
  const note = (z, s, tone) => `<button type="button" class="erow card qt-alert ${tone}" data-act="qt-deal" data-key="${esc(z.key)}"><span class="ft">${icon(tone === 'warn' ? 'clock' : 'history', 19)}</span><span class="emain"><b><bdi>${esc(z.name)}</bdi>${plateOf(z.plate)}</b><small>${s}</small></span>${icon('chev', 16)}</button>`;
  const box = $('#qtq'), focus = box && box === document.activeElement ? box.selectionStart : -1;
  const count = s => all.filter(z => s === 'all' || z.status === s).length;
  const rows = all.filter(z => (L.f === 'all' || z.status === L.f) && (!key || [z.name, z.plate, z.p?.phone, z.p?.lineId, z.p?.vehicle, ...z.quotes.map(q => q.no)].join(' ').toLowerCase().includes(key)))
    .sort((m, n) => String(n.quotes[0]?.at || n.p?.at).localeCompare(String(m.quotes[0]?.at || m.p?.at)));
  const row = z => `<button type="button" class="erow card qt-row" data-act="qt-deal" data-key="${esc(z.key)}"><span class="ft">${icon(z.p ? 'userplus' : 'users', 19)}</span>
    <span class="emain"><b><bdi>${esc(z.name)}</bdi>${plateOf(z.plate)}</b><small>${chip(z.ptype)} ${z.quotes.length ? `<bdi dir="ltr">${esc(z.quotes[0].no)}</bdi> · ${x.fmtDay(z.quotes[0].issue)} · ${sum(z.quotes[0])}${z.quotes.length > 1 ? ` · ${t('qt.more', { n: z.quotes.length - 1 })}` : ''}` : t('qt.noneYet')}</small></span>${pill(z.status)}</button>`;
  const sec = (title, list) => list.length ? `<div class="inc-h"><h2>${title}</h2><span>${num(list.length)}</span></div><div class="explist">${list.map(row).join('')}</div>` : '';
  el.innerHTML = `${a.decide.length ? `<div class="inc-h"><h2>${t('qt.decideT')}</h2></div><div class="explist">${a.decide.map(z => note(z, t('qt.expired', { x: x.fmtDay(z.until) }), 'warn')).join('')}</div>` : ''}
    ${a.again.length ? `<div class="inc-h"><h2>${t('qt.againT')}</h2></div><div class="explist">${a.again.map(z => note(z, t('qt.remind', { x: x.fmtDay(z.due) }), 'acc')).join('')}</div>` : ''}
    <div class="inc-top qt-tools"><div class="mchips" role="group">${['all', ...DEAL_STATUS].map(s => `<button type="button" class="${L.f === s ? 'on' : ''}" data-act="qt-filter" data-v="${s}" aria-pressed="${L.f === s}">${t(s === 'all' ? 'p.all' : 'qs.' + s)} ${num(count(s))}</button>`).join('')}</div>
      <label class="f grow search">${icon('search', 18)}<input id="qtq" type="search" value="${esc(L.q)}" placeholder="${esc(t('qt.search'))}" autocomplete="off"></label></div>
    ${rows.length ? sec(t('qt.prospects'), rows.filter(z => z.p)) + sec(t('qt.customers'), rows.filter(z => !z.p)) : `<div class="empty"><div class="gate-ico">${icon('file', 34)}</div><h3>${t(all.length ? 'qt.noHit' : 'qt.empty')}</h3><p>${all.length ? '' : t('qt.emptyText')}</p></div>`}`;
  const q = $('#qtq'); q.addEventListener('input', () => { L.q = q.value.trim(); clearTimeout(quotePage.t); quotePage.t = setTimeout(quotePage, 200); });
  if (focus >= 0) { q.focus(); q.setSelectionRange(focus, focus); }
}

/* ---------- quotations of a customer (customer panel) ---------- */
const custQuotes = cid => { const ps = new Set((D?.v?.prospects || []).filter(p => p.cid === cid).map(p => p.id)); return (D?.v?.quotes || []).filter(q => q.cid === cid || ps.has(q.pid)).sort((a, b) => b.issue.localeCompare(a.issue) || b.no.localeCompare(a.no)); };
const quoteRow = q => `<button type="button" class="dinv-row" data-act="qt-open" data-id="${x.esc(q.id)}"><span class="cmain"><b dir="ltr">${x.esc(q.no)}</b><small>${x.fmtDay(q.issue)}${plateOf(q.plate)}</small></span><b class="amt">${sum(q)}</b>${q.cid ? pill(q.status) : ''}</button>`;
export function quoteBox(c) {
  const d = data(); if (!d) return '';
  const list = custQuotes(c.id), { t, icon, esc, num } = x;
  return `<section class="dsec"><header class="dsec-h"><span class="fico">${icon('file', 16)}</span><div><b>${t('quotes.title')}</b></div><em class="cnt">${num(list.length)}</em>
      <button class="icon-btn glassy sm" data-act="qt-new" data-cid="${esc(c.id)}" data-need="edit" title="${esc(t('qt.new'))}" aria-label="${esc(t('qt.new'))}">${icon('plus', 16)}</button></header>
    <div class="dinv">${list.map(quoteRow).join('') || `<p class="none">${d.v ? t('qt.noneYet') : '<span class="spin sm"></span>'}</p>`}</div></section>`;
}

/* ---------- one prospect / one customer deal ---------- */
function dealSheet(key) {
  const z = deals().find(k => k.key === key); if (!z) return;
  const { t, esc, icon } = x, p = z.p, can = x.canEdit(), c = x.customer(p ? p.cid : z.cid), hid = k => x.hidden(k);
  const info = p ? [['cf.phone', p.phone, 'phone'], ['cf.lineId', p.lineId, 'lineId'], ['qt.vehicle', p.vehicle], ['cf.policyStart', p.start && x.fmtDay(p.start)], ['cf.note', p.note, 'note']].filter(r => r[1] && !hid(r[2])) : [];
  x.sheet({ title: `<bdi>${esc(z.name)}</bdi>`, sub: `${TYPE[z.ptype]}${plateOf(z.plate)}`, body: `
      <div class="qt-st"><span class="fl">${t('qt.status')}</span><div class="seg" role="group">${DEAL_STATUS.map(s => `<button type="button" class="${z.status === s ? 'on' : ''}" ${can ? '' : 'disabled'} aria-pressed="${z.status === s}" data-act="qt-status" data-key="${esc(z.key)}" data-v="${s}">${t('qs.' + s)}</button>`).join('')}</div></div>
      ${z.status === 'lost' ? `<p class="note">${icon('history', 15)}<span>${t('qt.lostNote')}</span></p>` : ''}
      ${info.length ? `<dl class="qt-info">${info.map(([k, v, f]) => `<dt>${t(k)}</dt><dd>${f === 'phone' ? `<a href="tel:${esc(String(v).replace(/[^\d+]/g, ''))}" dir="ltr">${esc(v)}</a>` : `<bdi>${esc(v)}</bdi>`}</dd>`).join('')}</dl>` : ''}
      ${c ? `<button type="button" class="btn ghost block" data-act="open-customer" data-id="${esc(c.id)}">${icon('users', 17)}<span>${t('qt.openCust', { x: esc(c.name) })}</span></button>` : ''}
      <div class="inc-h qt-h"><h2>${t('quotes.title')}</h2><span class="sp"></span>${can ? `<button type="button" class="btn ghost sm" data-act="qt-new" ${p ? `data-pid="${esc(p.id)}"` : `data-cid="${esc(z.cid)}"`}>${icon('plus', 15)}<span>${t('qt.new')}</span></button>` : ''}</div>
      <div class="dinv qt-list">${z.quotes.map(quoteRow).join('') || `<p class="none">${t('qt.noneYet')}</p>`}</div>`,
    foot: `${p && x.admin() ? `<button type="button" class="btn danger-ghost" data-act="qt-pdel" data-id="${esc(p.id)}">${icon('trash', 16)}<span>${t('btn.delete')}</span></button>` : ''}<span class="sp"></span>
      ${p && can ? `<button type="button" class="btn ghost" data-act="qt-pedit" data-id="${esc(p.id)}">${icon('edit', 16)}<span>${t('btn.editP')}</span></button>${c ? '' : `<button type="button" class="btn primary" data-act="qt-convert" data-id="${esc(p.id)}">${icon('userplus', 16)}<span>${t('qt.convert')}</span></button>`}` : `<button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>`}` });
}
function prospectSheet(p = null) { PF = { store: x.store(), id: p?.id || '', was: p?.upAt || p?.at || '', reqId: newReq(), v: { ptype: 'motor', ...(p || {}) } }; drawProspect(); }
function drawProspect(bad = false) {
  const { t, esc, icon } = x, v = PF.v, me = PF, hid = k => PF.id && x.hidden(k);
  const inp = (k, label, a = '') => hid(k) ? '' : `<label class="fld${bad && k === 'name' ? ' bad' : ''}"><span class="fl">${label}</span><input name="${k}" value="${esc(v[k] || '')}" autocomplete="off" ${a}></label>`;
  x.sheet({ title: t(PF.id ? 'qt.pEdit' : 'qt.pNew'), sub: t('qt.pSub'), body: `<form class="form" id="qtpForm" novalidate>${inp('name', t('cf.name'), 'maxlength="120"')}
      <div class="inc-g2">${inp('phone', t('cf.phone'), 'inputmode="tel" dir="ltr" maxlength="40"')}${inp('lineId', t('cf.lineId'), 'dir="ltr" maxlength="60"')}
        <label class="fld"><span class="fl">${t('cf.ptype')}</span><select name="ptype">${PTYPES.map(k => `<option value="${k}" ${k === v.ptype ? 'selected' : ''}>${TYPE[k]}</option>`).join('')}</select></label>
        ${inp('start', t('qt.start'), 'type="date"')}${inp('plate', `${t('cf.plate')} (${t('qt.optional')})`, 'maxlength="40"')}${inp('vehicle', `${t('qt.vehicle')} (${t('qt.optional')})`, 'maxlength="80"')}</div>
      ${hid('note') ? '' : `<label class="fld"><span class="fl">${t('cf.note')}</span><textarea name="note" rows="2" maxlength="500">${esc(v.note || '')}</textarea></label>`}
      ${PF.id ? '' : `<p class="note">${icon('info', 15)}<span>${t('qt.pNote')}</span></p>`}</form>`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button type="button" class="btn primary" data-act="qt-psave" id="qtpSave">${t('btn.save')}</button>` });
  x.onClose(() => { if (PF === me) PF = null; });
  $('#qtpForm').addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); ACTS['qt-psave'](); });
  if (!PF.id) setTimeout(() => { if (!$('#qtpForm')?.contains(document.activeElement)) $('#qtpForm [name=name]')?.focus(); }, 350);
}

/* ---------- quotation form + live preview ---------- */
const keyOf = q => q.id || q.d.pid || q.d.cid;
async function openQuote({ q = null, pid = '', cid = '' }) {
  const store = x.store(), key = q?.id || pid || cid;
  if (!SET || SET.store !== store) { try { SET = { store, v: await store.billSettingsGet() }; } catch { SET = null; } if (x.store() !== store) return; }
  if (KEEP.has(key)) { Q = KEEP.get(key); KEEP.delete(key); x.toast(x.t('qt.kept')); return drawQuote(); }
  const blank = { insurer: '', cls: '', cover: '', ded: '', price: '', remark: '' };
  let d;
  if (q) d = { ...q, items: itemsOf(q).map(r => ({ ...blank, ...r })) };
  else {
    const p = pid && D?.v?.prospects.find(z => z.id === pid), c = cid && x.customer(cid); if (!p && !c) return;
    d = { ...(p ? { pid, name: p.name, address: '', plate: p.plate, vehicle: p.vehicle, ptype: p.ptype, start: p.start } : { cid, name: c.name, address: c.address || '', plate: '', vehicle: '', ptype: 'motor', start: '' }),
      issue: x.today(), validDays: VALID_DAYS, mode: 'single', note: '', items: [blank] };
    if (c) fillVehicle(d, x.latest(cid)[0]);
  }
  Q = { store, id: q?.id || '', no: q?.no || '', was: q?.upAt || q?.at || '', reqId: newReq(), tab: 'edit', busy: '', d };
  Q.mark = mark(); drawQuote();
}
function fillVehicle(d, v) { if (v) Object.assign(d, { plate: v.plate || '', vehicle: [v.brand, v.model].filter(Boolean).join(' '), start: v.policyExpiry || '' }); }
const mark = () => JSON.stringify(Q.d);
const issuer = () => (SET?.v || DEF_SETTINGS()).issuer || {};
function drawQuote() {
  const { t, esc, icon } = x, me = Q, d = Q.d, can = x.canEdit(), vs = d.cid && !Q.id ? x.latest(d.cid) : [];
  const old = $('.sheet.bill'), top = [old?.scrollTop || 0, $('#qtForm')?.scrollTop || 0];
  const inp = (k, label, v, a = '') => `<label class="fld"><span class="fl">${label}</span><input data-qt="${k}" value="${esc(v ?? '')}" autocomplete="off" ${a}></label>`;
  const money = 'inputmode="decimal" dir="ltr" placeholder="0.00"', seg = (act, v, opts) => `<div class="seg" role="group">${opts.map(([k, l]) => `<button type="button" class="${k === v ? 'on' : ''}" aria-pressed="${k === v}" data-act="${act}" data-v="${k}">${l}</button>`).join('')}</div>`;
  x.sheet({ title: Q.no ? `${t('qt.one')} <bdi dir="ltr">${esc(Q.no)}</bdi>` : t('qt.new'), sub: `<bdi>${esc(d.name)}</bdi>`, cls: 'bill quote', body: `
    <div class="seg bl-tabs"><button type="button" class="${Q.tab === 'edit' ? 'on' : ''}" data-act="qt-tab" data-v="edit">${t('inv.tabEdit')}</button><button type="button" class="${Q.tab === 'pv' ? 'on' : ''}" data-act="qt-tab" data-v="pv">${t('inv.tabPreview')}</button></div>
    <div class="bl-cols" data-tab="${Q.tab}"><form class="form bl-form" id="qtForm" novalidate><fieldset class="qt-fs" ${can ? '' : 'disabled'}>
      <fieldset class="fgroup"><legend>${t('g.customer')}</legend>${vs.length > 1 ? `<label class="fld"><span class="fl">${t('vh.car')}</span><select data-qt-veh><option value="">—</option>${vs.map(v => `<option value="${esc(v.id)}" ${v.plate === d.plate ? 'selected' : ''}>${esc(v.plate || t('vh.noPlate'))}</option>`).join('')}</select></label>` : ''}
        ${inp('name', t('cf.name'), d.name, 'maxlength="200"')}${Q.id && x.hidden('address') ? '' : `<label class="fld"><span class="fl">${t('cf.address')} (${t('qt.optional')})</span><textarea data-qt="address" rows="2" maxlength="300">${esc(d.address || '')}</textarea></label>`}
        <div class="inc-g2">${inp('plate', t('cf.plate'), d.plate, 'maxlength="80"')}${inp('vehicle', t('qt.vehicle'), d.vehicle, 'maxlength="120"')}</div></fieldset>
      <fieldset class="fgroup"><legend>${t('qt.one')}</legend>${seg('qt-ptype', d.ptype, PTYPES.map(k => [k, TYPE[k]]))}
        <div class="inc-g2">${inp('issue', t('cf.issue'), d.issue, 'type="date"')}${inp('validDays', t('cf.validDays'), d.validDays, 'type="number" min="1" max="365" inputmode="numeric" dir="ltr"')}${inp('start', t('qt.start'), d.start, 'type="date"')}</div></fieldset>
      <fieldset class="fgroup"><legend>${t('qt.prices')}</legend>${seg('qt-mode', d.mode, [['single', t('qt.single')], ['compare', t('qt.compare')]])}<p class="muted">${t(d.mode === 'compare' ? 'qt.compareHint' : 'qt.singleHint')}</p>
        <datalist id="qtIns">${((SET?.v || DEF_SETTINGS()).insurers || []).map(i => `<option value="${esc(i.name)}">`).join('')}</datalist>
        ${d.items.map((r, i) => `<div class="bl-row"><div class="bl-row-h"><b>${x.num(i + 1)}</b><span class="sp"></span>${d.items.length > 1 ? `<button type="button" class="icon-btn sm" data-act="qt-rm" data-i="${i}" title="${esc(t('btn.delete'))}" aria-label="${esc(t('btn.delete'))}">${icon('x', 16)}</button>` : ''}</div>
          ${inp(`items.${i}.insurer`, t('cf.insurer'), r.insurer, 'list="qtIns" maxlength="160"')}<div class="inc-g2">${inp(`items.${i}.cls`, t('cf.policyType'), r.cls, 'maxlength="60"')}${inp(`items.${i}.price`, `${t('qt.price')} (฿)`, r.price, money)}${inp(`items.${i}.cover`, t('qt.cover'), r.cover, money)}${inp(`items.${i}.ded`, t('qt.ded'), r.ded, money)}</div>
          ${inp(`items.${i}.remark`, t('cf.note'), r.remark, 'maxlength="160"')}</div>`).join('')}
        ${d.items.length < MAX_ITEMS ? `<button type="button" class="btn ghost block" data-act="qt-addrow">${icon('plus', 17)}<span>${t('qt.addRow')}</span></button>` : ''}
        <div class="totals" id="qtSum">${sumHtml()}</div></fieldset>
      <fieldset class="fgroup"><label class="fld"><span class="fl">${t('qt.noteOn')}</span><textarea data-qt="note" rows="2" maxlength="600">${esc(d.note || '')}</textarea></label></fieldset></fieldset>
    </form><div class="bl-pv"><div class="bl-scroll" id="qtScroll"><p class="ferr" id="qtLong" hidden>${icon('alert', 15)} ${t('qt.tooLong')}</p><div class="bill-host" id="qtHost"></div></div></div></div>`, foot: footHtml() });
  x.onClose(() => { if (Q === me) { if (can && mark() !== me.mark) KEEP.set(keyOf(me), me); Q = null; ro?.disconnect(); ro = null; } });
  const f = $('#qtForm'), sh = $('.sheet.bill'); if (sh) sh.scrollTop = top[0]; f.scrollTop = top[1];
  f.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); });
  f.addEventListener('input', e => {
    const k = e.target.dataset.qt; if (!k || !Q) return;
    const m = k.match(/^items\.(\d+)\.(\w+)$/); if (m) Q.d.items[+m[1]][m[2]] = e.target.value; else Q.d[k] = e.target.value;
    $('#qtSum').innerHTML = sumHtml(); preview();
  });
  f.addEventListener('change', e => { if ('qtVeh' in e.target.dataset && Q) { fillVehicle(Q.d, x.latest(Q.d.cid).find(v => v.id === e.target.value)); drawQuote(); } });
  preview();
}
const sumHtml = () => { const n = quoteTotal(Q.d); return n == null ? `<div><span>${x.t('qt.noTotal')}</span></div>` : `<div class="grand"><span>${x.t('qt.total')}</span><b dir="ltr">${fmtSatang(n)} ฿</b></div>`; };
function footHtml() {
  const { t, icon, esc } = x, can = x.canEdit(), b = Q.busy;
  return `${Q.id && x.admin() ? `<button type="button" class="btn danger-ghost bl-del" data-act="qt-del" title="${esc(t('btn.delete'))}">${icon('trash', 16)}<span>${t('btn.delete')}</span></button>` : ''}<span class="sp"></span>
    ${can ? `<button type="button" class="btn ghost" data-act="qt-save" ${b ? 'disabled' : ''}>${b === 'save' ? '<span class="spin sm"></span>' : ''}<span>${t('btn.save')}</span></button>` : ''}
    <button type="button" class="btn primary" data-act="qt-pdf" ${b ? 'disabled' : ''}>${b === 'pdf' ? '<span class="spin sm"></span>' : icon('download', 17)}<span>PDF</span></button>`;
}
const foot = () => { const el = $('.sheet.quote .foot'); if (el && Q) el.innerHTML = footHtml(); };
function fit() {
  const sc = $('#qtScroll'), host = $('#qtHost'); if (!sc || !host) return;
  const cs = getComputedStyle(sc), w = sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), h = sc.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  let k = w / PAGE.w; if (!matchMedia('(max-width: 900px)').matches && h > 0) k = Math.min(k, h / PAGE.h);
  host.style.setProperty('--bill-k', Math.max(.15, Math.floor(k * 1000) / 1000));
}
function preview() {
  if (raf) return;
  raf = requestAnimationFrame(async () => {
    try { await billFonts(); } catch { /* offline: the fallback font */ }
    raf = 0; const host = $('#qtHost'); if (!Q || !host) return;
    $('#qtLong').hidden = renderQuote(host, { ...Q.d, no: Q.no }, issuer()); fit();
    const sc = $('#qtScroll'); if (ro?.el !== sc) { ro?.disconnect(); ro = new ResizeObserver(fit); ro.el = sc; ro.observe(sc); }
  });
}
/** Saves the form when something changed. Returns the stored quotation, or null (the message was shown). */
async function saveQuote(me, pdf = '') {
  if (!cleanQuote(me.d)) { x.toast(x.t('qt.bad'), 'err'); return null; }
  const at = JSON.stringify(me.d);
  try {
    const { quote } = await me.store.quoteSave({ id: me.id, was: me.was, reqId: me.reqId, quote: me.d, pdf });
    if (x.store() !== me.store) return null;
    Object.assign(me, { id: quote.id, no: quote.no, was: quote.upAt || quote.at, mark: at }); put('quotes', quote); KEEP.delete(keyOf(me)); KEEP.delete(quote.pid || quote.cid);
    return quote;
  } catch (e) { if (x.store() === me.store) { if (e.code === 'changed') { x.toast(x.t('qt.changed'), 'err'); load(); } else x.handleError(e); } return null; }
}
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
async function makePdf(q) {
  try { await billFonts(); } catch { }
  const host = document.createElement('div'); host.className = 'bill-host'; host.style.cssText = 'position:fixed;left:-20000px;top:0;width:794px;max-width:none;pointer-events:none;--bill-k:1'; host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  try {
    if (!renderQuote(host, q, issuer())) throw Object.assign(new Error('long'), { long: true });
    await Promise.all([...host.querySelectorAll('img')].map(i => i.decode().catch(() => { }))); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return (await (await import('./billexport.js')).exportPdf([...host.querySelectorAll('.bill-sheet')], { title: q.no })).blob;
  } finally { host.remove(); }
}
/** Step 1: confirm, with one start date per insurance type (they go to separate fields of the vehicle) */
function convertSheet(id) {
  const { t, esc, icon } = x, p = D?.v?.prospects.find(z => z.id === id); if (!p) return;
  const me = CV = { id, starts: p.plate ? startsOf(p, D.v.quotes) : undefined, busy: false };
  x.sheet({ title: t('qt.convert'), sub: `<bdi>${esc(p.name)}</bdi>${plateOf(p.plate)}`, body: `<form class="form" id="qtcForm" novalidate><p class="sh-text">${t('qt.convertQ', { x: `<b><bdi>${esc(p.name)}</bdi></b>` })}</p>
      ${me.starts ? `<div class="inc-h"><h2>${t('qt.startsT')}</h2></div><p class="muted">${t('qt.startsTip')}</p><div class="inc-g2">${PTYPES.map(k => `<label class="fld"><span class="fl">${TYPE[k]}</span><input type="date" name="${k}" value="${esc(me.starts[k])}"></label>`).join('')}</div>` : `<p class="note">${icon('info', 15)}<span>${t('qt.noPlate')}</span></p>`}</form>`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button type="button" class="btn primary" data-act="qt-cgo">${icon('userplus', 16)}<span>${t('qt.convert')}</span></button>` });
  $('#qtcForm').addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); ACTS['qt-cgo'](); });
}
async function convert(id, more = {}) {
  const { t, esc, icon } = x, store = x.store(), p = D?.v?.prospects.find(z => z.id === id), me = CV; if (!p || me?.id !== id || me.busy) return;
  me.busy = true; x.toast(t('qt.converting'));
  let r; try { r = await x.thenNews(() => store.prospectConvert({ id, cid: more.cid || '', confirm: !!more.confirm, ...(me.starts ? { starts: me.starts } : {}), ...(more.car == null ? {} : { car: more.car }) })); }
  catch (e) { return x.store() === store && x.handleError(e); } finally { me.busy = false; }
  if (x.store() !== store) return;
  if (r.askCar) return x.sheet({ title: t('qt.carT'), sub: `<bdi>${esc(x.customer(more.cid)?.name || '')}</bdi>`, body: `<p class="sh-text">${t('qt.carQ', { x: `<b dir="ltr">${esc(r.askCar.plate)}</b>${r.askCar.vehicle ? ` · <bdi>${esc(r.askCar.vehicle)}</bdi>` : ''}` })}</p>`,
    foot: `<button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><span class="sp"></span><button type="button" class="btn ghost" data-act="qt-car" data-id="${esc(id)}" data-cid="${esc(more.cid)}">${t('qt.carNo')}</button><button type="button" class="btn primary" data-act="qt-car" data-v="1" data-id="${esc(id)}" data-cid="${esc(more.cid)}">${icon('car', 16)}<span>${t('qt.carYes')}</span></button>` });
  if (r.dup) return x.sheet({ title: t('qt.dupT'), sub: `<bdi>${esc(p.name)}</bdi>`, body: `<p class="sh-text">${t('qt.dupText')}</p><div class="as-res">${r.dup.map(c => `<button type="button" class="as-row" data-act="qt-link" data-id="${esc(id)}" data-cid="${esc(c.id)}">${icon('users', 20)}<span><b>${esc(c.name)}</b><small>${t('qt.same')}: ${c.why.map(w => t('cf.' + w)).join(', ')}</small></span><em class="pill ok">${t('qt.link')}</em></button>`).join('')}</div>`,
    foot: `<button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><span class="sp"></span><button type="button" class="btn ghost" data-act="qt-force" data-id="${esc(id)}">${icon('userplus', 16)}<span>${t('dup.createAnyway')}</span></button>` });
  CV = null; put('prospects', r.prospect); x.close(); x.toast(t('qt.converted'));
  if (!x.customer(r.customer.id)) await x.reload();   // the light check could not bring it
  if (x.store() === store) x.openCustomer(r.customer.id, r.vehicleId || '');
}

const VIEW_OK = new Set(['qt-deal', 'qt-open', 'qt-filter', 'qt-retry', 'qt-tab', 'qt-pdf']);
const ACTS = {
  'qt-deal'(el) { dealSheet(el.dataset.key); },
  'qt-filter'(el) { L.f = el.dataset.v; quotePage(); },
  'qt-retry'() { if (D) { D.err = false; D.at = 0; } x.redraw(); },
  'qt-pnew'() { prospectSheet(); },
  'qt-pedit'(el) { const p = D?.v?.prospects.find(z => z.id === el.dataset.id); if (p) prospectSheet(p); },
  async 'qt-psave'() {
    const me = PF, f = $('#qtpForm'); if (!me || !f || me.busy) return;
    for (const el of f.elements) if (el.name) me.v[el.name] = el.value.trim();
    if (!cleanProspect(me.v)) { drawProspect(true); return x.toast(x.t('qt.nameReq'), 'err'); }
    me.busy = true; $('#qtpSave').disabled = true;
    try {
      const { prospect } = await me.store.prospectSave({ id: me.id, was: me.was, reqId: me.reqId, prospect: me.v });
      if (x.store() !== me.store) return;
      put('prospects', prospect); x.close(); x.toast(x.t('t.saved')); x.redraw(); dealSheet(prospect.id);
    } catch (e) {
      me.busy = false; if ($('#qtpSave')) $('#qtpSave').disabled = false;
      if (x.store() !== me.store) return;
      if (e.code === 'changed') { x.toast(x.t('qt.changed'), 'err'); load(); } else x.handleError(e);
    }
  },
  async 'qt-pdel'(el) {
    const id = el.dataset.id, store = x.store(), p = D?.v?.prospects.find(z => z.id === id); if (!p || !x.admin()) return;
    if (!await x.confirm(x.t('qt.pdelQ', { x: `<b>${x.esc(p.name)}</b>` }) + x.delTip(), x.t('btn.delete')) || x.store() !== store) return;
    await store.prospectDelete(id); if (x.store() !== store) return;
    drop('prospects', id); if (D?.v) D.v.quotes = D.v.quotes.filter(q => q.pid !== id); x.close(); x.toast(x.t('qt.deleted')); x.redraw();
  },
  async 'qt-status'(el) {
    const z = deals().find(k => k.key === el.dataset.key), v = el.dataset.v, store = x.store(); if (!z || (z.status === v)) return;
    if (z.p) { const { prospect } = await store.prospectSave({ id: z.p.id, was: z.p.upAt || z.p.at, prospect: { ...z.p, status: v } }); if (x.store() !== store) return; put('prospects', prospect); }
    // a customer's deal: the status of its newest offer; "not bought" / "waiting" also takes back an earlier "bought" of the same season
    else for (const q of z.quotes.filter((q, i) => !i || (v !== 'bought' && q.status === 'bought' && q.issue >= addDay(z.quotes[0].issue, -180)))) { const r = await store.quoteStatus(q.id, v); if (x.store() !== store) return; put('quotes', r.quote); }
    x.toast(x.t('t.saved')); x.redraw(); dealSheet(z.key);
  },
  'qt-convert'(el) { convertSheet(el.dataset.id); },
  'qt-cgo'() { const f = $('#qtcForm'); if (!CV || !f) return; if (CV.starts) for (const k of PTYPES) CV.starts[k] = f.elements[k].value; return convert(CV.id); },
  'qt-link'(el) { return convert(el.dataset.id, { cid: el.dataset.cid }); },
  'qt-car'(el) { return convert(el.dataset.id, { cid: el.dataset.cid, car: el.dataset.v === '1' }); },
  'qt-force'(el) { return convert(el.dataset.id, { confirm: true }); },
  'qt-pick'() {   // new quotation: for a prospect or for a customer?
    const { t, esc, icon } = x, ps = (D?.v?.prospects || []).filter(p => p.status !== 'bought').sort((a, b) => String(b.at).localeCompare(String(a.at)));
    x.sheet({ title: t('qt.new'), sub: t('qt.forWho'), body: `<div class="as-res"><button type="button" class="as-row" data-act="qt-pnew">${icon('userplus', 20)}<span><b>${t('qt.pNew')}</b><small>${t('qt.pSub')}</small></span></button>
      <button type="button" class="as-row" data-act="pick-customer" data-next="quote">${icon('users', 20)}<span><b>${t('qt.customers')}</b><small>${t('pick.title')}</small></span></button>
      ${ps.slice(0, 60).map(p => `<button type="button" class="as-row" data-act="qt-new" data-pid="${esc(p.id)}">${icon('file', 20)}<span><b>${esc(p.name)}</b><small>${TYPE[p.ptype]}${plateOf(p.plate)}</small></span></button>`).join('')}</div>` });
  },
  'qt-new'(el) { return openQuote({ pid: el.dataset.pid || '', cid: el.dataset.cid || '' }); },
  'qt-open'(el) { const q = D?.v?.quotes.find(z => z.id === el.dataset.id); return q && openQuote({ q }); },
  'qt-tab'(el) { if (Q) { Q.tab = el.dataset.v; drawQuote(); } },
  'qt-ptype'(el) { if (Q) { Q.d.ptype = el.dataset.v; drawQuote(); } },
  'qt-mode'(el) { if (Q) { Q.d.mode = el.dataset.v; drawQuote(); } },
  'qt-addrow'() { if (Q && Q.d.items.length < MAX_ITEMS) { Q.d.items.push({ insurer: '', cls: '', cover: '', ded: '', price: '', remark: '' }); drawQuote(); } },
  'qt-rm'(el) { if (Q && Q.d.items.length > 1) { Q.d.items.splice(+el.dataset.i, 1); drawQuote(); } },
  async 'qt-save'() {
    const me = Q; if (!me || me.busy) return;
    me.busy = 'save'; foot(); const q = await saveQuote(me); me.busy = '';
    if (q) { x.toast(x.t('qt.savedNo', { no: '\u2066' + q.no + '\u2069' })); x.redraw(); if (Q === me) drawQuote(); } else if (Q === me) foot();
  },
  async 'qt-pdf'() {
    const me = Q; if (!me || me.busy) return;
    const can = x.canEdit(); me.busy = 'pdf'; foot();
    try {
      const q = can ? await saveQuote(me) : { ...me.d, no: me.no }; if (!q) return;   // the number first, then the paper
      const blob = await makePdf(q); if (x.store() !== me.store) return;
      x.download(blob, `${q.no} - ${q.name}`.replace(/[\\/:*?"<>|\n]/g, ' ').slice(0, 120) + '.pdf');
      if (can) { const data = await b64(blob); try { const r = await me.store.quoteSave({ id: me.id, was: me.was, quote: q, pdf: data }); if (x.store() === me.store) put('quotes', r.quote); } catch (e) { if (x.store() === me.store) x.toast(x.t('qt.pdfErr'), 'err'); } }
      x.redraw();
    } catch (e) { x.toast(x.t(e.long ? 'qt.tooLong' : 'qt.pdfFail'), 'err'); }
    finally { me.busy = ''; if (Q === me) drawQuote(); }
  },
  async 'qt-del'() {
    const me = Q; if (!me?.id || !x.admin()) return;
    x.onClose(null); Q = null;
    if (!await x.confirm(x.t('qt.delQ', { x: `<b dir="ltr">${x.esc(me.no)}</b>` }) + x.delTip(), x.t('btn.delete')) || x.store() !== me.store) return;
    await me.store.quoteDelete(me.id); if (x.store() !== me.store) return;
    drop('quotes', me.id); x.close(); x.toast(x.t('qt.deleted')); x.redraw();
  },
};
export const quoteFor = cid => openQuote({ cid });
export function initQuotes(ctx) {
  x = ctx;
  return Object.fromEntries(Object.entries(ACTS).map(([k, fn]) => [k, el => !quotesOn() ? undefined : VIEW_OK.has(k) || x.canEdit() ? fn(el) : x.toast(x.t('err.role'), 'err')]));
}
