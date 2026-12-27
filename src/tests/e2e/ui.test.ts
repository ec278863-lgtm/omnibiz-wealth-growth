/** Clicks through the web app at phone width against a real server and database. */
import { Server } from 'http';
import { AddressInfo } from 'net';
import { chromium, Browser, Page } from 'playwright';
import app from '../../index';
import { seedDemo } from '../../demo/seed';
import { DEMO_USERS } from '../../demo/demoRoutes';
import { closePool, query } from '../../db/client';

let server: Server, browser: Browser, page: Page, base: string;
const errors: string[] = [];
const has = (text: string) => page.getByText(text, { exact: false }).first().waitFor();
const noSideScroll = async () => expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(360);
const shot = async (name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

beforeAll(async () => {
  await seedDemo();
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.text().includes('Content Security Policy')) errors.push(m.text()); });
});
afterAll(async () => { await browser?.close(); server?.close(); await closePool(); });

describe('mobile web app', () => {
  it('shows the store with test-mode notice and bundles', async () => {
    await page.goto(base);
    await has('No real money is taken');
    await has('Sample: Business starter bundle');
    await noSideScroll();
    await shot('1-store');
  });

  it('searches and shows an empty state', async () => {
    await page.getByLabel('Search', { exact: true }).fill('zzzz-nothing');
    await page.getByRole('button', { name: 'Search' }).click();
    await has('No products match your search.');
    await page.getByLabel('Search', { exact: true }).fill('pricing');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('link', { name: 'View and buy Sample: Pricing worksheet' }).first().click();
  });

  it('shows the product, discount and honest rating state', async () => {
    await has('No ratings or reviews yet.');
    await has('Buy 3 or more: 10% off each');
    await page.getByLabel('Licences (quantity)').selectOption('3');
    await has('GHS 40.50 for 3');
    await noSideScroll();
    await shot('2-product');
  });

  it('buys a bundle in test mode', async () => {
    await page.goto(`${base}/#/account`);
    await page.getByRole('button', { name: 'Sign in as demo buyer' }).click();
    await page.getByRole('link', { name: 'View bundle Sample: Business starter bundle' }).click();
    await has('Save GHS 10.00');
    await has('Free gift, normally GHS 10.00');
    await shot('3-bundle');
    await page.getByRole('button', { name: 'Buy bundle' }).click();
    await has('Total GHS 55.00');
    await page.getByRole('button', { name: 'Simulate successful test payment' }).click();
    await has('downloads left');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Get download' }).first().click(),
    ]);
    expect(download.suggestedFilename()).toBe('sample.pdf');
    await has('Your link works for 60 seconds.');
  });

  it('shows the shop and the seller dashboard', async () => {
    await page.goto(`${base}/#/shop/${DEMO_USERS.seller.id}`);
    await has('Fictional shop used for testing');
    await shot('4-shop');
    await page.goto(`${base}/#/account`);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await has('Create an account');
    await page.getByRole('button', { name: 'Sign in as demo seller' }).click();
    await has('Seller dashboard');
    await noSideScroll();
    await shot('5-seller');
    await page.getByRole('button', { name: 'Check profit' }).first().click();
    await has('per bundle');
    await page.getByLabel('Title').fill('<img src=x onerror=alert(1)> draft');
    await page.getByLabel('Description').fill('Fictional draft from the test.');
    await page.getByLabel('Price', { exact: true }).fill('12.50');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await has('<img src=x onerror=alert(1)> draft'); // shown as text, never run
    const card = page.locator('.panel', { hasText: 'onerror=alert(1)> draft' }).first();
    await card.getByText('File', { exact: true }).click();
    await card.locator('input[type=file]').setInputFiles({ name: 'virus.exe', mimeType: 'application/pdf', buffer: Buffer.from('MZ') });
    await card.getByRole('button', { name: 'Upload file' }).click();
    await has('Allowed file types');
    await card.locator('input[type=file]').setInputFiles({ name: 'my-guide.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n${Date.now()}\n%%EOF`) });
    await card.getByRole('button', { name: 'Upload file' }).click();
    await page.getByRole('status').filter({ hasText: 'waiting for review' }).waitFor({ state: 'attached' });
    await page.locator('.panel', { hasText: 'onerror=alert(1)> draft' }).first().getByText('File', { exact: true }).click();
    await has('Waiting for moderator review');
    await noSideScroll();
    await shot('7-upload');
  });

  it('registers, signs out, recovers and signs in', async () => {
    await page.goto(`${base}/#/account`);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('Create an account').click();
    await page.getByLabel('Your email').fill(`ui-${Date.now()}@example.com`);
    const email = await page.getByLabel('Your email').inputValue();
    await page.getByLabel('Choose a password').fill('a-long-test-password');
    await page.getByRole('button', { name: 'Create account' }).click();
    const code = await page.locator('code').first().innerText();
    await noSideScroll();
    await shot('6-codes');
    expect(await page.evaluate('document.cookie')).toBe(''); // HttpOnly
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await has(`Signed in as ${email}`);
    await page.goto(`${base}/#/sell`);
    await has('Your account is a buyer account.');
    await page.goto(`${base}/#/account`);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('Forgot password').click();
    await page.getByLabel('Account email').fill(email);
    await page.getByLabel('One recovery code').fill(code);
    await page.getByLabel('New password').fill('another-long-password');
    await page.getByRole('button', { name: 'Reset password' }).click();
    await has('Password reset.');
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill('another-long-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await has(`Signed in as ${email}`);
  });

  it('lets a moderator review the file in the app', async () => {
    const email = (await query("SELECT email FROM users WHERE email LIKE 'ui-%' ORDER BY created_at DESC LIMIT 1")).rows[0].email;
    await query("UPDATE users SET roles = array_append(roles, 'moderator') WHERE email = $1", [email]);
    await page.goto(`${base}/#/moderate`);
    await has('not been virus scanned');
    await noSideScroll();
    await shot('8-moderation');
    const item = page.locator('.panel', { hasText: 'my-guide.pdf' }).first();
    await item.getByRole('button', { name: 'Approve file' }).click();
    await item.waitFor({ state: 'detached' });
  });

  it('shows unavailable and error states', async () => {
    await page.goto(`${base}/#/product/00000000-0000-4000-8000-000000000999`);
    await has('no longer for sale');
    await page.route('**/api/v1/products/search*', (r) => r.abort());
    await page.goto(`${base}/#/`);
    await has('No connection');
    await has('Try again');
    expect(errors).toEqual([]);
  });
});
