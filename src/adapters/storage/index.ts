/**
 * Private file storage. Local disk for development and tests, Cloudflare R2 for production.
 * Neither ever exposes a public URL; downloads use short-lived signed links.
 */
import fs from 'fs/promises';
import path from 'path';
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../../config';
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

/** One rule for both providers: a download link never lasts longer than five minutes. */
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

export interface R2Options { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }

export class R2Storage implements StorageAdapter {
  private client: S3Client;
  constructor(private options: R2Options, client?: S3Client) {
    if (!options.accountId || !options.accessKeyId || !options.secretAccessKey || !options.bucket) {
      throw new Error('R2 storage is not fully configured');
    }
    this.client = client ?? new S3Client({
      region: 'auto',
      endpoint: `https://${options.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    });
  }
  async put(key: string, data: Buffer, mimeType: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.options.bucket, Key: assertKey(key), Body: data, ContentType: mimeType, IfNoneMatch: '*' }));
  }
  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: assertKey(key) }));
  }
  async downloadUrl(key: string, fileName: string, ttlSeconds: number) {
    return getSignedUrl(this.client, new GetObjectCommand({
      Bucket: this.options.bucket, Key: assertKey(key),
      ResponseContentDisposition: attachment(fileName), ResponseContentType: 'application/octet-stream', ResponseCacheControl: 'private, no-store',
    }), { expiresIn: linkSeconds(ttlSeconds) });
  }
}

let instance: StorageAdapter | undefined;
export function getStorage(): StorageAdapter {
  if (!['local', 'r2'].includes(config.storage.provider)) throw new Error('STORAGE_PROVIDER must be local or r2');
  instance ??= config.storage.provider === 'r2' ? new R2Storage(config.storage.r2) : new LocalStorage();
  return instance;
}
