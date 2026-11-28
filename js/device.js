// Device password (v3.3): sign in with Google once per device, then unlock with a password or 6-digit PIN.
//
// The backend gives this device a session { sid, key } (key = 256-bit secret; the server keeps only its SHA-256).
// Here the key is encrypted with a key made from the password: PBKDF2-SHA-256 (250 000 rounds, random salt) -> AES-CTR.
// AES-CTR has no check value, so a wrong password gives a wrong key WITHOUT this device noticing: only the server can
// tell, and it counts wrong attempts (5 = session deleted). A copied blob therefore cannot be guessed offline.
// localStorage keeps only { sid, salt, iv, ct } plus the email and device name for the unlock screen.
// The password is never stored or sent.
//
// v4.8 "stay unlocked": after the SERVER has accepted the key (or just created it), the key is also kept in IndexedDB,
// encrypted with AES-GCM under a NON-EXTRACTABLE WebCrypto key that is stored next to it (a CryptoKey object, its raw
// bytes can never be read by any script). Reloads, app updates and switching apps reopen the device without the password
// for the chosen time (1 / 7 / 30 days, default 30, or until "Lock"). "Lock", the optional 15-minute auto-lock, a wrong
// key, signing out and an ended session delete that record, so the next start needs the password again (checked by the
// server, which still counts wrong attempts). The password blob in localStorage is unchanged.

const KEY = 'by_dev', SKIP = 'by_dev_skip', OLD = 'by_dev_old';
const ROUNDS = 250000;
export const LOCK_MS = 15 * 60 * 1000;
const STAY = 'by_dev_stay', IDLE = 'by_dev_idle', DAY = 86400000;
export const STAY_CHOICES = [1, 7, 30, 0];   // days; 0 = until "Lock"
const UDB = 'bimeyar-unlock', UST = 'k', UREC = 'cur';

let cred = null;          // { sid, key } while unlocked
let lastUse = Date.now(), onLock = null;

const b64u = a => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => { const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };

function read() {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) || 'null');
    return b && b.v === 1 && b.sid && b.ct ? b : null;
  } catch { return null; }
}
/** The stored blob (no secret in it), or null when there is none or it is past its 30 days. */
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
  touch();
}

/** Decrypts with the password. Always "works": whether it was right is only known when the server answers. */
export async function open(pin) {
  const b = read(); if (!b) return null;
  const k = await aesKey(pin, unb64u(b.salt), b.it || ROUNDS);
  const pt = await crypto.subtle.decrypt({ name: 'AES-CTR', counter: unb64u(b.iv), length: 64 }, k, unb64u(b.ct));
  cred = { sid: b.sid, key: b64u(pt) };
  touch();
  return cred;
}

/** Lock: forget the key in memory and the "stay unlocked" record (wrong password, "Lock", auto-lock). The blob stays.
 *  keepStay = true only forgets the memory copy (e.g. no network at start), so the next start still opens by itself. */
export function lock(keepStay = false) { cred = null; return keepStay ? Promise.resolve() : clearStay(); }
/** Remove everything from this device (sign out, 5 wrong passwords, session ended on the server). */
export function forget() { cred = null; clearStay(); try { localStorage.removeItem(KEY); } catch { } }

/* ---------- v4.8: stay unlocked ---------- */
const getLS = k => { try { return localStorage.getItem(k); } catch { return null; } };
const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
/** Days this device stays unlocked after the password (default 30; 0 = until "Lock"). */
export function stayDays() { const v = getLS(STAY); return v !== null && STAY_CHOICES.includes(+v) ? +v : 30; }
export function setStayDays(n) { if (STAY_CHOICES.includes(+n)) setLS(STAY, String(+n)); }
/** Optional auto-lock after 15 minutes without use (default off). */
export const idleLock = () => getLS(IDLE) === '1';
export function setIdleLock(on) { setLS(IDLE, on ? '1' : '0'); if (on) touch(); }

function udb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(UDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(UST);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function udo(mode, fn) {
  const db = await udb();
  try {
    return await new Promise((res, rej) => {
      const tx = db.transaction(UST, mode), q = fn(tx.objectStore(UST));
      tx.oncomplete = () => res(q && q.result); tx.onerror = tx.onabort = () => rej(tx.error);
    });
  } finally { db.close(); }
}
const getStay = () => udo('readonly', st => st.get(UREC));
function clearStay() { try { return udo('readwrite', st => st.delete(UREC)).catch(() => { }); } catch { return Promise.resolve(); } }
const stayValid = r => !!r && (stayDays() === 0 || Date.now() - r.at < stayDays() * DAY) && r.at <= Date.now();

/** Keeps the key that the server accepted (encrypted, non-extractable key). A still-valid record of the same session stays as it is. */
export async function remember() {
  const c = cred, b = read();
  if (!c || !b || b.sid !== c.sid || typeof indexedDB === 'undefined') return false;
  try {
    const old = await getStay();
    if (old && old.sid === c.sid && stayValid(old)) return true;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, unb64u(c.key));
    if (cred !== c) return false;   // locked meanwhile
    await udo('readwrite', st => st.put({ v: 1, sid: c.sid, k, iv, ct, at: Date.now() }, UREC));
    return true;
  } catch { return false; }
}
/** Start of the app: reopens the device without the password while the record is valid. */
export async function restore() {
  const b = info();
  if (!b || typeof indexedDB === 'undefined') return false;
  try {
    const r = await getStay();
    if (!r || r.v !== 1 || r.sid !== b.sid || !stayValid(r)) { if (r) await clearStay(); return false; }
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv }, r.k, r.ct);
    cred = { sid: b.sid, key: b64u(pt) };
    touch();
    return true;
  } catch { await clearStay(); return false; }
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
export function touch() { lastUse = Date.now(); }
function check() {
  if (cred && idleLock() && Date.now() - lastUse >= LOCK_MS) { lock(); onLock?.(); }
}
/** `fn` runs when the device locks itself. */
export function watchIdle(fn) {
  onLock = fn;
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, () => { check(); touch(); }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', check);   // back from the background after 15 min
  addEventListener('pageshow', check);
  setInterval(check, 20000);
}
