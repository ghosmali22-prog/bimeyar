// Tests only: the real store (js/store-remote.js, or the frozen v6.0.1 one) talks to the real backend/Code.gs on the fake Drive.
import { readFileSync } from 'node:fs';
import { loadBackend } from './fake-drive.mjs';
import { VFIELDS } from '../js/vehicles.js';
import { Revs } from '../js/live.js';

export const OLD_STORE = new URL('./fixtures/store-remote-v6.0.1.js', import.meta.url);
export const V611_STORE = new URL('./fixtures/store-remote-v6.1.1.js', import.meta.url);
/** STORE=v6.1.1: the same tests with the frozen client of v6.1.1 (tests/compat-v611.test.mjs) */
export const NEW_STORE = process.env.STORE === 'v6.1.1' ? V611_STORE : new URL('../js/store-remote.js', import.meta.url);

/** One backend; people are 'owner', 'editor', 'staff', 'viewer' (their "token" is their name). */
export function lab() {
  const x = loadBackend('ACTIONS, CHANGES, NO_NEWS, changed, doPost, liveReset, staffHide, testAuth: f => { verify = f; json = x => x; }');
  x.props.ACL = JSON.stringify({ 'editor@example.com': 'editor', 'staff@example.com': 'staff', 'viewer@example.com': 'viewer' });
  x.B.testAuth(token => { if (!token) throw new Error('no token'); return { email: token + '@example.com', name: token }; });
  x.log = [];                                    // every request: [person, action]
  x.net = { fail: null, drop: null };            // fail: never reaches the server; drop: saved, but the answer is lost
  x.post = body => { x.log.push([body.token, body.action]); return JSON.parse(JSON.stringify(x.B.doPost({ postData: { contents: JSON.stringify(body) } }))); };
  /** A store as this person has it on the phone / computer */
  x.store = (person, file = NEW_STORE, vfields = VFIELDS) => {
    const src = readFileSync(file, 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
    class XHR {
      open() { } setRequestHeader() { }
      send(text) {
        const body = JSON.parse(text);
        queueMicrotask(() => {
          if (x.net.fail === body.action) return this.onerror();
          const r = x.post(body);
          if (x.net.drop === body.action) return this.onerror();
          this.status = 200; this.responseText = JSON.stringify(r); this.onload();
        });
      }
    }
    class Reader { readAsDataURL(b) { b.arrayBuffer().then(a => { this.result = 'data:x;base64,' + Buffer.from(a).toString('base64'); this.onload(); }); } }
    const device = { has: () => false, current: () => null, touch() { } };
    const S = new Function('API_URL', 'MAX_UPLOAD_MB', 'getToken', 'drop', 'peekToken', 'device', 'VFIELDS', 'withConsent', 'Revs', 'XMLHttpRequest', 'FileReader', 'navigator',
      `${src}\nreturn ApiStore;`)('x', 25, async () => person, () => { }, () => person, device, vfields, f => f({}), Revs, XHR, Reader, { onLine: true });
    return new S();
  };
  return x;
}
export const file = (text = 'TEST', type = 'application/pdf') => new Blob([text], { type });
