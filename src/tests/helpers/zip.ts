/** Builds a minimal ZIP (stored entries) for testing. */
export function zip(entries: [string, string][]): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const n = Buffer.from(name), c = Buffer.from(content);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt32LE(c.length, 18); l.writeUInt32LE(c.length, 22); l.writeUInt16LE(n.length, 26);
    const d = Buffer.alloc(46); d.writeUInt32LE(0x02014b50, 0); d.writeUInt32LE(c.length, 20); d.writeUInt32LE(c.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(offset, 42);
    locals.push(l, n, c); central.push(d, n);
    offset += 30 + n.length + c.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
