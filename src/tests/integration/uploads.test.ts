import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../index';
import { query, closePool } from '../../db/client';
import { setScanner } from '../../services/files/scanner';
import { LocalStorage } from '../../adapters/storage';
import { bearer, pdf, sendFile } from '../helpers/files';

const sellerId = randomUUID();
const seller = bearer(sellerId, ['buyer', 'seller']), other = bearer(randomUUID(), ['buyer', 'seller']);
const buyer = bearer(randomUUID(), ['buyer']), stranger = bearer(randomUUID(), ['buyer']);
const mod = bearer(randomUUID(), ['moderator']);
const api = (m: 'get' | 'post' | 'delete', path: string, auth: string) => request(app)[m](`/api/v1${path}`).set('Authorization', auth);
const review = (id: string, decision: string, auth = mod, reason = 'Not suitable') =>
  api('post', `/files/${id}/review`, auth).send({ decision, reason });

async function product() {
  return (await api('post', '/products', seller).send({ title: 'Upload test', description: 'A fictional test product.', type: 'guide', priceMinor: 2000, currency: 'GHS' }).expect(201)).body.id as string;
}
async function publish(productId: string, data = pdf()) {
  const f = (await sendFile(seller, productId, data).expect(201)).body;
  await review(f.id, 'approve').expect(200);
  await api('post', `/products/${productId}/submit`, seller).expect(200);
  await api('post', `/products/${productId}/moderate`, mod).send({ decision: 'approve' }).expect(200);
  return f.id as string;
}
async function buy(productId: string, pay = true) {
  const res = await api('post', '/orders/checkout', buyer).send({ productId, buyerEmail: 'b@example.com', callbackUrl: 'https://example.com' }).expect(201);
  if (pay) {
    const ref = (await query('SELECT provider_reference FROM payments WHERE order_id = $1', [res.body.order.id])).rows[0].provider_reference;
    await request(app).post('/webhooks/mock').send({ event_id: randomUUID(), event: 'charge.success', data: { reference: ref, amount_minor: 2000, currency: 'GHS' } }).expect(200);
  }
  const e = await query('SELECT id FROM download_entitlements WHERE order_id = $1', [res.body.order.id]);
  return e.rows[0]?.id as string | undefined;
}
async function download(entitlement: string) {
  const t = (await api('post', `/orders/entitlements/${entitlement}/token`, buyer).expect(200)).body.token;
  return api('post', '/orders/download/redeem', buyer).send({ token: t });
}
const get = (url: string) => request(app).get(url).buffer(true).parse((res, done) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
});

afterAll(closePool);

describe('uploading', () => {
  it('refuses strangers and other sellers', async () => {
    const id = await product();
    await request(app).put(`/api/v1/products/${id}/files?name=a.pdf`).set('X-Requested-With', 'omnibiz').send(pdf()).expect(401);
    expect((await sendFile(buyer, id)).status).toBe(403);
    expect((await sendFile(other, id)).status).toBe(403);
    await api('get', `/products/${id}/files`, other).expect(403);
  });
  it('refuses bad names, types and sizes', async () => {
    const id = await product();
    await sendFile(seller, id, pdf(), '../../etc/passwd.pdf').expect(400);
    await sendFile(seller, id, pdf(), 'tool.exe').expect(400);
    await sendFile(seller, id, pdf(), 'a.pdf', 'image/png').expect(400);
    await sendFile(seller, id, Buffer.from('MZ program'), 'a.pdf').expect(400);
    await sendFile(seller, id, Buffer.concat([pdf(), Buffer.alloc(1_100_000)])).expect(413);
    expect((await query('SELECT 1 FROM product_files WHERE product_id = $1', [id])).rowCount).toBe(0);
  });
  it('quarantines under a random key that ignores the file name', async () => {
    const id = await product();
    const f = (await sendFile(seller, id, pdf(), 'My secret plan.pdf').expect(201)).body;
    expect(f.status).toBe('quarantined');
    expect(f.scanStatus).toBe('not_scanned');
    expect(f.storageKey).toBeUndefined();
    const key = (await query('SELECT storage_key FROM product_files WHERE id = $1', [f.id])).rows[0].storage_key;
    expect(key).toMatch(/^files\/[0-9a-f-]{36}\/[0-9a-f]{48}$/);
    await api('post', `/files/${f.id}/link`, stranger).expect(403);
    await api('post', `/products/${id}/submit`, seller).expect(200);
    const early = await api('post', `/products/${id}/moderate`, mod).send({ decision: 'approve' });
    expect(early.body.error).toMatch(/file first/);
  });
  it('lets only moderators review', async () => {
    const id = await product();
    const f = (await sendFile(seller, id).expect(201)).body;
    await review(f.id, 'approve', seller).expect(403);
    await review(f.id, 'approve', bearer(sellerId, ['moderator'])).expect(403);
    await review(f.id, 'reject', mod, '').expect(400);
    await review(f.id, 'reject').expect(200);
    await review(f.id, 'approve').expect(400);
    await api('post', `/products/${id}/submit`, seller).expect(400);
  });
  it('can use a scanner added later', async () => {
    setScanner({ scan: async () => 'infected' });
    const f = (await sendFile(seller, await product()).expect(201)).body;
    setScanner({ scan: async () => 'not_scanned' });
    expect([f.status, f.scanStatus]).toEqual(['rejected', 'infected']);
  });
});

describe('downloading', () => {
  it('gives the bought file only after payment, only to the buyer', async () => {
    const id = await product(), data = pdf('paid content');
    await publish(id, data);
    expect(await buy(id, false)).toBeUndefined();
    const ent = (await buy(id))!;
    await api('post', `/orders/entitlements/${ent}/token`, stranger).expect(403);
    const res = await download(ent);
    expect(res.body.expiresInSeconds).toBe(60);
    const file = await get(res.body.signedUrl).expect(200);
    expect(file.body.equals(data)).toBe(true);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    await get(res.body.signedUrl.replace(/sig=../, 'sig=00')).expect(403);
    await get(res.body.signedUrl.replace(/expires=\d+/, 'expires=9999999999')).expect(403);
  });
  it('refuses expired links', async () => {
    const id = await product();
    const fileId = await publish(id);
    const key = (await query('SELECT storage_key FROM product_files WHERE id = $1', [fileId])).rows[0].storage_key;
    await get(await new LocalStorage().downloadUrl(key, 'a.pdf', -1)).expect(403);
  });
  it('keeps each buyer on their version and blocks a taken-down file', async () => {
    const id = await product(), first = pdf('version one');
    const oldId = await publish(id, first);
    const ent = (await buy(id))!;
    const next = (await sendFile(seller, id, pdf('version two')).expect(201)).body;
    // Unapproved replacement is not delivered
    expect((await get((await download(ent)).body.signedUrl)).body.equals(first)).toBe(true);
    await review(next.id, 'approve').expect(200);
    expect((await get((await download(ent)).body.signedUrl)).body.equals(first)).toBe(true);
    await api('delete', `/files/${oldId}`, seller).expect(409);
    await api('delete', `/files/${next.id}`, other).expect(403);
    await review(oldId, 'reject').expect(200);
    expect((await download(ent)).status).toBe(400);
  });
  it('stops a download when the order is refunded', async () => {
    const id = await product();
    await publish(id);
    const ent = (await buy(id))!;
    await query(`UPDATE orders SET status = 'refunded' WHERE id = (SELECT order_id FROM download_entitlements WHERE id = $1)`, [ent]);
    expect((await download(ent)).status).toBe(400);
  });
  it('takes a product off sale when its unsold file is deleted, and records events', async () => {
    const id = await product();
    const fileId = await publish(id);
    await api('delete', `/files/${fileId}`, seller).expect(204);
    await api('get', `/products/${id}`, stranger).expect(404);
    const events = (await api('get', `/files/${fileId}/events`, seller).expect(200)).body.events;
    expect(events.map((e: any) => e.action)).toEqual(['uploaded', 'approved', 'deleted']);
    await api('get', `/files/${fileId}/events`, other).expect(403);
  });
});
