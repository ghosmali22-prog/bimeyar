/*
 * v5.7 "Choose from saved files" for bills (pure, tested in tests/billpick.test.mjs).
 * Lists ALL readable files (PDF / photos) of ONE customer, grouped by vehicle (every month, incl. "vehicle #1"
 * matched by plate) and folder, then customer-level folders, v3 folders and "Other". Bills / invoices are never
 * offered. Nothing here reads or changes a file: the app downloads the picked files and sends them to billAiRead.
 */
import { VSLOT, plateKey } from './vehicles.js';

const MIME = /^application\/pdf$|^image\/(jpeg|png|webp|heic|heif)$/i;
const EXT = /\.(pdf|jpe?g|png|webp|heic|heif)$/i;
export const readable = f => !!f && !f.invoice && !f.bill && f.kind !== 'bill' && f.kind !== 'invoice' && (MIME.test(f.mime || '') || EXT.test(f.name || ''));
/** policy folders first: 1 (Motor policy), 5.2 (old policy copy), then the others */
const SLOT_ORDER = ['1', '5.2', '2', '3', '4', '5.1', '5.3', '5.4', '5.5'];
const V3_ORDER = ['policy', 'prev', 'docs', 'pay'];
const CS_ORDER = ['nm', 'id', 'cert'];
const time = f => Date.parse(f.createdAt || f.at || '') || 0;
const newest = (a, b) => time(b) - time(a) || String(a.id).localeCompare(String(b.id));
const rank = (list, k) => { const i = list.indexOf(k); return i < 0 ? list.length : i; };

/**
 * Groups for the picker. `vehicles` = every vehicle of this customer (records of every month + vehicle #1).
 * Returns [{ key, kind: 'vehicle' | 'cslot' | 'v3' | 'other', vehicle, folders: [{ key, slot, files }] }].
 */
export function pickGroups(files, vehicles, customerId) {
  const mine = files.filter(f => f.customerId === customerId && readable(f)).sort(newest);
  const byVeh = new Map(vehicles.filter(v => !v.legacy).map(v => [v.id, v]));
  const groups = new Map();
  const put = (gkey, kind, vehicle, fkey, slot, f) => {
    if (!groups.has(gkey)) groups.set(gkey, { key: gkey, kind, vehicle, folders: new Map() });
    const g = groups.get(gkey);
    if (!g.folders.has(fkey)) g.folders.set(fkey, { key: fkey, slot, files: [] });
    g.folders.get(fkey).files.push(f);
  };
  for (const f of mine) {
    const v = f.vehicleId && byVeh.get(f.vehicleId);
    if (v) put('v:' + v.id, 'vehicle', v, f.vslot || '', f.vslot || '', f);
    else if (f.cslot) put('cslot', 'cslot', null, f.cslot, f.cslot, f);
    else if (f.folder) put('v3', 'v3', null, f.folder, f.folder, f);
    else put('other', 'other', null, '', '', f);
  }
  const order = { vehicle: 0, cslot: 1, v3: 2, other: 3 };
  return [...groups.values()].map(g => ({
    ...g,
    folders: [...g.folders.values()].sort((a, b) => g.kind === 'vehicle' ? rank(SLOT_ORDER, a.slot) - rank(SLOT_ORDER, b.slot)
      : g.kind === 'v3' ? rank(V3_ORDER, a.slot) - rank(V3_ORDER, b.slot) : rank(CS_ORDER, a.slot) - rank(CS_ORDER, b.slot)),
  })).sort((a, b) => order[a.kind] - order[b.kind] || (a.vehicle && b.vehicle ? String(b.vehicle.ym).localeCompare(String(a.vehicle.ym)) || plateKey(a.vehicle.plate).localeCompare(plateKey(b.vehicle.plate)) : 0));
}

/** Which bill row a picked file belongs to: same vehicle, else same plate, else the only row; -1 = the user must choose. */
export function rowFor(f, rows, vehicles) {
  const byId = rows.findIndex(r => r.vehicleId && r.vehicleId === f.vehicleId);
  if (byId >= 0) return byId;
  const v = vehicles.find(x => x.id === f.vehicleId), pk = v ? plateKey(v.plate) : '';
  if (pk) {
    const byPlate = rows.findIndex(r => plateKey(r.plate) === pk); if (byPlate >= 0) return byPlate;
    return -1;   // v5.7: a policy of ANOTHER vehicle (other plate) is never put on a row by itself, even with one row
  }
  return rows.length === 1 ? 0 : -1;
}

/**
 * Suggested ticks: for each row, the newest file in folder 1 (else 5.2) of ITS OWN vehicle record first;
 * only when that record has none, of a same-plate record (renewal / "vehicle #1"). A 2025 bill never gets the 2026 policy.
 */
export function suggestPicks(files, rows, vehicles, customerId) {
  const out = {}, done = new Set(), real = vehicles.filter(v => !v.legacy), inBill = new Set(rows.map(r => r.vehicleId).filter(Boolean));
  const pick = (i, ids) => {
    for (const slot of ['1', '5.2']) {
      const f = files.filter(x => x.customerId === customerId && readable(x) && ids.has(x.vehicleId) && x.vslot === slot && !(x.id in out)).sort(newest)[0];
      if (f) { out[f.id] = i; done.add(i); return; }
    }
  };
  // 1. every row's OWN record first; 2. then a same-plate record that has no row of its own in this bill
  rows.forEach((r, i) => pick(i, new Set(real.filter(v => v.id === r.vehicleId).map(v => v.id))));
  rows.forEach((r, i) => {
    const pk = plateKey(r.plate);
    if (!done.has(i) && pk) pick(i, new Set(real.filter(v => !inBill.has(v.id) && plateKey(v.plate) === pk).map(v => v.id)));
  });
  return out;
}

/** { fileId: rowIndex } → [{ row, ids }] in row order; files without a row (-1) are returned in `missing`. */
export function readPlan(picks, rowCount) {
  const by = new Map(), missing = [];
  for (const [id, row] of Object.entries(picks)) {
    if (!Number.isInteger(row) || row < 0 || row >= rowCount) { missing.push(id); continue; }
    if (!by.has(row)) by.set(row, []);
    by.get(row).push(id);
  }
  return { plan: [...by.entries()].sort((a, b) => a[0] - b[0]).map(([row, ids]) => ({ row, ids })), missing };
}

/** Folder title (plain text): vehicle folders by their Thai name, v3 / customer folders from config lists */
export function folderTitle(kind, slot, lists) {
  if (kind === 'vehicle') return VSLOT[slot]?.th || slot || '—';
  const hit = (kind === 'v3' ? lists.folders : kind === 'cslot' ? lists.cslots : []).find(x => x.slot === slot);
  return hit ? hit.th : '';
}
