// Centralized, validated environment configuration.
// Fails fast at startup if something required is missing/malformed.
import dotenv from 'dotenv';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

dotenv.config();

const INSECURE_JWT_DEFAULT = 'dev-insecure-secret-change-me';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.string().optional(),
  PGHOST: z.string().default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGUSER: z.string().default('fundtrace'),
  PGPASSWORD: z.string().default(''),
  PGDATABASE: z.string().default('fundtrace'),

  JWT_SECRET: z.string().min(1).default(INSECURE_JWT_DEFAULT),
  ACCESS_TOKEN_TTL: z.string().default('15m'), // short-lived access JWT
  REFRESH_IDLE_SECONDS: z.coerce.number().int().positive().default(30 * 60), // 30 min idle logout
  REFRESH_ABSOLUTE_SECONDS: z.coerce.number().int().positive().default(7 * 24 * 60 * 60), // 7 day hard cap
  SINGLE_SESSION: z.string().default('true').transform((v) => v !== 'false'),
  COOKIE_SECURE: z.string().default('false').transform((v) => v === 'true'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  DOC_ENCRYPTION_KEY: z.union([z.literal(''), z.string().regex(/^[0-9a-f]{64}$/i, 'must be 64 hex chars (32 bytes)')]).optional(),
  RECEIPT_SIGNING_KEY: z.string().optional(), // base64 of an Ed25519 PKCS#8 PEM
  DOCS_DRIVER: z.enum(['local', 's3']).default('local'),
  DOCS_LOCAL_DIR: z.string().default('private_storage'),
  DOCS_S3_BUCKET: z.string().optional(),
  DOCS_MAX_MB: z.coerce.number().positive().max(25).default(10),
  DOCS_MAX_PER_CAMPAIGN: z.coerce.number().int().min(1).max(50).default(10),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_API_BASE: z.string().url().default("https://api.razorpay.com"),

  FABRIC_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  FABRIC_CHANNEL: z.string().regex(/^[a-z][a-z0-9.-]{0,48}$/).default('fundtrace'),
  FABRIC_CHAINCODE: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default('fundtrace'),
  // One client identity per organization: <dir>/<platform|verification|auditor>/{cert.pem,key.pem,tlsca.crt}
  // (written by fabric/scripts/ft-export-identities.sh). Relative paths resolve from backend/.
  FABRIC_IDENTITY_DIR: z.string().default('.fabric'),
  FABRIC_PLATFORM_PEER: z.string().default('localhost:7051'),
  FABRIC_VERIFICATION_PEER: z.string().default('localhost:8051'),
  FABRIC_AUDITOR_PEER: z.string().default('localhost:9051'),
  // How often the Auditor org anchors the audit-log head on Fabric (0 disables the timer).
  // Phase 6: retry pending/failed ledger writes (with per-record exponential backoff). 0 disables.
  CHAIN_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(60).default(2),
  AUDIT_ANCHOR_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
  // Audit streams (genesis hashes) an operator has documented as legitimately retired, e.g. after a
  // database reset. Comma-separated. Any other old stream on the ledger fails audit verification.
  // Deployment scope written into each audit anchor (default: the database name). Set it explicitly in
  // production so a renamed/restored database keeps its scope.
  AUDIT_ANCHOR_SCOPE: z.string().max(200).default(''),
  AUDIT_ANCHOR_RETIRED_STREAMS: z.string().default('')
    .transform((v) => v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
    .refine((a) => a.every((s) => /^[0-9a-f]{64}$/.test(s)), 'each retired stream must be a 64-hex genesis hash'),

  // ---- Security hardening (Phase 3.5) ----
  MFA_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'must be 64 hex chars (32 bytes)').optional(),          // AES-256-GCM key for TOTP secrets
  LOGIN_LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  REAUTH_WINDOW_SECONDS: z.coerce.number().int().min(60).max(3600).default(5 * 60),
  TURNSTILE_SECRET_KEY: z.string().optional(),       // Cloudflare Turnstile (bot protection)
  ALERT_WEBHOOK_URL: z.string().url().optional(),    // Slack/Discord-compatible incoming webhook
  DONATION_MAX_RUPEES: z.coerce.number().int().positive().default(500000),
  DONATION_REVIEW_RUPEES: z.coerce.number().int().positive().default(100000),
  DONATION_VELOCITY_PER_HOUR: z.coerce.number().int().positive().default(10),
  FORCE_HTTPS: z.string().optional(),
  // How many reverse proxies sit in front of Node (X-Forwarded-For hops to trust). Default: 1 in
  // production (the TLS terminator), 0 elsewhere — so a client talking to Node directly cannot pick
  // its own IP to dodge per-IP rate limits / lockout or poison audit-log IPs.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
  DEV_ALLOW_LAN: z.string().default('false').transform((v) => v === 'true'), // phones on your hotspot (dev only)
  SERVE_FRONTEND: z.string().default('false').transform((v) => v === 'true'),

  // ---- Passkeys (WebAuthn) ----
  // RP ID = the site's domain (no scheme/port). Browsers refuse IP addresses, so LAN-IP dev cannot use passkeys.
  WEBAUTHN_RP_ID: z.string().regex(/^[a-z0-9.-]+$/).default('localhost'),
  WEBAUTHN_RP_NAME: z.string().max(60).default('FundTrace'),
  WEBAUTHN_ORIGINS: z.string().optional(), // comma-separated; defaults to CORS_ORIGINS

  // ---- Email (verification links) ----
  // Any SMTP server works, e.g. free: Gmail (smtp.gmail.com:465 + an App Password) or Brevo (smtp-relay.brevo.com:587).
  // Without SMTP_HOST in development, emails are written to the backend log instead of being sent.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('FundTrace <no-reply@fundtrace.local>'),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'), // where verification links point

  // ---- Google sign-in (Firebase Authentication) ----
  FIREBASE_PROJECT_ID: z.union([z.literal(''), z.string().regex(/^[a-z0-9-]{4,40}$/)]).optional(),

  // ---- Media (campaign images) ----
  MEDIA_DRIVER: z.enum(['local', 's3']).default('local'),
  MEDIA_LOCAL_DIR: z.string().default('uploads'),
  MEDIA_PUBLIC_BASE_URL: z.string().default('/media'), // CDN origin in production, e.g. https://media.example.org
  MEDIA_MAX_MB: z.coerce.number().positive().max(25).default(8),
  MEDIA_MAX_PER_CAMPAIGN: z.coerce.number().int().min(1).max(20).default(6),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),            // "auto" for Cloudflare R2
  S3_ENDPOINT: z.string().url().optional(),            // R2: https://<account>.r2.cloudflarestorage.com
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
});

const INSECURE_JWT = INSECURE_JWT_DEFAULT;

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('[config] Invalid environment:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

// Production refuses to boot with unsafe settings (fail closed, not open).
if (env.NODE_ENV === 'production') {
  const problems = [];
  if (env.JWT_SECRET === INSECURE_JWT || env.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be a random value of at least 32 chars');
  if (!env.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true (HTTPS-only cookies)');
  if (!env.MFA_ENCRYPTION_KEY) problems.push('MFA_ENCRYPTION_KEY is required');
  if (!env.RECEIPT_SIGNING_KEY) problems.push('RECEIPT_SIGNING_KEY is required (Ed25519, base64 PEM)');
  if (!env.DOC_ENCRYPTION_KEY) problems.push('DOC_ENCRYPTION_KEY is required');
  if (env.DOC_ENCRYPTION_KEY && env.DOC_ENCRYPTION_KEY === env.MFA_ENCRYPTION_KEY) problems.push('DOC_ENCRYPTION_KEY must differ from MFA_ENCRYPTION_KEY');
  if (env.DOCS_DRIVER !== 's3' || !env.DOCS_S3_BUCKET) problems.push('DOCS_DRIVER=s3 with a private DOCS_S3_BUCKET is required');
  if (env.DOCS_S3_BUCKET && env.DOCS_S3_BUCKET === env.S3_BUCKET) problems.push('DOCS_S3_BUCKET must be a different (private) bucket from the public media bucket');
  if (!env.TURNSTILE_SECRET_KEY) problems.push('TURNSTILE_SECRET_KEY is required (bot protection)');
  if (env.DEV_ALLOW_LAN) problems.push('DEV_ALLOW_LAN must be false in production');
  if (env.CORS_ORIGINS.includes('localhost')) problems.push('CORS_ORIGINS must not include localhost');
  if (env.MEDIA_DRIVER !== 's3') problems.push('MEDIA_DRIVER must be s3 (durable object storage behind a CDN)');
  if (env.MEDIA_DRIVER === 's3' && !(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY)) problems.push('S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY are required');
  if (!env.MEDIA_PUBLIC_BASE_URL.startsWith('https://')) problems.push('MEDIA_PUBLIC_BASE_URL must be an https CDN origin');
  if (env.TURNSTILE_SECRET_KEY?.startsWith('1x0000')) problems.push('TURNSTILE_SECRET_KEY is a Cloudflare TEST key');
  if (env.WEBAUTHN_RP_ID === 'localhost') problems.push('WEBAUTHN_RP_ID must be the production domain');
  if (!env.SMTP_HOST) problems.push('SMTP_HOST is required (verification emails must really be sent)');
  if (!env.APP_BASE_URL.startsWith('https://')) problems.push('APP_BASE_URL must be https'); 
  if (problems.length) {
    console.error(`[config] Refusing to start in production:\n - ${problems.join('\n - ')}`);
    process.exit(1);
  }
}

export const config = {
  env: env.NODE_ENV,
  isProd: env.NODE_ENV === 'production',
  port: env.PORT,
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  devAllowLan: env.DEV_ALLOW_LAN && env.NODE_ENV !== 'production',
  db: {
    connectionString: env.DATABASE_URL || undefined,
    host: env.PGHOST,
    port: env.PGPORT,
    user: env.PGUSER,
    password: env.PGPASSWORD,
    database: env.PGDATABASE,
  },
  jwt: { secret: env.JWT_SECRET, accessTtl: env.ACCESS_TOKEN_TTL, issuer: 'fundtrace-api', audience: 'fundtrace-web' },
  session: {
    idleSeconds: env.REFRESH_IDLE_SECONDS,
    absoluteSeconds: env.REFRESH_ABSOLUTE_SECONDS,
    single: env.SINGLE_SESSION,
    cookieSecure: env.COOKIE_SECURE,
  },
  bcryptRounds: env.BCRYPT_ROUNDS,
  docEncryptionKey: env.DOC_ENCRYPTION_KEY || undefined,
  signing: { privateKeyB64: env.RECEIPT_SIGNING_KEY || undefined },
  docs: {
    driver: env.DOCS_DRIVER,
    localDir: env.DOCS_LOCAL_DIR,
    bucket: env.DOCS_S3_BUCKET,
    maxBytes: Math.round(env.DOCS_MAX_MB * 1024 * 1024),
    maxPerCampaign: env.DOCS_MAX_PER_CAMPAIGN,
  },
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    apiBase: env.RAZORPAY_API_BASE,
  },
  security: {
    mfaKey: env.MFA_ENCRYPTION_KEY,
    lockoutThreshold: env.LOGIN_LOCKOUT_THRESHOLD,
    lockoutMinutes: env.LOGIN_LOCKOUT_MINUTES,
    reauthWindowSeconds: env.REAUTH_WINDOW_SECONDS,
    turnstileSecret: env.TURNSTILE_SECRET_KEY,
    alertWebhookUrl: env.ALERT_WEBHOOK_URL,
    forceHttps: env.FORCE_HTTPS ? env.FORCE_HTTPS === 'true' : env.NODE_ENV === 'production',
    trustProxyHops: env.TRUST_PROXY_HOPS ?? (env.NODE_ENV === 'production' ? 1 : 0),
    serveFrontend: env.SERVE_FRONTEND,
  },
  google: { projectId: env.FIREBASE_PROJECT_ID || undefined },
  webauthn: {
    rpId: env.WEBAUTHN_RP_ID,
    rpName: env.WEBAUTHN_RP_NAME,
    origins: (env.WEBAUTHN_ORIGINS || env.CORS_ORIGINS).split(',').map((s) => s.trim()).filter(Boolean),
  },
  email: {
    smtp: env.SMTP_HOST ? { host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_PORT === 465, auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined } : null,
    from: env.EMAIL_FROM,
    appBaseUrl: env.APP_BASE_URL.replace(/\/+$/, ''),
  },
  media: {
    driver: env.MEDIA_DRIVER,
    localDir: env.MEDIA_LOCAL_DIR,
    publicBaseUrl: env.MEDIA_PUBLIC_BASE_URL.replace(/\/+$/, ''),
    maxBytes: Math.round(env.MEDIA_MAX_MB * 1024 * 1024),
    maxPerCampaign: env.MEDIA_MAX_PER_CAMPAIGN,
    s3: {
      bucket: env.S3_BUCKET,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  },
  fraud: {
    maxPaise: env.DONATION_MAX_RUPEES * 100,
    reviewPaise: env.DONATION_REVIEW_RUPEES * 100,
    velocityPerHour: env.DONATION_VELOCITY_PER_HOUR,
  },
  fabric: {
    enabled: env.FABRIC_ENABLED,
    channel: env.FABRIC_CHANNEL,
    chaincode: env.FABRIC_CHAINCODE,
    auditAnchorIntervalMinutes: env.AUDIT_ANCHOR_INTERVAL_MINUTES,
    chainSyncIntervalMinutes: env.CHAIN_SYNC_INTERVAL_MINUTES,
    retiredAuditStreams: env.AUDIT_ANCHOR_RETIRED_STREAMS,
    auditAnchorScope: env.AUDIT_ANCHOR_SCOPE,
    identityDir: resolve(fileURLToPath(new URL('../..', import.meta.url)), env.FABRIC_IDENTITY_DIR),
    // Role-bound organizations (Phase 5). Each signs only the transactions its org is authorized for.
    orgs: {
      platform: { mspId: 'PlatformMSP', peerEndpoint: env.FABRIC_PLATFORM_PEER, peerHostAlias: 'peer0.platform.fundtrace.net' },
      verification: { mspId: 'VerificationMSP', peerEndpoint: env.FABRIC_VERIFICATION_PEER, peerHostAlias: 'peer0.verification.fundtrace.net' },
      auditor: { mspId: 'AuditorMSP', peerEndpoint: env.FABRIC_AUDITOR_PEER, peerHostAlias: 'peer0.auditor.fundtrace.net' },
    },
  },
};

// Private-network dev server origins (npm run dev:lan) — e.g. https://192.168.137.1:5173 on a laptop hotspot.
const LAN_ORIGIN = /^https?:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):5173$/;

/** Single source of truth for CORS and the CSRF same-origin check. */
export function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (config.corsOrigins.includes(origin)) return true;
  return config.devAllowLan && LAN_ORIGIN.test(origin);
}
