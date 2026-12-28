/** Which storage the app actually picks. Each case loads configuration and storage afresh. */
type StorageModule = typeof import('../../adapters/storage');

function load(env: Record<string, string>): StorageModule {
  const before = process.env;
  process.env = { ...before, ...env };
  try {
    let loaded: StorageModule | undefined;
    jest.isolateModules(() => { loaded = require('../../adapters/storage'); });
    return loaded!;
  } finally { process.env = before; }
}

const b2 = {
  STORAGE_PROVIDER: 'b2', B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com', B2_REGION: 'us-east-005',
  B2_BUCKET: 'omnibiz-staging-private', B2_KEY_ID: 'fixture-key-id', B2_APPLICATION_KEY: 'fixture-application-key',
};
const r2 = {
  STORAGE_PROVIDER: 'r2', R2_ACCOUNT_ID: 'fixtureaccount', R2_ACCESS_KEY_ID: 'fixture-key-id',
  R2_SECRET_ACCESS_KEY: 'fixture-secret', R2_BUCKET: 'omnibiz-staging-files',
};
const key = `files/10000000-0000-4000-8000-000000000001/${'a'.repeat(48)}`;

describe('getStorage', () => {
  it('selects B2 when STORAGE_PROVIDER=b2', async () => {
    const storage = load(b2);
    const chosen = storage.getStorage();
    expect(chosen).toBeInstanceOf(storage.B2Storage);
    expect(storage.getStorage()).toBe(chosen);
    const url = new URL(await chosen.downloadUrl(key, 'a.pdf', 60));
    expect(url.host).toBe('omnibiz-staging-private.s3.us-east-005.backblazeb2.com');
  });
  it('selects R2 when STORAGE_PROVIDER=r2', async () => {
    const storage = load(r2);
    expect(storage.getStorage()).toBeInstanceOf(storage.R2Storage);
    const url = new URL(await storage.getStorage().downloadUrl(key, 'a.pdf', 60));
    expect(url.host).toBe('omnibiz-staging-files.fixtureaccount.r2.cloudflarestorage.com');
  });
  it('selects local storage when STORAGE_PROVIDER=local', () => {
    const storage = load({ STORAGE_PROVIDER: 'local' });
    expect(storage.getStorage()).toBeInstanceOf(storage.LocalStorage);
  });
  it.each(['', 'B2', 's3', 'constructor', 'toString', '__proto__'])('refuses the provider "%s"', (name) => {
    expect(() => load({ ...b2, STORAGE_PROVIDER: name }).getStorage()).toThrow('STORAGE_PROVIDER must be local, r2 or b2');
  });
  it('does not fall back to another provider when B2 settings are missing', () => {
    expect(() => load({ ...r2, ...b2, B2_APPLICATION_KEY: '' }).getStorage()).toThrow('B2 storage is not fully configured');
  });
});
