BEGIN;
ALTER TABLE download_entitlements ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;
INSERT INTO schema_migrations (version) VALUES ('002_token_expiry') ON CONFLICT DO NOTHING;
COMMIT;
