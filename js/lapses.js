// v6.2 "Not renewed" (تمدید نکرد): pure rules, no page access. A mark (record `lapse`) points to ONE insurance (type + kind of
// Non-Motor) of one car; the policy itself is never changed. Lapse = { id, cid, vid, rowId, insuredId, vin, plate, province, vehicle, name,
// kind, nm, no, insurer, end, note, skip, at }. Everything below is worked out from the records each time, nothing is stored.
import { parseDate, addDays, cmpIso } from './dates.js';
import { plateKey, vinKey, policiesOf, motorIsPrb } from './vehicles.js';
import { kindOf, nmKindOf } from './sections.js';
import { plateOnly } from './naming.js';
import { anniversary, addDay } from './quotes.js';

const later = (a, b) => !!a && cmpIso(a, b) > 0;
const same = (a, b) => !!a && a === b;
const area = s => String(s || '').replace(/\s+/g, '').toLowerCase();
/** Is this the same car / person as the mark? o = { cid, vid, plate, province, vin, rowId }. A customer's mark never touches another customer. */
export function sameOwner(l, o) {
  if (l.cid && o.cid) return l.cid === o.cid && (l.vid ? l.vid === o.vid || same(plateKey(l.plate), plateKey(o.plate)) : !o.vid);
  if (same(l.rowId, o.rowId)) return true;
  const a = vinKey(l.vin), b = vinKey(o.vin);
  if (a.length >= 6 && b.length >= 6) return a === b;
  const pa = area(l.province), pb = area(o.province);   // the same number exists in several provinces
  return same(plateKey(l.plate), plateKey(o.plate)) && (!pa || !pb || pa === pb);
}
const sameType = (l, o) => l.kind === o.kind && (l.nm || '') === (o.nm || '');
const prbOwner = r => ({ kind: 'prb', nm: '', cid: '', vid: '', rowId: r.id || '', vin: r.vin, plate: plateOnly(r.plate, r.province), province: r.province, start: parseDate(r.start), end: parseDate(r.end) });

/** Every known policy with its dates, from the same sources as the page "Policies expiring" */
function policies({ vehicles = [], files = [], prbRows = [], legacy = {} }) {
  const byId = new Map(vehicles.map(v => [v.id, v])), out = [];
  for (const v of vehicles) for (const p of policiesOf(v)) out.push({ kind: p.kind, nm: p.nm, cid: v.customerId, vid: v.id, plate: v.plate, province: v.province, vin: v.vin, start: parseDate(p.start), end: parseDate(p.end) });
  for (const f of files) {
    const kind = kindOf(f), v = byId.get(f.vehicleId);
    if (f.invoice || !f.expiry || f.vslot === '5.2' || (kind !== 'nonmotor' && kind !== 'prb') || (f.vehicleId && !v)) continue;
    out.push({ kind, nm: kind === 'nonmotor' ? nmKindOf(f) : '', cid: f.customerId, vid: f.vehicleId || '', plate: v?.plate, province: v?.province, vin: v?.vin, start: '', end: parseDate(f.expiry) });
  }
  for (const [cid, end] of Object.entries(legacy)) out.push({ kind: 'motor', nm: '', cid, vid: '', start: '', end: parseDate(end) });
  for (const r of prbRows) out.push(prbOwner(r));
  return out;
}
/** A newer insurance of the same car and type: it ends later, or it has no end date yet but starts around / after the old end */
const newer = (l, p) => sameType(l, p) && (sameOwner(l, p) || (l.kind === 'motor' && l.cid && !l.vid && l.cid === p.cid)) && (later(p.end, l.end) || (!p.end && later(p.start, addDays(l.end, -90))));

/**
 * The marks that still count: the customer, the car or the พ.ร.บ. row is still there and nothing newer was saved.
 * d = { customers, vehicles, files, prbRows, legacy (customer id → end date of old policy files), prbReady }
 */
export function openLapses(lapses, d) {
  if (!lapses?.length) return [];
  const all = policies(d), cs = new Map((d.customers || []).map(c => [c.id, c])), out = [];
  for (let l of [...lapses].sort((a, b) => String(b.end).localeCompare(String(a.end)))) {
    if (!l.end) continue;
    if (l.cid) {
      const c = cs.get(l.cid); if (!c) continue;
      const mine = d.vehicles.filter(v => v.customerId === l.cid);
      if (l.vid && !mine.some(v => v.id === l.vid) && l.vid === 'L:' + l.cid && c.legacyHidden) l = { ...l, vid: c.legacyHidden };   // "vehicle #1" became a real record
      if (l.vid && !mine.some(v => sameOwner(l, { cid: l.cid, vid: v.id, plate: v.plate }))) continue;
    } else if (d.prbReady && !(d.prbRows || []).some(r => sameOwner(l, prbOwner(r)))) continue;
    if (all.some(p => newer(l, p)) || out.some(o => sameType(o, l) && sameOwner(l, o))) continue;
    out.push(l);
  }
  return out;
}
/** The open mark that takes this row out of the lists. x = a row of expiringAll(), v = its vehicle */
export const lapseOf = (open, x, v) => open.find(l => sameType(l, x) && later(addDays(l.end, 1), parseDate(x.exp)) &&
  sameOwner(l, { cid: x.cid, vid: x.vid, plate: v?.plate ?? plateOnly(x.row?.plate, x.row?.province), province: v?.province || x.row?.province, vin: v?.vin || x.row?.vin, rowId: x.row?.id }));
/** The same for the end date in the Motor fields of a vehicle (an old พ.ร.บ. can stand there) */
export const lapseOfVehicle = (open, v) => open.length ? lapseOf(open, { kind: motorIsPrb(v) ? 'prb' : 'motor', nm: '', cid: v.customerId, vid: v.id, exp: v.policyExpiry }, v) : undefined;

/** The quotations made for a mark. Non-Motor has several kinds, so there only a quotation made from the mark itself counts. */
const dealFor = (l, z) => z.p?.lid === l.id || z.quotes.some(q => q.lid === l.id) ||
  (l.kind !== 'nonmotor' && !!l.cid && (z.cid || z.p?.cid) === l.cid && z.ptype === l.kind && same(plateKey(z.plate), plateKey(l.plate)));
export const dealsFor = (l, deals) => deals.filter(z => dealFor(l, z));
/**
 * Yearly reminder, 30 days before (until 30 days after) the anniversary of the end date: [{ l, due, days }].
 * Quiet this year when "still did not buy" was pressed (skip) or a quotation of this season is on its way / decided.
 */
export function lapseAlerts(open, deals, today) {
  return open.map(l => ({ l, ...anniversary(l.end, today) })).filter(a => a.due && !(a.l.skip && a.l.skip >= a.due) &&
    !dealsFor(a.l, deals).some(z => (z.quotes[0]?.issue || String(z.p?.at || '').slice(0, 10)) >= addDay(a.due, z.status === 'lost' ? -60 : -180)))
    .sort((a, b) => a.due.localeCompare(b.due));
}
/** First "cover starts" of a new quotation: the coming anniversary, else the end date when it is not over yet */
export const nextStart = (l, today) => { const a = anniversary(l.end, today); return a && a.due >= today ? a.due : l.end >= today ? l.end : ''; };
