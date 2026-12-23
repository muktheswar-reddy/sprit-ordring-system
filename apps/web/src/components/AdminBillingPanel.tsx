'use client';

import { useState } from 'react';
import {
  Banknote,
  CreditCard,
  Smartphone,
  CheckCircle2,
  Printer,
  Percent,
  FileText,
  ReceiptIndianRupee,
} from 'lucide-react';
import { formatINR } from '@ga/shared';
import { apiFetch, generateIdempotencyKey } from '@/lib/api';

export interface UnifiedBill {
  sessionId: string;
  sessionCode: string;
  sessionLabel: string;
  tableCode: string;
  tableLabel: string;
  sessionState: string;
  dinerCount: number;
  recipientMasked: string;
  whatsappConsent: boolean;
  whatsappStatus: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string;
  paidMethod: string | null;
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  items: Array<{
    id: string;
    roundNumber: number;
    name: string;
    variant: string | null;
    qty: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
}

const WA_BADGE: Record<string, string> = {
  DELIVERED: 'bg-[#E7F3EC] text-[#16834F]',
  SENT: 'bg-[#E7F3EC] text-[#0F513F]',
  ACCEPTED: 'bg-sky-50 text-sky-700',
  QUEUED: 'bg-amber-50 text-[#B7791F]',
  FAILED: 'bg-red-50 text-[#C83C3C]',
  AWAITING_CONFIG: 'bg-amber-50 text-[#B7791F]',
  SKIPPED_NO_CONSENT: 'bg-[#F8F7F2] text-[#66736D]',
  NOT_QUEUED: 'bg-[#F8F7F2] text-[#66736D]',
};

export function AdminBillingPanel({
  bills,
  onReload,
  showToast,
}: {
  bills: UnifiedBill[];
  onReload: () => Promise<void>;
  showToast: (msg: string) => void;
}) {
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [cardRef, setCardRef] = useState<Record<string, string>>({});
  const [discountInr, setDiscountInr] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const selected = bills.find((b) => b.sessionId === selectedSessionId) ?? bills[0] ?? null;

  const prepareInvoice = async (bill: UnifiedBill) => {
    setBusyKey(`prep-${bill.sessionId}`);
    try {
      await apiFetch(`/api/cashier/sessions/${bill.sessionId}/prepare-invoice`, { method: 'POST' });
      showToast(`Invoice prepared for ${bill.sessionCode}.`);
      await onReload();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not prepare invoice.');
    } finally {
      setBusyKey(null);
    }
  };

  const confirmPayment = async (bill: UnifiedBill, method: 'CASH' | 'CARD_POS' | 'UPI_MANUAL') => {
    if (!bill.invoiceId) {
      await prepareInvoice(bill);
      showToast('Invoice generated — tap Confirm Payment again to finalize.');
      return;
    }
    setBusyKey(`pay-${bill.sessionId}-${method}`);
    try {
      const res = await apiFetch<{ whatsappStatus?: string; flaggedDoublePay?: boolean }>(
        '/api/cashier/pay/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            invoiceId: bill.invoiceId,
            method,
            amountPaise: bill.totalPaise,
            cardRef: method !== 'CASH' ? cardRef[bill.invoiceId] ?? '' : undefined,
            idempotencyKey: generateIdempotencyKey('owner-pay'),
          }),
        },
      );
      if (res.flaggedDoublePay) {
        showToast(`Warning: ${bill.sessionCode} flagged for possible double payment review.`);
      } else {
        showToast(
          `${bill.tableLabel} (${bill.sessionCode}) settled via ${method.replace('_', ' ')} • WhatsApp: ${res.whatsappStatus ?? 'NOT_QUEUED'}`,
        );
      }
      await onReload();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to confirm payment.');
    } finally {
      setBusyKey(null);
    }
  };

  const applyDiscount = async (bill: UnifiedBill) => {
    if (!bill.invoiceId) return;
    const paise = Math.round(Number(discountInr || '0') * 100);
    if (!Number.isFinite(paise) || paise < 0 || discountReason.trim().length < 3) {
      showToast('Enter discount amount and reason (min 3 characters).');
      return;
    }
    setBusyKey(`disc-${bill.invoiceId}`);
    try {
      await apiFetch(`/api/cashier/invoices/${bill.invoiceId}/discount`, {
        method: 'POST',
        body: JSON.stringify({ discountPaise: paise, reason: discountReason.trim() }),
      });
      setDiscountInr('');
      setDiscountReason('');
      showToast(`Discount applied to ${bill.sessionCode}.`);
      await onReload();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to apply discount.');
    } finally {
      setBusyKey(null);
    }
  };

  const closeSession = async (bill: UnifiedBill) => {
    setBusyKey(`close-${bill.sessionId}`);
    try {
      await apiFetch(`/api/cashier/sessions/${bill.sessionId}/close`, { method: 'POST' });
      showToast(`${bill.tableLabel} (${bill.sessionCode}) closed. PIN & session cookies invalidated.`);
      await onReload();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not close session.');
    } finally {
      setBusyKey(null);
    }
  };

  if (bills.length === 0) {
    return (
      <div className="rounded-2xl bg-white border border-[#E2E5DF] p-12 text-center space-y-2">
        <ReceiptIndianRupee className="h-8 w-8 mx-auto text-[#66736D]/60" />
        <p className="font-bold text-sm text-[#18231F]">No active or pending bills</p>
        <p className="text-xs text-[#66736D]">
          Approved table sessions and bill requests appear here grouped by independent dining session (e.g. B01-A, B01-B).
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left: Active Sessions List */}
      <div className="lg:col-span-5 space-y-2.5">
        <div className="text-xs font-bold uppercase tracking-wider text-[#66736D] px-1">
          Select Table &amp; Dining Session ({bills.length})
        </div>
        {bills.map((b) => {
          const isSelected = selected?.sessionId === b.sessionId;
          const isPaid = b.invoiceStatus === 'PAID';
          return (
            <button
              key={b.sessionId}
              type="button"
              onClick={() => setSelectedSessionId(b.sessionId)}
              className={`ga-tap w-full text-left rounded-2xl border p-4 transition ${
                isSelected
                  ? 'border-[#0F513F] bg-[#E7F3EC]/50 shadow-sm'
                  : 'border-[#E2E5DF] bg-white hover:border-[#0F513F]/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-extrabold text-sm text-[#18231F]">
                    {b.tableLabel}{' '}
                    <span className="ml-1 rounded-md bg-[#0F513F]/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#0F513F]">
                      {b.sessionCode}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#66736D] mt-0.5">
                    {b.invoiceNumber ?? 'Draft bill'} • {b.recipientMasked}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-extrabold text-sm text-[#0F513F] tabular-nums">
                    {formatINR(b.totalPaise)}
                  </div>
                  <span
                    className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      isPaid
                        ? 'bg-[#E7F3EC] text-[#16834F]'
                        : b.sessionState === 'BILL_REQUESTED'
                          ? 'bg-amber-100 text-[#B7791F]'
                          : 'bg-[#F8F7F2] text-[#66736D]'
                    }`}
                  >
                    {isPaid ? 'PAID' : b.sessionState === 'BILL_REQUESTED' ? 'BILL REQUESTED' : 'OPEN'}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Right: Selected Bill Details & Settlement Controls */}
      {selected && (
        <section className="lg:col-span-7 rounded-2xl bg-white border border-[#E2E5DF] p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E5DF] pb-4">
            <div>
              <h3 className="text-lg font-extrabold text-[#18231F]">
                {selected.tableLabel} — {selected.sessionCode}
              </h3>
              <p className="text-xs text-[#66736D] mt-0.5">
                {selected.invoiceNumber ? `Invoice #${selected.invoiceNumber}` : 'Invoice not yet finalized'} •
                Recipient: {selected.recipientMasked} •{' '}
                {selected.whatsappConsent ? 'WhatsApp consent: Yes' : 'WhatsApp consent: No (print/PDF fallback)'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                  WA_BADGE[selected.whatsappStatus] ?? WA_BADGE.NOT_QUEUED
                }`}
              >
                WA: {selected.whatsappStatus.replace(/_/g, ' ')}
              </span>
              {selected.invoiceId && (
                <a
                  href={`/api/admin/invoices/${selected.invoiceId}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="ga-tap inline-flex items-center gap-1 rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 py-1.5 text-xs font-bold text-[#18231F]"
                >
                  <Printer className="h-3.5 w-3.5" /> PDF
                </a>
              )}
            </div>
          </div>

          {/* Itemized Bill */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E5DF] text-[#66736D]">
                <tr>
                  <th className="py-2 pr-2">Item</th>
                  <th className="py-2 pr-2">Round</th>
                  <th className="py-2 pr-2 text-center">Qty</th>
                  <th className="py-2 pr-2 text-right">Rate</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1EC]">
                {selected.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 pr-2 font-medium text-[#18231F]">
                      {item.name}
                      {item.variant ? ` (${item.variant})` : ''}
                    </td>
                    <td className="py-2 pr-2 text-[#66736D]">R{item.roundNumber}</td>
                    <td className="py-2 pr-2 text-center tabular-nums">{item.qty}</td>
                    <td className="py-2 pr-2 text-right tabular-nums text-[#66736D]">
                      {formatINR(item.unitPricePaise, { alwaysShowPaise: true })}
                    </td>
                    <td className="py-2 text-right font-bold tabular-nums">
                      {formatINR(item.lineTotalPaise, { alwaysShowPaise: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Server-calculated Totals */}
          <div className="rounded-2xl bg-[#F8F7F2] border border-[#E2E5DF] p-4 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[#66736D]">Subtotal</span>
              <span className="tabular-nums font-medium">{formatINR(selected.subtotalPaise, { alwaysShowPaise: true })}</span>
            </div>
            {selected.discountPaise > 0 && (
              <div className="flex justify-between text-[#16834F]">
                <span>Authorized Discount</span>
                <span className="tabular-nums font-bold">-{formatINR(selected.discountPaise, { alwaysShowPaise: true })}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#66736D]">CGST + SGST</span>
              <span className="tabular-nums">{formatINR(selected.cgstPaise + selected.sgstPaise, { alwaysShowPaise: true })}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#66736D]">Round Off</span>
              <span className="tabular-nums">
                {selected.roundOffPaise >= 0 ? '+' : ''}
                {formatINR(selected.roundOffPaise, { alwaysShowPaise: true })}
              </span>
            </div>
            <div className="flex justify-between border-t border-[#E2E5DF] pt-2 text-base font-extrabold text-[#0F513F]">
              <span>Authoritative Payable</span>
              <span className="tabular-nums">{formatINR(selected.totalPaise, { alwaysShowPaise: true })}</span>
            </div>
          </div>

          {selected.invoiceStatus === 'PAID' ? (
            <div className="space-y-3">
              <div className="rounded-xl bg-[#E7F3EC] border border-[#0F513F]/20 px-4 py-3 text-xs font-bold text-[#0F513F] flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Settled via {selected.paidMethod?.replace(/_/g, ' ') ?? 'Confirmed Payment'}. WhatsApp status: {selected.whatsappStatus.replace(/_/g, ' ')}.
              </div>
              <button
                type="button"
                disabled={busyKey === `close-${selected.sessionId}`}
                onClick={() => void closeSession(selected)}
                className="ga-tap w-full min-h-[48px] rounded-2xl bg-[#0F513F] text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" /> Close Session {selected.sessionCode} &amp; Invalidate PIN
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {!selected.invoiceId && (
                <button
                  type="button"
                  disabled={busyKey === `prep-${selected.sessionId}`}
                  onClick={() => void prepareInvoice(selected)}
                  className="ga-tap w-full min-h-[46px] rounded-2xl border border-[#0F513F] bg-[#E7F3EC] text-[#0F513F] text-xs font-bold flex items-center justify-center gap-2"
                >
                  <FileText className="h-4 w-4" /> Lock Bill &amp; Generate Invoice Number
                </button>
              )}

              {selected.invoiceId && (
                <>
                  {/* Optional Discount */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={discountInr}
                      onChange={(e) => setDiscountInr(e.target.value)}
                      placeholder="Discount ₹"
                      className="min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 text-xs"
                    />
                    <input
                      value={discountReason}
                      onChange={(e) => setDiscountReason(e.target.value)}
                      placeholder="Reason (required)"
                      className="min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyKey === `disc-${selected.invoiceId}`}
                      onClick={() => void applyDiscount(selected)}
                      className="ga-tap min-h-[42px] rounded-xl border border-[#E2E5DF] bg-white text-xs font-bold text-[#18231F] flex items-center justify-center gap-1"
                    >
                      <Percent className="h-3.5 w-3.5" /> Apply Discount
                    </button>
                  </div>

                  {/* External payment reference */}
                  <input
                    value={cardRef[selected.invoiceId] ?? ''}
                    onChange={(e) => setCardRef((p) => ({ ...p, [selected.invoiceId!]: e.target.value }))}
                    placeholder="Optional Card POS / External UPI Reference #"
                    className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 text-xs"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void confirmPayment(selected, 'UPI_MANUAL')}
                      className="ga-tap min-h-[48px] rounded-2xl bg-[#0F513F] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Smartphone className="h-4 w-4" /> Confirm UPI
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void confirmPayment(selected, 'CASH')}
                      className="ga-tap min-h-[48px] rounded-2xl bg-[#103F32] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Banknote className="h-4 w-4" /> Confirm Cash
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void confirmPayment(selected, 'CARD_POS')}
                      className="ga-tap min-h-[48px] rounded-2xl bg-[#18231F] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <CreditCard className="h-4 w-4" /> Confirm Card
                    </button>
                  </div>
                  <p className="text-[11px] text-[#66736D] text-center">
                    Manually recorded counter payments are marked as operator-confirmed in the audit trail.
                  </p>
                </>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
