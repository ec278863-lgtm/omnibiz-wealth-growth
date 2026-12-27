import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../index';
import { attachApprovedFile, bearer } from '../helpers/files';
import { query, closePool } from '../../db/client';
import { moderateProduct } from '../../services/products/productService';

const PASSWORD = 'correct horse battery';
const APP = { 'X-Requested-With': 'omnibiz' };
const agent = () => {
  const a = request.agent(app);
  a.set(APP);
  return a;
};
const email = () => `${randomUUID()}@example.com`;

async function account(seller = false) {
  const a = agent(), mail = email();
  const res = await a.post('/api/v1/auth/register').send({ email: mail, password: PASSWORD, seller }).expect(201);
  return { a, mail, id: res.body.user.id as string, codes: res.body.recoveryCodes as string[], cookie: String(res.headers['set-cookie']) };
}
const me = async (a: ReturnType<typeof agent>) => (await a.get('/api/v1/auth/me')).body.user;
const draft = { title: 'Auth test product', description: 'A fictional test product.', type: 'guide', priceMinor: 2000, currency: 'GHS' };

afterAll(closePool);

describe('accounts and sessions', () => {
  it('registers with a protected cookie and stores no plain secrets', async () => {
    const u = await account();
    expect(u.cookie).toMatch(/HttpOnly/);
    expect(u.cookie).toMatch(/SameSite=Lax/);
    const row = (await query('SELECT password_hash, roles FROM users WHERE id = $1', [u.id])).rows[0];
    expect(row.password_hash).toMatch(/^scrypt\$/);
    expect(row.password_hash).not.toContain(PASSWORD);
    expect(row.roles).toEqual(['buyer']);
    const stored = (await query('SELECT token_hash FROM sessions WHERE user_id = $1', [u.id])).rows[0].token_hash;
    expect(u.cookie).not.toContain(stored);
  });

  it('rejects weak passwords, duplicates and self-chosen roles', async () => {
    const u = await account();
    await agent().post('/api/v1/auth/register').send({ email: email(), password: 'short' }).expect(400);
    await agent().post('/api/v1/auth/register').send({ email: u.mail.toUpperCase(), password: PASSWORD }).expect(409);
    await agent().post('/api/v1/auth/register').send({ email: email(), password: PASSWORD, roles: ['moderator'] }).expect(400);
  });

  it('signs in and out, ending the session on the server', async () => {
    const u = await account();
    const token = u.cookie.match(/ob_session=([a-f0-9]+)/)![1];
    await u.a.post('/api/v1/auth/logout').expect(204);
    const replay = await request(app).get('/api/v1/auth/me').set('Cookie', `ob_session=${token}`);
    expect(replay.body.user).toBeNull();
    await u.a.post('/api/v1/auth/login').send({ email: u.mail, password: PASSWORD }).expect(200);
    expect((await me(u.a)).id).toBe(u.id);
  });

  it('expires old and idle sessions', async () => {
    const u = await account();
    await query(`UPDATE sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1`, [u.id]);
    expect(await me(u.a)).toBeNull();
    await u.a.get('/api/v1/orders/me').expect(401);
    const v = await account();
    await query(`UPDATE sessions SET last_seen_at = NOW() - INTERVAL '25 hours' WHERE user_id = $1`, [v.id]);
    expect(await me(v.a)).toBeNull();
  });

  it('gives the same answer for a wrong password and unknown email, then locks', async () => {
    const u = await account();
    const wrong = await agent().post('/api/v1/auth/login').send({ email: u.mail, password: 'wrong password!' });
    const unknown = await agent().post('/api/v1/auth/login').send({ email: email(), password: 'wrong password!' });
    expect([wrong.status, wrong.body.error]).toEqual([unknown.status, unknown.body.error]);
    for (let i = 0; i < 4; i++) await agent().post('/api/v1/auth/login').send({ email: u.mail, password: 'wrong password!' });
    await agent().post('/api/v1/auth/login').send({ email: u.mail, password: PASSWORD }).expect(429);
  });

  it('recovers once per code and signs out every device', async () => {
    const u = await account();
    const reset = { email: u.mail, code: u.codes[0], newPassword: 'a brand new password' };
    await agent().post('/api/v1/auth/recover').send({ ...reset, email: email() }).expect(401);
    await agent().post('/api/v1/auth/recover').send(reset).expect(200);
    await agent().post('/api/v1/auth/recover').send(reset).expect(401);
    await agent().post('/api/v1/auth/recover').send({ ...reset, code: u.codes[1] }).expect(401);
    expect(await me(u.a)).toBeNull();
    await agent().post('/api/v1/auth/login').send({ email: u.mail, password: PASSWORD }).expect(401);
    await agent().post('/api/v1/auth/login').send({ email: u.mail, password: reset.newPassword }).expect(200);
  });

  it('changes password only with the current one', async () => {
    const u = await account();
    await u.a.post('/api/v1/auth/password').send({ currentPassword: 'nope', newPassword: 'another password 1' }).expect(403);
    await u.a.post('/api/v1/auth/password').send({ currentPassword: PASSWORD, newPassword: 'another password 1' }).expect(200);
    expect((await me(u.a)).id).toBe(u.id);
  });

  it('blocks requests forged from other websites', async () => {
    const u = await account(true);
    const forged = request(app).post('/api/v1/products').set('Cookie', u.cookie.split(';')[0]).send(draft);
    expect((await forged).status).toBe(403);
    const cors = await request(app).options('/api/v1/products').set('Origin', 'https://evil.example');
    expect(cors.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('roles and ownership', () => {
  it('protects every sensitive endpoint from signed-out visitors', async () => {
    const x = randomUUID();
    const routes: [('get' | 'post' | 'put' | 'patch' | 'delete'), string][] = [
      ['post', '/products'], ['patch', `/products/${x}`], ['post', `/products/${x}/submit`], ['put', `/products/${x}/files`], ['get', `/products/${x}/files`], ['post', `/files/${x}/review`],
      ['post', `/files/${x}/link`], ['get', `/files/${x}/events`], ['delete', `/files/${x}`], ['get', '/moderation/queue'],
      ['get', '/products/seller/me'], ['post', `/products/${x}/moderate`], ['post', '/products/ai/draft'],
      ['post', '/bundles'], ['get', '/bundles/mine'], ['post', '/bundles/gift-offers'], ['delete', `/bundles/gift-offers/${x}`],
      ['put', `/bundles/tiers/${x}`], ['get', `/bundles/${x}/profit`], ['post', `/bundles/${x}/moderate`], ['post', `/bundles/${x}/archive`],
      ['get', '/storefronts/me'], ['put', '/storefronts/me'], ['post', '/orders/checkout'], ['get', '/orders/me'], ['get', `/orders/${x}`],
      ['get', '/orders/entitlements/me'], ['post', `/orders/entitlements/${x}/token`], ['post', '/orders/download/redeem'],
      ['get', '/orders/earnings/me'], ['post', '/auth/password'], ['post', '/auth/become-seller'],
    ];
    for (const [method, path] of routes) {
      const res = await request(app)[method](`/api/v1${path}`).set(APP).send({});
      expect([path, res.status]).toEqual([path, 401]);
    }
  });

  it('keeps buyers out of seller tools and sellers out of moderation', async () => {
    const buyer = await account(), seller = await account(true);
    await buyer.a.post('/api/v1/products').send(draft).expect(403);
    await buyer.a.put('/api/v1/storefronts/me').send({ displayName: 'Sneaky' }).expect(403);
    await buyer.a.get('/api/v1/orders/earnings/me').expect(403);
    await buyer.a.post('/api/v1/auth/become-seller').expect(200);
    await buyer.a.get('/api/v1/products/seller/me').expect(200);
    await seller.a.post(`/api/v1/bundles/${randomUUID()}/moderate`).send({ decision: 'approve' }).expect(403);
  });

  it('stops one seller touching another seller’s things', async () => {
    const owner = await account(true), other = await account(true);
    const p = (await owner.a.post('/api/v1/products').send(draft).expect(201)).body;
    await other.a.patch(`/api/v1/products/${p.id}`).send({ priceMinor: 600 }).expect(403);
    await other.a.post(`/api/v1/products/${p.id}/submit`).expect(403);
    await other.a.put(`/api/v1/bundles/tiers/${p.id}`).send({ tiers: [] }).expect(403);
    await other.a.get(`/api/v1/products/${p.id}`).expect(404);
    await expect(moderateProduct({ userId: owner.id, roles: ['moderator'] }, p.id, 'approve')).rejects.toThrow(/own/);
  });

  it('never lets a demo account become a moderator or trade with real accounts', async () => {
    const demo = agent();
    const res = await demo.post('/api/v1/demo/login').send({ as: 'buyer' }).expect(200);
    await expect(query(`UPDATE users SET roles = '{buyer,moderator}' WHERE id = $1`, [res.body.userId])).rejects.toThrow();
    await demo.post('/api/v1/auth/password').send({ currentPassword: 'x', newPassword: 'another password 1' }).expect(403);

    const real = await account(true);
    const p = (await real.a.post('/api/v1/products').send(draft).expect(201)).body;
    await attachApprovedFile(bearer(real.id, ['seller']), p.id);
    await query(`UPDATE products SET status = 'approved' WHERE id = $1`, [p.id]);
    const buy = await demo.post('/api/v1/orders/checkout').send({ productId: p.id, buyerEmail: 'a@example.com', callbackUrl: 'https://example.com' });
    expect(buy.status).toBe(400);
    expect(buy.body.error).toMatch(/Demo/);
  });
});
