import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';
const demoMode = process.env.DEMO_MODE === 'true' || (!isProd && process.env.DEMO_MODE !== 'false');

// Hard production guard from MASTER_PROMPT §7
if (isProd && demoMode) {
  console.error('FATAL: DEMO_MODE must be false when NODE_ENV=production.');
  process.exit(1);
}

export const config = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT ?? 4000),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  databaseUrl: process.env.DATABASE_URL ?? '',
  pgliteDataDir: process.env.PGLITE_DATA_DIR
    ? path.resolve(process.env.PGLITE_DATA_DIR)
    : path.resolve(__dirname, '../../../data/pgdata'),
  dataDir: path.resolve(__dirname, '../../../data'),
  migrationsDir: path.resolve(__dirname, '../../../supabase/migrations'),
  sessionSecret: process.env.SESSION_SECRET ?? 'dev-session-secret-change-in-production-32bytes',
  qrTokenPepper: process.env.QR_TOKEN_PEPPER ?? 'dev-qr-pepper-change-in-production-32bytes',
  totpEncryptionKey:
    process.env.TOTP_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
  demoMode,
  benchCount: 10,
};
