/*
 * v5.6 "Trash & History" (OWNER ONLY, enforced in Code.gs: histList / histRestore need the script owner),
 * "Find duplicate vehicles" (admin) and the safe vehicle delete (admin: soft delete, optionally move the files first).
 * Nothing here deletes: deletes only hide an item (tag `del`), every change is listed in the history with one Restore,
 * and a restore is itself a history line that can be restored. A conflict with a newer change shows both values.
 */
import { findDupes } from './vehicles.js';

let x = null, H = null, D = null, VD = null;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HIDDEN_KEYS = new Set(['del', 'legacyHidden', 'parent']);   // technical: the verb already says it

/* ---------- Trash & History ---------- */
const KIND_ICON = { edit: 'edit', delete: 'trash', restore: 'history', move: 'move', month: 'calendar', plate: 'car', merge: 'move', create: 'plus', unshare: 'link' };
function val(v) {
  const s = v == null ? '' : String(v);
  if (!s) return '—';
  if (s.startsWith('[{"insurer"')) try { return JSON.parse(s).map(r => [r.insurer, r.price].filter(Boolean).join(' ')).join(' · ').slice(0, 120); } catch { }   // v6.2 price rows of a quotation
  if (['waiting', 'bought', 'lost'].includes(s)) return x.t('qs.' + s);
  return ISO.test(s) ? x.fmtDay(s) : s.length > 60 ? s.slice(0, 57) + '…' : s;
}
function when(at) {
  const d = new Date(at);
  return isNaN(d) ? '' : `${x.fmtDay(at.slice(0, 10))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
/** One plain line: "Vehicle 99-9999 edited: Start date 01/10/2569 → 10/01/2569" */
export function lineText(e, t, fieldLabel, fmt = val) {
  const what = `${t('hs.t.' + (e.type || 'file'))} ${e.target?.label || ''}`.trim();
  const ch = (e.changes || []).filter(c => !HIDDEN_KEYS.has(c.k)).map(c => `${fieldLabel(c.k)} ${fmt(c.old)} → ${fmt(c.new)}`).join(' · ');
  const verb = t('hs.k.' + (e.kind || 'edit'));
  const n = e.kind === 'merge' || e.kind === 'move' ? (e.extra?.files?.length || '') : '';
  return `${what} ${verb}${n ? ` (${t('hs.files', { n })})` : ''}${ch ? ': ' + ch : ''}`;
}
function drawHist() {
  if (!H) return;
  const { t, esc, icon } = x;
  const rows = H.items.map(e => `<div class="hs-row ${e.undone ? 'done' : ''}">
    <span class="hs-ic k-${esc(e.kind)}">${icon(KIND_ICON[e.kind] || 'edit', 16)}</span>
    <div class="hs-txt"><p>${esc(lineText(e, t, x.fieldLabel))}</p><small>${e.role === 'staff' ? `<em class="role-chip r-staff">${t('role.staff')}</em> ` : ''}${esc(e.byName || e.by || '')} · ${esc(when(e.at))}${e.undone ? ` · <em>${t('hs.restored')}</em>` : ''}</small></div>
    ${e.undone || e.extra?.norestore ? '' : `<button type="button" class="btn ghost sm" data-act="hs-restore" data-id="${esc(e.id)}">${icon('history', 15)}<span>${t('hs.restore')}</span></button>`}
  </div>`).join('');
  const box = document.querySelector('#hsList');
  const html = H.loading && !H.items.length ? `<p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p>`
    : (rows || `<p class="sh-text">${t('hs.none')}</p>`) + (H.more ? `<div class="hs-more"><button type="button" class="btn ghost" data-act="hs-more" ${H.loading ? 'disabled' : ''}>${t('hs.more')}</button></div>` : '');
  if (box) { box.innerHTML = html; return; }
  x.sheet({ title: t('hs.title'), sub: t('hs.sub'), cls: 'wide', body: `<p class="note">${icon('info', 15)}<span>${t('hs.explain')}</span></p>
    <div class="hs-bar"><label class="hs-search">${icon('search', 17)}<input type="search" id="hsQ" placeholder="${t('hs.search')}" value="${esc(H.q)}" autocomplete="off"></label>
    ${x.staffOn?.() ? `<div class="seg hs-who" role="group" aria-label="${esc(t('hs.who'))}">${['', 'staff'].map(r => `<button type="button" data-act="hs-role" data-r="${r}" aria-pressed="${H.role === r}" class="${H.role === r ? 'on' : ''}">${t(r ? 'hs.staffOnly' : 'hs.everyone')}</button>`).join('')}</div>` : ''}</div>
    <div class="hs-list" id="hsList" aria-live="polite">${html}</div>`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` });
  x.onClose(() => { H = null; });
  const q = document.querySelector('#hsQ'); let tm = 0;
  q?.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { if (H) { H.q = q.value.trim(); load(true); } }, 350); });
}
async function load(fresh) {
  if (!H) return;
  const keep = H, before = fresh ? '' : keep.more || '';
  keep.loading = true; if (fresh) keep.items = []; drawHist();
  try {
    const r = await x.store().histList(keep.q, before, keep.role);
    if (H !== keep) return;
    keep.items = fresh ? r.items : keep.items.concat(r.items); keep.more = r.more || false;   // v5.6.2: the cursor string, not true
  } catch (e) { x.handleError(e); }
  keep.loading = false; if (H === keep) drawHist();
}
export function openHistory() {
  if (!x.owner()) return x.toast(x.t('err.role'), 'err');
  H = { q: '', role: '', items: [], more: false, loading: true }; drawHist(); load(true);
  x.staffSeen?.();   // v6.0: the owner's "new Staff work" badge is cleared once the history is opened
}
async function restore(id, pick) {
  const { t, esc } = x, keep = H, e = keep?.items.find(i => i.id === id);
  if (!e) return;
  if (!pick) {
    x.onClose(null);
    const ok = await x.confirm(t('hs.restoreQ', { x: `<b>${esc(lineText(e, t, x.fieldLabel))}</b>` }), t('hs.restore'), false);
    H = keep;
    if (!ok) return drawHist();
  }
  const store = x.store();
  try {
    const r = await store.histRestore(id, pick);
    if (x.store() !== store) return;   // v5.6.2: locked / signed out meanwhile: nothing is drawn again
    if (r?.conflict?.length) return conflictSheet(e, r.conflict);
    if (/^prb/.test(e.type) || (e.extra?.ops || []).some(o => /^prb/.test(o.type))) x.prbStale?.();   // the PRB section reloads its rows
    toast2(t('hs.done'));
    await x.reload();
    if (H === keep) load(true); else { H = keep; drawHist(); load(true); }
  } catch (err) {
    if (x.store() !== store) return;
    H = keep; drawHist();
    if (err.code === 'parent_deleted') return x.toast(t('hs.parentDel', { x: err.extra?.parent?.label || '' }), 'err');
    if (err.code === 'conflict') return x.toast(t('hs.conflictMove'), 'err');
    x.handleError(err);
  }
}
function toast2(m) { x.toast(m, 'ok'); }
/** A newer change touched the same field: show the saved old value and today's value, the owner chooses per field */
function conflictSheet(e, list) {
  const { t, esc, icon } = x, keep = H;
  x.sheet({ title: t('hs.conflict'), sub: esc(lineText(e, t, x.fieldLabel)), cls: 'wide', body: `<p class="note warn">${icon('alert', 15)}<span>${t('hs.conflictTip')}</span></p>
    <form id="hsPick" class="hs-pick">${list.map((c, i) => `<fieldset class="fgroup"><legend>${esc(x.fieldLabel(c.k))}</legend>
      <label class="hs-opt"><input type="radio" name="p${i}" value="old" checked><span><small>${t('hs.useOld')}</small><b>${esc(val(c.old))}</b></span></label>
      <label class="hs-opt"><input type="radio" name="p${i}" value="current"><span><small>${t('hs.useNow')}</small><b>${esc(val(c.current))}</b></span></label>
    </fieldset>`).join('')}</form>`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="hs-back">${t('btn.cancel')}</button><button type="button" class="btn primary" data-act="hs-pick" data-id="${esc(e.id)}">${t('hs.restore')}</button>` });
  x.onClose(() => { H = null; });
  H = keep; H.conflict = list;
}

/* ---------- find duplicate vehicles (admin) ---------- */
function vehCard(v, g, i) {
  const { t, esc } = x, n = x.files().filter(f => f.vehicleId === v.id).length;
  const row = (k, s) => s ? `<div><dt>${esc(x.fieldLabel(k))}</dt><dd ${/plate|policyNo/.test(k) ? 'dir="ltr"' : ''}>${esc(val(s))}</dd></div>` : '';
  return `<label class="dp-card ${g.keep === v.id ? 'on' : ''}">
    <span class="dp-top"><input type="radio" name="dk${i}" value="${esc(v.id)}" ${g.keep === v.id ? 'checked' : ''} data-dp-keep="${i}"><b>${t(g.keep === v.id ? 'dp.keep' : 'dp.drop')}</b><em>${esc(x.ymText(v.ym))}</em></span>
    <dl>${row('plate', v.plate)}${row('insurer', v.insurer)}${row('policyNo', v.policyNo)}${row('policyStart', v.policyStart)}${row('policyExpiry', v.policyExpiry)}${row('premium', v.premium)}${row('brand', [v.brand, v.model].filter(Boolean).join(' '))}</dl>
    <small class="dp-n">${v.legacy ? t('dp.legacy') : t('dp.nfiles', { n })}</small></label>`;
}
function drawDupes() {
  if (!D) return;
  const { t, esc, icon } = x;
  x.sheet({ title: t('dp.title'), sub: t('dp.sub'), cls: 'xwide', body: `<p class="note">${icon('info', 15)}<span>${t('dp.explain')}</span></p>
    ${D.groups.length ? D.groups.map((g, i) => `<section class="dp-group ${g.done ? 'done' : ''}">
      <header><b dir="ltr">${esc(g.plate)}</b><small>${esc(x.customer(g.cid)?.name || '')}</small>${g.done ? `<em class="ok">${icon('check', 14)} ${t('dp.merged')}</em>` : ''}</header>
      ${g.done ? '' : `<div class="dp-cards">${g.items.map(v => vehCard(v, g, i)).join('')}</div>
      <div class="dp-act"><span class="sp"></span><button type="button" class="btn primary" data-act="dp-preview" data-i="${i}">${icon('eye', 16)}<span>${t('dp.preview')}</span></button></div>`}
    </section>`).join('') : `<p class="sh-text">${icon('check', 15)} ${t('dp.none')}</p>`}`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` });
  x.onClose(() => { D = null; });
  document.querySelectorAll('[data-dp-keep]').forEach(r => r.addEventListener('change', () => { const g = D?.groups[+r.dataset.dpKeep]; if (g) { g.keep = r.value; drawDupes(); } }));
}
export function openDupes() {
  if (!x.admin()) return x.toast(x.t('err.role'), 'err');
  const groups = findDupes(x.customers(), x.records()).map(g => {
    // keep: a real record (the legacy has no folder), the one with the most files, then the newest month
    const n = v => x.files().filter(f => f.vehicleId === v.id).length;
    const best = [...g.items].sort((a, b) => (!!a.legacy - !!b.legacy) || n(b) - n(a) || String(b.ym).localeCompare(String(a.ym)))[0];
    return { ...g, keep: best.id };
  });
  D = { groups }; drawDupes();
}
/** Preview: which files move where. Nothing changes before "Move files and remove the duplicate". */
function moves(fromId, toId) {
  return x.files().filter(f => f.vehicleId === fromId).map(f => ({ f, slot: f.vslot || '', to: toId }));
}
function previewHtml(list, to) {
  const { t, esc } = x;
  return list.length ? `<ul class="dp-moves">${list.map(m => `<li><span class="nm">${esc(m.f.name)}</span><span class="arr">→</span><span>${esc(x.slotName(m.slot))} · <b dir="ltr">${esc(to.plate)}</b> ${esc(x.ymText(to.ym))}</span></li>`).join('')}</ul>`
    : `<p class="sh-text">${t('dp.noFiles')}</p>`;
}
async function dupPreview(i) {
  const g = D?.groups[i]; if (!g) return;
  const { t, esc, icon } = x, keep = g.items.find(v => v.id === g.keep), drops = g.items.filter(v => v.id !== g.keep);
  if (keep.legacy && drops.some(v => x.files().some(f => f.vehicleId === v.id))) return x.toast(t('dp.keepLegacy'), 'err');
  const keepD = D;
  x.sheet({ title: t('dp.previewT'), sub: `<b dir="ltr">${esc(g.plate)}</b> · ${esc(x.customer(g.cid)?.name || '')}`, cls: 'wide',
    body: `<p class="note">${icon('info', 15)}<span>${t('dp.previewTip', { x: esc(x.ymText(keep.ym)) })}</span></p>
      ${drops.map(v => `<h3 class="dv-h"><span dir="ltr">${esc(v.plate)}</span> · ${esc(x.ymText(v.ym))}${v.legacy ? ` · ${t('dp.legacy')}` : ''}</h3>${previewHtml(moves(v.id, keep.id), keep)}`).join('')}`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="dp-back">${t('btn.back')}</button><button type="button" class="btn primary" data-act="dp-apply" data-i="${i}">${icon('move', 16)}<span>${t('dp.apply')}</span></button>` });
  x.onClose(() => { D = null; });
  D = keepD;
}
async function dupApply(i) {
  const g = D?.groups[i]; if (!g || D.busy) return;
  const keepD = D, drops = g.items.filter(v => v.id !== g.keep);
  keepD.busy = true;
  const btn = document.querySelector('[data-act=dp-apply]'); if (btn) btn.disabled = true;
  const hist = []; let kept = 0;
  try {
    for (const v of drops) {
      const fileIds = x.files().filter(f => f.vehicleId === v.id).map(f => f.id);
      const r = await x.store().vehMerge({ fromId: v.id, toId: g.keep, fileIds, deleteFrom: true });
      if (r?.id) hist.push(r.id);
      if (r && r.deleted === false) kept++;
    }
    g.done = !kept; g.hist = hist;
    x.toast(x.t(kept ? 'dp.kept' : 'dp.doneT'), kept ? 'err' : 'ok');   // v5.6.2: a new file arrived meanwhile: that vehicle stays
  } catch (e) { x.handleError(e); }
  keepD.busy = false;
  await x.reload();
  D = keepD; drawDupes();
}

/* ---------- delete a vehicle (admin): soft delete, offer to move its files to another vehicle first ---------- */
export function deleteVehicleSheet(id) {
  if (!x.admin()) return x.toast(x.t('err.role'), 'err');
  const v = x.vehById(id); if (!v) return;
  const files = v.legacy ? [] : x.files().filter(f => f.vehicleId === id);
  const others = x.vehiclesOf(v.customerId).filter(o => o.id !== id && !o.legacy);
  VD = { id, v, files, others, to: '' };
  drawVD();
}
function drawVD() {
  if (!VD) return;
  const { t, esc, icon } = x, { v, files, others, to } = VD, target = others.find(o => o.id === to);
  const opt = o => `<option value="${esc(o.id)}" ${o.id === to ? 'selected' : ''}>${esc(o.plate)} · ${esc(x.ymText(o.ym))}${o.insurer ? ' · ' + esc(o.insurer) : ''}</option>`;
  x.sheet({ title: t('vd.title'), sub: `<b dir="ltr">${esc(v.plate || '—')}</b> · ${esc(x.ymText(v.ym))}`, cls: 'wide',
    body: `<p class="note">${icon('info', 15)}<span>${t('vd.explain')}</span></p>
      ${files.length ? `<h3 class="dv-h">${t('vd.files', { n: files.length })}</h3>
        ${others.length ? `<label class="fld"><span class="fl">${t('vd.moveTo')}</span><select id="vdTo"><option value="">${t('vd.keepHere')}</option>${others.map(opt).join('')}</select></label>` : `<p class="muted">${t('vd.noOther')}</p>`}
        ${target ? previewHtml(moves(v.id, target.id), target) : `<ul class="dp-moves">${files.map(f => `<li><span class="nm">${esc(f.name)}</span><span>${esc(x.slotName(f.vslot || ''))}</span></li>`).join('')}</ul>`}` : `<p class="sh-text">${t('vd.empty')}</p>`}`,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.cancel')}</button><button type="button" class="btn danger" data-act="vd-apply">${icon('trash', 16)}<span>${t(target ? 'vd.moveDel' : 'vh.remove')}</span></button>` });
  x.onClose(() => { VD = null; });
  document.querySelector('#vdTo')?.addEventListener('change', e => { if (VD) { VD.to = e.target.value; drawVD(); } });
}
async function vdApply() {
  if (!VD || VD.busy) return;
  const keep = VD; keep.busy = true;
  const btn = document.querySelector('[data-act=vd-apply]'); if (btn) btn.disabled = true;
  try {
    let r = null;
    if (keep.to) r = await x.store().vehMerge({ fromId: keep.id, toId: keep.to, fileIds: keep.files.map(f => f.id), deleteFrom: true });
    else await x.store().deleteVehicle(keep.id);
    VD = null; x.onClose(null); x.close();
    await x.reload();
    if (r && r.deleted === false) x.toast(x.t('dp.kept'), 'err');   // v5.6.2: files moved, the vehicle stays (it has a newer file)
    else x.toast(x.t(x.owner() ? 'vd.doneOwner' : 'vd.done'), 'ok');
  } catch (e) { keep.busy = false; if (btn) btn.disabled = false; x.handleError(e); }
}

export function initTrash(ctx) {
  x = ctx;
  return {
    'hs-open'() { return openHistory(); },
    'hs-role'(el) {
      if (!H || H.role === el.dataset.r) return;
      H.role = el.dataset.r;
      document.querySelectorAll('.hs-who button').forEach(b => { const on = b.dataset.r === H.role; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      return load(true);
    },
    'hs-more'() { if (H && !H.loading) return load(false); },
    'hs-restore'(el) { return restore(el.dataset.id); },
    'hs-back'() { if (H) { H.conflict = null; drawHist(); } },
    'hs-pick'(el) {
      const list = H?.conflict; if (!list) return;
      const pick = {};
      list.forEach((c, i) => { pick[c.k] = document.querySelector(`#hsPick input[name=p${i}]:checked`)?.value || 'old'; });
      H.conflict = null; drawHist();
      return restore(el.dataset.id, pick);
    },
    'dup-open'() { return openDupes(); },
    'dp-preview'(el) { return dupPreview(+el.dataset.i); },
    'dp-back'() { if (D) drawDupes(); },
    'dp-apply'(el) { return dupApply(+el.dataset.i); },
    'vd-apply'() { return vdApply(); },
  };
}
