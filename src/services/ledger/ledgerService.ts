/**
 * Ledger service — accounting and reconciliation record.
 * NOT a spendable wallet or stored-value system.
 * Uses integer minor units only.
 */

import { randomUUID as uuidv4 } from 'crypto';
import { PoolClient } from 'pg';
import { query, withTransaction } from '../../db/client';
import { LedgerEntry, LedgerEntryType } from '../../types';
import { logger } from '../../utils/logger';

/** Fixed ID for the platform's own ledger account (the column is a UUID). */
export const PLATFORM_ACCOUNT_ID = '00000000-0000-0000-0000-000000000000';

function rowToEntry(row: any): LedgerEntry {
  return {
    id: row.id,
    accountId: row.account_id,
    accountType: row.account_type,
    entryType: row.entry_type,
    amountMinor: row.amount_minor,
    currency: row.currency,
    orderId: row.order_id,
    paymentId: row.payment_id,
    productId: row.product_id,
    reference: row.reference,
    description: row.description,
    balanceAfterMinor: row.balance_after_minor === null ? row.balance_after_minor : Number(row.balance_after_minor),
    metadata: row.metadata || {},
    createdAt: row.created_at,
  };
}

export interface PostEntryInput {
  accountId: string;
  accountType: 'seller' | 'platform' | 'buyer' | 'referral';
  entryType: LedgerEntryType;
  amountMinor: number; // signed
  currency: string;
  orderId?: string;
  paymentId?: string;
  productId?: string;
  reference: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

export async function postEntry(input: PostEntryInput, client?: PoolClient): Promise<LedgerEntry> {
  if (!Number.isInteger(input.amountMinor)) {
    throw new Error('amountMinor must be integer');
  }

  const id = uuidv4();
  const q = client ? client.query.bind(client) : query;

  // Compute running balance for this account
  const balRes = await q(
    `SELECT COALESCE(SUM(amount_minor), 0)::bigint AS balance
     FROM ledger_entries WHERE account_id = $1 AND account_type = $2 AND currency = $3`,
    [input.accountId, input.accountType, input.currency]
  );
  const prevBalance = Number(balRes.rows[0].balance);
  const balanceAfter = prevBalance + input.amountMinor;

  const result = await q(
    `INSERT INTO ledger_entries (
      id, account_id, account_type, entry_type, amount_minor, currency,
      order_id, payment_id, product_id, reference, description, balance_after_minor, metadata
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      id,
      input.accountId,
      input.accountType,
      input.entryType,
      input.amountMinor,
      input.currency,
      input.orderId || null,
      input.paymentId || null,
      input.productId || null,
      input.reference,
      input.description || '',
      balanceAfter,
      JSON.stringify(input.metadata || {}),
    ]
  );

  return rowToEntry(result.rows[0]);
}

/**
 * Makes sales and refunds for the same accounts wait their turn, so running balances stay
 * right. Always platform first, then seller, to avoid deadlocks.
 */
async function lockAccounts(client: PoolClient, sellerId: string, currency: string) {
  for (const account of [PLATFORM_ACCOUNT_ID, sellerId]) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ledger:${account}:${currency}`]);
  }
}

/**
 * Record a successful sale: platform commission, seller net, optional processing fee.
 * All in one transaction for atomicity.
 */
export async function recordSale(params: {
  orderId: string;
  paymentId: string;
  sellerId: string;
  productId: string;
  grossMinor: number;
  platformFeeMinor: number;
  processingFeeMinor: number;
  sellerNetMinor: number;
  currency: string;
  reference: string;
}, existing?: PoolClient): Promise<LedgerEntry[]> {
  const run = async (client: PoolClient) => {
    const entries: LedgerEntry[] = [];
    await lockAccounts(client, params.sellerId, params.currency);

    // Platform receives commission
    if (params.platformFeeMinor > 0) {
      entries.push(await postEntry({
        accountId: PLATFORM_ACCOUNT_ID,
        accountType: 'platform',
        entryType: 'platform_commission',
        amountMinor: params.platformFeeMinor,
        currency: params.currency,
        orderId: params.orderId,
        paymentId: params.paymentId,
        productId: params.productId,
        reference: params.reference,
        description: 'Platform commission',
      }, client));
    }

    // Seller net earnings (accounting record — settlement via provider)
    entries.push(await postEntry({
      accountId: params.sellerId,
      accountType: 'seller',
      entryType: 'seller_net',
      amountMinor: params.sellerNetMinor,
      currency: params.currency,
      orderId: params.orderId,
      paymentId: params.paymentId,
      productId: params.productId,
      reference: params.reference,
      description: 'Seller net from sale',
    }, client));

    // Gross sale record on platform side for GMV tracking
    entries.push(await postEntry({
      accountId: PLATFORM_ACCOUNT_ID,
      accountType: 'platform',
      entryType: 'sale_gross',
      amountMinor: params.grossMinor,
      currency: params.currency,
      orderId: params.orderId,
      paymentId: params.paymentId,
      productId: params.productId,
      reference: params.reference,
      description: 'Gross merchandise value',
    }, client));

    if (params.processingFeeMinor > 0) {
      entries.push(await postEntry({
        accountId: PLATFORM_ACCOUNT_ID,
        accountType: 'platform',
        entryType: 'processing_fee',
        amountMinor: -params.processingFeeMinor, // cost
        currency: params.currency,
        orderId: params.orderId,
        paymentId: params.paymentId,
        reference: params.reference,
        description: 'Payment processing fee',
      }, client));
    }

    logger.info('Sale recorded in ledger', { orderId: params.orderId, entries: entries.length });
    return entries;
  };
  // Join the caller's transaction so payment, ledger and delivery commit together.
  return existing ? run(existing) : withTransaction(run);
}

/** Adds entries that cancel part or all of a sale. Earlier entries are never changed. */
export async function recordRefund(params: {
  orderId: string;
  paymentId: string;
  sellerId: string;
  amountMinor: number; // taken back from the seller
  platformFeeReversalMinor: number;
  currency: string;
  reference: string;
  kind?: 'refund' | 'chargeback';
}, existing?: PoolClient): Promise<LedgerEntry[]> {
  const run = async (client: PoolClient) => {
    await lockAccounts(client, params.sellerId, params.currency);
    const kind = params.kind ?? 'refund';
    const common = {
      currency: params.currency, orderId: params.orderId, paymentId: params.paymentId, reference: params.reference,
    };
    const entries: LedgerEntry[] = [];
    // The buyer's money going back, against the gross sale recorded on the platform side.
    entries.push(await postEntry({
      ...common, accountId: PLATFORM_ACCOUNT_ID, accountType: 'platform', entryType: kind,
      amountMinor: -(params.amountMinor + params.platformFeeReversalMinor), description: `Gross ${kind}`,
    }, client));
    if (params.platformFeeReversalMinor > 0) {
      entries.push(await postEntry({
        ...common, accountId: PLATFORM_ACCOUNT_ID, accountType: 'platform', entryType: 'refund_commission_reversal',
        amountMinor: -params.platformFeeReversalMinor, description: `Commission reversal on ${kind}`,
      }, client));
    }
    entries.push(await postEntry({
      ...common, accountId: params.sellerId, accountType: 'seller', entryType: kind,
      amountMinor: -params.amountMinor, description: `${kind === 'refund' ? 'Refund' : 'Chargeback'} deduction`,
    }, client));
    return entries;
  };
  return existing ? run(existing) : withTransaction(run);
}

export async function getAccountBalance(
  accountId: string,
  accountType: string,
  currency: string
): Promise<number> {
  const result = await query(
    `SELECT COALESCE(SUM(amount_minor), 0)::bigint AS balance
     FROM ledger_entries WHERE account_id = $1 AND account_type = $2 AND currency = $3`,
    [accountId, accountType, currency]
  );
  return Number(result.rows[0].balance);
}

export async function getSellerEarningsSummary(sellerId: string, currency?: string): Promise<{
  grossSalesMinor: number;
  platformCommissionMinor: number;
  refundsMinor: number;
  netEarningsMinor: number;
  referralRewardsMinor: number;
  byCurrency: Record<string, number>;
}> {
  const currencyFilter = currency ? 'AND currency = $2' : '';
  const params: unknown[] = [sellerId];
  if (currency) params.push(currency);

  const result = await query(
    `SELECT
       entry_type,
       currency,
       SUM(amount_minor)::bigint AS total
     FROM ledger_entries
     WHERE account_id = $1 AND account_type = 'seller' ${currencyFilter}
     GROUP BY entry_type, currency`,
    params
  );

  let refunds = 0, net = 0, referrals = 0;
  const byCurrency: Record<string, number> = {};

  for (const row of result.rows) {
    const t = Number(row.total);
    byCurrency[row.currency] = (byCurrency[row.currency] || 0) + t;
    net += t;
    if (row.entry_type === 'refund' || row.entry_type === 'chargeback') refunds += Math.abs(t);
    if (row.entry_type === 'referral_reward' || row.entry_type === 'affiliate_commission') referrals += t;
  }

  // Gross and commission come from the order lines of paid orders.
  const sales = await query(
    `SELECT COALESCE(SUM(i.price_minor * i.quantity), 0)::bigint AS gross,
            COALESCE(SUM(i.platform_fee_minor), 0)::bigint AS commission
     FROM order_items i JOIN orders o ON o.id = i.order_id
     WHERE i.seller_id = $1 AND o.paid_at IS NOT NULL ${currency ? 'AND i.currency = $2' : ''}`,
    params
  );

  // Totals mix currencies when no currency is given; use byCurrency for display.
  return {
    grossSalesMinor: Number(sales.rows[0].gross),
    platformCommissionMinor: Number(sales.rows[0].commission),
    refundsMinor: refunds,
    netEarningsMinor: net,
    referralRewardsMinor: referrals,
    byCurrency,
  };
}

export async function listLedgerEntries(
  accountId: string,
  opts?: { limit?: number; offset?: number; currency?: string }
): Promise<LedgerEntry[]> {
  const params: unknown[] = [accountId];
  let sql = `SELECT * FROM ledger_entries WHERE account_id = $1`;
  if (opts?.currency) {
    sql += ` AND currency = $${params.length + 1}`;
    params.push(opts.currency);
  }
  sql += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
  params.push(opts?.limit ?? 50, opts?.offset ?? 0);

  const result = await query(sql, params);
  return result.rows.map(rowToEntry);
}
