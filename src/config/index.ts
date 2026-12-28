import { randomBytes } from 'crypto';
import dotenv from 'dotenv';
import { CommissionConfig } from '../types';
import { deploymentProblems, environmentName } from './environment';

dotenv.config();

function requireEnv(key: string, fallback?: string): string {
  const v = process.env[key] ?? fallback;
  if (v === undefined || v === '') {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return v;
}

function optionalEnv(key: string, fallback = ''): string {
  return process.env[key] ?? fallback;
}

function intEnv(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`Invalid integer for ${key}`);
  return n;
}

function boolEnv(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  return v === 'true' || v === '1';
}

// Unset NODE_ENV counts as production, so unsafe defaults are never on by accident.
const environment = environmentName(process.env.NODE_ENV);
const isLocal = environment === 'development' || environment === 'test';
if (environment === 'staging') {
  const problems = deploymentProblems(process.env, 'staging');
  if (problems.length) throw new Error(`Staging cannot start:\n- ${problems.join('\n- ')}`);
}

const weak = (v: string) => v.length < 32 || v.startsWith('change-me');

/** A secret for signing local links. Placeholders are never used: a random one replaces them. */
function privateSecret(key: string): string {
  const v = optionalEnv(key);
  return weak(v) ? randomBytes(32).toString('hex') : v;
}

function mainAppSecret(): string {
  if (isLocal) return optionalEnv('JWT_SECRET', 'dev-only-secret-change-in-production');
  const v = requireEnv('JWT_SECRET');
  if (weak(v)) throw new Error('JWT_SECRET must be a random value of at least 32 characters');
  return v;
}

/** How long buyers may download. It can be lengthened, never made shorter than a year. */
function accessDays(): number {
  const days = intEnv('DOWNLOAD_ACCESS_DAYS', 365);
  if (days < 365 || days > 3650) throw new Error('DOWNLOAD_ACCESS_DAYS must be between 365 and 3650');
  return days;
}

export const config = {
  allowMockPayments: isLocal && boolEnv('ALLOW_MOCK_PAYMENTS', false),
  isLocal,
  corsOrigins: optionalEnv('CORS_ORIGINS').split(',').filter(Boolean),
  trustProxy: intEnv('TRUST_PROXY', 0),
  session: {
    maxHours: intEnv('SESSION_MAX_HOURS', 168),
    idleHours: intEnv('SESSION_IDLE_HOURS', 24),
    attemptsPerWindow: intEnv('AUTH_ATTEMPTS_PER_15_MIN', 10),
  },

  env: environment as string,
  publicUrl: optionalEnv('PUBLIC_URL').replace(/\/$/, ''),
  stagingPassword: environment === 'staging' ? optionalEnv('STAGING_ACCESS_PASSWORD') : '',
  port: intEnv('PORT', 3100),
  logLevel: optionalEnv('LOG_LEVEL', 'info'),

  database: {
    // The built-in address is for development only.
    url: isLocal
      ? optionalEnv('DATABASE_URL', 'postgresql://omnibiz:omnibiz_secret@localhost:5432/omnibiz_wealth_growth')
      : requireEnv('DATABASE_URL'),
    poolMin: intEnv('DB_POOL_MIN', 2),
    poolMax: intEnv('DB_POOL_MAX', 10),
  },

  jwt: {
    enabled: boolEnv('EXTERNAL_JWT', false),
    // Only needed when tokens from the main app are accepted.
    secret: boolEnv('EXTERNAL_JWT', false) ? mainAppSecret() : '',
    issuer: optionalEnv('JWT_ISSUER', 'omnibiz'),
    audience: optionalEnv('JWT_AUDIENCE', 'omnibiz-wealth-growth'),
  },

  commission: {
    platformCommissionBps: intEnv('PLATFORM_COMMISSION_BPS', 1200), // 12%
    defaultCurrency: optionalEnv('DEFAULT_CURRENCY', 'USD'),
    supportedCurrencies: optionalEnv('SUPPORTED_CURRENCIES', 'USD,GHS,NGN,KES,ZAR,EUR,GBP').split(','),
    minPriceByCurrency: {
      USD: intEnv('MIN_PRICE_USD', 100),
      GHS: intEnv('MIN_PRICE_GHS', 500),
      NGN: intEnv('MIN_PRICE_NGN', 50000),
      KES: intEnv('MIN_PRICE_KES', 10000),
      ZAR: intEnv('MIN_PRICE_ZAR', 1000),
      EUR: intEnv('MIN_PRICE_EUR', 100),
      GBP: intEnv('MIN_PRICE_GBP', 100),
    } as Record<string, number>,
    processingFeeBpsByProvider: {
      paystack: 150, // illustrative; real fees come from provider
      flutterwave: 140,
      stripe: 290,
      mock: 0,
    } as Record<string, number>,
  } satisfies CommissionConfig & { defaultCurrency: string; supportedCurrencies: string[] },

  payments: {
    paystack: {
      secretKey: optionalEnv('PAYSTACK_SECRET_KEY'),
      publicKey: optionalEnv('PAYSTACK_PUBLIC_KEY'),
      webhookSecret: optionalEnv('PAYSTACK_WEBHOOK_SECRET'),
    },
    flutterwave: {
      secretKey: optionalEnv('FLUTTERWAVE_SECRET_KEY'),
      publicKey: optionalEnv('FLUTTERWAVE_PUBLIC_KEY'),
      webhookSecret: optionalEnv('FLUTTERWAVE_WEBHOOK_SECRET'),
      secretHash: optionalEnv('FLUTTERWAVE_SECRET_HASH'),
    },
    stripe: {
      secretKey: optionalEnv('STRIPE_SECRET_KEY'),
      webhookSecret: optionalEnv('STRIPE_WEBHOOK_SECRET'),
      publishableKey: optionalEnv('STRIPE_PUBLISHABLE_KEY'),
    },
  },

  storage: {
    provider: optionalEnv('STORAGE_PROVIDER', 'local'),
    localDir: optionalEnv('LOCAL_STORAGE_DIR', '.storage'),
    signedUrlTtlSeconds: intEnv('SIGNED_URL_TTL_SECONDS', 60),
    r2: {
      accountId: optionalEnv('R2_ACCOUNT_ID'),
      accessKeyId: optionalEnv('R2_ACCESS_KEY_ID'),
      secretAccessKey: optionalEnv('R2_SECRET_ACCESS_KEY'),
      bucket: optionalEnv('R2_BUCKET'),
    },
    b2: {
      endpoint: optionalEnv('B2_ENDPOINT'),
      region: optionalEnv('B2_REGION'),
      bucket: optionalEnv('B2_BUCKET'),
      keyId: optionalEnv('B2_KEY_ID'),
      applicationKey: optionalEnv('B2_APPLICATION_KEY'),
    },
  },

  uploads: {
    maxBytes: intEnv('MAX_UPLOAD_MB', 25) * 1024 * 1024,
    allowedTypes: optionalEnv('ALLOWED_UPLOAD_TYPES', 'pdf,epub,docx,xlsx,zip,png,jpg').split(',').map((t) => t.trim()),
    maxPending: intEnv('MAX_PENDING_UPLOADS', 20),
  },

  download: {
    tokenSecret: privateSecret('DOWNLOAD_TOKEN_SECRET'),
    tokenTtlSeconds: intEnv('DOWNLOAD_TOKEN_TTL_SECONDS', 3600),
    accessDays: accessDays(),
    defaultLimit: intEnv('DEFAULT_DOWNLOAD_LIMIT', 5),
  },

  ai: {
    provider: optionalEnv('AI_PROVIDER', 'mock'),
    openaiKey: optionalEnv('OPENAI_API_KEY'),
    anthropicKey: optionalEnv('ANTHROPIC_API_KEY'),
    timeoutMs: intEnv('AI_TIMEOUT_MS', 15000),
    dailyBudgetCents: intEnv('AI_DAILY_BUDGET_CENTS', 5000),
  },

  rateLimit: {
    windowMs: intEnv('RATE_LIMIT_WINDOW_MS', 60000),
    max: intEnv('RATE_LIMIT_MAX', 100),
  },

  features: {
    referrals: boolEnv('ENABLE_REFERRALS', true),
    affiliates: boolEnv('ENABLE_AFFILIATES', true),
    aiAssist: boolEnv('ENABLE_AI_ASSIST', true),
    watermarking: boolEnv('ENABLE_WATERMARKING', false),
  },

  mainApp: {
    authUrl: optionalEnv('MAIN_APP_AUTH_URL'),
    notificationUrl: optionalEnv('MAIN_APP_NOTIFICATION_URL'),
    analyticsUrl: optionalEnv('MAIN_APP_ANALYTICS_URL'),
    kycUrl: optionalEnv('MAIN_APP_KYC_URL'),
  },
};

export type AppConfig = typeof config;
