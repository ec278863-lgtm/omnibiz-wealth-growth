import { randomUUID as uuidv4 } from 'crypto';
import { query } from '../../db/client';
import { ModerationReport, SellerStrike, AuthContext, ModerationDecision } from '../../types';
import { moderateProduct } from '../products/productService';
import { logger } from '../../utils/logger';

export async function reportProduct(
  auth: AuthContext,
  productId: string,
  reason: string,
  evidenceUrls: string[] = []
): Promise<ModerationReport> {
  const id = uuidv4();
  const result = await query(
    `INSERT INTO moderation_reports (id, product_id, reporter_id, reason, evidence_urls)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id, productId, auth.userId, reason, evidenceUrls]
  );
  logger.info('Product reported', { productId, reporter: auth.userId });
  return {
    id: result.rows[0].id,
    productId: result.rows[0].product_id,
    reporterId: result.rows[0].reporter_id,
    reason: result.rows[0].reason,
    evidenceUrls: result.rows[0].evidence_urls || [],
    status: result.rows[0].status,
    createdAt: result.rows[0].created_at,
  };
}

export async function listOpenReports(limit = 50): Promise<ModerationReport[]> {
  const result = await query(
    `SELECT * FROM moderation_reports WHERE status IN ('open','in_review')
     ORDER BY created_at ASC LIMIT $1`,
    [limit]
  );
  return result.rows.map((r: any) => ({
    id: r.id,
    productId: r.product_id,
    reporterId: r.reporter_id,
    reason: r.reason,
    evidenceUrls: r.evidence_urls || [],
    status: r.status,
    decision: r.decision,
    reviewerId: r.reviewer_id,
    notes: r.notes,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  }));
}

export async function resolveReport(
  auth: AuthContext,
  reportId: string,
  decision: ModerationDecision,
  notes?: string
): Promise<void> {
  if (!auth.roles.includes('admin') && !auth.roles.includes('moderator')) {
    throw new Error('Not authorized');
  }

  const report = await query('SELECT * FROM moderation_reports WHERE id = $1', [reportId]);
  if (!report.rows[0]) throw new Error('Report not found');

  await query(
    `UPDATE moderation_reports SET status = 'resolved', decision = $1, reviewer_id = $2,
     notes = $3, resolved_at = NOW() WHERE id = $4`,
    [decision, auth.userId, notes || null, reportId]
  );

  // Apply product action
  if (decision === 'approve' || decision === 'reject' || decision === 'suspend') {
    await moderateProduct(auth, report.rows[0].product_id, decision as any, notes);
  }

  if (decision === 'reject' || decision === 'suspend') {
    await addStrike(report.rows[0].product_id, decision === 'suspend' ? 'suspension' : 'strike', notes || decision);
  }
}

async function addStrike(productId: string, severity: 'warning' | 'strike' | 'suspension', reason: string): Promise<void> {
  const product = await query('SELECT seller_id FROM products WHERE id = $1', [productId]);
  if (!product.rows[0]) return;
  await query(
    `INSERT INTO seller_strikes (id, seller_id, product_id, reason, severity)
     VALUES ($1,$2,$3,$4,$5)`,
    [uuidv4(), product.rows[0].seller_id, productId, reason, severity]
  );
}

export async function getSellerStrikes(sellerId: string): Promise<SellerStrike[]> {
  const result = await query(
    'SELECT * FROM seller_strikes WHERE seller_id = $1 ORDER BY created_at DESC',
    [sellerId]
  );
  return result.rows.map((r: any) => ({
    id: r.id,
    sellerId: r.seller_id,
    productId: r.product_id,
    reason: r.reason,
    severity: r.severity,
    createdAt: r.created_at,
  }));
}
