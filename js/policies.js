// v6.1: what a document may write on a vehicle, and where a batch of documents goes. Pure functions (no DOM).
//
//   Motor policy  = the source of truth: vehicle data + the Motor fields.
//   พ.ร.บ.         = only its own fields (number, insurer, start, end, premium).
//   Non-Motor     = only the fields of its own kind.
//   No Motor policy yet: a พ.ร.บ. / Non-Motor policy also fills EMPTY plate, VIN and brand, marked in `basicFrom`.
//   A batch is always worked out from all its files together, in a fixed order, so the order of the files never matters.
import { VFIELDS, FILE_SLOTS, polKeys, policyOf, hasMotor, motorIsPrb, samePolicy, plateKey, vinKey, nameKey, ymForVehicle, slotFromAi, findCustomer, findVehicle, allVehicles, vehiclesOf, batchHint } from './vehicles.js';
import { diff } from './ai.js';
import { isPrbDoc } from './prb.js';
import { PTYPES, NMTYPES, aiTypeOf } from './sections.js';
import { plateOnly } from './naming.js';

export const BASICS = ['plate', 'vin', 'brand'];
/** 'c:id' | 'c:cert' | 'c:nm': customer-level folders (no vehicle) */
export const isC = s => /^c:(id|cert|nm)$/.test(String(s || ''));
/** ID card / company certificate read by the AI → the customer-level folder (shown on the review screen first) */
export function cslotFromAi(n) {
  if (!n) return '';
  if (['id', 'cert'].includes(n.cslot)) return 'c:' + n.cslot;
  if (n.docType === 'id_card') return 'c:id';
  if (/หนังสือรับรอง|company certificate|certificate of (incorporation|registration)|DBD/i.test(`${n.docName || ''} ${n.values?.docName || ''}`)) return 'c:cert';
  return '';
}

/** Which insurance a document is: { kind: 'motor' | 'prb' | 'nonmotor' | '', nm }. A พ.ร.บ. is never read as Motor. */
export function docKind(n, slot, { ptype = '', nmtype = '' } = {}) {
  if (!n || !['1', '2', '3'].includes(slot)) return { kind: '', nm: '' };
  const byAi = aiTypeOf(n);
  const kind = isPrbDoc(n) || slot === '3' ? 'prb' : (ptype || byAi.ptype) === 'nonmotor' || slot === '2' ? 'nonmotor' : 'motor';
  const nm = kind !== 'nonmotor' ? '' : NMTYPES.includes(nmtype) ? nmtype : byAi.nmtype || (slot === '2' ? 'carrier' : 'other');
  return { kind, nm };
}
/** The document's own policy: { no, insurer, start, end, premium } + conf / note per part */
export function docPolicy(n, kind) {
  const v = n?.values || {}, c = n?.conf || {}, bad = n?.notes || {};
  const total = kind === 'prb' && n?.prb?.total != null ? String(n.prb.total) : '';
  return {
    no: v.policyNo || (kind === 'prb' ? n?.prb?.prbNo || '' : ''), insurer: v.insurer || '', start: v.policyStart || '', end: v.policyExpiry || '', premium: total || v.premium || '',
    conf: { no: c.policyNo ?? 0.7, insurer: c.insurer ?? 0, start: c.policyStart ?? 0, end: c.policyExpiry ?? 0, premium: total ? 0.9 : c.premium ?? 0 },
    note: { no: bad.policyNo || '', insurer: bad.insurer || '', start: bad.policyStart || '', end: bad.policyExpiry || '', premium: total ? '' : bad.premium || '' },
  };
}
const markOf = v => { const [by, keys = ''] = String(v?.basicFrom || '').split(':'); return { by, keys: keys.split(',').filter(Boolean) }; };
/** Did this basic field come from a พ.ร.บ. / Non-Motor policy? '' | 'prb' | 'nonmotor' */
export const basicFrom = (v, k) => { const m = markOf(v); return m.keys.includes(k) ? m.by : ''; };
/** The new mark after `keys` were written by `kind` ('' = Motor, a person or another document: the mark goes away) */
export function markBasics(v, keys, kind = '') {
  const m = markOf(v), own = kind === 'prb' || kind === 'nonmotor';
  const rest = m.keys.filter(k => !keys.includes(k)), add = own ? keys.filter(k => BASICS.includes(k)) : [];
  const all = [...new Set([...rest, ...add])];
  return all.length ? `${add.length ? kind : m.by}:${all.join(',')}` : '';
}

/**
 * "old value -> new value" for an existing vehicle, from one document: [{ key, old, new, conf, note, on, rank }].
 * rank: Motor 3, other documents 2, basics from a พ.ร.บ. / Non-Motor policy 1 (the highest rank wins in a batch).
 * motorHere: a Motor policy of the same batch goes to this vehicle.
 * A พ.ร.บ. of another year is never offered over the one that is there: { other: true } on the returned list.
 */
export function policyDiff(v, n, { slot = '', ptype = '', nmtype = '', motorHere = false } = {}) {
  const { kind, nm } = docKind(n, slot, { ptype, nmtype });
  if (!kind) {
    const folder = slot === '5.2' ? 'prev' : slot === '5.4' ? 'pay' : 'policy';
    const motor = motorHere || hasMotor(v);
    return diff(v, n, folder).filter(d => VFIELDS.includes(d.key) && d.key !== 'plate').map(d => ({ ...d, on: d.on && !(motor && d.old), rank: 2, by: '' }));
  }
  if (kind === 'motor') {
    const out = diff(v, n, 'policy').filter(d => VFIELDS.includes(d.key) && d.key !== 'plate').map(d => ({ ...d, on: d.on || !!basicFrom(v, d.key), rank: 3, by: '' }));
    // an old record with its พ.ร.บ. in the Motor fields: the พ.ร.บ. moves to its own fields before Motor takes its place
    if (motorIsPrb(v) && out.length) {
      const was = policyOf(v, 'motor'), now = policyOf(v, 'prb'), K = polKeys('prb');
      if (!now.no && !now.start && !now.end) for (const k of Object.keys(K)) if (was[k]) out.push({ key: K[k], old: now[k], new: was[k], conf: 1, note: '', on: true, rank: 3, by: '' });
    }
    return out;
  }
  const K = polKeys(kind, nm), doc = docPolicy(n, kind), own = policyOf(v, kind, nm), out = [];
  const has = !!(own.no || own.start || own.end);
  if (has && samePolicy(own, doc) !== true) out.other = true;
  else for (const k of Object.keys(K)) {
    if (!doc[k] || own[k].trim().toLowerCase() === doc[k].trim().toLowerCase()) continue;
    out.push({ key: K[k], old: own[k], new: doc[k], conf: doc.conf[k], note: doc.note[k], on: !doc.note[k] && (!own[k] || doc.conf[k] >= 0.75), rank: 3, by: kind });
  }
  if (!motorHere && !hasMotor(v)) for (const k of BASICS) {
    const x = n.values?.[k];
    if (x && !v?.[k]) out.push({ key: k, old: '', new: x, conf: n.conf?.[k] ?? 0, note: n.notes?.[k] || '', on: true, rank: 1, by: kind });
  }
  return out;
}
/** The best "old -> new" row per field of several documents: rank, then confidence (then the fixed document order) */
export function bestDiff(best, k, d) {
  if (!best[k] || d.rank > best[k].rank || (d.rank === best[k].rank && d.conf > best[k].conf)) best[k] = d;
}
/** The ticked rows of one vehicle -> the fields to save (with the new basicFrom mark) */
export function fieldsToSave(v, rows) {
  const out = {};
  let mark = v?.basicFrom || '';
  for (const d of rows) { out[d.key] = d.new; if (BASICS.includes(d.key)) mark = markBasics({ basicFrom: mark }, [d.key], d.by); }
  if (mark !== (v?.basicFrom || '')) out.basicFrom = mark;
  return out;
}

/** Data of a NEW vehicle from all its documents [{ n, slot, ptype, nmtype }], already in the fixed order (docRank) */
export function composeVehicle(docs) {
  const data = {}, kinds = docs.map(d => docKind(d.n, d.slot, d).kind), motor = kinds.includes('motor');
  const fill = (k, x) => { if (x && !data[k]) data[k] = x; };
  docs.forEach((d, i) => {
    const v = d.n?.values || {};
    if (kinds[i] === 'motor') for (const k of VFIELDS) fill(k, v[k]);
    else if (!kinds[i]) for (const k of ['plate', 'province', 'brand', 'model', 'year', 'color', 'body', 'vin', 'engineNo']) fill(k, v[k]);
  });
  docs.forEach((d, i) => {
    if (kinds[i] !== 'prb' && kinds[i] !== 'nonmotor') return;
    const { nm } = docKind(d.n, d.slot, d), K = polKeys(kinds[i], nm), doc = docPolicy(d.n, kinds[i]), own = policyOf(data, kinds[i], nm);
    if (!(own.no || own.start || own.end) || samePolicy(own, doc) === true) for (const k of Object.keys(K)) if (!doc.note[k]) fill(K[k], doc[k]);
    if (motor) return;
    const add = BASICS.filter(k => d.n.values?.[k] && !data[k]);
    for (const k of add) data[k] = d.n.values[k];
    if (add.length) data.basicFrom = markBasics(data, add, kinds[i]);
  });
  return data;
}

/** The fixed order in which the documents of a batch are worked out: Motor, Non-Motor, พ.ร.บ., other papers */
const RANK = { motor: 0, nonmotor: 1, prb: 2 };
export function docRank(a, b) {
  const key = it => { const v = it.n?.values || {}; return [RANK[docKind(it.n, it.slot, it).kind] ?? (v.plate || v.vin ? 3 : 4), v.policyStart || '9', plateKey(v.plate), vinKey(v.vin), v.policyNo || '', it.slot || '', it.file?.name || it.f?.name || it.name || '']; };
  const x = key(a), y = key(b);
  for (let i = 0; i < x.length; i++) { const d = i ? String(x[i]).localeCompare(String(y[i])) : x[0] - y[0]; if (d) return d; }
  return 0;
}
const CONF_RANK = { none: 0, hint: 1, low: 1, new: 2, mid: 2, high: 3 };
export function rowConf(it) {
  if (it.conf === 'hint' && !it.picked.cid && !it.picked.veh) return 'hint';
  const r = Math.min(CONF_RANK[it.picked.cid ? 'high' : it.cconf] ?? 0, CONF_RANK[it.picked.veh || isC(it.slot) ? 'high' : it.vconf] ?? 0, CONF_RANK[it.picked.slot ? 'high' : it.sconf] ?? 0);
  return ['none', 'low', 'mid', 'high'][r];
}
const CUST_DOC = v => ({ name: v.name || v.insuredName || '', nameEn: v.nameEn || '', phone: v.phone || '', idNo: v.idNo || '', address: v.address || '' });

/**
 * Customer, vehicle and folder of every upload row, worked out again from ALL rows whenever something is new (a file was
 * read, the user chose something). What the user picked is never changed. Changes the rows and u.newCust / u.newVeh:
 *   newVeh[key] = { key, cid, ym, ok, data, edit }: data = from the documents, edit = typed by the user (wins).
 * u: { items, newCust, newVeh, fixedCid, smart }, today = ISO date.
 */
export function planBatch(u, { customers, vehicles, today }) {
  const oldV = u.newVeh, oldC = u.newCust, real = allVehicles(customers, vehicles);
  const live = u.items.filter(it => !it.done);
  u.newVeh = {}; u.newCust = {};
  const keepC = k => { if (oldC[k]) u.newCust[k] ||= oldC[k]; }, keepV = k => { if (oldV[k]) { u.newVeh[k] ||= { ...oldV[k], docs: [] }; if (oldV[k].cid.startsWith('C:')) keepC(oldV[k].cid.slice(2)); } };
  for (const it of u.items) {
    if (it.done || it.picked.cid) { if (it.cid?.startsWith('C:')) keepC(it.cid.slice(2)); }
    if (it.done || it.picked.veh) { if (it.vkey?.startsWith('N:')) keepV(it.vkey.slice(2)); }
  }
  // what the documents say on their own: folder and insurance type
  for (const it of live) {
    if (it.n && !it.picked.slot) { const s = cslotFromAi(it.n) || slotFromAi(it.n, today); if (s) { it.slot = s; it.sconf = FILE_SLOTS.includes(it.n.slot) ? 'high' : 'mid'; } }
    if (it.n && !it.picked.ptype) { const s = aiTypeOf(it.n); it.ptype = PTYPES.includes(s.ptype) ? s.ptype : ''; it.nmtype = s.nmtype; it.ptAi = !!s.ptype; }
    it.ask = null; it.renew = ''; it.nameDiff = ''; it.how = ''; it.other = false;
    if (!it.picked.cid) { it.cid = u.fixedCid || ''; it.cconf = u.fixedCid ? 'high' : 'none'; }
    if (!it.picked.veh) { it.vkey = it.vid0 || ''; it.vconf = it.vid0 ? 'high' : 'none'; }
    if (it.conf === 'hint') it.conf = 'none';
  }
  const rows = [...live].sort(docRank);
  const samePlate = (a, b) => (vinKey(a.vin).length >= 6 && vinKey(a.vin) === vinKey(b.vin)) || (plateKey(a.plate).length >= 3 && plateKey(a.plate) === plateKey(b.plate));
  // a พ.ร.บ. from the Smart upload goes to its vehicle when that vehicle is known (here or in this batch), else to the พ.ร.บ. section
  if (u.smart) for (const it of rows) if (isPrbDoc(it.n) && !it.routePicked) {
    const v = it.n.values || {};
    it.prbRoute = !real.some(x => samePlate(x, v)) && !rows.some(r => r !== it && r.n && !isPrbDoc(r.n) && !isC(r.slot) && samePlate(r.n.values || {}, v));
  }
  const seen = [];   // rows of this batch that already have a customer
  for (const it of rows) {
    if (it.prbRoute || !it.n) continue;
    const v = it.n.values || {}, dn = v.insuredName || v.name || '';
    const diffName = c => c && nameKey(dn).length >= 3 && ![c.name, c.nameEn, c.nick].some(x => x && nameKey(x) === nameKey(dn)) ? dn : '';
    if (!it.picked.cid && !u.fixedCid) {
      const m = findCustomer(v, customers, real), b = seen.find(r => samePlate(r.n.values || {}, v));
      if (m && !(b && m.how === 'name')) { it.cid = m.cid; it.cconf = m.conf; it.how = m.how; }
      else if (b) { it.cid = b.cid; it.cconf = 'mid'; it.how = 'plate'; }
      else if (dn) {
        const key = nameKey(dn) || 'x' + Object.keys(u.newCust).length;
        u.newCust[key] ||= { key, ok: oldC[key]?.ok || false, edit: oldC[key]?.edit || {}, data: CUST_DOC(v) };
        it.cid = 'C:' + key; it.cconf = 'new'; it.how = 'new';
      }
      // found by plate / chassis, but the document names someone else (e.g. a พ.ร.บ. of a company): never silently
      if (it.how === 'vin' || it.how === 'plate') {
        const c = it.cid.startsWith('C:') ? u.newCust[it.cid.slice(2)]?.data : customers.find(x => x.id === it.cid);
        it.nameDiff = diffName(c); if (it.nameDiff) it.cconf = 'low';
      }
    } else if (u.fixedCid && !it.picked.cid) it.nameDiff = diffName(customers.find(x => x.id === u.fixedCid));
    if (it.cid?.startsWith('C:') && !isPrbDoc(it.n)) { const d = u.newCust[it.cid.slice(2)]; if (d && nameKey(d.data.name) === nameKey(dn)) for (const [k, x] of Object.entries(CUST_DOC(v))) if (x && !d.data[k]) d.data[k] = x; }
    if (it.cid) seen.push(it);
    if (!it.cid || isC(it.slot)) continue;
    const kind = docKind(it.n, it.slot, it), doc = docPolicy(it.n, kind.kind);
    if (!it.picked.veh) {
      const f = findVehicle(v, kind.kind === 'nonmotor' ? '2' : kind.kind === 'prb' ? '3' : it.slot, choices(u, it.cid, customers, vehicles), { ...doc, nm: kind.nm || undefined });
      if (f.vid) { it.vkey = f.vid; it.vconf = f.conf; }
      else if (f.ask) { it.vkey = ''; it.vconf = 'none'; it.ask = { ids: f.ask, ym: f.ym || ymForVehicle(v, today) }; }
      else if (f.add) { it.vkey = newVehicle(u, oldV, it.cid, v, f.ym || ymForVehicle(v, today)); it.vconf = 'new'; it.renew = f.renew || ''; }
    }
    if (it.vkey?.startsWith('N:')) { const n = u.newVeh[it.vkey.slice(2)]; if (n) { n.docs.push(it); refresh(n); } }
  }
  for (const it of live) it.conf = rowConf(it);
  batchHint(rows.filter(it => !it.prbRoute && !it.ask));
  for (const c of Object.values(u.newCust)) Object.assign(c.data, c.edit);
  return u;
}
function refresh(n) {
  const base = { plate: n.seed?.plate || '' };
  const { ym, ...edit } = n.edit;
  n.data = { ...(n.manual ? base : {}), ...composeVehicle(n.docs), ...edit };
  if (n.data.plate) n.data.plate = plateOnly(n.data.plate, n.data.province);
}
/** A new vehicle (or next year's renewal) suggested from the documents; its box still has to be ticked by the user */
export function newVehicle(u, old, cid, v, ym, manual = false) {
  const pk = plateKey(plateOnly(v.plate, v.province));
  const key = cid + '|' + (pk || 'np' + Object.keys(u.newVeh).length) + '|' + ym;
  if (!u.newVeh[key]) {
    // the month of this vehicle changed because another file arrived: what the user typed stays, the box is ticked again
    const was = old[key] || Object.values(old).find(o => o.cid === cid && plateKey(o.seed.plate) === pk && !u.newVeh[o.key]);
    u.newVeh[key] = { key, cid, ym: was?.edit?.ym || ym, ok: was?.key === key ? was.ok : false, edit: was?.edit || {}, seed: { plate: plateOnly(v.plate, v.province) }, manual, docs: [], data: {} };
    refresh(u.newVeh[key]);
  }
  return 'N:' + key;
}
/** Vehicle choices for a customer: records + legacy + new ones of this upload ("N:<key>") */
export function choices(u, cid, customers, vehicles) {
  if (!cid) return [];
  const c = customers.find(x => x.id === cid);
  const list = c ? vehiclesOf(c, vehicles).map(v => ({ ...v })) : [];
  for (const n of Object.values(u.newVeh)) if (n.cid === cid) list.push({ ...n.data, id: 'N:' + n.key, ym: n.ym, isNew: true });
  return list;
}
