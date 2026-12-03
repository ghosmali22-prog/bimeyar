// On-device storage (IndexedDB), for trying the app out or working without Drive
import { uid } from './util.js';
import { calcTotals } from './invoice.js';
import { uniqueIn, extOf, withExt } from './naming.js';
import { VFIELDS, VSLOTS, plateKey, ymForVehicle, ymOf } from './vehicles.js';
import { withConsent } from './aiconsent.js';
import { FOLDERS, CSLOTS } from './config.js';
import { PRB_FIELDS, prbTotals, findDup } from './prb.js';
import { noOf } from './custno.js';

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
    return { bills: Object.entries(this._billRead().records).filter(([, b]) => !cid || b.customerId === cid)
      .sort((a, b) => b[1].createdAt.localeCompare(a[1].createdAt) || b[1].no.localeCompare(a[1].no))
      .slice(0, 500).map(([id, b]) => ({ ...this._billSummary(b), id })) };
  }
  async billGet(id) {
    const { records } = this._billRead(), bill = Object.hasOwn(records, id) ? records[id] : null;
    if (!bill) throw this._billError('not_found');
    return { id, bill };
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
      if (old && old.customerId !== rec.customerId) throw this._billError('bad_request', 'Bill customer cannot change');
      if (!await rq(this.s('customers').get(rec.customerId))) throw this._billError('not_found');
      const vids = [...new Set(rec.rows.map(r => r.vehicleId).filter(id => id && !id.startsWith('L:')))];
      for (const vid of vids) {
        const v = await rq(this.s('vehicles').get(vid));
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
        const valid = f => f && f.kind === 'bill' && f.blid === id && f.bill === number && f.customerId === rec.customerId;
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
  async billStatus(id, paid) {
    if (!paid || typeof paid !== 'object' || Array.isArray(paid) || Object.keys(paid).some(k => !/^(main|[1-6])$/.test(k) || typeof paid[k] !== 'string' || paid[k] !== '' && !this._billDate(paid[k]))) throw this._billError('bad_request');
    return this._billLocked(async () => {
      const d = this._billRead(), rec = Object.hasOwn(d.records, id) ? d.records[id] : null;
      if (!rec) throw this._billError('not_found');
      rec.paid = { ...rec.paid, ...paid }; rec.updatedAt = nowIso(); rec.updatedBy = 'demo';
      const summary = this._billSummary(rec);
      for (const [view, pdfId] of Object.entries(rec.pdf)) {
        const f = await rq(this.s('files').get(pdfId));
        if (f?.kind === 'bill' && f.blid === id && f.bill === rec.no + (view === 'main' ? '' : '-' + view) && f.customerId === rec.customerId) {
          f.status = summary.status;
          await rq(this.s('files', 'readwrite').put(f));
        }
      }
      this._billJson(rec);
      localStorage.setItem('by_bills', JSON.stringify(d));
      return summary;
    });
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
    if (!v || !await rq(tx.objectStore('customers').get(v.customerId))) reject('not_found', 'Vehicle or customer not found');
    if (undo) {
      if (!v.mmo) reject('undo_unavailable', 'No previous month');
      ym = v.mmo;
    } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym || '') || +ym.slice(0, 4) < 1990 || +ym.slice(0, 4) > 2200 || ym !== ymOf(v.policyStart) || ym === v.ym) {
      reject('bad_request', 'Month must match coverage start and differ from the current month');
    }
    if (all.some(x => x.id !== v.id && x.customerId === v.customerId && x.ym === ym && plateKey(x.plate) === plateKey(v.plate))) reject('conflict', 'Plate already exists in target month');
    const out = { ...v, ym };
    if (undo) { delete out.mmo; delete out.mmb; }
    else { out.mmo = v.ym; out.mmb = 'mm' + Date.now(); }
    await rq(store.put(out));
    await done;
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
    const customers = await rq(this.s('customers').getAll());
    for (const c of customers) c.folders ||= { policy: 1, docs: 1, prev: 1, pay: 1 };
    const files = (await rq(this.s('files').getAll())).map(f => ({ folder: '', cslot: '', ...f }));
    const vehicles = (await rq(this.s('vehicles').getAll())).map(v => ({ ...v, folders: ALL_SLOTS }));
    return { customers, files, invoices: await rq(this.s('invoices').getAll()), vehicles, cno: { ready: this._seq() !== null, last: this._last() } };
  }
  /* v5.4 customer numbers, same rules as the backend (by_cno_seq = highest number ever given, never reused) */
  _seq() { try { return localStorage.getItem('by_cno_seq'); } catch { return null; } }
  _last() { try { const o = JSON.parse(localStorage.getItem('by_cno_last') || 'null'); return o?.b ? o : null; } catch { return null; } }
  async _cnoAll() { return rq(this.s('customers').getAll()); }
  _top(all) { return all.reduce((m, c) => Math.max(m, noOf(c)), +(this._seq() || 0) || 0); }
  async cnoInit(order = []) {
    const all = await this._cnoAll(), pos = new Map(order.map((id, i) => [id, i]));
    const miss = all.filter(c => !noOf(c)).sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || String(a.createdAt).localeCompare(String(b.createdAt)));
    let n = this._top(all); const done = [];
    for (const c of miss) { c.no = ++n; await rq(this.s('customers', 'readwrite').put(c)); done.push({ id: c.id, no: n }); }
    localStorage.setItem('by_cno_seq', String(n));
    return { done, more: 0, seq: n };
  }
  async cnoSwap(id, to, from, other = '') {
    const all = await this._cnoAll(), me = all.find(c => c.id === id), fail = code => { throw Object.assign(new Error(code), { code }); };
    if (!me) fail('not_found');
    to = /^\d{1,6}$/.test(String(to)) ? +to : NaN;
    if (!(to >= 1 && to <= this._top(all)) || !noOf(me) || to === noOf(me)) fail('bad_request');
    if (noOf(me) !== +from) fail('changed');
    const hs = all.filter(c => c.id !== id && noOf(c) === to);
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
      if (!c || noOf(c) !== e.to || all.some(x => !ids.includes(x.id) && noOf(x) === e.from)) throw Object.assign(new Error('changed'), { code: 'changed' });
    }
    for (const e of last.a) await rq(this.s('customers', 'readwrite').put({ ...all.find(x => x.id === e.id), no: e.from }));
    localStorage.removeItem('by_cno_last');
    return { a: last.a.map(e => ({ ...e, from: e.to, to: e.from })) };
  }
  async saveCustomer(c) {
    const old = c.id ? await rq(this.s('customers').get(c.id)) : null;
    delete c.no;   // v5.4: the number only changes through cnoSwap
    c = { ...(old || {}), ...c };
    if (!c.id && this._seq() !== null) { const n = this._top(await this._cnoAll()) + 1; c.no = n; localStorage.setItem('by_cno_seq', String(n)); }
    c.id ||= uid();
    c.createdAt ||= new Date().toISOString();
    c.folders = { policy: 1, docs: 1, prev: 1, pay: 1 };
    await rq(this.s('customers', 'readwrite').put(c));
    return c;
  }
  async deleteCustomer(id) {
    const files = (await rq(this.s('files').getAll())).filter(f => f.customerId === id);
    for (const f of files) await this.deleteFile(f.id);
    for (const i of (await rq(this.s('invoices').getAll())).filter(i => i.customerId === id)) await rq(this.s('invoices', 'readwrite').delete(i.id));
    for (const v of (await rq(this.s('vehicles').getAll())).filter(v => v.customerId === id)) await rq(this.s('vehicles', 'readwrite').delete(v.id));
    await rq(this.s('customers', 'readwrite').delete(id));
  }
  /** Names of the other files in the same folder (same rule as Drive: never the same name twice) */
  async taken(f) {
    const same = x => x.customerId === f.customerId && (x.folder || '') === (f.folder || '') && (x.vehicleId || '') === (f.vehicleId || '') && (x.vslot || '') === (f.vslot || '') && (x.cslot || '') === (f.cslot || '');
    return new Set((await rq(this.s('files').getAll())).filter(x => x.id !== f.id && same(x)).map(x => x.name));
  }

  /* ---- vehicles (v4), same rules as the backend: merge, same plate + month = same vehicle ---- */
  async saveVehicle(v) {
    const all = await rq(this.s('vehicles').getAll());
    const fields = {};
    for (const k of VFIELDS) if (v[k] !== undefined) fields[k] = String(v[k] ?? '').trim();
    let old = v.id ? all.find(x => x.id === v.id) : null;
    if (!old) {
      if (!fields.plate) throw Object.assign(new Error('vh.needPlate'), { key: 'vh.needPlate' });
      const ym = v.ym || ymForVehicle(fields, nowIso());
      old = all.find(x => x.customerId === v.customerId && x.ym === ym && plateKey(x.plate) === plateKey(fields.plate))
        || { id: uid(), customerId: v.customerId, ym, createdAt: nowIso() };
    }
    const d = { ...old };
    for (const [k, x] of Object.entries(fields)) { if (x) d[k] = x; else delete d[k]; }
    if (!d.plate) throw Object.assign(new Error('vh.needPlate'), { key: 'vh.needPlate' });
    delete d.folders;
    await rq(this.s('vehicles', 'readwrite').put(d));
    return { ...d, folders: ALL_SLOTS };
  }
  async deleteVehicle(id) {
    for (const f of (await rq(this.s('files').getAll())).filter(f => f.vehicleId === id)) await this.deleteFile(f.id);
    await rq(this.s('vehicles', 'readwrite').delete(id));
  }
  async addFile(blob, meta, onProgress) {
    const cslot = customerSlot(meta);
    if (cslot && !await rq(this.s('customers').get(meta.customerId))) throw Object.assign(new Error('Customer not found'), { code: 'not_found' });
    const f = { id: uid(), createdAt: new Date().toISOString(), size: blob.size, mime: blob.type || 'application/octet-stream', folder: '', ...meta, cslot };
    if (cslot) { f.folder = ''; f.vehicleId = ''; f.vslot = ''; }
    if (meta.vehicleId) { f.vslot = meta.slot; f.folder = ''; }
    delete f.slot;
    f.name = uniqueIn(f.name, await this.taken(f));
    await rq(this.s('blobs', 'readwrite').put(blob, f.id));
    await rq(this.s('files', 'readwrite').put(f));
    onProgress?.(1);
    return f;
  }
  async updateFile(f) { await rq(this.s('files', 'readwrite').put(f)); return f; }
  async moveFile(id, to) {
    const f = await rq(this.s('files').get(id));
    if (!f) throw Object.assign(new Error('File not found'), { code: 'not_found' });
    const cslot = typeof to === 'string' ? '' : customerSlot(to);
    if (cslot) {
      if (f.invoice || f.kind === 'invoice') throw badCslot();
      if (!await rq(this.s('customers').get(f.customerId))) throw Object.assign(new Error('Customer not found'), { code: 'not_found' });
      f.cslot = cslot; f.folder = ''; f.vehicleId = ''; f.vslot = '';
    } else if (typeof to === 'string') { f.cslot = ''; f.folder = to; f.vehicleId = ''; f.vslot = ''; }
    else { f.cslot = ''; f.folder = ''; f.vehicleId = to.vehicleId; f.vslot = to.slot; }
    f.name = uniqueIn(f.name, await this.taken(f));
    return this.updateFile(f);
  }
  // Move tool in demo mode (same rules as the backend: only moves, undo puts the files back)
  async moveNew(batch, items) {
    try { localStorage.setItem('by_mv_last', batch); } catch { }
    const rows = [];
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f) { rows.push({ id: it.id, status: 'error' }); continue; }
      if (f.cslot) { rows.push({ id: it.id, status: 'cslot' }); continue; }
      f.moved = { batch, folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '', old: f.name, first: !f.movedFrom };
      f.movedFrom ||= { folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '' };
      f.folder = ''; f.vehicleId = it.vehicleId; f.vslot = it.slot;
      if (it.name) f.name = withExt(String(it.name).trim(), extOf(f.name));
      f.name = uniqueIn(f.name, await this.taken(f));
      if (f.name !== f.moved.old) (f.hist ||= []).push({ old: f.moved.old, name: f.name });
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', name: f.name });
    }
    return { rows };
  }
  async moveUndo() {
    let last = ''; try { last = localStorage.getItem('by_mv_last') || ''; } catch { }
    const out = { done: 0, skipped: 0, more: false };
    for (const f of await rq(this.s('files').getAll())) {
      if (!last || f.moved?.batch !== last) continue;
      if (f.name !== f.moved.old && f.hist?.at(-1)?.name === f.name) f.hist.pop();
      if (f.moved.first) delete f.movedFrom;
      Object.assign(f, { folder: f.moved.folder, vehicleId: f.moved.vehicleId, vslot: f.moved.vslot, name: f.moved.old });
      delete f.moved;
      f.name = uniqueIn(f.name, await this.taken(f));
      await rq(this.s('files', 'readwrite').put(f));
      out.done++;
    }
    return out;
  }
  /** The 4 old folders of every customer, with the number of files still inside (nothing is deleted) */
  async oldFolders() {
    const files = await rq(this.s('files').getAll()), out = [];
    for (const c of await rq(this.s('customers').getAll())) for (const F of FOLDERS) {
      out.push({ id: c.id + ':' + F.slot, name: F.th, customerId: c.id, customer: c.name, items: files.filter(f => f.customerId === c.id && f.folder === F.slot).length });
    }
    return out;
  }
  async deleteFile(id) {
    await rq(this.s('files', 'readwrite').delete(id));
    await rq(this.s('blobs', 'readwrite').delete(id));
  }
  getBlob(id) { return rq(this.s('blobs').get(id)); }

  // Rename tool in demo mode (same rules as the backend: only the name changes, undo puts the old name back)
  async renameFiles(batch, items) {
    try { localStorage.setItem('by_rn_last', batch); } catch { }
    const rows = [];
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f) { rows.push({ id: it.id, status: 'error' }); continue; }
      const name = uniqueIn(withExt(String(it.name || '').trim(), extOf(f.name)), await this.taken(f));
      if (!name || name === f.name) { rows.push({ id: it.id, status: 'same' }); continue; }
      f.renamed = { batch, old: f.name, name };
      (f.hist ||= []).push({ old: f.name, name });
      const old = f.name; f.name = name;
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', old, name });
    }
    return { rows };
  }
  async renameUndo() {
    let last = ''; try { last = localStorage.getItem('by_rn_last') || ''; } catch { }
    const out = { done: 0, skipped: 0, more: false };
    for (const f of await rq(this.s('files').getAll())) {
      if (!last || f.renamed?.batch !== last) continue;
      if (f.name === f.renamed.name) { if (f.hist?.at(-1)?.name === f.name) f.hist.pop(); f.name = uniqueIn(f.renamed.old, await this.taken(f)); out.done++; } else out.skipped++;
      delete f.renamed;
      await rq(this.s('files', 'readwrite').put(f));
    }
    return out;
  }
  // Restore original file names in demo mode (same rules as the backend: oldest name, optional previous folder, undo)
  async restorePlan() {
    const cs = Object.fromEntries((await rq(this.s('customers').getAll())).map(c => [c.id, c.name]));
    const label = m => m.vslot ? m.vslot : (FOLDERS.find(F => F.slot === m.folder)?.th || 'ไม่ระบุ');
    return (await rq(this.s('files').getAll())).filter(f => f.hist?.length && f.hist[0].old !== f.name && cs[f.customerId])
      .map(f => ({ id: f.id, customerId: f.customerId, customer: cs[f.customerId], name: f.name, old: f.hist[0].old,
        from: f.movedFrom && (f.movedFrom.folder !== (f.folder || '') || (f.movedFrom.vslot || '') !== (f.vslot || '')) ? { id: 'local', name: label(f.movedFrom), ok: true } : null }));
  }
  async restoreNames(batch, items) {
    try { localStorage.setItem('by_rs_last', batch); } catch { }
    const rows = [];
    for (const it of items) {
      const f = await rq(this.s('files').get(it.id));
      if (!f?.hist?.length) { rows.push({ id: it.id, status: 'nohistory' }); continue; }
      const prev = { folder: f.folder || '', vehicleId: f.vehicleId || '', vslot: f.vslot || '' }, prevName = f.name;
      const moved = !!(it.back && f.movedFrom);
      if (moved) Object.assign(f, f.movedFrom);
      f.name = uniqueIn(withExt(String(it.name || f.hist[0].old).trim(), extOf(f.hist[0].old) || extOf(prevName)), await this.taken(f));
      f.restored = { batch, prevName, prev };
      await rq(this.s('files', 'readwrite').put(f));
      rows.push({ id: it.id, status: 'ok', name: f.name, moved });
    }
    return { rows };
  }
  async restoreUndo() {
    let last = ''; try { last = localStorage.getItem('by_rs_last') || ''; } catch { }
    const out = { done: 0, skipped: 0, more: false };
    for (const f of await rq(this.s('files').getAll())) {
      if (!last || f.restored?.batch !== last) continue;
      Object.assign(f, f.restored.prev, { name: f.restored.prevName });
      delete f.restored;
      f.name = uniqueIn(f.name, await this.taken(f));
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
      if (!v || v.customerId !== customerId) { vrows.push({ id: x.id, status: 'error' }); continue; }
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
      if (!f || f.customerId !== customerId) { rows.push({ id: it.id, status: 'error' }); continue; }
      if (f.cslot && (it.vehicleId || it.slot || it.folder || it.cslot)) { rows.push({ id: it.id, status: 'cslot' }); continue; }
      const before = loc(f);
      if (it.vehicleId) { f.folder = ''; f.vehicleId = it.vehicleId; f.vslot = it.slot; f.type = TYPE[it.slot] || f.type; }
      if (it.name) f.name = withExt(String(it.name).trim(), extOf(before.name));
      f.name = uniqueIn(f.name, await this.taken(f));
      const after = loc(f);
      if (JSON.stringify(after) === JSON.stringify(before)) { rows.push({ id: it.id, status: 'same' }); continue; }
      f.aiHist = [...(f.aiHist || []).slice(-4), { b: batch, before, after }]; f.aib = batch;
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
      if (f.aib !== batch || (id && f.id !== id)) continue;
      const e = f.aiHist?.at(-1);
      if (!e || e.b !== batch || JSON.stringify(loc(f)) !== JSON.stringify(e.after)) { out.skipped++; continue; }
      Object.assign(f, e.before); f.aiHist.pop(); f.aib = f.aiHist.at(-1)?.b || '';
      f.name = uniqueIn(f.name, await this.taken(f));
      await rq(this.s('files', 'readwrite').put(f)); out.done++;
    }
    if (!id) {
      for (const v of await rq(this.s('vehicles').getAll())) {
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
  async avatarList() { const a = this._av(); return Object.fromEntries(Object.keys(a).map(k => [k, { id: k, v: a[k].v }])); }
  async avatarGet(cids = []) { const a = this._av(); return Object.fromEntries(cids.filter(k => a[k]).map(k => [k, a[k]])); }
  async avatarSet(customerId, data, mime = 'image/jpeg') {
    const a = this._av(); a[customerId] = { v: new Date().toISOString(), data: `data:${mime};base64,${data}` };
    localStorage.setItem('by_av_demo', JSON.stringify(a)); return { cid: customerId, v: a[customerId].v };
  }
  async avatarRemove(customerId) { const a = this._av(); delete a[customerId]; localStorage.setItem('by_av_demo', JSON.stringify(a)); return { cid: customerId }; }
  async prefsGet() { try { return JSON.parse(localStorage.getItem('by_prefs') || '{}'); } catch { return {}; } }
  async prefsSave(prefs) { return prefs; }
  async bgGet() { return this._bg ? { ...this._bg } : {}; }
  async bgSet(data) {
    const mime = data.startsWith('UklGR') ? 'image/webp' : data.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
    this._bg = { v: new Date().toISOString(), data: 'data:' + mime + ';base64,' + data }; return { v: this._bg.v };
  }
  async bgRemove() { this._bg = null; return {}; }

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
    let ins = d.insured.find(x => clean(x.name) === name);
    if (!ins) { ins = { id: uid(), name, taxId: '', address: '', createdAt: nowIso() }; d.insured.push(ins); }
    if (insured.taxId) ins.taxId = String(insured.taxId).trim();
    if (insured.address) ins.address = String(insured.address).trim();
    return ins;
  }
  async prbList() {
    const d = this._prbLoad();
    return { root: d.insured.length || d.rows.length ? 'local' : '', insured: d.insured, rows: d.rows, invoices: d.invoices };
  }
  async prbUpload(blob, insured, row, meta = {}, onProgress) {
    const d = this._prbLoad();
    const dup = findDup(row, d.rows);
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
    const d = this._prbLoad(), cur = d.rows.find(x => x.id === id);
    if (!cur) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    const next = { ...cur };
    for (const k of PRB_FIELDS) if (row?.[k] !== undefined) next[k] = String(row[k] ?? '').trim();
    const dup = findDup(next, d.rows, id);
    if (dup) throw Object.assign(new Error(dup.name || 'duplicate'), { code: 'duplicate' });
    Object.assign(cur, next);
    this._prbSave(d);
    return cur;
  }
  prbGetBlob(id) { return rq(this.s('blobs').get(id)); }
  async prbShare(id) {
    const d = this._prbLoad(), r = d.rows.find(x => x.id === id);
    if (!r) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    r.shared = true;
    this._prbSave(d);
    return { row: r, link: `local://${id}` };
  }
  async prbUnshare(id) {
    const d = this._prbLoad(), r = d.rows.find(x => x.id === id);
    if (!r) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    r.shared = false;
    this._prbSave(d);
    return r;
  }
  async prbDelete(id) {
    const d = this._prbLoad();
    d.rows = d.rows.filter(x => x.id !== id);
    d.invoices = d.invoices.filter(x => x.id !== id);
    this._prbSave(d);
    if (this.db) await rq(this.s('blobs', 'readwrite').delete(id));
    return true;
  }
  async prbDeleteInsured(id) {
    const d = this._prbLoad();
    if (!d.insured.some(x => x.id === id)) throw Object.assign(new Error('Insured folder not found'), { code: 'not_found' });
    if (d.rows.some(r => r.insuredId === id) || d.invoices.some(i => i.insuredId === id)) {
      throw Object.assign(new Error('Insured folder is not empty'), { code: 'bad_request', key: 'prb.notEmpty' });
    }
    d.insured = d.insured.filter(x => x.id !== id);
    this._prbSave(d);
    return true;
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
    const bySrc = Object.fromEntries(d.rows.filter(r => r.src).map(r => [r.src, r.id]));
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
      if (!f) { skipped.push({ id: it.id, why: 'not_found' }); continue; }
      if (d.rows.some(r => r.src === it.id)) { skipped.push({ id: it.id, why: 'already_imported' }); continue; }
      const dup = findDup(it.row, d.rows);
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
