# Staging from an Android phone

A private test copy with no real money. **Nothing here has been run on these providers yet.**
Menus and free-plan terms change; stop if anything asks you to pay and you do not want to.

Plan: Neon (database), Cloudflare R2 (files), Render (server), Paystack test mode (optional).
Use Chrome with **Desktop site** turned on for the dashboards.

## 1. Database (Neon, neon.com)
1. Sign up, create a project.
2. Create a database named `omnibiz_staging`.
3. Open **Connect**, choose that database, copy the address. It must contain `sslmode=require`.

## 2. Files (Cloudflare R2, dash.cloudflare.com)
Adding R2 goes through a checkout and may ask for a payment method. It has a free monthly
allowance and bills for use above it. **Decide before you continue.**
1. Create a bucket `omnibiz-staging-files`. Leave public access **off** (no public address, no custom domain).
2. Manage API tokens: create one with **Object Read & Write**, limited to **only this bucket**.
3. Copy the Account ID, Access Key ID and Secret Access Key. No bucket CORS rules are needed.

## 3. Server (Render, render.com)
The free service sleeps after 15 minutes without visitors and takes about a minute to wake.
1. New, **Web Service**, connect GitHub, pick `omnibiz-wealth-growth`, branch `main`.
2. Build command: `npm ci && npm run build`
3. Start command: `npm run start:migrated`
4. Health check path: `/health`
5. Instance type: **Free**. Turn **auto-deploy off**, so nothing changes without you.
6. Add the settings from ENVIRONMENT_VARIABLES.md (Staging table). For `PUBLIC_URL` use the
   `https://....onrender.com` address Render shows for the service.
7. Make the site password with your phone's password manager (16+ random characters).
8. Press deploy only when you are ready. This creates a server on the internet, closed by that password.

If it does not start, the log lists exactly which settings are wrong.

## 4. First accounts
1. Open the address, enter any user name and the site password.
2. Register a seller account and a separate moderator account (a different email). Save the recovery codes.
3. In Neon's **SQL Editor** (database `omnibiz_staging`):

       UPDATE users SET roles = array_append(roles, 'moderator')
       WHERE lower(email) = lower('MODERATOR-EMAIL') AND NOT is_demo AND NOT ('moderator' = ANY(roles));

## 5. Paystack test payments (optional)
Follow PAYMENTS.md, add the two secrets in Render and redeploy. Without them, checkout is
unavailable and nothing can be bought, which is intended: staging has no fake payments.

## 6. Readiness checklist
- [ ] Site asks for the password; `/health` shows `"environment":"staging"`; the STAGING banner shows
- [ ] No demo sign-in button, no "test payment" button
- [ ] Upload a file; it cannot be bought before the moderator approves it
- [ ] Buy with a Paystack test card; the order becomes paid; Purchases shows a date one year ahead
- [ ] Download works; the copied link stops after about a minute
- [ ] Refund in Paystack test mode; the download stops
- [ ] A file address without its signature does not open from R2
- [ ] Render logs show no secrets

Keep only made-up products and buyers in staging. There is **no virus scanning**: treat every
uploaded file as untrusted.

Sources: https://render.com/docs/free , https://developers.cloudflare.com/r2/get-started/
