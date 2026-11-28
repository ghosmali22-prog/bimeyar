// Device password (v3.3): sign in with Google once per device, then unlock with a password or 6-digit PIN.
//
// The backend gives this device a session { sid, key } (key = 256-bit secret; the server keeps only its SHA-256).
// Here the key is encrypted with a key made from the password: PBKDF2-SHA-256 (250 000 rounds, random salt) -> AES-CTR.
// AES-CTR has no check value, so a wrong password gives a wrong key WITHOUT this device noticing: only the server can
// tell, and it counts wrong attempts (5 = session deleted). A copied password blob therefore cannot be guessed offline.
// localStorage keeps only { sid, salt, iv, ct } plus the email and device name for the unlock screen.
// The password is never stored or sent.
//
// v4.8 "stay unlocked" (owner's decision): right after the password was typed (or a new session was made) AND the
// SERVER accepted the key, the key is also kept in IndexedDB, encrypted with AES-GCM under a NON-EXTRACTABLE WebCrypto
// key stored next to it. Reloads, app updates and switching apps reopen the device without the password for the chosen
// time (1 / 7 / 30 days, default 30, or until "Lock"; the server still ends a session 30 days after its last use and
// 180 days after the Google sign-in). A random tag in localStorage (`by_dev_unl`) must match the record: "Lock", the
// optional 15-minute auto-lock (also across restarts), a wrong key, signing out and an ended session remove the tag at
// once (every open tab locks too) and then the record. Honest limits: while it is unlocked, anyone holding this browser
// profile can open the app (like a mail app); "non-extractable" stops scripts from reading the key bytes, it does not
// protect a copied browser profile. "Lock" is local; removing the device in "My devices" ends it on the server.

const KEY = 'by_dev', SKIP = 'by_dev_skip', OLD = 'by_dev_old';
const ROUNDS = 250000;
export const LOCK_MS = 15 * 60 * 1000;
const STAY = 'by_dev_stay', IDLE = 'by_dev_idle', TAG = 'by_dev_unl', LAST = 'by_dev_last', DAY = 86400000;
export const STAY_CHOICES = [1, 7, 30, 0];   // days; 0 = until "Lock"
const UDB = 'bimeyar-unlock', UST = 'k', UREC = 'cur', IDB_MS = 3000;

let cred = null;          // { sid, key } while unlocked
let fresh = false;        // the password was just typed / the session just made: remember() may write a new record
let lastUse = Date.now(), lastSaved = 0, onLock = null;

const b64u = a => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => { const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };

function read() {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) || 'null');
    return b && b.v === 1 && b.sid && b.ct ? b : null;
  } catch { return null; }
}
/** The stored blob (no secret in it), or null when there is none or it is past its expiry (renewed by the server). */
export function info() {
  const b = read();
  if (b && b.exp && Date.parse(b.exp) <= Date.now()) { forget(); return null; }
  return b;
}
export const has = () => !!info();
export const current = () => cred;
export const unlocked = () => !!cred;

/** Password rule: at least 6 characters (a 6-digit PIN or a longer password). */
export const okPin = p => typeof p === 'string' && [...p].length >= 6 && [...p].length <= 128;

async function aesKey(pin, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-CTR', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypts the new session with the password, keeps the blob and unlocks this device. */
export async function seal(session, pin, meta) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(16));
  const k = await aesKey(pin, salt, ROUNDS);
  const ct = await crypto.subtle.encrypt({ name: 'AES-CTR', counter: iv, length: 64 }, k, unb64u(session.key));
  const blob = { v: 1, sid: session.sid, salt: b64u(salt), iv: b64u(iv), ct: b64u(ct), it: ROUNDS, exp: session.expires || '', email: meta.email || '', name: meta.name || '' };
  localStorage.setItem(KEY, JSON.stringify(blob));
  try { localStorage.removeItem(SKIP); localStorage.removeItem(OLD); } catch { }
  cred = { sid: session.sid, key: session.key };
  fresh = true;
  touch();
}

/** Decrypts with the password. Always "works": whether it was right is only known when the server answers. */
export async function open(pin) {
  const b = read(); if (!b) return null;
  const k = await aesKey(pin, unb64u(b.salt), b.it || ROUNDS);
  const pt = await crypto.subtle.decrypt({ name: 'AES-CTR', counter: unb64u(b.iv), length: 64 }, k, unb64u(b.ct));
  cred = { sid: b.sid, key: b64u(pt) };
  fresh = true;
  touch();
  return cred;
}

/** Lock: forget the key in memory and the "stay unlocked" record (wrong password, "Lock", auto-lock). The blob stays.
 *  keepStay = true only forgets the memory copy (e.g. no network at start), so the next start still opens by itself. */
export function lock(keepStay = false) { cred = null; fresh = false; return keepStay ? Promise.resolve() : clearStay(); }
/** Remove everything from this device (sign out, 5 wrong passwords, session ended on the server). */
export function forget() { cred = null; fresh = false; clearStay(); try { localStorage.removeItem(KEY); } catch { } }

/* ---------- v4.8: stay unlocked ---------- */
const getLS = k => { try { return localStorage.getItem(k); } catch { return null; } };
const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
/** Days this device stays unlocked after the password (default 30; 0 = until "Lock"). */
export function stayDays() { const v = getLS(STAY); return v !== null && STAY_CHOICES.includes(+v) ? +v : 30; }
export function setStayDays(n) { if (STAY_CHOICES.includes(+n)) setLS(STAY, String(+n)); }
/** Optional auto-lock after 15 minutes without use (default off). */
export const idleLock = () => getLS(IDLE) === '1';
export function setIdleLock(on) { setLS(IDLE, on ? '1' : '0'); if (on) { lastSaved = 0; touch(); } }

// IndexedDB with a time limit (some browsers never answer `open`): a hang must never block the start
const timed = p => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('idb-timeout')), IDB_MS))]);
function udb() {
  return timed(new Promise((res, rej) => {
    const r = indexedDB.open(UDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(UST);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('idb-blocked'));
  }));
}
async function udo(mode, fn) {
  const db = await udb();
  try {
    return await timed(new Promise((res, rej) => {
      const tx = db.transaction(UST, mode), q = fn(tx.objectStore(UST));
      tx.oncomplete = () => res(q && q.result); tx.onerror = tx.onabort = () => rej(tx.error);
    }));
  } finally { db.close(); }
}
const getStay = () => udo('readonly', st => st.get(UREC));
/** Removes the tag at once (the record can no longer be used and every tab locks), then the record itself. */
function clearStay() {
  try { localStorage.removeItem(TAG); } catch { }
  try { return udo('readwrite', st => st.delete(UREC)).catch(() => { }); } catch { return Promise.resolve(); }
}
/** The optional auto-lock time passed (also while the app was closed). */
const idleOver = () => idleLock() && Date.now() - (+getLS(LAST) || 0) >= LOCK_MS;
const stayValid = r => !!r && !!r.n && r.n === getLS(TAG) && r.at <= Date.now() && (stayDays() === 0 || Date.now() - r.at < stayDays() * DAY) && !idleOver();

/** Keeps the key that the server accepted (encrypted, non-extractable key). Writes a record ONLY right after the
 *  password was typed or the session was made (`fresh`), so an open app can never extend the time by itself. */
export async function remember() {
  const c = cred, b = read();
  if (!c || !fresh || !b || b.sid !== c.sid || typeof indexedDB === 'undefined') return false;
  fresh = false;
  try {
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, unb64u(c.key));
    const n = b64u(crypto.getRandomValues(new Uint8Array(16)));
    if (cred !== c) return false;   // locked meanwhile
    await udo('readwrite', st => st.put({ v: 1, sid: c.sid, k, iv, ct, at: Date.now(), n }, UREC));
    if (cred !== c) { clearStay(); return false; }
    setLS(TAG, n);
    return true;
  } catch { return false; }
}
/** Start of the app: reopens the device without the password while the record is valid. */
export async function restore() {
  if (typeof indexedDB === 'undefined') return false;
  const b = info();
  if (!b) { clearStay(); return false; }                          // no password blob: no record may stay behind
  if (!getLS(TAG) || idleOver()) { clearStay(); return false; }   // locked, or the auto-lock time passed while closed
  let r;
  try { r = await getStay(); } catch { return false; }            // IndexedDB slow / lost: keep it, ask the password now
  if (!r || r.v !== 1 || r.sid !== b.sid || !stayValid(r)) { if (r) await clearStay(); return false; }
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv }, r.k, r.ct);
    cred = { sid: b.sid, key: b64u(pt) };
    touch();
    return true;
  } catch (e) { if (e && e.name === 'OperationError') await clearStay(); return false; }
}
/** The server's new expiry (sliding renewal) for the local blob, so it is not dropped after the first 30 days. */
export function setExp(iso) {
  const b = read(); if (!b || !iso || !(Date.parse(iso) > Date.parse(b.exp || 0))) return;
  b.exp = iso; setLS(KEY, JSON.stringify(b));
}

/** "Forgot password": remove the blob but remember its session id, so the new session replaces it on the server. */
export function forgetForReset() { const b = read(); if (b) { try { localStorage.setItem(OLD, b.sid); } catch { } } forget(); }
export const oldSid = () => { try { return localStorage.getItem(OLD) || ''; } catch { return ''; } };

export const skipped = () => { try { return localStorage.getItem(SKIP) === '1'; } catch { return false; } };
export const skip = () => { try { localStorage.setItem(SKIP, '1'); } catch { } };

/** A name for this device, e.g. "iPhone · Safari (app)". The user can change it. */
export function guessName() {
  const u = navigator.userAgent || '';
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(u) ? 'Android'
    : /Windows/.test(u) ? 'Windows' : /Mac OS X/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'Device';
  const br = /Edg\//.test(u) ? 'Edge' : /SamsungBrowser/.test(u) ? 'Samsung' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /FxiOS|Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : '';
  const app = matchMedia?.('(display-mode: standalone)').matches || navigator.standalone ? ' (app)' : '';
  return (br ? `${os} · ${br}` : os) + app;
}

/* ---------- optional auto-lock after 15 minutes without use (v4.8: off unless turned on in Settings) ---------- */
export function touch() {
  lastUse = Date.now();
  if (lastUse - lastSaved > 30000) { lastSaved = lastUse; setLS(LAST, String(lastUse)); }   // the auto-lock also counts while closed
}
function check() {
  if (cred && idleLock() && Date.now() - lastUse >= LOCK_MS) { lock(); onLock?.(); }
}
/** `fn` runs when the device locks itself (auto-lock, or "Lock" / sign out in another tab). */
export function watchIdle(fn) {
  onLock = fn;
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, () => { check(); touch(); }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', check);   // back from the background after 15 min
  addEventListener('pageshow', check);
  addEventListener('storage', e => { if ((e.key === TAG || e.key === KEY || e.key === null) && !getLS(TAG) && cred) { cred = null; fresh = false; onLock?.(); } });
  setInterval(check, 20000);
}
