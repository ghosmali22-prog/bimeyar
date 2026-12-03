// Deterministic ZIP32 STORE writer. No dependency or compression support required by the reader.
const enc = new TextEncoder();
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function zip(files) {
  if (files.length > 65535) throw Error('ZIP32 file limit');
  const entries = files.map(f => ({ name: enc.encode(f.name), data: typeof f.data === 'string' ? enc.encode(f.data) : f.data }));
  let size = 22;
  for (const e of entries) {
    if (e.name.length > 65535) throw Error('ZIP filename too long');
    size += 76 + e.name.length * 2 + e.data.length;
  }
  if (size > 0xffffffff) throw Error('ZIP32 size limit');
  const bytes = new Uint8Array(size), v = new DataView(bytes.buffer);
  let p = 0;
  const u16 = n => { v.setUint16(p, n, true); p += 2; };
  const u32 = n => { v.setUint32(p, n, true); p += 4; };
  const put = b => { bytes.set(b, p); p += b.length; };
  for (const e of entries) {
    e.offset = p; e.crc = crc32(e.data);
    u32(0x04034b50); u16(20); u16(0x800); u16(0); u16(0); u16(33);
    u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0); put(e.name); put(e.data);
  }
  const start = p;
  for (const e of entries) {
    u32(0x02014b50); u16(20); u16(20); u16(0x800); u16(0); u16(0); u16(33);
    u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length);
    u16(0); u16(0); u16(0); u16(0); u32(0); u32(e.offset); put(e.name);
  }
  const length = p - start;
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length); u32(length); u32(start); u16(0);
  return bytes;
}
