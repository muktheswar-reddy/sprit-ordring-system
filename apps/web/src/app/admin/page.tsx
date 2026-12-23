'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  QrCode,
  Download,
  RefreshCw,
  LogOut,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { formatINR } from '@ga/shared';
import { apiFetch } from '@/lib/api';

interface Overview {
  totalSalesPaise: number;
  upiPaise: number;
  cashPaise: number;
  cardPaise: number;
  avgBillPaise: number;
  tablesServed: number;
  activeTables: number;
  unpaidTables: number;
  flaggedDoublePays: number;
  topDishes: Array<{ name: string; qty: number; revenue_paise: number }>;
  demoMode: boolean;
}

interface BenchRow {
  id: string;
  code: string;
  label: string;
  capacity: number;
  zone: string;
  qr_version: number;
  url: string | null;
}

interface LedgerRow {
  id: string;
  invoice_number: string;
  table_label: string;
  status: string;
  paid_method: string | null;
  total_paise: number;
  issued_at: string;
}

export default function AdminPage() {
  const [tab, setTab] = useState<'OVERVIEW' | 'LEDGER' | 'BENCHES' | 'SETTINGS' | 'CLOSE_DAY'>('OVERVIEW');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [benches, setBenches] = useState<BenchRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [countedCash, setCountedCash] = useState('0');
  const [closeReason, setCloseReason] = useState('');
  const [closeInfo, setCloseInfo] = useState<{ expectedCashPaise: number; unpaidTableCount: number; existingSettlement: unknown } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 3000);
  };

  const loadAll = useCallback(async () => {
    try {
      const ov = await apiFetch<Overview>('/api/admin/overview');
      setOverview(ov);
      setErr(null);

      const [lg, bn, st, cd] = await Promise.all([
        apiFetch<{ rows: LedgerRow[] }>('/api/admin/ledger'),
        apiFetch<{ tables: BenchRow[] }>('/api/admin/tables').catch(() => ({ tables: [] })),
        apiFetch<{ settings: Record<string, string> }>('/api/admin/settings').catch(() => ({ settings: {} })),
        apiFetch<{ expectedCashPaise: number; unpaidTableCount: number; existingSettlement: unknown }>('/api/admin/close-day').catch(() => null),
      ]);
      setLedger(lg.rows);
      setBenches(bn.tables);
      setSettings(st.settings);
      setCloseInfo(cd);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Please sign in as Owner.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const rotateQr = async (tableId: string, label: string) => {
    if (!window.confirm(`Rotate QR code for ${label}? The old printed QR will stop working.`)) return;
    try {
      await apiFetch(`/api/admin/tables/${tableId}/rotate-qr`, { method: 'POST' });
      showToast(`QR rotated for ${label}. Download the updated standee!`);
      await loadAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to rotate QR.');
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          brandName: settings.brand_name,
          legalName: settings.legal_name,
          address: settings.address,
          gstin: settings.gstin,
          fssaiNumber: settings.fssai_number,
          taxMode: settings.tax_mode,
        }),
      });
      showToast('Settings saved.');
    } catch (e2) {
      showToast(e2 instanceof Error ? e2.message : 'Failed to save settings.');
    }
  };

  const submitCloseDay = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const paise = Math.round(Number(countedCash || '0') * 100);
      await apiFetch('/api/admin/close-day', {
        method: 'POST',
        body: JSON.stringify({ countedCashPaise: paise, reason: closeReason }),
      });
      showToast('Day closed & locked.');
      await loadAll();
    } catch (e2) {
      showToast(e2 instanceof Error ? e2.message : 'Failed to close day.');
    }
  };

  if (err && !overview) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white border border-[#E5DEC9] p-6 text-center space-y-3">
          <AlertTriangle className="h-9 w-9 text-[#E8912D] mx-auto" />
          <h1 className="font-bold text-lg">Owner Dashboard</h1>
          <p className="text-sm text-[#5C6660]">{err}</p>
          <Link href="/staff/login" className="block w-full rounded-xl bg-[#0F5C43] py-3 text-sm font-bold text-white">
            Staff Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FBF8F2] text-[#17201C] pb-16">
      <header className="bg-white border-b border-[#E5DEC9] px-4 py-3">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F5C43] text-white font-bold text-sm">
              GA
            </div>
            <div>
              <h1 className="font-extrabold text-base text-[#0F5C43]">Global Amaravati • Owner Dashboard</h1>
              <p className="text-[11px] text-[#5C6660]">10 Indoor Benches • Real-time Sales & Controls</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link href="/waiter" className="rounded-xl bg-[#EFE9DA] px-3 py-1.5 text-xs font-bold">Waiter</Link>
            <Link href="/kitchen" className="rounded-xl bg-[#EFE9DA] px-3 py-1.5 text-xs font-bold">KDS</Link>
            <Link href="/cashier" className="rounded-xl bg-[#EFE9DA] px-3 py-1.5 text-xs font-bold">Cashier</Link>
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

        <div className="mx-auto max-w-6xl mt-3 flex gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'OVERVIEW', label: 'Overview' },
            { id: 'LEDGER', label: 'Sales Ledger' },
            { id: 'BENCHES', label: '10 Benches & QRs' },
            { id: 'SETTINGS', label: 'Tax & Brand Settings' },
            { id: 'CLOSE_DAY', label: 'Close Day' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`shrink-0 rounded-xl px-4 py-2 text-xs font-bold ${
                tab === t.id ? 'bg-[#0F5C43] text-white' : 'bg-[#EFE9DA] text-[#17201C]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-6 space-y-6">
        {tab === 'OVERVIEW' && overview && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-4">
                <div className="text-xs font-semibold text-[#5C6660]">Today&apos;s Sales</div>
                <div className="text-2xl font-extrabold text-[#0F5C43] mt-1">{formatINR(overview.totalSalesPaise)}</div>
                <div className="text-[11px] text-[#5C6660] mt-1">{overview.tablesServed} bills • Avg {formatINR(overview.avgBillPaise)}</div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-4">
                <div className="text-xs font-semibold text-[#5C6660]">UPI (Online)</div>
                <div className="text-2xl font-extrabold mt-1">{formatINR(overview.upiPaise)}</div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-4">
                <div className="text-xs font-semibold text-[#5C6660]">Cash Collected</div>
                <div className="text-2xl font-extrabold mt-1">{formatINR(overview.cashPaise)}</div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-4">
                <div className="text-xs font-semibold text-[#5C6660]">Live Benches</div>
                <div className="text-2xl font-extrabold mt-1">{overview.activeTables} / 10</div>
                <div className="text-[11px] text-[#5C6660] mt-1">{overview.unpaidTables} unpaid bills</div>
              </div>
            </div>

            {overview.flaggedDoublePays > 0 && (
              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs font-bold text-red-800">
                Alert: {overview.flaggedDoublePays} potential double payment(s) flagged for owner refund review.
              </div>
            )}

            <section className="rounded-2xl bg-white border border-[#E5DEC9] p-5 space-y-3">
              <h2 className="font-bold text-sm">Top Selling Dishes</h2>
              {overview.topDishes.length === 0 ? (
                <p className="text-xs text-[#5C6660]">Orders will appear here once guests start dining.</p>
              ) : (
                <div className="space-y-2">
                  {overview.topDishes.map((d) => (
                    <div key={d.name} className="flex items-center justify-between text-sm">
                      <span className="font-medium">{d.name}</span>
                      <span className="font-bold text-[#0F5C43]">{d.qty} sold • {formatINR(d.revenue_paise)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'LEDGER' && (
          <section className="rounded-2xl bg-white border border-[#E5DEC9] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-base">Sales Ledger</h2>
              <div className="flex gap-2">
                <a href="/api/admin/export/csv" className="rounded-xl bg-[#EFE9DA] px-3 py-2 text-xs font-bold flex items-center gap-1.5">
                  <Download className="h-3.5 w-3.5" /> Export CSV
                </a>
                <a href="/api/admin/export/pdf" className="rounded-xl bg-[#0F5C43] text-white px-3 py-2 text-xs font-bold flex items-center gap-1.5">
                  <Download className="h-3.5 w-3.5" /> Export PDF
                </a>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5DEC9] text-[#5C6660]">
                  <tr>
                    <th className="py-2 pr-3">Invoice #</th>
                    <th className="py-2 pr-3">Bench</th>
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EAE0]">
                  {ledger.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 pr-3 font-mono font-bold">{r.invoice_number}</td>
                      <td className="py-2.5 pr-3">{r.table_label}</td>
                      <td className="py-2.5 pr-3">{r.paid_method ?? '-'}</td>
                      <td className="py-2.5 pr-3 font-bold">{r.status}</td>
                      <td className="py-2.5 text-right font-bold">{formatINR(r.total_paise, { alwaysShowPaise: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === 'BENCHES' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">10 Indoor Benches & Printable QR Standees</h2>
                <p className="text-xs text-[#5C6660]">Every bench has a unique 128-bit hashed QR token.</p>
              </div>
              <a
                href="/api/admin/tables/qr-pdf"
                className="rounded-xl bg-[#0F5C43] text-white px-4 py-2.5 text-xs font-bold flex items-center gap-1.5"
              >
                <Download className="h-4 w-4" /> Download All 10 Standees (PDF)
              </a>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {benches.map((b) => (
                <article key={b.id} className="rounded-2xl bg-white border border-[#E5DEC9] p-4 space-y-3 text-center">
                  <div className="font-extrabold text-sm text-[#0F5C43]">{b.label} ({b.code})</div>
                  <img
                    src={`/api/admin/tables/${b.code}/qr.png`}
                    alt={`${b.label} QR`}
                    className="mx-auto h-32 w-32 rounded-xl border border-[#EFE9DA]"
                  />
                  <div className="text-[10px] text-[#5C6660]">{b.capacity} seats • v{b.qr_version}</div>
                  <div className="flex flex-col gap-1.5">
                    {b.url && (
                      <a
                        href={b.url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-xl bg-[#0F5C43] text-white py-1.5 text-[11px] font-bold flex items-center justify-center gap-1"
                      >
                        <QrCode className="h-3 w-3" /> Open Menu
                      </a>
                    )}
                    <button
                      onClick={() => void rotateQr(b.id, b.label)}
                      className="rounded-xl bg-[#EFE9DA] py-1.5 text-[11px] font-bold flex items-center justify-center gap-1"
                    >
                      <RefreshCw className="h-3 w-3" /> Rotate QR
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === 'SETTINGS' && (
          <form onSubmit={saveSettings} className="max-w-xl rounded-2xl bg-white border border-[#E5DEC9] p-6 space-y-4">
            <h2 className="font-bold text-base">Brand, Invoice & GST Settings</h2>
            <div className="space-y-2 text-xs">
              <label className="block font-bold">Brand Name</label>
              <input value={settings.brand_name ?? ''} onChange={(e) => setSettings({ ...settings, brand_name: e.target.value })} className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3" />
              <label className="block font-bold pt-2">Legal Name</label>
              <input value={settings.legal_name ?? ''} onChange={(e) => setSettings({ ...settings, legal_name: e.target.value })} className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3" />
              <label className="block font-bold pt-2">GSTIN (Placeholder until launch)</label>
              <input value={settings.gstin ?? ''} onChange={(e) => setSettings({ ...settings, gstin: e.target.value })} className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3" />
              <label className="block font-bold pt-2">FSSAI Number (14 digits)</label>
              <input value={settings.fssai_number ?? ''} onChange={(e) => setSettings({ ...settings, fssai_number: e.target.value })} className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3" />
              <label className="block font-bold pt-2">GST Tax Mode</label>
              <select value={settings.tax_mode ?? 'REGULAR_5'} onChange={(e) => setSettings({ ...settings, tax_mode: e.target.value })} className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3">
                <option value="REGULAR_5">REGULAR_5 (CGST 2.5% + SGST 2.5%)</option>
                <option value="COMPOSITION">COMPOSITION (Bill of Supply, 0% tax)</option>
                <option value="SPECIFIED_18">SPECIFIED_18 (CGST 9% + SGST 9%)</option>
              </select>
            </div>
            <button type="submit" className="rounded-xl bg-[#0F5C43] px-5 py-2.5 text-xs font-bold text-white">
              Save Settings
            </button>
          </form>
        )}

        {tab === 'CLOSE_DAY' && (
          <form onSubmit={submitCloseDay} className="max-w-lg rounded-2xl bg-white border border-[#E5DEC9] p-6 space-y-4">
            <h2 className="font-bold text-base flex items-center gap-2"><Lock className="h-4 w-4 text-[#0F5C43]" /> Close Day Settlement</h2>
            {closeInfo && closeInfo.unpaidTableCount > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-bold text-amber-900">
                Warning: {closeInfo.unpaidTableCount} bench(es) still have active/unpaid bills!
              </div>
            )}
            <div className="text-sm flex justify-between bg-[#FBF8F2] p-3 rounded-xl">
              <span>Expected Cash:</span>
              <b>{formatINR(closeInfo?.expectedCashPaise ?? 0)}</b>
            </div>
            <div className="space-y-1 text-xs">
              <label className="font-bold">Counted Cash (INR)</label>
              <input type="number" step="0.01" value={countedCash} onChange={(e) => setCountedCash(e.target.value)} className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3" />
            </div>
            <div className="space-y-1 text-xs">
              <label className="font-bold">Variance Reason (if any)</label>
              <input value={closeReason} onChange={(e) => setCloseReason(e.target.value)} placeholder="Matches register" className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] px-3" />
            </div>
            <button
              type="submit"
              disabled={Boolean(closeInfo?.existingSettlement)}
              className="w-full rounded-xl bg-[#0F5C43] py-3 text-xs font-bold text-white disabled:opacity-40"
            >
              {closeInfo?.existingSettlement ? 'Day Already Closed & Locked' : 'Close Day & Lock Record'}
            </button>
          </form>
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
