/** The app's own upload, approval, purchase and download steps with B2 selected. S3 calls are replaced: not a live B2 test. */
import request from 'supertest';
import { randomUUID } from 'crypto';
import { S3Client } from '@aws-sdk/client-s3';
import app from '../../index';
import { config } from '../../config';
import { query, closePool } from '../../db/client';
import { attachApprovedFile, bearer, sendFile } from '../helpers/files';

const sent: Array<{ name: string; input: any }> = [];
let failure: Error | undefined;
const seller = bearer(randomUUID(), ['buyer', 'seller']), buyer = bearer(randomUUID(), ['buyer']), mod = bearer(randomUUID(), ['moderator']);
const api = (m: 'get' | 'post' | 'delete', p: string, auth: string) => request(app)[m](`/api/v1${p}`).set('Authorization', auth);

beforeAll(() => {
  // Set before the first use of storage in this test file.
  config.storage.provider = 'b2';
  Object.assign(config.storage.b2, {
    endpoint: 'https://s3.us-east-005.backblazeb2.com', region: 'us-east-005', bucket: 'omnibiz-staging-private',
    keyId: 'fixture-key-id', applicationKey: 'fixture-application-key',
  });
  jest.spyOn(S3Client.prototype, 'send').mockImplementation((async (command: any) => {
    sent.push({ name: command.constructor.name, input: command.input });
    if (failure) throw failure;
    return command.constructor.name === 'ListObjectVersionsCommand'
      ? { Versions: [{ Key: command.input.Prefix, VersionId: 'v1' }] } : {};
  }) as any);
});
afterAll(async () => { jest.restoreAllMocks(); await closePool(); });

const newProduct = async () => (await api('post', '/products', seller)
  .send({ title: 'B2 test', description: 'A fictional test product.', type: 'guide', priceMinor: 2000, currency: 'GHS' }).expect(201)).body.id as string;

describe('app flow on B2', () => {
  it('uploads, approves, sells and gives the buyer a short private link', async () => {
    const id = await newProduct();
    await attachApprovedFile(seller, id);
    const put = sent.find((c) => c.name === 'PutObjectCommand')!;
    expect(put.input.Bucket).toBe('omnibiz-staging-private');
    expect(put.input.ACL).toBeUndefined();
    await api('post', `/products/${id}/submit`, seller).expect(200);
    await api('post', `/products/${id}/moderate`, mod).send({ decision: 'approve' }).expect(200);
    const order = (await api('post', '/orders/checkout', buyer)
      .send({ productId: id, buyerEmail: 'b@example.com', callbackUrl: 'https://example.com' }).expect(201)).body.order.id;
    const [p] = (await query('SELECT provider_reference AS ref, amount_minor AS amount, currency FROM payments WHERE order_id = $1', [order])).rows;
    await request(app).post('/webhooks/mock')
      .send({ event_id: randomUUID(), event: 'charge.success', data: { reference: p.ref, amount_minor: p.amount, currency: p.currency } }).expect(200);
    const [e] = (await query('SELECT id FROM download_entitlements WHERE order_id = $1', [order])).rows;
    const token = (await api('post', `/orders/entitlements/${e.id}/token`, buyer).expect(200)).body.token;
    const res = await api('post', '/orders/download/redeem', buyer).send({ token }).expect(200);
    const url = new URL(res.body.signedUrl);
    expect(url.host).toBe('omnibiz-staging-private.s3.us-east-005.backblazeb2.com');
    expect(url.pathname).toBe(`/${put.input.Key}`);
    expect(Number(url.searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(300);
    expect(JSON.stringify(res.body)).not.toContain('fixture-application-key');
  });

  it('deletes every stored version of an unsold file', async () => {
    const id = await newProduct();
    const file = (await sendFile(seller, id).expect(201)).body;
    sent.length = 0;
    await api('delete', `/files/${file.id}`, seller).expect(204);
    expect(sent.map((c) => c.name)).toEqual(['ListObjectVersionsCommand', 'DeleteObjectCommand']);
    expect(sent[1].input.VersionId).toBe('v1');
  });

  it('records nothing and reveals nothing when B2 refuses the key', async () => {
    const id = await newProduct();
    failure = Object.assign(new Error('The key fixture-key-id is not valid'), { name: 'InvalidAccessKeyId', $metadata: { httpStatusCode: 403 } });
    const res = await sendFile(seller, id).expect(500);
    failure = undefined;
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect((await query('SELECT 1 FROM product_files WHERE product_id = $1', [id])).rowCount).toBe(0);
  });
});
