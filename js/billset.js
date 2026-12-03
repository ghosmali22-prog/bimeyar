// Pure billing settings. Keep the cleaner in sync with billSetClean in Code.gs.
export function DEF_SETTINGS() {
  return { rev: 0, banks: [], issuer: {
    // Public repo: no personal / licence / phone data in code. The owner enters them once in Settings (stored in Drive).
    name: 'RICH INSURANCE', person: '', licence: '', phone: '', signer: '',
  }, vatRate: 7, creditDays: 30, reminderDays: 3, maxInst: 6,
  insurers: [{ id: 'viriyah', name: 'บริษัท วิริยะประกันภัย จำกัด (มหาชน)',
    aliases: ['Viriyah Insurance'],
    address: '121/28, 121/65 อาคารอาร์ เอส ทาวเวอร์ ถ.รัชดาภิเษก แขวงดินแดง เขตดินแดง กรุงเทพฯ 10400', taxId: '0107555000139' }] };
}

const BANK_FIELDS = { label: 60, bank: 100, name: 120, no: 40, card: 40, promptpay: 40, note: 200 };
const object = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
const str = (x, cap) => (typeof x === 'string' ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, cap);
const fields = (x, caps) => Object.fromEntries(Object.entries(caps).map(([k, cap]) => [k, str(object(x)[k], cap)]));
function ids(rows, prefix) {
  const used = new Set(), reserved = new Set(rows.map(r => r.id).filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id)));
  let n = 0;
  return rows.map(r => {
    let id = r.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || used.has(id)) {
      do { id = prefix + (++n); } while (used.has(id) || reserved.has(id));
    }
    used.add(id);
    return { ...r, id };
  });
}

export function cleanSettings(x) {
  x = object(x);
  const out = DEF_SETTINGS();
  out.rev = Number.isSafeInteger(x.rev) && x.rev >= 0 ? x.rev : 0;
  out.banks = ids((Array.isArray(x.banks) ? x.banks : []).map(b => ({ ...fields(b, BANK_FIELDS), id: object(b).id, def: object(b).def === true }))
    .filter(b => b.label || b.bank || b.no).slice(0, 20), 'bank_');
  const selected = Math.max(0, out.banks.findIndex(b => b.def));
  out.banks.forEach((b, i) => { b.def = i === selected; });
  for (const k of Object.keys(out.issuer)) {
    if (Object.prototype.hasOwnProperty.call(object(x.issuer), k)) out.issuer[k] = str(x.issuer[k], 160);
  }
  for (const [k, min, max, decimals] of [['vatRate', 0, 30, 2], ['creditDays', 0, 365, 0], ['reminderDays', 0, 60, 0], ['maxInst', 1, 6, 0]]) {
    const raw = x[k], n = (typeof raw === 'number' || typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= min && n <= max) out[k] = Math.round(n * 10 ** decimals) / 10 ** decimals;
  }
  if (Array.isArray(x.insurers)) out.insurers = ids(x.insurers.map(r => ({ ...fields(r, { name: 160, address: 300, taxId: 20 }), id: object(r).id }))
    .filter(r => r.name).slice(0, 60), 'insurer_');
  // Optional aliases; old settings without the field remain valid.
  if (Array.isArray(x.insurers)) x.insurers.filter(r => str(object(r).name, 160)).slice(0, 60).forEach((r, i) => {
    if (!Object.prototype.hasOwnProperty.call(object(r), 'aliases')) return;
    const a = Array.isArray(r.aliases) ? r.aliases : typeof r.aliases === 'string' ? r.aliases.split(/[|\n]/) : [];
    out.insurers[i].aliases = [...new Set(a.map(v => str(v, 160)).filter(Boolean))].slice(0, 20);
  });
  return out;
}

export function parseImport(text) {
  text = String(text ?? '');
  const banks = [], bad = [];
  if (/^[\s]*[\[{]/.test(text)) {
    let value;
    try { value = JSON.parse(text); } catch { return { banks, bad: [1] }; }
    const rows = Array.isArray(value) ? value : object(value).banks;
    if (!Array.isArray(rows)) return { banks, bad: [1] };
    rows.forEach((r, i) => {
      const b = fields(r, BANK_FIELDS);
      if (!b.label && !b.bank && !b.no) bad.push(i + 1);
      else banks.push({ ...b, id: object(r).id, def: object(r).def === true });
    });
  } else text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return;
    const parts = line.split(line.includes('|') ? '|' : '\t').map(s => s.trim());
    if (parts.length < 4) { bad.push(i + 1); return; }
    const [label, bank, name, no, payment = '', note = ''] = parts;
    const b = fields({ label, bank, name, no, note, [/^\d{16}$/.test(payment.replace(/\D/g, '')) ? 'card' : 'promptpay']: payment }, BANK_FIELDS);
    if (!b.label && !b.bank && !b.no) bad.push(i + 1); else banks.push(b);
  });
  return { banks: ids(banks, 'bank_'), bad };
}

export function mergeBanks(cur, add) {
  const out = (Array.isArray(cur) ? cur : []).map(b => ({ ...b }));
  const digits = s => String(s ?? '').replace(/\D/g, '');
  const used = new Set(out.map(b => b.id));
  let n = 0;
  for (const raw of Array.isArray(add) ? add : []) {
    const b = fields(raw, BANK_FIELDS), no = digits(b.no);
    if (!b.label && !b.bank && !b.no) continue;
    const hit = out.find(r => no ? digits(r.no) === no : !b.no && b.label && str(r.label, 60).toLowerCase() === b.label.toLowerCase());
    if (hit) { for (const k of Object.keys(BANK_FIELDS)) if (b[k]) hit[k] = b[k]; }
    else {
      let id; do { id = 'bank_' + (++n); } while (used.has(id));
      used.add(id); out.push({ ...b, id, def: out.length === 0 });
    }
  }
  return out;
}
