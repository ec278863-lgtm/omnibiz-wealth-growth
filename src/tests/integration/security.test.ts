/** Each test reproduces a weakness found in the security pass of 0.5.0. */
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import app from '../../index';
import { config } from '../../config';
import { query, closePool } from '../../db/client';
import { inspectFile, FILE_TYPES } from '../../services/files/inspect';
import { LocalStorage } from '../../adapters/storage';
import { hmacSha256 } from '../../utils/crypto';
import { attachApprovedFile, bearer, pdf, sendFile } from '../helpers/files';
import { zip } from '../helpers/zip';

const APP = { 'X-Requested-With': 'omnibiz' };
const sellerId = randomUUID(), buyerId = randomUUID();
const seller = bearer(sellerId, ['buyer', 'seller']), buyer = bearer(buyerId, ['buyer']);
const mod = bearer(randomUUID(), ['moderator']);
const api = (m: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, auth = seller) =>
  request(app)[m](`/api/v1${path}`).set('Authorization', auth);
const draft = { title: 'Security test', description: 'A fictional test product.', type: 'guide', priceMinor: 2000, currency: 'GHS' };
const create = async (auth = seller, extra: object = {}) =>
  (await api('post', '/products', auth).send({ ...draft, ...extra }).expect(201)).body.id as string;

async function publish(id: string) {
  const file = await attachApprovedFile(seller, id);
  await api('post', `/products/${id}/submit`).expect(200);
  await api('post', `/products/${id}/moderate`, mod).send({ decision: 'approve' }).expect(200);
  return file;
}
async function order(productId: string) {
  const res = await api('post', '/orders/checkout', buyer)
    .send({ productId, buyerEmail: 'b@example.com', callbackUrl: 'https://example.com' }).expect(201);
  const id = res.body.order.id as string;
  const p = (await query('SELECT provider_reference, amount_minor FROM payments WHERE order_id = $1', [id])).rows[0];
  const hook = () => request(app).post('/webhooks/mock')
    .send({ event_id: randomUUID(), event: 'charge.success', data: { reference: p.provider_reference, amount_minor: p.amount_minor, currency: 'GHS' } });
  return { id, hook };
}
const status = async (table: 'orders' | 'products', id: string) =>
  (await query(`SELECT status FROM ${table} WHERE id = $1`, [id])).rows[0].status as string;

afterAll(closePool);

describe('sign-in', () => {
  it('keeps an account locked when wrong guesses arrive at the same moment', async () => {
    const email = `${randomUUID()}@example.com`, password = 'correct horse battery';
    const post = (path: string, body: object) => request(app).post(`/api/v1/auth/${path}`).set(APP).send(body);
    await post('register', { email, password }).expect(201);
    await Promise.all(Array.from({ length: 12 }, () => post('login', { email, password: 'wrong password!' })));
    expect((await post('login', { email, password })).status).toBe(429);
  });

  it('refuses main-app tokens that never expire or have no real user ID', async () => {
    const sign = (claims: object, expires?: number) => `Bearer ${jwt.sign(claims, config.jwt.secret,
      { issuer: config.jwt.issuer, audience: config.jwt.audience, ...(expires ? { expiresIn: expires } : {}) })}`;
    await api('get', '/orders/me', sign({ sub: randomUUID(), roles: ['buyer'] })).expect(401);
    await api('get', '/orders/me', sign({ sub: 'admin', roles: ['buyer'] }, 600)).expect(401);
    await api('get', '/orders/me', sign({ sub: randomUUID(), roles: ['buyer'] }, 600)).expect(200);
  });

  it('ends demo sessions when demo mode is off', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/demo/login').set(APP).send({ as: 'buyer' }).expect(200);
    config.allowMockPayments = false;
    try {
      expect((await agent.get('/api/v1/auth/me')).body.user).toBeNull();
    } finally { config.allowMockPayments = true; }
  });
});

describe('moderation cannot be sidestepped', () => {
  it('keeps a suspension when the seller deletes the file', async () => {
    const id = await create();
    const file = await publish(id);
    await api('post', `/products/${id}/moderate`, mod).send({ decision: 'suspend' }).expect(200);
    await api('delete', `/files/${file}`).expect(204);
    expect(await status('products', id)).toBe('suspended');
    await api('post', `/products/${id}/submit`).expect(400);
  });

  it('freezes a product while a moderator is reviewing it', async () => {
    const id = await create();
    await attachApprovedFile(seller, id);
    await api('post', `/products/${id}/submit`).expect(200);
    await api('patch', `/products/${id}`).send({ description: 'Swapped after the moderator read it.' }).expect(409);
  });

  it('checks the currency when only the currency changes', async () => {
    const id = await create();
    await api('patch', `/products/${id}`).send({ currency: 'XXX' }).expect(400);
    await api('patch', `/products/${id}`).send({ currency: 'NGN' }).expect(400); // 2000 is below the NGN minimum
  });
});

describe('file checks', () => {
  const check = (name: string, data: Buffer) => () => inspectFile(
    { name, data, mimeType: FILE_TYPES[name.split('.')[1]], allowed: Object.keys(FILE_TYPES), maxBytes: 100_000 });

  it('sees through dangerous names inside archives', () => {
    for (const name of ['run.exe.', 'run.exe ', 'run.exe\u0000.txt', 'a.txt:run.exe', 'run.psm1', 'run.chm', 'link.url', 'run.exe /a.txt']) {
      expect([name, (() => { try { check('a.zip', zip([[name, 'x']]))(); return 'accepted'; } catch { return 'refused'; } })()])
        .toEqual([name, 'refused']);
    }
  });
  it('refuses an archive that shows different names to different programs', () => {
    const data = zip([['notes.txt', 'x']]);
    data.write('virus.exe', 30); // the local header now disagrees with the directory
    expect(check('a.zip', data)).toThrow();
  });
  it('refuses data hidden in front of an archive', () => {
    expect(check('a.zip', Buffer.concat([zip([['a.txt', 'x']]), zip([['b.txt', 'y']])]))).toThrow();
  });
  it('refuses PDF scripts written with encoded names', () => {
    expect(check('a.pdf', Buffer.from('%PDF-1.4\n<</J#61vaScript 1 /J#53 (x)>>\n%%EOF'))).toThrow(/scripts/);
  });
});

describe('review queue limit', () => {
  it('holds when uploads arrive at the same moment', async () => {
    const who = bearer(randomUUID(), ['buyer', 'seller']);
    const ids = [await create(who), await create(who), await create(who), await create(who)];
    const before = config.uploads.maxPending;
    config.uploads.maxPending = 1;
    try {
      const codes = await Promise.all(ids.map((id) => sendFile(who, id).then((r) => r.status)));
      expect(codes.filter((c) => c === 201)).toHaveLength(1);
    } finally { config.uploads.maxPending = before; }
  });
});

describe('private downloads', () => {
  it('cannot forge links with the default secret published in the code', async () => {
    const id = await create();
    await attachApprovedFile(seller, id);
    const key = (await query('SELECT storage_key FROM product_files WHERE product_id = $1', [id])).rows[0].storage_key;
    const expires = Math.floor(Date.now() / 1000) + 86400 * 365;
    const sig = hmacSha256('dev-download-secret', `${key}\nx.pdf\n${expires}`);
    await request(app).get('/api/v1/files/blob').query({ key, name: 'x.pdf', expires, sig }).expect(403);
  });
  it('never signs a link that lasts longer than five minutes', async () => {
    const key = `files/${randomUUID()}/${'a'.repeat(48)}`;
    const url = new URL(await new LocalStorage().downloadUrl(key, 'a.pdf', 10_000_000), 'http://x');
    expect(Number(url.searchParams.get('expires'))).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 300);
  });
});

describe('payments and earnings', () => {
  it('does not revive a refunded order', async () => {
    const id = await create();
    await publish(id);
    const o = await order(id);
    await o.hook().expect(200);
    await query(`UPDATE orders SET status = 'refunded' WHERE id = $1`, [o.id]);
    await o.hook().expect(200);
    expect(await status('orders', o.id)).toBe('refunded');
  });

  it('keeps completing sales after totals pass 2,147,483,647', async () => {
    await query(`INSERT INTO ledger_entries (account_id, account_type, entry_type, amount_minor, currency, reference)
                 VALUES ($1,'seller','seller_net',2147483000,'GHS','test-large-total')`, [sellerId]);
    const id = await create();
    await publish(id);
    const o = await order(id);
    await o.hook().expect(200);
    expect(await status('orders', o.id)).toBe('fulfilled');
    const earnings = await api('get', '/orders/earnings/me').expect(200);
    expect(earnings.body.summary.byCurrency.GHS).toBeGreaterThan(2147483647);
  });

  it('refuses prices that would overflow an order', async () => {
    await api('post', '/products').send({ ...draft, priceMinor: 2_000_000_000 }).expect(400);
  });

  it('accepts unsigned mock webhooks only in automated tests', async () => {
    const env = config.env;
    config.env = 'development';
    try {
      await request(app).post('/webhooks/mock').send({ event: 'charge.success' }).expect(404);
    } finally { config.env = env; }
  });
});

describe('errors and request limits', () => {
  it('does not repeat database errors to the caller', async () => {
    for (const path of ['/products/not-a-uuid', '/orders/not-a-uuid']) {
      const res = await api('get', path);
      expect([path, res.status]).toEqual([path, 400]);
      expect(res.body.error).not.toMatch(/syntax|uuid:|relation|column/i);
    }
  });
  it('answers a huge list with a small error', async () => {
    const res = await api('put', `/bundles/tiers/${randomUUID()}`).send({ tiers: new Array(50_000).fill(0) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.text.length).toBeLessThan(5_000);
  });
  it('rejects malformed bodies without a server error', async () => {
    expect((await api('post', '/orders/download/redeem', buyer).send({ token: { a: 1 } })).status).toBe(400);
    expect((await api('post', '/orders/download/redeem', buyer)).status).toBe(400);
    expect((await api('post', '/products/ai/draft').send({ title: ['x'], rawNotes: 5 })).status).toBe(400);
  });
});
