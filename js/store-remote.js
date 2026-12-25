// Cloud storage through the Apps Script backend. Files live in the owner's Google Drive.
// Requests are POST with Content-Type text/plain and a JSON body, so the browser sends no CORS preflight.
import { API_URL, MAX_UPLOAD_MB } from './config.js';
import { getToken, drop, peekToken } from './auth.js';
import * as device from './device.js';
import { VFIELDS } from './vehicles.js';
import { withConsent } from './aiconsent.js';
import { Revs } from './live.js';

export class ApiError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; this.extra = extra; Object.assign(this, extra); if (code === 'auth') this.auth = true; }
}

/**
 * v6.1: saves whose answer the app puts on the screen itself. Their change number counts as known; after every other
 * save the next light check brings the changed records.
 */
const OWN = new Set(['saveCustomer', 'saveVehicle', 'upload', 'updateFile', 'moveFile', 'deleteFile', 'prospectSave', 'prospectDelete', 'quoteSave', 'quoteStatus', 'quoteDelete', 'lapseSave', 'lapseUndo']);
let onRev = null;

function post(body, onProgress, timeout = 300000) {
  return new Promise((res, rej) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return rej(new ApiError('offline', 'offline'));
    const x = new XMLHttpRequest();
    x.open('POST', API_URL);
    x.setRequestHeader('Content-Type', 'text/plain;charset=utf-8');
    x.timeout = timeout;
    onProgress?.(0.3); // no x.upload listener: it forces a CORS preflight, which Apps Script rejects
    x.onload = () => {
      let j;
      try { j = JSON.parse(x.responseText); } catch { return rej(new ApiError('network', `HTTP ${x.status}`)); }
      if (j.ok) { onProgress?.(1); if (j.rev && OWN.has(body.action)) onRev?.(j.rev); res(j.data); } else rej(new ApiError(j.error, j.message, { email: j.email, left: j.left, session: j.session, old: j.old, new: j.new, parent: j.parent, conflict: j.conflict, fields: j.fields, by: j.by }));
    };
    x.onerror = () => rej(new ApiError(navigator.onLine === false ? 'offline' : 'network', 'network'));
    x.ontimeout = () => rej(new ApiError('timeout', 'timeout'));
    x.send(JSON.stringify(body));
  });
}

/**
 * With a device password (v3.3) every request carries the device session instead of the Google ID token.
 * Locked device: no request at all (and no Google popup). Session ended on the server: removed from this device.
 */
async function call(action, params = {}, onProgress, timeout) {
  if (!device.has()) return googleCall(action, params, onProgress, timeout);
  const c = device.current();
  if (!c) throw new ApiError('locked', 'locked');
  device.touch();
  try { return await post({ dev: { sid: c.sid, key: c.key }, action, ...params }, onProgress, timeout); }
  catch (e) {
    if (e.code === 'bad_pin') { if (device.current() === c) device.lock(); }   // v4.8: a late answer never locks a newer key
    else if ((e.code === 'auth' && e.session === 'gone') || e.code === 'forbidden') device.forget();
    throw e;
  }
}

async function googleCall(action, params = {}, onProgress, timeout) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken();
    if (!token) throw new ApiError('auth', 'signin');
    try { return await post({ token, action, ...params }, onProgress, timeout); }
    catch (e) {
      // The server rejected the token (expired or revoked): drop it and try once more with a fresh one
      if (e.code === 'auth' && attempt === 0) { drop(); continue; }
      throw e;
    }
  }
}

export const b64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] || '');
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
const unb64 = (data, mime) => {
  const bin = atob(data), a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: mime || 'application/octet-stream' });
};

/** Every customer field the backend knows (all optional except name) */
export const CUSTOMER_KEYS = ['name', 'phone', 'plate', 'car', 'nameEn', 'idNo', 'address', 'dob', 'brand', 'model', 'year', 'color', 'province', 'vin', 'engineNo',
  'insurer', 'policyNo', 'policyType', 'coverage', 'premium', 'policyStart', 'policyExpiry', 'note', 'nick', 'contractDate'];

export class ApiStore {
  kind = 'cloud';
  thumbCache = new Map();
  blobCache = new Map();

  /** The last change number this app knows (js/live.js) */
  get revs() { return this._revs ||= new Revs(); }
  /** v6.1: sign-in and list in ONE request (`boot`); a backend before Version 34 does not know it: `me` as before */
  async init() {
    onRev = n => this.revs.own(n);
    try { const r = await call('boot'); this.me = r.me; this.first = { list: r.list, at: Date.now() }; }
    catch (e) { if (e.code !== 'bad_request') throw e; this.me = await call('me'); }
    return this.me;
  }
  /** Backend Version 34 or newer: conflict check, safe repeat, light check */
  get fast() { return !!this.me?.sync; }
  /** The light check: null = cannot ask now (locked, or Google would have to open a window). Never counts as "in use". */
  async sync(rev, recheck = false) {
    if (!this.fast) return null;
    const body = { action: 'sync', rev, ...(recheck ? { recheck: 1 } : {}) };
    if (device.has()) { const c = device.current(); return c ? post({ dev: { sid: c.sid, key: c.key }, ...body }, null, 60000) : null; }
    const token = peekToken();
    return token ? post({ token, ...body }, null, 60000) : null;
  }
  async refreshMe() { this.me = await call('me'); return this.me; }
  get aiReady() { return !!this.me?.ai; }

  async loadAll() {
    const first = this.first; this.first = null;
    const r = first && Date.now() - first.at < 60000 ? first.list : await call('list');
    this.revs.reset(r.rev); this.soon = r.soon ?? null;
    this.quotaInfo = r.quota || null;
    const liveIds = new Set(r.files.map(f => f.id));
    for (const id of this.fileIds || []) if (!liveIds.has(id)) { this.blobCache.delete(id); this.thumbCache.delete(id); }
    this.fileIds = liveIds;
    for (const f of r.files) f.thumb = this.thumbCache.get(f.id) || '';
    // v5.4: cno = { ready, last } (null with a backend before Version 23: no numbering then)
    return { customers: r.customers, files: r.files, invoices: r.invoices || [], vehicles: r.vehicles || [], cno: r.cno || null, lapses: r.lapses || [] };
  }
  /* v5.4 customer numbers (admin): one-time numbering in list order, change / swap, undo the last change */
  cnoInit(order) { return call('cnoInit', { order }); }
  cnoSwap(id, to, from, other) { return call('cnoSwap', { id, to, from, other: other || '' }); }
  cnoUndo() { return call('cnoUndo'); }
  /** Only the keys present in `c` are sent, so fields the form does not show are never cleared. */
  saveCustomer(c, { base, uid, retry } = {}) {
    const out = {};
    for (const k of ['id', ...CUSTOMER_KEYS]) if (c[k] !== undefined) out[k] = c[k];
    return call('saveCustomer', { customer: out, ...(base ? { base } : {}), ...(uid ? { uid, retry: !!retry } : {}) });
  }
  async deleteCustomer(id) { const r = await call('deleteCustomer', { id }); this.blobCache.clear(); this.thumbCache.clear(); return r; }
  // Vehicles (v4): data in the plate folder's description, MERGED by the backend (only the keys sent change)
  /** v6.1: base = the values the form showed (the server compares), lite = do not wait for the vehicle's folders */
  saveVehicle(v, { confirmPlate = false, fromLegacy = false, base, lite = false } = {}) {
    const out = {};
    for (const k of ['id', 'customerId', 'ym', ...VFIELDS]) if (v[k] !== undefined) out[k] = v[k];
    return call('saveVehicle', { vehicle: out, confirmPlate, fromLegacy, ...(base ? { base } : {}), ...(lite && this.fast ? { lite: true } : {}) });
  }
  vehicleFolders(id) { return this.fast ? call('vehicleFolders', { id }) : Promise.resolve(true); }
  async deleteVehicle(id) { const r = await call('deleteVehicle', { id }); this.blobCache.clear(); this.thumbCache.clear(); return r; }
  histList(q = '', before = '', role = '') { return call('histList', { q, before, ...(role ? { role } : {}) }); }
  staffHideGet() { return call('staffHideGet'); }
  staffHideSave(hide) { return call('staffHideSave', { hide }); }
  backupStatus() { return call('backupStatus'); }
  backupSet(on) { return call('backupSet', { on }); }
  backupNow() { return call('backupNow'); }
  backupPreview(id, cursor = '') { return call('backupPreview', { id, cursor }); }
  backupRestore(id, keys, now) { return call('backupRestore', { id, keys, now }); }
  async histRestore(id, pick) { const r = await call('histRestore', { id, pick }); this.blobCache.clear(); this.thumbCache.clear(); return r; }
  async vehMerge(o) { const r = await call('vehMerge', o); this.blobCache.clear(); this.thumbCache.clear(); return r; }

  async addFile(blob, meta, onProgress) {
    if (blob.size > MAX_UPLOAD_MB * 1048576) throw new ApiError('too_big', 'too_big');
    const data = await b64(blob);
    return call('upload', { data, meta: { ...(meta.uid && this.fast ? { uid: meta.uid, retry: !!meta.retry } : {}), name: meta.name, orig: meta.orig || '', customerId: meta.customerId, type: meta.type, expiry: meta.expiry, note: meta.note, folder: meta.folder || '', vehicleId: meta.vehicleId || '', slot: meta.slot || '', cslot: meta.cslot || '', ptype: meta.ptype || '', nmtype: meta.nmtype || '', mime: blob.type || 'application/octet-stream' } }, onProgress);
  }
  /** v5.2: ptype / nmtype are sent only when given ('' = back to the type of the folder) */
  updateFile(f, { base } = {}) {
    const file = { id: f.id, name: f.name, type: f.type, expiry: f.expiry, note: f.note };
    if (f.ptype !== undefined) file.ptype = f.ptype;
    if (f.nmtype !== undefined) file.nmtype = f.nmtype;
    return call('updateFile', { file, ...(base ? { base } : {}) });
  }
  /** to = a v3 folder ('policy'…), { vehicleId, slot } (v4), or { cslot } */
  moveFile(id, to) { return call('moveFile', typeof to === 'string' ? { id, folder: to } : 'cslot' in to ? { id, cslot: to.cslot } : { id, vehicleId: to.vehicleId, slot: to.slot }); }
  // Move tool (admin, v4): only moves; the old folder is kept for "Undo last move"
  moveNew(batch, items) { return call('moveNew', { batch, items }); }
  moveUndo() { return call('moveUndo'); }
  oldFolders() { return call('oldFolders'); }
  // Restore original file names (admin, v4.2): preview, apply in small batches, undo
  restorePlan() { return call('restorePlan'); }
  restoreNames(batch, items) { return call('restoreNames', { batch, items }); }
  restoreUndo() { return call('restoreUndo'); }
  // Edit with AI (editor, v4.3): apply what was ticked in the preview; undo a batch (or one file of it); last 5 (admin)
  aiEditApply(batch, customerId, items, vehicles) { return call('aiEditApply', { batch, customerId, items, vehicles }); }
  aiEditUndo(batch, id = '') { return call('aiEditUndo', { batch, id }); }
  aiEditList() { return call('aiEditList'); }
  // Share ONE file by link (v3.2): "anyone with the link" can view that file only
  shareFile(id) { return call('shareFile', { id }); }
  unshareFile(id) { return call('unshareFile', { id }); }
  // Rename tool (admin, v3.2): only names change; the backend keeps the old name for "Undo last rename"
  renameFiles(batch, items) { return call('renameFiles', { batch, items }); }
  renameUndo() { return call('renameUndo'); }
  async deleteFile(id) { await call('deleteFile', { id }); this.blobCache.delete(id); this.thumbCache.delete(id); }

  /** v5.8 "Download as…" through Google (Version 30): to = 'pdf' (Word -> PDF) | 'docx' (PDF -> editable Word, Thai OCR).
   *  src = 'prb' for พ.ร.บ. files. The original never changes; the result is never cached. */
  async convertFile(id, to, src = '') {
    const r = await call('convertFile', { id, to, src }, null, 360000);
    return unb64(r.data, r.mime);
  }

  async getBlob(id, fresh = false) {
    if (!fresh && this.blobCache.has(id)) return this.blobCache.get(id);
    const r = await call('getFile', { id });
    const blob = unb64(r.data, r.mime);
    if (blob.size < 8 * 1048576) this.blobCache.set(id, blob);
    return blob;
  }

  /** Fetches thumbnails for the given files; returns { id: dataUrl } for new ones */
  async thumbs(ids) {
    const need = ids.filter(id => !this.thumbCache.has(id)).slice(0, 24);
    if (!need.length) return {};
    need.forEach(id => this.thumbCache.set(id, ''));
    const r = await call('thumbs', { ids: need });
    for (const [id, url] of Object.entries(r)) this.thumbCache.set(id, url);
    return r;
  }

  async quota() { return this.quotaInfo; }

  // Company settings and invoices
  getSettings() { return call('getSettings'); }
  // v4.10 appearance: profile photos (root/_app/avatars only) and per-user display settings
  avatarList() { return call('avatarList'); }
  avatarGet(cids) { return call('avatarGet', { cids }); }
  avatarSet(customerId, data, mime = 'image/jpeg') { return call('avatarSet', { customerId, data, mime }); }
  avatarRemove(customerId) { return call('avatarRemove', { customerId }); }
  billLayoutGet() { return call('billLayoutGet'); }
  async billSave(req) {
    const r = await call('billSave', req, null, 240000);
    for (const id of Object.values(r.summary?.pdf || {})) { this.blobCache.delete(id); this.thumbCache.delete(id); }
    return r;
  }
  billList(cid) { return call('billList', { cid }); }
  billGet(id) { return call('billGet', { id }); }
  /** v6.2: has the bill of this draft a number already? A backend without the check: the request id still prevents a second number. */
  async billDraftCheck(q) {
    try { return await call('billDraftCheck', q); }
    catch (e) { if (e.code === 'bad_request' && e.message === 'Unknown action') return q.id ? { state: 'saved', id: q.id, no: '', issued: true } : { state: 'free' }; throw e; }
  }
  async billStatus(id, paid) {
    const r = await call('billStatus', { id, paid });
    for (const pdfId of Object.values(r.pdf || {})) { this.blobCache.delete(pdfId); this.thumbCache.delete(pdfId); }
    return r;
  }
  async billDelete(id, no) {   // v5.8.1 (admin, backend Version 31)
    const r = await call('billDelete', { id, no });
    this.blobCache.clear?.(); this.thumbCache.clear?.();
    return r;
  }
  blSeqReset() { return call('blSeqReset'); }
  // v6.2 prospects + quotations
  quoteData() { return call('quoteData'); }
  prospectSave(q) { return call('prospectSave', q); }
  prospectConvert(q) { return call('prospectConvert', q); }
  prospectDelete(id) { return call('prospectDelete', { id }); }
  quoteSave(q) { return call('quoteSave', q); }
  quoteStatus(id, status) { return call('quoteStatus', { id, status }); }
  quoteDelete(id) { return call('quoteDelete', { id }); }
  // v6.2 "not renewed" marks
  async lapseList() { return (await call('lapseList')).lapses; }
  lapseSave(q) { return call('lapseSave', q); }
  lapseUndo(id) { return call('lapseUndo', { id }); }
  // v6.2 net income (admin only on the server; kept in memory only on the device)
  async incomeList() { return (await call('incomeList')).items; }
  incomeSave(q) { return call('incomeSave', q); }
  incomeDelete(id) { return call('incomeDelete', { id }); }
  async incomeHist(id) { return (await call('incomeHist', { id })).items; }
  incomeUndo(q) { return call('incomeUndo', q); }
  billLayoutSave(type, layout) { return call('billLayoutSave', { type, layout }); }
  billSettingsGet() { return call('billSettingsGet'); }
  billSettingsSave(settings, rev) { return call('billSettingsSave', { settings, rev }); }
  prefsGet() { return call('prefsGet'); }
  prefsSave(prefs) { return call('prefsSave', { prefs }); }
  bgGet() { return call('bgGet'); }
  bgSet(data) { return call('bgSet', { data }); }
  bgRemove() { return call('bgRemove'); }
  saveSettings(s) { return call('saveSettings', { settings: s }); }
  async createInvoice(inv, dateFmt) { return call('createInvoice', { invoice: inv, dateFmt }); }
  async updateInvoice(id, inv, dateFmt) { const r = await call('updateInvoice', { id, invoice: inv, dateFmt }); this.blobCache.delete(id); this.thumbCache.delete(id); return r; }

  // Sub-folder migration (admin)
  migrate(dryRun, from) { return call('migrateFolders', { dryRun, from, limit: 40 }); }

  // AI (editor+). The backend starts its last AI attempt (Claude or Gemini) within 45 s and is normally done by ~225 s; 240 s leaves
  // room for the upload. A result that comes later is cached in the backend for 10 min ("Try again" gets it at once).
  aiExtract(files) { return withConsent(extra => call('aiExtract', { files, ...extra }, null, 240000)); }
  billAiRead(files) { return withConsent(extra => call('billAiRead', { files, ...extra }, null, 240000)); }
  vehicleMonthMove(vehicleId, ym) { return call('vehicleMonthMove', { vehicleId, ym }); }
  vehicleMonthUndo(vehicleId) { return call('vehicleMonthUndo', { vehicleId }); }

  // Device password (v3.3). A new device session needs the Google ID token, never the device session.
  createDeviceSession(name, replace) { return googleCall('createDeviceSession', { name, replace: replace || '' }); }
  listMySessions() { return call('listMySessions'); }
  revokeSession(sid) { return call('revokeSession', { sid }); }
  listAllSessions() { return call('listAllSessions'); }
  revokeAny(sid) { return call('revokeAny', { sid }); }

  // Team / access (admin only)
  aclList() { return call('aclList'); }
  aclSet(email, role) { return call('aclSet', { email, role }); }
  aclRemove(email) { return call('aclRemove', { email }); }

  // พ.ร.บ. section (v4.5)
  prbList() { return call('prbList'); }
  async prbUpload(blob, insured, row, meta = {}, onProgress) {
    if (blob.size > MAX_UPLOAD_MB * 1048576) throw new ApiError('too_big', 'too_big');
    const data = await b64(blob);
    return call('prbUpload', { insured, row, meta: { name: meta.name || '', orig: meta.orig || '', mime: meta.mime || blob.type || 'application/octet-stream' }, data }, onProgress, 300000);
  }
  prbUpdate(id, row) { return call('prbUpdate', { id, row }); }
  async prbGetBlob(id, fresh = false) {
    if (!fresh && this.blobCache.has(id)) return this.blobCache.get(id);
    const r = await call('prbGetFile', { id });
    const blob = unb64(r.data, r.mime);
    if (blob.size < 8 * 1048576) this.blobCache.set(id, blob);
    return blob;
  }
  prbShare(id) { return call('prbShare', { id }); }
  prbUnshare(id) { return call('prbUnshare', { id }); }
  async prbDelete(id) { const r = await call('prbDelete', { id }); this.blobCache.delete(id); this.thumbCache.delete(id); return r; }
  prbDeleteInsured(id) { return call('prbDeleteInsured', { id }); }
  prbSeqReset() { return call('prbSeqReset'); }
  prbImportPlan() { return call('prbImportPlan'); }
  prbImport(items) { return call('prbImport', { items }, null, 300000); }
  prbInvoice(req) { return call('prbInvoice', req); }
}
