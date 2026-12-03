// Pure billing regression tests. Fake data only. Run: node tests/bill.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as b from '../js/bill.js';

let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.error('FAIL', name, e); } };
const eq = assert.deepEqual;
const throws = (fn, key = 'bill.badAmount') => assert.throws(fn, e => e.key === key);
const cents = b.toSatang;
const fields = r => ['net', 'stamp', 'vat', 'total', 'wht', 'payable'].map(f => r[f]);
const input = [
  { plate: '70-1234', net: '84038.40', stamp: '337', vat: '5906.28', total: '90281.68', wht: '843.75' },
  { plate: '70-5678', net: '41434.06', final: '42000' },
  { plate: '1กข-9012', net: '9378.22' }
];
const expected = [
  [8403840, 33700, 590628, 9028168, 84375, 8943793],
  [4143406, 16600, 291200, 4451206, 41600, 4200000],
  [937822, 3800, 65914, 1007536, 9416, 998120]
];
const totals = b.billTotals(input, { company: true });
const a = totals.rows[0];
const plan = b.instPlan({ totals: a, company: true, n: 3, start: '2026-10-19' });

test('decimal parsing, local digits and rounding', () => {
  for (const [v, n] of [['1,234.50', 123450], [' ฿ ๑,๒๓๔.๕๐ ', 123450], ['۱۲۳.۴۵', 12345],
    ['١٢٣.٤٥', 12345], [1.005, 101], ['0.004999', 0], ['0.005', 1], ['999.999', 100000],
    ['.5', 50], ['1.', 100], [0, 0], [1e-7, 0], [5e-3, 1], ['', null], ['  ', null], [null, null], [undefined, null]]) eq(cents(v), n);
  for (const v of [-1, '-0.001', 'abc', '1.2.3', '1,23', '฿', NaN, Infinity, {}, true, '1e3', '90071992547409.92']) throws(() => cents(v));
  eq(cents('90071992547409.91'), Number.MAX_SAFE_INTEGER);
});
test('formatting is exact, including negative and maximum safe amounts', () => {
  eq(b.fmt(8403840), '84,038.40'); eq(b.fmt(-1), '-0.01'); eq(b.fmt(0), '0.00');
  eq(b.fmt(Number.MAX_SAFE_INTEGER), '90,071,992,547,409.91');
  throws(() => b.fmt(1.2)); throws(() => b.fmt(Infinity));
});
test('Thai words: zero, satang, tens, hundreds and recursive millions', () => {
  for (const [n, words] of [[0, 'ศูนย์บาทถ้วน'], [50, 'ห้าสิบสตางค์'], [1, 'หนึ่งสตางค์'],
    [100, 'หนึ่งบาทถ้วน'], [1100, 'สิบเอ็ดบาทถ้วน'], [2000, 'ยี่สิบบาทถ้วน'], [2100, 'ยี่สิบเอ็ดบาทถ้วน'],
    [10100, 'หนึ่งร้อยเอ็ดบาทถ้วน'], [100000100, 'หนึ่งล้านเอ็ดบาทถ้วน'], [1100000000, 'สิบเอ็ดล้านบาทถ้วน'],
    [100000000000000, 'หนึ่งล้านล้านบาทถ้วน'], [-113, 'ลบหนึ่งบาทสิบสามสตางค์'],
    [14141913, 'หนึ่งแสนสี่หมื่นหนึ่งพันสี่ร้อยสิบเก้าบาทสิบสามสตางค์']]) eq(b.bahtText(n), words);
});
test('stamp and rational tax arithmetic', () => {
  eq([0, 1, 25000, 25001].map(b.stampOf), [0, 100, 100, 200]);
  eq(b.vatOf(10000, 0, 7.5), 750); eq(b.vatOf(10005, 0, '10'), 1001);
  eq(b.vatOf(1, 0, 50), 1); eq(b.vatOf(100000, 0, '0.125'), 125);
  eq(b.whtOf(50, 0), 1); eq(b.vatOf(Number.MAX_SAFE_INTEGER, 0, 100), Number.MAX_SAFE_INTEGER);
  throws(() => b.stampOf(-1)); throws(() => b.vatOf(1, 0, -1));
  eq(b.DEFAULTS, { vatRate: 7, creditDays: 30, reminderDays: 3, maxInst: 6 }); assert.ok(Object.isFrozen(b.DEFAULTS));
});
test('company detection and personal title precedence', () => {
  for (const s of ['บริษัท X', 'บจก X', 'บจ. X', 'บมจ X', 'หจก X', 'ห้างหุ้นส่วนจำกัด X',
    'ห้างหุ้นส่วนสามัญนิติบุคคล X', 'หสน X', 'X (มหาชน)', 'มูลนิธิ X', 'สมาคม X', 'สหกรณ์ X',
    'X Co., Ltd', 'X Company Limited', 'X PLC', 'X Public Company', 'X Limited Partnership', 'X Ltd.']) assert.ok(b.isCompanyName(s), s);
  for (const title of ['นาย', 'นาง', 'นางสาว', 'น.ส.', 'ดร.', 'คุณ', 'เด็กชาย', 'เด็กหญิง', 'Mr ', 'Mrs. ', 'Ms ', 'Miss ']) eq(b.isCompanyName(title + 'บริษัทดี ตัวอย่าง Ltd'), false);
  for (const s of ['', null, 'X', 'Plcetera', 'Ltdsmith']) eq(b.isCompanyName(s), false);
});
test('policy and plate shortening', () => {
  eq(b.policyNoShort(' 00999-68100/กธ/012345-10 '), '68100/กธ/012345-10');
  for (const s of ['68100/กธ/012345-10', 'ABC-123/456', '00999-123', '']) eq(b.policyNoShort(s), s);
  eq(b.plateShort('70-1234 กท'), '70-1234'); eq(b.plateShort('1กข-9012'), '1กข-9012');
  eq(b.plateShort('1กข 9012 กรุงเทพมหานคร'), '1กข 9012'); eq(b.plateShort('AB 123 Test', 'Test'), 'AB 123');
});
test('specified rows, totals and computed-only equivalence', () => {
  eq(totals.rows.map(fields), expected);
  eq(fields(totals), [13485068, 54100, 947742, 14486910, 135391, 14141913]);
  eq(totals.rows.map(r => r.warn), [[], [], []]);
  eq(totals.rows.map(r => r.discounted), [false, true, false]);
  eq(b.rowCalc({ net: '84038.40' }, { company: true }), a);
  eq(fields(b.billTotals([], {})), [0, 0, 0, 0, 0, 0]);
});
test('printed fields win by even one satang; dependent formulas follow them', () => {
  for (const f of ['stamp', 'vat', 'total', 'wht']) {
    const row = { ...input[0], [f]: b.fmt(a[f] + 1) };
    const calc = b.rowCalc(row, { company: true });
    eq(calc[f], a[f] + 1); assert.ok(calc.warn.some(w => w.f === f && w.got === a[f] + 1));
  }
  eq(b.rowCalc({ net: 100, stamp: 2 }, { company: true }).vat, 714);
  eq(b.rowCalc({ net: 100, final: 0 }).payable, 0);
  const extra = b.rowCalc({ ...input[0], final: '89437.94' }, { company: true });
  eq(extra.warn, [{ f: 'final', got: 8943794, calc: 8943793 }]); eq(extra.discounted, false);
  eq(b.rowCalc({}).warn, [{ f: 'net' }]); eq(b.rowCalc({ net: 0 }).warn, []);
  eq(b.rowCalc({ net: 100, wht: 99 }).wht, 0);
  eq(b.rowCalc({ net: 100 }, { vatRate: 7.5 }).vat, 758);
});
test('company and personal instalment examples', () => {
  eq(b.splitInst({ ...totals, company: true, n: 3 }).map(r => r.pay), [4147800, 4997056, 4997057]);
  eq(plan.list.map(({ gross, wht, pay }) => ({ gross, wht, pay })), [
    { gross: 2708450, wht: 84375, pay: 2624075 }, { gross: 3159859, wht: 0, pay: 3159859 }, { gross: 3159859, wht: 0, pay: 3159859 }
  ]);
  const personal = b.billTotals(input, { company: false }); eq(personal.payable, 14235704);
  eq(b.splitInst({ ...personal, company: false, n: 3 }).map(r => r.pay), [4745234, 4745234, 4745236]);
  eq(b.splitInst({ payable: 1500000, n: 3 }).map(r => r.pay), [500000, 500000, 500000]);
  eq(b.splitInst({ ...a, company: true, n: 1 }), [{ gross: 9028168, wht: 84375, pay: 8943793 }]);
  eq(b.splitInst({ payable: 1, wht: 99, company: false, n: 1 }), [{ gross: 1, wht: 0, pay: 1 }]);
  eq(b.splitInst({ payable: 0, company: true, n: 6 }).map(r => r.pay), [0, 0, 0, 0, 0, 0]);
  for (const n of [0, 7, 1.5, '3', NaN]) throws(() => b.splitInst({ payable: 100, n }), 'bill.badInst');
  throws(() => b.splitInst({ payable: 0, wht: 100, company: true, n: 2 }), 'bill.badInst');
});
test('dates, eras, leap days and invalid dates', () => {
  eq(plan.list.map(r => b.beDMY(r.due)), ['19/10/2569', '18/11/2569', '18/12/2569']);
  eq(b.thaiDate('2026-11-30'), '30 พฤศจิกายน 2569'); eq(b.thaiDate('2569-11-30'), '30 พฤศจิกายน 2569');
  eq(b.beDMY('2569-10-19'), '19/10/2569'); eq(b.dueDefault('2026-12-15'), '2027-01-14');
  eq(b.dueDefault('2028-02-28', 1), '2028-02-29'); eq(b.dueDefault('2026-01-01', 0), '2026-01-01');
  eq(b.instDates('2569-10-19', 3), plan.list.map(r => r.due));
  for (const date of ['', 'bad', '2026-02-30']) { eq(b.thaiDate(date), ''); eq(b.beDMY(date), ''); eq(b.dueDefault(date), ''); }
  throws(() => b.instDates('2026-01-01', 7), 'bill.badInst');
});
test('calendar results are identical across time zones and DST', () => {
  const url = new URL('../js/bill.js', import.meta.url).href;
  const code = `import { instDates } from ${JSON.stringify(url)}; console.log(JSON.stringify(instDates('2026-03-01', 6)));`;
  const results = ['UTC', 'Asia/Bangkok', 'America/New_York', 'Pacific/Auckland'].map(TZ => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ }, encoding: 'utf8' });
    eq(r.status, 0, r.stderr); return r.stdout;
  });
  eq(new Set(results).size, 1);
});
test('edited plans preserve zero, custom due dates and report differences', () => {
  eq(plan.sum, a.payable); eq(plan.diff, 0);
  const edited = [{ pay: 0, due: '2026-10-20' }, { due: '' }];
  const p = b.instPlan({ totals: a, company: true, n: 3, start: '2026-10-19', edited });
  eq(p.list[0], { k: 1, due: '2026-10-20', gross: 84375, wht: 84375, pay: 0 });
  eq(p.list[1].due, ''); eq(p.diff, -2624075); eq(edited[0].pay, 0);
});
test('per-instalment bills use net payments and typed overrides', () => {
  const bills = [1, 2, 3].map(k => b.instBill({ plan, totals: a, k }));
  eq(bills.map(r => [r.all, r.paid, r.now, r.left]), [
    [8943793, 0, 2624075, 6319718], [8943793, 2624075, 3159859, 3159859], [8943793, 5783934, 3159859, 0]
  ]);
  eq(bills.map(r => r.warn), [false, false, false]); eq(bills[0].nowGross, 2708450);
  eq(bills[1].paidList, [1]); eq(bills[2].paidList, [1, 2]); eq(bills[2].next, ''); eq(bills[0].next, '2026-11-18');
  const edited = b.instBill({ plan, totals: a, k: 2, paidTyped: 0, leftTyped: null });
  eq(edited.left, 5783934); eq(edited.warn, false);
  eq(b.instBill({ plan: plan.list, totals: a, k: 2, leftTyped: 0 }).warn, true);
  for (const k of [0, 4, 1.5]) throws(() => b.instBill({ plan, totals: a, k }), 'bill.badInst');
});
test('insurer normalization, file names and sequences', () => {
  const rows = ['บริษัท ทดสอบ ประกันภัย จำกัด (มหาชน)', 'บมจ. ทดสอบประกันภัย', '', null].map(insurer => ({ insurer }));
  eq(b.sameInsurer(rows), true); eq(b.insurerKey(rows[0].insurer), 'ทดสอบประกันภัย');
  eq(b.sameInsurer([...rows, { insurer: 'อื่นประกันภัย' }]), false); eq(b.sameInsurer([]), true);
  eq(b.sameInsurer([{ insurer: 'ทดสอบ' }, { insurer: 'ทดสอบประกันภัย' }]), false);
  eq(b.billName({ plate: '70-1234 กท', customer: { name: 'X' }, month: 10, no: 'BL-2569-0001' }), '70-1234 - X(10) - ใบวางบิล BL-2569-0001.pdf');
  eq(b.billName({ customer: 'X', month: 1, no: 'BL-2569-0001' }), 'X(1) - ใบวางบิล BL-2569-0001.pdf');
  eq(b.instNo('BL-2569-0002', 2), 'BL-2569-0002-2');
  const seq = Object.freeze({ 2569: 9998 }), used = new Set(['BL-2569-9999', 'BL-2569-10000']);
  eq(b.nextBillNo(seq, '2026-10-19', used), { no: 'BL-2569-10001', year: 2569, n: 10001 });
  eq(b.nextBillNo(seq, '2570-01-01'), { no: 'BL-2570-0001', year: 2570, n: 1 });
  eq(used.size, 2); throws(() => b.nextBillNo({}, 'bad'), 'bill.badDate');
});

// Seeded random cases reproduce failures exactly, without external dependencies.
let seed = 94731;
const random = max => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
test('3000 random amounts across every count and company/personal split', () => {
  for (let i = 0; i < 3000; i++) {
    const payable = random(100000000), wht = random(Math.floor(payable / 10) + 1);
    for (let n = 1; n <= 6; n++) for (const company of [false, true]) {
      const rows = b.splitInst({ payable, wht, company, n });
      eq(rows.length, n); eq(rows.reduce((s, r) => s + r.pay, 0), payable);
      eq(rows.reduce((s, r) => s + r.gross, 0), payable + (company ? wht : 0));
      rows.forEach((r, j) => {
        assert.ok(Number.isSafeInteger(r.pay) && r.pay >= 0); eq(r.gross, r.pay + r.wht);
        eq(r.wht, company && j === 0 ? wht : 0);
      });
      if (n > 2) eq(rows[n - 1].gross - rows[1].gross < (company ? n - 1 : n), true);
    }
  }
});
test('3000 random decimal strings against independent digit rounding', () => {
  for (let i = 0; i < 3000; i++) {
    const whole = String(random(100000000)), frac = String(random(1000000)).padStart(6, '0');
    const expected = Number(BigInt(whole + frac.slice(0, 2)) + (frac[2] >= '5' ? 1n : 0n));
    eq(cents(whole + '.' + frac), expected);
    eq(cents(b.fmt(expected)), expected);
  }
});

console.log(`billing: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
