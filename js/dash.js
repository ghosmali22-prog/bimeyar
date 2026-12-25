// Dashboard calculations only: never mutate or persist the supplied records.
import { parseDate, addDays, daysBetween, cmpIso, monthStart, yearLooksWrong } from './dates.js';
import { latestOf, vehiclesOf, plateKey, vinKey, policiesOf, motorIsPrb, samePolicy, bestRecord } from './vehicles.js';
import { kindOf, nmKindOf } from './sections.js';
import { latinDigits } from './validate.js';
import { plateOnly } from './naming.js';

export function payDue(vehicle) {
  const raw = vehicle.payDays;
  const n = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : NaN;
  const days = Number.isInteger(n) && n >= 1 && n <= 365 ? n : 30;
  return { due: addDays(vehicle.policyStart, days), days, paid: vehicle.paid === '1' };
}

export function paymentItems(customers, vehicles, today) {
  const items = [];
  for (const c of customers) for (const v of latestOf(vehiclesOf(c, vehicles))) {
    const { due, paid } = payDue(v);
    if (paid || !due) continue;
    const d = daysBetween(today, due);
    if (!Number.isFinite(d) || d < -60) continue;
    items.push({ c, v, due, d, state: d < 0 ? 'overdue' : d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'upcoming' });
  }
  return items.sort((a, b) => cmpIso(a.due, b.due));
}

export function paymentBuckets(items, today, weeks = 8) {
  const bucket = (offset, length) => {
    const start = addDays(today, offset), end = addDays(start, length - 1);
    const rows = items.filter(x => cmpIso(x.due, start) >= 0 && cmpIso(x.due, end) <= 0);
    return { start, end, n: rows.length, rows };
  };
  const overdueRows = items.filter(x => cmpIso(x.due, today) < 0);
  return { overdue: overdueRows.length, overdueRows,
    weeks: Array.from({ length: weeks }, (_, i) => bucket(i * 7, 7)),
    days: Array.from({ length: 14 }, (_, i) => bucket(i, 1)) };
}

/* ---------- v5.1 dashboard ---------- */
/** "morning" | "afternoon" | "evening" for the greeting (night counts as evening). */
export function greetingOf(hour) { return hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening'; }

/** Payments still to pay whose due date is in the current calendar month (not overdue). */
export function payThisMonth(items, today) { return items.filter(x => x.d >= 0 && String(x.due).slice(0, 7) === String(today).slice(0, 7)); }

const own = v => (v.customerId || '') + '|' + (plateKey(v.plate) || v.id);
/** The vehicle of a พ.ร.บ. section row: same chassis, else same plate; of several records the one of the same insurance year */
export function vehicleOfPrb(row, vehicles) {
  const vin = vinKey(row.vin), pk = plateKey(plateOnly(row.plate, row.province));
  let list = vin.length >= 6 ? vehicles.filter(v => vinKey(v.vin) === vin) : [];
  if (!list.length && pk.length >= 3) list = vehicles.filter(v => plateKey(v.plate) === pk && !(vin.length >= 6 && vinKey(v.vin).length >= 6));
  return list.length ? bestRecord({ start: parseDate(row.start), end: parseDate(row.end) }, list) : null;
}
/** v6.1: vehicle id -> its newest row of the พ.ร.บ. section (read only, nothing is copied) */
export function prbLinks(prbRows, vehicles) {
  const out = new Map();
  for (const row of prbRows) {
    const v = vehicleOfPrb(row, vehicles); if (!v) continue;
    if (!out.has(v.id) || cmpIso(parseDate(row.end), parseDate(out.get(v.id).end)) > 0) out.set(v.id, row);
  }
  return out;
}
/**
 * End dates of all three insurances together. The newest one per vehicle (customer + plate) and type counts, so a
 * renewed policy replaces the old one. Read only. Sources:
 *   Motor     = S.renew rows ({ c, v, exp, d });
 *   Non-Motor = the vehicle's own fields per kind (v6.1), files with an expiry in folder 2 or the customer-level folder;
 *   พ.ร.บ.     = the vehicle's own fields (v6.1), an old พ.ร.บ. in the Motor fields, files of folder 3, and the พ.ร.บ.
 *               section rows (linked to the vehicle by chassis / plate; else they open the insured person).
 * v6.2 `hide(row, vehicle)`: rows marked "not renewed" (js/lapses.js) are left out of the rows AND of every count.
 * Returns { rows (sorted by days left), soon (0..days), expired (< 0), counts: { motor, nonmotor, prb } of `soon` }.
 */
export function expiringAll({ renew = [], vehicles = [], files = [], prbRows = [], today, days = 30, hide = null }) {
  const byId = new Map(vehicles.map(v => [v.id, v])), best = new Map(), rows = [];
  const put = (key, row) => {
    const exp = parseDate(row.exp); if (!exp) return;
    if (!best.has(key) || cmpIso(exp, best.get(key).exp) > 0) best.set(key, { ...row, exp, d: daysBetween(today, exp) });
  };
  for (const x of renew) if (!(x.v && motorIsPrb(x.v))) rows.push({ kind: 'motor', nm: '', cid: x.c?.id || '', vid: x.v?.id || '', no: x.v?.policyNo || '', insurer: x.v?.insurer || '', exp: x.exp, d: x.d });
  for (const v of vehicles) for (const p of policiesOf(v)) if (p.kind !== 'motor' && p.end)
    put(`${p.kind}|${p.nm}|${own(v)}`, { kind: p.kind, nm: p.nm, cid: v.customerId, vid: v.id, no: p.no, insurer: p.insurer, exp: p.end });
  for (const f of files) {
    const kind = kindOf(f), v = byId.get(f.vehicleId);
    if (f.invoice || !f.expiry || f.vslot === '5.2' || (kind !== 'nonmotor' && kind !== 'prb') || (f.vehicleId && vehicles.length && !v)) continue;
    const nm = kind === 'nonmotor' ? nmKindOf(f) : '', at = v ? own(v) : f.vehicleId ? 'v:' + f.vehicleId : 'c:' + f.customerId;
    // a file without its own kind of Non-Motor: already written in the vehicle's fields with the same end date
    if (nm && !f.nmtype && v && policiesOf(v).some(p => p.kind === 'nonmotor' && p.end === parseDate(f.expiry))) continue;
    put(`${kind}|${nm}|${at}`, { kind, nm, cid: f.customerId, vid: f.vehicleId || '', fid: f.id, exp: f.expiry });
  }
  for (const x of prbExpiring(prbRows, today).items) {
    const v = vehicleOfPrb(x.row, vehicles);
    put(v ? `prb||${own(v)}` : `prb|r|${x.row.id || x.row.vin || x.row.plate}`, { kind: 'prb', nm: '', cid: v?.customerId || '', vid: v?.id || '', insuredId: x.row.insuredId || '', row: x.row, no: x.row.policyNo || x.row.prbNo || '', insurer: x.row.insurer || '', exp: x.end });
  }
  const ok = [...rows, ...best.values()].filter(x => Number.isFinite(x.d) && !hide?.(x, byId.get(x.vid))).sort((a, b) => a.d - b.d);
  const soon = ok.filter(x => x.d >= 0 && x.d <= days), expired = ok.filter(x => x.d < 0);
  const counts = { motor: 0, nonmotor: 0, prb: 0 };
  for (const x of soon) counts[x.kind]++;
  return { rows: ok, soon, expired, counts };
}
/**
 * v6.1.1 the page "Policies expiring": rows of expiringAll() → filter by type and by time ('' | 'expired' | 'd30'),
 * expired first (the latest one on top), then the nearest end date. Counts of each filter follow the other filter.
 */
export const EXP_WINS = ['expired', 'd30', ''];
export function expiryPage(rows, { kind = '', win = '' } = {}) {
  const inKind = k => x => !k || x.kind === k, inWin = w => x => w === 'expired' ? x.d < 0 : w === 'd30' ? x.d >= 0 && x.d <= 30 : true;
  const list = rows.filter(inKind(kind)).filter(inWin(win)), near = (a, b) => a.d - b.d;
  const groups = [['expired', x => x.d < 0, (a, b) => b.d - a.d], ['d7', x => x.d >= 0 && x.d <= 7, near], ['d30', x => x.d > 7 && x.d <= 30, near], ['later', x => x.d > 30, near]]
    .map(([k, fn, by]) => ({ k, rows: list.filter(fn).sort(by) })).filter(g => g.rows.length);
  return {
    groups, n: list.length,
    kinds: Object.fromEntries(['', 'motor', 'nonmotor', 'prb'].map(k => [k, rows.filter(inWin(win)).filter(inKind(k)).length])),
    wins: Object.fromEntries(EXP_WINS.map(w => [w, rows.filter(inKind(kind)).filter(inWin(w)).length])),
  };
}
/**
 * v6.1 "to check": dates of the newest record of each vehicle that look wrong or are missing. Nothing is changed.
 * [{ vid, cid, why }], why = 'prbInMotor' (a พ.ร.บ. in the Motor fields) | 'samePrb' (Motor has the number or both dates
 * of the พ.ร.บ.) | 'order' (end not after start, or years later) | 'noEnd' (a policy without end date) |
 * 'prbNoDate' (a พ.ร.บ. file, but no end date anywhere).
 */
export function datesToCheck({ vehicles = [], files = [], prbRows = [] }) {
  const links = prbLinks(prbRows, vehicles), out = [];
  for (const v of latestOf(vehicles)) {
    const all = policiesOf(v), motor = all.find(p => p.kind === 'motor'), row = links.get(v.id);
    const prb = all.find(p => p.kind === 'prb') || (row ? { no: row.policyNo || '', start: parseDate(row.start), end: parseDate(row.end) } : null);
    const mine = files.filter(f => f.vehicleId === v.id && !f.invoice && f.vslot !== '5.2');
    const add = why => out.push({ vid: v.id, cid: v.customerId, why });
    if (motorIsPrb(v)) add('prbInMotor');
    else if (motor && prb && ((motor.no && prb.no && samePolicy(motor, prb)) || (motor.start && motor.end && motor.start === prb.start && motor.end === prb.end && !v.policyType))) add('samePrb');
    if (all.some(p => p.start && p.end && yearLooksWrong(p.start, p.end))) add('order');
    if (all.some(p => !p.end)) add('noEnd');
    else if (!prb?.end && mine.some(f => kindOf(f) === 'prb') && !mine.some(f => kindOf(f) === 'prb' && f.expiry)) add('prbNoDate');
  }
  return out;
}

export function prbExpiring(rows, today) {
  const newest = new Map();
  rows.forEach((row, i) => {
    const end = parseDate(row.end);
    if (!end) return;
    const vin = latinDigits(row.vin).replace(/\s+/g, '').toUpperCase();
    const plate = latinDigits(plateOnly(row.plate, row.province)).replace(/[\s.\-]/g, '').toLowerCase();
    const province = latinDigits(row.province).replace(/\s+/g, '').toLowerCase();
    const key = vin ? 'v:' + vin : plate ? 'p:' + plate + '|' + province : 'r:' + i;
    if (!newest.has(key) || cmpIso(end, newest.get(key).end) > 0)
      newest.set(key, { row, end, d: daysBetween(today, end) });
  });
  const items = [...newest.values()].sort((a, b) => cmpIso(a.end, b.end));
  const expired = items.filter(x => x.d < 0);
  const result = { items, expired, expiredRows: expired };
  for (const n of [7, 30, 60, 90]) result['d' + n] = items.filter(x => x.d >= 0 && x.d <= n).length;
  result.months = Array.from({ length: 6 }, (_, i) => {
    const ym = monthStart(today, i).slice(0, 7);
    const rows = items.filter(x => x.end.slice(0, 7) === ym);
    return { ym, n: rows.length, rows };
  });
  return result;
}
