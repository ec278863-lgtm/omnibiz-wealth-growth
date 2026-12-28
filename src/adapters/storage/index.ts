/**
 * Private file storage. Local disk for development and tests; Cloudflare R2 or Backblaze B2
 * when deployed. None of them ever exposes a public URL; downloads use short-lived signed links.
 */
import fs from 'fs/promises';
import path from 'path';
import { S3Client, S3ClientConfig, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../../config';
import { b2AddressProblems } from '../../config/environment';
import { hmacSha256, timingSafeEqual } from '../../utils/crypto';

export interface StorageAdapter {
  put(key: string, data: Buffer, mimeType: string): Promise<void>;
  remove(key: string): Promise<void>;
  downloadUrl(key: string, fileName: string, ttlSeconds: number): Promise<string>;
}

// Only keys this server generates: files/<uuid>/<48 hex characters>
const KEY = /^files\/[0-9a-f-]{36}\/[0-9a-f]{48}$/;
export function assertKey(key: string): string {
  if (!KEY.test(key)) throw new Error('Invalid storage key');
  return key;
}

/** One rule for every provider: a download link never lasts longer than five minutes. */
export function linkSeconds(ttl: number): number {
  return Number.isFinite(ttl) ? Math.min(Math.floor(ttl), 300) : 60;
}

export function attachment(fileName: string): string {
  return `attachment; filename="${fileName.replace(/[^A-Za-z0-9 ._-]/g, '_')}"`;
}

function signingSecret(): string {
  if (!config.isLocal) throw new Error('Local storage is only for development and testing');
  return config.download.tokenSecret;
}

export class LocalStorage implements StorageAdapter {
  private file(key: string) { return path.join(path.resolve(config.storage.localDir), assertKey(key)); }

  async put(key: string, data: Buffer) {
    signingSecret();
    await fs.mkdir(path.dirname(this.file(key)), { recursive: true, mode: 0o700 });
    await fs.writeFile(this.file(key), data, { flag: 'wx', mode: 0o600 });
  }
  async remove(key: string) { await fs.rm(this.file(key), { force: true }); }
  async read(key: string) { return fs.readFile(this.file(key)); }

  private sign(key: string, fileName: string, expires: number) {
    return hmacSha256(signingSecret(), `${key}\n${fileName}\n${expires}`);
  }
  async downloadUrl(key: string, fileName: string, ttlSeconds: number) {
    const expires = Math.floor(Date.now() / 1000) + linkSeconds(ttlSeconds);
    const q = new URLSearchParams({ key: assertKey(key), name: fileName, expires: String(expires), sig: this.sign(key, fileName, expires) });
    return `/api/v1/files/blob?${q}`;
  }
  verify(key: string, fileName: string, expires: number, sig: string): boolean {
    return KEY.test(key) && expires > Date.now() / 1000 && timingSafeEqual(sig, this.sign(key, fileName, expires));
  }
}

/** Signed download links are made the same way for every S3-compatible provider. */
abstract class S3Storage implements StorageAdapter {
  protected constructor(protected client: S3Client, protected bucket: string) {}
  abstract put(key: string, data: Buffer, mimeType: string): Promise<void>;
  abstract remove(key: string): Promise<void>;
  async downloadUrl(key: string, fileName: string, ttlSeconds: number) {
    return getSignedUrl(this.client, new GetObjectCommand({
      Bucket: this.bucket, Key: assertKey(key),
      ResponseContentDisposition: attachment(fileName), ResponseContentType: 'application/octet-stream', ResponseCacheControl: 'private, no-store',
    }), { expiresIn: linkSeconds(ttlSeconds) });
  }
}

export interface R2Options { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }

export class R2Storage extends S3Storage {
  constructor(options: R2Options, client?: S3Client) {
    if (!options.accountId || !options.accessKeyId || !options.secretAccessKey || !options.bucket) {
      throw new Error('R2 storage is not fully configured');
    }
    super(client ?? new S3Client({
      region: 'auto',
      endpoint: `https://${options.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    }), options.bucket);
  }
  async put(key: string, data: Buffer, mimeType: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: assertKey(key), Body: data, ContentType: mimeType, IfNoneMatch: '*' }));
  }
  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: assertKey(key) }));
  }
}

export interface B2Options { endpoint: string; region: string; bucket: string; keyId: string; applicationKey: string }

export class B2Storage extends S3Storage {
  /** overrides exists for tests, which replace the network layer. */
  constructor(options: B2Options, client?: S3Client, overrides: S3ClientConfig = {}) {
    if (!options.endpoint || !options.region || !options.bucket || !options.keyId || !options.applicationKey) {
      throw new Error('B2 storage is not fully configured');
    }
    const [problem] = b2AddressProblems(options.endpoint, options.region);
    if (problem) throw new Error(problem);
    super(client ?? new S3Client({
      region: options.region,
      endpoint: options.endpoint.replace(/\/$/, ''),
      credentials: { accessKeyId: options.keyId, secretAccessKey: options.applicationKey },
      // Newer AWS SDKs add checksum headers by default, which Backblaze does not accept.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...overrides,
    }), options.bucket);
  }
  async put(key: string, data: Buffer, mimeType: string) {
    // No IfNoneMatch: B2 does not implement conditional writes. Every key is new and random.
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: assertKey(key), Body: data, ContentType: mimeType }));
  }
  /** B2 keeps every version, and a plain delete only hides the file. So each version is removed. */
  async remove(key: string) {
    assertKey(key);
    let KeyMarker: string | undefined;
    let VersionIdMarker: string | undefined;
    do {
      const page = await this.client.send(new ListObjectVersionsCommand({ Bucket: this.bucket, Prefix: key, KeyMarker, VersionIdMarker }));
      for (const v of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
        if (v.Key !== key) continue;
        await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key, VersionId: v.VersionId }));
      }
      KeyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
      VersionIdMarker = page.IsTruncated ? page.NextVersionIdMarker : undefined;
    } while (KeyMarker);
  }
}

const PROVIDERS: Record<string, () => StorageAdapter> = {
  local: () => new LocalStorage(),
  r2: () => new R2Storage(config.storage.r2),
  b2: () => new B2Storage(config.storage.b2),
};

let instance: StorageAdapter | undefined;
export function getStorage(): StorageAdapter {
  const name = config.storage.provider;
  if (!Object.prototype.hasOwnProperty.call(PROVIDERS, name)) throw new Error('STORAGE_PROVIDER must be local, r2 or b2');
  instance ??= PROVIDERS[name]();
  return instance;
}
