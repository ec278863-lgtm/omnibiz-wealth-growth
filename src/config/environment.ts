/** The four places the app can run, and what staging and production must have before starting. */
export const ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** An unset value means production, and a misspelt one stops the app. Neither means development. */
export function environmentName(value: string | undefined): Environment {
  if (!value) return 'production';
  if (!(ENVIRONMENTS as readonly string[]).includes(value)) {
    throw new Error(`NODE_ENV must be one of: ${ENVIRONMENTS.join(', ')}`);
  }
  return value as Environment;
}

const https = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.origin === v.replace(/\/$/, '');
  } catch { return false; }
};

/** Lists what is wrong, by variable name only. Values are never repeated. */
export function deploymentProblems(env: NodeJS.ProcessEnv, name: 'staging' | 'production'): string[] {
  const bad: string[] = [];
  const need = (ok: boolean, message: string) => { if (!ok) bad.push(message); };
  const staging = name === 'staging';

  let db: URL | undefined;
  try { db = new URL(env.DATABASE_URL ?? ''); } catch { /* reported below */ }
  need(Boolean(db) && db!.password !== 'omnibiz_secret', 'DATABASE_URL must be set, with its own password');
  need(['require', 'verify-full'].includes(db?.searchParams.get('sslmode') ?? ''), 'DATABASE_URL must end with sslmode=require');
  need(https(env.PUBLIC_URL ?? ''), 'PUBLIC_URL must be this site\'s https address, without a path');
  need(Number(env.TRUST_PROXY) >= 1, 'TRUST_PROXY must be 1 or more behind a host\'s proxy');
  need(env.STORAGE_PROVIDER === 'r2', 'STORAGE_PROVIDER must be r2');
  for (const key of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) need(Boolean(env[key]), `${key} is missing`);
  need(!['true', '1'].includes(env.ALLOW_MOCK_PAYMENTS ?? ''), 'ALLOW_MOCK_PAYMENTS must be off');
  need((env.CORS_ORIGINS ?? '').split(',').filter(Boolean).every(https), 'CORS_ORIGINS may only list https addresses');
  need(!env.PAYSTACK_SECRET_KEY || env.PAYSTACK_SECRET_KEY.startsWith('sk_test_'), 'PAYSTACK_SECRET_KEY must be a test key');
  need(!env.PAYSTACK_WEBHOOK_SECRET || env.PAYSTACK_WEBHOOK_SECRET.startsWith('whsec_'), 'PAYSTACK_WEBHOOK_SECRET must start with whsec_');

  // The names keep the two sets of data apart. The provider's own permissions must do the same.
  const marked = (v: string | undefined) => /staging/i.test(v ?? '');
  need(marked(db?.pathname) === staging, `The database name must ${staging ? '' : 'not '}contain "staging"`);
  need(marked(env.R2_BUCKET) === staging, `R2_BUCKET must ${staging ? '' : 'not '}contain "staging"`);
  if (staging) {
    const password = env.STAGING_ACCESS_PASSWORD ?? '';
    need(password.length >= 16 && !password.startsWith('change-me'), 'STAGING_ACCESS_PASSWORD must be at least 16 characters');
  }
  return bad;
}
