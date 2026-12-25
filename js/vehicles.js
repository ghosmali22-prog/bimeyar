// Vehicles and their Drive folders (v4). Pure functions (no DOM), also used by tests/vehicles.test.mjs.
//
//   customer → month ("07 July 2026", month of coverage start) → plate → 1, 2, 3, 4, 5 (5.1–5.5 inside 5)
//
// A vehicle record = one plate folder in one month: the same plate renewed next year is a new record in that year's
// month. Customers from before v4 keep their single plate/policy in the customer details: they are shown as
// "vehicle #1" (legacy) until a real record with that plate and month exists. Nothing is ever copied out of or
// removed from the customer details.
import { plateOnly, buildName, plateFromName, safeName, extOf, customerPart } from './naming.js';
import { latinDigits, beToCe } from './validate.js';
import { daysBetween, addDays, cmpIso } from './dates.js';

/**
 * The folders inside every plate folder. Must match VSLOTS in backend/Code.gs.
 * th = folder name in Drive, doc = document name in file names (the folder name without its number; "/" is not
 * allowed in file names, so it becomes "-"; the dot of พรบ. is dropped, so never "..pdf"), type = the v2/v3 file type kept for old screens and filters.
 */
export const VSLOTS = [
  { id: '1', th: '1. กรมธรรม์รถยนต์', doc: 'กรมธรรม์รถยนต์', icon: 'shield', type: 'policy' },
  { id: '2', th: '2. กรมธรรม์ขนส่งสินค้า', doc: 'กรมธรรม์ขนส่งสินค้า', icon: 'shield', type: 'policy' },
  { id: '3', th: '3. พรบ.', doc: 'พรบ', icon: 'shield', type: 'policy' },
  { id: '4', th: '4. ใบวางบิล/ใบเสนอราคา', doc: 'ใบวางบิล-ใบเสนอราคา', icon: 'invoice', type: 'payment' },
  { id: '5', th: '5. เอกสารตัวรถยนต์', doc: '', icon: 'folder', type: 'car', group: true },
  { id: '5.1', th: '5.1 สำเนาทะเบียนรถ', doc: 'สำเนาทะเบียนรถ', icon: 'idcard', type: 'car', in: '5' },
  { id: '5.2', th: '5.2 สำเนากรมธรรม์เดิม', doc: 'สำเนากรมธรรม์เดิม', icon: 'history', type: 'policy', in: '5' },
  { id: '5.3', th: '5.3 รูปรถ', doc: 'รูปรถ', icon: 'camera', type: 'car', in: '5' },
  { id: '5.4', th: '5.4 หลักฐานการโอนเงิน', doc: 'หลักฐานการโอนเงิน', icon: 'receipt', type: 'payment', in: '5' },
  { id: '5.5', th: '5.5 หนังสือแต่งตั้ง/หนังสือรับรองบริษัท', doc: 'หนังสือแต่งตั้ง-หนังสือรับรองบริษัท', icon: 'idcard', type: 'id', in: '5' },
];
export const VSLOT = Object.fromEntries(VSLOTS.map(s => [s.id, s]));
/** Folders that hold files (never 5 itself) */
export const FILE_SLOTS = VSLOTS.filter(s => !s.group).map(s => s.id);
/** Vehicle fields. All optional except the plate. Must match VFIELDS in backend/Code.gs. */
export const VFIELDS = ['plate', 'province', 'brand', 'model', 'year', 'color', 'body', 'vin', 'engineNo', 'carValue',
  'insurer', 'policyNo', 'policyType', 'coverage', 'premium', 'contractDate', 'policyStart', 'policyExpiry', 'note', 'payDays', 'paid', 'paidDate',
  'vtype', 'vcolor'];   // v4.10 card icon + colour (optional, purely visual)
/**
 * v6.1: every insurance of a vehicle has its OWN number, insurer, start, end and premium (all optional):
 * Motor = the old fields, พ.ร.บ. = prb…, each kind of Non-Motor = nm<Kind>…, so one never overwrites another.
 * basicFrom = "prb:plate,vin,brand": these basic fields came from a พ.ร.บ. / Non-Motor policy (no Motor policy yet).
 */
export const NM_KINDS = ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other'];
const PARTS = { no: 'No', insurer: 'Insurer', start: 'Start', end: 'End', premium: 'Premium' };
const keysOf = pre => Object.fromEntries(Object.entries(PARTS).map(([k, x]) => [k, pre + x]));
const MOTOR_KEYS = { no: 'policyNo', insurer: 'insurer', start: 'policyStart', end: 'policyExpiry', premium: 'premium' };
const PRB_KEYS = keysOf('prb');
const NM_KEYS = Object.fromEntries(NM_KINDS.map(k => [k, keysOf('nm' + k[0].toUpperCase() + k.slice(1))]));
/** { no, insurer, start, end, premium } -> field names of one insurance: kind 'motor' | 'prb' | 'nonmotor' (+ its kind) */
export const polKeys = (kind, nm = 'carrier') => kind === 'prb' ? PRB_KEYS : kind === 'nonmotor' ? NM_KEYS[nm] || NM_KEYS.other : MOTOR_KEYS;
/** The new fields of v6.1 (same list in backend/Code.gs) */
export const POLICY_FIELDS = [...Object.values(PRB_KEYS), ...NM_KINDS.flatMap(k => Object.values(NM_KEYS[k])), 'basicFrom'];
VFIELDS.push(...POLICY_FIELDS);
export const VGROUPS = {
  vehicle: ['plate', 'province', 'brand', 'model', 'year', 'color', 'body', 'vin', 'engineNo', 'carValue'],
  policy: ['insurer', 'policyNo', 'policyType', 'coverage', 'premium', 'contractDate', 'policyStart', 'policyExpiry'],
};

/* ---------------- months ---------------- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2026-07" from the first usable date (YYYY-MM-DD, a Buddhist year is converted to CE); '' when none. */
export function ymOf(...dates) {
  for (const d of dates) {
    const m = String(d || '').match(/^(\d{4})-(\d{2})/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return `${beToCe(+m[1])}-${m[2]}`;
  }
  return '';
}
/** Month of a NEW vehicle: policy start, else contract date, else the day it is added. */
export const ymForVehicle = (v, added) => ymOf(v?.policyStart, v?.contractDate, added);
/** Read-only month audit. Pass the app's vehOf callback, or the flat vehicle records. */
export function monthMismatches(customers, source = c => c.vehicles || []) {
  const get = typeof source === 'function' ? source : c => vehiclesOf(c, source);
  return customers.flatMap(c => get(c).flatMap(v => {
    const want = ymOf(v.policyStart);
    return !v.id || v.legacy || v.id.startsWith('L:') || !want || v.ym === want ? []
      : [{ cid: c.id, cname: c.name || '', vid: v.id, plate: v.plate || '', ym: v.ym, want }];
  })).sort((a, b) => a.cname.localeCompare(b.cname) || a.plate.localeCompare(b.plate));
}
/** Drive folder name: "07 July 2026" */
export const ymFolder = ym => ym ? `${ym.slice(5, 7)} ${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}` : '';
/** "July 2026" (search results, cards) */
export const ymText = ym => ym ? `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}` : '';
/** Month number for file names, without a leading zero: "2026-07" -> 7 */
export const ymMonth = ym => +String(ym || '').slice(5, 7) || 0;

/* ---------------- keys for comparing ---------------- */
export const plateKey = p => plateOnly(latinDigits(p)).replace(/[\s.\-]/g, '').toLowerCase();
export const vinKey = v => latinDigits(v).replace(/[\s.\-]/g, '').toUpperCase();
const PERSON = /^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|mr\.?|mrs\.?|ms\.?|miss)\s*/i;
/** Names compared without company words, titles, spaces and case */
export const nameKey = s => customerPart({ name: s }).replace(PERSON, '').replace(/[\s.]/g, '').toLowerCase();

/* ---------------- vehicles of a customer ---------------- */
const LEGACY_KEYS = ['province', 'brand', 'model', 'year', 'color', 'vin', 'engineNo', 'insurer', 'policyNo', 'policyType', 'coverage', 'premium', 'contractDate', 'policyStart', 'policyExpiry'];
/** The pre-v4 single vehicle of a customer (from the customer details), or null. Its id is "L:<customer id>". */
export function legacyVehicle(c) {
  if (c?.legacyHidden || c?.del === '1') return null;
  if (!c) return null;
  const plate = plateOnly(c.plate, c.province);
  if (!plate && !LEGACY_KEYS.some(k => c[k])) return null;
  const v = { id: 'L:' + c.id, legacy: true, customerId: c.id, plate, folders: {} };
  for (const k of LEGACY_KEYS) v[k] = c[k] || '';
  if (!v.brand && !v.model && c.car) v.model = c.car;
  v.ym = ymForVehicle(c, c.createdAt) || ymOf(new Date().toISOString());
  return v;
}
/** All vehicle records of a customer + the legacy one while no record has its plate in its month. Newest month first. */
export function vehiclesOf(c, vehicles) {
  if (!c || c.del === '1') return [];
  const mine = vehicles.filter(v => v.customerId === c.id && v.del !== '1');
  const L = legacyVehicle(c);
  if (L && !(L.plate && mine.some(v => plateKey(v.plate) === plateKey(L.plate) && v.ym === L.ym))) mine.push(L);
  return mine.sort((a, b) => b.ym.localeCompare(a.ym) || plateKey(a.plate).localeCompare(plateKey(b.plate)));
}
/** The latest month of every plate (renewals, status): one entry per vehicle */
export function latestOf(list) {
  const best = {};
  for (const v of list) {
    const k = v.customerId + '|' + (plateKey(v.plate) || v.id);
    if (!best[k] || v.ym > best[k].ym) best[k] = v;
  }
  return Object.values(best);
}
/** { ym: [vehicles] } newest month first */
export function byMonth(list) {
  const out = new Map();
  for (const v of [...list].sort((a, b) => b.ym.localeCompare(a.ym))) { if (!out.has(v.ym)) out.set(v.ym, []); out.get(v.ym).push(v); }
  return out;
}

/* ---------------- file names (v4) ---------------- */
/** {PLATE} - {CUSTOMER}({M}) - {DOCNAME}.{ext}, from the vehicle's month and the folder. Never the nickname. */
export function vehicleFileName({ vehicle, customer, slot, ext = '' }) {
  return buildName({ plate: plateOnly(vehicle?.plate), customer, month: ymMonth(vehicle?.ym) || new Date().getMonth() + 1, doc: VSLOT[slot]?.doc || 'เอกสาร', ext });
}

/* ---------------- which folder (AI answer or old folder) ---------------- */
const CMI = /พ\s*\.?\s*ร\s*\.?\s*บ|ภาคบังคับ|compulsory|\bcmi\b/i;
/**
 * Folder for a document the AI read: its own answer (slot), corrected by what it found:
 * a พ.ร.บ. is 3, a policy whose cover already ended is a previous policy (5.2). '' = the user must choose.
 */
export function slotFromAi(n, today = new Date().toISOString().slice(0, 10)) {
  if (!n) return '';
  let s = FILE_SLOTS.includes(n.slot) ? n.slot : '';
  if (!s) s = { registration: '5.1', id_card: '5.5', receipt: '5.4', prb: '3' }[n.docType] || '';
  if (!s && n.docType === 'policy') s = '1';
  if ((s === '1' || s === '2') && CMI.test(`${n.values?.policyType || ''} ${n.docName || ''}`)) s = '3';
  if (['1', '2', '3'].includes(s) && n.values?.policyExpiry && n.values.policyExpiry < today) s = '5.2';
  return s;
}
const has = (s, re) => re.test(String(s || ''));
/** Folder for an old file (move tool): from its v3 folder, v2 type and name. '' = the user must choose. */
export function slotForOld(f, today = new Date().toISOString().slice(0, 10)) {
  const n = String(f.name || '');
  const img = String(f.mime || '').startsWith('image/');
  if (f.invoice) return '4';
  if (has(n, /ใบวางบิล|ใบเสนอราคา|ใบแจ้งหนี้|quotation|invoice/i)) return '4';
  if (has(n, /กรมธรรม์เดิม|previous/i) || f.folder === 'prev') return '5.2';
  if (has(n, /สลิป|โอนเงิน|หลักฐานการชำระ|ใบเสร็จ|slip|receipt/i) || f.folder === 'pay' || f.type === 'payment') return '5.4';
  if (has(n, /ขนส่งสินค้า|cargo/i)) return '2';
  if (f.folder === 'policy' || f.type === 'policy' || has(n, /กรมธรรม์|policy/i)) {
    if (CMI.test(n)) return '3';
    if (!f.folder && f.expiry && f.expiry < today) return '5.2';
    return '1';
  }
  if (has(n, /ทะเบียนรถ|เล่มทะเบียน|registration/i)) return '5.1';
  if (has(n, /รูปรถ|ภาพถ่ายรถ|เคลม|claim|photo/i) || f.type === 'claim') return '5.3';
  if (has(n, /บัตรประชาชน|ใบขับขี่|หนังสือเดินทาง|หนังสือรับรอง|แต่งตั้ง|มอบอำนาจ|id.?card|licen[cs]e|passport/i) || f.type === 'id') return '5.5';
  if (f.folder === 'docs' || f.type === 'car') return img ? '5.3' : '5.1';
  return '';
}

/* ---------------- who is this document for (smart upload) ---------------- */
/**
 * Finds the customer of an AI answer: 1) chassis number of a known vehicle, 2) plate, 3) insured name against the
 * customer names and nicknames. Returns { cid, how, conf: 'high' | 'mid' | 'low' } or null.
 * `all` = every vehicle (records + legacy) as from allVehicles().
 */
export function findCustomer(v, customers, all) {
  const vin = vinKey(v.vin), pk = plateKey(v.plate);
  if (vin.length >= 6) {
    const ids = [...new Set(all.filter(x => vinKey(x.vin) === vin).map(x => x.customerId))];
    if (ids.length === 1) return { cid: ids[0], how: 'vin', conf: 'high' };
  }
  if (pk.length >= 3) {
    const ids = [...new Set(all.filter(x => plateKey(x.plate) === pk).map(x => x.customerId))];
    if (ids.length === 1) return { cid: ids[0], how: 'plate', conf: 'high' };
    if (ids.length > 1) return { cid: ids[0], how: 'plate', conf: 'low' };
  }
  for (const nm of [v.insuredName, v.name, v.nameEn]) {
    const k = nameKey(nm);
    if (k.length < 3) continue;
    const same = customers.filter(c => nameKey(c.name) === k || nameKey(c.nameEn) === k || (c.nick && nameKey(c.nick) === k));
    if (same.length === 1) return { cid: same[0].id, how: 'name', conf: 'mid' };
    if (k.length >= 5) {
      const part = customers.filter(c => { const a = nameKey(c.name); return a.length >= 5 && (a.includes(k) || k.includes(a)); });
      if (part.length === 1) return { cid: part[0].id, how: 'name', conf: 'low' };
    }
  }
  return null;
}
/** Records + legacy vehicles of all customers */
export const allVehicles = (customers, vehicles) => customers.flatMap(c => vehiclesOf(c, vehicles));

/* ---------------- the insurances of a vehicle (v6.1) ---------------- */
/** One insurance of a vehicle record: { no, insurer, start, end, premium } ('' when empty) */
export const policyOf = (v, kind, nm) => Object.fromEntries(Object.entries(polKeys(kind, nm)).map(([k, f]) => [k, String(v?.[f] || '')]));
const filled = p => !!(p.no || p.start || p.end);
/** Old records can hold a พ.ร.บ. in the Motor fields (policy type "พ.ร.บ.") */
export const motorIsPrb = v => CMI.test(String(v?.policyType || ''));
/** Does this record have a real Motor policy? */
export const hasMotor = v => !motorIsPrb(v) && !!(v?.policyNo || v?.policyStart || v?.policyExpiry || v?.insurer);
/** Every insurance written on a vehicle: [{ kind, nm, no, insurer, start, end, premium }] */
export function policiesOf(v) {
  const out = [];
  const m = policyOf(v, 'motor'), p = policyOf(v, 'prb');
  if (filled(m) && !motorIsPrb(v)) out.push({ kind: 'motor', nm: '', ...m });
  if (filled(p)) out.push({ kind: 'prb', nm: '', ...p });
  else if (filled(m) && motorIsPrb(v)) out.push({ kind: 'prb', nm: '', old: true, ...m });
  for (const nm of NM_KINDS) { const x = policyOf(v, 'nonmotor', nm); if (filled(x)) out.push({ kind: 'nonmotor', nm, ...x }); }
  return out;
}
const period = (start, end) => start ? { start, end: end && cmpIso(end, start) > 0 ? end : addDays(start, 365) } : end ? { start: addDays(end, -365), end } : null;
/** The insurance year a record stands for: its Motor policy, else its other policies, else a year from its month */
function recordPeriod(v) {
  const all = policiesOf(v), m = all.find(x => x.kind === 'motor' && (x.start || x.end)) || all.filter(x => x.start || x.end).sort((a, b) => cmpIso(a.start || a.end, b.start || b.end))[0];
  return m ? period(m.start, m.end) : v?.ym ? period(v.ym + '-01', '') : null;
}
/** Part (0–1) of period a that lies inside period b */
function share(a, b) {
  if (!a || !b) return 0;
  const from = cmpIso(a.start, b.start) > 0 ? a.start : b.start, to = cmpIso(a.end, b.end) < 0 ? a.end : b.end;
  return Math.max(0, daysBetween(from, to)) / Math.max(1, daysBetween(a.start, a.end));
}
/** Of several records of a plate: the one whose insurance year is mostly this period, else the newest */
export const bestRecord = (p, list) => list.map(x => ({ x, s: share(period(p.start, p.end), recordPeriod(x)) })).sort((a, b) => b.s - a.s || b.x.ym.localeCompare(a.x.ym))[0]?.x || null;
const noKey = s => latinDigits(s).replace(/[\s.\-/]/g, '').toUpperCase();
/** true = the same policy, false = another one, null = cannot tell */
export function samePolicy(a, b) {
  if (noKey(a.no) && noKey(b.no)) return noKey(a.no) === noKey(b.no);
  if (a.start && b.start) return a.start === b.start && (!a.end || !b.end || a.end === b.end);
  return null;
}
const MOSTLY = 0.6, HARDLY = 0.25;
/**
 * v6.1: which record of the same plate a dated policy belongs to. The insurance years are compared, not the start
 * months: mostly the same year -> that record; after it -> a renewal (new record); anything in between, or a record
 * that already holds another policy of this kind -> { ask: [ids] }: the user decides, nothing is replaced.
 */
function placePolicy(doc, kind, nm, same, ym) {
  const own = x => kind === 'prb' && motorIsPrb(x) && !filled(policyOf(x, 'prb')) ? policyOf(x, 'motor') : policyOf(x, kind, nm);
  const twin = same.find(x => filled(own(x)) && samePolicy(own(x), doc) === true);
  if (twin) return { vid: twin.id, conf: 'high' };
  const ask = xs => ({ vid: '', ask: xs.map(x => x.id), ym, conf: 'none' });
  const at = period(doc.start, doc.end);
  if (!at) return same.length === 1 && !filled(own(same[0])) ? { vid: same[0].id, conf: 'mid' } : ask(same);
  const c = same.map(x => ({ x, p: recordPeriod(x) })).map(o => ({ ...o, s: share(at, o.p) })).sort((a, b) => b.s - a.s || b.x.ym.localeCompare(a.x.ym));
  if (c[0].s >= MOSTLY) return filled(own(c[0].x)) || (c[1] && c[1].s >= MOSTLY) ? ask(c.filter(o => o.s >= MOSTLY).map(o => o.x)) : { vid: c[0].x.id, conf: 'high' };
  if (c[0].s > HARDLY) return ask(c.filter(o => o.s > HARDLY).map(o => o.x));
  const newest = c.map(o => o.p?.start || '').sort().pop();
  return cmpIso(at.start, newest) > 0 ? { vid: '', add: true, ym, conf: 'high', renew: c[0].x.id } : ask(c.map(o => o.x));
}

/**
 * The vehicle of the customer for this document. A Motor policy (1) of a plate whose month is not there yet is a
 * renewal -> { add: true } (a new record in the new month), unless a record that so far has only a พ.ร.บ. / Non-Motor
 * policy of the same insurance year waits for it. A พ.ร.บ. (3) and a Non-Motor policy (2) follow placePolicy.
 * doc = { no, start, end, nm } (else taken from v). Returns { vid, conf, add?, ym?, ask? }.
 */
export function findVehicle(v, slot, list, doc = {}) {
  const vin = vinKey(v.vin), pk = plateKey(v.plate);
  const same = list.filter(x => (vin.length >= 6 && vinKey(x.vin) === vin) || (pk.length >= 3 && plateKey(x.plate) === pk));
  const ym = ymForVehicle(v);
  if (same.length && (slot === '2' || slot === '3')) return placePolicy({ no: doc.no ?? v.policyNo, start: doc.start ?? v.policyStart, end: doc.end ?? v.policyExpiry }, slot === '3' ? 'prb' : 'nonmotor', doc.nm, same, ym);
  if (!same.length) return pk.length >= 3 ? { vid: '', add: true, ym, conf: 'high' } : list.length === 1 ? { vid: list[0].id, conf: 'low' } : { vid: '', conf: 'none' };
  if (ym) {
    const exact = same.find(x => x.ym === ym);
    if (slot === '1') {
      const m = { no: v.policyNo, start: v.policyStart, end: v.policyExpiry };
      const twin = same.find(x => hasMotor(x) && v.policyNo && samePolicy(policyOf(x, 'motor'), m) === true);
      if (twin || exact) return { vid: (twin || exact).id, conf: 'high' };
      const wait = same.filter(x => !hasMotor(x) && policiesOf(x).length).map(x => ({ x, s: share(period(v.policyStart || ym + '-01', v.policyExpiry), recordPeriod(x)) })).sort((a, b) => b.s - a.s);
      if (wait[0]?.s >= MOSTLY) return { vid: wait[0].x.id, conf: 'high', adopt: true };
      if (wait[0]?.s > HARDLY) return { vid: '', ask: wait.filter(o => o.s > HARDLY).map(o => o.x.id), ym, conf: 'none' };
      return { vid: '', add: true, ym, conf: 'high', renew: same[0].id };
    }
    if (exact) return { vid: exact.id, conf: 'high' };
  }
  return { vid: same.sort((a, b) => b.ym.localeCompare(a.ym))[0].id, conf: ym ? 'mid' : 'high' };
}

/**
 * Files dropped together usually belong to the same vehicle: rows the AI could not place get the customer and
 * vehicle that most other rows of the batch were sure about (marked conf 'hint').
 */
export function batchHint(rows) {
  const count = {};
  for (const r of rows) if (r.cid && r.vkey && ['high', 'mid', 'new'].includes(r.conf)) { const k = r.cid + '\n' + r.vkey; count[k] = (count[k] || 0) + 1; }
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  if (!best) return rows;
  const [cid, vkey] = best[0].split('\n');
  for (const r of rows) {
    if (r.touched || r.ai === 'wait' || r.ai === 'busy') continue;   // the user chose, or the AI is still reading this one
    if (/^c:/.test(String(r.slot || ''))) { if (!r.cid) { r.cid = cid; r.conf = 'hint'; } continue; }   // v5.1 customer-level row: no vehicle
    if (!r.cid) { r.cid = cid; r.vkey = vkey; r.conf = 'hint'; }
    else if (!r.vkey && r.cid === cid) { r.vkey = vkey; r.conf = 'hint'; }
  }
  return rows;
}

/* ---------------- search ---------------- */
const fold = s => latinDigits(String(s || '')).toLowerCase().replace(/\s+/g, ' ');
/**
 * v6.1: the compare key when the text can only be (part of) a plate: "99-1234", "991234", "99 1234", "1กก 1234", "12".
 * '' for names, chassis / phone numbers and months ("2026-07", "07/2026", "July 2026").
 */
export function plateQuery(q) {
  const s = fold(q).trim();
  if (!/\d/.test(s) || /^(19|2\d)\d{2}[-/]\d{1,2}$/.test(s) || !/^[\dก-ฮ\s.\-]+$/.test(s)) return '';
  const k = s.replace(/[\s.\-]/g, '');
  return k.length >= 2 && (/^\d{2,6}$/.test(k) || /^\d{0,2}[ก-ฮ]{1,3}\d{0,4}$/.test(k)) ? k : '';
}
/** Does this plate contain the searched one? k = plateQuery(q) */
export const plateHas = (plate, k) => !!k && plateKey(plate).includes(k);
/** v6.1 plate search: only the vehicles whose plate matches, [{ c, v }]; [] when the text is no plate or none matches */
export function plateHits(q, customers, vehicles) {
  const k = plateQuery(q);
  return k ? customers.flatMap(c => vehiclesOf(c, vehicles).filter(v => plateHas(v.plate, k)).map(v => ({ c, v }))) : [];
}
/** One result per vehicle: customer name, nickname, plate, chassis or month ("July 2026", "07/2026", "2026-07") */
export function searchVehicles(q, customers, vehicles) {
  const nq = fold(q).trim(), kq = nq.replace(/[\s.\-]/g, '');
  if (!nq) return [];
  const byPlate = plateHits(q, customers, vehicles);
  if (byPlate.length) return byPlate;
  // a bare number is never a month ("20" is in every "2026"); a full year still is
  const monthText = !/^[\d\s.]+$/.test(nq) || /^(19|20)\d{2}$/.test(nq);
  const out = [];
  for (const c of customers) {
    const who = fold(`${c.name} ${c.nick || ''} ${c.nameEn || ''}`);
    for (const v of vehiclesOf(c, vehicles)) {
      const m = v.ym ? `${fold(ymText(v.ym))} ${v.ym} ${v.ym.slice(5, 7)}/${v.ym.slice(0, 4)} ${+v.ym.slice(5, 7)}/${v.ym.slice(0, 4)}` : '';
      const hit = who.includes(nq) || (kq.length >= 2 && (plateKey(v.plate).includes(kq) || (kq.length >= 4 && vinKey(v.vin).toLowerCase().includes(kq)))) || (monthText && m.includes(nq));
      if (hit) out.push({ c, v });
    }
  }
  return out;
}

/* ---------------- move tool (old files -> new folders) ---------------- */
/**
 * Plan for one customer's old files (v2 loose files and v3 sub-folders). Every row: file, slot, plate, month, name.
 * plate '' = "please choose": such a row is not moved until the user picks a plate.
 * The name is kept when it already follows the pattern; otherwise a pattern name (never the nickname).
 */
export function movePlan(c, files, vehicles, invoices = [], today = new Date().toISOString().slice(0, 10)) {
  const list = vehiclesOf(c, vehicles);
  const plates = [...new Set(list.map(v => plateOnly(v.plate)).filter(Boolean))];
  const rows = [];
  for (const f of files) {
    if (f.customerId !== c.id || f.vslot || f.cslot) continue;   // already in the new folders (v5.1: or a customer-level folder)
    const inv = f.invoice ? invoices.find(i => i.id === f.id) : null;
    let plate = plateFromName(f.name) || plateOnly(inv?.veh?.plate, inv?.veh?.province) || (plates.length === 1 ? plates[0] : '');
    const known = plate ? list.filter(v => plateKey(v.plate) === plateKey(plate)) : [];
    if (known.length) plate = plateOnly(known[0].plate);
    const L = list.find(v => v.legacy && plateKey(v.plate) === plateKey(plate));
    const ym = (L || known[0])?.ym || ymOf(c.policyStart, c.contractDate, f.at, f.createdAt);
    rows.push({ id: f.id, cid: c.id, old: f.name, from: f.folder || '', slot: slotForOld(f, today), plate, ym, keep: !!plateFromName(f.name) || !!f.invoice, on: true });
  }
  return rows;
}
/** The new name for a move-plan row: unchanged for names that follow the pattern and for invoices. */
export function moveName(row, c) {
  if (row.keep) return row.old;
  return vehicleFileName({ vehicle: { plate: row.plate, ym: row.ym }, customer: c, slot: row.slot, ext: extOf(row.old) });
}

/* ---------------- "Detect vehicles automatically" (v4.1, move tool) ---------------- */
/** The month number in a pattern name: "99-0016 - X(11) - Y.pdf" -> 11 (0 when there is none) */
export function monthInName(name) {
  const m = String(name || '').match(/^.+? - .+\((\d{1,2})\) - /);
  return m && +m[1] >= 1 && +m[1] <= 12 ? +m[1] : 0;
}
/**
 * "YYYY-MM" for a month number found in a file name, with the year taken from the file's date: the year that puts
 * the month closest to that date (a file saved in January named "(12)" belongs to December of the year before).
 */
export function ymNear(month, iso) {
  const d = String(iso || '').match(/^(\d{4})-(\d{2})/);
  if (!month || !d) return '';
  const y = +d[1], at = y * 12 + +d[2] - 1;
  const best = [y - 1, y, y + 1].map(yy => ({ yy, gap: Math.abs(yy * 12 + month - 1 - at) })).sort((a, b) => a.gap - b.gap)[0];
  return `${best.yy}-${String(month).padStart(2, '0')}`;
}
/** Which old files are worth reading with the AI: policy PDFs whose name has no plate */
export const needsAiRead = (f, slot) => !plateFromName(f.name) && /pdf/i.test(String(f.mime || '') + ' ' + f.name) && ['1', '2', '3', '5.2'].includes(slot);

/**
 * Builds the vehicles of one customer from what is already there (nothing is created here):
 *  - existing v4 vehicles of the customer (src 'vehicle'),
 *  - the customer's own details: plate + contract date / policy start (src 'customer'),
 *  - plates and months in pattern file names (src 'name'), the year from the file's date,
 *  - what the AI read from policy PDFs without a plate in the name (src 'ai'): plate, chassis, dates.
 * One vehicle per plate. Its month: policy start -> contract date -> the (month) of a file name; the newest wins
 * among equally good sources. Returns { vehicles: [{ key, plate, ym, src: [...], data }], assign: { fileId: key } }.
 * A file is assigned only when its own name or its own AI reading has a plate: no plate anywhere = "please choose".
 */
export function detectVehicles(c, files, vehicles = [], ai = {}) {
  const V = new Map(), assign = {}, late = [];
  const add = (plate, src, ym, rank, data = {}) => {
    const p = plateOnly(plate), k = plateKey(p);
    if (!k || k.length < 3) return '';
    if (!V.has(k)) V.set(k, { key: k, plate: p, src: new Set(), cands: [], data: {} });
    const v = V.get(k);
    v.src.add(src);
    if (ym) v.cands.push({ ym, rank });
    for (const [f, x] of Object.entries(data)) if (x && !v.data[f]) v.data[f] = x;
    return k;
  };
  for (const v of vehicles.filter(x => x.customerId === c.id && !x.legacy)) add(v.plate, 'vehicle', v.ym, 0);
  if (c.plate) {
    const data = {};
    for (const k of LEGACY_KEYS) if (c[k]) data[k] = c[k];
    add(plateOnly(c.plate, c.province), 'customer', ymForVehicle(c), ymOf(c.policyStart) ? 1 : 2, data);
  }
  for (const f of files.filter(x => x.customerId === c.id && !x.vslot && !x.cslot)) {
    const p = plateFromName(f.name);
    if (p) { assign[f.id] = add(p, 'name', ymNear(monthInName(f.name), f.at || f.createdAt), 3); continue; }
    const r = ai[f.id];
    if (!r?.plate) continue;
    const data = {};
    const own = r._own;   // v6.1: a พ.ร.บ. / Non-Motor policy gives only its own fields (+ empty basics), never Motor data
    if (own) { late.push([f.id, r, own]); continue; }
    for (const k of VFIELDS) if (r[k] && k !== 'plate') data[k] = r[k];
    const ym = ymForVehicle(r);
    assign[f.id] = add(plateOnly(r.plate, r.province), 'ai', ym, ymOf(r.policyStart) ? 1 : 2, data);
  }
  for (const [id, r, own] of late) assign[id] = add(plateOnly(r.plate, r.province), 'ai', ymForVehicle(r), 4, own);
  const out = [...V.values()].map(v => {
    const best = v.cands.sort((a, b) => a.rank - b.rank || b.ym.localeCompare(a.ym))[0];
    return { key: v.key, plate: v.plate, ym: best?.ym || ymOf(new Date().toISOString()), src: [...v.src], data: v.data, on: true };
  }).sort((a, b) => a.ym.localeCompare(b.ym) || a.plate.localeCompare(b.plate));
  return { vehicles: out, assign };
}
/* ---------------- "Edit with AI" (v4.3) ---------------- */
/**
 * What a file of customer c should be, from the AI's new reading n (normalize()). list = the customer's vehicles
 * (vehiclesOf) + new ones of this edit ({ id: 'N:…', isNew }). The name is always made from the customer's real name
 * (never the nickname), so misspellings and wrong spacing in old names are fixed.
 * Returns { slot, vid, add: { plate, ym } | null, name, conf: 'high' | 'mid' | 'low' | 'none' }.
 * 'low' / 'none' = "please choose": the file stays unchanged unless the user chooses.
 */
export function aiEditSuggest(f, c, list, n, today = new Date().toISOString().slice(0, 10)) {
  if (!n) return { slot: '', vid: '', add: null, name: '', conf: 'none' };
  const v = n.values || {};
  const slot = slotFromAi(n, today) || (FILE_SLOTS.includes(f.vslot) ? f.vslot : '');
  const cur = list.find(x => x.id === f.vehicleId);
  const fv = findVehicle(v, slot, list, { nm: n.nmtype || undefined });
  let vid = '', add = null, conf = 'high';
  if (fv.vid) { vid = fv.vid; conf = fv.conf; }
  else if (fv.ask) { if (cur && fv.ask.includes(cur.id)) { vid = cur.id; conf = 'mid'; } else conf = 'none'; }   // v6.1: a renewal or not? the user decides
  else if (fv.add) add = { plate: plateOnly(v.plate, v.province), ym: fv.ym || ymForVehicle(v, today) };
  else if (cur) { vid = cur.id; conf = 'mid'; }   // the AI found no plate / chassis: the file keeps its vehicle
  else conf = 'none';
  if (v.plate && (n.conf?.plate ?? 1) < 0.6) conf = 'low';   // a blurred plate is never trusted
  if (!slot) conf = 'none';
  const veh = vid ? list.find(x => x.id === vid) : add;
  const name = veh && slot ? vehicleFileName({ vehicle: veh, customer: c, slot, ext: extOf(f.name) }) : '';
  return { slot, vid, add, name, conf };
}
export { safeName };

/** Same normalized plate for one customer, across all months, including the legacy record. */
export function findDupes(customers, vehicles) {
  return customers.flatMap(c => {
    const groups = new Map();
    for (const v of vehiclesOf(c, vehicles)) {
      const key = plateKey(v.plate);
      if (key) { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(v); }
    }
    return [...groups.values()].filter(items => items.length > 1).map(items => ({ cid: c.id, plate: items[0].plate, items }));
  });
}
