export type TaxMode = 'REGULAR_5' | 'COMPOSITION' | 'SPECIFIED_18';

export interface TaxConfig {
  mode: TaxMode;
  cgstBps: number; // basis points: 250 = 2.5%
  sgstBps: number; // basis points: 250 = 2.5%
  label: string;
  declaration: string | null;
}

export function getTaxConfig(mode: TaxMode): TaxConfig {
  switch (mode) {
    case 'REGULAR_5':
      return {
        mode,
        cgstBps: 250,
        sgstBps: 250,
        label: 'GST 5% (CGST 2.5% + SGST 2.5%)',
        declaration: null,
      };
    case 'COMPOSITION':
      return {
        mode,
        cgstBps: 0,
        sgstBps: 0,
        label: 'Bill of Supply (Composition)',
        declaration: 'Composition taxable person, not eligible to collect tax on supplies.',
      };
    case 'SPECIFIED_18':
      return {
        mode,
        cgstBps: 900,
        sgstBps: 900,
        label: 'GST 18% (CGST 9% + SGST 9%)',
        declaration: null,
      };
  }
}

export interface BillCalculation {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstBps: number;
  sgstBps: number;
  cgstPaise: number;
  sgstPaise: number;
  exactTotalPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

/**
 * Pure integer-paise tax and rounding calculation.
 * Never uses floating-point arithmetic for currency totals.
 * Rounds CGST and SGST independently using half-up integer rounding.
 * Rounds final payable amount to nearest rupee (100 paise) with explicit roundOffPaise line.
 */
export function calculateBill(
  subtotalPaise: number,
  taxMode: TaxMode,
  discountPaise = 0,
): BillCalculation {
  if (!Number.isInteger(subtotalPaise) || subtotalPaise < 0) {
    throw new Error('subtotalPaise must be a non-negative integer');
  }
  if (!Number.isInteger(discountPaise) || discountPaise < 0) {
    throw new Error('discountPaise must be a non-negative integer');
  }
  const safeDiscount = Math.min(discountPaise, subtotalPaise);
  const taxablePaise = subtotalPaise - safeDiscount;
  const cfg = getTaxConfig(taxMode);

  // Integer half-up: floor((taxable * bps + 5000) / 10000)
  const cgstPaise = cfg.cgstBps > 0 ? Math.floor((taxablePaise * cfg.cgstBps + 5000) / 10000) : 0;
  const sgstPaise = cfg.sgstBps > 0 ? Math.floor((taxablePaise * cfg.sgstBps + 5000) / 10000) : 0;

  const exactTotalPaise = taxablePaise + cgstPaise + sgstPaise;
  const remainder = exactTotalPaise % 100;
  const totalPaise =
    remainder >= 50 ? exactTotalPaise + (100 - remainder) : exactTotalPaise - remainder;
  const roundOffPaise = totalPaise - exactTotalPaise;

  return {
    subtotalPaise,
    discountPaise: safeDiscount,
    taxablePaise,
    cgstBps: cfg.cgstBps,
    sgstBps: cfg.sgstBps,
    cgstPaise,
    sgstPaise,
    exactTotalPaise,
    roundOffPaise,
    totalPaise,
  };
}

/**
 * Formats integer paise as Indian Rupees (e.g., 34000 -> "₹340", 85050 -> "₹850.50").
 */
export function formatINR(paise: number, opts?: { alwaysShowPaise?: boolean }): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = rupees.toLocaleString('en-IN');
  if (rem === 0 && !opts?.alwaysShowPaise) {
    return `${sign}₹${formattedRupees}`;
  }
  return `${sign}₹${formattedRupees}.${String(rem).padStart(2, '0')}`;
}

/**
 * Returns Indian financial year string (April–March) in IST, e.g. "26-27".
 */
export function getIndianFinancialYear(date: Date = new Date()): string {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(date.getTime() + istOffsetMs);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth(); // 0=Jan..3=Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}-${String(endYear).slice(-2)}`;
}

/**
 * Builds a GST-compliant consecutive invoice number (max 16 characters),
 * e.g. GA/26-27/000001 (15 chars).
 */
export function formatInvoiceNumber(prefix: string, fy: string, sequence: number): string {
  const cleanPrefix = prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 3) || 'GA';
  const seqStr = String(sequence).padStart(6, '0');
  const candidate = `${cleanPrefix}/${fy}/${seqStr}`;
  if (candidate.length > 16) {
    throw new Error(`Invoice number exceeds 16 characters: ${candidate}`);
  }
  return candidate;
}

/**
 * Neutralizes spreadsheet formula injection for CSV/Excel exports.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}
