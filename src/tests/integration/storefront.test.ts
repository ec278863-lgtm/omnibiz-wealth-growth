import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import app from '../../index';
import { config } from '../../config';
import { closePool } from '../../db/client';

const token = (sub: string, roles = ['buyer', 'seller']) =>
  `Bearer ${jwt.sign({ sub, roles }, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience })}`;
const seller = randomUUID(), mod = token(randomUUID(), ['moderator']);
const search = (q: string) => request(app).get(`/api/v1/products/search?sellerId=${seller}&${q}`);

async function publish(title: string, priceMinor: number, type: string) {
  const auth = token(seller);
  const p = (await request(app).post('/api/v1/products').set('Authorization', auth).send({
    title, priceMinor, type, currency: 'GHS', description: 'Fictional test product.',
    previewUrl: 'https://example.com/a.png', metadata: { benefits: ['One', 2, 'Three'], secret: 'x' },
  }).expect(201)).body;
  await request(app).post(`/api/v1/products/${p.id}/file`).set('Authorization', auth)
    .send({ storageKey: `sellers/${seller}/${p.id}`, fileHashSha256: randomUUID() }).expect(200);
  await request(app).post(`/api/v1/products/${p.id}/submit`).set('Authorization', auth).expect(200);
  await request(app).post(`/api/v1/products/${p.id}/moderate`).set('Authorization', mod).send({ decision: 'approve' }).expect(200);
}

beforeAll(async () => {
  await publish('Alpha guide', 3000, 'guide');
  await publish('Beta template', 1000, 'template');
});
afterAll(closePool);

describe('store search', () => {
  it('filters and sorts', async () => {
    const byPrice = await search('currency=GHS&sort=price_asc').expect(200);
    expect(byPrice.body.products.map((p: any) => p.priceMinor)).toEqual([1000, 3000]);
    expect((await search('type=guide')).body.total).toBe(1);
    expect((await search('q=beta')).body.total).toBe(1);
    expect((await search('currency=GHS&minPrice=2000')).body.total).toBe(1);
  });
  it('rejects bad or unsafe parameters', async () => {
    for (const q of ['limit=-1', 'limit=1000', 'sort=price_asc', 'minPrice=5', 'sort=id;drop', 'categoryId=1']) {
      await search(q).expect(400);
    }
  });
  it('shows benefits but not private data', async () => {
    const p = (await search('q=alpha')).body.products[0];
    expect(p.benefits).toEqual(['One', 'Three']);
    expect(p.previewUrl).toBe('https://example.com/a.png');
    expect(p.metadata).toBeUndefined();
    expect(p.storageKey).toBeUndefined();
  });
  it('only accepts https image links', async () => {
    await request(app).post('/api/v1/products').set('Authorization', token(seller))
      .send({ title: 'Bad', description: 'Fictional test product.', type: 'guide', priceMinor: 1000, currency: 'GHS', previewUrl: 'http://example.com/a.png' })
      .expect(400);
  });
});

describe('shops', () => {
  it('lets only the signed-in seller edit their own shop', async () => {
    await request(app).put('/api/v1/storefronts/me').send({ displayName: 'Nobody' }).expect(401);
    await request(app).put('/api/v1/storefronts/me').set('Authorization', token(seller))
      .send({ displayName: 'Test shop', sellerId: randomUUID() }).expect(400);
    await request(app).put('/api/v1/storefronts/me').set('Authorization', token(seller)).send({ displayName: 'Test shop' }).expect(200);
    expect((await request(app).get(`/api/v1/storefronts/${seller}`)).body.shop.displayName).toBe('Test shop');
  });
  it('hides private shops and lists categories', async () => {
    await request(app).put('/api/v1/storefronts/me').set('Authorization', token(seller)).send({ displayName: 'Test shop', isPublic: false }).expect(200);
    await request(app).get(`/api/v1/storefronts/${seller}`).expect(404);
    expect((await request(app).get('/api/v1/storefronts/categories')).body.categories.length).toBeGreaterThan(3);
  });
});
