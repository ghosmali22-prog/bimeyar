// v4.10 appearance: profile photos in "_app/avatars", per-user display settings, vehicle colour/type, the pure
// helpers in js/appearance.js. Fake Drive, fake data only. Run: node tests/appearance.test.mjs
import { loadBackend, FOLDER } from './fake-drive.mjs';
import * as A from '../js/appearance.js';

let pass = 0, fail = 0;
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : fail++; if (!ok) console.log('FAIL', msg, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); };
const code = fn => { try { fn(); return 'ok'; } catch (e) { return e.code || e.message; } };

const { B, Drive, props, root } = loadBackend('ACTIONS, PREF_LISTS, prefsClean, avatarIndex');
const ed = { email: 'ed@example.com' }, vw = { email: 'view@example.com' };
const c1 = B.ACTIONS.saveCustomer.run({ customer: { name: 'บริษัท ทดสอบ จำกัด' } }, ed);
const c2 = B.ACTIONS.saveCustomer.run({ customer: { name: 'นาย ทดสอบ ระบบ' } }, ed);
const filesOf = parent => Object.values(Drive.files).filter(f => (f.parents || []).includes(parent));
const custCount = () => B.ACTIONS.list.run({}, ed, 'editor').customers.length;
const before = custCount();
const childrenBefore = filesOf(c1.id).length;

/* 1. read paths create nothing */
eq(B.ACTIONS.avatarList.run({}, vw), {}, 'no photos yet: empty list');
eq(Object.values(Drive.files).some(f => f.name === '_app'), false, 'listing does not create "_app"');

/* 2. set a photo: only in root/_app/avatars, never in the customer folder */
const img = Buffer.from('fake-jpeg-bytes').toString('base64');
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
B.ACTIONS.avatarSet.run({ customerId: c1.id, data: img, mime: 'image/png' }, ed);
const mine = filesOf(av.id).filter(f => f.appProperties.cid === c1.id);
eq([mine.length, mine.filter(f => f.trashed).length, mine.find(f => !f.trashed).name], [2, 1, c1.id + '.png'], 'replace: old one trashed, new one kept');
B.ACTIONS.avatarRemove.run({ customerId: c1.id }, ed);
eq([filesOf(av.id).filter(f => f.appProperties.cid === c1.id && !f.trashed).length, filesOf(av.id).length], [0, 2], 'remove: moved to the trash, nothing deleted');
eq(B.ACTIONS.avatarList.run({}, vw), {}, 'removed photo no longer listed');

/* 4. security */
eq(B.ACTIONS.avatarSet.need, 'editor', 'setting a photo needs editor');
eq(B.ACTIONS.avatarRemove.need, 'editor', 'removing a photo needs editor');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: app.id, data: img }, ed)), 'not_found', 'the "_app" folder is not a customer');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: av.id, data: img }, ed)), 'not_found', 'the "avatars" folder is not a customer');
eq(code(() => B.ACTIONS.saveCustomer.run({ customer: { id: app.id, name: 'x' } }, ed)), 'not_found', 'saveCustomer refuses "_app"');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: c1.id, data: Buffer.alloc(400 * 1024).toString('base64') }, ed)), 'too_big', 'photo over 300 KB refused');
eq(code(() => B.ACTIONS.avatarSet.run({ customerId: c1.id, data: '' }, ed)), 'bad_request', 'empty photo refused');
const photoId = filesOf(av.id)[0].id;
eq(code(() => B.ACTIONS.getFile.run({ id: photoId }, vw)), 'not_found', 'customer file tools cannot open photo files');

/* 5. display settings per person */
eq(B.ACTIONS.prefsGet.run({}, vw), { preset: 'violet', accent: '', card: 'glass', fs: 'm', density: 'comfortable' }, 'defaults');
eq(B.ACTIONS.prefsSave.run({ prefs: { preset: 'rich', accent: 'gold', card: 'solid', fs: 'xl', density: 'compact', evil: '<script>' } }, vw),
  { preset: 'rich', accent: 'gold', card: 'solid', fs: 'xl', density: 'compact' }, 'saved, unknown keys dropped');
eq(B.ACTIONS.prefsSave.run({ prefs: { preset: 'x', fs: '<b>' } }, ed), { preset: 'violet', accent: '', card: 'glass', fs: 'm', density: 'comfortable' }, 'invalid values -> defaults');
eq(B.ACTIONS.prefsGet.run({}, vw).preset, 'rich', 'each person has their own settings');
eq(Object.keys(props).filter(k => k.startsWith('PREFS_')).some(k => k.includes('example')), false, 'the email is not in the property name');

/* 6. vehicle fields vtype / vcolor are stored (merged) */
const v = B.ACTIONS.saveVehicle.run({ vehicle: { customerId: c2.id, plate: '99-0091', model: 'Demo', vtype: 'pickup', vcolor: '3' } }, ed);
const vf = Drive.files[v.id];
const vd = JSON.parse(vf.description || '{}');
eq([vd.vtype, vd.vcolor, vd.plate], ['pickup', '3', '99-0091'], 'vtype and vcolor saved in the vehicle JSON');

/* 7. frontend helpers (pure) */
eq(A.PREF_LISTS, B.PREF_LISTS, 'frontend and backend lists match');
eq(A.cleanPrefs({ preset: 'rich', fs: 'huge' }), { preset: 'rich', accent: '', card: 'glass', fs: 'm', density: 'comfortable' }, 'cleanPrefs = backend prefsClean');
eq(A.resolve({ preset: 'violet' }).accent, null, 'default violet: no recolouring at all');
eq([A.resolve({ preset: 'rich' }).ah, A.resolve({ preset: 'rich' }).nh], [42, 158], 'RICH = gold accent + green neutrals');
eq(A.resolve({ preset: 'rich', accent: 'blue' }).ah, 218, 'an accent choice overrides the preset accent');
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
