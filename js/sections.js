// v5.2 section pages (Motor, Non-Motor, พ.ร.บ., Invoices & Receipts): which files / vehicles / invoices belong to
// which insurance type. Pure functions (no DOM, no store), tested in tests/sections.test.mjs.
//
// Nothing here writes data. Existing files are never re-tagged: a file without the optional v5.2 tags gets its type
// from the folder it is in (vehicle folder 1 = Motor, 2 = Non-Motor (carrier), 3 = พ.ร.บ., customer folder "nm" =
// Non-Motor, v3 policy folder = Motor).

export const PTYPES = ['motor', 'nonmotor', 'prb'];
export const NMTYPES = ['carrier', 'cargo', 'fire', 'pa', 'liability', 'other'];

/** AI suggestions only; never infer or save tags here. */
export function aiTypeOf(n) {
  const ptype = PTYPES.includes(n?.ptype) ? n.ptype : '';
  return { ptype, nmtype: ptype === 'nonmotor' && NMTYPES.includes(n?.nmtype) ? n.nmtype : '' };
}

const nrm = s => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Insurance type of a file: 'motor' | 'nonmotor' | 'prb' | '' (not a policy of a section). Invoices are never one. */
export function kindOf(f) {
  if (!f || f.invoice) return '';
  if (PTYPES.includes(f.ptype)) return f.ptype;
  if (f.vslot === '1') return 'motor';
  if (f.vslot === '2') return 'nonmotor';
  if (f.vslot === '3') return 'prb';
  if (f.cslot === 'nm') return 'nonmotor';
  // v3 "01 policy" folder, and v2 policy files directly in the customer folder (folder '')
  if (!f.vslot && !f.cslot && (f.folder === 'policy' || !f.folder) && f.type === 'policy') return 'motor';
  return '';
}

/** Kind of a Non-Motor policy: the tag, else carrier for a vehicle's folder 2, else other. '' when not Non-Motor. */
export function nmKindOf(f) {
  if (kindOf(f) !== 'nonmotor') return '';
  if (NMTYPES.includes(f.nmtype)) return f.nmtype;
  return f.vslot === '2' ? 'carrier' : 'other';
}

/** Days from `today` (ISO) to `iso`; null without a date */
export function daysTo(iso, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '') || !/^\d{4}-\d{2}-\d{2}$/.test(today || '')) return null;
  return Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
}
/** expired | soon (≤ 30 days) | active | none */
export const stOfDays = d => d == null ? 'none' : d < 0 ? 'expired' : d <= 30 ? 'soon' : 'active';

/**
 * Motor policies of one customer: every vehicle record with policy data or Motor files, newest month first (the order
 * of `vehicles`), each with its Motor files. Motor files that belong to no listed vehicle (v3 policy folder, a tagged
 * file elsewhere) go to the customer's old "vehicle #1" if there is one, else to a group without a vehicle (v: null).
 */
export function motorOf(cid, vehicles, files) {
  const mine = files.filter(f => f.customerId === cid && kindOf(f) === 'motor');
  const ids = new Set(vehicles.map(v => v.id));
  const legacy = vehicles.find(v => v.legacy);
  const loose = mine.filter(f => !f.vehicleId || !ids.has(f.vehicleId));
  const out = [];
  for (const v of vehicles) {
    const fs = mine.filter(f => f.vehicleId === v.id).concat(v === legacy ? loose : []);
    if (fs.length || v.policyNo || v.insurer || v.policyExpiry || v.policyStart) out.push({ v, files: fs });
  }
  if (loose.length && !legacy) out.push({ v: null, files: loose });
  return out;
}

/** Non-Motor policies of one customer (each file is one policy), newest first, with their kind and vehicle id */
export function nonmotorOf(cid, files) {
  return files.filter(f => f.customerId === cid && kindOf(f) === 'nonmotor')
    .map(f => ({ f, nm: nmKindOf(f), vid: f.vehicleId || '' }))
    .sort((a, b) => String(b.f.createdAt || '').localeCompare(String(a.f.createdAt || '')));
}

/** พ.ร.บ. files inside customers' vehicle folders (folder 3 or tagged prb), read only in the พ.ร.บ. page */
export function prbFilesOf(cid, files) {
  return files.filter(f => f.customerId === cid && kindOf(f) === 'prb')
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/**
 * The people of the พ.ร.บ. page: insured persons of the พ.ร.บ. section (rows) and customers with a พ.ร.บ. in a
 * vehicle folder (files). A customer whose name is exactly an insured's name is the same entry (shown together).
 * key = 'i:<insured id>' or 'c:<customer id>'.
 */
export function prbPeople(customers, files, prb) {
  const insured = prb?.insured || [], rows = prb?.rows || [];
  const out = insured.map(i => ({ key: 'i:' + i.id, name: i.name || '', ins: i, c: null, rows: rows.filter(r => r.insuredId === i.id), files: [] }));
  const byName = new Map(out.map(e => [nrm(e.name), e]));
  for (const c of customers) {
    const fs = prbFilesOf(c.id, files);
    if (!fs.length) continue;
    const same = byName.get(nrm(c.name));
    if (same && !same.c) { same.c = c; same.files = fs; continue; }
    out.push({ key: 'c:' + c.id, name: c.name || '', ins: null, c, rows: [], files: fs });
  }
  return out;
}

const NM_RE = /ขนส่ง|สินค้า|อัคคีภัย|ทรัพย์สิน|อุบัติเหตุ|ความรับผิด|carrier|cargo|goods in transit|fire|property|accident|liabilit|non[\s\-‑]?motor/i;
const PRB_RE = /พ\.?\s?ร\.?\s?บ|compulsory/i;
/**
 * Tab of an RI-… invoice on the Invoices & Receipts page (read only, from what the invoice already says): its policy
 * class and item lines. พ.ร.บ. words -> prb, Non-Motor words -> nonmotor, else motor. PRB-… invoices are always prb.
 */
export function invKind(inv) {
  if (!inv) return 'motor';
  if (PTYPES.includes(inv.ptype)) return inv.ptype;
  const text = [inv.pol?.type, ...(inv.items || []).map(i => i?.d)].filter(Boolean).join(' ');
  if (PRB_RE.test(text) && !/ภาคสมัครใจ|voluntary/i.test(text)) return 'prb';
  if (NM_RE.test(text)) return 'nonmotor';
  return 'motor';
}

/** Customers that have at least one policy of `kind`, for the numbered list of a section page */
export function customersWith(kind, customers, vehiclesOfCustomer, files) {
  if (kind === 'motor') return customers.filter(c => motorOf(c.id, vehiclesOfCustomer(c), files).length);
  if (kind === 'nonmotor') return customers.filter(c => files.some(f => f.customerId === c.id && kindOf(f) === 'nonmotor'));
  return [];
}
