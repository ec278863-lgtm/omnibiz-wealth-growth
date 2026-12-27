import { query } from '../../db/client';

const view = (r: any) => ({
  sellerId: r.seller_id as string, slug: r.slug as string, displayName: r.display_name as string,
  bio: (r.bio ?? '') as string, isPublic: r.is_public as boolean,
});

export async function getStorefront(sellerId: string) {
  const res = await query('SELECT * FROM storefronts WHERE seller_id = $1', [sellerId]);
  return res.rows[0] ? view(res.rows[0]) : null;
}

export async function saveStorefront(sellerId: string, input: { displayName: string; bio?: string; isPublic?: boolean }) {
  // The slug is derived from the seller ID, so two shops can never collide or impersonate by URL.
  const res = await query(
    `INSERT INTO storefronts (seller_id, slug, display_name, bio, is_public) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (seller_id) DO UPDATE SET display_name = $3, bio = $4, is_public = $5, updated_at = NOW()
     RETURNING *`,
    [sellerId, `shop-${sellerId}`, input.displayName, input.bio ?? '', input.isPublic ?? true]
  );
  return view(res.rows[0]);
}

export async function listCategories() {
  const res = await query('SELECT id, name, slug FROM categories ORDER BY (slug = \'other\'), name');
  return res.rows;
}
