// v4.10 appearance: profile photos in "_app/avatars", per-user display settings, vehicle colour/type, the pure
// helpers in js/appearance.js. Fake Drive, fake data only. Run: node tests/appearance.test.mjs
import { loadBackend, FOLDER } from './fake-drive.mjs';
import * as A from '../js/appearance.js';

let pass = 0, fail = 0;
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); };
const code = fn => { try { fn(); return 'ok'; } catch (e) { return e.code || e.message; } };

const { B, Drive, props, root, cache } = loadBackend('ACTIONS, PREF_LISTS, PREF_NUMS, prefsClean, prefsKey, avatarIndex');
const ed = { email: 'ed@example.com' }, vw = { email: 'view@example.com' };
const c1 = B.ACTIONS.saveCustomer.run({ customer: { name: 'บริษัท ทดสอบ จำกัด' } }, ed);
const c2 = B.ACTIONS.saveCustomer.run({ customer: { name: 'นาย ทดสอบ ระบบ' } }, ed);
const filesOf = parent => Object.values(Drive.files).filter(f => (f.parents || []).includes(parent));
const custCount = () => B.ACTIONS.list.run({}, ed, 'editor').customers.length;
const before = custCount();
const childrenBefore = filesOf(c1.id).length;

/* 1. read paths create nothing */
eq(B.ACTIONS.avatarList.run({}, vw), {}, 'no photos yet: empty list');
eq(Object.values(Drive.files).filter(f => f.name === '_app').length, 1, 'customer history creates one shared _app folder; listing does not duplicate it');

/* 2. set a photo: only in root/_app/avatars, never in the customer folder */
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.from('fake-jpeg-body')]);   // JPEG signature + fake body
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from('fake-png-body')]);
const img = jpeg.toString('base64');
const r1 = B.ACTIONS.avatarSet.run({ customerId: c1.id, data: img, mime: 'image/jpeg' }, ed);
const app = Object.values(Drive.files).find(f => f.name === '_app');
const av = Object.values(Drive.files).find(f => f.name === 'avatars');
eq([app.parents, app.appProperties.bimeyar, av.parents, av.appProperties.bimeyar], [[root], 'app', [app.id], 'avatars'], 'root -> _app -> avatars, tagged');
const photo = filesOf(av.id)[0];
eq([photo.name, photo.appProperties.bimeyar, photo.appProperties.cid], [c1.id + '.jpg', 'avatar', c1.id], 'photo file tagged with the customer id');
eq(filesOf(c1.id).length, childrenBefore, 'nothing added inside the customer folder');
eq(custCount(), before, '"_app" is never listed as a customer');
eq(Object.keys(B.ACTIONS.avatarList.run({}, vw)), [c1.id], 'avatarList: the customer with a photo');
const got = B.ACTIONS.avatarGet.run({ cids: [c1.id, c2.id, 'nope'] }, vw);
eq([Object.keys(got), got[c1.id].data.startsWith('data:image/jpeg;base64,')], [[c1.id], true], 'avatarGet: data URL only for existing photos');

/* 3. replace = old photo to the trash (never deleted); remove = trash */
B.ACTIONS.avatarSet.run({ customerId: c1.id, data: png.toString('base64'), mime: 'image/jpeg' }, ed);   // the bytes decide the type
const mine = filesOf(av.id).filter(f => f.appProperties.cid === c1.id);
eq([mine.length, mine.filter(f => f.appProperties.del === '1').length, mine.find(f => !f.trashed && f.appProperties.del !== '1').name], [2, 1, c1.id + '.png'], 'replace: old one trashed, new one kept');
B.ACTIONS.avatarRemove.run({ customerId: c1.id }, ed);
eq([filesOf(av.id).filter(f => f.appProperties.cid === c1.id && !f.trashed && f.appProperties.del !== '1').length, filesOf(av.id).length], [0, 2], 'remove: moved to the trash, nothing deleted');
eq(B.ACTIONS.avatarList.run({}, vw), {}, 'removed photo no longer listed');

/* 4. security */
eq(B.ACTIONS.avatarSet.need, 'editor', 'setting a photo needs editor');
eq(B.ACTIONS.avatarRemove.need, 'editor', 'removing a photo needs editor');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: app.id, data: img }, ed)), 'not_found', 'the "_app" folder is not a customer');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: av.id, data: img }, ed)), 'not_found', 'the "avatars" folder is not a customer');
eq(code(() => B.ACTIONS.saveCustomer.run({ customer: { id: app.id, name: 'x' } }, ed)), 'not_found', 'saveCustomer refuses "_app"');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: c1.id, data: Buffer.concat([jpeg, Buffer.alloc(70 * 1024)]).toString('base64') }, ed)), 'too_big', 'photo over 64 KB refused (before decoding)');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: c1.id, data: Buffer.from('%PDF-1.4 not an image').toString('base64'), mime: 'image/jpeg' }, ed)), 'bad_request', 'a non-image (PDF) labelled as JPEG is refused');
const untagged = Drive.Files.create({ name: 'loose folder', mimeType: FOLDER, parents: [root] }).id;
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: untagged, data: img }, ed)), 'not_found', 'an untagged folder in the root is not a customer');
eq(code(() => B.ACTIONS.deleteCustomer.run({ id: untagged }, ed)), 'not_found', 'deleteCustomer refuses an untagged folder in the root');
eq(code(() => B.ACTIONS.upload.run({ data: img, meta: { customerId: untagged, name: 'x.jpg', type: 'other' } }, ed)), 'not_found', 'upload refuses an untagged folder in the root');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: c1.id, data: '' }, ed)), 'bad_request', 'empty photo refused');
const photoId = filesOf(av.id)[0].id;
eq(code(() => B.ACTIONS.getFile.run({ id: photoId }, vw)), 'deleted', 'customer file tools cannot open deleted photo files');

/* 4b. review fixes: photos of deleted customers, odd ids, one bad file, long email */
const c3 = B.ACTIONS.saveCustomer.run({ customer: { name: 'ลูกค้า ทดสอบ สาม' } }, ed);
B.ACTIONS.avatarSet.run({ customerId: c3.id, data: img }, { email: 'x'.repeat(150) + '@example.com' });
const p3 = filesOf(av.id).find(f => f.appProperties.cid === c3.id && !f.trashed && f.appProperties.del !== '1');
eq(p3.appProperties.by.length <= 100, true, 'a long email is shortened (Drive property limit)');
eq(Object.keys(B.ACTIONS.avatarList.run({}, vw)), [c3.id], 'photo listed while the customer exists');
B.ACTIONS.deleteCustomer.run({ id: c3.id }, ed);
eq([Drive.files[p3.id].trashed, Drive.files[p3.id].appProperties.del], [undefined, undefined], 'customer deletion leaves the photo intact');
eq(B.ACTIONS.avatarList.run({}, vw), {}, 'no photo of a deleted customer is sent');
const c4 = B.ACTIONS.saveCustomer.run({ customer: { name: 'ลูกค้า ทดสอบ สี่' } }, ed);
B.ACTIONS.avatarSet.run({ customerId: c4.id, data: img }, ed);
Drive.Files.update({ trashed: true }, c4.id);   // customer trashed outside the app
eq(B.ACTIONS.avatarList.run({}, vw), {}, 'customer trashed elsewhere: photo hidden');
eq(code(() => B.ACTIONS.avatarRemove.run({ customerId: c4.id }, ed)), 'ok', 'the photo of a trashed customer can still be removed');
eq(filesOf(av.id).filter(f => f.appProperties.cid === c4.id && !f.trashed && f.appProperties.del !== '1').length, 0, 'and it went to the trash');
eq(B.ACTIONS.avatarGet.run({ cids: ['constructor', '__proto__', 'toString', 'x'] }, vw), {}, 'prototype keys / odd ids give nothing (no crash)');
eq(code(() => B.ACTIONS.avatarRemove.run({ customerId: '../x' }, ed)), 'bad_request', 'avatarRemove: invalid id refused');
const c5 = B.ACTIONS.saveCustomer.run({ customer: { name: 'ลูกค้า ทดสอบ ห้า' } }, ed);
const r5 = B.ACTIONS.avatarSet.run({ customerId: c5.id, data: img }, ed);
eq(Object.values(B.ACTIONS.avatarList.run({}, vw))[0].v, r5.v, 'the version from avatarSet = the version in avatarList');
eq(B.ACTIONS.avatarGet.run({ cids: Array(60).fill(c5.id) }, vw)[c5.id].data.startsWith('data:image/jpeg;base64,'), true, 'avatarGet still works with many ids (capped)');

/* 5. display settings per person */
const defaults = { preset: 'violet', accent: '', card: 'glass', fs: 'm', density: 'comfortable', theme: 'lime', scheme: 'dark', wall: '', gq: 'liquid', gtint: 'white', refr: 60, bezel: 32, ca: 30, blur: 5, tintA: 5, spec: 80, shadow: 55, thick: 85, corner: 36 };
eq(B.ACTIONS.prefsGet.run({}, vw), defaults, 'defaults');
eq(B.ACTIONS.prefsSave.run({ prefs: { preset: 'rich', accent: 'gold', card: 'solid', fs: 'xl', density: 'compact', evil: '<script>' } }, vw),
  { ...defaults, preset: 'rich', accent: 'gold', card: 'solid', fs: 'xl', density: 'compact' }, 'saved, unknown keys dropped');
eq(B.ACTIONS.prefsSave.run({ prefs: { preset: 'x', fs: '<b>' } }, ed), defaults, 'invalid values -> defaults');
eq(B.prefsClean({ blur: 999, bezel: -5, corner: '36.6', refr: 'abc', accent: 'lime', theme: 'gold', wall: 'photo', extra: 'ignored' }),
  { ...defaults, accent: 'lime', theme: 'gold', wall: 'photo', bezel: 6, blur: 40, corner: 37 }, 'numeric clamping, rounding, invalid defaults and new list values');
eq(B.prefsClean({ wall: 'unknown' }).wall, '', 'unknown wallpaper -> default');
eq(B.PREF_LISTS.wall, ['', 'neon', 'aurora', 'ocean', 'gold', 'white', 'graphite', 'photo', 'sky', 'meadow', 'moss-layers', 'moss-tiles', 'glow-forest'], 'wallpaper whitelist preserves defaults and appends built-in photos');
for (const [wall, expected] of [['moss-layers', 'moss-layers'], ['glow-forest', 'glow-forest'], ['moss', ''], ['../sky', '']]) {
  eq(B.prefsClean({ wall }).wall, expected, wall + ': backend wallpaper whitelist');
  eq(A.cleanPrefs({ wall }).wall, expected, wall + ': frontend wallpaper whitelist');
}
for (const value of [null, undefined, '', '   ', true, false, [], [1], {}, NaN, Infinity, -Infinity, '<b>']) {
  eq(B.prefsClean(Object.fromEntries(Object.keys(B.PREF_NUMS).map(k => [k, value]))), defaults, 'missing/nonfinite numeric values -> defaults: ' + String(value));
}
for (const [key, raw, expected] of [['blur', true, 5], ['bezel', [], 32], ['corner', '   ', 36], ['refr', false, 60]]) {
  const input = { [key]: raw };
  eq(B.prefsClean(input)[key], expected, key + ': invalid numeric type uses default');
  eq(A.cleanPrefs(input), B.prefsClean(input), key + ': frontend and backend reject the same invalid numeric value');
}
for (const [k, [min, max]] of Object.entries(B.PREF_NUMS)) {
  eq([B.prefsClean({ [k]: -999 })[k], B.prefsClean({ [k]: 999 })[k]], [min, max], k + ': clamps both bounds');
}
eq(B.prefsClean({ refr: '0', ca: 0 }).refr, 0, 'numeric zero is not replaced by a default');
eq(Object.keys(B.prefsClean({})), [...Object.keys(B.PREF_LISTS), ...Object.keys(B.PREF_NUMS)], 'list keys precede numeric keys');
const legacy = { email: 'legacy@example.com' }, legacyJson = JSON.stringify({ preset: 'ocean', fs: 'l' });
props[B.prefsKey(legacy.email)] = legacyJson;
eq(B.ACTIONS.prefsGet.run({}, legacy), { ...defaults, preset: 'ocean', fs: 'l' }, 'old stored settings read with new defaults');
eq(props[B.prefsKey(legacy.email)], legacyJson, 'reading old settings never rewrites them');
eq(B.ACTIONS.prefsGet.run({}, vw).preset, 'rich', 'each person has their own settings');
eq(Object.keys(props).filter(k => k.startsWith('PREFS_')).some(k => k.includes('example')), false, 'the email is not in the property name');
const before5 = JSON.stringify(props);
const cacheBefore5 = JSON.stringify(cache);
B.ACTIONS.prefsSave.run({ prefs: { preset: 'rich', accent: 'gold', card: 'solid', fs: 'xl', density: 'compact' } }, vw);
eq(JSON.stringify(props), before5, 'saving the same settings again writes nothing');
eq(JSON.stringify(cache), cacheBefore5, 'unchanged settings do not consume the write quota');
const sp = { email: 'spam@example.com' };
let busy = '';
for (let i = 0; i < 35 && !busy; i++) busy = code(() => B.ACTIONS.prefsSave.run({ prefs: { fs: i % 2 ? 'l' : 's' } }, sp)) === 'busy' ? 'busy' : '';
eq(busy, 'busy', 'at most 30 setting changes per hour per person');
const acl = JSON.parse(props.ACL || '{}'); acl['view@example.com'] = 'viewer'; props.ACL = JSON.stringify(acl);
const keysBefore = Object.keys(props).filter(k => k.startsWith('PREFS_')).length;
B.ACTIONS.aclRemove.run({ email: 'view@example.com' }, { email: 'owner@example.com' });
eq(Object.keys(props).filter(k => k.startsWith('PREFS_')).length, keysBefore - 1, 'removing a person also removes their display settings');

/* 6. vehicle fields vtype / vcolor are stored (merged) */
const v = B.ACTIONS.saveVehicle.run({ vehicle: { customerId: c2.id, plate: '99-0091', model: 'Demo', vtype: 'pickup', vcolor: '3' } }, ed);
const vf = Drive.files[v.id];
const vd = JSON.parse(vf.description || '{}');
eq([vd.vtype, vd.vcolor, vd.plate], ['pickup', '3', '99-0091'], 'vtype and vcolor saved in the vehicle JSON');
const v2 = B.ACTIONS.saveVehicle.run({ vehicle: { customerId: c2.id, plate: '99-0092', vtype: '<b>boat</b>', vcolor: '99' } }, ed);
const vd2 = JSON.parse(Drive.files[v2.id].description || '{}');
eq([vd2.vtype || '', vd2.vcolor || ''], ['', ''], 'unknown vtype / vcolor are refused by the server (automatic)');

/* 7. frontend helpers (pure) */
eq(A.PREF_LISTS, B.PREF_LISTS, 'frontend and backend lists match');
eq(A.PREF_NUMS, B.PREF_NUMS, 'frontend and backend numeric settings match');
eq(A.cleanPrefs({ preset: 'rich', fs: 'huge', blur: 99 }), B.prefsClean({ preset: 'rich', fs: 'huge', blur: 99 }), 'cleanPrefs = backend prefsClean');
eq(A.guessType({ model: 'Isuzu D-Max' }), 'pickup', 'D-Max -> pickup');
eq(A.guessType({ body: 'รถตู้' }), 'van', 'van');
eq(A.guessType({ model: 'Honda Click 125' }), 'moto', 'motorcycle');
eq(A.guessType({ model: 'Toyota Fortuner' }), 'suv', 'SUV');
eq(A.guessType({ model: 'Toyota Yaris' }), 'car', 'default car');
eq(A.guessType({ model: 'Isuzu D-Max', vtype: 'truck' }), 'truck', 'a chosen type wins');
const vs = [{ id: 'a', plate: '99-0001' }, { id: 'b', plate: '99-0002' }, { id: 'c', plate: '99-0003', vcolor: '0' }, { id: 'd', plate: '99-0004' }];
const cols = A.vehicleColors(vs);
eq(new Set(Object.values(cols)).size, 4, 'distinct colours per vehicle card of one customer');
eq(cols.c, 0, 'a chosen colour wins');
eq(A.vehicleColors(vs), cols, 'stable (same input, same colours)');

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} appearance tests passed.`);
process.exit(fail ? 1 : 0);
