// v5.4 fixed customer numbers (pure, tested in tests/custno.test.mjs).
// The number is `no` in the customer's stored data (backend: cnoOf). Customers without one yet (before the one-time
// numbering) follow the numbered ones in the old list order and are shown with the numbers they will get.

/** The stored number: an integer 1..999999, else 0 */
export function noOf(c) {
  const v = c && c.no;
  const n = typeof v === 'number' ? v : /^\d{1,6}$/.test(String(v ?? '')) ? +v : 0;
  return Number.isInteger(n) && n >= 1 && n <= 999999 ? n : 0;
}

/** Numbered customers by number, then the others in `cmp` order (the list order before v5.4). Never mutates. */
export function sortByNo(customers, cmp) {
  const has = customers.filter(c => noOf(c)).sort((a, b) => noOf(a) - noOf(b) || cmp(a, b));
  const rest = customers.filter(c => !noOf(c)).sort(cmp);
  return [...has, ...rest];
}

/** id → number shown everywhere; an unnumbered customer shows the number the numbering will give it */
export function custNos(customers, cmp) {
  const out = new Map();
  let top = 0;
  for (const c of customers) top = Math.max(top, noOf(c));
  for (const c of sortByNo(customers, cmp)) out.set(c.id, noOf(c) || ++top);
  return out;
}

/** Check for "Change number": customer `id` → number `to`. holder = the customer that has `to` now (they swap). */
export function nextFreeInfo(customers, id, to) {
  const me = customers.find(c => c.id === id);
  const top = customers.reduce((m, c) => Math.max(m, noOf(c)), 0);
  const n = /^\d{1,6}$/.test(String(to ?? '').trim()) ? +String(to).trim() : NaN;
  if (!me || !noOf(me) || !(n >= 1 && n <= top) || n === noOf(me)) return { ok: false, holder: null, top };
  return { ok: true, holder: customers.find(c => c.id !== id && noOf(c) === n) || null, top };
}
