import { R2Storage, LocalStorage, StorageAdapter } from '../../adapters/storage';

const key = `files/10000000-0000-4000-8000-000000000001/${'a'.repeat(48)}`;
const options = { accountId: 'acct', accessKeyId: 'AKIDTEST', secretAccessKey: 'not-a-real-secret', bucket: 'private-bucket' };

describe('storage adapters', () => {
  it('signs short-lived R2 links without exposing the secret', async () => {
    const url = await new R2Storage(options).downloadUrl(key, 'My guide.pdf', 60);
    expect(url).toContain('acct.r2.cloudflarestorage.com');
    expect(url).toContain('X-Amz-Expires=60');
    expect(url).toContain('X-Amz-Signature=');
    expect(url).toContain('attachment');
    expect(url).not.toContain('not-a-real-secret');
  });
  it('sends uploads and deletes to the private bucket', async () => {
    const sent: any[] = [];
    const r2: StorageAdapter = new R2Storage(options, { send: async (c: any) => { sent.push(c.input); } } as any);
    await r2.put(key, Buffer.from('x'), 'application/pdf');
    await r2.remove(key);
    expect(sent.map((s) => [s.Bucket, s.Key])).toEqual([['private-bucket', key], ['private-bucket', key]]);
    expect(sent[0].ACL).toBeUndefined();
  });
  it('refuses unsafe keys and missing configuration', async () => {
    for (const bad of ['../secret', 'files/../../etc/passwd', 'files/x/y']) {
      await expect(new LocalStorage().put(bad, Buffer.from('x'))).rejects.toThrow(/Invalid storage key/);
      await expect(new R2Storage(options).downloadUrl(bad, 'a', 60)).rejects.toThrow(/Invalid storage key/);
    }
    expect(() => new R2Storage({ ...options, secretAccessKey: '' })).toThrow(/configured/);
  });
  it('applies the same link limit and private headers on R2 as locally', async () => {
    const url = new URL(await new R2Storage(options).downloadUrl(key, 'a.pdf', 10_000_000));
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('response-cache-control')).toBe('private, no-store');
  });
  it('never overwrites a stored file on R2', async () => {
    const sent: any[] = [];
    await new R2Storage(options, { send: async (c: any) => { sent.push(c.input); } } as any).put(key, Buffer.from('x'), 'application/pdf');
    expect(sent[0].IfNoneMatch).toBe('*');
  });
});
