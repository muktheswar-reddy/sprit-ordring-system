import crypto from 'node:crypto';
import { getTaxConfig, maskPhoneNumber, sessionIndexToLetter, type TaxMode } from '@ga/shared';
import type { DbClient } from './db.js';
import { query } from './db.js';
import { decryptSecret, encryptSecret, hashPinForTable } from './crypto.js';
import type { InvoicePdfInput } from './pdf.js';

/**
 * Picks the next unused session suffix letter for a physical table among active sessions
 * (e.g., B01-A, B01-B, B01-C...). Falls back to next available letter across active sessions.
 */
export async function allocateSessionCode(
  tableId: string,
  tableCode: string,
  tx: DbClient,
): Promise<{ sessionCode: string; sessionLabel: string }> {
  const existing = await tx.query<{ session_code: string | null }>(
    `SELECT session_code FROM table_sessions
     WHERE table_id = $1 AND state IN ('PENDING', 'OPEN', 'BILL_REQUESTED')`,
    [tableId],
  );
  const used = new Set(existing.rows.map((r) => r.session_code).filter(Boolean));
  for (let i = 0; i < 100; i++) {
    const letter = sessionIndexToLetter(i);
    const candidate = `${tableCode}-${letter}`;
    if (!used.has(candidate)) {
      return { sessionCode: candidate, sessionLabel: `Session ${letter}` };
    }
  }
  const fallback = `${tableCode}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
  return { sessionCode: fallback, sessionLabel: `Session ${fallback}` };
}

/**
 * Generates a cryptographically secure 4-digit PIN unique among all active sessions on the same table.
 * Returns both the peppered hash (for verification) and AES-256-GCM encrypted display copy.
 */
export async function generateUniqueTablePin(
  tableId: string,
  tx: DbClient,
): Promise<{ pin: string; hash: string; encrypted: string }> {
  const active = await tx.query<{ join_code_hash: string }>(
    `SELECT join_code_hash FROM table_sessions
     WHERE table_id = $1 AND state IN ('PENDING', 'OPEN', 'BILL_REQUESTED')`,
    [tableId],
  );
  const existingHashes = new Set(active.rows.map((r) => r.join_code_hash));

  for (let attempt = 0; attempt < 50; attempt++) {
    const pin = String(crypto.randomInt(1000, 10000));
    const hash = hashPinForTable(tableId, pin);
    if (!existingHashes.has(hash)) {
      return { pin, hash, encrypted: encryptSecret(pin) };
    }
  }
  throw new Error('Could not generate a unique active PIN for this table.');
}

/**
 * Decrypts the active session PIN for authorized participants or staff only.
 * Never call this for public or unauthenticated responses.
 */
export function revealSessionPin(
  joinCodeEnc: string | null | undefined,
  legacyPlain: string | null | undefined,
): string | null {
  if (joinCodeEnc) return decryptSecret(joinCodeEnc);
  return legacyPlain ?? null;
}

/**
 * Loads an immutable invoice PDF snapshot purely from persisted invoice + order_item snapshots.
 * Never reads live menu prices.
 */
export async function loadInvoicePdfSnapshot(invoiceId: string): Promise<InvoicePdfInput | null> {
  const invRes = await query<{
    id: string;
    session_id: string;
    invoice_number: string;
    legal_name: string;
    address: string;
    gstin: string;
    fssai_number: string;
    table_label: string;
    session_code: string | null;
    tax_mode_snapshot: TaxMode;
    cgst_bps: number;
    sgst_bps: number;
    subtotal_paise: number;
    discount_paise: number;
    cgst_paise: number;
    sgst_paise: number;
    round_off_paise: number;
    total_paise: number;
    status: string;
    paid_method: string | null;
    issued_at: string;
    paid_at: string | null;
    recipient_phone_e164: string | null;
  }>('SELECT * FROM invoices WHERE id = $1', [invoiceId]);

  const inv = invRes.rows[0];
  if (!inv) return null;

  const restRes = await query<{ brand_name: string; phone: string }>(
    'SELECT brand_name, phone FROM restaurants LIMIT 1',
  );
  const rest = restRes.rows[0];

  const itemsRes = await query<{
    round_number: number;
    item_name_snapshot: string;
    variant_snapshot: string | null;
    qty: number;
    unit_price_paise: number;
    line_total_paise: number;
  }>(
    `SELECT o.round_number, oi.item_name_snapshot, oi.variant_snapshot,
            oi.qty, oi.unit_price_paise, oi.line_total_paise
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.session_id = $1
       AND o.state IN ('APPROVED', 'PREPARING', 'READY', 'SERVED')
       AND oi.station_state != 'CANCELLED'
     ORDER BY o.round_number ASC, oi.created_at ASC`,
    [inv.session_id],
  );

  const taxCfg = getTaxConfig(inv.tax_mode_snapshot);
  return {
    brandName: rest?.brand_name ?? 'Global Amaravati',
    legalName: inv.legal_name,
    address: inv.address,
    phone: rest?.phone ?? '',
    gstin: inv.gstin,
    fssaiNumber: inv.fssai_number,
    invoiceNumber: inv.invoice_number,
    tableLabel: inv.table_label,
    sessionCode: inv.session_code,
    issuedAt: inv.issued_at,
    paidAt: inv.paid_at,
    paidMethod: inv.paid_method,
    status: inv.status,
    taxMode: inv.tax_mode_snapshot,
    taxLabel: taxCfg.label,
    taxDeclaration: taxCfg.declaration,
    cgstBps: inv.cgst_bps,
    sgstBps: inv.sgst_bps,
    subtotalPaise: inv.subtotal_paise,
    discountPaise: inv.discount_paise,
    cgstPaise: inv.cgst_paise,
    sgstPaise: inv.sgst_paise,
    roundOffPaise: inv.round_off_paise,
    totalPaise: inv.total_paise,
    recipientMasked: inv.recipient_phone_e164 ? maskPhoneNumber(inv.recipient_phone_e164) : null,
    items: itemsRes.rows.map((i) => ({
      roundNumber: i.round_number,
      name: i.item_name_snapshot,
      variant: i.variant_snapshot,
      qty: i.qty,
      unitPricePaise: i.unit_price_paise,
      lineTotalPaise: i.line_total_paise,
    })),
  };
}
