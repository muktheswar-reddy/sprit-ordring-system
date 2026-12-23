/**
 * Phone number normalization, validation, and privacy masking helpers.
 * Defaults to India (+91) while supporting valid international E.164 numbers.
 */

export interface NormalizedPhoneResult {
  valid: boolean;
  e164: string;
  countryCode: string;
  nationalNumber: string;
  masked: string;
  error?: string;
}

export function normalizePhoneE164(
  input: string,
  defaultCountryCode = '+91',
): NormalizedPhoneResult {
  const empty: NormalizedPhoneResult = {
    valid: false,
    e164: '',
    countryCode: defaultCountryCode,
    nationalNumber: '',
    masked: '',
  };

  if (!input || typeof input !== 'string') {
    return { ...empty, error: 'Please enter your mobile number.' };
  }

  // Strip spaces, dashes, parentheses, dots
  let cleaned = input.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) {
    return { ...empty, error: 'Please enter your mobile number.' };
  }

  // Convert leading 00 international prefix to +
  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2);
  }

  let e164 = '';
  let cc = defaultCountryCode;
  let national = '';

  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1);
    if (!/^\d{8,15}$/.test(digits)) {
      return { ...empty, error: 'Enter a valid international mobile number including country code.' };
    }
    if (digits.startsWith('91')) {
      cc = '+91';
      national = digits.slice(2);
      if (!/^[6-9]\d{9}$/.test(national)) {
        return { ...empty, error: 'Enter a valid 10-digit Indian mobile number starting with 6–9.' };
      }
      e164 = `+91${national}`;
    } else {
      // Basic ITU-T E.164 validation (first digit non-zero, 8-15 total digits)
      if (!/^[1-9]\d{7,14}$/.test(digits)) {
        return { ...empty, error: 'Enter a valid international mobile number.' };
      }
      e164 = `+${digits}`;
      cc = `+${digits.slice(0, digits.length > 10 ? digits.length - 10 : 1)}`;
      national = digits.slice(cc.length - 1);
    }
  } else {
    // No leading +
    if (!/^\d+$/.test(cleaned)) {
      return { ...empty, error: 'Mobile number must contain digits only.' };
    }
    // Strip leading trunk 0 for Indian 11-digit input
    if (defaultCountryCode === '+91' && cleaned.length === 11 && cleaned.startsWith('0')) {
      cleaned = cleaned.slice(1);
    }
    // Handle 91XXXXXXXXXX pasted without +
    if (defaultCountryCode === '+91' && cleaned.length === 12 && cleaned.startsWith('91')) {
      cleaned = cleaned.slice(2);
    }
    if (defaultCountryCode === '+91') {
      if (!/^[6-9]\d{9}$/.test(cleaned)) {
        return { ...empty, error: 'Enter a valid 10-digit Indian mobile number starting with 6–9.' };
      }
      cc = '+91';
      national = cleaned;
      e164 = `+91${national}`;
    } else {
      const ccDigits = defaultCountryCode.replace(/\D/g, '');
      const combined = `${ccDigits}${cleaned}`;
      if (!/^[1-9]\d{7,14}$/.test(combined)) {
        return { ...empty, error: 'Enter a valid mobile number.' };
      }
      cc = `+${ccDigits}`;
      national = cleaned;
      e164 = `+${combined}`;
    }
  }

  return {
    valid: true,
    e164,
    countryCode: cc,
    nationalNumber: national,
    masked: maskPhoneNumber(e164),
  };
}

/**
 * Masks an E.164 phone number so only the country prefix and last 4 digits are visible.
 * Example: "+919876543210" -> "+91 ••••••3210"
 */
export function maskPhoneNumber(e164: string | null | undefined): string {
  if (!e164) return 'Not provided';
  const cleaned = e164.trim();
  if (cleaned.length < 6) return '••••';
  if (cleaned.startsWith('+91') && cleaned.length === 13) {
    return `+91 ••••••${cleaned.slice(-4)}`;
  }
  const visibleTail = cleaned.slice(-4);
  const head = cleaned.startsWith('+') ? cleaned.slice(0, Math.min(3, cleaned.length - 4)) : '';
  const hiddenCount = Math.max(4, cleaned.length - head.length - 4);
  return `${head} ${'•'.repeat(hiddenCount)}${visibleTail}`.trim();
}

/**
 * Generates session code suffix letters A, B, C, ... Z, AA, AB...
 */
export function sessionIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  do {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return result;
}

/**
 * Converts a table code like "B01" to spoken form "Table One", "T04" to "Table Four".
 */
export function spokenTableName(tableCode: string, tableLabel?: string): string {
  const numMatch = (tableCode || tableLabel || '').match(/(\d+)/);
  if (numMatch?.[1]) {
    const n = parseInt(numMatch[1], 10);
    if (Number.isFinite(n)) return `Table ${n}`;
  }
  return tableLabel || tableCode || 'Table';
}

/**
 * Converts a session code like "B01-B" to spoken phrase "Session B" (omits for Session A unless requested).
 */
export function spokenSessionSuffix(sessionCode: string | null | undefined, includeSessionA = false): string {
  if (!sessionCode) return '';
  const parts = sessionCode.split('-');
  const suffix = parts.length > 1 ? parts[parts.length - 1] : '';
  if (!suffix) return '';
  if (suffix === 'A' && !includeSessionA) return '';
  return `, Session ${suffix}`;
}
