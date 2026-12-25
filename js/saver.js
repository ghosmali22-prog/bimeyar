// v6.1 saves that run in the background. A save is "done" only after the server confirmed it; a failed save keeps
// everything the user typed and can be sent again. Saves of the same record run one after the other.
let N = 0;
/** One id per new file / customer: sent again after a lost answer, the server returns the saved one, never a second one. */
export const newUid = () => {
  const a = new Uint8Array(15); (globalThis.crypto || {}).getRandomValues?.(a);
  return 'u' + Date.now().toString(36) + [...a].map(b => (b % 36).toString(36)).join('');
};

export class Saver {
  /** change(job): draw the state of the saves */
  constructor(change = () => { }) { this.change = change; this.jobs = []; this.chain = new Map(); }
  /**
   * job = { key (same key = one after the other), run(job) → Promise(answer), start?(job), done?(answer, job), fail?(error, job) }
   * start runs again before every try (shows the new values), fail takes them off the screen again.
   */
  add(job) { Object.assign(job, { id: 'j' + (++N), tries: 0 }); this.jobs.push(job); this.go(job); return job; }
  go(job) {
    if (job.state === 'busy') return job.promise;
    job.state = 'busy'; job.err = null; job.tries++;
    job.start?.(job);
    const before = job.key ? this.chain.get(job.key) : null;
    const p = (async () => {
      if (before) await before.catch(() => { });
      try {
        const r = await job.run(job);
        job.result = r; job.state = 'done';
        this.jobs = this.jobs.filter(j => j !== job);
        try { await job.done?.(r, job); } catch (e) { console.error(e); }   // the data is saved; only the screen failed
        return r;
      } catch (e) {
        job.state = 'err'; job.err = e;
        job.fail?.(e, job);
        throw e;
      } finally { this.change(job); }
    })();
    p.catch(() => { });
    job.promise = p;
    if (job.key) this.chain.set(job.key, p);
    this.change(job);
    return p;
  }
  get(id) { return this.jobs.find(j => j.id === id); }
  drop(job) { this.jobs = this.jobs.filter(j => j !== job); this.change(job); }
  /** Something is not (yet) on the server */
  open() { return this.jobs.length > 0; }
}

/** At most n running at the same time, for all uploads together */
export function limiter(n) {
  let on = 0; const wait = [];
  const next = () => { if (on < n && wait.length) { on++; wait.shift()(); } };
  return async fn => {
    await new Promise(r => { wait.push(r); next(); });
    try { return await fn(); } finally { on--; next(); }
  };
}
