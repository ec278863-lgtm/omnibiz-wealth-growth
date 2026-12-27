import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import app from '../../index';
import { config } from '../../config';
import { query, closePool } from '../../db/client';

const token = (sub: string, roles = ['buyer', 'seller']) =>
  `Bearer ${jwt.sign({ sub, roles }, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience })}`;

const seller = randomUUID(), mod = token(randomUUID(), ['moderator']);
const ids: string[] = [];
let bundleId = '';

async function product(priceMinor: number) {
  const auth = token(seller);
  const p = (await request(app).post('/api/v1/products').set('Authorization', auth)
    .send({ title: `Item ${priceMinor}`, description: 'A fictional test product.', type: 'guide', priceMinor, currency: 'GHS' })).body;
  await request(app).post(`/api/v1/products/${p.id}/file`).set('Authorization', auth)
    .send({ storageKey: `sellers/${seller}/${p.id}`, fileHashSha256: randomUUID() }).expect(200);
  await request(app).post(`/api/v1/products/${p.id}/submit`).set('Authorization', auth).expect(200);
  await request(app).post(`/api/v1/products/${p.id}/moderate`).set('Authorization', mod).send({ decision: 'approve' }).expect(200);
  return p.id as string;
}

async function buy(body: object) {
  const buyer = randomUUID();
  const res = await request(app).post('/api/v1/orders/checkout').set('Authorization', token(buyer))
    .send({ buyerEmail: 'buyer@example.com', callbackUrl: 'https://example.com/done', ...body });
  return { res, buyer };
}

async function pay(orderId: string, amount: number) {
  const ref = (await query('SELECT provider_reference FROM payments WHERE order_id = $1', [orderId])).rows[0].provider_reference;
  await request(app).post('/webhooks/mock')
    .send({ event_id: randomUUID(), event: 'charge.success', data: { reference: ref, amount_minor: amount, currency: 'GHS' } })
    .expect(200);
}

beforeAll(async () => { for (const price of [2000, 3000, 700]) ids.push(await product(price)); });
afterAll(closePool);

describe('bundles, tiers and gifts', () => {
  it('refuses a false saving and a stranger’s products', async () => {
    const items = [{ productId: ids[0] }, { productId: ids[1] }];
    await request(app).post('/api/v1/bundles').set('Authorization', token(seller))
      .send({ title: 'Too dear', priceMinor: 6000, items }).expect(400);
    await request(app).post('/api/v1/bundles').set('Authorization', token(randomUUID()))
      .send({ title: 'Not mine', priceMinor: 4000, items }).expect(403);
  });

  it('is public only after approval', async () => {
    const res = await request(app).post('/api/v1/bundles').set('Authorization', token(seller)).send({
      title: 'Starter pack', priceMinor: 4001,
      items: [{ productId: ids[0] }, { productId: ids[1] }, { productId: ids[2], isGift: true }],
    }).expect(201);
    bundleId = res.body.id;
    expect(res.body).toMatchObject({ listTotalMinor: 5000, savingsMinor: 999, giftValueMinor: 700 });
    await request(app).get(`/api/v1/bundles/${bundleId}`).expect(404);
    expect((await buy({ bundleId })).res.status).toBe(400);
    await request(app).post(`/api/v1/bundles/${bundleId}/moderate`).set('Authorization', mod).send({ decision: 'approve' }).expect(200);
    await request(app).get(`/api/v1/bundles/${bundleId}`).expect(200);
  });

  it('reports what the seller keeps', async () => {
    const res = await request(app).get(`/api/v1/bundles/${bundleId}/profit`).set('Authorization', token(seller)).expect(200);
    expect(res.body).toMatchObject({ keptPerBundleMinor: 3521, keptSellingSeparatelyMinor: 4400, differenceMinor: -879 });
  });

  it('charges the bundle price once and delivers every item', async () => {
    const { res, buyer } = await buy({ bundleId });
    expect(res.status).toBe(201);
    expect(res.body.order.totalMinor).toBe(4001);
    expect(res.body.items.reduce((a: number, i: any) => a + i.priceMinor, 0)).toBe(4001);
    await pay(res.body.order.id, 4001);
    const ent = await query('SELECT 1 FROM download_entitlements WHERE buyer_id = $1', [buyer]);
    expect(ent.rowCount).toBe(3);
  });

  it('applies a quantity discount', async () => {
    await request(app).put(`/api/v1/bundles/tiers/${ids[0]}`).set('Authorization', token(seller))
      .send({ tiers: [{ minQuantity: 3, discountBps: 1000 }] }).expect(200);
    const { res } = await buy({ productId: ids[0], quantity: 3 });
    expect(res.body.order.totalMinor).toBe(5400);
  });

  it('adds a free gift only when the threshold is met', async () => {
    await request(app).post('/api/v1/bundles/gift-offers').set('Authorization', token(seller))
      .send({ giftProductId: ids[2], thresholdMinor: 2500 }).expect(201);
    expect((await buy({ productId: ids[0] })).res.body.items).toHaveLength(1);
    const { res, buyer } = await buy({ productId: ids[1] });
    expect(res.body.items).toHaveLength(2);
    expect(res.body.order.totalMinor).toBe(3000);
    await pay(res.body.order.id, 3000);
    const ent = await query('SELECT 1 FROM download_entitlements WHERE buyer_id = $1', [buyer]);
    expect(ent.rowCount).toBe(2);
  });

  it('stops selling a bundle when one of its products changes', async () => {
    await request(app).patch(`/api/v1/products/${ids[0]}`).set('Authorization', token(seller)).send({ title: 'Changed' }).expect(200);
    await request(app).get(`/api/v1/bundles/${bundleId}`).expect(404);
    expect((await buy({ bundleId })).res.status).toBe(400);
  });
});
