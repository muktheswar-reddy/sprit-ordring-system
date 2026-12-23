import { describe, it, expect } from 'vitest';
import {
  calculateBill,
  formatINR,
  formatInvoiceNumber,
  getIndianFinancialYear,
  sanitizeSpreadsheetCell,
} from './money.js';

describe('calculateBill (integer paise)', () => {
  it('calculates REGULAR_5 with split CGST 2.5% + SGST 2.5% and exact total', () => {
    const bill = calculateBill(81000, 'REGULAR_5'); // ₹810.00
    expect(bill.cgstPaise).toBe(2025); // ₹20.25
    expect(bill.sgstPaise).toBe(2025); // ₹20.25
    expect(bill.exactTotalPaise).toBe(85050); // ₹850.50
    expect(bill.roundOffPaise).toBe(50); // +₹0.50 round half up
    expect(bill.totalPaise).toBe(85100); // ₹851.00
  });

  it('rounds down when remainder < 50 paise', () => {
    const bill = calculateBill(10000, 'REGULAR_5'); // ₹100
    expect(bill.cgstPaise).toBe(250);
    expect(bill.sgstPaise).toBe(250);
    expect(bill.totalPaise).toBe(10500);
    expect(bill.roundOffPaise).toBe(0);

    const odd = calculateBill(10100, 'REGULAR_5'); // ₹101 -> CGST 2.53 + SGST 2.53 = 106.06 -> 106
    expect(odd.cgstPaise).toBe(253);
    expect(odd.sgstPaise).toBe(253);
    expect(odd.exactTotalPaise).toBe(10606);
    expect(odd.roundOffPaise).toBe(-6);
    expect(odd.totalPaise).toBe(10600);
  });

  it('calculates COMPOSITION with zero tax lines', () => {
    const bill = calculateBill(55000, 'COMPOSITION');
    expect(bill.cgstPaise).toBe(0);
    expect(bill.sgstPaise).toBe(0);
    expect(bill.totalPaise).toBe(55000);
    expect(bill.roundOffPaise).toBe(0);
  });

  it('calculates SPECIFIED_18 with split CGST 9% + SGST 9%', () => {
    const bill = calculateBill(100000, 'SPECIFIED_18');
    expect(bill.cgstPaise).toBe(9000);
    expect(bill.sgstPaise).toBe(9000);
    expect(bill.totalPaise).toBe(118000);
  });

  it('applies discount before tax and caps discount at subtotal', () => {
    const bill = calculateBill(50000, 'REGULAR_5', 10000);
    expect(bill.taxablePaise).toBe(40000);
    expect(bill.cgstPaise).toBe(1000);
    expect(bill.sgstPaise).toBe(1000);
    expect(bill.totalPaise).toBe(42000);

    const capped = calculateBill(10000, 'REGULAR_5', 50000);
    expect(capped.taxablePaise).toBe(0);
    expect(capped.totalPaise).toBe(0);
  });

  it('rejects negative or non-integer amounts', () => {
    expect(() => calculateBill(-100, 'REGULAR_5')).toThrow();
    expect(() => calculateBill(100.5, 'REGULAR_5')).toThrow();
  });
});

describe('formatINR & invoice numbering', () => {
  it('formats Indian rupees correctly', () => {
    expect(formatINR(34000)).toBe('₹340');
    expect(formatINR(85050)).toBe('₹850.50');
    expect(formatINR(12500000)).toBe('₹1,25,000');
    expect(formatINR(-50, { alwaysShowPaise: true })).toBe('-₹0.50');
  });

  it('computes Indian financial year and 15-char invoice numbers', () => {
    expect(getIndianFinancialYear(new Date('2026-12-23T00:00:00Z'))).toBe('26-27');
    expect(getIndianFinancialYear(new Date('2027-03-31T10:00:00Z'))).toBe('26-27');
    expect(getIndianFinancialYear(new Date('2027-04-01T10:00:00Z'))).toBe('27-28');
    const inv = formatInvoiceNumber('GA', '26-27', 123);
    expect(inv).toBe('GA/26-27/000123');
    expect(inv.length).toBeLessThanOrEqual(16);
  });

  it('neutralizes spreadsheet formula injection', () => {
    expect(sanitizeSpreadsheetCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('-100')).toBe("'-100");
    expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeSpreadsheetCell('Normal text')).toBe('Normal text');
  });
});
