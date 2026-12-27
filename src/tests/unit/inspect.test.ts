import { inspectFile, FILE_TYPES } from '../../services/files/inspect';
import { zip } from '../helpers/zip';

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
