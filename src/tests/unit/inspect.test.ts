import { inspectFile, FILE_TYPES } from '../../services/files/inspect';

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

const allowed = Object.keys(FILE_TYPES);
const check = (name: string, data: Buffer, type = FILE_TYPES[name.split('.').pop()!.toLowerCase()]) =>
  () => inspectFile({ name, data, mimeType: type, allowed, maxBytes: 100_000 });
const goodPdf = Buffer.from('%PDF-1.4\nhello\n%%EOF');

describe('upload checks', () => {
  it('accepts good files', () => {
    expect(check('a.pdf', goodPdf)).not.toThrow();
    expect(check('pack.zip', zip([['notes/a.txt', 'x']]))).not.toThrow();
    expect(check('a.docx', zip([['[Content_Types].xml', 'x'], ['word/document.xml', 'x']]))).not.toThrow();
    expect(check('a.epub', zip([['mimetype', 'application/epub+zip'], ['c.html', 'x']]))).not.toThrow();
  });
  it('rejects malicious and path-like names', () => {
    for (const name of ['../a.pdf', 'a/b.pdf', 'a\\b.pdf', '.hidden.pdf', 'x.exe', 'x.exe.pdf', 'x.svg', 'x.html', 'noext', 'a\u202e.pdf', 'a\u0000.pdf', `${'a'.repeat(130)}.pdf`]) {
      expect([name, check(name, goodPdf, 'application/pdf')]).toBeDefined();
      expect(check(name, goodPdf, 'application/pdf')).toThrow();
    }
  });
  it('rejects mismatched types, content and size', () => {
    expect(check('a.pdf', goodPdf, 'image/png')).toThrow(/does not match/);
    expect(check('a.pdf', Buffer.from('MZ\x90\x00 program'))).toThrow(/content/);
    expect(check('a.png', goodPdf)).toThrow(/content/);
    expect(check('a.pdf', Buffer.alloc(0))).toThrow(/empty/);
    expect(check('a.pdf', Buffer.concat([goodPdf, Buffer.alloc(200_000)]))).toThrow(/large/);
    expect(check('a.pdf', Buffer.from('%PDF-1.4\n<</JavaScript 1>>\n%%EOF'))).toThrow(/scripts/);
  });
  it('rejects dangerous archive contents', () => {
    for (const entry of ['run.exe', 'a.apk', 'x/y.js', '../evil.txt', '/etc/passwd', 'inner.zip', 'word/vbaProject.bin']) {
      expect(check('a.zip', zip([[entry, 'x']]))).toThrow();
    }
    expect(check('a.docx', zip([['a.txt', 'x']]))).toThrow(/Word/);
  });
});
