import crypto from 'node:crypto';
import { config } from './config.js';

export function randomTokenHex(bytes = 16): string {
  return crypto.randomBytes(bytes).toString('hex'); // 16 bytes = 128 bits
}

export function sha256(value: string, pepper = ''): string {
  return crypto.createHash('sha256').update(`${pepper}:${value}`).digest('hex');
}

export function hashQrToken(rawToken: string): string {
  return sha256(rawToken, config.qrTokenPepper);
}

export function hashSessionToken(rawToken: string): string {
  return sha256(rawToken, config.sessionSecret);
}

export function generateJoinCode(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt}$${key.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const derived = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, derived);
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// RFC 6238 TOTP (pure Node crypto, no extra native deps)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const clean = input.replace(/=+$/, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotpCode(secretBase32: string, timestampMs = Date.now(), step = 30): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / step);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, code: string, window = 1): boolean {
  const now = Date.now();
  for (let delta = -window; delta <= window; delta++) {
    const candidate = computeTotpCode(secretBase32, now + delta * 30_000);
    if (timingSafeEqualHex(candidate, code)) return true;
  }
  return false;
}

export function hmacSha256Hex(payload: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyRazorpaySignature(rawBody: Buffer, signature: string, secret: string): boolean {
  const expected = hmacSha256Hex(rawBody, secret);
  return timingSafeEqualHex(expected, signature);
}

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string, appSecret: string): boolean {
  if (!signatureHeader.startsWith('sha256=')) return false;
  const provided = signatureHeader.slice(7);
  const expected = hmacSha256Hex(rawBody, appSecret);
  return timingSafeEqualHex(expected, provided);
}

function getAesKey(): Buffer {
  const raw = config.totpEncryptionKey;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

/**
 * Encrypts sensitive short secrets (e.g. TOTP secrets, active table PIN display copy) with AES-256-GCM.
 */
export function encryptSecret(plaintext: string): string {
  const key = getAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `gcm$${iv.toString('hex')}$${tag.toString('hex')}$${enc.toString('hex')}`;
}

export function decryptSecret(encoded: string | null | undefined): string | null {
  if (!encoded) return null;
  if (!encoded.startsWith('gcm$')) {
    // Legacy plaintext fallback (for pre-upgrade TOTP rows only)
    return encoded;
  }
  try {
    const parts = encoded.split('$');
    if (parts.length !== 4) return null;
    const iv = Buffer.from(parts[1]!, 'hex');
    const tag = Buffer.from(parts[2]!, 'hex');
    const data = Buffer.from(parts[3]!, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Generates a signed, time-limited HMAC token for downloading a single invoice PDF
 * (used safely by WhatsApp Cloud API media fetch or customer invoice links).
 */
export function signInvoiceDownloadToken(invoiceId: string, expiresAtEpochSec: number): string {
  return hmacSha256Hex(`invoice-pdf:${invoiceId}:${expiresAtEpochSec}`, config.invoiceLinkSecret);
}

export function verifyInvoiceDownloadToken(
  invoiceId: string,
  expiresAtEpochSec: number,
  sig: string,
): boolean {
  if (!Number.isFinite(expiresAtEpochSec) || expiresAtEpochSec * 1000 < Date.now()) {
    return false;
  }
  const expected = signInvoiceDownloadToken(invoiceId, expiresAtEpochSec);
  return timingSafeEqualHex(expected, sig);
}

export function hashPinForTable(tableId: string, pin: string): string {
  return sha256(`pin:${tableId}:${pin}`, config.sessionSecret);
}

