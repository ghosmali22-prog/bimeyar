// v6.2 automatic bill drafts, on THIS device only: a refresh or a closed page never loses a bill that is being made.
// Customer data at rest is always encrypted: one record per draft in IndexedDB `bimeyar-draft` (AES-GCM, a NON-EXTRACTABLE
// key kept in the same database, a new iv per save). Record names are hashes, so no customer id or e-mail is readable.
// A draft opens only for the account that made it, lives 7 days after its last change, and is wiped at sign-out
// (Lock keeps it: the same person continues after the password). File contents are never stored, only file names.
const DB = 'bimeyar-draft', ST = 'd', KEY = '_key';
export const DRAFT_DAYS = 7;
const TTL = DRAFT_DAYS * 86400000;

const can = () => typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle;
const timed = p => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('idb-timeout')), 4000))]);
async function tx(mode, fn) {
  const db = await timed(new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('idb-blocked'));
  }));
  try {
    return await timed(new Promise((res, rej) => {
      const t = db.transaction(ST, mode), q = fn(t.objectStore(ST));
      t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error);
    }));
  } finally { db.close(); }
}
const enc = s => new TextEncoder().encode(s);
async function hash(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc('bimeyar-draft:' + s)));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}
const whoOf = who => hash('who:' + String(who || '').toLowerCase());
const nameOf = (who, slot) => hash(String(who || '').toLowerCase() + '|' + slot);
const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

/** Every operation waits for the one before: a late save can never bring back a draft that was deleted or wiped. */
let queue = Promise.resolve();
function inTurn(fn, fallback) {
  const p = queue.then(() => can() ? fn() : fallback).catch(e => { console.warn('bill draft', e?.name || e?.message || e); return fallback; });
  queue = p;
  return p;
}
async function open(r, k, who, now) {
  if (!r || r.v !== 1 || !k || r.w !== who || !(now - r.at < TTL) || r.at > now + 60000) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv, additionalData: enc(who) }, k, r.ct);
    return { ...JSON.parse(new TextDecoder().decode(pt)), at: r.at };
  } catch { return null; }
}

/** data = plain JSON (it must carry its own `slot`). Returns true when it is on the device. */
export function saveDraft(who, slot, data) {
  const json = JSON.stringify({ ...data, slot });   // a snapshot: later typing belongs to the next save
  return inTurn(async () => {
    const [w, n] = await Promise.all([whoOf(who), nameOf(who, slot)]);
    let k = await tx('readonly', s => s.get(KEY));
    if (!k) { k = await newKey(); const made = k; await tx('readwrite', s => s.put(made, KEY)); }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(w) }, k, enc(json));
    await tx('readwrite', s => s.put({ v: 1, w, at: Date.now(), iv, ct }, n));
    return true;
  }, false);
}
export function loadDraft(who, slot) {
  return inTurn(async () => {
    const [w, n] = await Promise.all([whoOf(who), nameOf(who, slot)]);
    const r = await tx('readonly', s => s.get(n));
    if (!r) return null;
    return open(r, await tx('readonly', s => s.get(KEY)), w, Date.now());
  }, null);
}
/** All drafts of this account, newest first. Expired drafts and drafts of other accounts are removed on the way. */
export function listDrafts(who) {
  return inTurn(async () => {
    const w = await whoOf(who), now = Date.now();
    const keys = await tx('readonly', s => s.getAllKeys()), k = await tx('readonly', s => s.get(KEY)), out = [];
    for (const n of keys) {
      if (n === KEY) continue;
      const d = await open(await tx('readonly', s => s.get(n)), k, w, now);
      if (d) out.push(d); else await tx('readwrite', s => s.delete(n));
    }
    return out.sort((a, b) => b.at - a.at);
  }, []);
}
export function dropDraft(who, slot) {
  return inTurn(async () => { const n = await nameOf(who, slot); await tx('readwrite', s => s.delete(n)); return true; }, false);
}
/** Sign-out, another account, or access removed: the drafts and their key are gone. */
export function clearDrafts() {
  return inTurn(async () => { await tx('readwrite', s => s.clear()); return true; }, false);
}
