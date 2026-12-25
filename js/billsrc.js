// v6.2 the source files of a bill (pure, tested in tests/billsource.test.mjs): the ticked saved files (pick), files read from this
// device (up, memory only) and files that cannot be opened any more (lost: only the name is known).
/** For the draft: [{ id, name, row, local? }]. `local` = it came from this device, its content is never stored. */
export function srcList(b, nameOf = () => '') {
  const P = b?.pick, out = [];
  for (const id of P?.ids || []) out.push({ id, name: nameOf(id) || P.names?.[id] || '', row: P.rowOf?.[id] ?? -2 });
  for (const u of b?.up || []) out.push({ id: u.id, name: u.name, row: -2, local: 1 });
  return out.concat((b?.lost || []).map(l => ({ id: l.id, name: l.name || '', row: l.row ?? -2, ...(l.local ? { local: 1 } : {}) })));
}
/** For the bill record on the server: only files saved in Drive (id + name), never device files */
export const srcRecord = list => list.filter(s => !s.local).slice(0, 40).map(s => ({ id: s.id, name: s.name, row: s.row }));
/** From a draft or a saved bill. fileOf(id) = the live file of this customer, or nothing. row -2 = matched by the vehicle as usual. */
export function srcRestore(src, fileOf) {
  const list = (Array.isArray(src) ? src : []).filter(s => s && s.id), pick = { open: false, ids: new Set(), rowOf: {}, thumbs: {}, names: {} }, lost = [];
  for (const s of list) {
    const f = s.local ? null : fileOf(s.id);
    if (!f) { lost.push({ id: s.id, name: s.name || '', row: s.row ?? -2, ...(s.local ? { local: 1 } : {}) }); continue; }
    pick.ids.add(s.id); pick.names[s.id] = f.name;
    if (Number.isInteger(s.row) && s.row >= -1) pick.rowOf[s.id] = s.row;
  }
  return { pick: pick.ids.size ? pick : null, up: [], lost };
}
