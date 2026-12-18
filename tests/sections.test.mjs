// Run: node tests/sections.test.mjs (fake data, no network or dependencies).
import { readFileSync } from 'node:fs';
import { kindOf, nmKindOf, daysTo, stOfDays, motorOf, nonmotorOf, prbPeople, invKind, customersWith } from '../js/sections.js';

let fail = 0, pass = 0;
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.error('FAIL', msg, '\n   got     ', a, '\n   expected', b); } else pass++; };

for (const ptype of ['motor', 'nonmotor', 'prb']) eq(kindOf({ ptype, vslot: '2' }), ptype, `tag ${ptype} wins`);
for (const [vslot, expected] of [['1', 'motor'], ['2', 'nonmotor'], ['3', 'prb']]) eq(kindOf({ vslot }), expected, `vehicle slot ${vslot}`);
eq(kindOf({ cslot: 'nm' }), 'nonmotor', 'customer nonmotor folder');
eq(kindOf({ cslot: 'id' }), '', 'identity folder excluded');
eq(kindOf({ folder: '', type: 'policy' }), 'motor', 'v2 policy file directly in the customer folder');
eq(kindOf({ folder: 'prev', type: 'policy' }), '', 'v3 previous-policy folder is not a current policy');
eq(kindOf({ folder: 'policy', type: 'policy' }), 'motor', 'v3 policy');
eq(kindOf({ folder: 'policy', type: 'car' }), '', 'v3 car excluded');
eq(kindOf({ invoice: 'RI-TEST-0001', ptype: 'motor' }), '', 'invoice excluded despite tag');
eq(kindOf({ ptype: 'x', vslot: '3' }), 'prb', 'invalid tag falls back to folder');
eq(nmKindOf({ vslot: '2', nmtype: 'fire' }), 'fire', 'subtype tag wins');
eq(nmKindOf({ vslot: '2' }), 'carrier', 'vehicle nonmotor default');
eq(nmKindOf({ cslot: 'nm' }), 'other', 'customer nonmotor default');
eq(nmKindOf({ vslot: '1', nmtype: 'fire' }), '', 'motor has no nonmotor subtype');
for (const [date, days, status] of [['2026-01-14', -1, 'expired'], ['2026-01-15', 0, 'soon'], ['2026-02-14', 30, 'soon'], ['2026-02-15', 31, 'active'], ['', null, 'none']]) {
  eq(daysTo(date, '2026-01-15'), days, `daysTo ${date || 'missing'}`);
  eq(stOfDays(daysTo(date, '2026-01-15')), status, `status ${days}`);
}
eq(daysTo('2026-01-15', ''), null, 'missing today');

const customer = { id: 'c-test', name: 'บริษัท ทดสอบ จำกัด' };
const other = { id: 'c-other', name: 'Other Test Customer' };
const empty = { id: 'c-empty', name: 'Empty Test Customer' };
const policyVehicle = { id: 'v-policy', plate: '99-0001', policyNo: 'TEST-0001' };
const emptyVehicle = { id: 'v-empty', plate: '99-0001' };
const legacy = { id: 'v-legacy', plate: '99-0001', legacy: true };
const attached = { id: 'f-attached', customerId: customer.id, vehicleId: emptyVehicle.id, vslot: '1' };
const loose = { id: 'f-loose', customerId: customer.id, folder: 'policy', type: 'policy' };
const foreign = { ...attached, id: 'f-foreign', customerId: other.id };
eq(motorOf(customer.id, [policyVehicle, emptyVehicle], []), [{ v: policyVehicle, files: [] }], 'policy number lists vehicle; empty vehicle omitted');
eq(motorOf(customer.id, [emptyVehicle], [attached, foreign]), [{ v: emptyVehicle, files: [attached] }], 'attach by vehicleId; ignore other customers');
eq(motorOf(customer.id, [emptyVehicle, legacy], [attached, loose, foreign]), [{ v: emptyVehicle, files: [attached] }, { v: legacy, files: [loose] }], 'loose v3 file goes to legacy');
eq(motorOf(customer.id, [emptyVehicle], [attached, loose]), [{ v: emptyVehicle, files: [attached] }, { v: null, files: [loose] }], 'loose v3 file without legacy');
const nmOld = { id: 'nm-old', customerId: customer.id, vslot: '2', vehicleId: emptyVehicle.id, createdAt: '2026-01-01T00:00:00Z' };
const nmNew = { id: 'nm-new', customerId: customer.id, cslot: 'nm', nmtype: 'fire', createdAt: '2026-02-01T00:00:00Z' };
eq(nonmotorOf(customer.id, [nmOld, attached, { ...nmNew, customerId: other.id }, nmNew]), [{ f: nmNew, nm: 'fire', vid: '' }, { f: nmOld, nm: 'carrier', vid: emptyVehicle.id }], 'nonmotor sorted newest first, with nm/vid and customer/type filters');

const insured = [{ id: 'i-test', name: 'Test Insured' }, { id: 'i-only', name: 'Insured Only' }];
const rows = [{ id: 'r-test', insuredId: insured[0].id }, { id: 'r-only', insuredId: insured[1].id }, { id: 'r-unrelated', insuredId: 'unknown' }];
const mergedCustomer = { ...customer, name: '  TEST   insured  ' };
const prbFile = { id: 'prb-test', customerId: customer.id, vehicleId: emptyVehicle.id, vslot: '3' };
const otherPrb = { ...prbFile, id: 'prb-other', customerId: other.id };
eq(prbPeople([mergedCustomer, other, empty], [prbFile, otherPrb, { ...attached, customerId: empty.id }], { insured, rows }), [
  { key: 'i:i-test', name: insured[0].name, ins: insured[0], c: mergedCustomer, rows: [rows[0]], files: [prbFile] },
  { key: 'i:i-only', name: insured[1].name, ins: insured[1], c: null, rows: [rows[1]], files: [] },
  { key: 'c:c-other', name: other.name, ins: null, c: other, rows: [], files: [otherPrb] },
], 'insured rows, case/space name merge, customer-only key, and no-PRB exclusion');
eq(invKind({ pol: { type: 'ชั้น 1' } }), 'motor', 'motor policy class');
eq(invKind({ items: [{ d: 'พ.ร.บ.' }] }), 'prb', 'compulsory item');
eq(invKind({ items: [{ d: 'ประกันภัยความรับผิดของผู้ขนส่ง' }] }), 'nonmotor', 'carrier liability item');
eq(invKind({ items: [{ d: 'ภาคสมัครใจ + พ.ร.บ.' }] }), 'motor', 'voluntary plus compulsory is not prb');
for (const ptype of ['motor', 'nonmotor', 'prb']) eq(invKind({ ptype, items: [{ d: 'พ.ร.บ.' }, { d: 'fire' }] }), ptype, `invoice tag ${ptype} wins`);
const customers = [customer, other, empty];
const vehiclesOfCustomer = c => c.id === customer.id ? [policyVehicle] : [];
eq(customersWith('motor', customers, vehiclesOfCustomer, [foreign, nmNew]), [customer, other], 'motor customers from policy data or files');
eq(customersWith('nonmotor', customers, vehiclesOfCustomer, [nmNew, foreign]), [customer], 'nonmotor customers from files');

// Backend harness copied from tests/naming.test.mjs below.
const gs = readFileSync(new URL('../backend/Code.gs', import.meta.url), 'utf8');
function fakeDrive() {
  let n = 0;
  const files = {}, perms = {};
  const pick = f => JSON.parse(JSON.stringify(f));
  const match = (f, q) => {
    if (/trashed=false/.test(q) && f.trashed) return false;
    let m = q.match(/'([^']+)' in parents/); if (m && !(f.parents || []).includes(m[1])) return false;
    for (const x of q.matchAll(/appProperties has \{ key='(\w+)' and value='([^']*)' \}/g)) if ((f.appProperties || {})[x[1]] !== x[2]) return false;
    m = q.match(/mimeType(!?=)'([^']+)'/); if (m && ((f.mimeType === m[2]) !== (m[1] === '='))) return false;
    return true;
  };
  const setProps = (f, ap) => { f.appProperties ||= {}; for (const k in ap || {}) { if (ap[k] === null) delete f.appProperties[k]; else f.appProperties[k] = ap[k]; } };
  const Drive = {
    files,
    Files: {
      get: id => { if (!files[id]) throw new Error('404'); return { ...pick(files[id]), webViewLink: 'https://drive.google.com/file/d/' + id + '/view?usp=drivesdk' }; },
      list: o => ({ files: Object.values(files).filter(f => match(f, o.q)).map(pick) }),
      create: (res, blob) => { const id = 'id' + (++n) + 'xxxxxxxx'; files[id] = { id, createdTime: new Date(Date.now() + n).toISOString(), ...pick(res), appProperties: {} }; setProps(files[id], res.appProperties); return Drive.Files.get(id); },
      update: (res, id) => { const f = files[id]; for (const k of ['name', 'description', 'trashed']) if (k in res) f[k] = res[k]; if (res.appProperties) setProps(f, res.appProperties); return Drive.Files.get(id); },
    },
    Permissions: {
      list: id => ({ permissions: (perms[id] || []).map(pick) }),
      create: (res, id) => { (perms[id] ||= []).push({ id: 'p' + (++n), ...res }); },
      update: (res, id, pid) => { Object.assign(perms[id].find(p => p.id === pid), res); },
      remove: (id, pid) => { perms[id] = perms[id].filter(p => p.id !== pid); },
    },
    perms,
  };
  return Drive;
}
const props = {};
const PropertiesService = { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) };
const LockService = { getScriptLock: () => ({ waitLock() { }, releaseLock() { } }) };
const Utilities = { base64Decode: s => [...Buffer.from(s, 'base64')], newBlob: (b, mime, name) => ({ b, mime, name }) };
const Session = { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) };
const Drive = fakeDrive();
const B = new Function('Drive', 'PropertiesService', 'LockService', 'Utilities', 'Session', `${gs}\nreturn { ACTIONS, ptypeOf, nmtypeOf };`)(Drive, PropertiesService, LockService, Utilities, Session);


// Fake root and customer; no real customer data.
const root = Drive.Files.create({ name: 'Bimeyar', mimeType: 'application/vnd.google-apps.folder', appProperties: { bimeyar: 'root' } }).id;
props.ROOT_ID = root;
const user = { email: 'owner@example.com' };
const c = B.ACTIONS.saveCustomer.run({ customer: { name: 'บริษัท ทดสอบ จำกัด', plate: '99-0001' } }, user);
const initialIds = Object.keys(Drive.files);
const upload = meta => B.ACTIONS.upload.run({ data: Buffer.from('fake policy').toString('base64'), meta: { customerId: c.id, folder: 'policy', type: 'policy', name: 'test.pdf', ...meta } }, user);
const update = (file, tags) => B.ACTIONS.updateFile.run({ file: { id: file.id, name: file.name, type: 'policy', expiry: '', note: 'Test note', ...tags } });
const tags = f => [f.ptype, f.nmtype];
for (const value of ['motor', 'nonmotor', 'prb']) eq(B.ptypeOf(value), value, `backend valid ptype ${value}`);
for (const value of ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other']) eq(B.nmtypeOf(value), value, `backend valid nmtype ${value}`);
for (const value of ['bogus', '', undefined]) {
  eq(B.ptypeOf(value), '', 'backend rejects invalid/missing ptype');
  eq(B.nmtypeOf(value), '', 'backend rejects invalid/missing nmtype');
}
const tagged = upload({ ptype: 'nonmotor', nmtype: 'fire' });
eq(tags(Drive.files[tagged.id].appProperties), ['nonmotor', 'fire'], 'upload persists tags in Drive');
eq(tags(tagged), ['nonmotor', 'fire'], 'upload returns tags through toFile');
const invalid = upload({ ptype: 'bogus' });
const missing = upload({});
// Upload creates legacy subfolders lazily; include those in the preservation check.
const uploadedIds = Object.keys(Drive.files);
for (const file of [invalid, missing]) {
  eq(Object.hasOwn(Drive.files[file.id].appProperties, 'ptype'), false, 'invalid/missing upload tag absent from Drive');
  eq(file.ptype, '', 'invalid/missing upload returns empty ptype');
}
eq(tags(update(tagged, {})), ['nonmotor', 'fire'], 'old client update returns preserved tags');
eq(tags(Drive.files[tagged.id].appProperties), ['nonmotor', 'fire'], 'old client preserves Drive tags');
eq(tags(update(tagged, { ptype: '', nmtype: 'pa' })), ['', 'pa'], 'clear ptype and set pa');
eq(Object.hasOwn(Drive.files[tagged.id].appProperties, 'ptype'), false, 'empty ptype removes Drive key');
eq(Drive.files[tagged.id].appProperties.nmtype, 'pa', 'pa persisted');
update(tagged, { ptype: 'motor' });
eq(tags(update(tagged, { ptype: 'bogus', nmtype: 'bogus' })), ['', ''], 'invalid updates clear existing tags');
for (const key of ['ptype', 'nmtype']) eq(Object.hasOwn(Drive.files[tagged.id].appProperties, key), false, `invalid update removes ${key}`);
// assertFile accepts tagged items directly in a customer folder under the root.
const invoice = Drive.Files.create({ name: 'RI-TEST-0001.pdf', mimeType: 'application/pdf', parents: [c.id], description: '{"no":"RI-TEST-0001"}', appProperties: { bimeyar: 'item', kind: 'invoice' } });
const invoiceResult = update(invoice, { ptype: 'nonmotor', nmtype: 'fire' });
eq(tags(invoiceResult), ['', ''], 'invoice update never returns new tags');
for (const key of ['ptype', 'nmtype']) eq(Object.hasOwn(Drive.files[invoice.id].appProperties, key), false, `invoice update never writes ${key}`);
eq(Drive.files[invoice.id].description, invoice.description, 'invoice description preserved');
eq(initialIds.every(id => Object.hasOwn(Drive.files, id)), true, 'all initial files remain');
eq([...uploadedIds, invoice.id].every(id => Object.hasOwn(Drive.files, id)), true, 'all uploaded files and folders remain; history adds only app files');
eq(Object.values(Drive.files).some(f => f.trashed), false, 'nothing trashed');
console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `All ${pass} sections tests passed.`);
process.exit(fail ? 1 : 0);
