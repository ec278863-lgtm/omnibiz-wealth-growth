/** One-year access, refunds, disputes, replayed messages and the ledger. */
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import axios from 'axios';
import { createHmac, randomUUID } from 'crypto';
import app from '../../index';
import { config } from '../../config';
import { query, closePool, getPool } from '../../db/client';
import { attachApprovedFile, bearer } from '../helpers/files';

const sellerId = randomUUID(), buyerId = randomUUID();
const seller = bearer(sellerId, ['buyer', 'seller']), buyer = bearer(buyerId, ['buyer']);
const mod = bearer(randomUUID(), ['moderator']);
const api = (m: 'get' | 'post', p: string, auth: string) => request(app)[m](`/api/v1${p}`).set('Authorization', auth);
const PLATFORM = '00000000-0000-0000-0000-000000000000';
const rows = async (sql: string, args: unknown[] = []) => (await query(sql, args)).rows;

async function product(priceMinor = 2000, auth = seller) {
  const id = (await api('post', '/products', auth).send({ title: 'Access test', description: 'A fictional test product.', type: 'guide', priceMinor, currency: 'GHS' }).expect(201)).body.id as string;
  await attachApprovedFile(auth, id);
  await api('post', `/products/${id}/submit`, auth).expect(200);
  await api('post', `/products/${id}/moderate`, mod).send({ decision: 'approve' }).expect(200);
  return id;
}
async function checkout(productId: string, extra: object = {}) {
  const res = await api('post', '/orders/checkout', buyer)
    .send({ productId, buyerEmail: 'b@example.com', callbackUrl: 'https://example.com', ...extra }).expect(201);
  const id = res.body.order.id as string;
  const [p] = await rows('SELECT provider, provider_reference AS ref, amount_minor AS amount, currency FROM payments WHERE order_id = $1', [id]);
  return { id, ...p } as { id: string; provider: string; ref: string; amount: number; currency: string };
}
type Order = Awaited<ReturnType<typeof checkout>>;
const hook = (event: string, data: object, eventId: string = randomUUID()) =>
  request(app).post('/webhooks/mock').send({ event_id: eventId, event, data });
const paid = (o: Order, extra: object = {}, eventId?: string) =>
  hook('charge.success', { reference: o.ref, amount_minor: o.amount, currency: o.currency, ...extra }, eventId);
const refund = (o: Order, amount = o.amount, eventId?: string) =>
  hook('refund.processed', { transaction_reference: o.ref, amount_minor: amount, currency: o.currency }, eventId);
async function sale(priceMinor = 2000) {
  const o = await checkout(await product(priceMinor));
  await paid(o).expect(200);
  return o;
}
const entitlement = async (o: { id: string }) => (await rows('SELECT * FROM download_entitlements WHERE order_id = $1', [o.id]))[0];
const status = async (o: { id: string }) => (await rows('SELECT status FROM orders WHERE id = $1', [o.id]))[0].status as string;
/** Asks for a token and spends it. Returns the final HTTP status. */
async function download(entitlementId: string, auth = buyer) {
  const t = await api('post', `/orders/entitlements/${entitlementId}/token`, auth);
  if (t.status !== 200) return t.status;
  return (await api('post', '/orders/download/redeem', auth).send({ token: t.body.token })).status;
}
const ledger = async (o: { id: string }) => {
  const list = await rows('SELECT account_id, entry_type, amount_minor FROM ledger_entries WHERE order_id = $1', [o.id]);
  const total = (account: string, types?: string[]) => list
    .filter((e) => e.account_id === account && (!types || types.includes(e.entry_type)))
    .reduce((a, e) => a + e.amount_minor, 0);
  return { list, seller: total(sellerId), commission: total(PLATFORM, ['platform_commission', 'refund_commission_reversal']), gross: total(PLATFORM, ['sale_gross', 'refund', 'chargeback']) };
};

afterAll(closePool);

describe('365 days of access', () => {
  it('starts at the confirmed payment and lasts exactly 365 days', async () => {
    const o = await sale();
    const [r] = await rows(
      `SELECT EXTRACT(EPOCH FROM e.expires_at - o.paid_at)::int AS seconds FROM download_entitlements e JOIN orders o ON o.id = e.order_id WHERE o.id = $1`, [o.id]);
    expect(r.seconds).toBe(365 * 86400);
    expect(await download((await entitlement(o)).id)).toBe(200);
  });
  it('grants nothing while unpaid, failed or for the wrong amount', async () => {
    const o = await checkout(await product());
    expect(await entitlement(o)).toBeUndefined();
    await hook('charge.failed', { reference: o.ref, status: 'failed' }).expect(200);
    await paid(o, { amount_minor: 1 }).expect(200);
    await paid(o, { currency: 'NGN' }).expect(200);
    await paid(o, { reference: 'someone-elses' }).expect(200);
    expect(await entitlement(o)).toBeUndefined();
    expect(await status(o)).toBe('awaiting_payment');
  });
  it('works just before the end and stops at the end, in any time zone', async () => {
    const o = await sale();
    const e = await entitlement(o);
    await query(`UPDATE download_entitlements SET expires_at = NOW() + INTERVAL '1 minute' WHERE id = $1`, [e.id]);
    expect(await download(e.id)).toBe(200);
    await query(`UPDATE download_entitlements SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [e.id]);
    expect(await download(e.id)).toBe(400);
    // 365 days means 8760 hours even across a clock change.
    const client = await getPool().connect();
    try {
      await client.query(`SET TIME ZONE 'America/New_York'`);
      const r = await client.query(`SELECT EXTRACT(EPOCH FROM make_interval(hours => 365 * 24) + t - t)::int AS s
                                    FROM (SELECT TIMESTAMPTZ '2027-03-14 06:30:00+00' AS t) x`);
      expect(r.rows[0].s).toBe(365 * 86400);
    } finally { await client.query('RESET TIME ZONE'); client.release(); }
  });
  it('refuses a missing or endless expiry date', async () => {
    const e = await entitlement(await sale());
    await expect(query('UPDATE download_entitlements SET expires_at = NULL WHERE id = $1', [e.id])).rejects.toThrow(/null/);
    await query(`UPDATE download_entitlements SET expires_at = 'infinity' WHERE id = $1`, [e.id]);
    expect(await download(e.id)).toBe(400);
  });
  it('is not reset or extended by repeated payment messages', async () => {
    const o = await checkout(await product()), event = randomUUID();
    await paid(o, {}, event).expect(200);
    const first = await entitlement(o);
    await query(`UPDATE download_entitlements SET expires_at = expires_at - INTERVAL '100 days' WHERE id = $1`, [first.id]);
    const before = await entitlement(o);
    await paid(o, {}, event).expect(200);
    await paid(o).expect(200);
    expect((await entitlement(o)).expires_at).toEqual(before.expires_at);
    expect(await rows('SELECT 1 FROM download_entitlements WHERE order_id = $1', [o.id])).toHaveLength(1);
    expect((await ledger(o)).list).toHaveLength(3);
  });
  it('counts repeated downloads against the limit', async () => {
    const e = await entitlement(await sale());
    for (let i = 0; i < e.download_limit; i++) expect(await download(e.id)).toBe(200);
    expect(await download(e.id)).toBe(400);
  });
  it('refuses other accounts and altered identifiers', async () => {
    const mine = await entitlement(await sale()), other = await entitlement(await sale());
    const stranger = bearer(randomUUID(), ['buyer']);
    expect(await download(mine.id, stranger)).toBe(403);
    expect(await download(randomUUID())).toBe(404);
    const token = (await api('post', `/orders/entitlements/${mine.id}/token`, buyer).expect(200)).body.token;
    await api('post', '/orders/download/redeem', stranger).send({ token }).expect(400);
    // Even a tampered database row does not open another order or product.
    await query('UPDATE download_entitlements SET order_id = $1 WHERE id = $2', [other.order_id, mine.id]);
    expect(await download(mine.id)).toBe(400);
    await query('UPDATE download_entitlements SET order_id = $1, product_id = $2 WHERE id = $3', [mine.order_id, other.product_id, mine.id]);
    expect(await download(mine.id)).toBe(400);
  });
  it('cannot be given to two payments with one provider reference', async () => {
    const a = await checkout(await product()), b = await checkout(await product());
    await expect(query('UPDATE payments SET provider_reference = $1 WHERE order_id = $2', [a.ref, b.id])).rejects.toThrow(/duplicate/);
  });
});

describe('refunds and disputes', () => {
  it('revokes on a full refund and cancels the sale in the books without erasing it', async () => {
    const o = await sale();
    const e = await entitlement(o);
    const token = (await api('post', `/orders/entitlements/${e.id}/token`, buyer).expect(200)).body.token;
    const event = randomUUID();
    await refund(o, o.amount, event).expect(200);
    await api('post', '/orders/download/redeem', buyer).send({ token }).expect(400);
    expect(await download(e.id)).toBe(400);
    expect(await status(o)).toBe('refunded');
    const books = await ledger(o);
    expect([books.seller, books.commission, books.gross]).toEqual([0, 0, 0]);
    expect(books.list).toHaveLength(6); // three for the sale, three to reverse it
    await refund(o, o.amount, event).expect(200);
    await refund(o).expect(200);
    await paid(o).expect(200); // an older success message replayed
    expect(await status(o)).toBe('refunded');
    expect((await ledger(o)).seller).toBe(0);
    expect((await entitlement(o)).revoked_at).not.toBeNull();
  });
  it('handles partial refunds to the exact unit', async () => {
    const o = await sale(1001); // commission 120, seller 881
    await refund(o, 333).expect(200);
    expect(await status(o)).toBe('partially_refunded');
    expect(await download((await entitlement(o)).id)).toBe(400);
    await refund(o, 333).expect(200);
    await refund(o, 335).expect(200);
    const books = await ledger(o);
    expect(await status(o)).toBe('refunded');
    expect([books.seller, books.commission, books.gross]).toEqual([0, 0, 0]);
  });
  it('holds while a refund is under way and releases if it fails', async () => {
    const o = await sale(), e = await entitlement(o);
    await hook('refund.pending', { transaction_reference: o.ref, amount: '2000', currency: 'GHS' }).expect(200);
    expect(await download(e.id)).toBe(400);
    await hook('refund.failed', { transaction_reference: o.ref }).expect(200);
    expect(await download(e.id)).toBe(200);
  });
  it('holds on a dispute and revokes on a chargeback', async () => {
    const o = await sale(), e = await entitlement(o);
    await hook('charge.dispute.create', { transaction: { reference: o.ref } }).expect(200);
    expect(await download(e.id)).toBe(400);
    await hook('charge.dispute.resolve', { transaction: { reference: o.ref }, resolution: 'declined' }).expect(200);
    expect(await download(e.id)).toBe(400); // waits for a person
    await hook('charge.dispute.resolve', { transaction: { reference: o.ref }, resolution: 'merchant-accepted' }).expect(200);
    expect(await status(o)).toBe('chargeback');
    expect((await ledger(o)).seller).toBe(0);
    await refund(o).expect(200);
    expect(await status(o)).toBe('chargeback');
    expect((await ledger(o)).seller).toBe(0);
  });
  it('copes with a refund or dispute that arrives before the payment', async () => {
    const refunded = await checkout(await product()), disputed = await checkout(await product());
    await refund(refunded).expect(200);
    await paid(refunded).expect(200);
    expect(await status(refunded)).toBe('refunded');
    expect(await entitlement(refunded)).toBeUndefined();
    expect((await ledger(refunded)).list).toHaveLength(0);
    await hook('charge.dispute.create', { transaction: { reference: disputed.ref } }).expect(200);
    await paid(disputed).expect(200);
    expect(await download((await entitlement(disputed)).id)).toBe(400);
  });
  it('does not book a refund larger than the order', async () => {
    const o = await sale();
    const res = await refund(o, 999999).expect(200);
    expect(res.body.status).toBe('rejected_mismatch');
    expect((await ledger(o)).list).toHaveLength(3);
    expect(await download((await entitlement(o)).id)).toBe(400);
  });
  it('keeps running balances right when sales and refunds happen together', async () => {
    const who = randomUUID(), auth = bearer(who, ['buyer', 'seller']);
    const id = await product(2000, auth);
    const orders: Order[] = [];
    for (let i = 0; i < 8; i++) orders.push(await checkout(id));
    await Promise.all(orders.map((o) => paid(o).expect(200)));
    await Promise.all([...orders.slice(0, 4).map((o) => refund(o).expect(200))]);
    const list = await rows('SELECT amount_minor, balance_after_minor::int AS after FROM ledger_entries WHERE account_id = $1', [who]);
    expect(list).toHaveLength(12);
    expect(list.reduce((a, e) => a + e.amount_minor, 0)).toBe(4 * 1760);
    // Each balance is exactly the one before plus the entry: no two entries saw the same past.
    const open = new Map<number, number>([[0, 1]]);
    for (let left = [...list]; left.length;) {
      const i = left.findIndex((e) => open.get(e.after - e.amount_minor));
      expect(i).toBeGreaterThanOrEqual(0);
      const [e] = left.splice(i, 1);
      open.set(e.after - e.amount_minor, open.get(e.after - e.amount_minor)! - 1);
      open.set(e.after, (open.get(e.after) ?? 0) + 1);
    }
  });
});

describe('purchases made before this version', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../db/schema/008_access_refunds.sql'), 'utf8');
  it('extends verified purchases only, and can run again safely', async () => {
    const good = await sale(), unverified = await sale(), refunded = await sale();
    await query(`UPDATE orders SET paid_at = paid_at - INTERVAL '30 days' WHERE id = ANY($1)`, [[good.id, unverified.id, refunded.id]]);
    await query(`UPDATE download_entitlements e SET expires_at = o.paid_at + INTERVAL '24 hours' FROM orders o WHERE o.id = e.order_id AND o.id = ANY($1)`,
      [[good.id, unverified.id, refunded.id]]);
    await query(`UPDATE payments SET status = 'pending', confirmed_at = NULL WHERE order_id = $1`, [unverified.id]);
    await query(`UPDATE orders SET status = 'refunded' WHERE id = $1`, [refunded.id]);
    const e = await entitlement(good);
    expect(await download(e.id)).toBe(400); // expired under the old rule
    const count = async () => (await rows('SELECT COUNT(*)::int AS n FROM download_entitlements'))[0].n;
    const before = await count();
    await query(sql);
    await query(sql);
    expect(await count()).toBe(before);
    expect(await download(e.id)).toBe(200);
    const [r] = await rows(`SELECT EXTRACT(EPOCH FROM e.expires_at - o.paid_at)::int AS s FROM download_entitlements e JOIN orders o ON o.id = e.order_id WHERE o.id = $1`, [good.id]);
    expect(r.s).toBe(365 * 86400);
    expect((await entitlement(unverified)).expires_at.getTime()).toBeLessThan(Date.now());
    expect((await entitlement(refunded)).revoked_at).not.toBeNull();
  });
});

describe('Paystack messages (provider replies are simulated)', () => {
  const paystack = config.payments.paystack;
  const before = { ...paystack };
  let reply: any;
  beforeAll(() => {
    // Made-up values in the documented shape. They open nothing.
    Object.assign(paystack, { secretKey: 'sk_test_fixture_only', webhookSecret: 'whsec_fixture_only' });
    jest.spyOn(axios, 'post').mockImplementation(async (_u: any, body: any) =>
      ({ data: { status: true, data: { reference: body.reference, authorization_url: 'https://checkout.invalid/x' } } }));
    jest.spyOn(axios, 'get').mockImplementation(async () => {
      if (reply instanceof Error) throw reply;
      return { data: { status: true, data: reply } };
    });
  });
  afterAll(() => { Object.assign(paystack, before); jest.restoreAllMocks(); });

  const sign = (secret: string, text: string, algorithm = 'sha512') => createHmac(algorithm, secret).update(text).digest('hex');
  const send = (body: string, headers: Record<string, string>) =>
    request(app).post('/webhooks/paystack').set('Content-Type', 'application/json').set(headers).send(body);
  const current = (body: string, t = Math.floor(Date.now() / 1000), secret = 'whsec_fixture_only') =>
    ({ 'paystack-signature': `t=${t},v1=key1:${sign(secret, `${t}.${body}`)}` });
  const older = (body: string) => ({ 'x-paystack-signature': sign('sk_test_fixture_only', body) });
  const order = async () => checkout(await product(), { preferredProvider: 'paystack' });
  const success = (o: Order, id = Math.floor(Math.random() * 1e12)) =>
    JSON.stringify({ event: 'charge.success', data: { id, reference: o.ref, amount: o.amount, currency: o.currency } });
  const confirmed = (o: Order) => ({ status: 'success', reference: o.ref, amount: o.amount, currency: o.currency });

  it('rejects forged, stale, altered and wrongly hashed messages', async () => {
    const o = await order(), body = success(o);
    reply = confirmed(o);
    await send(body, {}).expect(401);
    await send(body, current(body, undefined, 'whsec_wrong')).expect(401);
    await send(body, current(body, Math.floor(Date.now() / 1000) - 3600)).expect(401);
    await send(body, { 'x-paystack-signature': sign('sk_test_fixture_only', body, 'sha256') }).expect(401);
    await send(body.replace('"GHS"', '"NGN"'), older(body)).expect(401);
    expect(await status(o)).toBe('awaiting_payment');
  });
  it('accepts both documented signatures once the provider confirms', async () => {
    for (const signed of [current, older]) {
      const o = await order(), body = success(o);
      reply = confirmed(o);
      await send(body, signed(body)).expect(200);
      expect(await status(o)).toBe('fulfilled');
    }
  });
  it('grants nothing when the provider does not confirm, and can retry later', async () => {
    const o = await order(), body = success(o);
    for (const bad of [{ status: 'abandoned' }, { status: 'reversed' }, { amount: 1 }, { currency: 'NGN' }, { reference: 'another' }]) {
      reply = { ...confirmed(o), ...bad };
      expect((await send(body, older(body)).expect(200)).body.status).toBe('not_confirmed');
    }
    reply = new Error('provider unreachable');
    await send(body, older(body)).expect(500);
    expect(await entitlement(o)).toBeUndefined();
    reply = confirmed(o);
    await send(body, older(body)).expect(200);
    expect(await status(o)).toBe('fulfilled');
  });
  it('tells separate refunds apart and ignores repeats', async () => {
    for (const ref of ['one', 'two']) {
      const o = await order(), body = success(o);
      reply = confirmed(o);
      await send(body, older(body)).expect(200);
      const back = JSON.stringify({ event: 'refund.processed', data: { transaction_reference: o.ref, refund_reference: `${o.ref}-${ref}`, amount: '2000', currency: 'GHS' } });
      await send(back, older(back)).expect(200);
      await send(back, older(back)).expect(200);
      expect(await status(o)).toBe('refunded');
      expect((await ledger(o)).seller).toBe(0);
      await send(body, older(body)).expect(200);
      expect(await status(o)).toBe('refunded');
    }
  });
});
