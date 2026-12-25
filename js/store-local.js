// On-device storage (IndexedDB), for trying the app out or working without Drive
import { uid } from './util.js';
import { calcTotals } from './invoice.js';
import { uniqueIn, extOf, withExt } from './naming.js';
import { VFIELDS, VSLOTS, NM_KINDS, plateKey, ymForVehicle, ymOf } from './vehicles.js';
import { withConsent } from './aiconsent.js';
import { FOLDERS, CSLOTS } from './config.js';
import { PRB_FIELDS, prbTotals, findDup } from './prb.js';
import { noOf } from './custno.js';
import { diffChanges, restoreChanges, historyPage } from './history.js';
import { parseDate, addDays, isoToday } from './dates.js';
import { cleanIncome, sameSale, INCOME_FIELDS } from './income.js';
import { cleanProspect, cleanQuote, nextQuoteNo, prospectMatches, startFields, PROSPECT_KEYS, QUOTE_KEYS, DEAL_STATUS, PTYPES as QTYPES } from './quotes.js';

const CUSTOMER_FIELDS = ['name', 'phone', 'email', 'lineId', 'contact2', 'plate', 'car', 'nameEn', 'idNo', 'address', 'dob', 'brand', 'model', 'year', 'color', 'province', 'vin', 'engineNo',
  'insurer', 'policyNo', 'policyType', 'coverage', 'premium', 'policyStart', 'policyExpiry', 'note', 'nick', 'contractDate'];
const HISTORY_STORES = { customer: 'customers', vehicle: 'vehicles', file: 'files', legacy: 'customers' };
const fileParent = f => JSON.stringify([f.customerId || '', f.vehicleId || '', f.vslot || '', f.folder || '', f.cslot || '']);

const ALL_SLOTS = Object.fromEntries(VSLOTS.map(s => [s.id, 1]));
const nowIso = () => new Date().toISOString();
const badCslot = () => Object.assign(new Error('Invalid customer document folder'), { code: 'bad_request' });
function customerSlot(meta) {
  if (meta.cslot === undefined || meta.cslot === '') return '';
  if (!CSLOTS.some(s => s.slot === meta.cslot) || meta.vehicleId || meta.slot || meta.vslot || meta.folder || meta.invoice || meta.kind === 'invoice') throw badCslot();
  return meta.cslot;
}

const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class LocalStore {
  constructor() {
    // Serialize each complete read/modify/write action, including its history entry.
    for (const name of ['saveCustomer', 'saveVehicle', 'deleteCustomer', 'deleteVehicle', 'addFile', 'updateFile', 'moveFile', 'deleteFile',
      'histRestore', 'billDelete', 'incomeSave', 'incomeDelete', 'prospectSave', 'prospectDelete', 'quoteSave', 'quoteStatus', 'quoteDelete', 'lapseSave', 'lapseUndo', 'vehMerge', 'vehicleMonthMove', 'vehicleMonthUndo', 'cnoInit', 'cnoSwap', 'cnoUndo',
      'moveNew', 'moveUndo', 'renameFiles', 'renameUndo', 'restoreNames', 'restoreUndo', 'aiEditApply', 'aiEditUndo',
      'prbUpload', 'prbUpdate', 'prbDelete', 'prbDeleteInsured', 'prbImport', 'prbInvoice']) {
      const action = this[name].bind(this);
      this[name] = (...args) => this._dataLocked(() => action(...args));
    }
  }
  _dataLocked(fn) {
    if (globalThis.navigator?.locks) return navigator.locks.request('bimeyar-data', fn);
    const lock = LocalStore.prototype._dataLocked;
    const pending = (lock.tail || Promise.resolve()).then(fn);
    lock.tail = pending.catch(() => {});
    return pending;
  }
  me = { email: 'demo', name: 'Demo', role: 'admin', owner: true, staff: 1 };
  async _assert(type, id) {
    const f = await this._historyGet(type, id);
    if (!f) throw this._billError('not_found');
    if (f.del === '1') throw this._billError('deleted');
    if (type === 'vehicle' || type === 'file') await this._assert('customer', f.customerId);
    if (type === 'file' && f.vehicleId) await this._assert('vehicle', f.vehicleId);
    if (type === 'prb') await this._assert('prbins', f.insuredId);
    return f;
  }
  async _live(type, f) { try { await this._assert(type, f.id); return true; } catch { return false; } }
  async _destination(f) {
    await this._assert('customer', f.customerId);
    if (f.vehicleId) {
      const v = await this._assert('vehicle', f.vehicleId);
      if (v.customerId !== f.customerId || !ALL_SLOTS[f.vslot] || f.vslot === '5') throw this._billError('bad_request');
    }
  }
  _historyRead() {
    const a = JSON.parse(localStorage.getItem('by_history') || '[]');
    if (!Array.isArray(a)) throw this._billError('bad_data');
    return a;
  }
  _historyEntry(kind, type, f, changes, extra = {}) {
    return { id: uid(), at: nowIso(), by: 'demo', byName: 'Demo', kind, type,
      target: { id: f.id, cid: type === 'customer' ? f.id : f.customerId || '', label: f.plate || f.name || '' },
      changes, extra, undoOf: '', undone: '' };
  }
  _historyAppend(h) {
    try { const a = this._historyRead(); a.push(h); localStorage.setItem('by_history', JSON.stringify(a)); }
    catch (e) { console.error('history append failed', e.message); }
    return h;
  }
  _historyEdit(type, old, next, keys) {
    const changes = diffChanges(old, next, keys);
    if (changes.length) this._historyAppend(this._historyEntry('edit', type, next, changes));
  }
  async _historyGet(type, id) {
    if (type === 'prospect' || type === 'quote' || type === 'lapse') { const r = this._qtRead(type); return Object.hasOwn(r, id) ? { ...r[id], id } : undefined; }
    if (type === 'income') { const r = this._incRead(); return Object.hasOwn(r, id) ? { ...r[id], id } : undefined; }   // v6.2
    if (type === 'prb' || type === 'prbins') {
      const d = this._prbLoad();
      return (type === 'prbins' ? d.insured : [...d.rows, ...d.invoices]).find(x => x.id === id);
    }
    if (type === 'bill') { const r = this._billRead().records; return Object.hasOwn(r, id) ? { ...r[id], id } : undefined; }   // v5.8.1
    return rq(this.s(HISTORY_STORES[type]).get(type === 'legacy' ? id.slice(2) : id));
  }
  async _historyPut(type, f) {
    if (type === 'prospect' || type === 'quote' || type === 'lapse') { const r = this._qtRead(type), { id, ...rec } = f; r[id] = rec; localStorage.setItem('by_' + type + 's', JSON.stringify(r)); return; }
    if (type === 'income') { const r = this._incRead(), { id, ...rec } = f; r[id] = rec; localStorage.setItem('by_income', JSON.stringify(r)); return; }
    if (type === 'prb' || type === 'prbins') {
      const d = this._prbLoad(), rows = type === 'prbins' ? d.insured : d.rows.some(x => x.id === f.id) ? d.rows : d.invoices;
      const i = rows.findIndex(x => x.id === f.id);
      if (i < 0) throw this._billError('not_found');
      rows[i] = f; this._prbSave(d);
    } else if (type === 'bill') {
      const d = this._billRead(), { id, ...rec } = f;
      if (!Object.hasOwn(d.records, id)) throw this._billError('not_found');
      d.records[id] = rec; localStorage.setItem('by_bills', JSON.stringify(d));
    } else await rq(this.s(HISTORY_STORES[type], 'readwrite').put(f));
  }
  async _softDelete(type, id) {
    const f = await this._assert(type, id);
    const h = this._historyEntry('delete', type, f, [{ k: 'del', old: '', new: '1' }]);
    Object.assign(f, { del: '1', delAt: h.at, delH: h.id });
    await this._historyPut(type, f); this._historyAppend(h); return true;
  }
  async histList(q = '', before = '', role = '') { const page = historyPage(this._historyRead(), q, before); if (role) page.items = page.items.filter(h => h.role === role); return page; }
  async staffHideGet() { return { hide: [], keys: ['phone','email','lineId','contact2','idNo','address','note'] }; }
  async staffHideSave(hide) { return { hide: [], keys: ['phone','email','lineId','contact2','idNo','address','note'] }; }
  async backupStatus() { return { on: false, last: null, list: [] }; }
  async backupSet(on) { return { on: false, last: null, list: [] }; }
  async backupNow() { return { on: false, last: null, list: [] }; }
  async backupPreview() { return { items: [], missing: [], more: false }; }
  async backupRestore() { return { restored: 0, conflicts: [] }; }
  async histRestore(id, pick = {}) {
    const entry = this._historyRead().find(h => h.id === id);
    if (!entry) throw this._billError('not_found');
    if (entry.undone) throw this._billError('undo_unavailable');
    const ops = entry.extra.ops || [{ type: entry.type, id: entry.target.id, cid: entry.target.cid, changes: entry.changes }];
    const plans = [], conflict = [];
    for (const op of ops) {
      const f = await this._historyGet(op.type, op.id);
      if (!f) throw this._billError('not_found');
      const state = { ...f, parent: op.type === 'vehicle' ? f.ym : fileParent(f) };
      const r = restoreChanges(op.changes, state, pick || {}, ops.length === 1 ? '' : op.id + ':');
      conflict.push(...r.conflict); plans.push({ op, f, changes: r.apply });
    }
    if (conflict.length) return { conflict };
    const undeleting = new Set(plans.filter(p => p.changes.some(c => c.k === 'del' && !c.new)).map(p => p.op.id));
    const parent = async (type, pid) => {
      const f = await this._historyGet(type, pid);
      if (!f) throw this._billError('not_found');
      if (f.del === '1' && !undeleting.has(pid)) {
        const detail = { type, id: pid, label: f.plate || f.name || '', histId: f.delH || '' };
        throw Object.assign(this._billError('parent_deleted'), { parent: detail, extra: { parent: detail } });
      }
      if (type === 'vehicle') await parent('customer', f.customerId);
    };
    for (const p of plans) {
      if (!p.changes.length) continue;
      if (p.f.del === '1' && !undeleting.has(p.f.id)) throw this._billError('deleted');
      if (p.op.type === 'legacy') await parent('customer', p.f.id);
      if (p.f.customerId) await parent('customer', p.f.customerId);
      if (p.f.vehicleId) await parent('vehicle', p.f.vehicleId);
      if (p.f.insuredId) await parent('prbins', p.f.insuredId);
      for (const c of p.changes.filter(c => c.k === 'parent')) {
        if (p.op.type === 'vehicle') {
          const all = await rq(this.s('vehicles').getAll());
          if (all.some(v => v.del !== '1' && v.id !== p.f.id && v.customerId === p.f.customerId && v.ym === c.new && plateKey(v.plate) === plateKey(p.f.plate))) throw this._billError('conflict');
        } else {
          const [cid, vid] = JSON.parse(c.new);
          if (cid !== p.f.customerId) throw this._billError('bad_request');
          await parent('customer', cid); if (vid) await parent('vehicle', vid);
        }
      }
    }
    const changed = plans.filter(p => p.changes.length);
    const h = this._historyEntry('restore', entry.type, { id: entry.target.id, customerId: entry.target.cid, name: entry.target.label }, changed.length === 1 ? changed[0].changes : [],
      { ops: changed.map(p => ({ ...p.op, changes: p.changes })) });
    h.undoOf = entry.id;
    changed.sort((a, b) => Number(undeleting.has(b.op.id)) - Number(undeleting.has(a.op.id)));
    for (const p of changed) {
      for (const c of p.changes) {
        if (c.k === 'parent') {
          if (p.op.type === 'vehicle') p.f.ym = c.new;
          else [p.f.customerId, p.f.vehicleId, p.f.vslot, p.f.folder, p.f.cslot] = JSON.parse(c.new);
        } else if (c.new === '' && c.k !== 'legacyHidden') delete p.f[c.k]; else p.f[c.k] = c.new;
        if (c.k === 'del') {
          if (c.new) { p.f.delAt = h.at; p.f.delH = h.id; }
          else { delete p.f.delAt; delete p.f.delH; }
        }
      }
      await this._historyPut(p.op.type, p.f);
    }
    this._historyAppend(h);
    try { const a = this._historyRead(); a.find(x => x.id === id).undone = h.id; localStorage.setItem('by_history', JSON.stringify(a)); }
    catch (e) { console.error('history mark failed', e.message); }
    return { id: h.id, entry: h };
  }
  async vehMerge({ fromId, toId, fileIds, deleteFrom = false }) {
    const to = await this._assert('vehicle', toId), legacy = fromId.startsWith('L:');
    const from = legacy ? { ...(await this._assert('customer', fromId.slice(2))), id: fromId, customerId: fromId.slice(2) } : await this._assert('vehicle', fromId);
    if (fromId === toId || from.customerId !== to.customerId || !Array.isArray(fileIds) || legacy && fileIds.length) throw this._billError('bad_request');
    if (legacy && from.legacyHidden) throw this._billError('deleted');
    const files = [], ops = [], moved = [], batch = uid();
    for (const id of new Set(fileIds)) {
      const f = await this._assert('file', id);
      if (f.vehicleId !== fromId) throw this._billError('bad_request');
      files.push(f);
    }
    for (const f of files) {
      const old = fileParent(f); f.vehicleId = toId; f.vmb = batch;
      const next = fileParent(f); moved.push({ id: f.id, fromFolder: old, toFolder: next });
      ops.push({ type: 'file', id: f.id, cid: f.customerId, changes: [{ k: 'parent', old, new: next }] });
      await this._historyPut('file', f);
    }
    const remaining = (await rq(this.s('files').getAll())).some(f => f.del !== '1' && f.vehicleId === fromId);
    const deleted = deleteFrom === true && !remaining;
    if (deleted) ops.push({ type: legacy ? 'legacy' : 'vehicle', id: fromId, cid: from.customerId, changes: [{ k: legacy ? 'legacyHidden' : 'del', old: '', new: '1' }] });
    const h = this._historyEntry('merge', legacy ? 'legacy' : 'vehicle', from, [], { files: moved, deleted, ops, toId, batch });
    if (deleted) {
      if (legacy) { const c = await this._assert('customer', from.customerId); c.legacyHidden = '1'; await this._historyPut('customer', c); }
      else { Object.assign(from, { del: '1', delAt: h.at, delH: h.id }); await this._historyPut('vehicle', from); }
    }
    this._historyAppend(h); return { id: h.id, files: moved, deleted };
  }
  _billError(code, message = code) { return Object.assign(new Error(message), { code }); }
  _billDate(d) {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
    const v = new Date(d + 'T12:00:00Z');
    return !isNaN(v) && v.toISOString().slice(0, 10) === d ? d : '';
  }
  _billJson(value, cap = 400 * 1024) {
    const json = JSON.stringify(value);
    if (new Blob([json]).size > cap) throw this._billError('bad_request', 'Bill is too large');
    return json;
  }
  _billRead() {
    const raw = localStorage.getItem('by_bills');
    if (raw === null) return { records: {}, requests: {} };
    try {
      const d = JSON.parse(raw);
      if (!d || !d.records || !d.requests || Array.isArray(d.records) || Array.isArray(d.requests) || typeof d.records !== 'object' || typeof d.requests !== 'object') throw new Error();
      return d;
    } catch { throw this._billError('server', 'Cannot read bills'); }
  }
  _billSummary(rec) {
    const count = Array.from({ length: rec.n }, (_, i) => rec.paid[i + 1]).filter(Boolean).length;
    const out = { no: rec.no, cid: rec.customerId, name: rec.cust.name.slice(0, 120), issue: rec.issue, due: rec.due,
      n: rec.n, payable: rec.t.payable, dues: rec.dues, status: rec.paid.main || count === rec.n ? 'paid' : count ? 'partial' : 'unpaid',
      pdf: { ...rec.pdf }, vids: [...new Set(rec.rows.map(r => r.vehicleId).filter(Boolean))].slice(0, 20) };
    while (out.vids.length && new Blob([JSON.stringify(out)]).size > 4096) out.vids.pop();
    this._billJson(out, 4096);
    return out;
  }
  _billLocked(fn) {
    if (globalThis.navigator?.locks) return navigator.locks.request('bimeyar-bills', async () => fn());
    // Serialize across LocalStore instances as well as calls on one instance.
    const lock = LocalStore.prototype._billLocked;
    const pending = (lock.tail || Promise.resolve()).then(fn);
    lock.tail = pending.catch(() => {});
    return pending;
  }
  async billList(cid) {
    const live = new Set((await rq(this.s('customers').getAll())).filter(c => c.del !== '1').map(c => c.id));
    return { bills: Object.entries(this._billRead().records).filter(([, b]) => b.del !== '1' && live.has(b.customerId) && (!cid || b.customerId === cid))
      .sort((a, b) => b[1].createdAt.localeCompare(a[1].createdAt) || b[1].no.localeCompare(a[1].no))
      .slice(0, 500).map(([id, b]) => ({ ...this._billSummary(b), id })) };
  }
  async billGet(id) {
    const { records } = this._billRead(), bill = Object.hasOwn(records, id) ? records[id] : null;
    if (!bill) throw this._billError('not_found');
    if (bill.del === '1') throw this._billError('deleted');
    await this._assert('customer', bill.customerId);
    return { id, bill };
  }
  async billDraftCheck({ id = '', reqId = '', cid = '' }) {
    await this._assert('customer', cid);
    const { records, requests } = this._billRead(), key = id || (Object.hasOwn(requests, reqId) ? requests[reqId].id : '');
    const b = key && Object.hasOwn(records, key) ? records[key] : null;
    if (!b) return id ? { state: 'deleted', no: '' } : { state: 'free' };
    if (b.customerId !== cid) throw this._billError('bad_request');
    return b.del === '1' ? { state: 'deleted', no: b.no } : { state: 'saved', id: key, no: b.no, issued: Object.values(b.pdf || {}).some(Boolean) };
  }
  async billSave(req) {
    const rec = await this._billClean(req.bill), view = String(req.view || '');
    if (!/^(main|[1-6])$/.test(view) || (!req.id && (typeof req.reqId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(req.reqId)))) throw this._billError('bad_request');
    let blob = null;
    if (req.pdf !== '') {
      if (typeof req.pdf !== 'string' || req.pdf.length > 4 * Math.ceil(8 * 1048576 / 3) || req.pdf.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(req.pdf)) throw this._billError('bad_request', 'Invalid PDF');
      let bin;
      try { bin = atob(req.pdf); } catch { throw this._billError('bad_request', 'Invalid PDF'); }
      if (bin.length > 8 * 1048576 || !bin.startsWith('%PDF-')) throw this._billError('bad_request', 'Invalid PDF');
      blob = new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type: 'application/pdf' });
    }
    const { nextBillNo } = await import('./bill.js');
    return this._billLocked(async () => {
      const d = this._billRead(), retry = Object.hasOwn(d.requests, req.reqId) ? d.requests[req.reqId] : null;
      let id = req.id || (retry?.until > Date.now() ? retry.id : '');
      const old = id && Object.hasOwn(d.records, id) ? d.records[id] : null;
      if (id && !old) throw this._billError('not_found');
      if (old?.del === '1') throw this._billError('deleted');
      if (old && old.customerId !== rec.customerId) throw this._billError('bad_request', 'Bill customer cannot change');
      await this._assert('customer', rec.customerId);
      const vids = [...new Set(rec.rows.map(r => r.vehicleId).filter(id => id && !id.startsWith('L:')))];
      for (const vid of vids) {
        const v = await this._assert('vehicle', vid);
        if (!v || v.customerId !== rec.customerId) throw this._billError('bad_request', 'Invalid bill vehicle');
      }
      const at = nowIso();
      let no = old?.no;
      if (!old) {
        let seq, next;
        try {
          seq = JSON.parse(localStorage.getItem('by_blseq') || '{}');
          if (!seq || typeof seq !== 'object' || Array.isArray(seq)) throw new Error();
          next = nextBillNo(seq, rec.issue, new Set(Object.values(d.records).map(b => b.no)));
        } catch { throw this._billError('server', 'Invalid bill sequence'); }
        no = next.no; seq[next.year] = next.n;
        localStorage.setItem('by_blseq', JSON.stringify(seq));
        id = uid();
      }
      Object.assign(rec, { no, createdAt: old?.createdAt || at, createdBy: old?.createdBy || 'demo', updatedAt: at, updatedBy: 'demo', pdf: { ...old?.pdf }, paid: { ...old?.paid } });
      this._billJson(rec);
      d.records[id] = rec;
      if (!old) {
        for (const k of Object.keys(d.requests)) if (d.requests[k].until <= Date.now()) delete d.requests[k];
        d.requests = { ...d.requests, [req.reqId]: { id, until: Date.now() + 21600000 } };
      }
      // Persist the identity before file work, so a failed blob write can be retried safely.
      localStorage.setItem('by_bills', JSON.stringify(d));
      if (blob) {
        const number = no + (view === 'main' ? '' : '-' + view);
        let f = rec.pdf[view] ? await rq(this.s('files').get(rec.pdf[view])) : null;
        const valid = f => f && f.del !== '1' && f.kind === 'bill' && f.blid === id && f.bill === number && f.customerId === rec.customerId;
        if (!valid(f)) f = null;
        if (!f) f = (await rq(this.s('files').getAll())).find(valid) || null;
        if (!f) {
          let name = String(req.name ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
          if (!/\.pdf$/i.test(name)) name = name.slice(0, 196) + '.pdf';
          f = { id: uid(), name, customerId: rec.customerId, vehicleId: vids[0] || '', vslot: vids.length ? '4' : '', folder: vids.length ? '' : 'pay',
            cslot: '', createdAt: at, kind: 'bill', bill: number, invoice: '', blid: id, note: '', mime: 'application/pdf' };
        }
        const n = BigInt(rec.t.payable), a = n < 0n ? -n : n;
        Object.assign(f, { status: this._billSummary(rec).status, total: (n < 0n ? '-' : '') + String(a / 100n) + '.' + String(a % 100n).padStart(2, '0'), type: 'payment', expiry: '', by: 'demo', at, size: blob.size });
        const tx = this.db.transaction(['files', 'blobs'], 'readwrite');
        const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
        tx.objectStore('files').put(f); tx.objectStore('blobs').put(blob, f.id);
        await done;
        rec.pdf[view] = f.id;
        this._billJson(rec);
        localStorage.setItem('by_bills', JSON.stringify(d));
      }
      return { id, no, pdfId: rec.pdf[view] || '', view, summary: this._billSummary(rec) };
    });
  }
  /** v5.8.1: soft delete of one bill (record + its PDFs), one history line; its number stays used (records keep it) */
  async billDelete(id, no) {
    return this._billLocked(async () => {
      const d = this._billRead(), rec = Object.hasOwn(d.records, id) ? d.records[id] : null;
      if (!rec) throw this._billError('not_found');
      if (rec.del === '1') throw this._billError('deleted');
      if (no != null && no !== rec.no) throw this._billError('changed');
      await this._assert('customer', rec.customerId);
      const cid = rec.customerId, del = [{ k: 'del', old: '', new: '1' }];
      const files = (await rq(this.s('files').getAll())).filter(f => f.kind === 'bill' && f.blid === id && f.del !== '1');
      const h = this._historyEntry('delete', 'bill', { id, customerId: cid, name: rec.no }, del,
        { ops: [{ type: 'bill', id, cid, changes: del }, ...files.map(f => ({ type: 'file', id: f.id, cid, changes: del }))], status: this._billSummary(rec).status, payable: rec.t?.payable });
      this._historyAppend(h);
      Object.assign(rec, { del: '1', delAt: h.at, delH: h.id });
      localStorage.setItem('by_bills', JSON.stringify(d));
      for (const f of files) { Object.assign(f, { del: '1', delAt: h.at, delH: h.id }); await rq(this.s('files', 'readwrite').put(f)); }
      return { ok: true, no: rec.no, hidden: 1 + files.length };
    });
  }
  async billStatus(id, paid) {
    if (!paid || typeof paid !== 'object' || Array.isArray(paid) || Object.keys(paid).some(k => !/^(main|[1-6])$/.test(k) || typeof paid[k] !== 'string' || paid[k] !== '' && !this._billDate(paid[k]))) throw this._billError('bad_request');
    return this._billLocked(async () => {
      const d = this._billRead(), rec = Object.hasOwn(d.records, id) ? d.records[id] : null;
      if (!rec) throw this._billError('not_found');
      if (rec.del === '1') throw this._billError('deleted');
      await this._assert('customer', rec.customerId);
      rec.paid = { ...rec.paid, ...paid }; rec.updatedAt = nowIso(); rec.updatedBy = 'demo';
      const summary = this._billSummary(rec);
      for (const [view, pdfId] of Object.entries(rec.pdf)) {
        const f = await rq(this.s('files').get(pdfId));
        if (f?.kind === 'bill' && await this._live('file', f) && f.blid === id && f.bill === rec.no + (view === 'main' ? '' : '-' + view) && f.customerId === rec.customerId) {
          f.status = summary.status;
          await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
        }
      }
      this._billJson(rec);
      localStorage.setItem('by_bills', JSON.stringify(d));
      return summary;
    });
  }
  /* ---------- v6.2 prospects + quotations, same rules as the block in Code.gs ---------- */
  _qtRead(type) { const o = JSON.parse(localStorage.getItem('by_' + type + 's') || '{}'); if (!o || typeof o !== 'object' || Array.isArray(o)) throw this._billError('bad_data'); return o; }
  _qtLive(type) { return Object.entries(this._qtRead(type)).filter(([, r]) => r.del !== '1').map(([id, r]) => ({ ...r, id })); }
  _qtTarget(type, r) { return { id: r.id, customerId: r.cid || '', name: type === 'quote' ? r.no : type === 'lapse' ? [r.plate || r.name, r.end].filter(Boolean).join(' · ') : r.name }; }
  async _qtLiveOne(type, id) { const r = await this._historyGet(type, id); if (!r) throw this._billError('not_found'); if (r.del === '1') throw this._billError('deleted'); return r; }
  async _qtUpdate(type, old, next, keys) {
    const changes = diffChanges(old, next, keys);
    if (!changes.length) return old;
    Object.assign(next, { upAt: nowIso(), upBy: 'demo' });
    this._historyAppend(this._historyEntry('edit', type, this._qtTarget(type, old), changes));
    await this._historyPut(type, next); return next;
  }
  async _qtCreate(type, rec) {
    const r = { ...rec, id: uid() }; await this._historyPut(type, r);
    this._historyAppend(this._historyEntry('create', type, this._qtTarget(type, r), [], { ops: [{ type, id: r.id, cid: r.cid || '', changes: [{ k: 'del', old: '1', new: '' }] }] }));
    return r;
  }
  async _qtDelete(type, id) {
    const r = await this._qtLiveOne(type, id), h = this._historyAppend(this._historyEntry('delete', type, this._qtTarget(type, r), [{ k: 'del', old: '', new: '1' }]));
    await this._historyPut(type, { ...r, del: '1', delAt: h.at, delH: h.id }); return { h: h.id };
  }
  async quoteData() {
    const prospects = this._qtLive('prospect'), { customers } = await this.loadAll(), ids = new Set([...prospects, ...customers].map(x => x.id));
    return { prospects, quotes: this._qtLive('quote').filter(q => ids.has(q.pid || q.cid)) };
  }
  async prospectSave({ id = '', prospect, reqId = '', was = '' }) {
    const input = cleanProspect(prospect); if (!input) throw this._billError('bad_request');
    if (id) {
      const old = await this._qtLiveOne('prospect', id); if (was !== (old.upAt || old.at)) throw this._billError('changed');
      return { prospect: await this._qtUpdate('prospect', old, { ...old, ...input }, PROSPECT_KEYS) };
    }
    const again = this._qtLive('prospect').find(p => p.prq === reqId); if (again) return { prospect: again };
    return { prospect: await this._qtCreate('prospect', { ...input, ...this._lid(prospect), at: nowIso(), by: 'demo', prq: reqId }) };
  }
  prospectDelete(id) { return this._qtDelete('prospect', id); }
  async quoteSave({ id = '', quote, reqId = '', was = '' }) {
    const input = cleanQuote(quote); if (!input) throw this._billError('bad_request');
    if (id) {
      const old = await this._qtLiveOne('quote', id); if (was !== (old.upAt || old.at)) throw this._billError('changed');
      return { quote: await this._qtUpdate('quote', old, { ...old, ...input }, QUOTE_KEYS) };
    }
    const again = this._qtLive('quote').find(q => q.qrq === reqId); if (again) return { quote: again };
    if (!!quote.pid === !!quote.cid) throw this._billError('bad_request');
    if (quote.pid) await this._qtLiveOne('prospect', quote.pid); else await this._assert('customer', quote.cid);
    const next = nextQuoteNo(JSON.parse(localStorage.getItem('by_qtseq') || '{}'), input.issue, new Set(Object.values(this._qtRead('quote')).map(q => q.no)));
    const rec = await this._qtCreate('quote', { ...(quote.pid ? { pid: quote.pid } : { cid: quote.cid }), ...input, ...this._lid(quote), no: next.no, status: 'waiting', at: nowIso(), by: 'demo', qrq: reqId });
    localStorage.setItem('by_qtseq', JSON.stringify(next.seq));
    return { quote: rec };
  }
  async quoteStatus(id, status) {
    if (!DEAL_STATUS.includes(status)) throw this._billError('bad_request');
    const old = await this._qtLiveOne('quote', id); return { quote: await this._qtUpdate('quote', old, { ...old, status }, ['status']) };
  }
  quoteDelete(id) { return this._qtDelete('quote', id); }
  /** Not wrapped in the data lock: it calls the locked saveCustomer / saveVehicle */
  async prospectConvert({ id, cid = '', confirm = false, starts, car }) {
    const p = await this._qtLiveOne('prospect', id), all = await this.loadAll();
    const veh = { plate: p.plate, model: p.vehicle, ...startFields(starts || { [p.ptype]: p.start }) };
    const done = async (c, vehicleId = null) => ({ customer: c, vehicleId, prospect: await this._qtUpdate('prospect', p, { ...p, cid: c.id, status: 'bought' }, ['cid', 'status']) });
    const linked = all.customers.find(c => c.id === p.cid) || all.customers.find(c => c.id === cid);
    if (linked && linked.id === p.cid) return done(linked);
    if (linked) {
      const k = plateKey(p.plate);
      if (!k || (!linked.legacyHidden && plateKey(linked.plate) === k) || all.vehicles.some(v => v.customerId === linked.id && plateKey(v.plate) === k)) return done(linked, '');
      if (typeof car !== 'boolean') return { askCar: { plate: p.plate, vehicle: p.vehicle } };
      return done(linked, car ? (await this.saveVehicle({ customerId: linked.id, ...veh })).id : '');
    }
    if (cid) throw this._billError('not_found');
    if (!confirm) { const dup = prospectMatches(p, all.customers, all.vehicles); if (dup.length) return { dup }; }
    const c = await this.saveCustomer({ name: p.name, phone: p.phone, lineId: p.lineId, note: p.note, ...(p.plate ? {} : { car: p.vehicle }) });
    let vid = '';
    if (p.plate) try { vid = (await this.saveVehicle({ customerId: c.id, ...veh })).id; }
    catch (e) { await this.deleteCustomer(c.id); throw e; }   // no half customer
    return done(c, vid);
  }
  /* ---------- v6.2 "not renewed" marks, same rules as lapseSave in Code.gs ---------- */
  async lapseList() { const ids = new Set((await rq(this.s('customers').getAll())).filter(c => c.del !== '1').map(c => c.id)); return this._qtLive('lapse').filter(l => l.end && (!l.cid || ids.has(l.cid))); }
  async lapseSave({ id = '', was = '', note, skip, reqId = '', lapse: x = {} }) {
    const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), max = addDays(isoToday(), 31), bad = () => this._billError('bad_request');
    if (id) {
      const old = await this._qtLiveOne('lapse', id), next = { ...old }; if (was !== (old.upAt || old.at)) throw this._billError('changed');
      if (note !== undefined) next.note = String(note).trim().slice(0, 500);
      if (skip !== undefined) { next.skip = parseDate(skip) || ''; if (skip && (!next.skip || next.skip > max)) throw bad(); }
      for (const k of ['note', 'skip']) if (!next[k] && !old[k]) delete next[k];
      return { lapse: await this._qtUpdate('lapse', old, next, ['note', 'skip']) };
    }
    const again = this._qtLive('lapse').find(l => l.lrq === reqId); if (again) return { lapse: again };
    const rec = { kind: x.kind, nm: x.kind === 'nonmotor' ? x.nm || '' : '', end: parseDate(x.end) || '' };
    if (!QTYPES.includes(rec.kind) || (rec.kind === 'nonmotor' && !NM_KINDS.includes(rec.nm)) || !rec.end || rec.end > max || (x.rowId && rec.kind !== 'prb') || (!x.cid && !x.rowId)) throw bad();
    const car = v => ({ plate: text(v.plate, 40), province: text(v.province, 60), vin: text(v.vin, 40), vehicle: text([v.brand, v.model].filter(Boolean).join(' ') || v.car, 80) });
    if (x.rowId) {
      const r = await this._assert('prb', x.rowId), ins = await this._assert('prbins', r.insuredId); if ((parseDate(r.end) || '') !== rec.end) throw this._billError('changed');
      Object.assign(rec, { rowId: r.id, insuredId: ins.id, name: ins.name, ...car(r) });
    }
    if (x.cid) {
      const c = await this._assert('customer', x.cid), v = x.vid === 'L:' + c.id ? c : x.vid ? await this._assert('vehicle', x.vid) : null; if (v && v !== c && v.customerId !== c.id) throw bad();
      Object.assign(rec, { cid: c.id, vid: x.vid || '', name: c.name }, v ? car(v) : {});
    }
    const live = this._qtLive('lapse').find(l => l.kind === rec.kind && (l.nm || '') === rec.nm && l.end === rec.end && (l.cid || '') === (rec.cid || '') && (rec.cid ? (l.vid || '') === rec.vid || (plateKey(rec.plate) && plateKey(l.plate) === plateKey(rec.plate)) : l.rowId === rec.rowId));
    if (live) return { lapse: live };
    Object.assign(rec, { no: text(x.no, 80), insurer: text(x.insurer, 160), note: String(x.note || '').trim().slice(0, 500) });
    for (const k of Object.keys(rec)) if (!rec[k]) delete rec[k];
    return { lapse: await this._qtCreate('lapse', { ...rec, at: nowIso(), by: 'demo', lrq: reqId }) };
  }
  lapseUndo(id) { return this._qtDelete('lapse', id); }
  _lid(x) { return x?.lid && this._qtLive('lapse').some(l => l.id === x.lid) ? { lid: x.lid } : {}; }
  /* ---------- v6.2 net income, same rules as the income block in Code.gs ---------- */
  _incRead() { const o = JSON.parse(localStorage.getItem('by_income') || '{}'); if (!o || typeof o !== 'object' || Array.isArray(o)) throw this._billError('bad_data'); return o; }
  async incomeList() { return Object.entries(this._incRead()).map(([id, r]) => ({ ...r, id })); }
  _incDups(rec, id) { return Object.entries(this._incRead()).filter(([k, r]) => k !== id && r.del !== '1' && sameSale(rec, r)).map(([k, r]) => ({ ...r, id: k })); }
  _incTarget(id, r) { return { id, customerId: r.cid, name: [r.plate || r.name, r.py].filter(Boolean).join(' · ') }; }
  async incomeSave({ id = '', income, reqId = '', was = '', confirm = false }) {
    const input = cleanIncome(income), at = nowIso();
    if (!input) throw this._billError('bad_request');
    const all = this._incRead();
    if (id) {
      const old = Object.hasOwn(all, id) ? all[id] : null;
      if (!old) throw this._billError('not_found');
      if (old.del === '1') throw this._billError('deleted');
      if (was !== (old.upAt || old.at)) throw this._billError('changed');
      const next = { ...old, ...input };
      if (['ptype', 'policyNo', 'py'].some(k => old[k] !== next[k])) { const dup = confirm ? [] : this._incDups(next, id); if (dup.length) return { dup }; }
      const changes = diffChanges(old, next, INCOME_FIELDS);
      if (!changes.length) return { income: { ...old, id } };
      const h = this._historyAppend(this._historyEntry('edit', 'income', this._incTarget(id, old), changes));
      Object.assign(next, { upAt: at, upBy: 'demo' });
      await this._historyPut('income', { ...next, id });
      return { income: { ...next, id }, h: h.id };
    }
    const again = Object.entries(all).find(([, r]) => r.irq === reqId);
    if (again) return { income: { ...again[1], id: again[0] } };
    const c = await this._assert('customer', income.cid), vid = String(income.vid || '');
    let plate = '';
    if (vid === 'L:' + c.id) plate = c.plate || '';
    else if (vid) { const v = await this._assert('vehicle', vid); if (v.customerId !== c.id) throw this._billError('bad_request'); plate = v.plate; }
    const rec = { cid: c.id, name: c.name, vid, plate, ...input, at, by: 'demo', irq: reqId }, dup = confirm ? [] : this._incDups(rec, '');
    if (dup.length) return { dup };
    const nid = uid();
    await this._historyPut('income', { ...rec, id: nid });
    return { income: { ...rec, id: nid } };
  }
  async incomeDelete(id) { const r = await this._historyGet('income', id); if (!r) throw this._billError('not_found'); if (r.del === '1') throw this._billError('deleted');
    const h = this._historyAppend(this._historyEntry('delete', 'income', this._incTarget(id, r), [{ k: 'del', old: '', new: '1' }]));
    await this._historyPut('income', { ...r, del: '1', delAt: h.at, delH: h.id }); return { h: h.id }; }
  async incomeHist(id) { return this._historyRead().filter(h => h.type === 'income' && h.target.id === id).reverse().map(h => ({ id: h.id, at: h.at, by: h.byName, kind: h.kind, changes: h.changes, undone: !!h.undone })); }
  async incomeUndo({ h, pick, confirm = false }) {
    const e = this._historyRead().find(x => x.id === h && x.type === 'income'); if (!e) throw this._billError('not_found');
    const id = e.target.id, rec = await this._historyGet('income', id);
    if (e.changes.some(c => c.k === 'del' && !c.old) && !confirm) { const dup = this._incDups(rec, id); if (dup.length) return { dup }; }
    const r = await this.histRestore(h, pick);
    return r?.conflict ? r : { income: await this._historyGet('income', id), h: r.id };
  }
  async blSeqReset() {
    return this._billLocked(() => {
      if (Object.keys(this._billRead().records).length) throw this._billError('bad_request', 'Bills exist');
      localStorage.removeItem('by_blseq');
      return { ok: true };
    });
  }
  async _billClean(x) {
    const { billTotals: blTotals } = await import('./bill.js');
    const { cleanLayout: billLayClean, LAY_TYPES: BILL_LAY_TYPES } = await import('./billlayout.js');
    const billSetObject = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
    const clean = (s, cap) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, cap);
    const date = d => this._billDate(d), err = (code, msg) => this._billError(code, msg);
    const billLayNumber = (v, fallback) => (typeof v === 'number' || typeof v === 'string' && v.trim()) && Number.isFinite(Number(v)) ? Number(v) : fallback;
    const billLayOwn = (x, k) => x && Object.getOwnPropertyDescriptor(x, k)?.value;
    const billMoney = v => { const s = clean(v, 200).replace(/,/g, ''); return /^-?\d{1,12}(\.\d{1,2})?$/.test(s) ? s : ''; };
    const billJson = (v, cap) => this._billJson(v, cap);
    x = billSetObject(x);
    const fields = (o, caps) => Object.fromEntries(Object.entries(caps).map(([k, cap]) => [k, clean(billSetObject(o)[k], cap)]));
    const rec = { v: 2, customerId: clean(x.customerId, 80), company: x.company === true,
      issue: date(x.issue) || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10), due: date(x.due),
      vatRate: billLayNumber(x.vatRate, 7), cust: fields(x.cust, { name: 160, address: 400 }),
      insurer: fields(x.insurer, { name: 160, address: 400, taxId: 200 }),
      rows: (Array.isArray(x.rows) ? x.rows : []).slice(0, 200).map(r => {
        r = billSetObject(r);
        const row = fields(r, { vehicleId: 80, plate: 200, policyNo: 200, insurer: 160 });
        for (const k of ['start', 'end']) row[k] = date(r[k]);
        for (const k of ['net', 'stamp', 'vat', 'total', 'wht', 'final']) row[k] = billMoney(r[k]);
        return row;
      }), n: Number(x.n == null ? 1 : x.n),
      inst: (Array.isArray(x.inst) ? x.inst : []).slice(0, 6).map(r => ({ due: date(billSetObject(r).due), pay: billMoney(billSetObject(r).pay) })),
      part: {}, bank: fields(x.bank, { id: 200, label: 160, bank: 160, name: 160, no: 200, card: 200, promptpay: 200, note: 200 }),
      issuer: fields(x.issuer, { name: 160, person: 160, licence: 200, phone: 200, signer: 160 }), layouts: {}, prb: false };
    if (!rec.cust.name || !rec.rows.length || rec.vatRate < 0 || rec.vatRate > 30 || !Number.isInteger(rec.n) || rec.n < 1 || rec.n > 6) throw err('bad_request', 'Invalid bill');
    for (let k = 1; k <= 6; k++) {
      const p = billSetObject(billSetObject(x.part)[k]);
      rec.part[k] = { issue: date(p.issue), paid: billMoney(p.paid), left: billMoney(p.left) };
    }
    for (const type of BILL_LAY_TYPES) {
      const input = billLayOwn(x.layouts, type), layout = billLayClean(input);
      // Saved copies allow 400 characters per label; settings retain their existing 300-character cap.
      for (const k of Object.keys(layout.text)) layout.text[k] = clean(billLayOwn(billLayOwn(input, 'text'), k), 400);
      rec.layouts[type] = layout;
    }
    const src = (Array.isArray(x.src) ? x.src : []).slice(0, 40).map(s => ({ id: clean(billSetObject(s).id, 100), name: clean(billSetObject(s).name, 200), row: Number.isInteger(Number(billSetObject(s).row)) && +s.row >= -2 && +s.row < 200 ? +s.row : -2 })).filter(s => /^[\w-]{3,100}$/.test(s.id));
    if (src.length) rec.src = src;   // v6.2, optional
    let totals;
    try { totals = blTotals(rec.rows, rec); } catch { throw err('bad_request', 'Invalid bill amount'); }
    rec.t = Object.fromEntries(['net', 'stamp', 'vat', 'total', 'wht', 'payable'].map(k => [k, totals[k]]));
    rec.dues = rec.n > 1 ? Array.from({ length: rec.n }, (_, i) => rec.inst[i] ? rec.inst[i].due : '') : [rec.due];
    billJson(rec, 400 * 1024);
    return rec;
  }

  async billLayoutGet() {
    const { cleanLayouts } = await import('./billlayout.js');
    return { layouts: cleanLayouts(this._billLayoutRead()) };
  }
  _billLayoutRead() {
    const raw = localStorage.getItem('by_billlay');
    if (raw === null) return null;
    try {
      const value = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          ['full', 'inst', 'part'].some(t => !value[t] || typeof value[t] !== 'object' || Array.isArray(value[t]))) throw new Error();
      return value;
    } catch { throw Object.assign(new Error('Cannot read bill layouts'), { code: 'server' }); }
  }
  async billLayoutSave(type, layout) {
    const { LAY_TYPES, cleanLayout, cleanLayouts } = await import('./billlayout.js');
    if (!LAY_TYPES.includes(type)) throw Object.assign(new Error('Invalid layout type'), { code: 'bad_request' });
    // Read and write synchronously after import to preserve concurrent saves of different types.
    const layouts = cleanLayouts(this._billLayoutRead()), next = cleanLayout(layout);
    if (JSON.stringify(layouts[type]) !== JSON.stringify(next)) {
      layouts[type] = next;
      localStorage.setItem('by_billlay', JSON.stringify(layouts));
    }
    return { layouts };
  }
  async billSettingsGet() {
    const { cleanSettings } = await import('./billset.js');
    const raw = localStorage.getItem('by_billset');
    if (raw === null) return { settings: null };
    try {
      const value = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isSafeInteger(value.rev) || value.rev < 0) throw new Error();
      return { settings: cleanSettings(value) };
    } catch { throw Object.assign(new Error('Cannot read bill settings'), { code: 'server' }); }
  }
  async billSettingsSave(settings, rev) {
    const { cleanSettings } = await import('./billset.js');
    // No await between reading the revision and writing: concurrent calls cannot interleave.
    const raw = localStorage.getItem('by_billset');
    let old = null;
    if (raw !== null) {
      try {
        old = JSON.parse(raw);
        if (!old || typeof old !== 'object' || Array.isArray(old) || !Number.isSafeInteger(old.rev) || old.rev < 0) throw new Error();
      } catch { throw Object.assign(new Error('Cannot read bill settings'), { code: 'server' }); }
    }
    const current = old ? old.rev : 0;
    if (current !== rev) throw Object.assign(new Error('Bill settings changed; reload before saving'), { code: 'changed' });
    if (current >= Number.MAX_SAFE_INTEGER) throw Object.assign(new Error('Bill settings revision exhausted'), { code: 'server' });
    settings = cleanSettings(settings);
    settings.rev = current + 1;
    localStorage.setItem('by_billset', JSON.stringify(settings));
    return { settings };
  }
  kind = 'local';
  fast = true;   // v6.1: saves send only what changed (same way as the cloud store)
  vehicleFolders() { return Promise.resolve(true); }
  /** No AI in "this device" mode. Automated tests may set globalThis.BIMEYAR_TEST_AI (a fake reader) before the app starts. */
  get aiReady() { return typeof globalThis.BIMEYAR_TEST_AI === 'function'; }
  aiExtract(files) { return withConsent(extra => globalThis.BIMEYAR_TEST_AI(files, extra)); }
  billAiRead(files) {
    return withConsent(extra => typeof globalThis.BIMEYAR_TEST_BILL_AI === 'function'
      ? globalThis.BIMEYAR_TEST_BILL_AI(files, extra)
      : Promise.reject(Object.assign(new Error('AI needs the cloud'), { code: 'ai_nokey' })));
  }

  vehicleMonthMove(vehicleId, ym) { return this.changeVehicleMonth(vehicleId, ym, false); }
  vehicleMonthUndo(vehicleId) { return this.changeVehicleMonth(vehicleId, '', true); }
  async changeVehicleMonth(vehicleId, ym, undo) {
    // One transaction serializes moves and checks conflicts before writing.
    const tx = this.db.transaction(['vehicles', 'customers'], 'readwrite');
    const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
    done.catch(() => {});   // request failures can reject before the final transaction await
    const store = tx.objectStore('vehicles');
    const all = await rq(store.getAll()), v = all.find(x => x.id === vehicleId);
    const reject = (code, message) => { throw Object.assign(new Error(message), { code }); };
    const customer = v && await rq(tx.objectStore('customers').get(v.customerId));
    if (!v || !customer) reject('not_found', 'Vehicle or customer not found');
    if (v.del === '1' || customer.del === '1') reject('deleted', 'Vehicle or customer deleted');
    if (undo) {
      if (!v.mmo) reject('undo_unavailable', 'No previous month');
      ym = v.mmo;
    } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym || '') || +ym.slice(0, 4) < 1990 || +ym.slice(0, 4) > 2200 || ym !== ymForVehicle(v, v.createdAt) || ym === v.ym) {
      reject('bad_request', 'Month must match coverage start and differ from the current month');
    }
    if (all.some(x => x.del !== '1' && x.id !== v.id && x.customerId === v.customerId && x.ym === ym && plateKey(x.plate) === plateKey(v.plate))) reject('conflict', 'Plate already exists in target month');
    const out = { ...v, ym };
    if (undo) { delete out.mmo; delete out.mmb; }
    else { out.mmo = v.ym; out.mmb = 'mm' + Date.now(); }
    await rq(store.put(out));
    await done;
    this._historyAppend(this._historyEntry('month', 'vehicle', out, [{ k: 'parent', old: v.ym, new: ym }]));
    return { ...out, folders: ALL_SLOTS };
  }

  async init() {
    const r = indexedDB.open('bimeyar', 3);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const n of ['customers', 'files', 'invoices', 'vehicles']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
    };
    this.db = await rq(r);
  }
  s(name, mode = 'readonly') { return this.db.transaction(name, mode).objectStore(name); }

  async loadAll() {
    const customers = (await rq(this.s('customers').getAll())).filter(c => c.del !== '1');
    for (const c of customers) c.folders ||= { policy: 1, docs: 1, prev: 1, pay: 1 };
    const cids = new Set(customers.map(c => c.id));
    const vehicles = (await rq(this.s('vehicles').getAll())).filter(v => v.del !== '1' && cids.has(v.customerId)).map(v => ({ ...v, folders: ALL_SLOTS }));
    const vids = new Set(vehicles.map(v => v.id));
    const files = (await rq(this.s('files').getAll())).filter(f => f.del !== '1' && cids.has(f.customerId) && (!f.vehicleId || vids.has(f.vehicleId))).map(f => ({ folder: '', cslot: '', ...f }));
    const invoices = (await rq(this.s('invoices').getAll())).filter(i => i.del !== '1' && cids.has(i.customerId) && (!i.vehicleId || vids.has(i.vehicleId)));
    return { customers, files, invoices, vehicles, cno: { ready: this._seq() !== null, last: this._last() }, lapses: this._qtLive('lapse').filter(l => l.end && (!l.cid || cids.has(l.cid))) };
  }
  /* v5.4 customer numbers, same rules as the backend (by_cno_seq = highest number ever given, never reused) */
  _seq() { try { return localStorage.getItem('by_cno_seq'); } catch { return null; } }
  _last() { try { const o = JSON.parse(localStorage.getItem('by_cno_last') || 'null'); return o?.b ? o : null; } catch { return null; } }
  async _cnoAll() { return rq(this.s('customers').getAll()); }
  _top(all) { return all.reduce((m, c) => Math.max(m, noOf(c)), +(this._seq() || 0) || 0); }
  async cnoInit(order = []) {
    const all = await this._cnoAll(), pos = new Map(order.map((id, i) => [id, i]));
    const miss = all.filter(c => c.del !== '1' && !noOf(c)).sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || String(a.createdAt).localeCompare(String(b.createdAt)));
    let n = this._top(all); const done = [];
    for (const c of miss) { c.no = ++n; await rq(this.s('customers', 'readwrite').put(c)); done.push({ id: c.id, no: n }); }
    localStorage.setItem('by_cno_seq', String(n));
    return { done, more: 0, seq: n };
  }
  async cnoSwap(id, to, from, other = '') {
    const all = await this._cnoAll(), me = all.find(c => c.id === id), fail = code => { throw Object.assign(new Error(code), { code }); };
    if (!me) fail('not_found');
    if (me.del === '1') fail('deleted');
    to = /^\d{1,6}$/.test(String(to)) ? +to : NaN;
    if (!(to >= 1 && to <= this._top(all)) || !noOf(me) || to === noOf(me)) fail('bad_request');
    if (noOf(me) !== +from) fail('changed');
    if (all.some(c => c.del === '1' && noOf(c) === to)) fail('taken');
    const hs = all.filter(c => c.del !== '1' && c.id !== id && noOf(c) === to);
    if (hs.length > 1) fail('conflict');
    if ((hs[0]?.id || '') !== (other || '')) fail('changed');
    const old = noOf(me), a = [{ id, name: me.name, from: old, to }];
    await rq(this.s('customers', 'readwrite').put({ ...me, no: to }));
    if (hs[0]) { await rq(this.s('customers', 'readwrite').put({ ...hs[0], no: old })); a.push({ id: hs[0].id, name: hs[0].name, from: to, to: old }); }
    const last = { b: 'cn' + Date.now(), at: new Date().toISOString(), a };
    localStorage.setItem('by_cno_last', JSON.stringify(last));
    return { b: last.b, a };
  }
  async cnoUndo() {
    const last = this._last(); if (!last) throw Object.assign(new Error('undo_unavailable'), { code: 'undo_unavailable' });
    const all = await this._cnoAll(), ids = last.a.map(e => e.id);
    for (const e of last.a) {
      const c = all.find(x => x.id === e.id);
      if (!c || c.del === '1' || noOf(c) !== e.to || all.some(x => !ids.includes(x.id) && noOf(x) === e.from)) throw Object.assign(new Error('changed'), { code: 'changed' });
    }
    for (const e of last.a) await rq(this.s('customers', 'readwrite').put({ ...all.find(x => x.id === e.id), no: e.from }));
    localStorage.removeItem('by_cno_last');
    return { a: last.a.map(e => ({ ...e, from: e.to, to: e.from })) };
  }
  async saveCustomer(c) {
    const old = c.id ? await this._assert('customer', c.id) : null;
    const input = Object.fromEntries(CUSTOMER_FIELDS.filter(k => c[k] !== undefined).map(k => [k, c[k]]));
    c = { ...(old || {}), ...input };
    if (!c.id && this._seq() !== null) { const n = this._top(await this._cnoAll()) + 1; c.no = n; localStorage.setItem('by_cno_seq', String(n)); }
    c.id ||= uid();
    c.createdAt ||= new Date().toISOString();
    c.folders = { policy: 1, docs: 1, prev: 1, pay: 1 };
    await rq(this.s('customers', 'readwrite').put(c));
    if (old) this._historyEdit('customer', old, c, CUSTOMER_FIELDS);
    return c;
  }
  async deleteCustomer(id) { return this._softDelete('customer', id); }
  /** Names of the other files in the same folder (same rule as Drive: never the same name twice) */
  async taken(f) {
    const same = x => x.customerId === f.customerId && (x.folder || '') === (f.folder || '') && (x.vehicleId || '') === (f.vehicleId || '') && (x.vslot || '') === (f.vslot || '') && (x.cslot || '') === (f.cslot || '');
    return new Set((await rq(this.s('files').getAll())).filter(x => x.del !== '1' && x.id !== f.id && same(x)).map(x => x.name));
  }

  /* ---- vehicles (v4), same rules as the backend: merge, same plate + month = same vehicle ---- */
  async saveVehicle(v, { confirmPlate = false, fromLegacy = false } = {}) {
    const all = await rq(this.s('vehicles').getAll());
    const fields = {};
    for (const k of VFIELDS) if (v[k] !== undefined) fields[k] = String(v[k] ?? '').trim();
    let old = v.id ? await this._assert('vehicle', v.id) : null;
    const customer = await this._assert('customer', old?.customerId || v.customerId);
    if (!old) {
      if (!fields.plate) throw Object.assign(new Error('vh.needPlate'), { key: 'vh.needPlate' });
      const ym = v.ym || ymForVehicle(fields, nowIso());
      old = all.find(x => x.del !== '1' && x.customerId === v.customerId && x.ym === ym && plateKey(x.plate) === plateKey(fields.plate))
        || { id: uid(), customerId: v.customerId, ym, createdAt: nowIso() };
    }
    const existed = all.some(x => x.id === old.id);
    const d = { ...old };
    for (const [k, x] of Object.entries(fields)) { if (x) d[k] = x; else delete d[k]; }
    if (!d.plate) throw Object.assign(new Error('vh.needPlate'), { key: 'vh.needPlate' });
    if (v.id && d.plate !== old.plate && confirmPlate !== true) throw Object.assign(this._billError('plate_confirm'), { old: old.plate, new: d.plate });
    delete d.folders;
    await rq(this.s('vehicles', 'readwrite').put(d));
    if (existed) this._historyEdit('vehicle', old, d, VFIELDS);
    if (!v.id && fromLegacy === true && !customer.legacyHidden) {
      const before = { ...customer };
      customer.legacyHidden = d.id; await this._historyPut('customer', customer);
      // same history line as the backend: Restore hides the new record (only if made here) and shows vehicle #1 again
      const ops = [{ type: 'legacy', id: 'L:' + customer.id, cid: customer.id, changes: [{ k: 'legacyHidden', old: '', new: d.id }] }];
      if (!existed) ops.unshift({ type: 'vehicle', id: d.id, cid: customer.id, changes: [{ k: 'del', old: '1', new: '' }] });
      this._historyAppend(this._historyEntry('edit', 'vehicle', d, diffChanges(before, d, VFIELDS), { ops, legacy: true }));
    }
    const out = { ...d, folders: ALL_SLOTS }, want = ymForVehicle(d, d.createdAt);
    if (v.id && want !== d.ym) out.monthMove = { from: d.ym, to: want };
    return out;
  }
  async deleteVehicle(id) {
    if (!id.startsWith('L:')) return this._softDelete('vehicle', id);
    const c = await this._assert('customer', id.slice(2));
    if (c.legacyHidden) throw this._billError('deleted');
    c.legacyHidden = '1'; await this._historyPut('customer', c);
    this._historyAppend(this._historyEntry('delete', 'legacy', { id, customerId: c.id, plate: c.plate }, [{ k: 'legacyHidden', old: '', new: '1' }]));
    return true;
  }
  async addFile(blob, meta, onProgress) {
    const cslot = customerSlot(meta);
    if (cslot && !await rq(this.s('customers').get(meta.customerId))) throw Object.assign(new Error('Customer not found'), { code: 'not_found' });
    const f = { id: uid(), createdAt: new Date().toISOString(), size: blob.size, mime: blob.type || 'application/octet-stream', folder: '', ...meta, cslot };
    if (cslot) { f.folder = ''; f.vehicleId = ''; f.vslot = ''; }
    if (meta.vehicleId) { f.vslot = meta.slot; f.folder = ''; }
    delete f.slot; delete f.uid; delete f.retry;
    await this._destination(f);
    f.name = uniqueIn(f.name, await this.taken(f));
    await rq(this.s('blobs', 'readwrite').put(blob, f.id));
    await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
    onProgress?.(1);
    return f;
  }
  async updateFile(f) {
    const old = await this._assert('file', f.id), next = { ...old };
    const keys = ['name', 'type', 'expiry', 'note', 'ptype', 'nmtype'];
    for (const k of keys) if (f[k] !== undefined && !(old.kind === 'bill' && k === 'name') && !((old.invoice || old.kind === 'bill') && ['note', 'ptype', 'nmtype'].includes(k))) next[k] = f[k];
    await this._historyPut('file', next); this._historyEdit('file', old, next, keys); return next;
  }
  async moveFile(id, to) {
    const f = await this._assert('file', id), oldParent = fileParent(f);
    const cslot = typeof to === 'string' ? '' : customerSlot(to);
    if (cslot) {
      if (f.invoice || f.kind === 'invoice') throw badCslot();
      if (!await rq(this.s('customers').get(f.customerId))) throw Object.assign(new Error('Customer not found'), { code: 'not_found' });
      f.cslot = cslot; f.folder = ''; f.vehicleId = ''; f.vslot = '';
    } else if (typeof to === 'string') { f.cslot = ''; f.folder = to; f.vehicleId = ''; f.vslot = ''; }
    else { f.cslot = ''; f.folder = ''; f.vehicleId = to.vehicleId; f.vslot = to.slot; }
    await this._destination(f);
    await this._historyPut('file', f);
    if (oldParent !== fileParent(f)) this._historyAppend(this._historyEntry('move', 'file', f, [{ k: 'parent', old: oldParent, new: fileParent(f) }]));
    return f;
  }
  // Move tool in demo mode (same rules as the backend: only moves, undo puts the files back)
  async moveNew(batch, items) {
    try { localStorage.setItem('by_mv_last', batch); } catch { }
    const rows = [];
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f || !await this._live('file', f)) { rows.push({ id: it.id, status: 'error' }); continue; }
      if (f.cslot) { rows.push({ id: it.id, status: 'cslot' }); continue; }
      f.moved = { batch, folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '', old: f.name, first: !f.movedFrom };
      f.movedFrom ||= { folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '' };
      f.folder = ''; f.vehicleId = it.vehicleId; f.vslot = it.slot;
      if (it.name) f.name = withExt(String(it.name).trim(), extOf(f.name));
      f.name = uniqueIn(f.name, await this.taken(f));
      if (f.name !== f.moved.old) (f.hist ||= []).push({ old: f.moved.old, name: f.name });
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', name: f.name });
    }
    return { rows };
  }
  async moveUndo() {
    let last = ''; try { last = localStorage.getItem('by_mv_last') || ''; } catch { }
    const out = { done: 0, skipped: 0, more: false };
    for (const f of await rq(this.s('files').getAll())) {
      if (!await this._live('file', f)) continue;
      if (!last || f.moved?.batch !== last) continue;
      if (f.name !== f.moved.old && f.hist?.at(-1)?.name === f.name) f.hist.pop();
      if (f.moved.first) delete f.movedFrom;
      Object.assign(f, { folder: f.moved.folder, vehicleId: f.moved.vehicleId, vslot: f.moved.vslot, name: f.moved.old });
      delete f.moved;
      f.name = uniqueIn(f.name, await this.taken(f));
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
      out.done++;
    }
    return out;
  }
  /** The 4 old folders of every customer, with the number of files still inside (nothing is deleted) */
  async oldFolders() {
    const { files, customers } = await this.loadAll(), out = [];
    for (const c of customers) for (const F of FOLDERS) {
      out.push({ id: c.id + ':' + F.slot, name: F.th, customerId: c.id, customer: c.name, items: files.filter(f => f.customerId === c.id && f.folder === F.slot).length });
    }
    return out;
  }
  async deleteFile(id) { return this._softDelete('file', id); }
  async getBlob(id) { await this._assert('file', id); return rq(this.s('blobs').get(id)); }

  // Rename tool in demo mode (same rules as the backend: only the name changes, undo puts the old name back)
  async renameFiles(batch, items) {
    try { localStorage.setItem('by_rn_last', batch); } catch { }
    const rows = [];
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f || !await this._live('file', f)) { rows.push({ id: it.id, status: 'error' }); continue; }
      const name = uniqueIn(withExt(String(it.name || '').trim(), extOf(f.name)), await this.taken(f));
      if (!name || name === f.name) { rows.push({ id: it.id, status: 'same' }); continue; }
      f.renamed = { batch, old: f.name, name };
      (f.hist ||= []).push({ old: f.name, name });
      const old = f.name; f.name = name;
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', old, name });
    }
    return { rows };
  }
  async renameUndo() {
    let last = ''; try { last = localStorage.getItem('by_rn_last') || ''; } catch { }
    const out = { done: 0, skipped: 0, more: false };
    for (const f of await rq(this.s('files').getAll())) {
      if (!await this._live('file', f)) continue;
      if (!last || f.renamed?.batch !== last) continue;
      if (f.name === f.renamed.name) { if (f.hist?.at(-1)?.name === f.name) f.hist.pop(); f.name = uniqueIn(f.renamed.old, await this.taken(f)); out.done++; } else out.skipped++;
      delete f.renamed;
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
    }
    return out;
  }
  // Restore original file names in demo mode (same rules as the backend: oldest name, optional previous folder, undo)
  async restorePlan() {
    const { customers, files } = await this.loadAll();
    const cs = Object.fromEntries(customers.map(c => [c.id, c.name]));
    const label = m => m.vslot ? m.vslot : (FOLDERS.find(F => F.slot === m.folder)?.th || 'ไม่ระบุ');
    return files.filter(f => f.hist?.length && f.hist[0].old !== f.name && cs[f.customerId])
      .map(f => ({ id: f.id, customerId: f.customerId, customer: cs[f.customerId], name: f.name, old: f.hist[0].old,
        from: f.movedFrom && (f.movedFrom.folder !== (f.folder || '') || (f.movedFrom.vslot || '') !== (f.vslot || '')) ? { id: 'local', name: label(f.movedFrom), ok: true } : null }));
  }
  async restoreNames(batch, items) {
    try { localStorage.setItem('by_rs_last', batch); } catch { }
    const rows = [];
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f || !await this._live('file', f)) { rows.push({ id: it.id, status: 'error' }); continue; }
      if (!f?.hist?.length) { rows.push({ id: it.id, status: 'nohistory' }); continue; }
      const prev = { folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '' }, prevName = f.name;
      const moved = !!(it.back && f.movedFrom);
      if (moved) Object.assign(f, f.movedFrom);
      f.name = uniqueIn(withExt(String(it.name || f.hist[0].old).trim(), extOf(f.hist[0].old) || extOf(prevName)), await this.taken(f));
      f.restored = { batch, prevName, prev };
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', name: f.name, moved });
    }
    return { rows };
  }
  async restoreUndo() {
    let last = ''; try { last = localStorage.getItem('by_rs_last') || ''; } catch { }
    const out = { done: 0, skipped: 0, more: false };
    for (const f of await rq(this.s('files').getAll())) {
      if (!await this._live('file', f)) continue;
      if (!last || f.restored?.batch !== last) continue;
      Object.assign(f, f.restored.prev, { name: f.restored.prevName });
      delete f.restored;
      f.name = uniqueIn(f.name, await this.taken(f));
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
      out.done++;
    }
    return out;
  }
  // Edit with AI in demo mode (same rules as the backend: keep the previous state, undo the last 5 batches)
  aiLog() { try { return JSON.parse(localStorage.getItem('by_ai_log') || '[]'); } catch { return []; } }
  aiLogPut(a) { try { localStorage.setItem('by_ai_log', JSON.stringify(a.slice(-5))); } catch { } }
  async aiEditApply(batch, customerId, items, vehicles = []) {
    const loc = f => ({ name: f.name, folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '', type: f.type || '' });
    const TYPE = { '1': 'policy', '2': 'policy', '3': 'policy', '5.2': 'policy', '4': 'payment', '5.4': 'payment', '5.1': 'car', '5.3': 'car', '5.5': 'id' };
    const rows = [], vrows = [];
    for (const x of vehicles) {
      const v = await rq(this.s('vehicles').get(x.id));
      if (!v || !await this._live('vehicle', v) || v.customerId !== customerId) { vrows.push({ id: x.id, status: 'error' }); continue; }
      const o = {}, n = {};
      for (const [k, val] of Object.entries(x.fields || {})) if (k !== 'plate' && VFIELDS.includes(k) && (v[k] || '') !== (val || '')) { o[k] = v[k] || ''; n[k] = val || ''; }
      if (!Object.keys(n).length) { vrows.push({ id: x.id, status: 'same' }); continue; }
      for (const [k, val] of Object.entries(n)) { if (val) v[k] = val; else delete v[k]; }
      v._ai = [...(v._ai || []).slice(-4), { b: batch, o, n }]; v.aib = batch;
      await rq(this.s('vehicles', 'readwrite').put(v));
      vrows.push({ id: x.id, status: 'ok' });
    }
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f || !await this._live('file', f) || f.customerId !== customerId) { rows.push({ id: it.id, status: 'error' }); continue; }
      if (f.cslot && (it.vehicleId || it.slot || it.folder || it.cslot)) { rows.push({ id: it.id, status: 'cslot' }); continue; }
      const before = loc(f);
      if (it.vehicleId) { f.folder = ''; f.vehicleId = it.vehicleId; f.vslot = it.slot; f.type = TYPE[it.slot] || f.type; }
      if (it.name) f.name = withExt(String(it.name).trim(), extOf(before.name));
      f.name = uniqueIn(f.name, await this.taken(f));
      const after = loc(f);
      if (JSON.stringify(after) === JSON.stringify(before)) { rows.push({ id: it.id, status: 'same' }); continue; }
      f.aiHist = [...(f.aiHist || []).slice(-4), { b: batch, before, after }]; f.aib = batch;
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', name: f.name });
    }
    const n = rows.filter(r => r.status === 'ok').length;
    if (n || vrows.some(r => r.status === 'ok')) {
      const a = this.aiLog(), c = await rq(this.s('customers').get(customerId));
      let e = a.find(x => x.b === batch);
      if (!e) a.push(e = { b: batch, at: nowIso(), by: 'demo', c: customerId, cn: c?.name || '', n: 0 });
      e.n += n; this.aiLogPut(a);
    }
    return { rows, vehicles: vrows };
  }
  async aiEditUndo(batch, id = '') {
    const a = this.aiLog();
    if (!a.some(x => x.b === batch)) throw Object.assign(new Error('ae.tooOld'), { key: 'ae.tooOld' });
    const out = { done: 0, skipped: 0, more: false };
    const loc = f => ({ name: f.name, folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '', type: f.type || '' });
    for (const f of await rq(this.s('files').getAll())) {
      if (!await this._live('file', f)) continue;
      if (f.aib !== batch || (id && f.id !== id)) continue;
      const e = f.aiHist?.at(-1);
      if (!e || e.b !== batch || JSON.stringify(loc(f)) !== JSON.stringify(e.after)) { out.skipped++; continue; }
      Object.assign(f, e.before); f.aiHist.pop(); f.aib = f.aiHist.at(-1)?.b || '';
      f.name = uniqueIn(f.name, await this.taken(f));
      await this._destination(f);
      await rq(this.s('files', 'readwrite').put(f)); out.done++;
    }
    if (!id) {
      for (const v of await rq(this.s('vehicles').getAll())) {
        if (!await this._live('vehicle', v)) continue;
        const e = v._ai?.find(x => x.b === batch); if (!e) continue;
        for (const k of Object.keys(e.n)) if ((v[k] || '') === (e.n[k] || '')) { if (e.o[k]) v[k] = e.o[k]; else delete v[k]; }
        v._ai = v._ai.filter(x => x !== e); v.aib = v._ai.at(-1)?.b || '';
        if (!v._ai.length) delete v._ai;
        await rq(this.s('vehicles', 'readwrite').put(v)); out.done++;
      }
      const e = a.find(x => x.b === batch); if (e) { e.u = 1; this.aiLogPut(a); }
    }
    return out;
  }
  async aiEditList() { return this.aiLog(); }
  async quota() { return null; }
  // v4.10 appearance (this device only): photos as data URLs, display settings in localStorage
  _av() { try { return JSON.parse(localStorage.getItem('by_av_demo') || '{}'); } catch { return {}; } }
  async avatarList() { const a = this._av(), live = (await this.loadAll()).customers; return Object.fromEntries(live.filter(c => a[c.id] && a[c.id].del !== '1').map(c => [c.id, { id: c.id, v: a[c.id].v }])); }
  async avatarGet(cids = []) { const a = this._av(), live = await this.avatarList(); return Object.fromEntries(cids.filter(k => live[k]).map(k => [k, a[k]])); }
  async avatarSet(customerId, data, mime = 'image/jpeg') {
    await this._assert('customer', customerId);
    const a = this._av();
    if (a[customerId]) this._keepAppearance(a[customerId]); a[customerId] = { v: new Date().toISOString(), data: `data:${mime};base64,${data}` };
    localStorage.setItem('by_av_demo', JSON.stringify(a)); return { cid: customerId, v: a[customerId].v };
  }
  async avatarRemove(customerId) { await this._assert('customer', customerId); const a = this._av(); if (a[customerId]) a[customerId] = { ...a[customerId], del: '1', delAt: nowIso() }; localStorage.setItem('by_av_demo', JSON.stringify(a)); return { cid: customerId }; }
  async prefsGet() { try { return JSON.parse(localStorage.getItem('by_prefs') || '{}'); } catch { return {}; } }
  async prefsSave(prefs) { return prefs; }
  async bgGet() { return this._bg && this._bg.del !== '1' ? { ...this._bg } : {}; }
  async bgSet(data) {
    if (this._bg) this._keepAppearance(this._bg);
    const mime = data.startsWith('UklGR') ? 'image/webp' : data.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
    this._bg = { v: new Date().toISOString(), data: 'data:' + mime + ';base64,' + data }; return { v: this._bg.v };
  }
  async bgRemove() { if (this._bg) Object.assign(this._bg, { del: '1', delAt: nowIso() }); return {}; }
  _keepAppearance(value) { const a = JSON.parse(localStorage.getItem('by_appearance_deleted') || '[]'); a.push({ ...value, del: '1', delAt: nowIso() }); localStorage.setItem('by_appearance_deleted', JSON.stringify(a)); }

  // Company settings are kept in this browser in demo mode
  async getSettings() { try { return { name: 'RICH INSURANS', prefix: 'DEMO', ...JSON.parse(localStorage.getItem('by_company') || '{}') }; } catch { return { name: 'RICH INSURANS', prefix: 'DEMO' }; } }
  async saveSettings(s) {
    const cur = await this.getSettings();
    const next = { ...cur, ...s };
    if (s.logo?.data) next.logo = `data:${s.logo.mime};base64,${s.logo.data}`;
    if (s.removeLogo) next.logo = '';
    delete next.removeLogo;
    try { localStorage.setItem('by_company', JSON.stringify(next)); } catch { }
    return next;
  }
  async createInvoice(inv) {
    if (inv.cslot) throw badCslot();
    await this._destination({ ...inv, vslot: inv.slot || '4' });
    const t = calcTotals(inv.items, inv.discount, inv.vat, inv.paid);
    const year = (inv.issue || '').slice(0, 4);
    let n = 1;
    try { n = (+localStorage.getItem('by_inv_' + year) || 0) + 1; localStorage.setItem('by_inv_' + year, n); } catch { }
    const x = { ...inv, id: uid(), no: `DEMO-${year}-${String(n).padStart(4, '0')}`, t, status: t.status, createdAt: new Date().toISOString(), local: true };
    await rq(this.s('invoices', 'readwrite').put(x));
    return x;
  }
  async updateInvoice(id, inv) {
    const old = await rq(this.s('invoices').get(id));
    if (!old) throw this._billError('not_found');
    if (old.del === '1') throw this._billError('deleted');
    await this._destination({ ...old, vslot: old.slot || '4' });
    const x = { ...old, ...inv, id, no: old.no };
    x.t = calcTotals(x.items, x.discount, x.vat, x.paid); x.status = x.t.status; x.updatedAt = new Date().toISOString();
    await rq(this.s('invoices', 'readwrite').put(x));
    return x;
  }

  /* ---- พ.ร.บ. section (v4.5) in demo mode ---- */
  _prbLoad() {
    try {
      const d = JSON.parse(localStorage.getItem('by_prb') || '{}') || {};
      return { insured: Array.isArray(d.insured) ? d.insured : [], rows: Array.isArray(d.rows) ? d.rows : [], invoices: Array.isArray(d.invoices) ? d.invoices : [] };
    } catch { return { insured: [], rows: [], invoices: [] }; }
  }
  _prbSave(d) { try { localStorage.setItem('by_prb', JSON.stringify(d)); } catch { } }
  _prbEnsureInsured(d, insured = {}) {
    const clean = s => String(s == null ? '' : s).replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
    const name = clean(insured.name) || 'ลูกค้า';
    let ins = d.insured.find(x => x.del !== '1' && clean(x.name) === name);
    const old = ins && { ...ins };
    if (!ins) { ins = { id: uid(), name, taxId: '', address: '', createdAt: nowIso() }; d.insured.push(ins); }
    if (insured.taxId) ins.taxId = String(insured.taxId).trim();
    if (insured.address) ins.address = String(insured.address).trim();
    if (old) this._historyEdit('prbins', old, ins, ['name', 'taxId', 'address']);
    return ins;
  }
  async prbList() {
    const d = this._prbLoad();
    const insured = d.insured.filter(x => x.del !== '1'), ids = new Set(insured.map(x => x.id));
    return { root: d.insured.length || d.rows.length ? 'local' : '', insured, rows: d.rows.filter(x => x.del !== '1' && ids.has(x.insuredId)), invoices: d.invoices.filter(x => x.del !== '1' && ids.has(x.insuredId)) };
  }
  async prbUpload(blob, insured, row, meta = {}, onProgress) {
    const d = this._prbLoad();
    const dup = findDup(row, d.rows.filter(x => x.del !== '1' && d.insured.some(i => i.id === x.insuredId && i.del !== '1')));
    if (dup) throw Object.assign(new Error(dup.name || 'duplicate'), { code: 'duplicate' });
    const ins = this._prbEnsureInsured(d, insured);
    const taken = new Set(d.rows.filter(r => r.insuredId === ins.id).map(r => r.name));
    const name = uniqueIn(String(meta.name || 'prb.pdf').trim(), taken);
    const clean = {};
    for (const k of PRB_FIELDS) clean[k] = String(row?.[k] ?? '').trim();
    const r = {
      id: uid(), insuredId: ins.id, name, mime: meta.mime || blob?.type || 'application/octet-stream',
      size: blob?.size || 0, createdAt: nowIso(), by: 'demo', shared: false, src: '', ...clean,
    };
    if (blob && this.db) await rq(this.s('blobs', 'readwrite').put(blob, r.id));
    d.rows.push(r);
    this._prbSave(d);
    onProgress?.(1);
    return { insured: ins, row: r };
  }
  async prbUpdate(id, row) {
    await this._assert('prb', id);
    const d = this._prbLoad(), cur = d.rows.find(x => x.id === id);
    if (!cur) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    const next = { ...cur };
    for (const k of PRB_FIELDS) if (row?.[k] !== undefined) next[k] = String(row[k] ?? '').trim();
    const dup = findDup(next, d.rows.filter(x => x.del !== '1' && d.insured.some(i => i.id === x.insuredId && i.del !== '1')), id);
    if (dup) throw Object.assign(new Error(dup.name || 'duplicate'), { code: 'duplicate' });
    const old = { ...cur };
    Object.assign(cur, next);
    this._prbSave(d);
    this._historyEdit('prb', old, next, PRB_FIELDS);
    return cur;
  }
  async prbGetBlob(id) { await this._assert('prb', id); return rq(this.s('blobs').get(id)); }
  async prbShare(id) {
    await this._assert('prb', id);
    const d = this._prbLoad(), r = d.rows.find(x => x.id === id);
    if (!r) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    r.shared = true;
    this._prbSave(d);
    return { row: r, link: `local://${id}` };
  }
  async prbUnshare(id) {
    await this._assert('prb', id);
    const d = this._prbLoad(), r = d.rows.find(x => x.id === id);
    if (!r) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    r.shared = false;
    this._prbSave(d);
    return r;
  }
  async prbDelete(id) { return this._softDelete('prb', id); }
  async prbDeleteInsured(id) {
    await this._assert('prbins', id);
    const d = this._prbLoad();
    if ([...d.rows, ...d.invoices].some(x => x.del !== '1' && x.insuredId === id)) throw Object.assign(this._billError('bad_request'), { key: 'prb.notEmpty' });
    return this._softDelete('prbins', id);
  }
  async prbSeqReset() {
    const d = this._prbLoad();
    if (d.invoices.length) throw Object.assign(new Error('PRB invoices exist'), { code: 'bad_request', key: 'prb.invExist' });
    try { localStorage.removeItem('by_prb_seq'); } catch { }
    return { ok: true };
  }
  async prbImportPlan() {
    const { customers, files, vehicles } = await this.loadAll();
    const d = this._prbLoad();
    const cs = Object.fromEntries(customers.map(c => [c.id, c]));
    const vs = Object.fromEntries(vehicles.map(v => [v.id, v]));
    const bySrc = Object.fromEntries(d.rows.filter(r => r.del !== '1' && r.src).map(r => [r.src, r.id]));
    return files.filter(f => f.vslot === '3').map(f => {
      const c = cs[f.customerId], v = vs[f.vehicleId];
      return {
        id: f.id, name: f.name, mime: f.mime || '', size: f.size || 0,
        customerId: f.customerId || '', customer: c?.name || '',
        vehicleId: f.vehicleId || '', plate: v?.plate || '', ym: v?.ym || '',
        imported: bySrc[f.id] || '',
      };
    });
  }
  async prbImport(items = []) {
    const d = this._prbLoad(), done = [], skipped = [];
    for (const it of items.slice(0, 20)) {
      const f = this.db ? await rq(this.s('files').get(it.id)) : null;
      if (!f || !await this._live('file', f)) { skipped.push({ id: it.id, why: 'not_found' }); continue; }
      if (d.rows.some(r => r.del !== '1' && r.src === it.id)) { skipped.push({ id: it.id, why: 'already_imported' }); continue; }
      const dup = findDup(it.row, d.rows.filter(x => x.del !== '1' && d.insured.some(i => i.id === x.insuredId && i.del !== '1')));
      if (dup) { skipped.push({ id: it.id, why: 'duplicate' }); continue; }
      const ins = this._prbEnsureInsured(d, it.insured);
      const taken = new Set(d.rows.filter(r => r.insuredId === ins.id).map(r => r.name));
      const name = uniqueIn(withExt(String(it.name || f.name).trim(), extOf(f.name)), taken);
      const clean = {};
      for (const k of PRB_FIELDS) clean[k] = String(it.row?.[k] ?? '').trim();
      const r = {
        id: uid(), insuredId: ins.id, name, mime: f.mime || 'application/octet-stream',
        size: f.size || 0, createdAt: nowIso(), by: 'demo', shared: false, src: f.id, ...clean,
      };
      if (this.db) {
        const blob = await rq(this.s('blobs').get(f.id));
        if (blob) await rq(this.s('blobs', 'readwrite').put(blob.slice(0, blob.size, blob.type), r.id));
      }
      d.rows.push(r);
      done.push({ id: it.id, row: r });
    }
    this._prbSave(d);
    return { done, skipped };
  }
  async prbInvoice(req = {}) {
    await this._assert('prbins', req.insuredId);
    for (const id of req.rowIds || []) await this._assert('prb', id);
    const d = this._prbLoad(), ins = d.insured.find(x => x.id === req.insuredId);
    if (!ins) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    const picked = (req.rowIds || []).map(id => d.rows.find(r => r.id === id && r.insuredId === ins.id)).filter(Boolean);
    if (!picked.length || picked.length !== (req.rowIds || []).length) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    const tot = prbTotals(picked);
    const lines = picked.map((r, i) => ({
      rowId: r.id, prbNo: r.prbNo || '', plate: r.plate || '', model: r.model || r.brand || '',
      net: tot.lines[i].net, stamps: tot.lines[i].stamps, vat: tot.lines[i].vat, total: tot.lines[i].total,
    }));
    const issue = req.issue || nowIso().slice(0, 10);
    const year = /^\d{4}/.test(issue) ? issue.slice(0, 4) : String(new Date().getFullYear());
    let seq = {};
    try { seq = JSON.parse(localStorage.getItem('by_prb_seq') || '{}') || {}; } catch { seq = {}; }
    let n = (+seq[year] || 0) + 1;
    const takenNos = new Set(d.invoices.map(x => x.no));
    while (takenNos.has(`PRB-${year}-${String(n).padStart(4, '0')}`)) n++;
    seq[year] = n;
    try { localStorage.setItem('by_prb_seq', JSON.stringify(seq)); } catch { }
    const no = `PRB-${year}-${String(n).padStart(4, '0')}`, now = nowIso();
    const inv = {
      v: 1, id: uid(), no, fileName: no + '.pdf', insuredId: ins.id,
      issue, due: req.due || '', lang: req.lang || 'both', notes: req.notes || '',
      cust: { name: ins.name || '', taxId: ins.taxId || '', address: ins.address || '' },
      lines, t: { net: tot.net, stamps: tot.stamps, vat: tot.vat, total: tot.total },
      status: 'unpaid', createdBy: 'demo', createdAt: now, createdTime: now,
    };
    d.invoices.push(inv);
    this._prbSave(d);
    return inv;
  }
}
