/**
 * Structured JSON logger with automatic redaction of personal & financial secrets.
 * Never logs phone numbers, table PINs, passwords, cookies, tokens, or payment secrets.
 */

const REDACTED_KEYS = new Set([
  'phone',
  'phone_e164',
  'phonee164',
  'recipientphone',
  'recipient_phone_e164',
  'pin',
  'code',
  'joincode',
  'join_code_plain',
  'password',
  'password_hash',
  'token',
  'cookie',
  'authorization',
  'secret',
  'totpcode',
  'signature',
]);

function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redact(v);
      }
    }
    return out;
  }
  return value;
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {},
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redact(meta) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
