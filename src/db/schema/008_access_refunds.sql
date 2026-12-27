BEGIN;
-- A refund under way, or an open dispute, puts downloads on hold.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_pending BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS disputed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS order_refunds (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      UUID NOT NULL REFERENCES orders(id),
  event_key     TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('refund','chargeback')),
  amount_minor  INTEGER NOT NULL CHECK (amount_minor >= 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, event_key)
);

-- One provider reference belongs to one payment.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reference
  ON payments (provider, provider_reference) WHERE provider_reference IS NOT NULL;

-- Earlier buyers were given 24 hours by mistake. Give verified, unrefunded purchases
-- 365 days from the payment. No new entitlement is created, and none is shortened.
UPDATE download_entitlements e SET expires_at = GREATEST(e.expires_at, o.paid_at + INTERVAL '8760 hours')
FROM orders o
WHERE o.id = e.order_id AND o.buyer_id = e.buyer_id AND o.status IN ('paid','fulfilled')
  AND o.paid_at IS NOT NULL AND e.revoked_at IS NULL
  AND EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'success' AND p.confirmed_at IS NOT NULL);

UPDATE download_entitlements e SET revoked_at = NOW(), token_hash = NULL
FROM orders o
WHERE o.id = e.order_id AND o.status IN ('refunded','partially_refunded','chargeback') AND e.revoked_at IS NULL;

INSERT INTO schema_migrations (version) VALUES ('008_access_refunds') ON CONFLICT DO NOTHING;
COMMIT;
