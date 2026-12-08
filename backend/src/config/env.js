// Centralized, validated environment configuration.
// Fails fast at startup if something required is missing/malformed.
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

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

  JWT_SECRET: z.string().min(1).default('dev-insecure-secret-change-me'),
  ACCESS_TOKEN_TTL: z.string().default('15m'), // short-lived access JWT
  REFRESH_IDLE_SECONDS: z.coerce.number().int().positive().default(30 * 60), // 30 min idle logout
  REFRESH_ABSOLUTE_SECONDS: z.coerce.number().int().positive().default(7 * 24 * 60 * 60), // 7 day hard cap
  SINGLE_SESSION: z.string().default('true').transform((v) => v !== 'false'),
  COOKIE_SECURE: z.string().default('false').transform((v) => v === 'true'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  DOC_ENCRYPTION_KEY: z.string().optional(),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_API_BASE: z.string().url().default("https://api.razorpay.com"),

  FABRIC_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  FABRIC_CHANNEL: z.string().default('mychannel'),
  FABRIC_CHAINCODE: z.string().default('fundtrace'),
  FABRIC_MSP_ID: z.string().default('Org1MSP'),
  FABRIC_PEER_ENDPOINT: z.string().default('localhost:7051'),
  FABRIC_PEER_HOST_ALIAS: z.string().default('peer0.org1.example.com'),
  FABRIC_TLS_CERT_PATH: z.string().optional(),
  FABRIC_CERT_PATH: z.string().optional(),
  FABRIC_KEY_PATH: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('[config] Invalid environment:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

export const config = {
  env: env.NODE_ENV,
  isProd: env.NODE_ENV === 'production',
  port: env.PORT,
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  db: {
    connectionString: env.DATABASE_URL || undefined,
    host: env.PGHOST,
    port: env.PGPORT,
    user: env.PGUSER,
    password: env.PGPASSWORD,
    database: env.PGDATABASE,
  },
  jwt: { secret: env.JWT_SECRET, accessTtl: env.ACCESS_TOKEN_TTL },
  session: {
    idleSeconds: env.REFRESH_IDLE_SECONDS,
    absoluteSeconds: env.REFRESH_ABSOLUTE_SECONDS,
    single: env.SINGLE_SESSION,
    cookieSecure: env.COOKIE_SECURE,
  },
  bcryptRounds: env.BCRYPT_ROUNDS,
  docEncryptionKey: env.DOC_ENCRYPTION_KEY,
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    apiBase: env.RAZORPAY_API_BASE,
  },
  fabric: {
    enabled: env.FABRIC_ENABLED,
    channel: env.FABRIC_CHANNEL,
    chaincode: env.FABRIC_CHAINCODE,
    mspId: env.FABRIC_MSP_ID,
    peerEndpoint: env.FABRIC_PEER_ENDPOINT,
    peerHostAlias: env.FABRIC_PEER_HOST_ALIAS,
    tlsCertPath: env.FABRIC_TLS_CERT_PATH,
    certPath: env.FABRIC_CERT_PATH,
    keyPath: env.FABRIC_KEY_PATH,
  },
};
