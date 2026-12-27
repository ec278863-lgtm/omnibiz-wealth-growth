BEGIN;
CREATE TABLE IF NOT EXISTS product_files (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id     UUID NOT NULL REFERENCES products(id),
  seller_id      UUID NOT NULL,
  storage_key    TEXT NOT NULL UNIQUE,
  original_name  TEXT NOT NULL,
  mime_type      TEXT NOT NULL,
  size_bytes     INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'quarantined'
                 CHECK (status IN ('quarantined','approved','rejected','replaced','deleted')),
  scan_status    TEXT NOT NULL DEFAULT 'not_scanned' CHECK (scan_status IN ('not_scanned','clean','infected')),
  reason         TEXT,
  reviewed_by    UUID,
  reviewed_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_product_files_product ON product_files(product_id);
CREATE INDEX idx_product_files_status ON product_files(status);

-- Append-only history. No foreign key, so it outlives anything it describes.
CREATE TABLE IF NOT EXISTS file_events (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id     UUID NOT NULL,
  actor_id    UUID NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('uploaded','approved','rejected','replaced','deleted')),
  detail      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_file_events_file ON file_events(file_id);

ALTER TABLE products ADD COLUMN IF NOT EXISTS current_file_id UUID REFERENCES product_files(id);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS file_id UUID REFERENCES product_files(id);
ALTER TABLE download_entitlements ADD COLUMN IF NOT EXISTS file_id UUID REFERENCES product_files(id);

-- Listings approved on seller-supplied file details have no checked file. Send them back.
UPDATE products SET status = 'pending_review' WHERE status = 'approved' AND current_file_id IS NULL;

INSERT INTO schema_migrations (version) VALUES ('006_files') ON CONFLICT DO NOTHING;
COMMIT;
