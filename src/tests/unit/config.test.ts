/** Loads the settings afresh with a chosen environment. */
function load(env: Record<string, string | undefined>) {
  const before = { ...process.env };
  try {
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    let config: any;
    jest.isolateModules(() => { config = require('../../config').config; });
    return config;
  } finally { process.env = before; }
}
const live = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://x@db/x', EXTERNAL_JWT: 'false' };

describe('settings outside development', () => {
  it('needs a database address', () => {
    expect(() => load({ ...live, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });
  it('refuses short or placeholder sign-in secrets', () => {
    for (const JWT_SECRET of ['short', 'change-me-to-a-long-random-secret-from-main-app']) {
      expect(() => load({ ...live, EXTERNAL_JWT: 'true', JWT_SECRET })).toThrow(/JWT_SECRET/);
    }
  });
  it('never signs links with a placeholder', () => {
    for (const DOWNLOAD_TOKEN_SECRET of [undefined, 'change-me-download-token-secret', 'dev-download-secret']) {
      const secret = load({ ...live, DOWNLOAD_TOKEN_SECRET }).download.tokenSecret;
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
    }
  });
  it('keeps mock payments off', () => {
    expect(load({ ...live, ALLOW_MOCK_PAYMENTS: 'true' }).allowMockPayments).toBe(false);
  });
});
