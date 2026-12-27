/** Staging mode, the environment rules and the remaining sign-in gap. Values here are made up. */
import request from 'supertest';
import { randomUUID } from 'crypto';
import { environmentName, deploymentProblems } from '../../config/environment';
import app from '../../index';
import { config } from '../../config';
import { closePool } from '../../db/client';

const password = 'fixture-staging-password-only';
const good: Record<string, string> = {
  NODE_ENV: 'staging', DATABASE_URL: 'postgresql://u:p@db.invalid/omnibiz_staging?sslmode=require',
  PUBLIC_URL: 'https://staging.invalid', TRUST_PROXY: '1', STORAGE_PROVIDER: 'r2', R2_ACCOUNT_ID: 'fixture',
  R2_ACCESS_KEY_ID: 'fixture', R2_SECRET_ACCESS_KEY: 'fixture', R2_BUCKET: 'omnibiz-staging-files',
  STAGING_ACCESS_PASSWORD: password, ALLOW_MOCK_PAYMENTS: '', CORS_ORIGINS: '', EXTERNAL_JWT: 'false',
  PAYSTACK_SECRET_KEY: '', PAYSTACK_WEBHOOK_SECRET: '',
};

/** Starts a second copy of the app with other settings. */
function start(env: Record<string, string>) {
  const before = process.env;
  process.env = { ...before, ...env };
  try {
    let loaded: any;
    jest.isolateModules(() => { loaded = require('../../index').default; });
    return loaded as typeof app;
  } finally { process.env = before; }
}
const basic = `Basic ${Buffer.from(`anyone:${password}`).toString('base64')}`;

afterAll(closePool);

describe('environments', () => {
  it('never falls back to development', () => {
    expect(environmentName(undefined)).toBe('production');
    for (const typo of ['stagng', 'Staging', 'prod', 'dev']) expect(() => environmentName(typo)).toThrow(/NODE_ENV/);
  });
  it('accepts a complete staging set-up', () => expect(deploymentProblems(good, 'staging')).toEqual([]));
  it.each([
    ['DATABASE_URL', ''], ['DATABASE_URL', 'postgresql://u:p@db.invalid/omnibiz?sslmode=require'],
    ['DATABASE_URL', 'postgresql://u:p@db.invalid/omnibiz_staging'], ['PUBLIC_URL', 'http://staging.invalid'],
    ['TRUST_PROXY', '0'], ['STORAGE_PROVIDER', 'local'], ['R2_BUCKET', 'omnibiz-files'], ['R2_SECRET_ACCESS_KEY', ''],
    ['ALLOW_MOCK_PAYMENTS', 'true'], ['CORS_ORIGINS', '*'], ['PAYSTACK_SECRET_KEY', 'sk_live_fixture'],
    ['PAYSTACK_WEBHOOK_SECRET', 'wrong'], ['STAGING_ACCESS_PASSWORD', 'short'],
  ])('refuses to start when %s is "%s"', (key, value) => {
    expect(() => start({ ...good, [key]: value })).toThrow(/Staging cannot start/);
  });
  it('keeps production away from staging data', () => {
    expect(deploymentProblems(good, 'production').join()).toMatch(/must not contain "staging"/);
  });
});

describe('a running staging site', () => {
  let site: typeof app;
  beforeAll(() => { site = start(good); });
  const enter = () => request(site).get('/').set('Authorization', basic);

  it('is closed without the password', async () => {
    for (const path of ['/', '/app.js', '/api/v1/products']) {
      const res = await request(site).get(path).expect(401);
      expect(res.headers['x-robots-tag']).toContain('noindex');
    }
    await request(site).get('/').set('Authorization', `Basic ${Buffer.from('a:wrong').toString('base64')}`).expect(401);
    await request(site).get('/').set('Cookie', `ob_staging=${'0'.repeat(64)}`).expect(401);
  });
  it('opens with the password, keeps a secure cookie and says it is staging', async () => {
    const res = await enter().expect(200);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    await request(site).get('/app.js').set('Cookie', cookie.split(';')[0]).expect(200);
    expect((await request(site).get('/health').expect(200)).body.environment).toBe('staging');
  });
  it('has no demo sign-in, no fake payments and no self-marking', async () => {
    const asTeam = (path: string) => request(site).post(path).set('Authorization', basic).set('X-Requested-With', 'omnibiz');
    await asTeam('/api/v1/demo/login').send({ as: 'buyer' }).expect(404);
    await asTeam(`/api/v1/demo/pay/${randomUUID()}`).expect(404);
    await request(site).post('/webhooks/mock').send({ event: 'charge.success' }).expect(404);
    await asTeam('/api/v1/orders/checkout').send({}).expect(401);
    const health = await request(site).get('/health');
    expect(health.body.payments.filter((p: any) => p.configured)).toEqual([]);
  });
  it('sends restrictive headers and no details with errors', async () => {
    const res = await enter();
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['content-security-policy']).toContain('upgrade-insecure-requests');
    expect(res.headers['strict-transport-security']).toBeTruthy();
    const cross = await request(site).get('/health').set('Origin', 'https://elsewhere.invalid');
    expect(cross.headers['access-control-allow-origin']).toBeUndefined();
    const broken = await request(site).post('/api/v1/auth/login').set('Authorization', basic)
      .set('Content-Type', 'application/json').send('{broken');
    expect(broken.body).toEqual({ error: 'The request is not valid JSON' });
  });
});

describe('changing the password', () => {
  it('cannot be used to guess it without the lock', async () => {
    const agent = request.agent(app), APP = { 'X-Requested-With': 'omnibiz' };
    const email = `${randomUUID()}@example.com`, secret = 'correct horse battery';
    const before = config.session.attemptsPerWindow;
    await agent.post('/api/v1/auth/register').set(APP).send({ email, password: secret }).expect(201);
    const change = (currentPassword: string) => agent.post('/api/v1/auth/password').set(APP)
      .send({ currentPassword, newPassword: 'another long password' });
    for (let i = 0; i < 5; i++) await change('wrong password!').expect(403);
    await change(secret).expect(429);
    await request(app).post('/api/v1/auth/login').set(APP).send({ email, password: secret }).expect(429);
    config.session.attemptsPerWindow = before;
  });
});
