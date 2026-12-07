// Pure mapping from reviewed AI suggestions into bill form inputs. Never saves data.
import { plateShort, policyNoShort } from './bill.js';
import { beToCe, realDate } from './dates.js';

const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' ? v.trim() : '';
/** Only policies belonging to this exact customer and vehicle; newest upload first. */
export function policyFiles(files, customerId, vehicleId) {
  if (!vehicleId) return [];
  const time = f => Date.parse(f.createdAt || f.at || '') || 0;
  return files.filter(f => f.customerId === customerId && f.vehicleId === vehicleId
    && ['1', '5.2'].includes(f.vslot) && !f.invoice && !f.bill
    && (/^application\/pdf$|^image\/(jpeg|png|webp|heic|heif)$/i.test(f.mime || '') || /\.pdf$/i.test(f.name || '')))
    .sort((a, b) => time(b) - time(a) || String(a.id).localeCompare(String(b.id)));
}
function date(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
  const [year, month, day] = v.split('-').map(Number), y = beToCe(year);
  return y >= 1900 && y <= 2200 && realDate(y, month, day) ? `${y}${v.slice(4)}` : '';
}
function money(v) {
  v = v.replace(/,/g, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(v)) return '';
  const [whole, fraction = ''] = v.split('.');
  return whole + '.' + fraction.padEnd(2, '0');
}

export function billFromAi(res) {
  const out = { row: {}, insurer: {}, cust: {}, low: [] };
  const fields = record(res) && record(res.fields) ? res.fields : {};
  const value = key => record(fields[key]) ? text(fields[key].value) : '';
  const put = (group, key, source, clean = v => v) => {
    const v = value(source), result = v ? clean(v) : '';
    if (!result) return;
    out[group][key] = result;
    const c = fields[source].confidence;
    const n = typeof c === 'number' || typeof c === 'string' ? Number(c) : 0;
    if (!Number.isFinite(n) || n < 0.6) out.low.push(`${group}.${key}`);
  };
  put('row', 'plate', 'plate', v => plateShort(v, value('province')));
  put('row', 'policyNo', 'policyNo', policyNoShort);
  for (const key of ['start', 'end']) put('row', key, key, date);
  for (const key of ['net', 'stamp', 'vat', 'total']) put('row', key, key, money);
  put('insurer', 'name', 'insurer');
  put('insurer', 'address', 'insurerAddress');
  put('insurer', 'taxId', 'insurerTaxId', v => /^\d+$/.test(v) ? v : '');
  put('cust', 'name', 'insuredName');
  put('cust', 'address', 'insuredAddress');
  return out;
}
