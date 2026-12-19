/*
 * v6.0 "Backup" (OWNER ONLY, enforced in Code.gs): a daily copy of the app's records (never the files) in
 * root/_app/backups, the newest 30 are kept. "Restore from backup" first shows every difference
 * (value now → value in the backup); only the ticked rows are written back, by merging, and the restore is one
 * line in Trash & History, so it can be undone. Nothing is moved and no file content is touched.
 */
let x = null, B = null, P = null;

const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1024)) + ' KB';
const ISO = /^\d{4}-\d{2}-\d{2}$/;
function val(v) {
  const s = v == null ? '' : String(v);
  if (!s) return '—';
  return ISO.test(s) ? x.fmtDay(s) : s.length > 70 ? s.slice(0, 67) + '…' : s;
}
function fieldName(r) {
  const { t } = x;
  if (r.field === 'del') return t('bk.fDel');
  return x.fieldLabel(r.field);
}
function delVal(r, v) { return r.field === 'del' ? x.t(String(v) === '1' ? 'bk.hidden' : 'bk.shown') : val(v); }

/* ---------- list of backups ---------- */
function drawList() {
  if (!B) return;
  const { t, esc, icon } = x;
  const s = B.status;
  const rows = s?.list?.length ? s.list.map((b, i) => `<div class="team-row bk-row" style="--i:${Math.min(i, 10)}">
      <span class="ava dv-ava">${icon('history', 17)}</span>
      <span class="tmain"><b>${esc(x.fmtDay(b.day))}</b><small>${esc(fmtSize(b.size))}${i === 0 ? ` · ${t('bk.newest')}` : ''}</small></span>
      <button type="button" class="btn ghost sm" data-act="bk-preview" data-id="${esc(b.id)}" data-day="${esc(b.day)}">${icon('search', 15)}<span>${t('bk.preview')}</span></button>
    </div>`).join('') : `<p class="sh-text">${t('bk.none')}</p>`;
  const body = !s ? `<p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p>` : `
    <p class="note">${icon('info', 15)}<span>${t('bk.explain')}</span></p>
    <div class="set-card bk-auto"><span class="lbl">${t('bk.daily')}</span>
      <div class="seg" role="group" aria-label="${esc(t('bk.daily'))}">${[1, 0].map(n => `<button type="button" data-act="bk-set" data-v="${n}" class="${!!s.on === !!n ? 'on' : ''}" aria-pressed="${!!s.on === !!n}" ${B.busy ? 'disabled' : ''}>${t(n ? 'bk.on' : 'bk.off')}</button>`).join('')}</div>
      <span class="set-note">${s.on ? t('bk.onNote') : t('bk.offNote')}</span></div>
    <div class="bk-head"><h3 class="dv-h">${t('bk.list')}</h3><button type="button" class="btn ghost sm" data-act="bk-now" ${B.busy ? 'disabled' : ''}>${B.busy === 'now' ? '<span class="spin sm"></span>' : icon('plus', 15)}<span>${t('bk.now')}</span></button></div>
    <div class="team-list">${rows}</div>`;
  x.sheet({ title: t('bk.title'), sub: t('bk.sub'), cls: 'wide', body,
    foot: `<span class="sp"></span><button type="button" class="btn ghost" data-act="close-sheet">${t('btn.close')}</button>` });
  x.onClose(() => { B = null; });
}
async function loadList() {
  const keep = B;
  try { const s = await x.store().backupStatus(); if (B === keep) { keep.status = s; drawList(); } }
  catch (e) { x.handleError(e); }
}
export function openBackups() {
  if (!x.owner()) return x.toast(x.t('err.role'), 'err');
  B = { status: null, busy: '' }; drawList(); loadList();
}

/* ---------- preview + restore ---------- */
function drawPreview() {
  if (!P) return;
  const { t, esc, icon } = x;
  const picked = P.rows.filter(r => P.on.has(r.key)).length;
  const rows = P.rows.map(r => `<label class="bk-diff ${P.on.has(r.key) ? 'on' : ''}">
      <input type="checkbox" data-bk-key="${esc(r.key)}" ${P.on.has(r.key) ? 'checked' : ''}>
      <span class="bk-txt"><b>${esc(t('hs.t.' + r.type))} <bdi>${esc(r.label || '')}</bdi></b>
        <small>${esc(fieldName(r))}</small>
        <span class="bk-vals"><bdi class="bk-now" title="${esc(t('bk.now2'))}">${esc(delVal(r, r.now))}</bdi>${icon('chev', 13)}<bdi class="bk-then" title="${esc(t('bk.then'))}">${esc(delVal(r, r.then))}</bdi></span></span>
      ${P.conf.has(r.key) ? `<em class="role-chip r-staff">${t('bk.changed')}</em>` : ''}
    </label>`).join('');
  const body = P.loading && !P.rows.length ? `<p class="as-tip"><span class="spin sm"></span>${t('team.loading')}</p>` : `
    <p class="note">${icon('info', 15)}<span>${t('bk.previewTip', { x: x.fmtDay(P.day) })}</span></p>
    ${P.rows.length ? `<div class="bk-tools"><button type="button" class="btn ghost sm" data-act="bk-all">${t('bk.all')}</button><button type="button" class="btn ghost sm" data-act="bk-clear">${t('bk.noneSel')}</button></div>` : ''}
    <div class="bk-list" aria-live="polite">${rows || `<p class="sh-text">${t('bk.same')}</p>`}</div>
    ${P.more ? `<div class="hs-more"><button type="button" class="btn ghost" data-act="bk-more" ${P.loading ? 'disabled' : ''}>${t('hs.more')}</button></div>` : ''}
    ${P.missing?.length ? `<details class="bk-missing"><summary>${t('bk.missing', { n: P.missing.length })}</summary><ul>${P.missing.map(m => `<li>${esc(t('hs.t.' + m.type))} <bdi>${esc(m.label || m.id)}</bdi></li>`).join('')}</ul></details>` : ''}`;
  x.sheet({ title: t('bk.restoreT'), sub: x.fmtDay(P.day), cls: 'wide', body,
    foot: `<button type="button" class="btn ghost" data-act="bk-back">${t('btn.back')}</button><span class="sp"></span>
      <button type="button" class="btn primary" data-act="bk-restore" ${picked && !P.loading ? '' : 'disabled'}>${icon('history', 17)}<span>${t('bk.restoreN', { n: picked })}</span></button>` });
  x.onClose(() => { P = null; B = null; });
}
async function loadPreview(fresh) {
  const keep = P;
  keep.loading = true; drawPreview();
  try {
    const r = await x.store().backupPreview(keep.id, fresh ? '' : keep.more || '');
    if (P !== keep) return;
    // Code.gs: `items` = one row per changed field; an item that no longer exists comes as field 'missing'
    const all = r.items || r.rows || [], rows = all.filter(x => x.field !== 'missing'), gone = all.filter(x => x.field === 'missing');
    keep.rows = fresh ? rows : keep.rows.concat(rows);
    keep.missing = (fresh ? [] : keep.missing).concat(gone);
    keep.more = r.more || '';
  } catch (e) { x.handleError(e); }
  keep.loading = false; if (P === keep) drawPreview();
}
function openPreview(id, day) {
  const back = B;
  P = { id, day, rows: [], on: new Set(), conf: new Set(), missing: [], more: '', loading: true, back };
  drawPreview(); loadPreview(true);
}
async function restore() {
  const { t } = x, keep = P;
  const keys = keep.rows.filter(r => keep.on.has(r.key));
  if (!keys.length) return;
  x.onClose(null);
  const ok = await x.confirm(t('bk.restoreQ', { n: keys.length, x: x.fmtDay(keep.day) }), t('bk.restoreN', { n: keys.length }), false);
  P = keep;
  if (!ok) return drawPreview();
  const store = x.store();
  keep.loading = true; drawPreview();
  try {
    const now = Object.fromEntries(keys.map(r => [r.key, r.now == null ? '' : r.now]));
    const r = await store.backupRestore(keep.id, keys.map(k => k.key), now);
    if (x.store() !== store) return;
    const conflicts = (r?.conflicts || []).map(c => c.key || c);
    await x.reload();
    if (conflicts.length) {
      x.toast(t('bk.someChanged', { n: conflicts.length }), 'err');   // Code.gs restores all or nothing
      keep.on = new Set(); keep.conf = new Set(conflicts);
      if (P === keep) return loadPreview(true);
      return;
    }
    x.toast(t('bk.done', { n: r?.restored ?? keys.length }), 'ok');
    keep.on = new Set(); keep.conf = new Set();
    if (P === keep) loadPreview(true);
  } catch (e) {
    if (x.store() !== store) return;
    keep.loading = false; if (P === keep) drawPreview();
    x.handleError(e);
  }
}

export function initBackups(ctx) {
  x = ctx;
  return {
    'bk-open'() { return openBackups(); },
    async 'bk-set'(el) {
      if (!B?.status || B.busy) return;
      const on = el.dataset.v === '1'; if (!!B.status.on === on) return;
      const keep = B; keep.busy = 'set'; drawList();
      try { await x.store().backupSet(on); x.toast(x.t(on ? 'bk.onDone' : 'bk.offDone'), 'ok'); } catch (e) { x.handleError(e); }
      if (B === keep) { keep.busy = ''; loadList(); }
    },
    async 'bk-now'() {
      if (!B || B.busy) return;
      const keep = B; keep.busy = 'now'; drawList();
      try { await x.store().backupNow(); x.toast(x.t('bk.made'), 'ok'); } catch (e) { x.handleError(e); }
      if (B === keep) { keep.busy = ''; loadList(); }
    },
    'bk-preview'(el) { return openPreview(el.dataset.id, el.dataset.day); },
    'bk-more'() { if (P && !P.loading) return loadPreview(false); },
    'bk-all'() { if (!P) return; P.rows.forEach(r => P.on.add(r.key)); drawPreview(); },
    'bk-clear'() { if (!P) return; P.on.clear(); drawPreview(); },
    'bk-back'() { const back = P?.back; P = null; if (back) { B = back; drawList(); loadList(); } else openBackups(); },
    'bk-restore'() { if (P && !P.loading) return restore(); },
  };
}
/** checkbox changes (called from the app's change listener) */
export function backupChange(el) {
  if (!P || !el.dataset.bkKey) return false;
  if (el.checked) P.on.add(el.dataset.bkKey); else P.on.delete(el.dataset.bkKey);
  el.closest('.bk-diff')?.classList.toggle('on', el.checked);   // in place: the long list keeps its scroll position
  const n = P.rows.filter(r => P.on.has(r.key)).length, go = document.querySelector('[data-act="bk-restore"]');
  if (go) { go.disabled = !n || P.loading; go.querySelector('span').textContent = x.t('bk.restoreN', { n }); }
  return true;
}
