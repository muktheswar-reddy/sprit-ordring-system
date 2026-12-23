'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  QrCode,
  Download,
  RefreshCw,
  LogOut,
  AlertTriangle,
  Lock,
  Send,
  Plus,
  WifiOff,
  CheckCircle2,
  ShieldCheck,
  Search,
} from 'lucide-react';
import { formatINR } from '@ga/shared';
import { apiFetch } from '@/lib/api';
import { useRealtime } from '@/lib/useRealtime';
import { AdminBillingPanel, type UnifiedBill } from '@/components/AdminBillingPanel';

interface Overview {
  businessDate: string;
  timezone: string;
  totalSalesPaise: number;
  upiPaise: number;
  cashPaise: number;
  cardPaise: number;
  avgBillPaise: number;
  pendingOrderValuePaise: number;
  unpaidBillValuePaise: number;
  refundsPaise: number;
  cancelledOrdersCount: number;
  cancelledOrdersValuePaise: number;
  tablesServed: number;
  activeTables: number;
  activeSessions: number;
  totalTables: number;
  unpaidTables: number;
  flaggedDoublePays: number;
  topDishes: Array<{ name: string; qty: number; revenue_paise: number }>;
  whatsappConfigured: boolean;
  webPushConfigured: boolean;
  demoMode: boolean;
}

interface BenchRow {
  id: string;
  code: string;
  label: string;
  capacity: number;
  zone: string;
  qr_version: number;
  active: boolean;
  url: string | null;
}

interface LedgerRow {
  id: string;
  invoice_number: string;
  table_label: string;
  session_code: string | null;
  status: string;
  paid_method: string | null;
  total_paise: number;
  refunded_paise: number;
  whatsapp_status: string | null;
  recipient_masked: string | null;
  issued_at: string;
}

interface DeliveryRow {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  tableLabel: string;
  sessionCode: string | null;
  totalPaise: number;
  invoiceStatus: string;
  recipientMasked: string;
  consentVerified: boolean;
  status: string;
  attempts: number;
  lastError: string | null;
}

interface MenuItemAdmin {
  id: string;
  name: string;
  categoryId: string;
  stationId: string;
  stationName: string;
  dietaryType: string;
  basePricePaise: number;
  soldOut: boolean;
  active: boolean;
}

interface StaffRow {
  id: string;
  username: string;
  display_name: string;
  role: string;
  totp_enabled: boolean;
  active: boolean;
}

interface AuditRow {
  id: string;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  reason: string | null;
  created_at: string;
}

type AdminTab =
  | 'OVERVIEW'
  | 'BILLING'
  | 'BENCHES'
  | 'MENU'
  | 'WHATSAPP'
  | 'STAFF'
  | 'SETTINGS'
  | 'CLOSE_DAY'
  | 'AUDIT';

function AdminDashboardInner() {
  const searchParams = useSearchParams();
  const initialTab = (searchParams.get('tab')?.toUpperCase() as AdminTab | undefined) ?? 'OVERVIEW';
  const [tab, setTab] = useState<AdminTab>(
    ['OVERVIEW', 'BILLING', 'BENCHES', 'MENU', 'WHATSAPP', 'STAFF', 'SETTINGS', 'CLOSE_DAY', 'AUDIT'].includes(initialTab)
      ? initialTab
      : 'OVERVIEW',
  );

  const [overview, setOverview] = useState<Overview | null>(null);
  const [bills, setBills] = useState<UnifiedBill[]>([]);
  const [benches, setBenches] = useState<BenchRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [ledgerQuery, setLedgerQuery] = useState('');
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItemAdmin[]>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [stations, setStations] = useState<Array<{ id: string; name: string }>>([]);
  const [staffList, setStaffList] = useState<StaffRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [integrations, setIntegrations] = useState<Record<string, unknown> | null>(null);
  const [meRole, setMeRole] = useState<string>('OWNER');

  // Forms
  const [countedCash, setCountedCash] = useState('0');
  const [closeReason, setCloseReason] = useState('');
  const [closeInfo, setCloseInfo] = useState<{
    businessDate?: string;
    expectedCashPaise: number;
    unpaidTableCount: number;
    existingSettlement: unknown;
  } | null>(null);
  const [newTable, setNewTable] = useState({ code: '', label: '', capacity: '4' });
  const [newStaff, setNewStaff] = useState({ username: '', displayName: '', role: 'WAITER', password: '' });
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 3600);
  };

  const loadAll = useCallback(async () => {
    try {
      const me = await apiFetch<{ user: { role: string } }>('/api/staff/me').catch(() => null);
      if (me?.user?.role) setMeRole(me.user.role);

      const ov = await apiFetch<Overview>('/api/admin/overview');
      setOverview(ov);
      setErr(null);

      const [lg, bl, bn, st, cd, dl, mn, sf, au, ig] = await Promise.all([
        apiFetch<{ rows: LedgerRow[] }>('/api/admin/ledger'),
        apiFetch<{ bills: UnifiedBill[] }>('/api/cashier/bills').catch(() => ({ bills: [] })),
        apiFetch<{ tables: BenchRow[] }>('/api/admin/tables').catch(() => ({ tables: [] })),
        apiFetch<{ settings: Record<string, string> }>('/api/admin/settings').catch(() => ({ settings: {} })),
        apiFetch<{ businessDate?: string; expectedCashPaise: number; unpaidTableCount: number; existingSettlement: unknown }>('/api/admin/close-day').catch(() => null),
        apiFetch<{ deliveries: DeliveryRow[] }>('/api/admin/invoices/deliveries').catch(() => ({ deliveries: [] })),
        apiFetch<{ items: MenuItemAdmin[]; categories: Array<{ id: string; name: string }>; stations: Array<{ id: string; name: string }> }>('/api/admin/menu').catch(() => ({ items: [], categories: [], stations: [] })),
        apiFetch<{ staff: StaffRow[] }>('/api/admin/staff').catch(() => ({ staff: [] })),
        apiFetch<{ logs: AuditRow[] }>('/api/admin/audit-logs').catch(() => ({ logs: [] })),
        apiFetch<Record<string, unknown>>('/api/admin/health/integrations').catch(() => null),
      ]);

      setLedger(lg.rows);
      setBills(bl.bills);
      setBenches(bn.tables);
      setSettings(st.settings);
      setCloseInfo(cd);
      setDeliveries(dl.deliveries);
      setMenuItems(mn.items);
      setCategories(mn.categories);
      setStations(mn.stations);
      setStaffList(sf.staff);
      setAuditLogs(au.logs);
      setIntegrations(ig);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Please sign in as Owner.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const { connected } = useRealtime('admin', () => {
    void loadAll();
  });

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

  const addTable = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/tables', {
        method: 'POST',
        body: JSON.stringify({
          code: newTable.code.trim().toUpperCase(),
          label: newTable.label.trim(),
          capacity: Number(newTable.capacity || 4),
          active: true,
        }),
      });
      setNewTable({ code: '', label: '', capacity: '4' });
      showToast('New table added with unique 128-bit QR token.');
      await loadAll();
    } catch (e2) {
      showToast(e2 instanceof Error ? e2.message : 'Failed to add table.');
    }
  };

  const toggleSoldOut = async (item: MenuItemAdmin) => {
    try {
      await apiFetch(`/api/admin/menu/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ soldOut: !item.soldOut }),
      });
      showToast(`${item.name} marked ${!item.soldOut ? 'Sold Out' : 'Available'}.`);
      await loadAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to update stock.');
    }
  };

  const saveDishPrice = async (item: MenuItemAdmin) => {
    const val = priceDraft[item.id];
    const paise = Math.round(Number(val) * 100);
    if (!Number.isFinite(paise) || paise < 0) return;
    try {
      await apiFetch(`/api/admin/menu/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ basePricePaise: paise }),
      });
      showToast(`Price updated for ${item.name}. Historical bills remain unchanged.`);
      setPriceDraft((p) => {
        const next = { ...p };
        delete next[item.id];
        return next;
      });
      await loadAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to update price.');
    }
  };

  const resendWhatsApp = async (invoiceId: string) => {
    try {
      const res = await apiFetch<{ status: string }>(`/api/admin/invoices/${invoiceId}/resend-whatsapp`, {
        method: 'POST',
      });
      showToast(`WhatsApp delivery job status: ${res.status}`);
      await loadAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to resend WhatsApp invoice.');
    }
  };

  const createStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify(newStaff),
      });
      setNewStaff({ username: '', displayName: '', role: 'WAITER', password: '' });
      showToast('Staff account created.');
      await loadAll();
    } catch (e2) {
      showToast(e2 instanceof Error ? e2.message : 'Failed to create staff.');
    }
  };

  const toggleStaffActive = async (s: StaffRow) => {
    try {
      await apiFetch(`/api/admin/staff/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !s.active }),
      });
      showToast(`${s.display_name} ${!s.active ? 'activated' : 'deactivated'}.`);
      await loadAll();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to update staff.');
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
          phone: settings.phone,
          gstin: settings.gstin,
          fssaiNumber: settings.fssai_number,
          taxMode: settings.tax_mode,
        }),
      });
      showToast('Settings saved.');
      await loadAll();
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
      showToast('Day closed & locked. No historical records deleted.');
      await loadAll();
    } catch (e2) {
      showToast(e2 instanceof Error ? e2.message : 'Failed to close day.');
    }
  };

  const filteredLedger = ledger.filter((r) => {
    if (!ledgerQuery.trim()) return true;
    const q = ledgerQuery.toLowerCase();
    return (
      r.invoice_number.toLowerCase().includes(q) ||
      r.table_label.toLowerCase().includes(q) ||
      (r.session_code ?? '').toLowerCase().includes(q)
    );
  });

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8F7F2] p-6 max-w-6xl mx-auto space-y-4">
        <div className="h-20 ga-shimmer rounded-2xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 ga-shimmer rounded-2xl" />
          ))}
        </div>
        <div className="h-64 ga-shimmer rounded-2xl" />
      </div>
    );
  }

  if (err && !overview) {
    return (
      <div className="min-h-screen bg-[#F8F7F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-3xl bg-white border border-[#E2E5DF] p-6 text-center space-y-3 shadow-sm">
          <AlertTriangle className="h-9 w-9 text-[#B7791F] mx-auto" />
          <h1 className="font-extrabold text-lg text-[#18231F]">Owner Dashboard</h1>
          <p className="text-sm text-[#66736D]">{err}</p>
          <Link
            href="/staff/login?next=/admin"
            className="ga-tap block w-full min-h-[48px] leading-[48px] rounded-2xl bg-[#0F513F] text-sm font-bold text-white"
          >
            Sign In to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isOwner = meRole === 'OWNER';
  const tabs: Array<{ id: AdminTab; label: string; ownerOnly?: boolean }> = [
    { id: 'OVERVIEW', label: 'Overview & Ledger' },
    { id: 'BILLING', label: `Billing & Payments (${bills.length})` },
    { id: 'BENCHES', label: `${benches.length || 10} Benches & QRs`, ownerOnly: true },
    { id: 'MENU', label: 'Prices & Items', ownerOnly: true },
    { id: 'WHATSAPP', label: 'Invoices & WhatsApp' },
    { id: 'STAFF', label: 'Staff & 2FA', ownerOnly: true },
    { id: 'CLOSE_DAY', label: 'Close Day' },
    { id: 'SETTINGS', label: 'Settings', ownerOnly: true },
    { id: 'AUDIT', label: 'Audit Logs', ownerOnly: true },
  ];

  return (
    <div className="min-h-screen bg-[#F8F7F2] text-[#18231F] pb-16">
      {!connected && (
        <div className="bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-2 py-2">
          <WifiOff className="h-4 w-4" /> Connection lost — reconnecting &amp; syncing every 10s
        </div>
      )}

      {/* Header matching Reference Image 1 (NO separate Cashier button!) */}
      <header className="bg-white border-b border-[#E2E5DF] px-4 py-3 sticky top-0 z-20">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F513F] text-white font-extrabold text-sm">
              GA
            </div>
            <div>
              <h1 className="font-extrabold text-base text-[#18231F]">
                Global Amaravati • Owner Dashboard
              </h1>
              <p className="text-[11px] text-[#66736D]">
                {overview?.totalTables ?? 10} Indoor Benches • Unified Management &amp; Billing ({overview?.timezone ?? 'Asia/Kolkata'})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {overview?.demoMode && (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold text-[#B7791F]">
                DEMO MODE
              </span>
            )}
            <Link
              href="/"
              className="ga-tap rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 py-1.5 text-xs font-semibold text-[#66736D] hover:text-[#0F513F]"
            >
              App Centre
            </Link>
            <button
              type="button"
              aria-label="Sign out"
              onClick={async () => {
                await apiFetch('/api/staff/logout', { method: 'POST' });
                window.location.href = '/staff/login?next=/admin';
              }}
              className="ga-tap rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] p-2 text-[#18231F] hover:border-[#0F513F]"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation pills */}
        <div className="mx-auto max-w-6xl mt-3 flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {tabs
            .filter((t) => !t.ownerOnly || isOwner)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`ga-tap shrink-0 min-h-[38px] rounded-xl px-4 text-xs font-bold ${
                  tab === t.id
                    ? 'bg-[#0F513F] text-white'
                    : 'bg-[#F0EFE9] text-[#18231F] hover:bg-[#E7F3EC]'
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
            {/* Primary KPI Row (Reference Image 1 aesthetic) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-5 shadow-sm">
                <div className="text-xs font-semibold text-[#66736D]">Today&apos;s Sales (Confirmed)</div>
                <div className="text-3xl font-extrabold text-[#0F513F] mt-1 tabular-nums">
                  {formatINR(overview.totalSalesPaise)}
                </div>
                <div className="text-[11px] text-[#66736D] mt-1.5">
                  {overview.tablesServed} bills • Avg {formatINR(overview.avgBillPaise)}
                </div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-5 shadow-sm">
                <div className="text-xs font-semibold text-[#66736D]">UPI (Online / Counter)</div>
                <div className="text-3xl font-extrabold mt-1 tabular-nums">{formatINR(overview.upiPaise)}</div>
                <div className="text-[11px] text-[#66736D] mt-1.5">
                  Card: {formatINR(overview.cardPaise)}
                </div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-5 shadow-sm">
                <div className="text-xs font-semibold text-[#66736D]">Cash Collected</div>
                <div className="text-3xl font-extrabold mt-1 tabular-nums">{formatINR(overview.cashPaise)}</div>
                <div className="text-[11px] text-[#66736D] mt-1.5">
                  Refunds: {formatINR(overview.refundsPaise)}
                </div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-5 shadow-sm">
                <div className="text-xs font-semibold text-[#66736D]">Live Benches</div>
                <div className="text-3xl font-extrabold mt-1 tabular-nums">
                  {overview.activeTables} / {overview.totalTables}
                </div>
                <div className="text-[11px] text-[#66736D] mt-1.5">
                  {overview.activeSessions} session(s) • {overview.unpaidTables} unpaid
                </div>
              </div>
            </div>

            {/* Distinct Pending / Unpaid / Cancelled Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-2xl bg-white border border-[#E2E5DF] px-4 py-3.5 flex items-center justify-between">
                <span className="text-xs font-medium text-[#66736D]">Pending Order Value</span>
                <span className="text-sm font-extrabold text-[#B7791F] tabular-nums">
                  {formatINR(overview.pendingOrderValuePaise)}
                </span>
              </div>
              <div className="rounded-2xl bg-white border border-[#E2E5DF] px-4 py-3.5 flex items-center justify-between">
                <span className="text-xs font-medium text-[#66736D]">Unpaid Bill Value</span>
                <span className="text-sm font-extrabold text-[#18231F] tabular-nums">
                  {formatINR(overview.unpaidBillValuePaise)}
                </span>
              </div>
              <div className="rounded-2xl bg-white border border-[#E2E5DF] px-4 py-3.5 flex items-center justify-between">
                <span className="text-xs font-medium text-[#66736D]">Cancelled / Rejected ({overview.cancelledOrdersCount})</span>
                <span className="text-sm font-extrabold text-[#C83C3C] tabular-nums">
                  {formatINR(overview.cancelledOrdersValuePaise)}
                </span>
              </div>
            </div>

            {overview.flaggedDoublePays > 0 && (
              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs font-bold text-[#C83C3C]">
                Alert: {overview.flaggedDoublePays} potential double payment(s) flagged for owner refund review.
              </div>
            )}

            {/* Top Selling Dishes */}
            <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-3 shadow-sm">
              <h2 className="font-bold text-sm text-[#18231F]">Top Selling Dishes</h2>
              {overview.topDishes.length === 0 ? (
                <p className="text-xs text-[#66736D]">Orders will appear here once guests start dining.</p>
              ) : (
                <div className="divide-y divide-[#F0F1EC]">
                  {overview.topDishes.map((d) => (
                    <div key={d.name} className="flex items-center justify-between py-2.5 text-sm">
                      <span className="font-medium">{d.name}</span>
                      <span className="font-bold text-[#0F513F] tabular-nums">
                        {d.qty} sold • {formatINR(d.revenue_paise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Live Sales Ledger */}
            <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-[#18231F]">Sales Ledger (Today &amp; Recent)</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-[#66736D] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={ledgerQuery}
                      onChange={(e) => setLedgerQuery(e.target.value)}
                      placeholder="Search bill # or bench"
                      className="min-h-[36px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] pl-8 pr-3 text-xs"
                    />
                  </div>
                  <a
                    href="/api/admin/export/csv"
                    className="ga-tap rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 py-2 text-xs font-bold flex items-center gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" /> CSV
                  </a>
                  <a
                    href="/api/admin/export/pdf"
                    className="ga-tap rounded-xl bg-[#0F513F] text-white px-3 py-2 text-xs font-bold flex items-center gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" /> PDF
                  </a>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8F7F2] text-[#66736D]">
                    <tr>
                      <th className="py-2.5 px-3 rounded-l-lg">Bill #</th>
                      <th className="py-2.5 px-3">Table / Session</th>
                      <th className="py-2.5 px-3">Payment</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">WhatsApp</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                      <th className="py-2.5 px-3 rounded-r-lg text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F1EC]">
                    {filteredLedger.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-[#66736D]">
                          No invoices recorded yet.
                        </td>
                      </tr>
                    ) : (
                      filteredLedger.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-3 font-mono font-bold">
                            <a
                              href={`/api/admin/invoices/${r.id}/pdf`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#0F513F] hover:underline"
                            >
                              {r.invoice_number}
                            </a>
                          </td>
                          <td className="py-2.5 px-3">
                            {r.table_label} {r.session_code ? `(${r.session_code})` : ''}
                          </td>
                          <td className="py-2.5 px-3">{r.paid_method?.replace(/_/g, ' ') ?? '-'}</td>
                          <td className="py-2.5 px-3 text-[#66736D]">{r.recipient_masked ?? '—'}</td>
                          <td className="py-2.5 px-3 text-[11px]">{(r.whatsapp_status ?? 'NOT_QUEUED').replace(/_/g, ' ')}</td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums">
                            {formatINR(r.total_paise, { alwaysShowPaise: true })}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                r.status === 'PAID'
                                  ? 'bg-[#E7F3EC] text-[#16834F]'
                                  : r.status === 'REFUNDED'
                                    ? 'bg-red-50 text-[#C83C3C]'
                                    : 'bg-amber-50 text-[#B7791F]'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'BILLING' && (
          <AdminBillingPanel bills={bills} onReload={loadAll} showToast={showToast} />
        )}

        {tab === 'BENCHES' && isOwner && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">Indoor Tables &amp; Printable QR Standees</h2>
                <p className="text-xs text-[#66736D]">
                  Each physical table has a unique rotatable 128-bit QR token supporting multiple independent billing sessions (A, B, C...).
                </p>
              </div>
              <a
                href="/api/admin/tables/qr-pdf"
                className="ga-tap rounded-xl bg-[#0F513F] text-white px-4 py-2.5 text-xs font-bold flex items-center gap-1.5"
              >
                <Download className="h-4 w-4" /> Download Standees (PDF)
              </a>
            </div>

            <form
              onSubmit={addTable}
              className="rounded-2xl bg-white border border-[#E2E5DF] p-4 flex flex-wrap items-end gap-3"
            >
              <div className="space-y-1 text-xs">
                <label className="font-bold text-[#66736D]">Code</label>
                <input
                  required
                  value={newTable.code}
                  onChange={(e) => setNewTable({ ...newTable, code: e.target.value })}
                  placeholder="B11"
                  className="w-24 min-h-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
              </div>
              <div className="space-y-1 text-xs flex-1 min-w-[140px]">
                <label className="font-bold text-[#66736D]">Label</label>
                <input
                  required
                  value={newTable.label}
                  onChange={(e) => setNewTable({ ...newTable, label: e.target.value })}
                  placeholder="Bench 11"
                  className="w-full min-h-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
              </div>
              <div className="space-y-1 text-xs">
                <label className="font-bold text-[#66736D]">Seats</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={newTable.capacity}
                  onChange={(e) => setNewTable({ ...newTable, capacity: e.target.value })}
                  className="w-20 min-h-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
              </div>
              <button
                type="submit"
                className="ga-tap min-h-[40px] rounded-xl bg-[#0F513F] px-4 text-xs font-bold text-white flex items-center gap-1"
              >
                <Plus className="h-3.5 w-3.5" /> Add Table
              </button>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {benches.map((b) => (
                <article
                  key={b.id}
                  className="rounded-2xl bg-white border border-[#E2E5DF] p-4 space-y-3 text-center shadow-sm"
                >
                  <div className="font-extrabold text-sm text-[#0F513F]">
                    {b.label} ({b.code})
                  </div>
                  <img
                    src={`/api/admin/tables/${b.code}/qr.png`}
                    alt={`${b.label} QR`}
                    className="mx-auto h-32 w-32 rounded-xl border border-[#E2E5DF]"
                  />
                  <div className="text-[10px] text-[#66736D]">
                    {b.capacity} seats • v{b.qr_version}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {b.url && (
                      <a
                        href={b.url}
                        target="_blank"
                        rel="noreferrer"
                        className="ga-tap rounded-xl bg-[#0F513F] text-white py-2 text-[11px] font-bold flex items-center justify-center gap-1"
                      >
                        <QrCode className="h-3 w-3" /> Test Customer QR
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void rotateQr(b.id, b.label)}
                      className="ga-tap rounded-xl bg-[#F0EFE9] py-2 text-[11px] font-bold flex items-center justify-center gap-1"
                    >
                      <RefreshCw className="h-3 w-3" /> Rotate QR
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === 'MENU' && isOwner && (
          <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-base">Prices &amp; Availability</h2>
                <p className="text-xs text-[#66736D]">
                  Changing prices never alters historical orders or finalized invoices. Sold-out updates sync immediately.
                </p>
              </div>
              <span className="text-xs text-[#66736D]">
                {categories.length} categories • {stations.length} stations
              </span>
            </div>
            <div className="divide-y divide-[#F0F1EC]">
              {menuItems.map((m) => (
                <div key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-[180px]">
                    <div className="font-bold text-sm text-[#18231F]">{m.name}</div>
                    <div className="text-[11px] text-[#66736D]">
                      {m.stationName} • {m.dietaryType}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={priceDraft[m.id] ?? String(m.basePricePaise / 100)}
                      onChange={(e) => setPriceDraft((p) => ({ ...p, [m.id]: e.target.value }))}
                      className="w-24 min-h-[38px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-2.5 text-xs font-bold tabular-nums"
                    />
                    {priceDraft[m.id] !== undefined && (
                      <button
                        type="button"
                        onClick={() => void saveDishPrice(m)}
                        className="ga-tap min-h-[38px] rounded-xl bg-[#0F513F] px-3 text-xs font-bold text-white"
                      >
                        Save ₹
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void toggleSoldOut(m)}
                      className={`ga-tap min-h-[38px] rounded-xl px-3.5 text-xs font-bold ${
                        m.soldOut
                          ? 'bg-red-50 text-[#C83C3C] border border-red-200'
                          : 'bg-[#E7F3EC] text-[#0F513F]'
                      }`}
                    >
                      {m.soldOut ? 'Sold Out' : 'Available'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === 'WHATSAPP' && (
          <section className="space-y-4">
            {!overview?.whatsappConfigured && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-[#B7791F] flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">WhatsApp Business Cloud API credentials not configured</div>
                  <p className="mt-0.5 text-[#18231F]">
                    Payments complete normally and PDF invoices remain downloadable immediately. Set{' '}
                    <code>WHATSAPP_ACCESS_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, and{' '}
                    <code>WHATSAPP_TEMPLATE_NAME</code> on the backend to enable automatic delivery.
                  </p>
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-white border border-[#E2E5DF] p-5 shadow-sm overflow-x-auto">
              <h2 className="font-bold text-base mb-3">WhatsApp E-Bill Delivery Queue</h2>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F7F2] text-[#66736D]">
                  <tr>
                    <th className="py-2 px-3">Invoice</th>
                    <th className="py-2 px-3">Table / Session</th>
                    <th className="py-2 px-3">Recipient</th>
                    <th className="py-2 px-3">Consent</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Attempts</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1EC]">
                  {deliveries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#66736D]">
                        No WhatsApp invoice delivery jobs yet.
                      </td>
                    </tr>
                  ) : (
                    deliveries.map((d) => (
                      <tr key={d.id}>
                        <td className="py-2.5 px-3 font-mono font-bold">{d.invoiceNumber}</td>
                        <td className="py-2.5 px-3">
                          {d.tableLabel} {d.sessionCode ? `(${d.sessionCode})` : ''}
                        </td>
                        <td className="py-2.5 px-3">{d.recipientMasked}</td>
                        <td className="py-2.5 px-3">{d.consentVerified ? 'Yes' : 'No'}</td>
                        <td className="py-2.5 px-3 font-bold">
                          {d.status.replace(/_/g, ' ')}
                          {d.lastError && (
                            <div className="text-[10px] font-normal text-[#66736D] max-w-[200px] truncate">
                              {d.lastError}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">{d.attempts}</td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <a
                              href={`/api/admin/invoices/${d.invoiceId}/pdf`}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded-lg border border-[#E2E5DF] px-2.5 py-1 font-bold"
                            >
                              PDF
                            </a>
                            {isOwner && d.consentVerified && (
                              <button
                                type="button"
                                onClick={() => void resendWhatsApp(d.invoiceId)}
                                className="rounded-lg bg-[#0F513F] text-white px-2.5 py-1 font-bold inline-flex items-center gap-1"
                              >
                                <Send className="h-3 w-3" /> Resend
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === 'STAFF' && isOwner && (
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-sm">
              <h2 className="font-bold text-base">Staff Accounts</h2>
              <form onSubmit={createStaff} className="space-y-2.5 bg-[#F8F7F2] rounded-2xl p-4 border border-[#E2E5DF]">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    value={newStaff.username}
                    onChange={(e) => setNewStaff({ ...newStaff, username: e.target.value })}
                    placeholder="username"
                    className="min-h-[40px] rounded-xl border border-[#E2E5DF] bg-white px-3 text-xs"
                  />
                  <input
                    required
                    value={newStaff.displayName}
                    onChange={(e) => setNewStaff({ ...newStaff, displayName: e.target.value })}
                    placeholder="Display Name"
                    className="min-h-[40px] rounded-xl border border-[#E2E5DF] bg-white px-3 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newStaff.role}
                    onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}
                    className="min-h-[40px] rounded-xl border border-[#E2E5DF] bg-white px-3 text-xs"
                  >
                    <option value="WAITER">WAITER</option>
                    <option value="KITCHEN">KITCHEN</option>
                    <option value="OWNER">OWNER</option>
                  </select>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={newStaff.password}
                    onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                    placeholder="Password (min 8)"
                    className="min-h-[40px] rounded-xl border border-[#E2E5DF] bg-white px-3 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="ga-tap w-full min-h-[40px] rounded-xl bg-[#0F513F] text-white text-xs font-bold"
                >
                  Create Staff Account
                </button>
              </form>

              <div className="divide-y divide-[#F0F1EC]">
                {staffList.map((s) => (
                  <div key={s.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-[#18231F]">
                        {s.display_name}{' '}
                        <span className="font-normal text-[#66736D]">(@{s.username})</span>
                      </div>
                      <div className="text-[11px] text-[#66736D]">
                        {s.role} {s.totp_enabled ? '• 2FA enabled' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleStaffActive(s)}
                      className={`rounded-xl px-3 py-1.5 font-bold ${
                        s.active ? 'bg-[#E7F3EC] text-[#0F513F]' : 'bg-red-50 text-[#C83C3C]'
                      }`}
                    >
                      {s.active ? 'Active' : 'Disabled'}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* Owner TOTP 2FA */}
            <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-sm h-fit">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#0F513F]" />
                <h2 className="font-bold text-base">Owner Two-Factor Auth (TOTP)</h2>
              </div>
              <p className="text-xs text-[#66736D]">
                Protect financial controls with an authenticator app (Google Authenticator, Authy, 1Password). Secret stored AES-256-GCM encrypted.
              </p>
              {!totpSetup ? (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await apiFetch<{ secret: string; otpauthUrl: string }>('/api/admin/totp/setup', { method: 'POST' });
                      setTotpSetup(res);
                    } catch (e) {
                      showToast(e instanceof Error ? e.message : 'Failed to start 2FA setup.');
                    }
                  }}
                  className="ga-tap min-h-[44px] rounded-xl bg-[#0F513F] px-4 text-xs font-bold text-white"
                >
                  Set Up / Reset Authenticator
                </button>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                    <div className="text-[#66736D] font-bold">Manual Entry Key:</div>
                    <code className="font-mono font-bold text-sm select-all">{totpSetup.secret}</code>
                  </div>
                  <div className="flex gap-2">
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6-digit code"
                      className="flex-1 min-h-[42px] rounded-xl border border-[#E2E5DF] px-3 font-mono tracking-widest"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch('/api/admin/totp/verify', {
                            method: 'POST',
                            body: JSON.stringify({ code: totpCode }),
                          });
                          setTotpSetup(null);
                          setTotpCode('');
                          showToast('Two-factor authentication enabled!');
                          await loadAll();
                        } catch (e) {
                          showToast(e instanceof Error ? e.message : 'Invalid code.');
                        }
                      }}
                      className="rounded-xl bg-[#0F513F] px-4 text-xs font-bold text-white"
                    >
                      Verify &amp; Enable
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'SETTINGS' && isOwner && (
          <div className="grid gap-5 lg:grid-cols-2">
            <form
              onSubmit={saveSettings}
              className="rounded-2xl bg-white border border-[#E2E5DF] p-6 space-y-4 shadow-sm"
            >
              <h2 className="font-bold text-base">Brand, Invoice &amp; GST Settings</h2>
              <div className="space-y-2 text-xs">
                <label className="block font-bold text-[#66736D]">Brand Name</label>
                <input
                  value={settings.brand_name ?? ''}
                  onChange={(e) => setSettings({ ...settings, brand_name: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
                <label className="block font-bold text-[#66736D] pt-1">Legal Name</label>
                <input
                  value={settings.legal_name ?? ''}
                  onChange={(e) => setSettings({ ...settings, legal_name: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
                <label className="block font-bold text-[#66736D] pt-1">Address</label>
                <input
                  value={settings.address ?? ''}
                  onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
                <label className="block font-bold text-[#66736D] pt-1">GSTIN</label>
                <input
                  value={settings.gstin ?? ''}
                  onChange={(e) => setSettings({ ...settings, gstin: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
                <label className="block font-bold text-[#66736D] pt-1">FSSAI Number</label>
                <input
                  value={settings.fssai_number ?? ''}
                  onChange={(e) => setSettings({ ...settings, fssai_number: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                />
                <label className="block font-bold text-[#66736D] pt-1">GST Tax Mode</label>
                <select
                  value={settings.tax_mode ?? 'REGULAR_5'}
                  onChange={(e) => setSettings({ ...settings, tax_mode: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                >
                  <option value="REGULAR_5">REGULAR_5 (CGST 2.5% + SGST 2.5%)</option>
                  <option value="COMPOSITION">COMPOSITION (Bill of Supply, 0% tax)</option>
                  <option value="SPECIFIED_18">SPECIFIED_18 (CGST 9% + SGST 9%)</option>
                </select>
              </div>
              <button
                type="submit"
                className="ga-tap rounded-xl bg-[#0F513F] px-5 py-2.5 text-xs font-bold text-white"
              >
                Save Settings
              </button>
            </form>

            {integrations && (
              <section className="rounded-2xl bg-white border border-[#E2E5DF] p-6 space-y-3 shadow-sm h-fit">
                <h2 className="font-bold text-base">Production Readiness &amp; Integrations</h2>
                <div className="divide-y divide-[#F0F1EC] text-xs">
                  {[
                    ['Database', String(integrations.database ?? '')],
                    ['Business Timezone', String(integrations.timezone ?? 'Asia/Kolkata')],
                    ['WhatsApp Business API', integrations.whatsappConfigured ? 'Configured' : 'Pending Credentials'],
                    ['Web Push (VAPID)', integrations.webPushConfigured ? 'Configured' : 'Pending Keys'],
                    ['Razorpay Gateway', integrations.razorpayConfigured ? 'Configured' : 'Pending Keys'],
                    ['SMS OTP Provider', integrations.otpConfigured ? 'Configured' : 'Optional (Not Configured)'],
                    ['Pending WhatsApp Jobs', String(integrations.pendingWhatsAppJobs ?? 0)],
                  ].map(([k, v]) => (
                    <div key={k} className="py-2.5 flex justify-between gap-2">
                      <span className="text-[#66736D]">{k}</span>
                      <span className="font-bold text-[#18231F]">{v}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {tab === 'CLOSE_DAY' && (
          <form
            onSubmit={submitCloseDay}
            className="max-w-lg rounded-2xl bg-white border border-[#E2E5DF] p-6 space-y-4 shadow-sm"
          >
            <h2 className="font-bold text-base flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#0F513F]" /> Close Day Settlement ({closeInfo?.businessDate ?? overview?.businessDate})
            </h2>
            {closeInfo && closeInfo.unpaidTableCount > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-bold text-[#B7791F]">
                Warning: {closeInfo.unpaidTableCount} session(s) still have active/unpaid bills. Closing the day will NOT close or delete them.
              </div>
            )}
            <div className="text-sm flex justify-between bg-[#F8F7F2] border border-[#E2E5DF] p-3.5 rounded-xl">
              <span>Expected Cash:</span>
              <b className="tabular-nums">{formatINR(closeInfo?.expectedCashPaise ?? 0)}</b>
            </div>
            <div className="space-y-1 text-xs">
              <label className="font-bold text-[#66736D]">Counted Cash (INR)</label>
              <input
                type="number"
                step="0.01"
                value={countedCash}
                onChange={(e) => setCountedCash(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
              />
            </div>
            <div className="space-y-1 text-xs">
              <label className="font-bold text-[#66736D]">Variance Reason (if any)</label>
              <input
                value={closeReason}
                onChange={(e) => setCloseReason(e.target.value)}
                placeholder="Matches register"
                className="w-full min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
              />
            </div>
            <button
              type="submit"
              disabled={Boolean(closeInfo?.existingSettlement)}
              className="ga-tap w-full min-h-[46px] rounded-xl bg-[#0F513F] text-xs font-bold text-white disabled:opacity-40"
            >
              {closeInfo?.existingSettlement ? 'Day Already Closed & Locked' : 'Close Day & Lock Record'}
            </button>
          </form>
        )}

        {tab === 'AUDIT' && isOwner && (
          <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 shadow-sm overflow-x-auto">
            <h2 className="font-bold text-base mb-3">Append-Only Audit Trail</h2>
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8F7F2] text-[#66736D]">
                <tr>
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-3">Actor</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 px-3">Entity</th>
                  <th className="py-2 px-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F1EC]">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-3 whitespace-nowrap text-[#66736D]">
                      {new Date(log.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                    <td className="py-2 px-3 font-medium">
                      {log.actor_name ?? 'System'} {log.actor_role ? `(${log.actor_role})` : ''}
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-[#0F513F]">{log.action}</td>
                    <td className="py-2 px-3">{log.entity_type}</td>
                    <td className="py-2 px-3 text-[#66736D]">{log.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </main>

      {toast && (
        <div className="ga-toast fixed top-20 left-1/2 z-50 rounded-xl bg-[#18231F] text-white px-4 py-2.5 text-xs font-bold shadow-lg flex items-center gap-2 max-w-[92vw]">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8F7F2] p-6 max-w-6xl mx-auto">
          <div className="h-48 ga-shimmer rounded-2xl" />
        </div>
      }
    >
      <AdminDashboardInner />
    </Suspense>
  );
}
