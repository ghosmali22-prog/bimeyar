// v6.2 prospects + quotations (ใบเสนอราคา): pure helpers, same rules as the block in backend/Code.gs (tests/quotes.test.mjs compares both).
// A quotation belongs to a prospect (pid) or a customer (cid). `items` is stored as a JSON string. Amounts "1234.50", totals in satang.
import { cleanAmount, satangOf } from './income.js';
import { parseDate } from './dates.js';
import { plateKey } from './vehicles.js';

export const DEAL_STATUS = ['waiting', 'bought', 'lost'];
export const PTYPES = ['motor', 'nonmotor', 'prb'];
const PCAPS = { name: 120, phone: 40, lineId: 60, plate: 40, vehicle: 80, ptype: 12, start: 'date', note: 500, status: 10 };
const QCAPS = { name: 200, address: 300, plate: 80, vehicle: 120, ptype: 12, start: 'date', issue: 'date', note: 600 };
export const PROSPECT_KEYS = Object.keys(PCAPS);
export const QUOTE_KEYS = [...Object.keys(QCAPS), 'validDays', 'mode', 'items', 'status'];
export const VALID_DAYS = 30;
export const MAX_ITEMS = 10;

const text = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
function pick(x, caps) {
  x = x && typeof x === 'object' ? x : {};
  const out = {};
  for (const [k, cap] of Object.entries(caps)) out[k] = cap === 'date' ? parseDate(x[k]) || '' : k === 'note' || k === 'address' ? text(x[k], cap) : text(x[k], cap).replace(/\n/g, ' ');
  out.ptype = PTYPES.includes(out.ptype) ? out.ptype : 'motor';
  return out;
}
export function cleanProspect(x) {
  const out = pick(x, PCAPS);
  if (!DEAL_STATUS.includes(out.status)) out.status = 'waiting';
  return out.name ? out : null;
}
export function cleanItems(list) {
  const m = v => { const a = cleanAmount(v); return a[0] === '-' ? '' : a; }, s = (v, n) => text(v, n).replace(/\n/g, ' ');
  return (Array.isArray(list) ? list : []).slice(0, MAX_ITEMS).map(r => ({ insurer: s(r?.insurer, 160), cls: s(r?.cls, 60), cover: m(r?.cover), ded: m(r?.ded), price: m(r?.price), remark: s(r?.remark, 160) }))
    .filter(r => Object.values(r).some(Boolean));
}
export function cleanQuote(x) {
  const out = pick(x, QCAPS), days = Number(x?.validDays), items = cleanItems(x?.items);
  out.validDays = Number.isInteger(days) && days >= 1 && days <= 365 ? days : VALID_DAYS;
  out.mode = x?.mode === 'compare' ? 'compare' : 'single';
  if (!out.name || !out.issue || !items.length || items.some(r => !r.price)) return null;
  return { ...out, items: JSON.stringify(items) };
}
export function itemsOf(q) { try { const a = Array.isArray(q?.items) ? q.items : JSON.parse(q?.items || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
/** Total in satang; null when several insurers are compared (there is no sum to pay) */
export const quoteTotal = q => q.mode === 'compare' ? null : itemsOf(q).reduce((s, r) => s + satangOf(r.price), 0);
export function nextQuoteNo(seq, issue, used = new Set()) {
  const year = +issue.slice(0, 4) + 543; let n = +(seq?.[year] || 0), no;
  do { no = `QT-${year}-${String(++n).padStart(4, '0')}`; } while (used.has(no));
  return { no, seq: { ...seq, [year]: n } };
}

/* ---------- dates ---------- */
const utc = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const addDay = (iso, n) => new Date(utc(iso) + n * 864e5).toISOString().slice(0, 10);
const yearsOn = (iso, n) => { const y = +iso.slice(0, 4) + n, md = iso.slice(5); return `${y}-${md === '02-29' && !(y % 4 === 0 && (y % 100 || y % 400 === 0)) ? '02-28' : md}`; };
export const validUntil = q => addDay(q.issue, +q.validDays || VALID_DAYS);
export const REMIND_DAYS = 30;
/** Next year's reminder: { due, days } from 30 days before the anniversary until 30 days after it, else null */
export function anniversary(base, today) {
  if (!base) return null;
  for (let n = Math.max(1, +today.slice(0, 4) - +base.slice(0, 4) - 1); ; n++) {
    const due = yearsOn(base, n);
    if (addDay(due, REMIND_DAYS) < today) continue;
    return addDay(due, -REMIND_DAYS) <= today ? { due, days: Math.round((utc(due) - utc(today)) / 864e5) } : null;
  }
}
const byNew = (a, b) => b.issue.localeCompare(a.issue) || String(b.at).localeCompare(String(a.at));
/** One "deal" = a prospect with its quotations, or the quotations of a customer for one plate + insurance type */
export function dealsOf(prospects, quotes) {
  const out = prospects.map(p => { const qs = quotes.filter(q => q.pid === p.id).sort(byNew); return { key: p.id, p, name: p.name, plate: p.plate, ptype: p.ptype, status: p.status, quotes: qs, base: qs[0]?.start || p.start || qs[0]?.issue || String(p.at || '').slice(0, 10) }; });
  const groups = new Map();
  for (const q of quotes.filter(q => q.cid && !q.pid)) { const k = [q.cid, plateKey(q.plate), q.ptype].join('|'); groups.set(k, [...(groups.get(k) || []), q]); }
  for (const [key, list] of groups) {
    list.sort(byNew);
    const q = list[0], season = list.filter(z => z.issue >= addDay(q.issue, -180));   // this year's offers; last year's do not count
    out.push({ key, cid: q.cid, name: q.name, plate: q.plate, ptype: q.ptype, status: season.some(z => z.status === 'bought') ? 'bought' : q.status, quotes: list, base: q.start || q.issue });
  }
  return out;
}
/** For the dashboard: waiting but no longer valid (decide!), and "not bought" whose anniversary is near */
export function quoteAlerts(deals, today) {
  const decide = [], again = [];
  for (const d of deals) {
    if (d.status === 'waiting' && d.quotes.length) { const until = d.quotes.map(validUntil).sort().at(-1); if (until < today) decide.push({ ...d, until }); }
    if (d.status === 'lost') { const a = anniversary(d.base, today); if (a) again.push({ ...d, ...a }); }
  }
  return { decide: decide.sort((a, b) => a.until.localeCompare(b.until)), again: again.sort((a, b) => a.due.localeCompare(b.due)), waiting: deals.filter(d => d.status === 'waiting').length };
}

/* ---------- "Convert to customer": Motor, Non-Motor and พ.ร.บ. have separate start dates ---------- */
/** The vehicle fields of the confirmed start dates { motor, nonmotor, prb } (same rule as prospectVehicle in Code.gs) */
const START_KEY = { motor: 'policyStart', nonmotor: 'nmOtherStart', prb: 'prbStart' };
export const startFields = starts => Object.fromEntries(PTYPES.filter(k => parseDate(starts?.[k])).map(k => [START_KEY[k], parseDate(starts[k])]));
/** What the form shows first: the prospect's own type + date, else / for the other types the newest quotation of that type */
export function startsOf(p, quotes) {
  const mine = quotes.filter(q => q.pid === p.id && q.start).sort(byNew);
  return Object.fromEntries(PTYPES.map(k => [k, (k === p.ptype && p.start) || mine.find(q => q.ptype === k)?.start || '']));
}

/* ---------- duplicate check before "Convert to customer" ---------- */
const nameKey = s => String(s || '').toLowerCase().replace(/^(คุณ|นาย|นางสาว|นาง|บริษัท|บจก\.?|mrs?\.?\s|ms\.?\s)/, '').replace(/(จำกัด|\(มหาชน\)|co\.?,?\s*ltd\.?)/g, '').replace(/[\s.,\-]/g, '');
const phones = s => (String(s || '').match(/[\d+][\d\s\-]{7,}/g) || []).map(x => x.replace(/\D/g, '').slice(-9)).filter(x => x.length === 9);
const lineKey = s => String(s || '').toLowerCase().replace(/[\s@]/g, '');
export function prospectMatches(p, customers, vehicles) {
  return customers.map(c => {
    const why = [], plates = [c.plate, ...vehicles.filter(v => v.customerId === c.id).map(v => v.plate)].map(plateKey);
    if (nameKey(p.name) && nameKey(p.name) === nameKey(c.name)) why.push('name');
    if (phones(p.phone).some(x => [...phones(c.phone), ...phones(c.contact2)].includes(x))) why.push('phone');
    if (lineKey(p.lineId) && lineKey(p.lineId) === lineKey(c.lineId)) why.push('lineId');
    if (plateKey(p.plate) && plates.includes(plateKey(p.plate))) why.push('plate');
    return { id: c.id, name: c.name, no: c.no, why };
  }).filter(c => c.why.length).sort((a, b) => b.why.length - a.why.length).slice(0, 10);
}
