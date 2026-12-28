# Staging from an Android phone

A private test copy with no real money. **Nothing here has been run on these providers yet.**
Menus and free-plan terms change; stop if anything asks you to pay and you do not want to.

Plan: Neon (database), Backblaze B2 **or** Cloudflare R2 (files), Render (server), Paystack test mode
(optional).
Use Chrome with **Desktop site** turned on for the dashboards.

## 1. Database (Neon, neon.com)
1. Sign up, create a project.
2. Choose the branch, open **Databases**, press **Add database**, name it `omnibiz_staging`.
3. Open **Connect**, choose that database, copy the whole address unchanged. It must contain `sslmode=require`.

## 2. Files: choose one
### 2a. Backblaze B2 (secure.backblaze.com)
1. Create a bucket with a name containing `staging`, for example `omnibiz-staging-private`.
   Files in bucket: **Private**. Default encryption: **Enable**.
2. Note the bucket's **Endpoint**, for example `s3.us-east-005.backblazeb2.com`. The region is the
   middle part, `us-east-005`.
3. Open **Application Keys**, **Add a New Application Key**. Allow access to **only this bucket**,
   **Read and Write**. Do not use the master key.
4. Save `keyID` and `applicationKey` in your password manager; the second is shown only once.
5. If you gave the key an expiry, write down the date. After it, uploads and downloads fail until
   you make a new key, replace both values in Render and redeploy.

No bucket CORS rules are needed. When the app deletes a file it removes every stored version.

**Entering them in Render:** in step 3 below, under **Environment Variables**, add
`STORAGE_PROVIDER` = `b2`, `B2_ENDPOINT` (with `https://`), `B2_REGION`, `B2_BUCKET`, `B2_KEY_ID`
and `B2_APPLICATION_KEY`. Paste the two key values straight from your password manager. Put them
nowhere else: not in chat, a screenshot, GitHub or a file. Add no `R2_*` settings.

### 2b. Cloudflare R2 (dash.cloudflare.com)
Adding R2 goes through a checkout and may ask for a payment method. It has a free monthly
allowance and bills for use above it. **Decide before you continue.**
1. Create a bucket `omnibiz-staging-files`. Leave public access **off** (no public address, no custom domain).
2. Open **R2 object storage**, **Overview**. Under **Account Details**, press **Manage** next to
   **API Tokens**, then **Create Account API token**. Choose **Object Read & Write**, limited to
   **only this bucket**.
3. Copy the Access Key ID and Secret Access Key at once: the secret is shown only once.
4. Copy the Account ID (also in the R2 account details). No bucket CORS rules are needed.

## 3. Server (Render, render.com)
The free service sleeps after 15 minutes without visitors and takes about a minute to wake.

**Have every value ready first.** Pressing **Deploy web service** creates the service and starts
the first deploy at once. It puts a server on the internet, closed by your site password.

1. **New**, **Web Service**, connect GitHub, pick `omnibiz-wealth-growth`.
2. Name: choose an unusual one, for example `omnibiz-staging-yourword`. Branch: `main`.
3. Build command: `npm ci && npm run build`
4. Start command: `npm run start:migrated`
5. Instance type: **Free**.
6. Make the site password with your phone's password manager (16+ random characters).
7. Under **Advanced**: set the health check path to `/health`, and add every setting in the
   Staging tables of ENVIRONMENT_VARIABLES.md for your storage provider (Paystack can wait). For `PUBLIC_URL`
   enter `https://YOUR-NAME.onrender.com`, using the name from step 2.
8. Only when you are ready, press **Deploy web service**.
9. Open the service's **Settings** and set **Auto-Deploy** to **Off**, so later code changes
   do not deploy by themselves.
10. Compare the address Render shows with `PUBLIC_URL`. If they differ, correct `PUBLIC_URL`
    and deploy again. Otherwise checkout fails with "callbackUrl must be on this site".

If it does not start, the log lists which settings are wrong.

## 4. First accounts
Three rules: a seller cannot buy their own product, a moderator cannot approve their own,
and both the file **and** the product need approval. So make two accounts.

1. Open the address, enter any user name and the site password.
2. **Account**, **Create an account**, tick **I also want to sell**. Save the recovery codes.
3. Sign out. Create a second account with a different email, without the tick. Save its codes.
   This one will moderate and buy.
4. In Neon's **SQL Editor** (database `omnibiz_staging`):

       UPDATE users SET roles = array_append(roles, 'moderator')
       WHERE lower(email) = lower('MODERATOR-EMAIL') AND NOT is_demo AND NOT ('moderator' = ANY(roles));

5. Reload the page. **Moderation queue** now appears on that account's page.

## 5. Paystack test payments (optional)
Follow PAYMENTS.md, add the two secrets in Render and redeploy. For a Ghana Paystack account,
price test products in **GHS**. Without them, checkout is
unavailable and nothing can be bought, which is intended: staging has no fake payments.

## 6. Readiness checklist
- [ ] Site asks for the password; `/health` shows `"environment":"staging"`; the STAGING banner shows
- [ ] No demo sign-in button, no "test payment" button
- [ ] Seller: **Sell**, **Save draft**, upload the file, **Submit for review**; it is not for sale yet
- [ ] Moderator: in the queue, approve the **file** first, then the **product**
- [ ] Buy from the second account with a Paystack test card; the order becomes paid; Purchases shows a date one year ahead
- [ ] Download works; if you can copy the download's link, it fails after about a minute
- [ ] Refund in Paystack test mode; the download stops
- [ ] A file address without its signature does not open from the storage provider
- [ ] Delete an unsold test file; no version of it remains in the bucket
- [ ] Render logs show no secrets

Keep only made-up products and buyers in staging. There is **no virus scanning**: treat every
uploaded file as untrusted.

Sources (read 27 December 2026): https://render.com/docs/free , https://render.com/docs/web-services ,
https://render.com/docs/deploys , https://developers.cloudflare.com/r2/api/tokens/ ,
https://www.backblaze.com/docs/cloud-storage-s3-compatible-api ,
https://neon.com/docs/manage/databases , https://paystack.com/docs/v2/api/supported-currencies
