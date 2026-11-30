// v4.8 "stay unlocked": js/device.js with real WebCrypto, a fake localStorage and a small fake IndexedDB.
// A "reload" = importing a fresh copy of the module (memory empty), while localStorage + IndexedDB stay.
// Run: node tests/device-stay.test.mjs
let pass = 0, fail = 0;
function eq(a, b, msg) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  ok ? pass++ : fail++;
  if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b));
}

/* ---- fake browser ---- */
const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
const stores = new Map();   // db name -> Map(key -> value); values kept as they are (CryptoKey objects stay non-extractable)
function req(fn) { const r = {}; queueMicrotask(() => { try { r.result = fn(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; }
globalThis.indexedDB = {
  open(name) {
    const r = {};
    queueMicrotask(() => {
      const fresh = !stores.has(name); if (fresh) stores.set(name, new Map());
      const data = stores.get(name);
      const db = {
        createObjectStore() { }, close() { },
        transaction() {
          const tx = {};
          const store = {
            get: k => req(() => data.get(k)),
            put: (v, k) => req(() => { data.set(k, v); }),
            delete: k => req(() => { data.delete(k); }),
          };
          tx.objectStore = () => store;
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
      };
      r.result = db;
      if (fresh) r.onupgradeneeded?.();
      r.onsuccess?.();
    });
    return r;
  },
};
let now = Date.UTC(2026, 10, 28, 9, 0, 0);
const RealNow = Date.now; Date.now = () => now;
let n = 0;
const fresh = () => import(`../js/device.js?r=${++n}`);   // a reload of the page

const session = { sid: 'S'.repeat(22), key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'), expires: new Date(now + 30 * 86400000).toISOString() };
const rec = () => stores.get('bimeyar-unlock')?.get('cur');

/* 1. defaults */
let d = await fresh();
eq([d.stayDays(), d.idleLock()], [30, false], 'default: stay unlocked 30 days, 15-minute auto-lock off');

/* 2. a new device password: kept in IndexedDB, a reload opens without the password */
await d.seal(session, '123456', { email: 'ed@example.com', name: 'Test' });
eq(await d.remember(), true, 'remember after the server created the session');
eq(JSON.stringify([...ls.values()]).includes(session.key), false, 'the key is never in localStorage in clear');
const r0 = rec();
eq([r0.sid, r0.k.extractable, r0.k.algorithm.name, r0.k.usages.sort()], [session.sid, false, 'AES-GCM', ['decrypt', 'encrypt']], 'wrapping key is a non-extractable AES-GCM CryptoKey');
let exportErr = null; try { await crypto.subtle.exportKey('raw', r0.k); } catch (e) { exportErr = e.name; }
// Node 22 names the WebCrypto error "InvalidAccessException", browsers / newer Node "InvalidAccessError": both mean
// the key is not extractable (the export must still fail, and extractable is false above)
eq(['InvalidAccessError', 'InvalidAccessException'].includes(exportErr), true, 'the wrapping key cannot be exported');
eq(Buffer.from(r0.ct).toString('base64url').includes(session.key), false, 'the stored key is encrypted');

d = await fresh();
eq(d.unlocked(), false, 'after a reload the memory is empty');
eq(await d.restore(), true, 'restore: opens without the password');
eq(d.current(), { sid: session.sid, key: session.key }, 'the same session key as before');

/* 3. remember keeps the original unlock time (no endless extension by reloads) */
now += 10 * 86400000;
d = await fresh(); await d.restore(); await d.remember();
eq(rec().at, r0.at, 'reopening does not move the unlock time');
d.setExp(new Date(now + 30 * 86400000).toISOString());   // the server renewed the session on this use (sliding)

/* 4. the chosen time runs out: password again */
now += 21 * 86400000;   // day 31 after the unlock
d = await fresh();
eq(await d.restore(), false, 'after 30 days: the password is needed');
eq(rec(), undefined, 'the old record is deleted');
eq(d.has(), true, 'the password blob itself stays (only the password is needed, not Google)');

/* 5. password again, choice "1 day" and "until Lock" */
d = await fresh();
await d.open('123456'); await d.remember();
d.setStayDays(1);
now += 2 * 86400000;
d = await fresh();
eq(await d.restore(), false, '"1 day": closed after 2 days');
await d.open('123456'); await d.remember();
d.setStayDays(0);
now += 400 * 86400000;
d = await fresh();
eq(await d.restore(), false, 'blob past the server expiry: removed (the server session ended anyway)');
await new Promise(r => setTimeout(r, 5));
eq([d.has(), rec()], [false, undefined], 'expired blob and its record removed');

/* 6. setExp (sliding renewal) keeps the blob alive; "until Lock" */
now = Date.UTC(2026, 10, 28, 9, 0, 0);
d = await fresh();
await d.seal(session, '123456', { email: 'ed@example.com', name: 'Test' }); await d.remember();
d.setExp(new Date(now + 100 * 86400000).toISOString());
d.setExp(new Date(now + 5 * 86400000).toISOString());
eq(JSON.parse(ls.get('by_dev')).exp, new Date(now + 100 * 86400000).toISOString(), 'setExp only moves the local expiry forward');
now += 90 * 86400000;
d = await fresh();
eq(await d.restore(), true, '"until Lock" + renewed expiry: still open after 90 days');

/* 7. Lock / wrong key / sign out delete the record; "no network" keeps it */
await d.lock(true);
eq([d.unlocked(), !!rec()], [false, true], 'lock(true) (no network at start) keeps the record');
d = await fresh();
eq(await d.restore(), true, 'so the next start opens by itself');
await d.lock();
eq([d.unlocked(), rec()], [false, undefined], '"Lock" deletes the record');
d = await fresh();
eq(await d.restore(), false, 'after "Lock": the password is needed');
await d.open('wrong-pass');                 // the device cannot tell; the server answers bad_pin
eq(d.current().key === session.key, false, 'a wrong password gives a wrong key (no check value on the device)');
await d.lock();                             // what store-remote does on bad_pin (before remember can run)
eq(rec(), undefined, 'a wrong password is never remembered');
await d.open('123456'); await d.remember();
d.forget();
await new Promise(r => setTimeout(r, 5));
eq([d.has(), rec()], [false, undefined], 'sign out / session ended: blob and record removed');

/* 8. a record of another session is not used */
await d.seal({ ...session, sid: 'T'.repeat(22), expires: new Date(now + 30 * 86400000).toISOString() }, '123456', { email: 'ed@example.com', name: 'Test' });
stores.get('bimeyar-unlock').set('cur', { ...r0 });   // old record of session S
d = await fresh();
eq(await d.restore(), false, 'a record of another session is ignored');
await new Promise(r => setTimeout(r, 5));
eq(rec(), undefined, 'and deleted');

/* 9. review fixes: no new record without the password; tag; auto-lock across restarts; IndexedDB hang */
d = await fresh();
await d.seal({ ...session, expires: new Date(now + 30 * 86400000).toISOString() }, '123456', { email: 'ed@example.com', name: 'Test' });
await d.remember();
d.setStayDays(30);
eq(await d.remember(), false, 'a second remember() without a new password writes nothing');
now += 31 * 86400000; d.setExp(new Date(now + 30 * 86400000).toISOString());
d = await fresh();
eq(await d.restore(), false, 'stay time over');
eq(await d.remember(), false, 'an app that is still open cannot write a new record after the time is over');
await d.open('123456'); eq(await d.remember(), true, 'only a typed password starts a new period');
const tag = ls.get('by_dev_unl');
ls.delete('by_dev_unl');                              // "Lock" in another tab removes the tag first
d = await fresh();
eq(await d.restore(), false, 'tag removed (Lock elsewhere / delete did not finish): the record is not used');
await d.open('123456'); await d.remember();
eq(ls.get('by_dev_unl') !== tag && rec().n === ls.get('by_dev_unl'), true, 'a new tag for every new record');
ls.set('by_dev_unl', 'x'.repeat(22));
d = await fresh();
eq(await d.restore(), false, 'a tag that does not match the record: not used');
await d.open('123456'); await d.remember();
d.setIdleLock(true);
now += 16 * 60000;                                    // app closed for 16 minutes, auto-lock on
d = await fresh();
eq(await d.restore(), false, 'auto-lock on: 16 minutes closed = password (also after a restart)');
await d.open('123456'); await d.remember();
now += 5 * 60000;
d = await fresh();
eq(await d.restore(), true, 'auto-lock on: 5 minutes closed = still open');
d.setIdleLock(false);
const realOpen = indexedDB.open;
indexedDB.open = () => ({});                          // a browser whose IndexedDB never answers
d = await fresh();
const t0 = RealNow();
eq(await d.restore(), false, 'IndexedDB hangs: the start goes on (password screen) instead of waiting forever');
eq(RealNow() - t0 < 5000, true, 'within the 3-second limit');
indexedDB.open = realOpen;
eq(!!rec(), true, 'a slow IndexedDB does not delete the record');
d = await fresh();
eq(await d.restore(), true, 'next start with a working IndexedDB opens again');

/* 10. optional auto-lock setting */
d.setIdleLock(true); eq(d.idleLock(), true, 'auto-lock can be turned on');
d.setIdleLock(false); eq(d.idleLock(), false, 'and off');
d.setStayDays(5); eq(d.stayDays(), 30, 'an unknown choice is ignored (keeps 30)');

Date.now = RealNow;
console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} device-stay tests passed.`);
process.exit(fail ? 1 : 0);
