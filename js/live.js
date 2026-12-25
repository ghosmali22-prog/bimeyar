// v6.1 live updates: a very light "did anything change?" question (backend action `sync`), only while the app is visible.
// Only one tab per browser asks; the others get the answer through a BroadcastChannel (same person and role only).
// No page access here except document visibility: what to do with the news is decided by js/app.js.

/** Time between two checks: 12 s while the app is used, slower when nobody touched it for a while. */
export const nextDelay = idle => idle < 5 * 60000 ? 12000 : idle < 15 * 60000 ? 30000 : 60000;

/** The last change number this app knows. Own saves count as known once their answer was put on the screen. */
export class Revs {
  constructor(n = 0) { this.reset(n); }
  reset(n) { this.n = +n || 0; this.seen = new Set(); }
  own(rev) {
    if (!(rev > this.n)) return;
    this.seen.add(rev);
    while (this.seen.delete(this.n + 1)) this.n++;   // a gap = somebody else's change: the next check brings it
  }
}

const LISTS = { customer: 'customers', vehicle: 'vehicles', file: 'files', invoice: 'invoices' };
/**
 * Puts changed records into the app's lists S (customers, vehicles, files, invoices). Records are merged by id, so a
 * record is never lost and never doubled. `hold(kind, record)` returns true when a save of that record is still running
 * (js/app.js then keeps the values being saved on top). Returns true when anything was applied.
 */
export function applyNews(S, news, hold = () => false) {
  let any = false;
  const put = (kind, rec) => {
    if (!rec?.id) return;
    any = true;
    if (hold(kind, rec)) return;
    const list = S[LISTS[kind]], i = list.findIndex(x => x.id === rec.id);
    if (i < 0) list.push(rec);
    else list[i] = { ...list[i], ...rec, ...(kind === 'vehicle' ? { folders: list[i].folders || rec.folders } : {}), ...(kind === 'file' ? { thumb: rec.thumb || list[i].thumb || '' } : {}) };
  };
  for (const c of news.customers || []) put('customer', c);
  for (const v of news.vehicles || []) put('vehicle', v);
  for (const f of news.files || []) put('file', f);
  for (const x of news.invoices || []) put('invoice', x);
  const gone = new Set(news.gone || []);
  if (gone.size) {
    any = true;
    S.customers = S.customers.filter(c => !gone.has(c.id));
    S.vehicles = S.vehicles.filter(v => !gone.has(v.id) && !gone.has(v.customerId));
    S.files = S.files.filter(f => !gone.has(f.id) && !gone.has(f.customerId) && !gone.has(f.vehicleId));
    S.invoices = S.invoices.filter(x => !gone.has(x.id) && !gone.has(x.customerId));
  }
  return any;
}

/** Other parts of the app (quotations, income, …) can listen to their own kind of change: onKind.set('quote', () => …) */
export const onKind = new Map();

/**
 * One tab asks for all tabs of this browser: a small lease in localStorage, renewed with every question. A closed or
 * hidden tab gives it back; a crashed one loses it after a while.
 */
export function lease(store, key, id, now, ttl) {
  let cur = null;
  try { cur = JSON.parse(store.getItem(key) || 'null'); } catch { }
  if (cur && cur.id !== id && now - cur.t < ttl && cur.t <= now) return false;
  try { store.setItem(key, JSON.stringify({ id, t: now })); } catch { }
  return true;
}

/**
 * x = { who(): '' or 'email|role' (nothing is asked while ''), rev(): number, ask(): Promise(news | null), news(n), error(e) → true = stop }
 * Returns { now(): ask at once, stop() }.
 */
export function startLive(x, env = globalThis) {
  const doc = env.document, id = Math.random().toString(36).slice(2);
  let last = 0, lastUse = Date.now(), asking = false, fails = 0, off = false, chan = null, chanWho = '';
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'pointermove']) env.addEventListener(ev, () => { lastUse = Date.now(); }, { passive: true, capture: true });
  const key = () => 'by_live:' + x.who();
  const free = () => { try { if (JSON.parse(env.localStorage.getItem(key()) || 'null')?.id === id) env.localStorage.removeItem(key()); } catch { } };
  const open = () => {
    const who = x.who();
    if (chanWho === who || !env.BroadcastChannel) return;
    chan?.close(); chan = null; chanWho = who;
    if (!who) return;
    chan = new env.BroadcastChannel('by-live:' + who);
    chan.onmessage = e => {
      const m = e.data; if (!m || x.who() !== who) return;
      last = Date.now(); fails = 0;
      if (m.news.rev === x.rev()) return;
      if (m.from <= x.rev() && m.news.rev > x.rev()) x.news(m.news); else if (m.news.rev !== x.rev()) ask();   // this tab knows less than the asking tab did
    };
  };
  async function ask() {
    if (asking || off || !x.who()) return;
    asking = true; last = Date.now();
    const from = x.rev();
    try {
      const news = await x.ask();
      if (news) { fails = 0; chan?.postMessage({ from, news }); if (news.rev !== from || news.role) x.news(news); }
    } catch (e) { fails++; if (x.error(e)) off = true; }
    finally { asking = false; last = Date.now(); }
  }
  const tick = () => {
    if (off || doc.hidden || asking || !x.who()) return;
    open();
    const now = Date.now(), wait = nextDelay(now - lastUse) * Math.min(1 + fails, 5);
    if (now - last < wait) return;
    if (lease(env.localStorage, key(), id, now, 75000 * Math.min(1 + fails, 5))) ask();
  };
  const timer = env.setInterval(tick, 1000);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) free(); else { lastUse = Date.now(); setTimeout(tick, 50); } });
  env.addEventListener('pagehide', free);
  return { now: ask, stop() { off = true; free(); env.clearInterval(timer); chan?.close(); }, on() { off = false; fails = 0; } };
}
