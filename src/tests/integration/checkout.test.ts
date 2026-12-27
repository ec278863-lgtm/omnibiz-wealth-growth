import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import app from '../../index';
import { config } from '../../config';
import { query, closePool } from '../../db/client';

const token = (sub: string, roles = ['buyer', 'seller']) =>
  `Bearer ${jwt.sign({ sub, roles }, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience })}`;

const seller = randomUUID(), other = randomUUID(), buyer = randomUUID(), mod = randomUUID();
let productId = '';
let reference = '';

const hook = (body: object) => request(app).post('/webhooks/mock').send(body);
const charge = (amount: number, id: string) => ({ event_id: id, event: 'charge.success', data: { reference, amount_minor: amount, currency: 'GHS' } });

afterAll(closePool);

describe('sell and deliver a digital product', () => {
  it('seller creates a draft the public cannot see', async () => {
    const res = await request(app).post('/api/v1/products').set('Authorization', token(seller))
      .send({ title: 'Test guide', description: 'A fictional test product.', type: 'guide', priceMinor: 2000, currency: 'GHS' });
    expect(res.status).toBe(201);
    productId = res.body.id;
    expect((await request(app).get(`/api/v1/products/${productId}`)).status).toBe(404);
  });

  it('blocks edits and file theft by others', async () => {
    const edit = await request(app).patch(`/api/v1/products/${productId}`).set('Authorization', token(other)).send({ priceMinor: 600 });
    expect(edit.status).toBe(403);
    const steal = await request(app).post(`/api/v1/products/${productId}/file`).set('Authorization', token(seller))
      .send({ storageKey: `sellers/${other}/file.pdf`, fileHashSha256: 'a'.repeat(64) });
    expect(steal.status).toBe(403);
  });

  it('publishes only after review, hiding private fields', async () => {
    await request(app).post(`/api/v1/products/${productId}/file`).set('Authorization', token(seller))
      .send({ storageKey: `sellers/${seller}/guide.pdf`, fileHashSha256: 'b'.repeat(64) }).expect(200);
    await request(app).post(`/api/v1/products/${productId}/moderate`).set('Authorization', token(mod, ['moderator']))
      .send({ decision: 'approve' }).expect(400);
    await request(app).post(`/api/v1/products/${productId}/submit`).set('Authorization', token(seller)).expect(200);
    await request(app).post(`/api/v1/products/${productId}/moderate`).set('Authorization', token(seller))
      .send({ decision: 'approve' }).expect(403);
    await request(app).post(`/api/v1/products/${productId}/moderate`).set('Authorization', token(mod, ['moderator']))
      .send({ decision: 'approve' }).expect(200);
    const pub = await request(app).get(`/api/v1/products/${productId}`);
    expect(pub.status).toBe(200);
    expect(pub.body.storageKey).toBeUndefined();
  });

  it('starts checkout', async () => {
    const res = await request(app).post('/api/v1/orders/checkout').set('Authorization', token(buyer))
      .send({ productId, buyerEmail: 'buyer@example.com', callbackUrl: 'https://example.com/done' });
    expect(res.status).toBe(201);
    const pay = await query('SELECT provider_reference FROM payments WHERE order_id = $1', [res.body.order.id]);
    reference = pay.rows[0].provider_reference;
  });

  it('does not deliver for a wrong amount', async () => {
    const res = await hook(charge(1, randomUUID()));
    expect(res.body.status).toBe('rejected_mismatch');
    const ent = await query('SELECT 1 FROM download_entitlements WHERE buyer_id = $1', [buyer]);
    expect(ent.rowCount).toBe(0);
  });

  it('delivers exactly once, even when the webhook repeats', async () => {
    const id = randomUUID();
    await hook(charge(2000, id)).expect(200);
    await hook(charge(2000, id)).expect(200);
    await hook(charge(2000, randomUUID())).expect(200);
    const ent = await query('SELECT 1 FROM download_entitlements WHERE buyer_id = $1', [buyer]);
    expect(ent.rowCount).toBe(1);
  });

  it('shows the seller gross, commission and net', async () => {
    const res = await request(app).get('/api/v1/orders/earnings/me').set('Authorization', token(seller));
    expect(res.body.summary).toMatchObject({ grossSalesMinor: 2000, platformCommissionMinor: 240, netEarningsMinor: 1760 });
  });

  it('allows a download token to be used once and not after expiry', async () => {
    const auth = token(buyer);
    const list = await request(app).get('/api/v1/orders/entitlements/me').set('Authorization', auth);
    const id = list.body.entitlements[0].id;
    await request(app).post(`/api/v1/orders/entitlements/${id}/token`).set('Authorization', token(other)).expect(403);
    const t = (await request(app).post(`/api/v1/orders/entitlements/${id}/token`).set('Authorization', auth)).body.token;
    await request(app).post('/api/v1/orders/download/redeem').set('Authorization', auth).send({ token: t }).expect(200);
    await request(app).post('/api/v1/orders/download/redeem').set('Authorization', auth).send({ token: t }).expect(400);
    const t2 = (await request(app).post(`/api/v1/orders/entitlements/${id}/token`).set('Authorization', auth)).body.token;
    await query(`UPDATE download_entitlements SET token_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    await request(app).post('/api/v1/orders/download/redeem').set('Authorization', auth).send({ token: t2 }).expect(400);
  });
});
