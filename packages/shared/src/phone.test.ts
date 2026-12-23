import { describe, it, expect } from 'vitest';
import {
  normalizePhoneE164,
  maskPhoneNumber,
  sessionIndexToLetter,
  spokenTableName,
  spokenSessionSuffix,
} from './phone.js';

describe('phone normalization & masking', () => {
  it('normalizes 10-digit Indian mobile numbers to E.164', () => {
    const r = normalizePhoneE164('98765 43210');
    expect(r.valid).toBe(true);
    expect(r.e164).toBe('+919876543210');
    expect(r.masked).toBe('+91 ••••••3210');
  });

  it('accepts +91, 91, and trunk 0 prefixes for India', () => {
    expect(normalizePhoneE164('+91-98765-43210').e164).toBe('+919876543210');
    expect(normalizePhoneE164('919876543210').e164).toBe('+919876543210');
    expect(normalizePhoneE164('09876543210').e164).toBe('+919876543210');
  });

  it('rejects invalid or incomplete Indian mobile numbers', () => {
    expect(normalizePhoneE164('12345').valid).toBe(false);
    expect(normalizePhoneE164('5876543210').valid).toBe(false); // must start with 6-9
    expect(normalizePhoneE164('abcdefghij').valid).toBe(false);
    expect(normalizePhoneE164('').valid).toBe(false);
  });

  it('supports valid international E.164 numbers', () => {
    const us = normalizePhoneE164('+1 415 555 0199');
    expect(us.valid).toBe(true);
    expect(us.e164).toBe('+14155550199');
    const uk = normalizePhoneE164('00447911123456');
    expect(uk.valid).toBe(true);
    expect(uk.e164).toBe('+447911123456');
  });

  it('masks phone numbers safely', () => {
    expect(maskPhoneNumber('+919876543210')).toBe('+91 ••••••3210');
    expect(maskPhoneNumber(null)).toBe('Not provided');
  });

  it('formats session suffix letters and spoken labels', () => {
    expect(sessionIndexToLetter(0)).toBe('A');
    expect(sessionIndexToLetter(1)).toBe('B');
    expect(sessionIndexToLetter(25)).toBe('Z');
    expect(sessionIndexToLetter(26)).toBe('AA');
    expect(spokenTableName('B01')).toBe('Table 1');
    expect(spokenTableName('B10')).toBe('Table 10');
    expect(spokenSessionSuffix('B01-A')).toBe('');
    expect(spokenSessionSuffix('B01-B')).toBe(', Session B');
    expect(spokenSessionSuffix('B01-A', true)).toBe(', Session A');
  });
});
