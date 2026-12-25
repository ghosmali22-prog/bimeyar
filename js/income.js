// v6.2 net income per sale (ADMIN ONLY data; Code.gs enforces it). Pure helpers, same rules as the income block in backend/Code.gs
// (tests/income.test.mjs compares both). One record = one sale = one vehicle + one policy year; a renewal is a new record.
import { plateKey } from './vehicles.js';
import { latinDigits } from './validate.js';
import { parseDate } from './dates.js';

export const INCOME_TYPES = ['motor', 'nonmotor', 'prb'];
/** What an edit may change. Customer, vehicle, plate and name are snapshots: they stay when the vehicle is moved or deleted. */
export const INCOME_FIELDS = ['amount', 'date', 'ptype', 'note', 'policyNo', 'start', 'py'];

/** "1,234.5" → "1234.50"; '' when it is not a baht amount (or zero). A loss may be negative. */
export function cleanAmount(v) {
  const m = latinDigits(String(v ?? '')).replace(/[\s,฿]/g, '').match(/^(-?)0*(\d{1,10})(?:\.(\d{1,2}))?$/);
  if (!m || !+(m[2] + (m[3] || ''))) return '';
  return m[1] + m[2] + '.' + (m[3] || '').padEnd(2, '0');
}
/** integer satang */
export function satangOf(amount) { const s = cleanAmount(amount); return s ? Number(s.replace('.', '')) : 0; }
export function fmtSatang(n) {
  const a = Math.abs(n), w = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return (n < 0 ? '-' : '') + w + '.' + String(a % 100).padStart(2, '0');
}
const isoDate = v => parseDate(v) || '';
export function cleanIncome(x) {
  x = x && typeof x === 'object' ? x : {};
  const s = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
  const out = { amount: cleanAmount(x.amount), date: isoDate(x.date), ptype: INCOME_TYPES.includes(x.ptype) ? x.ptype : '', note: s(x.note, 500), policyNo: s(x.policyNo, 80).replace(/\n/g, ' '), start: isoDate(x.start) };
  out.py = (out.start || out.date).slice(0, 4);
  return out.amount && out.date && out.ptype ? out : null;
}
const noKey = s => String(s || '').replace(/[\s.\-/]/g, '').toLowerCase();
/** The same sale entered twice? Same policy number and year, or the same vehicle, insurance type and policy year. */
export function sameSale(a, b) {
  if (a.py !== b.py) return false;
  if (noKey(a.policyNo) && noKey(a.policyNo) === noKey(b.policyNo)) return true;
  return a.cid === b.cid && a.ptype === b.ptype && (a.vid === b.vid || (!!plateKey(a.plate) && plateKey(a.plate) === plateKey(b.plate)));
}
/** Income of one vehicle card: this record or the same plate of the same customer (all months and years), newest first */
export const incomeOfVehicle = (list, cid, v) => list.filter(r => r.vid === v.id || (r.cid === cid && !!plateKey(v.plate) && plateKey(r.plate) === plateKey(v.plate)))
  .sort((a, b) => b.py.localeCompare(a.py) || b.date.localeCompare(a.date));
/** Totals by the date of the income: { years: ['2026', …], months: [12 satang], total, n, types } for one year */
export function incomeTotals(list, year) {
  const out = { years: [...new Set(list.map(r => r.date.slice(0, 4)))].sort().reverse(), months: Array(12).fill(0), total: 0, n: 0, types: { motor: 0, nonmotor: 0, prb: 0 } };
  for (const r of list) {
    if (r.date.slice(0, 4) !== String(year)) continue;
    const a = satangOf(r.amount);
    out.months[+r.date.slice(5, 7) - 1] += a; out.total += a; out.n++; out.types[r.ptype] += a;
  }
  return out;
}
