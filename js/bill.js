// Pure billing helpers. Money is safe integer satang, except typed row inputs and toSatang.
import { addDays, parseDate, fmtDMY, ceToBe } from './dates.js';
import { plateOnly, buildName } from './naming.js';
import { latinDigits } from './validate.js';

export const DEFAULTS = Object.freeze({ vatRate: 7, creditDays: 30, reminderDays: 3, maxInst: 6 });
const bad = (key = 'bill.badAmount') => { throw Object.assign(new Error(key), { key }); };
const safe = n => { const v = Number(n); if (!Number.isSafeInteger(v)) bad(); return v; };
const amount = n => { if (!Number.isSafeInteger(n)) bad(); return BigInt(n); };
const positive = n => { const v = amount(n); if (v < 0n) bad(); return v; };
const sum = values => safe(values.reduce((s, v) => s + amount(v), 0n));
const halfUp = (n, d) => (n * 2n + d) / (2n * d);

// Expand numeric scientific notation as a decimal string; never multiply money as floats.
function decimal(v) {
  if (typeof v !== 'string' && typeof v !== 'number') bad();
  let s = latinDigits(v).replace(/[\s฿]/g, '');
  if (typeof v === 'number' && /e/i.test(s)) {
    const m = s.match(/^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
    if (!m) bad();
    const digits = m[1] + (m[2] || ''), point = m[1].length + Number(m[3]);
    s = point <= 0 ? '0.' + '0'.repeat(-point) + digits
      : point >= digits.length ? digits + '0'.repeat(point - digits.length)
        : digits.slice(0, point) + '.' + digits.slice(point);
  }
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?$|^\.\d+$/.test(s)) bad();
  const [whole, fraction = ''] = s.replace(/,/g, '').split('.');
  return [BigInt((whole || '0') + fraction), 10n ** BigInt(fraction.length)];
}

export function toSatang(v) {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const [n, d] = decimal(v);
  return safe(halfUp(n * 100n, d));
}

export function fmt(satang) {
  const n = amount(satang), a = n < 0n ? -n : n;
  return (n < 0n ? '-' : '') + String(a / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    + '.' + String(a % 100n).padStart(2, '0');
}

const DIGITS = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function thaiNumber(n, higher = false) {
  if (n >= 1000000n) return thaiNumber(n / 1000000n) + 'ล้าน' + thaiNumber(n % 1000000n, true);
  const s = String(n);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]), p = s.length - i - 1;
    if (!d) continue;
    out += p === 1 ? (d === 1 ? '' : d === 2 ? 'ยี่' : DIGITS[d]) + 'สิบ'
      : p === 0 && d === 1 && (higher || n > 1n) ? 'เอ็ด' : DIGITS[d] + PLACES[p];
  }
  return out;
}
export function bahtText(satang) {
  const n = amount(satang), a = n < 0n ? -n : n;
  if (!a) return 'ศูนย์บาทถ้วน';
  return (n < 0n ? 'ลบ' : '') + (a / 100n ? thaiNumber(a / 100n) + 'บาท' : '')
    + (a % 100n ? thaiNumber(a % 100n) + 'สตางค์' : 'ถ้วน');
}

export const stampOf = net => safe((positive(net) + 24999n) / 25000n * 100n);
export function vatOf(net, stamp, ratePercent = DEFAULTS.vatRate) {
  const [n, d] = decimal(ratePercent);
  return safe(halfUp((positive(net) + positive(stamp)) * n, d * 100n));
}
export const whtOf = (net, stamp) => vatOf(net, stamp, 1);

export function isCompanyName(name) {
  const s = String(name ?? '').trim();
  if (/^(?:นาย|นางสาว|นาง|น\.\s*ส\.|ดร\.|คุณ|เด็กชาย|เด็กหญิง|(?:Mr|Mrs|Ms|Miss)\b)/i.test(s)) return false;
  return /บริษัท|บจก\.?|บจ\.|บมจ\.?|หจก\.?|ห้างหุ้นส่วน|หสน\.?|\(\s*มหาชน\s*\)|มูลนิธิ|สมาคม|สหกรณ์|\b(?:Co\.?\s*,?\s*Ltd\.?|Company\s+Limited|PLC|Public\s+Company|Limited\s+Partnership|Ltd)\b/i.test(s);
}
export const policyNoShort = no => String(no ?? '').trim().replace(/^\d+-(?=[\s\S]*\/)/, '');
export const plateShort = (plate, province) => plateOnly(plate, province);

/** Printed amounts win. Each formula uses the selected amounts of its dependencies. */
export function rowCalc(row, { company = false, vatRate = DEFAULTS.vatRate } = {}) {
  const warn = [], typedNet = toSatang(row.net), net = typedNet ?? 0;
  if (typedNet == null) warn.push({ f: 'net' });
  const choose = (f, calc) => {
    const got = toSatang(row[f]);
    if (got != null && got !== calc) warn.push({ f, got, calc });
    return got ?? calc;
  };
  const stamp = choose('stamp', stampOf(net)), vat = choose('vat', vatOf(net, stamp, vatRate));
  const total = choose('total', sum([net, stamp, vat]));
  const wht = company ? choose('wht', whtOf(net, stamp)) : 0;
  const calc = sum([total, -wht]), final = toSatang(row.final), payable = final ?? calc;
  if (final != null && final > calc) warn.push({ f: 'final', got: final, calc });
  return { net, stamp, vat, total, wht, payable, discounted: payable < calc, warn };
}
export function billTotals(rows, opt) {
  const out = { rows: rows.map(row => rowCalc(row, opt)) };
  for (const f of ['net', 'stamp', 'vat', 'total', 'wht', 'payable']) out[f] = sum(out.rows.map(row => row[f]));
  return out;
}

export const dueDefault = (issueIso, creditDays = DEFAULTS.creditDays) => addDays(issueIso, creditDays);
const count = n => { if (!Number.isInteger(n) || n < 1 || n > DEFAULTS.maxInst) bad('bill.badInst'); };
export function instDates(startIso, n) {
  count(n);
  return Array.from({ length: n }, (_, i) => addDays(startIso, i * 30));
}
export function splitInst({ payable, wht = 0, company = false, n }) {
  count(n);
  const pay = positive(payable), tax = company ? positive(wht) : 0n, gross = pay + tax;
  if (n === 1) return [{ gross: safe(gross), wht: safe(tax), pay: payable }];
  const first = company ? halfUp(gross * 30n, 100n) : gross / BigInt(n);
  if (first < tax) bad('bill.badInst');
  const rest = company ? (gross - first) / BigInt(n - 1) : first;
  return Array.from({ length: n }, (_, i) => {
    const g = i === 0 ? first : i === n - 1 ? gross - first - rest * BigInt(n - 2) : rest;
    const t = i === 0 ? tax : 0n;
    return { gross: safe(g), wht: safe(t), pay: safe(g - t) };
  });
}
/** Edited pay values are satang; edited dates are preserved as supplied. */
export function instPlan({ totals, company, n, start, edited = [] }) {
  const dates = instDates(start, n);
  const list = splitInst({ ...totals, company, n }).map((row, i) => {
    const pay = edited[i]?.pay ?? row.pay;
    positive(pay);
    return { k: i + 1, due: edited[i]?.due ?? dates[i], gross: sum([pay, row.wht]), wht: row.wht, pay };
  });
  const total = sum(list.map(row => row.pay));
  return { list, sum: total, diff: sum([total, -totals.payable]) };
}
export function instBill({ plan, totals, k, paidTyped, leftTyped }) {
  const list = Array.isArray(plan) ? plan : plan.list;
  if (!Number.isInteger(k) || k < 1 || k > list.length) bad('bill.badInst');
  const paidList = list.slice(0, k - 1), row = list[k - 1], all = totals.payable;
  const paid = paidTyped ?? sum(paidList.map(r => r.pay)), now = row.pay;
  const left = leftTyped ?? sum([all, -paid, -now]);
  return { n: list.length, k, all, paid, now, nowGross: sum([now, row.wht]), wht: row.wht,
    left, next: list[k]?.due ?? '', paidList: paidList.map(r => r.k), warn: all !== sum([paid, now, left]) };
}

const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
export function thaiDate(iso) {
  const parsed = parseDate(iso);
  if (!parsed) return '';
  const [y, m, d] = parsed.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${ceToBe(y)}`;
}
export const beDMY = iso => fmtDMY(parseDate(iso), 'be');
const insurerNameKey = name => String(name ?? '').normalize('NFC').replace(/\u0e4d\u0e32/g, '\u0e33').toLowerCase()
  .replace(/บริษัท|บจก\.?|บมจ\.?|จำกัด|มหาชน|ประกันภัย|\bpublic\s+company\s+limited\b|\bcompany\s+limited\b|\bco\s*\.?\s*,?\s*ltd\.?|\binsurance\b/g, '')
  .replace(/[\p{P}\p{S}\s]/gu, '');
export function insurerOf(name, list = []) {
  const key = insurerNameKey(name);
  return (key && list.find(r => [r.name, ...(Array.isArray(r.aliases) ? r.aliases : String(r.aliases || '').split(/[|\n]/))]
    .some(n => insurerNameKey(n) === key))) || null;
}
export const insurerKey = (name, list = []) => insurerNameKey(insurerOf(name, list)?.name || name);
export const sameInsurer = (rows, list = []) => new Set(rows.map(row => insurerKey(row.insurer, list)).filter(Boolean)).size <= 1;
export const missingWhtNet = (rows, company) => !!company && rows.some(r => toSatang(r.net) == null
  && ['stamp', 'vat', 'total', 'wht', 'final'].some(k => toSatang(r[k]) != null));
export const billName = ({ plate, customer, month, no }) => buildName({ plate: plateShort(plate),
  customer: typeof customer === 'string' ? { name: customer } : customer, month, doc: `ใบวางบิล ${no}`, ext: '.pdf' });
export const instNo = (no, k) => `${no}-${k}`;

/** seqObj maps BE year to the last issued sequence. Inputs are never mutated. */
export function nextBillNo(seqObj, isoDate, usedSet = new Set()) {
  const date = parseDate(isoDate);
  if (!date) bad('bill.badDate');
  const year = ceToBe(Number(date.slice(0, 4))), last = Number(seqObj?.[year] ?? 0);
  if (!Number.isSafeInteger(last) || last < 0) bad('bill.badInst');
  let n = last, no;
  do { n = safe(BigInt(n) + 1n); no = `BL-${year}-${String(n).padStart(4, '0')}`; } while (usedSet.has(no));
  return { no, year, n };
}
