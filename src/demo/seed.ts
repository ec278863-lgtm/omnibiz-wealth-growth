/** Loads clearly labelled, fictional sample products. Refuses to run outside demo mode. */
import { config } from '../config';
import { closePool, query } from '../db/client';
import * as products from '../services/products/productService';
import * as files from '../services/files/fileService';
import * as bundles from '../services/bundles/bundleService';
import { listCategories, saveStorefront } from '../services/storefront/storefrontService';
import { DEMO_USERS, ensureDemoUser } from './demoRoutes';

export async function seedDemo() {
  if (!config.allowMockPayments) throw new Error('Demo data needs NODE_ENV=development and ALLOW_MOCK_PAYMENTS=true');
  const seller = { userId: DEMO_USERS.seller.id, roles: ['user'] };
  // Seeding reviews its own samples; this ID is not an account anyone can sign in to.
  const moderator = { userId: '10000000-0000-4000-8000-000000000003', roles: ['moderator'] };
  await ensureDemoUser('buyer');
  await ensureDemoUser('seller');
  if ((await products.listSellerProducts(seller.userId)).length) return;

  const categories = await listCategories();
  const category = (slug: string) => categories.find((c) => c.slug === slug)!.id;
  await saveStorefront(seller.userId, { displayName: 'Demo Shop (sample)', bio: 'Fictional shop used for testing. Nothing here is for real sale.' });

  const samples = [
    { title: 'Sample: Small shop starter guide', price: 4000, type: 'guide' as const, cat: 'business', benefits: ['Plain-language steps', 'Printable checklist', 'Phone friendly'] },
    { title: 'Sample: Social post templates', price: 2500, type: 'template' as const, cat: 'marketing', benefits: ['Editable captions', 'Weekly planner'] },
    { title: 'Sample: Pricing worksheet', price: 1500, type: 'business_kit' as const, cat: 'business', benefits: ['Work out costs and margin'] },
    { title: 'Sample: Study planner', price: 1000, type: 'educational' as const, cat: 'education', benefits: ['One page per week'] },
  ];
  const ids: string[] = [];
  for (const s of samples) {
    const p = await products.createProduct(seller, {
      title: s.title, priceMinor: s.price, currency: 'GHS', type: s.type, categoryId: category(s.cat),
      shortDescription: 'Fictional sample product for testing the store.',
      description: 'This is a fictional sample product. It exists only to test OMNIBIZ and contains no real file.',
      metadata: { benefits: s.benefits },
    });
    const pdf = Buffer.from(`%PDF-1.4\n% Fictional sample file: ${s.title}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
    const file = await files.upload(seller, p.id, 'sample.pdf', 'application/pdf', pdf);
    await files.review(moderator, file.id, 'approve');
    await products.submitForReview(seller, p.id);
    await products.moderateProduct(moderator, p.id, 'approve');
    ids.push(p.id);
  }
  const bundle = await bundles.createBundle(seller, {
    title: 'Sample: Business starter bundle', priceMinor: 5500,
    items: [{ productId: ids[0] }, { productId: ids[1] }, { productId: ids[3], isGift: true }],
  });
  await bundles.moderateBundle(bundle.id, 'approve');
  await bundles.setTiers(seller, ids[2], [{ minQuantity: 3, discountBps: 1000 }]);
  await bundles.createGift(seller, ids[3], 6000);
  await query("UPDATE products SET published_at = created_at WHERE seller_id = $1", [seller.userId]);
}

if (require.main === module) {
  seedDemo().then(() => console.log('Demo data ready')).catch((e) => { console.error(e.message); process.exitCode = 1; })
    .finally(closePool);
}
