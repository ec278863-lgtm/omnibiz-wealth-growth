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

const DANGEROUS = /\.(exe|dll|com|scr|msi|bat|cmd|sh|ps1|vbs|vbe|wsf|js|mjs|jar|apk|aab|ipa|app|dmg|pkg|deb|rpm|bin|so|elf|php|py|rb|pl|lnk|reg|hta|svg|swf|iso|img|docm|xlsm|pptm|html?|zip|rar|7z|gz|tar)$/i;

export function checkName(name: string, allowed: string[]): string {
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > 120 || /[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name) || name.startsWith('.') || name.includes('..')) {
    throw bad('This file name is not allowed');
  }
  const parts = name.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts.pop()!.replace(/^jpeg$/, 'jpg') : '';
  if (!allowed.includes(ext) || !FILE_TYPES[ext]) throw bad(`Allowed file types: ${allowed.join(', ')}`);
  // Catches names such as "invoice.exe.pdf"
  if (parts.slice(1).some((p) => DANGEROUS.test(`.${p}`))) throw bad('This file name is not allowed');
  return ext;
}

interface ZipEntry { name: string; size: number; encrypted: boolean }

/** Reads the ZIP central directory without unpacking anything. */
export function zipEntries(data: Buffer): ZipEntry[] {
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw bad('The file content does not match its type');
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  if (count === 0 || count > 2000) throw bad('The archive is empty, too large or uses an unsupported format');
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw bad('The archive is damaged');
    const nameLength = data.readUInt16LE(at + 28);
    entries.push({
      name: data.subarray(at + 46, at + 46 + nameLength).toString('utf8'),
      size: data.readUInt32LE(at + 24),
      encrypted: (data.readUInt16LE(at + 8) & 1) === 1,
    });
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return entries;
}

function checkZip(data: Buffer, ext: string, maxBytes: number) {
  const entries = zipEntries(data);
  // Ordinary web pages are a normal part of an EPUB book.
  const risky = (name: string) => DANGEROUS.test(name) && !(ext === 'epub' && /\.html?$/i.test(name));
  let total = 0;
  for (const e of entries) {
    if (e.encrypted) throw bad('Password-protected archives cannot be checked');
    if (e.name.startsWith('/') || e.name.includes('\\') || e.name.split('/').includes('..') || /^[a-z]:/i.test(e.name)) {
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
    if (/\/(JavaScript|JS|Launch|EmbeddedFile)\b/.test(data.toString('latin1'))) {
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
