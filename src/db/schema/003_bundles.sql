BEGIN;
CREATE TABLE IF NOT EXISTS bundles (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id    UUID NOT NULL,
  title        TEXT NOT NULL,
  price_minor  INTEGER NOT NULL CHECK (price_minor > 0),
  currency     TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending_review'
               CHECK (status IN ('pending_review','approved','rejected','archived')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_bundles_seller ON bundles(seller_id);

CREATE TABLE IF NOT EXISTS bundle_items (
  bundle_id   UUID NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products(id),
  is_gift     BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (bundle_id, product_id)
);

CREATE TABLE IF NOT EXISTS quantity_tiers (
  product_id    UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  min_quantity  INTEGER NOT NULL CHECK (min_quantity BETWEEN 2 AND 10),
  discount_bps  INTEGER NOT NULL CHECK (discount_bps BETWEEN 1 AND 9000),
  PRIMARY KEY (product_id, min_quantity)
);

-- Free gift when a buyer spends at least threshold_minor with one seller
CREATE TABLE IF NOT EXISTS gift_stacks (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id        UUID NOT NULL,
  gift_product_id  UUID NOT NULL REFERENCES products(id),
  threshold_minor  INTEGER NOT NULL CHECK (threshold_minor > 0),
  currency         TEXT NOT NULL,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_gift_stacks_seller ON gift_stacks(seller_id);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS bundle_id UUID REFERENCES bundles(id);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS is_gift BOOLEAN NOT NULL DEFAULT false;

INSERT INTO schema_migrations (version) VALUES ('003_bundles') ON CONFLICT DO NOTHING;
COMMIT;
