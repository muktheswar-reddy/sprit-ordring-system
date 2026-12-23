'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, ShieldCheck, Printer, Sparkles, Download } from 'lucide-react';
import { formatINR } from '@ga/shared';
import { apiFetch, generateIdempotencyKey } from '@/lib/api';
import { useRealtime } from '@/lib/useRealtime';

interface BillData {
  tableCode: string;
  tableLabel: string;
  sessionCode?: string;
  sessionState: string;
  recipientMasked?: string;
  whatsappConsent?: boolean;
  whatsappStatus?: string;
  whatsappConfigured?: boolean;
  restaurant: {
    brandName: string;
    legalName: string;
    address: string;
    gstin: string;
    fssaiNumber: string;
  };
  invoice: {
    id: string;
    invoiceNumber: string;
    status: string;
    paidMethod: string | null;
    issuedAt: string;
    paidAt: string | null;
    pdfUrl?: string;
  } | null;
  items: Array<{
    id: string;
    roundNumber: number;
    name: string;
    variant: string | null;
    qty: number;
    lineTotalPaise: number;
  }>;
  taxMode: string;
  taxLabel: string;
  taxDeclaration: string | null;
  subtotalPaise: number;
  discountPaise: number;
  cgstBps: number;
  sgstBps: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  razorpayKeyId: string | null;
  demoMode: boolean;
}

export default function GuestBillPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [bill, setBill] = useState<BillData | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadBill = useCallback(async () => {
    try {
      const data = await apiFetch<BillData>('/api/guest/bill');
      setBill(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load bill.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBill();
  }, [loadBill]);

  useRealtime('guest', () => void loadBill());

  const handleDemoPay = async () => {
    if (paying) return;
    setPaying(true);
    setErr(null);
    try {
      await apiFetch('/api/guest/pay/demo', {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey: generateIdempotencyKey('demo') }),
      });
      setMsg('Payment verified! Thank you for dining at Global Amaravati.');
      await loadBill();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Payment failed');
    } finally {
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] p-4 max-w-md mx-auto space-y-4">
        <div className="h-12 animate-pulse rounded-2xl bg-[#EFE9DA]" />
        <div className="h-64 animate-pulse rounded-2xl bg-[#EFE9DA]" />
      </div>
    );
  }

  if (!bill) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white border border-[#E5DEC9] p-6 text-center space-y-3">
          <p className="text-sm text-red-700">{err ?? 'Bill unavailable.'}</p>
          <Link href={`/t/${token}`} className="inline-block rounded-xl bg-[#0F5C43] px-4 py-2 text-xs font-bold text-white">
            Back to Menu
          </Link>
        </div>
      </div>
    );
  }

  const isPaid = bill.invoice?.status === 'PAID';

  return (
    <div className="min-h-screen bg-[#FBF8F2] text-[#17201C] pb-16">
      {bill.demoMode && (
        <div className="bg-[#E8912D] text-[#17201C] text-[11px] font-bold text-center py-1">
          DEMO MODE — Simulated payment only (disabled in production)
        </div>
      )}

      <header className="bg-white border-b border-[#E5DEC9] px-4 py-3">
        <div className="mx-auto max-w-md flex items-center justify-between">
          <Link href={`/t/${token}`} className="flex items-center gap-1.5 text-sm font-bold text-[#0F5C43]">
            <ArrowLeft className="h-4 w-4" /> Menu
          </Link>
          <span className="text-xs font-bold bg-[#0F5C43]/10 text-[#0F5C43] px-3 py-1 rounded-full">
            {bill.tableLabel}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 pt-5 space-y-4">
        {isPaid && (
          <div className="rounded-2xl bg-[#E7F3EC] border border-[#0F513F]/20 p-4 flex items-center gap-3 text-[#0F513F]">
            <CheckCircle2 className="h-7 w-7 text-[#16834F] shrink-0" />
            <div className="text-xs space-y-0.5">
              <div className="font-bold text-sm">Bill Paid • Thank You!</div>
              <div>
                Session: <b>{bill.sessionCode ?? bill.tableCode}</b> • Method: {bill.invoice?.paidMethod}
              </div>
              {bill.recipientMasked && (
                <div>
                  Invoice recipient: {bill.recipientMasked} • WhatsApp:{' '}
                  <b>{(bill.whatsappStatus ?? 'NOT_QUEUED').replace(/_/g, ' ')}</b>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tax Invoice Card */}
        <section className="rounded-2xl bg-white border border-[#E5DEC9] p-5 space-y-4 shadow-sm">
          <div className="text-center border-b border-dashed border-[#D8D0BC] pb-3 space-y-0.5">
            <h1 className="text-lg font-extrabold text-[#0F5C43]">{bill.restaurant.brandName}</h1>
            <p className="text-[11px] text-[#5C6660]">{bill.restaurant.legalName}</p>
            <p className="text-[11px] text-[#5C6660]">{bill.restaurant.address}</p>
            <p className="text-[10px] text-[#78827B] pt-1">
              GSTIN: {bill.restaurant.gstin} • FSSAI: {bill.restaurant.fssaiNumber}
            </p>
            {bill.invoice && (
              <p className="text-xs font-bold text-[#17201C] pt-1">
                Invoice #{bill.invoice.invoiceNumber}
              </p>
            )}
          </div>

          {bill.items.length === 0 ? (
            <p className="text-sm text-center text-[#5C6660] py-6">
              No approved items on your bill yet.
            </p>
          ) : (
            <>
              <ul className="space-y-2 text-sm">
                {bill.items.map((item) => (
                  <li key={item.id} className="flex justify-between gap-2">
                    <span>
                      <b className="text-[#0F5C43]">{item.qty}×</b> {item.name}
                      {item.variant ? ` (${item.variant})` : ''}
                      <span className="ml-1 text-[10px] text-[#78827B]">R{item.roundNumber}</span>
                    </span>
                    <span className="font-semibold tabular-nums">
                      {formatINR(item.lineTotalPaise, { alwaysShowPaise: true })}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="border-t border-[#E5DEC9] pt-3 space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#5C6660]">Subtotal</span>
                  <span className="tabular-nums">{formatINR(bill.subtotalPaise, { alwaysShowPaise: true })}</span>
                </div>
                {bill.discountPaise > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="tabular-nums">-{formatINR(bill.discountPaise, { alwaysShowPaise: true })}</span>
                  </div>
                )}
                {bill.taxMode !== 'COMPOSITION' ? (
                  <>
                    <div className="flex justify-between text-xs text-[#5C6660]">
                      <span>CGST ({(bill.cgstBps / 100).toFixed(1)}%)</span>
                      <span className="tabular-nums">{formatINR(bill.cgstPaise, { alwaysShowPaise: true })}</span>
                    </div>
                    <div className="flex justify-between text-xs text-[#5C6660]">
                      <span>SGST ({(bill.sgstBps / 100).toFixed(1)}%)</span>
                      <span className="tabular-nums">{formatINR(bill.sgstPaise, { alwaysShowPaise: true })}</span>
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-[#5C6660] bg-[#FBF8F2] p-2 rounded-lg">
                    {bill.taxDeclaration}
                  </p>
                )}
                <div className="flex justify-between text-xs text-[#5C6660]">
                  <span>Round Off</span>
                  <span className="tabular-nums">
                    {bill.roundOffPaise >= 0 ? '+' : ''}
                    {formatINR(bill.roundOffPaise, { alwaysShowPaise: true })}
                  </span>
                </div>
                <div className="border-t border-[#17201C]/15 pt-2.5 flex justify-between text-base font-extrabold">
                  <span>Grand Total</span>
                  <span className="text-[#0F5C43] tabular-nums">
                    {formatINR(bill.totalPaise, { alwaysShowPaise: true })}
                  </span>
                </div>
              </div>
            </>
          )}

          <p className="text-[10px] text-center text-[#78827B]">
            No mandatory service charge added. Thank you for dining with us.
          </p>
        </section>

        {msg && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{msg}</div>}
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{err}</div>}

        {!isPaid && bill.items.length > 0 && (
          <div className="space-y-2.5">
            {bill.demoMode && (
              <button
                onClick={() => void handleDemoPay()}
                disabled={paying}
                className="ga-tap w-full min-h-[52px] rounded-2xl bg-[#0F5C43] text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4 text-[#E8912D]" />
                {paying ? 'Verifying...' : `Pay ${formatINR(bill.totalPaise)} (Demo UPI)`}
              </button>
            )}
            <div className="rounded-2xl bg-white border border-[#E5DEC9] p-3.5 text-center space-y-1">
              <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-[#17201C]">
                <ShieldCheck className="h-4 w-4 text-[#0F5C43]" />
                UPI App / QR via Razorpay or Cash/Card at Counter
              </div>
              <p className="text-[11px] text-[#5C6660]">
                {bill.razorpayKeyId
                  ? 'Razorpay Standard Checkout ready (UPI intent on phones, UPI QR on desktop).'
                  : 'Ask your waiter or visit the cashier counter to pay by Cash or Card.'}
              </p>
            </div>
          </div>
        )}

        {isPaid && (
          <div className="grid grid-cols-2 gap-2.5 no-print">
            <a
              href={bill.invoice?.pdfUrl ?? '/api/guest/invoice.pdf'}
              className="ga-tap min-h-[48px] rounded-2xl bg-[#0F513F] text-white text-xs font-bold flex items-center justify-center gap-2"
            >
              <Download className="h-4 w-4" /> Download PDF
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="ga-tap min-h-[48px] rounded-2xl bg-white border border-[#E2E5DF] text-xs font-bold flex items-center justify-center gap-2"
            >
              <Printer className="h-4 w-4" /> Print Receipt
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
