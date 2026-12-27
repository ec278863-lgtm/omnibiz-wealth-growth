/**
 * Checks an upload's name, declared type, size and content. This is NOT antivirus
 * scanning: a file that passes can still be harmful and needs human review.
 */
const bad = (message: string) => Object.assign(new Error(message), { status: 400 });

export const FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
};

const DANGEROUS = /\.(exe|dll|com|scr|msi|bat|cmd|sh|ps1|vbs|vbe|wsf|js|mjs|jar|apk|aab|ipa|app|dmg|pkg|deb|rpm|bin|so|elf|php|py|rb|pl|lnk|reg|hta|svg|swf|iso|img|docm|xlsm|pptm|dotm|xlam|ppam|xll|psm1|cpl|msp|msc|chm|jse|vb|ws|wsh|scf|url|desktop|command|appx|msix|mht|shtm|shtml|html?|zip|rar|7z|gz|tar)$/i;

export function checkName(name: string, allowed: string[]): string {
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > 120 || /[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name) || name.startsWith('.') || name.includes('..')) {
    throw bad('This file name is not allowed');
  }
  const parts = name.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts.pop()!.replace(/^jpeg$/, 'jpg') : '';
  if (!allowed.includes(ext) || !FILE_TYPES[ext]) throw bad(`Allowed file types: ${allowed.join(', ')}`);
  // Catches names such as "invoice.exe.pdf"
  if (parts.slice(1).some((p) => DANGEROUS.test(`.${p.trim()}`))) throw bad('This file name is not allowed');
  return ext;
}

interface ZipEntry { name: string; size: number; encrypted: boolean }

const damaged = () => bad('The archive is damaged or arranged in an unusual way');

/** Some programs take a file name from this extra field instead, so it must say the same thing. */
function checkExtraNames(extra: Buffer, name: Buffer) {
  for (let i = 0; i + 4 <= extra.length; i += 4 + extra.readUInt16LE(i + 2)) {
    if (extra.readUInt16LE(i) === 0x7075 && !extra.subarray(i + 9, i + 4 + extra.readUInt16LE(i + 2)).equals(name)) throw damaged();
  }
}

/**
 * Reads a ZIP without unpacking it. Different programs read a ZIP in different ways,
 * so the file is refused unless every way of reading it gives the same list.
 */
export function zipEntries(data: Buffer): ZipEntry[] {
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw bad('The file content does not match its type');
  const count = data.readUInt16LE(end + 10);
  const directory = data.readUInt32LE(end + 16);
  if (count === 0 || count > 2000) throw bad('The archive is empty, too large or uses an unsupported format');
  if (end + 22 + data.readUInt16LE(end + 20) !== data.length || data.readUInt16LE(end + 8) !== count ||
      directory + data.readUInt32LE(end + 12) !== end) throw damaged();

  const entries: ZipEntry[] = [];
  const spans: { start: number; stop: number; described: boolean }[] = [];
  let at = directory;
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || data.readUInt32LE(at) !== 0x02014b50) throw damaged();
    const flags = data.readUInt16LE(at + 8);
    const nameLength = data.readUInt16LE(at + 28), extraLength = data.readUInt16LE(at + 30);
    const name = data.subarray(at + 46, at + 46 + nameLength);
    checkExtraNames(data.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength), name);

    const local = data.readUInt32LE(at + 42);
    if (local + 30 > directory || data.readUInt32LE(local) !== 0x04034b50) throw damaged();
    const localName = data.readUInt16LE(local + 26), localExtra = data.readUInt16LE(local + 28);
    if (!data.subarray(local + 30, local + 30 + localName).equals(name)) throw damaged();
    checkExtraNames(data.subarray(local + 30 + localName, local + 30 + localName + localExtra), name);
    spans.push({ start: local, stop: local + 30 + localName + localExtra + data.readUInt32LE(at + 20), described: (flags & 8) !== 0 });

    entries.push({ name: name.toString('utf8'), size: data.readUInt32LE(at + 24), encrypted: (flags & 1) === 1 });
    at += 46 + nameLength + extraLength + data.readUInt16LE(at + 32);
  }
  if (at !== end) throw damaged();

  // Entries must sit back to back, leaving no room for unlisted files.
  spans.sort((a, b) => a.start - b.start);
  if (spans[0].start !== 0) throw damaged();
  spans.forEach((span, i) => {
    const gap = (i + 1 < spans.length ? spans[i + 1].start : directory) - span.stop;
    if (!(span.described ? [12, 16, 20, 24] : [0]).includes(gap)) throw damaged();
  });
  return entries;
}

function checkZip(data: Buffer, ext: string, maxBytes: number) {
  const entries = zipEntries(data);
  // Ordinary web pages are a normal part of an EPUB book.
  const risky = (name: string) => DANGEROUS.test(name) && !(ext === 'epub' && /\.html?$/i.test(name));
  let total = 0;
  for (const e of entries) {
    if (e.encrypted) throw bad('Password-protected archives cannot be checked');
    // Control characters, ':' and trailing dots or spaces are ways to disguise a file type.
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f:\\]/.test(e.name) || e.name.startsWith('/') || e.name.split('/').some((part) => /[. ]$/.test(part))) {
      throw bad('The archive contains an unsafe path');
    }
    if (risky(e.name) || /vbaProject\.bin$/i.test(e.name)) throw bad('The archive contains a file type that is not allowed');
    total += e.size;
  }
  if (total > maxBytes * 8) throw bad('The archive expands to too much data');
  const has = (name: string) => entries.some((e) => e.name === name);
  if (ext === 'docx' && !(has('[Content_Types].xml') && has('word/document.xml'))) throw bad('This is not a Word document');
  if (ext === 'xlsx' && !(has('[Content_Types].xml') && has('xl/workbook.xml'))) throw bad('This is not an Excel workbook');
  if (ext === 'epub' && !(has('mimetype') && data.subarray(30, 58).toString() === 'mimetypeapplication/epub+zip')) {
    throw bad('This is not an EPUB book');
  }
}

export function inspectFile(input: { name: string; mimeType: string; data: Buffer; allowed: string[]; maxBytes: number }) {
  const { name, mimeType, data, allowed, maxBytes } = input;
  const ext = checkName(name, allowed);
  if (mimeType !== FILE_TYPES[ext]) throw bad('The file type does not match the file name');
  if (!data.length) throw bad('The file is empty');
  if (data.length > maxBytes) throw Object.assign(bad('The file is too large'), { status: 413 });

  const starts = (hex: string) => data.subarray(0, hex.length / 2).toString('hex') === hex;
  const mismatch = () => bad('The file content does not match its type');
  if (ext === 'pdf') {
    if (!starts('255044462d') || !data.subarray(-2048).includes('%%EOF')) throw mismatch();
    // Best effort only: compressed PDF objects can hide these.
    // PDF names may spell letters as #xx codes, so decode them first.
    const text = data.toString('latin1').replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (/\/(JavaScript|JS|Launch|EmbeddedFile)\b/.test(text)) {
      throw bad('PDFs with scripts or attached files are not allowed');
    }
  } else if (ext === 'png') {
    if (!starts('89504e470d0a1a0a')) throw mismatch();
  } else if (ext === 'jpg') {
    if (!starts('ffd8ff')) throw mismatch();
  } else {
    if (!starts('504b0304')) throw mismatch();
    checkZip(data, ext, maxBytes);
  }
  return { ext, mimeType };
}
