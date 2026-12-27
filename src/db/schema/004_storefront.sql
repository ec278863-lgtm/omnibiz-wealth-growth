BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS idx_storefronts_one_per_seller ON storefronts(seller_id);
INSERT INTO categories (name, slug) VALUES
  ('Business','business'), ('Marketing','marketing'), ('Education','education'),
  ('Design','design'), ('Technology','technology'), ('Other','other')
ON CONFLICT (slug) DO NOTHING;
INSERT INTO schema_migrations (version) VALUES ('004_storefront') ON CONFLICT DO NOTHING;
COMMIT;
