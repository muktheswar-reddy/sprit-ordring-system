'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, CreditCard, CheckCircle2, LogOut, AlertTriangle } from 'lucide-react';
import { formatINR } from '@ga/shared';
import { apiFetch, generateIdempotencyKey } from '@/lib/api';
import { useRealtime } from '@/lib/useRealtime';

interface CashierBill {
  sessionId: string;
  tableCode: string;
  tableLabel: string;
  sessionState: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string;
  paidMethod: string | null;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
}

export default function CashierPage() {
  const [bills, setBills] = useState<CashierBill[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [cardRef, setCardRef] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ bills: CashierBill[] }>('/api/cashier/bills');
      setBills(res.bills);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sign in as Cashier or Owner.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useRealtime('cashier', () => void load());

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 3000);
  };

  const confirmPay = async (bill: CashierBill, method: 'CASH' | 'CARD_POS') => {
    if (!bill.invoiceId) {
      showToast('Ask guest or waiter to Request Bill first to generate invoice.');
      return;
    }
    try {
      await apiFetch('/api/cashier/pay/confirm', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: bill.invoiceId,
          method,
          amountPaise: bill.totalPaise,
          cardRef: method === 'CARD_POS' ? cardRef[bill.invoiceId] ?? '' : undefined,
          idempotencyKey: generateIdempotencyKey('cash'),
        }),
      });
      showToast(`${bill.tableLabel} confirmed via ${method}!`);
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to confirm payment.');
    }
  };

  const closeSession = async (sessionId: string) => {
    try {
      await apiFetch(`/api/cashier/sessions/${sessionId}/close`, { method: 'POST' });
      showToast('Bench closed & old cookies revoked.');
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to close bench.');
    }
  };

  if (err && bills.length === 0) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white border border-[#E5DEC9] p-6 text-center space-y-3">
          <AlertTriangle className="h-9 w-9 text-[#E8912D] mx-auto" />
          <h1 className="font-bold text-lg">Cashier Terminal</h1>
          <p className="text-sm text-[#5C6660]">{err}</p>
          <Link href="/staff/login" className="block w-full rounded-xl bg-[#0F5C43] py-3 text-sm font-bold text-white">
            Staff Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FBF8F2] text-[#17201C]">
      <header className="bg-white border-b border-[#E5DEC9] px-4 py-3">
        <div className="mx-auto max-w-5xl flex items-center justify-between">
          <div>
            <h1 className="font-extrabold text-lg text-[#0F5C43]">Global Amaravati • Cashier</h1>
            <p className="text-xs text-[#5C6660]">Confirm cash/card payments & close settled benches</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/admin" className="rounded-xl bg-[#EFE9DA] px-3 py-1.5 text-xs font-bold">Owner</Link>
            <button
              onClick={async () => {
                await apiFetch('/api/staff/logout', { method: 'POST' });
                window.location.href = '/staff/login';
              }}
              className="rounded-xl bg-[#EFE9DA] p-2"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 space-y-4">
        {bills.length === 0 ? (
          <div className="rounded-2xl bg-white border border-[#E5DEC9] p-12 text-center text-sm text-[#5C6660]">
            No active or pending bills right now.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {bills.map((b) => (
              <article key={b.sessionId} className="rounded-2xl bg-white border border-[#E5DEC9] p-5 space-y-3 shadow-sm">
                <div className="flex justify-between items-start">
                  <div>
                    <h2 className="font-extrabold text-base text-[#0F5C43]">{b.tableLabel} ({b.tableCode})</h2>
                    <p className="text-xs text-[#5C6660]">{b.invoiceNumber ?? 'Invoice pending request'}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                      b.invoiceStatus === 'PAID' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {b.invoiceStatus}
                  </span>
                </div>

                <div className="text-xs space-y-1 border-t border-[#F0EAE0] pt-2">
                  <div className="flex justify-between"><span>Subtotal</span><span>{formatINR(b.subtotalPaise, { alwaysShowPaise: true })}</span></div>
                  <div className="flex justify-between"><span>CGST + SGST</span><span>{formatINR(b.cgstPaise + b.sgstPaise, { alwaysShowPaise: true })}</span></div>
                  <div className="flex justify-between"><span>Round Off</span><span>{formatINR(b.roundOffPaise, { alwaysShowPaise: true })}</span></div>
                  <div className="flex justify-between font-extrabold text-sm pt-1 border-t border-[#F0EAE0]">
                    <span>Total Payable</span>
                    <span className="text-[#0F5C43]">{formatINR(b.totalPaise, { alwaysShowPaise: true })}</span>
                  </div>
                </div>

                {b.invoiceStatus === 'PAID' ? (
                  <button
                    onClick={() => void closeSession(b.sessionId)}
                    className="ga-tap w-full min-h-[44px] rounded-xl bg-[#0F5C43] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Close Bench & Reset QR Session
                  </button>
                ) : (
                  <div className="space-y-2">
                    <input
                      placeholder="Optional Card POS Reference #"
                      value={b.invoiceId ? cardRef[b.invoiceId] ?? '' : ''}
                      onChange={(e) => b.invoiceId && setCardRef((p) => ({ ...p, [b.invoiceId!]: e.target.value }))}
                      className="w-full min-h-[38px] rounded-xl border border-[#DDD5C1] px-3 text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => void confirmPay(b, 'CASH')}
                        className="ga-tap min-h-[42px] rounded-xl bg-[#0F5C43] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <Banknote className="h-4 w-4" /> Confirm Cash
                      </button>
                      <button
                        onClick={() => void confirmPay(b, 'CARD_POS')}
                        className="ga-tap min-h-[42px] rounded-xl bg-[#17201C] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <CreditCard className="h-4 w-4" /> Confirm Card
                      </button>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#17201C] text-white px-4 py-2.5 text-xs font-bold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
