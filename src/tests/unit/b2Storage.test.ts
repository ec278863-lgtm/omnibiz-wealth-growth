/**
 * Backblaze B2. The network is replaced, so these check the requests the real AWS SDK builds.
 * They do not show that Backblaze accepts them: no live B2 connection is made.
 */
import { B2Storage, R2Storage, B2Options } from '../../adapters/storage';
import { deploymentProblems } from '../../config/environment';

const key = `files/10000000-0000-4000-8000-000000000001/${'a'.repeat(48)}`;
const options: B2Options = {
  endpoint: 'https://s3.us-east-005.backblazeb2.com', region: 'us-east-005', bucket: 'omnibiz-staging-private',
  keyId: 'fixture-key-id', applicationKey: 'fixture-application-key',
};

/** Records every request and answers from the list, in order. */
function network(...replies: Array<{ status?: number; body?: string }>) {
  const sent: any[] = [];
  const requestHandler = {
    handle: async (request: any) => {
      sent.push(request);
      const { status = 200, body = '' } = replies.shift() ?? {};
      const { Readable } = await import('stream');
      return { response: { statusCode: status, headers: { 'content-type': 'application/xml' }, body: Readable.from([Buffer.from(body)]) } };
    },
  };
  return { sent, storage: new B2Storage(options, undefined, { requestHandler, maxAttempts: 1 }) };
}

describe('Backblaze B2 storage', () => {
  it('uploads to the private bucket without headers B2 refuses', async () => {
    const { sent, storage } = network();
    await storage.put(key, Buffer.from('file bytes'), 'application/pdf');
    const [r] = sent;
    expect(r.method).toBe('PUT');
    expect(`${r.hostname}${r.path}`).toBe(`omnibiz-staging-private.s3.us-east-005.backblazeb2.com/${key}`);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers.authorization).toContain('Credential=fixture-key-id/');
    expect(r.headers.authorization).toContain('/us-east-005/s3/aws4_request');
    const names = Object.keys(r.headers).join(' ').toLowerCase();
    expect(names).not.toMatch(/checksum|if-none-match|x-amz-acl|x-amz-tagging/);
    expect(JSON.stringify(r.headers)).not.toContain(options.applicationKey);
  });

  it('signs a short private download link', async () => {
    const url = new URL(await network().storage.downloadUrl(key, 'My "guide".pdf', 10_000_000));
    expect(url.host).toBe('omnibiz-staging-private.s3.us-east-005.backblazeb2.com');
    expect(url.pathname).toBe(`/${key}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Credential')).toContain('/us-east-005/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('response-content-disposition')).toBe('attachment; filename="My _guide_.pdf"');
    expect(url.searchParams.get('response-cache-control')).toBe('private, no-store');
    expect(url.search.toLowerCase()).not.toContain('checksum');
    expect(url.toString()).not.toContain(options.applicationKey);
  });

  it('removes every version of exactly that file, across pages', async () => {
    const page = (truncated: boolean, inner: string) =>
      ({ body: `<?xml version="1.0"?><ListVersionsResult><IsTruncated>${truncated}</IsTruncated>${truncated ? `<NextKeyMarker>${key}</NextKeyMarker><NextVersionIdMarker>v1</NextVersionIdMarker>` : ''}${inner}</ListVersionsResult>` });
    const version = (tag: string, k: string, id: string) => `<${tag}><Key>${k}</Key><VersionId>${id}</VersionId></${tag}>`;
    const { sent, storage } = network(
      page(true, version('Version', key, 'v1') + version('Version', `${key}-other`, 'x')),
      { status: 204 },
      page(false, version('DeleteMarker', key, 'v2')),
      { status: 204 });
    await storage.remove(key);
    expect(sent.map((r) => r.method)).toEqual(['GET', 'DELETE', 'GET', 'DELETE']);
    expect(sent.filter((r) => r.method === 'DELETE').map((r) => r.query.versionId)).toEqual(['v1', 'v2']);
    expect(sent[2].query['version-id-marker']).toBe('v1');
  });

  it.each([['InvalidAccessKeyId', 403], ['SignatureDoesNotMatch', 403], ['AccessDenied', 403], ['NotImplemented', 501]])(
    'reports %s as a failure without the application key', async (code, status) => {
      const reply = { status, body: `<?xml version="1.0"?><Error><Code>${code}</Code><Message>refused</Message></Error>` };
      for (const act of [(s: B2Storage) => s.put(key, Buffer.from('x'), 'application/pdf'), (s: B2Storage) => s.remove(key)]) {
        const error = await act(network(reply).storage).then(() => null, (e) => e);
        expect(error?.name).toBe(code);
        expect(error.$metadata.httpStatusCode).toBe(status); // the error handler answers these with a plain 500
        expect(`${error.message} ${error.stack}`).not.toContain(options.applicationKey);
      }
    });

  it('accepts only a matching Backblaze address and complete settings', () => {
    for (const endpoint of ['http://s3.us-east-005.backblazeb2.com', 'https://s3.us-west-004.backblazeb2.com',
      'https://example.com', 'https://s3.us-east-005.backblazeb2.com.example.com', 'https://s3.us-east-005.backblazeb2.com/bucket']) {
      expect(() => new B2Storage({ ...options, endpoint })).toThrow(/B2_ENDPOINT/);
    }
    expect(() => new B2Storage({ ...options, region: 'auto' })).toThrow(/B2_REGION/);
    for (const name of Object.keys(options)) {
      expect(() => new B2Storage({ ...options, [name]: '' })).toThrow(/not fully configured/);
    }
    expect(() => new B2Storage(options)).not.toThrow();
  });

  it('refuses unsafe keys before any request', async () => {
    const { sent, storage } = network();
    for (const bad of ['', 'files/', '../secret']) {
      await expect(storage.put(bad, Buffer.from('x'), 'application/pdf')).rejects.toThrow(/Invalid storage key/);
      await expect(storage.remove(bad)).rejects.toThrow(/Invalid storage key/);
    }
    expect(sent).toEqual([]);
  });

  it('leaves R2 on its own address and behaviour', async () => {
    const url = await new R2Storage({ accountId: 'acct', accessKeyId: 'id', secretAccessKey: 's', bucket: 'b' }).downloadUrl(key, 'a.pdf', 60);
    expect(url).toContain('acct.r2.cloudflarestorage.com');
    expect(url).not.toContain('backblazeb2');
  });
});

const staging: NodeJS.ProcessEnv = {
  DATABASE_URL: 'postgresql://u:p@db.invalid/omnibiz_staging?sslmode=require', PUBLIC_URL: 'https://staging.invalid',
  TRUST_PROXY: '1', STAGING_ACCESS_PASSWORD: 'x'.repeat(20), STORAGE_PROVIDER: 'b2',
  B2_ENDPOINT: options.endpoint, B2_REGION: options.region, B2_BUCKET: options.bucket,
  B2_KEY_ID: 'fixture', B2_APPLICATION_KEY: 'fixture-secret-value',
};
const r2Settings = { R2_ACCOUNT_ID: 'f', R2_ACCESS_KEY_ID: 'f', R2_SECRET_ACCESS_KEY: 'f', R2_BUCKET: 'omnibiz-staging-files' };

describe('choosing B2 for staging or production', () => {
  it('needs no R2 settings', () => expect(deploymentProblems(staging, 'staging')).toEqual([]));
  it.each(['B2_ENDPOINT', 'B2_REGION', 'B2_BUCKET', 'B2_KEY_ID', 'B2_APPLICATION_KEY'])('needs %s, even when R2 is filled in', (name) => {
    const problems = deploymentProblems({ ...staging, ...r2Settings, [name]: '' }, 'staging');
    expect(problems).toContain(`${name} is missing`);
    expect(problems.join()).not.toContain('R2_');
  });
  it.each(['production', 'staging'] as const)('accepts complete B2 and complete R2 settings in %s', (name) => {
    const data = name === 'staging' ? {} : {
      DATABASE_URL: 'postgresql://u:p@db.invalid/omnibiz?sslmode=require', B2_BUCKET: 'omnibiz-private',
    };
    const r2Bucket = name === 'staging' ? r2Settings.R2_BUCKET : 'omnibiz-files';
    expect(deploymentProblems({ ...staging, ...data }, name)).toEqual([]);
    expect(deploymentProblems({ ...staging, ...data, ...r2Settings, R2_BUCKET: r2Bucket, STORAGE_PROVIDER: 'r2' }, name)).toEqual([]);
  });
  it.each(['production', 'staging'] as const)('refuses local or unknown storage in %s', (name) => {
    for (const provider of ['local', 'B2', 's3', '']) {
      const problems = deploymentProblems({ ...staging, STORAGE_PROVIDER: provider }, name);
      expect(problems).toContain('STORAGE_PROVIDER must be r2 or b2');
      expect(problems.join()).not.toMatch(/R2_|B2_/); // no settings are demanded for a provider nobody chose
    }
  });
  it('does not let B2 settings stand in for R2', () => {
    expect(deploymentProblems({ ...staging, STORAGE_PROVIDER: 'r2' }, 'staging').join()).toContain('R2_SECRET_ACCESS_KEY is missing');
  });
  it('keeps staging and production buckets apart and never repeats a value', () => {
    const problems = deploymentProblems({ ...staging, B2_BUCKET: 'omnibiz-private', B2_ENDPOINT: 'https://wrong.invalid' }, 'staging').join();
    expect(problems).toContain('B2_BUCKET must contain "staging"');
    expect(problems).toContain('B2_ENDPOINT');
    expect(problems).not.toMatch(/fixture-secret-value|wrong\.invalid|omnibiz-private/);
    expect(deploymentProblems(staging, 'production').join()).toContain('B2_BUCKET must not contain "staging"');
  });
});
