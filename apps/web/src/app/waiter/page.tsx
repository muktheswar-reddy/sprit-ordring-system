'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  Check,
  X,
  Clock,
  AlertTriangle,
  Users,
  ArrowLeftRight,
  LogOut,
  WifiOff,
  RotateCcw,
} from 'lucide-react';
import { formatINR } from '@ga/shared';
import { apiFetch } from '@/lib/api';
import { useRealtime } from '@/lib/useRealtime';

interface OrderCard {
  id: string;
  sessionId: string;
  tableCode: string;
  tableLabel: string;
  roundNumber: number;
  state: string;
  note: string;
  subtotalPaise: number;
  dinerCount: number;
  isNewDevice: boolean;
  handledByName: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    name: string;
    variant: string | null;
    spice: string;
    cookingNote: string;
    qty: number;
    stationName: string;
  }>;
}

interface BenchGridItem {
  id: string;
  code: string;
  label: string;
  capacity: number;
  sessionId: string | null;
  gridState: 'EMPTY' | 'PENDING' | 'ACTIVE' | 'BILL_REQUESTED';
  dinerCount: number | null;
  joinCode: string | null;
}

interface ServiceReq {
  id: string;
  table_code: string;
  table_label: string;
  type: string;
  created_at: string;
}

interface DashboardData {
  serverTime: string;
  tables: BenchGridItem[];
  pending: OrderCard[];
  preparing: OrderCard[];
  ready: OrderCard[];
  requests: ServiceReq[];
  counts: { pending: number; preparing: number; ready: number; requests: number };
}

export default function WaiterPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [tab, setTab] = useState<'PENDING' | 'PREPARING' | 'READY' | 'REQUESTS' | 'BENCHES'>('PENDING');
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [rejectModal, setRejectModal] = useState<OrderCard | null>(null);
  const [rejectReason, setRejectReason] = useState<'OUT_OF_STOCK' | 'TABLE_EMPTY' | 'DUPLICATE' | 'OTHER'>('OUT_OF_STOCK');

  // Move / merge modal
  const [moveSource, setMoveSource] = useState<BenchGridItem | null>(null);
  const [moveTargetId, setMoveTargetId] = useState('');
  const [moveMode, setMoveMode] = useState<'MOVE' | 'MERGE'>('MOVE');

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3000);
  };

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<DashboardData>('/api/waiter/dashboard');
      setData(res);
      setErr(null);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403) {
        setErr('Please sign in as Waiter, Cashier, or Owner.');
      } else {
        setErr(e instanceof Error ? e.message : 'Unable to load waiter queue.');
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { connected } = useRealtime('waiter', () => {
    if (alertsEnabled && typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(150);
    }
    void load();
  });

  const approve = async (orderId: string) => {
    try {
      await apiFetch(`/api/waiter/orders/${orderId}/approve`, { method: 'POST' });
      showToast('Approved & sent to kitchen!');
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not approve order.');
      await load();
    }
  };

  const reject = async () => {
    if (!rejectModal) return;
    try {
      await apiFetch(`/api/waiter/orders/${rejectModal.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason }),
      });
      setRejectModal(null);
      showToast('Order rejected.');
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not reject order.');
    }
  };

  const markServed = async (orderId: string) => {
    try {
      await apiFetch(`/api/waiter/orders/${orderId}/served`, { method: 'POST' });
      showToast('Marked as Served.');
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed.');
    }
  };

  const markReqDone = async (id: string) => {
    try {
      await apiFetch(`/api/waiter/requests/${id}/done`, { method: 'POST' });
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed.');
    }
  };

  const reopenBill = async (sessionId: string) => {
    try {
      await apiFetch(`/api/waiter/sessions/${sessionId}/reopen-bill`, { method: 'POST' });
      showToast('Bill reopened for ordering.');
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed.');
    }
  };

  const submitMoveMerge = async () => {
    if (!moveSource?.sessionId || !moveTargetId) return;
    try {
      await apiFetch('/api/waiter/tables/move-merge', {
        method: 'POST',
        body: JSON.stringify({
          sourceSessionId: moveSource.sessionId,
          targetTableId: moveTargetId,
          mode: moveMode,
        }),
      });
      setMoveSource(null);
      showToast(`Bench ${moveMode === 'MOVE' ? 'moved' : 'merged'}!`);
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Action failed.');
    }
  };

  if (err && !data) {
    return (
      <div className="min-h-screen bg-[#0E1726] text-white flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white text-[#17201C] p-6 text-center space-y-3">
          <AlertTriangle className="h-9 w-9 text-[#E8912D] mx-auto" />
          <h1 className="font-bold text-lg">Waiter Console</h1>
          <p className="text-sm text-[#5C6660]">{err}</p>
          <Link href="/staff/login" className="block w-full rounded-xl bg-[#0F5C43] py-3 text-sm font-bold text-white">
            Go to Staff Sign In
          </Link>
        </div>
      </div>
    );
  }

  const minsWaiting = (iso: string) => Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60000));

  return (
    <div className="min-h-screen bg-[#0E1726] text-white pb-20">
      {!connected && (
        <div className="bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-2 py-2">
          <WifiOff className="h-4 w-4" /> Reconnecting… polling every 10s
        </div>
      )}

      <header className="sticky top-0 z-20 bg-[#0E1726]/95 backdrop-blur border-b border-white/10 px-4 py-3">
        <div className="mx-auto max-w-4xl flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-extrabold text-base tracking-tight">Global Amaravati • Waiter Floor</h1>
            <p className="text-[11px] text-slate-400">Indoor • 10 Benches (B01–B10)</p>
          </div>
          <div className="flex items-center gap-2">
            {!alertsEnabled && (
              <button
                onClick={() => {
                  setAlertsEnabled(true);
                  showToast('Alerts enabled');
                }}
                className="rounded-xl bg-[#E8912D] px-3 py-1.5 text-xs font-bold text-[#17201C] flex items-center gap-1"
              >
                <Bell className="h-3.5 w-3.5" /> Enable alerts
              </button>
            )}
            <Link href="/" className="rounded-xl bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20">
              Home
            </Link>
            <button
              onClick={async () => {
                await apiFetch('/api/staff/logout', { method: 'POST' });
                window.location.href = '/staff/login';
              }}
              className="rounded-xl bg-white/10 p-1.5 hover:bg-white/20"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="mx-auto max-w-4xl mt-3 flex gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'PENDING', label: `Pending (${data?.counts.pending ?? 0})` },
            { id: 'PREPARING', label: `Preparing (${data?.counts.preparing ?? 0})` },
            { id: 'READY', label: `Ready (${data?.counts.ready ?? 0})` },
            { id: 'REQUESTS', label: `Requests (${data?.counts.requests ?? 0})` },
            { id: 'BENCHES', label: '10 Benches' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === t.id ? 'bg-[#0F5C43] text-white' : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-4 space-y-3">
        {tab === 'PENDING' && (
          <>
            {(data?.pending ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-8 text-center text-sm text-slate-400">
                No orders waiting for approval.
              </div>
            ) : (
              data!.pending.map((o) => {
                const mins = minsWaiting(o.createdAt);
                const urgent = mins >= 2;
                return (
                  <article
                    key={o.id}
                    className={`rounded-2xl bg-white text-[#17201C] p-4 space-y-3 shadow-sm ${
                      urgent ? 'ring-2 ring-red-500' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-extrabold text-base text-[#0F5C43]">
                          {o.tableLabel} ({o.tableCode})
                        </h2>
                        <p className="text-xs text-[#5C6660] flex items-center gap-2">
                          <Clock className={`h-3.5 w-3.5 ${urgent ? 'text-red-600' : ''}`} />
                          <span className={urgent ? 'text-red-600 font-bold' : ''}>
                            {mins}m waiting {urgent ? '• ESCALATED' : ''}
                          </span>
                          <span>•</span>
                          <Users className="h-3.5 w-3.5" /> {o.dinerCount} diners
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {o.roundNumber > 1 && (
                          <span className="rounded-full bg-[#E8912D]/20 text-[#9A580A] px-2.5 py-1 text-[10px] font-extrabold">
                            ROUND {o.roundNumber} - REPEAT ORDER
                          </span>
                        )}
                        {o.isNewDevice && (
                          <span className="rounded-full bg-sky-100 text-sky-800 px-2.5 py-1 text-[10px] font-extrabold">
                            New device
                          </span>
                        )}
                      </div>
                    </div>

                    <ul className="divide-y divide-[#F0EAE0] text-sm">
                      {o.items.map((it) => (
                        <li key={it.id} className="py-1.5">
                          <div className="font-semibold">
                            {it.qty}× {it.name} {it.variant ? `(${it.variant})` : ''}
                            <span className="ml-2 text-[10px] text-[#78827B] uppercase">{it.stationName}</span>
                          </div>
                          {it.cookingNote && (
                            <p className="text-xs font-bold text-[#9A580A] bg-[#E8912D]/15 rounded-lg px-2 py-0.5 inline-block mt-1">
                              Note: {it.cookingNote}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>

                    {o.note && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-900">
                        Order Note: {o.note}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1 gap-2">
                      <span className="text-sm font-extrabold">{formatINR(o.subtotalPaise)}</span>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setRejectModal(o)}
                          className="ga-tap min-h-[44px] rounded-xl bg-red-600 px-4 text-xs font-bold text-white flex items-center gap-1"
                        >
                          <X className="h-4 w-4" /> Reject
                        </button>
                        <button
                          onClick={() => void approve(o.id)}
                          className="ga-tap min-h-[44px] rounded-xl bg-[#0F5C43] px-5 text-xs font-bold text-white flex items-center gap-1"
                        >
                          <Check className="h-4 w-4" /> Approve to Kitchen
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </>
        )}

        {tab === 'PREPARING' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {(data?.preparing ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-8 text-center text-sm text-slate-400 sm:col-span-2">
                No orders currently cooking.
              </div>
            ) : (
              data!.preparing.map((o) => (
                <article key={o.id} className="rounded-2xl bg-white text-[#17201C] p-4 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="font-extrabold text-[#0F5C43]">{o.tableLabel} • R{o.roundNumber}</span>
                    <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[10px] font-bold">
                      {o.state}
                    </span>
                  </div>
                  <ul className="text-xs space-y-1">
                    {o.items.map((i) => (
                      <li key={i.id}>{i.qty}× {i.name}</li>
                    ))}
                  </ul>
                </article>
              ))
            )}
          </div>
        )}

        {tab === 'READY' && (
          <div className="space-y-3">
            {(data?.ready ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-8 text-center text-sm text-slate-400">
                No dishes waiting to be served.
              </div>
            ) : (
              data!.ready.map((o) => (
                <article key={o.id} className="rounded-2xl bg-white text-[#17201C] p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-extrabold text-[#0F5C43]">{o.tableLabel} • Round {o.roundNumber}</div>
                    <p className="text-xs text-[#5C6660] mt-0.5">
                      {o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
                    </p>
                  </div>
                  <button
                    onClick={() => void markServed(o.id)}
                    className="ga-tap min-h-[44px] rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white"
                  >
                    Mark Served
                  </button>
                </article>
              ))
            )}
          </div>
        )}

        {tab === 'REQUESTS' && (
          <div className="space-y-2.5">
            {(data?.requests ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-8 text-center text-sm text-slate-400">
                No active guest requests.
              </div>
            ) : (
              data!.requests.map((r) => (
                <div key={r.id} className="rounded-2xl bg-white text-[#17201C] p-4 flex items-center justify-between">
                  <div>
                    <div className="font-extrabold text-sm">{r.table_label} ({r.table_code})</div>
                    <div className="text-xs text-[#9A580A] font-bold">{r.type.replace(/_/g, ' ')}</div>
                  </div>
                  <button
                    onClick={() => void markReqDone(r.id)}
                    className="ga-tap min-h-[40px] rounded-xl bg-[#0F5C43] px-4 text-xs font-bold text-white"
                  >
                    Done
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'BENCHES' && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {(data?.tables ?? []).map((b) => {
              const style =
                b.gridState === 'BILL_REQUESTED'
                  ? 'bg-amber-100 border-amber-400 text-amber-950'
                  : b.gridState === 'PENDING'
                    ? 'bg-orange-100 border-orange-400 text-orange-950'
                    : b.gridState === 'ACTIVE'
                      ? 'bg-emerald-100 border-emerald-500 text-emerald-950'
                      : 'bg-white text-[#17201C] border-transparent';
              return (
                <div key={b.id} className={`rounded-2xl border p-3.5 space-y-2 ${style}`}>
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="font-extrabold text-sm">{b.label}</div>
                      <div className="text-[11px] opacity-75">{b.code} • {b.capacity} seats</div>
                    </div>
                  </div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider">{b.gridState.replace('_', ' ')}</div>
                  {b.joinCode && (
                    <div className="text-[11px] font-mono font-bold bg-black/10 rounded px-2 py-0.5 inline-block">
                      Code: {b.joinCode}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1 pt-1">
                    {b.sessionId && (
                      <button
                        onClick={() => {
                          setMoveSource(b);
                          setMoveTargetId('');
                        }}
                        className="rounded-lg bg-black/10 px-2 py-1 text-[10px] font-bold flex items-center gap-1"
                      >
                        <ArrowLeftRight className="h-3 w-3" /> Move/Merge
                      </button>
                    )}
                    {b.sessionId && b.gridState === 'BILL_REQUESTED' && (
                      <button
                        onClick={() => void reopenBill(b.sessionId!)}
                        className="rounded-lg bg-black/10 px-2 py-1 text-[10px] font-bold flex items-center gap-1"
                      >
                        <RotateCcw className="h-3 w-3" /> Reopen
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Reject Modal */}
      {rejectModal && (
        <div
          onClick={() => setRejectModal(null)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ga-sheet-panel w-full max-w-sm rounded-2xl bg-white text-[#17201C] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="font-bold text-base">Reject {rejectModal.tableLabel} Order</h3>
            <select
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value as typeof rejectReason)}
              className="w-full min-h-[44px] rounded-xl border border-[#DDD5C1] px-3 text-sm"
            >
              <option value="OUT_OF_STOCK">Out of stock</option>
              <option value="TABLE_EMPTY">Bench empty</option>
              <option value="DUPLICATE">Duplicate order</option>
              <option value="OTHER">Other reason</option>
            </select>
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejectModal(null)} className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button onClick={() => void reject()} className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white">
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move/Merge Modal */}
      {moveSource && (
        <div
          onClick={() => setMoveSource(null)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ga-sheet-panel w-full max-w-sm rounded-2xl bg-white text-[#17201C] p-5 space-y-3 shadow-2xl"
          >
            <h3 className="font-bold text-base">Move or Merge {moveSource.label}</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setMoveMode('MOVE')}
                className={`rounded-xl py-2 text-xs font-bold border ${moveMode === 'MOVE' ? 'bg-[#0F5C43] text-white' : ''}`}
              >
                Move to Empty
              </button>
              <button
                onClick={() => setMoveMode('MERGE')}
                className={`rounded-xl py-2 text-xs font-bold border ${moveMode === 'MERGE' ? 'bg-[#0F5C43] text-white' : ''}`}
              >
                Merge into Active
              </button>
            </div>
            <select
              value={moveTargetId}
              onChange={(e) => setMoveTargetId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#DDD5C1] px-3 text-sm"
            >
              <option value="">Select target bench...</option>
              {(data?.tables ?? [])
                .filter((t) => t.id !== moveSource.id)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} ({t.gridState})
                  </option>
                ))}
            </select>
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => setMoveSource(null)} className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button onClick={() => void submitMoveMerge()} className="rounded-xl bg-[#0F5C43] px-4 py-2 text-xs font-bold text-white">
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#0F5C43] text-white px-4 py-2.5 text-xs font-bold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
