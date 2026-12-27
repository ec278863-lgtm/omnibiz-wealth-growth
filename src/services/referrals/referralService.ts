import { randomUUID as uuidv4 } from 'crypto';
import { query, withTransaction } from '../../db/client';
import { ReferralCode, ReferralAttribution, AuthContext } from '../../types';
import { config } from '../../config';
import { multiplyBps } from '../../utils/money';
import { postEntry } from '../ledger/ledgerService';
import { randomToken } from '../../utils/crypto';
import { logger } from '../../utils/logger';

function rowToCode(row: any): ReferralCode {
  return {
    id: row.id,
    ownerId: row.owner_id,
    code: row.code,
    type: row.type,
    rewardBps: row.reward_bps,
    maxRewards: row.max_rewards,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

export async function createReferralCode(
  auth: AuthContext,
  type: 'referral' | 'affiliate' = 'referral',
  rewardBps = 500
): Promise<ReferralCode> {
  if (!config.features.referrals && type === 'referral') {
    throw new Error('Referrals disabled');
  }
  if (!config.features.affiliates && type === 'affiliate') {
    throw new Error('Affiliates disabled');
  }

  const code = `${type === 'affiliate' ? 'AFF' : 'REF'}${randomToken(6).toUpperCase()}`;
  const id = uuidv4();

  const result = await query(
    `INSERT INTO referral_codes (id, owner_id, code, type, reward_bps)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id, auth.userId, code, type, rewardBps]
  );
  return rowToCode(result.rows[0]);
}

export async function getCodeByValue(code: string): Promise<ReferralCode | null> {
  const result = await query(
    'SELECT * FROM referral_codes WHERE code = $1 AND is_active = true',
    [code]
  );
  return result.rows[0] ? rowToCode(result.rows[0]) : null;
}

/**
 * Attribute a new user signup or first purchase to a referral code.
 * Blocks self-referral and basic duplicate signals.
 */
export async function attributeReferral(params: {
  code: string;
  referredUserId: string;
  deviceFingerprint?: string;
  ipHash?: string;
}): Promise<ReferralAttribution> {
  const refCode = await getCodeByValue(params.code);
  if (!refCode) throw new Error('Invalid referral code');

  // Self-referral block
  if (refCode.ownerId === params.referredUserId) {
    throw new Error('Self-referral is not allowed');
  }

  // Existing attribution for this user?
  const existing = await query(
    'SELECT id FROM referral_attributions WHERE referred_user_id = $1',
    [params.referredUserId]
  );
  if (existing.rows.length > 0) {
    throw new Error('User already attributed to a referral');
  }

  const riskSignals: Record<string, unknown> = {};
  if (params.deviceFingerprint) riskSignals.device = params.deviceFingerprint;
  if (params.ipHash) riskSignals.ipHash = params.ipHash;

  // Simple velocity: same device used by multiple referred users recently
  if (params.deviceFingerprint) {
    const recent = await query(
      `SELECT COUNT(*)::int AS c FROM referral_attributions
       WHERE risk_signals->>'device' = $1 AND created_at > NOW() - INTERVAL '24 hours'`,
      [params.deviceFingerprint]
    );
    if (recent.rows[0].c >= 5) {
      riskSignals.velocityWarning = true;
    }
  }

  const id = uuidv4();
  const result = await query(
    `INSERT INTO referral_attributions (
      id, referral_code_id, code, referred_user_id, referrer_id, status, risk_signals
    ) VALUES ($1,$2,$3,$4,$5,'pending',$6) RETURNING *`,
    [id, refCode.id, refCode.code, params.referredUserId, refCode.ownerId, JSON.stringify(riskSignals)]
  );

  logger.info('Referral attributed', { code: params.code, referred: params.referredUserId });
  return {
    id: result.rows[0].id,
    referralCodeId: result.rows[0].referral_code_id,
    code: result.rows[0].code,
    referredUserId: result.rows[0].referred_user_id,
    referrerId: result.rows[0].referrer_id,
    status: result.rows[0].status,
    riskSignals: result.rows[0].risk_signals || {},
    createdAt: result.rows[0].created_at,
  };
}

/**
 * Qualify and reward on successful paid order (called after payment success).
 */
export async function processReferralReward(orderId: string, buyerId: string, orderTotalMinor: number, currency: string): Promise<void> {
  const attr = await query(
    `SELECT a.*, c.reward_bps, c.max_rewards, c.owner_id
     FROM referral_attributions a
     JOIN referral_codes c ON c.id = a.referral_code_id
     WHERE a.referred_user_id = $1 AND a.status = 'pending'`,
    [buyerId]
  );
  if (!attr.rows[0]) return;

  const row = attr.rows[0];
  if (row.risk_signals?.velocityWarning) {
    await query(
      `UPDATE referral_attributions SET status = 'rejected' WHERE id = $1`,
      [row.id]
    );
    logger.warn('Referral rejected due to risk signals', { attributionId: row.id });
    return;
  }

  const rewardMinor = multiplyBps(orderTotalMinor, row.reward_bps);

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE referral_attributions SET status = 'rewarded', order_id = $1,
       reward_minor = $2, currency = $3, qualified_at = NOW(), rewarded_at = NOW()
       WHERE id = $4`,
      [orderId, rewardMinor, currency, row.id]
    );

    await postEntry({
      accountId: row.owner_id,
      accountType: 'referral',
      entryType: 'referral_reward',
      amountMinor: rewardMinor,
      currency,
      orderId,
      reference: `ref_reward_${row.id}`,
      description: 'Referral reward',
    }, client);
  });

  logger.info('Referral reward posted', { attributionId: row.id, rewardMinor, currency });
}

export async function reverseReferralReward(attributionId: string, reason: string): Promise<void> {
  const result = await query('SELECT * FROM referral_attributions WHERE id = $1', [attributionId]);
  const row = result.rows[0];
  if (!row || row.status !== 'rewarded') throw new Error('Cannot reverse');

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE referral_attributions SET status = 'reversed', reversed_at = NOW() WHERE id = $1`,
      [attributionId]
    );
    if (row.reward_minor && row.currency) {
      await postEntry({
        accountId: row.referrer_id,
        accountType: 'referral',
        entryType: 'referral_reward',
        amountMinor: -row.reward_minor,
        currency: row.currency,
        reference: `ref_reverse_${attributionId}`,
        description: `Reversal: ${reason}`,
      }, client);
    }
  });
}
