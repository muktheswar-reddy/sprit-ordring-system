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

const sessionSecret = process.env.SESSION_SECRET ?? 'dev-session-secret-change-in-production-32bytes';
const qrTokenPepper = process.env.QR_TOKEN_PEPPER ?? 'dev-qr-pepper-change-in-production-32bytes';
const totpEncryptionKey =
  process.env.TOTP_ENCRYPTION_KEY ??
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

if (isProd) {
  const weakDefaults = [
    ['SESSION_SECRET', sessionSecret, 'dev-session-secret-change-in-production-32bytes'],
    ['QR_TOKEN_PEPPER', qrTokenPepper, 'dev-qr-pepper-change-in-production-32bytes'],
    ['TOTP_ENCRYPTION_KEY', totpEncryptionKey, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'],
  ];
  for (const [name, value, def] of weakDefaults) {
    if (!value || value === def || value.length < 32) {
      console.error(`FATAL: ${name} must be explicitly configured with a strong secret (min 32 chars) in production.`);
      process.exit(1);
    }
  }
}

export const config = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT ?? 4000),
  businessTimezone: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  databaseUrl: process.env.DATABASE_URL ?? '',
  pgliteDataDir: process.env.PGLITE_DATA_DIR
    ? path.resolve(process.env.PGLITE_DATA_DIR)
    : path.resolve(__dirname, '../../../data/pgdata'),
  dataDir: path.resolve(__dirname, '../../../data'),
  migrationsDir: path.resolve(__dirname, '../../../supabase/migrations'),
  sessionSecret,
  qrTokenPepper,
  totpEncryptionKey,
  invoiceLinkSecret: process.env.INVOICE_LINK_SECRET ?? sessionSecret,
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
  // Official WhatsApp Business Platform Cloud API (server-side only)
  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
  whatsappBusinessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '',
  whatsappTemplateName: process.env.WHATSAPP_TEMPLATE_NAME ?? '',
  whatsappTemplateLanguage: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? 'en',
  whatsappWebhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '',
  whatsappAppSecret: process.env.WHATSAPP_APP_SECRET ?? '',
  whatsappApiVersion: process.env.WHATSAPP_API_VERSION ?? 'v21.0',
  // Standards-based Web Push VAPID keys
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: process.env.VAPID_SUBJECT ?? 'mailto:ops@globalamaravati.example',
  // Configurable OTP verification provider (optional)
  otpProviderUrl: process.env.OTP_PROVIDER_URL ?? '',
  otpProviderApiKey: process.env.OTP_PROVIDER_API_KEY ?? '',
  demoMode,
  benchCount: 10,
};

export function isWhatsAppConfigured(): boolean {
  return Boolean(
    config.whatsappAccessToken &&
      config.whatsappPhoneNumberId &&
      config.whatsappTemplateName,
  );
}

export function isWebPushConfigured(): boolean {
  return Boolean(config.vapidPublicKey && config.vapidPrivateKey);
}

export function isOtpConfigured(): boolean {
  return Boolean(config.otpProviderUrl && config.otpProviderApiKey);
}
