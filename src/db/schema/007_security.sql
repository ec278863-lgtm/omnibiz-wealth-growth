BEGIN;
-- Running totals can pass the 32-bit limit long before any single sale does.
ALTER TABLE ledger_entries ALTER COLUMN balance_after_minor TYPE BIGINT;
INSERT INTO schema_migrations (version) VALUES ('007_security') ON CONFLICT DO NOTHING;
COMMIT;
