-- OMNIBIZ Wealth & Growth Module — Initial Schema
-- Version: 0.1.0
-- All monetary columns are INTEGER minor units.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Categories
CREATE TABLE IF NOT EXISTS categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  parent_id   UUID REFERENCES categories(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Storefronts
CREATE TABLE IF NOT EXISTS storefronts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id     UUID NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  bio           TEXT,
  avatar_url    TEXT,
  banner_url    TEXT,
  is_public     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_storefronts_seller ON storefronts(seller_id);

-- Products
CREATE TABLE IF NOT EXISTS products (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id         UUID NOT NULL,
  title             TEXT NOT NULL,
  slug              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  short_description TEXT,
  type              TEXT NOT NULL DEFAULT 'informational',
  category_id       UUID REFERENCES categories(id),
  tags              TEXT[] NOT NULL DEFAULT '{}',
  price_minor       INTEGER NOT NULL CHECK (price_minor > 0),
  currency          TEXT NOT NULL DEFAULT 'USD',
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','pending_review','approved','rejected','suspended','archived')),
  preview_url       TEXT,
  licence_text      TEXT,
  file_hash_sha256  TEXT,
  file_size_bytes   BIGINT,
  file_mime_type    TEXT,
  storage_key       TEXT,
  download_limit    INTEGER NOT NULL DEFAULT 5,
  metadata          JSONB NOT NULL DEFAULT '{}',
  rejection_reason  TEXT,
  published_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (seller_id, slug)
);
CREATE INDEX idx_products_seller ON products(seller_id);
CREATE INDEX idx_products_status ON products(status);
CREATE INDEX idx_products_category ON products(category_id);
CREATE INDEX idx_products_tags ON products USING GIN(tags);
CREATE INDEX idx_products_file_hash ON products(file_hash_sha256) WHERE file_hash_sha256 IS NOT NULL;

-- Orders
CREATE TABLE IF NOT EXISTS orders (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id            UUID NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','awaiting_payment','paid','fulfilled','partially_refunded','refunded','cancelled','disputed','chargeback')),
  currency            TEXT NOT NULL,
  subtotal_minor      INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  platform_fee_minor  INTEGER NOT NULL DEFAULT 0,
  processing_fee_minor INTEGER NOT NULL DEFAULT 0,
  total_minor         INTEGER NOT NULL CHECK (total_minor >= 0),
  seller_net_minor    INTEGER NOT NULL DEFAULT 0,
  referral_code       TEXT,
  affiliate_code      TEXT,
  metadata            JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at             TIMESTAMPTZ,
  fulfilled_at        TIMESTAMPTZ
);
CREATE INDEX idx_orders_buyer ON orders(buyer_id);
CREATE INDEX idx_orders_status ON orders(status);

-- Order items
CREATE TABLE IF NOT EXISTS order_items (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id                UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id              UUID NOT NULL REFERENCES products(id),
  seller_id               UUID NOT NULL,
  title                   TEXT NOT NULL,
  price_minor             INTEGER NOT NULL,
  currency                TEXT NOT NULL,
  quantity                INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  platform_commission_bps INTEGER NOT NULL,
  platform_fee_minor      INTEGER NOT NULL,
  seller_net_minor        INTEGER NOT NULL
);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_order_items_seller ON order_items(seller_id);

-- Payments
CREATE TABLE IF NOT EXISTS payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES orders(id),
  provider            TEXT NOT NULL CHECK (provider IN ('paystack','flutterwave','stripe','mock')),
  provider_reference  TEXT,
  status              TEXT NOT NULL DEFAULT 'initiated'
                      CHECK (status IN ('initiated','pending','success','failed','abandoned','refunded','partially_refunded','chargeback')),
  amount_minor        INTEGER NOT NULL,
  currency            TEXT NOT NULL,
  idempotency_key     TEXT NOT NULL UNIQUE,
  webhook_event_id    TEXT,
  raw_provider_payload JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at        TIMESTAMPTZ
);
CREATE INDEX idx_payments_order ON payments(order_id);
CREATE INDEX idx_payments_provider_ref ON payments(provider, provider_reference);
CREATE UNIQUE INDEX idx_payments_webhook_event ON payments(webhook_event_id) WHERE webhook_event_id IS NOT NULL;

-- Webhook events (idempotency log)
CREATE TABLE IF NOT EXISTS webhook_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider        TEXT NOT NULL,
  event_id        TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  payload         JSONB NOT NULL,
  processed       BOOLEAN NOT NULL DEFAULT false,
  processing_error TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at    TIMESTAMPTZ,
  UNIQUE (provider, event_id)
);

-- Ledger entries (double-entry style accounting record, not spendable wallet)
CREATE TABLE IF NOT EXISTS ledger_entries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        UUID NOT NULL,
  account_type      TEXT NOT NULL CHECK (account_type IN ('seller','platform','buyer','referral')),
  entry_type        TEXT NOT NULL,
  amount_minor      INTEGER NOT NULL, -- signed
  currency          TEXT NOT NULL,
  order_id          UUID REFERENCES orders(id),
  payment_id        UUID REFERENCES payments(id),
  product_id        UUID REFERENCES products(id),
  reference         TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  balance_after_minor INTEGER,
  metadata          JSONB NOT NULL DEFAULT '{}',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ledger_account ON ledger_entries(account_id, account_type);
CREATE INDEX idx_ledger_order ON ledger_entries(order_id);
CREATE INDEX idx_ledger_created ON ledger_entries(created_at);

-- Download entitlements
CREATE TABLE IF NOT EXISTS download_entitlements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        UUID NOT NULL REFERENCES orders(id),
  order_item_id   UUID NOT NULL REFERENCES order_items(id),
  product_id      UUID NOT NULL REFERENCES products(id),
  buyer_id        UUID NOT NULL,
  download_count  INTEGER NOT NULL DEFAULT 0,
  download_limit  INTEGER NOT NULL,
  token_hash      TEXT,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_entitlements_buyer ON download_entitlements(buyer_id);
CREATE INDEX idx_entitlements_product ON download_entitlements(product_id);

-- Referral codes
CREATE TABLE IF NOT EXISTS referral_codes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      UUID NOT NULL,
  code          TEXT NOT NULL UNIQUE,
  type          TEXT NOT NULL CHECK (type IN ('referral','affiliate')),
  reward_bps    INTEGER NOT NULL DEFAULT 500,
  max_rewards   INTEGER,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_referral_codes_owner ON referral_codes(owner_id);

-- Referral attributions
CREATE TABLE IF NOT EXISTS referral_attributions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_code_id  UUID NOT NULL REFERENCES referral_codes(id),
  code              TEXT NOT NULL,
  referred_user_id  UUID NOT NULL,
  referrer_id       UUID NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','qualified','rewarded','reversed','rejected')),
  order_id          UUID REFERENCES orders(id),
  reward_minor      INTEGER,
  currency          TEXT,
  qualified_at      TIMESTAMPTZ,
  rewarded_at       TIMESTAMPTZ,
  reversed_at       TIMESTAMPTZ,
  risk_signals      JSONB NOT NULL DEFAULT '{}',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_referral_attr_referred ON referral_attributions(referred_user_id);
CREATE INDEX idx_referral_attr_referrer ON referral_attributions(referrer_id);

-- Moderation reports
CREATE TABLE IF NOT EXISTS moderation_reports (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      UUID NOT NULL REFERENCES products(id),
  reporter_id     UUID NOT NULL,
  reason          TEXT NOT NULL,
  evidence_urls   TEXT[] NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','in_review','resolved','dismissed')),
  decision        TEXT CHECK (decision IS NULL OR decision IN ('approve','reject','suspend','request_changes')),
  reviewer_id     UUID,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at     TIMESTAMPTZ
);
CREATE INDEX idx_moderation_product ON moderation_reports(product_id);
CREATE INDEX idx_moderation_status ON moderation_reports(status);

-- Seller strikes
CREATE TABLE IF NOT EXISTS seller_strikes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id   UUID NOT NULL,
  product_id  UUID REFERENCES products(id),
  reason      TEXT NOT NULL,
  severity    TEXT NOT NULL CHECK (severity IN ('warning','strike','suspension')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_strikes_seller ON seller_strikes(seller_id);

-- Refund requests
CREATE TABLE IF NOT EXISTS refund_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        UUID NOT NULL REFERENCES orders(id),
  payment_id      UUID NOT NULL REFERENCES payments(id),
  requester_id    UUID NOT NULL,
  reason          TEXT NOT NULL,
  amount_minor    INTEGER NOT NULL,
  currency        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','approved','rejected','processed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at    TIMESTAMPTZ
);

-- Disputes / chargebacks
CREATE TABLE IF NOT EXISTS disputes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES orders(id),
  payment_id          UUID NOT NULL REFERENCES payments(id),
  type                TEXT NOT NULL CHECK (type IN ('dispute','chargeback')),
  provider_reference  TEXT,
  amount_minor        INTEGER NOT NULL,
  currency            TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'open',
  evidence            JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audit log
CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    UUID,
  action      TEXT NOT NULL,
  resource    TEXT NOT NULL,
  resource_id UUID,
  details     JSONB NOT NULL DEFAULT '{}',
  ip_address  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);
CREATE INDEX idx_audit_resource ON audit_logs(resource, resource_id);

-- Schema version
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     TEXT PRIMARY KEY,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schema_migrations (version) VALUES ('001_initial')
ON CONFLICT DO NOTHING;

COMMIT;
