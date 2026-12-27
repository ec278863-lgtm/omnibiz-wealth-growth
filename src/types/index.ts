/**
 * OMNIBIZ Wealth & Growth — Core Domain Types
 * All monetary values use integer minor units (cents, pesewas, kobo, etc.)
 */

export type CurrencyCode = 'USD' | 'GHS' | 'NGN' | 'KES' | 'ZAR' | 'EUR' | 'GBP' | string;

export type ProductStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'archived';

export type ProductType =
  | 'guide'
  | 'ebook'
  | 'template'
  | 'research_pack'
  | 'educational'
  | 'directory'
  | 'business_kit'
  | 'informational'
  | 'other';

export type OrderStatus =
  | 'pending'
  | 'awaiting_payment'
  | 'paid'
  | 'fulfilled'
  | 'partially_refunded'
  | 'refunded'
  | 'cancelled'
  | 'disputed'
  | 'chargeback';

export type PaymentStatus =
  | 'initiated'
  | 'pending'
  | 'success'
  | 'failed'
  | 'abandoned'
  | 'refunded'
  | 'partially_refunded'
  | 'chargeback';

export type LedgerEntryType =
  | 'sale_gross'
  | 'platform_commission'
  | 'processing_fee'
  | 'seller_net'
  | 'refund'
  | 'refund_commission_reversal'
  | 'chargeback'
  | 'referral_reward'
  | 'affiliate_commission'
  | 'adjustment'
  | 'settlement'
  | 'hold'
  | 'release';

export type ModerationDecision = 'approve' | 'reject' | 'suspend' | 'request_changes';

export type ReferralStatus = 'pending' | 'qualified' | 'rewarded' | 'reversed' | 'rejected';

export interface Money {
  /** Amount in minor units (integer). Never use floating point. */
  amountMinor: number;
  currency: CurrencyCode;
}

export interface Product {
  id: string;
  sellerId: string;
  title: string;
  slug: string;
  description: string;
  shortDescription?: string;
  type: ProductType;
  categoryId?: string;
  tags: string[];
  priceMinor: number;
  currency: CurrencyCode;
  status: ProductStatus;
  previewUrl?: string;
  licenceText?: string;
  fileHashSha256?: string;
  fileSizeBytes?: number;
  fileMimeType?: string;
  storageKey?: string;
  downloadLimit: number;
  metadata: Record<string, unknown>;
  rejectionReason?: string;
  publishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Storefront {
  id: string;
  sellerId: string;
  slug: string;
  displayName: string;
  bio?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Order {
  id: string;
  buyerId: string;
  status: OrderStatus;
  currency: CurrencyCode;
  subtotalMinor: number;
  platformFeeMinor: number;
  processingFeeMinor: number;
  totalMinor: number;
  sellerNetMinor: number;
  referralCode?: string;
  affiliateCode?: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  paidAt?: Date;
  fulfilledAt?: Date;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  sellerId: string;
  title: string;
  priceMinor: number;
  currency: CurrencyCode;
  quantity: number;
  isGift?: boolean;
  platformCommissionBps: number;
  platformFeeMinor: number;
  sellerNetMinor: number;
}

export interface Payment {
  id: string;
  orderId: string;
  provider: 'paystack' | 'flutterwave' | 'stripe' | 'mock';
  providerReference?: string;
  status: PaymentStatus;
  amountMinor: number;
  currency: CurrencyCode;
  idempotencyKey: string;
  webhookEventId?: string;
  rawProviderPayload?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  confirmedAt?: Date;
}

export interface LedgerEntry {
  id: string;
  accountId: string; // sellerId, platform, or buyer
  accountType: 'seller' | 'platform' | 'buyer' | 'referral';
  entryType: LedgerEntryType;
  amountMinor: number; // signed: credit positive for recipient
  currency: CurrencyCode;
  orderId?: string;
  paymentId?: string;
  productId?: string;
  reference: string;
  description: string;
  balanceAfterMinor?: number;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface DownloadEntitlement {
  id: string;
  orderId: string;
  orderItemId: string;
  productId: string;
  buyerId: string;
  downloadCount: number;
  downloadLimit: number;
  tokenHash?: string;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
}

export interface ReferralCode {
  id: string;
  ownerId: string;
  code: string;
  type: 'referral' | 'affiliate';
  rewardBps: number;
  maxRewards?: number;
  isActive: boolean;
  createdAt: Date;
}

export interface ReferralAttribution {
  id: string;
  referralCodeId: string;
  code: string;
  referredUserId: string;
  referrerId: string;
  status: ReferralStatus;
  orderId?: string;
  rewardMinor?: number;
  currency?: CurrencyCode;
  qualifiedAt?: Date;
  rewardedAt?: Date;
  reversedAt?: Date;
  riskSignals: Record<string, unknown>;
  createdAt: Date;
}

export interface ModerationReport {
  id: string;
  productId: string;
  reporterId: string;
  reason: string;
  evidenceUrls: string[];
  status: 'open' | 'in_review' | 'resolved' | 'dismissed';
  decision?: ModerationDecision;
  reviewerId?: string;
  notes?: string;
  createdAt: Date;
  resolvedAt?: Date;
}

export interface SellerStrike {
  id: string;
  sellerId: string;
  productId?: string;
  reason: string;
  severity: 'warning' | 'strike' | 'suspension';
  createdAt: Date;
}

export interface RefundRequest {
  id: string;
  orderId: string;
  paymentId: string;
  requesterId: string;
  reason: string;
  amountMinor: number;
  currency: CurrencyCode;
  status: 'pending' | 'approved' | 'rejected' | 'processed';
  createdAt: Date;
  processedAt?: Date;
}

export interface DisputeRecord {
  id: string;
  orderId: string;
  paymentId: string;
  type: 'dispute' | 'chargeback';
  providerReference?: string;
  amountMinor: number;
  currency: CurrencyCode;
  status: string;
  evidence: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

/** Auth context injected by main OMNIBIZ app */
export interface AuthContext {
  userId: string;
  roles: string[];
  email?: string;
  kycStatus?: 'none' | 'pending' | 'verified' | 'rejected';
  country?: string;
}

export interface CommissionConfig {
  platformCommissionBps: number;
  minPriceByCurrency: Record<string, number>;
  processingFeeBpsByProvider: Record<string, number>;
}
