// Pure history helpers. Empty optional fields compare as empty strings.
export const valueOf = (o, k) => o[k] == null ? '' : o[k];
export function diffChanges(old, next, keys) {
  return [...new Set(keys)].filter(k => valueOf(old, k) !== valueOf(next, k))
    .map(k => ({ k, old: valueOf(old, k), new: valueOf(next, k) }));
}
export function restoreChanges(changes, state, pick = {}, prefix = '') {
  const conflict = [], apply = [];
  for (const c of changes) {
    const k = prefix + c.k, current = valueOf(state, c.k), choice = Object.hasOwn(pick, k) ? pick[k] : '';
    if (choice && choice !== 'old' && choice !== 'current') throw Object.assign(new Error('Invalid restore choice'), { code: 'bad_request' });
    if (choice === 'current' || current === c.old) continue;   // already the old value: nothing to restore, no conflict
    if (current !== c.new && (!choice || c.k === 'parent')) { conflict.push({ k, old: c.old, new: c.new, current }); continue; }
    apply.push({ k: c.k, old: current, new: c.old });
  }
  return { conflict, apply };
}
export function historyPage(entries, q = '', before = '') {
  const cursor = entries.find(h => h.id === before);
  if (cursor) before = cursor.at + '|' + cursor.id;
  q = String(q).toLowerCase();
  const all = entries.filter(h => (!before || h.at + '|' + h.id < before) &&
    (!q || JSON.stringify([h.target.label, h.by, h.byName, h.changes]).toLowerCase().includes(q)))
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return { items: all.slice(0, 150), more: all.length > 150 ? all[149].at + '|' + all[149].id : false };
}
