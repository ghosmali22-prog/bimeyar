// Personal backgrounds: fake Drive and synthetic image bytes only.
// Run: node tests/background.test.mjs
import { createHash } from 'node:crypto';
import { loadBackend, FOLDER } from './fake-drive.mjs';

let pass = 0, fail = 0;
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); };
const code = fn => { try { fn(); return 'ok'; } catch (e) { return e.code || e.message; } };
const { B, Drive, props, cache, root } = loadBackend('ACTIONS, BG_MAX, Utilities, DriveApp, LockService');
const ed = { email: 'ed@example.com' }, other = { email: 'other@example.com' }, viewer = { email: 'viewer@example.com' };
const hash = email => createHash('sha256').update('bimeyar-device:bg:' + email.toLowerCase()).digest('base64url').slice(0, 32);
const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]);
const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from([1])]);
const img = jpeg.toString('base64');
const all = () => Object.values(Drive.files);
const mine = email => all().filter(f => f.appProperties.bimeyar === 'bg' && f.appProperties.uh === hash(email));
const active = email => mine(email).filter(f => !f.trashed && f.appProperties.del !== '1');
const set = (user = ed, data = img) => B.ACTIONS.bgSet.run({ data }, user);
const get = (user = ed, req = {}) => B.ACTIONS.bgGet.run(req, user);
const remove = (user = ed, req = {}) => B.ACTIONS.bgRemove.run(req, user);
const count = () => B.ACTIONS.list.run({}, ed, 'editor').customers.length;

/* Reads/removal create nothing, even before a root is configured. */
const cold = loadBackend();
delete cold.props.ROOT_ID;
const coldBefore = JSON.stringify(cold.Drive.files);
eq(cold.B.ACTIONS.bgGet.run({}, viewer), {}, 'read without configured root');
eq(cold.B.ACTIONS.bgRemove.run({}, viewer), {}, 'viewer remove without configured root');
eq(JSON.stringify(cold.Drive.files), coldBefore, 'read/remove never create a root');
const beforeRead = JSON.stringify(Drive.files);
eq(get(viewer), {}, 'no background yet');
eq(remove(), {}, 'remove absent background');
eq(JSON.stringify(Drive.files), beforeRead, 'read/remove never create _app or backgrounds');
const customer = B.ACTIONS.saveCustomer.run({ customer: { name: 'Background test customer' } }, ed);
const customerBefore = JSON.stringify(Drive.files[customer.id]), countBefore = count();

/* Storage tags, privacy, MIME and per-person isolation. */
eq(B.BG_MAX, 1572864, 'background limit is 1.5 MB');
const r1 = set();
const app = all().find(f => f.appProperties.bimeyar === 'app');
const dir = all().find(f => f.appProperties.bimeyar === 'backgrounds');
eq([app.name, app.parents, dir.name, dir.parents], ['_app', [root], 'backgrounds', [app.id]], 'tagged root/_app/backgrounds chain');
const first = active(ed.email)[0];
eq([first.name, first.appProperties, first.parents], ['bg-' + hash(ed.email) + '.jpg', { bimeyar: 'bg', uh: hash(ed.email) }, [dir.id]], 'file has only background and hashed-user tags');
eq(JSON.stringify(first).includes(ed.email), false, 'email never stored in file metadata');
eq(get(), { v: r1.v, data: 'data:image/jpeg;base64,' + img }, 'reads uploaded bytes with createdTime');
eq(get({ email: ed.email.toUpperCase() }), get(), 'email hashing ignores case');
eq(get(viewer, { email: ed.email, uh: hash(ed.email) }), {}, 'request parameters cannot read another person');
const rOther = set(other, png.toString('base64'));
eq(get(other), { v: rOther.v, data: 'data:image/png;base64,' + png.toString('base64') }, 'other person sees their own PNG');
eq(get().v, r1.v, 'other person setting a background leaves mine intact');
Drive.files[first.id].mimeType = 'application/pdf';
eq(get().data, 'data:image/jpeg;base64,' + img, 'get MIME comes from bytes, not Drive metadata');

/* New file must be saved before trashing older files, and failed uploads preserve the current file. */
const originalCreate = Drive.Files.create, originalUpdate = Drive.Files.update;
const events = [];
Drive.Files.create = (...args) => { const f = originalCreate(...args); events.push(['create', f.id]); return f; };
Drive.Files.update = (res, id, ...args) => { if (res.appProperties?.del === '1') events.push(['trash', id]); return originalUpdate(res, id, ...args); };
const r2 = B.ACTIONS.bgSet.run({ data: webp.toString('base64'), mime: 'image/jpeg' }, ed);
const second = active(ed.email)[0];
eq(events.filter(e => [first.id, second.id].includes(e[1])), [['create', second.id], ['trash', first.id]], 'new saved before old is soft deleted; history is separate');
eq([mine(ed.email).length, first.appProperties.del === '1', second.name.endsWith('.webp')], [2, true, true], 'replace retains old file in trash and uses bytes for extension');
eq(get(), { v: r2.v, data: 'data:image/webp;base64,' + webp.toString('base64') }, 'WebP round trip');
Drive.Files.create = () => { throw new Error('upload failed'); };
eq(code(() => set()), 'upload failed', 'failed upload propagates');
eq([active(ed.email).map(f => f.id), get().v], [[second.id], r2.v], 'failed upload preserves existing background');
Drive.Files.create = originalCreate;
Drive.Files.update = originalUpdate;

/* Restored duplicate files: newest live one wins; remove trashes every owned file. */
Drive.Files.update({ appProperties: { del: null, delAt: null, delH: null } }, first.id);
eq(get().v, r2.v, 'newest non-trashed file wins after an older file is restored');
const totalBeforeRemove = all().length;
eq(remove(ed, { email: other.email, uh: hash(other.email) }), {}, 'remove returns empty result');
eq([mine(ed.email).every(f => f.appProperties.del === '1'), all().length], [true, totalBeforeRemove], 'remove trashes all own files without deleting anything');
eq(get(), {}, 'trashed backgrounds are not read');
eq(get(other).v, rOther.v, 'remove cannot target another person');

/* Authorization and separation from all customer tools. */
eq([B.ACTIONS.bgGet.need, B.ACTIONS.bgSet.need, B.ACTIONS.bgRemove.need], ['viewer', 'editor', 'viewer'], 'action roles');
set(viewer); // Uploaded while this person still had editor access.
const viewerPhoto = active(viewer.email)[0];
const othersBefore = JSON.stringify(all().filter(f => f.id !== viewerPhoto.id));
eq(B.ACTIONS.bgRemove.run({ email: other.email, uh: hash(other.email), id: active(other.email)[0].id }, viewer, 'viewer'), {}, 'viewer removes own background despite another identity in request');
eq(Drive.files[viewerPhoto.id].appProperties.del, '1', 'viewer own background moved to trash');
eq(JSON.stringify(all().filter(f => f.id !== viewerPhoto.id)), othersBefore, 'viewer removal never touches another person file or creates folders');
for (const folder of [app, dir]) {
  eq(code(() => B.ACTIONS.avatarSet.run({ customerId: folder.id, data: img }, ed)), 'not_found', folder.name + ' refused by avatarSet');
  eq(code(() => B.ACTIONS.saveCustomer.run({ customer: { id: folder.id, name: 'test' } }, ed)), 'not_found', folder.name + ' refused by saveCustomer');
  eq(code(() => B.ACTIONS.upload.run({ data: img, meta: { customerId: folder.id, name: 'test.jpg', type: 'other' } }, ed)), 'not_found', folder.name + ' refused by upload');
}
eq(code(() => B.ACTIONS.getFile.run({ id: active(other.email)[0].id }, viewer)), 'not_found', 'customer getFile cannot open a live background');
eq(count(), countBefore, 'background folders never change customer count');
eq(JSON.stringify(Drive.files[customer.id]), customerBefore, 'customer metadata unchanged');
eq(all().filter(f => f.parents?.includes(customer.id)).length, 0, 'no background stored inside a customer folder');

/* Validate sizes before and after decoding; never trust image labels. */
const originalDecode = B.Utilities.base64Decode;
let decodes = 0;
B.Utilities.base64Decode = data => { decodes++; return originalDecode(data); };
eq(code(() => set(ed, 'A'.repeat(Math.ceil(B.BG_MAX / 3) * 4 + 5))), 'too_big', 'oversized base64 refused');
eq(decodes, 0, 'oversized base64 refused BEFORE decoding');
const tooBig = Buffer.alloc(B.BG_MAX + 1); jpeg.copy(tooBig);
eq(code(() => set(ed, tooBig.toString('base64'))), 'too_big', 'decoded bytes over limit refused');
eq(decodes, 1, 'near-boundary base64 reaches decoded-byte size check');
B.Utilities.base64Decode = originalDecode;
eq(code(() => set(ed, '')), 'bad_request', 'empty input refused');
eq(code(() => set(ed, '====')), 'bad_request', 'empty decoded bytes refused');
let pdfError;
try { B.ACTIONS.bgSet.run({ data: Buffer.from('%PDF-1.4 fake').toString('base64'), mime: 'image/png' }, ed); } catch (e) { pdfError = e; }
eq([pdfError?.code, pdfError?.message], ['bad_request', 'Only JPEG, PNG or WebP photos'], 'PDF labelled as an image refused');
const boundaryUser = { email: 'boundary@example.com' }, boundary = Buffer.alloc(B.BG_MAX); jpeg.copy(boundary);
eq(code(() => set(boundaryUser, boundary.toString('base64'))), 'ok', 'exact size limit accepted');

/* Unreadable/oversized/invalid newest files return nothing, without falling back to stale files. */
const otherFile = active(other.email)[0], bytesBefore = Drive.blobs[otherFile.id];
Drive.blobs[otherFile.id] = tooBig;
eq(get(other), {}, 'oversized stored file hidden');
Drive.blobs[otherFile.id] = [...Buffer.from('%PDF fake')];
eq(get(other), {}, 'invalid stored image hidden');
Drive.blobs[otherFile.id] = bytesBefore;
const originalGetFile = B.DriveApp.getFileById;
B.DriveApp.getFileById = () => { throw new Error('unreadable'); };
eq(get(other), {}, 'unreadable background hidden');
B.DriveApp.getFileById = originalGetFile;

/* Rate limit applies per user and inside the write lock. */
const spam = { email: 'spam@example.com' };
for (let i = 0; i < 10; i++) eq(code(() => set(spam)), 'ok', 'allowed background write ' + (i + 1));
const filesAtLimit = JSON.stringify(Drive.files);
eq(code(() => set(spam)), 'busy', 'eleventh write within the hour refused');
eq(cache['bw_' + hash(spam.email)], '10', 'quota key contains only hashed identity');
eq(JSON.stringify(Drive.files), filesAtLimit, 'busy request leaves all files unchanged');
eq(code(() => set({ email: 'fresh@example.com' })), 'ok', 'one person cannot exhaust another quota');
delete cache['bw_' + hash(spam.email)]; // simulate cache TTL expiry
eq(code(() => set(spam)), 'ok', 'new hour allows another write');

/* Revoking access also trashes backgrounds; cleanup failure must not block revocation. */
props.ACL = JSON.stringify({ [other.email]: 'editor', [spam.email]: 'editor' });
B.ACTIONS.aclRemove.run({ email: other.email.toUpperCase() }, { email: 'owner@example.com' });
eq([mine(other.email).every(f => f.appProperties.del === '1'), JSON.parse(props.ACL)[other.email]], [true, undefined], 'aclRemove trashes removed person background and removes access');
Drive.Files.update = (res, ...args) => { if (res.appProperties?.del === '1') throw new Error('Drive unavailable'); return originalUpdate(res, ...args); };
eq(code(() => B.ACTIONS.aclRemove.run({ email: spam.email }, { email: 'owner@example.com' })), 'ok', 'background cleanup failure never blocks aclRemove');
eq(Object.hasOwn(JSON.parse(props.ACL), spam.email), false, 'access revoked despite cleanup failure');
Drive.Files.update = originalUpdate;

/* Duplicated storage folders always use the oldest, and writes never nest script locks. */
const dupApp = Drive.Files.create({ name: '_app', mimeType: FOLDER, parents: [root], appProperties: { bimeyar: 'app' } });
const dupDir = Drive.Files.create({ name: 'backgrounds', mimeType: FOLDER, parents: [app.id], appProperties: { bimeyar: 'backgrounds' } });
const originalLock = B.LockService.getScriptLock;
let locked = false;
B.LockService.getScriptLock = () => ({ waitLock() { if (locked) throw new Error('nested lock'); locked = true; }, releaseLock() { locked = false; } });
const dupUser = { email: 'duplicates@example.com' };
eq(code(() => set(dupUser)), 'ok', 'background write uses one lock');
eq(active(dupUser.email)[0].parents, [dir.id], 'oldest _app and backgrounds folders win');
eq(all().some(f => f.parents?.includes(dupApp.id) || f.parents?.includes(dupDir.id)), false, 'duplicate folders unused');
eq(code(() => remove(dupUser)), 'ok', 'background remove uses one lock');
B.LockService.getScriptLock = originalLock;
eq(count(), countBefore, 'customer count still unchanged');

/* Demo backgrounds are per instance and never persisted. */
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
globalThis.navigator ||= { language: 'en' };
const { LocalStore } = await import('../js/store-local.js');
const local = new LocalStore(), another = new LocalStore();
eq(await local.bgGet(), {}, 'demo starts empty');
const localSet = await local.bgSet(img);
eq(await local.bgGet(), { v: localSet.v, data: 'data:image/jpeg;base64,' + img }, 'demo background round trip');
eq(Number.isFinite(Date.parse(localSet.v)), true, 'demo version is an ISO date');
for (const [bytes, mime] of [[png, 'image/png'], [webp, 'image/webp']]) {
  const data = bytes.toString('base64'), saved = await local.bgSet(data);
  eq(await local.bgGet(), { v: saved.v, data: 'data:' + mime + ';base64,' + data }, 'demo background round trip: ' + mime);
}
eq(await another.bgGet(), {}, 'demo background belongs only to this instance');
eq(await local.bgRemove(), {}, 'demo removal returns empty result');
eq(await local.bgGet(), {}, 'demo removal clears memory');
eq(JSON.parse(mem.get('by_appearance_deleted')).length, 2, 'demo retains replaced backgrounds as soft-deleted data');

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} background tests passed.`);
process.exit(fail ? 1 : 0);
