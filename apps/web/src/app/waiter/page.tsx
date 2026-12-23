'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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
  Download,
  RefreshCw,
  Volume2,
  KeyRound,
  Settings,
} from 'lucide-react';
import { formatINR, spokenTableName, spokenSessionSuffix } from '@ga/shared';
import { apiFetch } from '@/lib/api';
import { useRealtime, type RealtimeEventPayload } from '@/lib/useRealtime';
import { useScopedPwa } from '@/lib/usePwaInstall';
import { alertEngine, subscribeToWebPush } from '@/lib/alerts';

interface OrderCard {
  id: string;
  sessionId: string;
  sessionCode: string;
  sessionLabel: string;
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
  readyCount: number;
  pendingPrepCount: number;
  isPartiallyReady: boolean;
  isFullyReady: boolean;
  items: Array<{
    id: string;
    name: string;
    variant: string | null;
    spice: string;
    cookingNote: string;
    unitPricePaise: number;
    lineTotalPaise: number;
    qty: number;
    stationName: string;
    stationState: string;
  }>;
}

interface SessionSummary {
  sessionId: string;
  sessionCode: string;
  sessionLabel: string;
  state: string;
  gridState: string;
  dinerCount: number;
  joinCode: string | null;
}

interface BenchGridItem {
  id: string;
  code: string;
  label: string;
  capacity: number;
  sessionId: string | null;
  sessionCode: string | null;
  gridState: 'EMPTY' | 'PENDING' | 'PREPARING' | 'READY' | 'ACTIVE' | 'BILL_REQUESTED';
  dinerCount: number | null;
  joinCode: string | null;
  multipleSessions: boolean;
  sessions: SessionSummary[];
}

interface ServiceReq {
  id: string;
  session_code: string | null;
  table_code: string;
  table_label: string;
  type: string;
  status: string;
  acknowledged_at: string | null;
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
  const pwa = useScopedPwa({ swUrl: '/waiter/sw.js', scope: '/waiter/' });

  const [data, setData] = useState<DashboardData | null>(null);
  const [tab, setTab] = useState<'PENDING' | 'READY' | 'BENCHES' | 'REQUESTS' | 'SETTINGS'>('PENDING');
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [callVoiceOn, setCallVoiceOn] = useState(true);
  const [notifPerm, setNotifPerm] = useState<string>('default');
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [rejectModal, setRejectModal] = useState<OrderCard | null>(null);
  const [rejectReason, setRejectReason] = useState<'OUT_OF_STOCK' | 'TABLE_EMPTY' | 'DUPLICATE' | 'OTHER'>('OUT_OF_STOCK');

  const [moveSource, setMoveSource] = useState<{ sessionId: string; label: string } | null>(null);
  const [moveTargetId, setMoveTargetId] = useState('');
  const [moveMode, setMoveMode] = useState<'MOVE' | 'MERGE'>('MOVE');

  const prefsRef = useRef({ soundOn, callVoiceOn, alertsEnabled });
  prefsRef.current = { soundOn, callVoiceOn, alertsEnabled };

  useEffect(() => {
    setNotifPerm(alertEngine.getNotificationPermission());
    const t = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<DashboardData>('/api/waiter/dashboard');
      setData(res);
      setErr(null);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403) {
        setErr('Please sign in as Waiter or Owner.');
      } else {
        setErr(e instanceof Error ? e.message : 'Unable to load waiter floor.');
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Strict Waiter Notification & Voice Policy (PDF §10, p.27)
  const handleRealtime = useCallback(
    (eventName?: string, payload?: RealtimeEventPayload) => {
      if (eventName === 'order_placed' && payload?.orderId) {
        const tag = `waiter-new-${payload.orderId}`;
        showToast(`New Order • ${payload.tableCode ?? ''} (${payload.sessionCode ?? ''}) Round ${payload.roundNumber ?? 1}`);
        if (prefsRef.current.soundOn) alertEngine.playChime('NEW_ORDER', 0.75);
        alertEngine.showDeviceNotification(
          `New Order • ${payload.tableCode ?? ''} (${payload.sessionCode ?? ''})`,
          'Waiting for waiter approval.',
          tag,
        );
        // STRICT POLICY: NO spoken announcement for new orders
      } else if (eventName === 'order_ready' && payload?.orderId) {
        const tag = `waiter-ready-${payload.orderId}-${payload.allReady ? 'all' : 'part'}`;
        showToast(
          `${payload.allReady ? 'Order Ready' : 'Item Ready'} • ${payload.tableLabel ?? payload.tableCode ?? ''} (${payload.sessionCode ?? ''})`,
        );
        if (prefsRef.current.soundOn) alertEngine.playChime('READY', 0.8);
        alertEngine.showDeviceNotification(
          `${payload.allReady ? 'Order Ready' : 'Partially Ready'} • ${payload.tableLabel ?? ''}`,
          'Dishes ready to serve.',
          tag,
        );
        // STRICT POLICY: NO spoken announcement for food ready
      } else if (eventName === 'service_request' && payload?.type) {
        const isCallWaiter = payload.type === 'CALL_WAITER';
        const isBill = payload.type === 'REQUEST_BILL';
        const tag = `waiter-sr-${payload.requestId ?? Date.now()}`;

        if (isCallWaiter) {
          const text =
            payload.speakText ||
            `Attention. ${spokenTableName(payload.tableCode ?? '', payload.tableLabel)}${spokenSessionSuffix(payload.sessionCode)} is requesting waiter assistance.`;
          showToast(`Call Waiter • ${payload.tableLabel ?? payload.tableCode ?? ''} (${payload.sessionCode ?? ''})`);
          if (prefsRef.current.soundOn) alertEngine.playChime('CALL_WAITER', 0.95);
          if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([200, 100, 200]);
          alertEngine.showDeviceNotification(
            `Call Waiter • ${payload.tableLabel ?? ''} (${payload.sessionCode ?? ''})`,
            'Customer requested assistance.',
            tag,
          );
          // STRICT POLICY: Spoken announcement ONLY for Call Waiter!
          if (prefsRef.current.callVoiceOn) {
            alertEngine.enqueueSpeech(tag, text, { rate: 0.95, volume: 1 });
          }
        } else if (isBill) {
          showToast(`Bill Requested • ${payload.tableLabel ?? payload.tableCode ?? ''} (${payload.sessionCode ?? ''})`);
          if (prefsRef.current.soundOn) alertEngine.playChime('BILL_REQUEST', 0.6);
          alertEngine.showDeviceNotification(
            `Bill Requested • ${payload.tableLabel ?? ''}`,
            'Customer requested the final bill.',
            tag,
          );
          // NO speech for bill request
        } else {
          showToast(`Water Requested • ${payload.tableLabel ?? payload.tableCode ?? ''}`);
          if (prefsRef.current.soundOn) alertEngine.playChime('BILL_REQUEST', 0.55);
          // NO speech
        }
      } else if (eventName === 'order_cancelled') {
        showToast('Order updated or cancelled.');
      }

      void load();
    },
    [load, showToast],
  );

  const { connected } = useRealtime('waiter', handleRealtime, () => {
    showToast('Reconnected — floor state refreshed.');
  });

  const enableAlerts = async () => {
    alertEngine.unlock();
    setAlertsEnabled(true);
    setSoundOn(true);
    setCallVoiceOn(true);
    alertEngine.playChime('NEW_ORDER', 0.6);

    if (alertEngine.isNotificationSupported() && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        setNotifPerm(perm);
      } catch {
        setNotifPerm('denied');
      }
    }

    try {
      const cfg = await apiFetch<{ webPushEnabled: boolean; vapidPublicKey: string | null }>('/api/pwa/public-config');
      if (cfg.webPushEnabled && cfg.vapidPublicKey) {
        await subscribeToWebPush('waiter', '/waiter/', cfg.vapidPublicKey, {
          soundEnabled: true,
          voiceEnabled: true,
        });
      }
    } catch {
      // Optional Web Push
    }
    showToast('Alerts, sound & Call Waiter voice enabled.');
  };

  const approve = async (orderId: string) => {
    try {
      await apiFetch(`/api/waiter/orders/${orderId}/approve`, { method: 'POST' });
      showToast('Approved & routed to kitchen stations!');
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
      const res = await apiFetch<{ fullyServed: boolean }>(`/api/waiter/orders/${orderId}/served`, {
        method: 'POST',
      });
      showToast(res.fullyServed ? 'Order marked Served.' : 'Ready items marked Served (remaining items still cooking).');
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to mark served.');
    }
  };

  const acknowledgeReq = async (id: string) => {
    try {
      await apiFetch(`/api/waiter/requests/${id}/acknowledge`, { method: 'POST' });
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

  const rotateSessionPin = async (sessionId: string, sessionCode: string) => {
    try {
      const res = await apiFetch<{ joinCode: string }>(`/api/waiter/sessions/${sessionId}/rotate-pin`, {
        method: 'POST',
      });
      showToast(`New PIN for ${sessionCode}: ${res.joinCode}`);
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not rotate PIN.');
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
    if (!moveSource || !moveTargetId) return;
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
      showToast(`Session ${moveMode === 'MOVE' ? 'moved' : 'merged'}!`);
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Action failed.');
    }
  };

  if (err && !data) {
    return (
      <div className="min-h-screen bg-[#F8F7F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-3xl bg-white border border-[#E2E5DF] p-6 text-center space-y-3 shadow-sm">
          <AlertTriangle className="h-9 w-9 text-[#B7791F] mx-auto" />
          <h1 className="font-extrabold text-lg text-[#18231F]">Global Amaravati Waiter</h1>
          <p className="text-sm text-[#66736D]">{err}</p>
          <Link
            href="/staff/login?next=/waiter"
            className="ga-tap block w-full min-h-[48px] leading-[48px] rounded-2xl bg-[#0F513F] text-sm font-bold text-white"
          >
            Waiter Sign In
          </Link>
        </div>
      </div>
    );
  }

  const minsWaiting = (iso: string) => Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60000));

  return (
    <div className="min-h-screen bg-[#F8F7F2] text-[#18231F] pb-20 safe-bottom">
      {!connected && (
        <div className="bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-2 py-2 px-3">
          <WifiOff className="h-4 w-4 shrink-0" /> Reconnecting… polling every 10s
        </div>
      )}

      {pwa.hasUpdate && (
        <div className="bg-[#E7F3EC] border-b border-[#0F513F]/20 text-[#0F513F] text-xs font-bold flex items-center justify-center gap-3 py-2 px-3">
          <span>A new Waiter App version is ready.</span>
          <button
            type="button"
            onClick={pwa.applyUpdate}
            className="rounded-lg bg-[#0F513F] text-white px-3 py-1 inline-flex items-center gap-1"
          >
            <RefreshCw className="h-3 w-3" /> Update
          </button>
        </div>
      )}

      {/* Light-theme Header matching Owner Dashboard identity (NO owner dashboard nav!) */}
      <header className="sticky top-0 z-20 bg-white border-b border-[#E2E5DF] px-4 py-3 safe-top">
        <div className="mx-auto max-w-4xl flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F513F] text-white font-extrabold text-xs">
              GA
            </div>
            <div>
              <h1 className="font-extrabold text-sm sm:text-base text-[#18231F] flex items-center gap-1.5">
                Global Amaravati • Waiter
                <span className={`h-2 w-2 rounded-full ${connected ? 'bg-[#16834F]' : 'bg-[#C83C3C]'}`} />
              </h1>
              <p className="text-[11px] text-[#66736D]">
                Indoor • {data?.tables.length ?? 10} Tables
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pwa.canInstallNative && !pwa.isInstalled && (
              <button
                type="button"
                onClick={() => void pwa.promptInstall()}
                className="ga-tap min-h-[38px] rounded-xl bg-[#E7F3EC] text-[#0F513F] px-3 text-xs font-bold inline-flex items-center gap-1"
              >
                <Download className="h-3.5 w-3.5" /> Install
              </button>
            )}
            {!alertsEnabled && (
              <button
                type="button"
                onClick={() => void enableAlerts()}
                className="ga-tap min-h-[38px] rounded-xl bg-[#0F513F] px-3 text-xs font-bold text-white inline-flex items-center gap-1"
              >
                <Bell className="h-3.5 w-3.5" /> Enable alerts
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await apiFetch('/api/staff/logout', { method: 'POST' });
                window.location.href = '/staff/login?next=/waiter';
              }}
              aria-label="Sign out"
              className="ga-tap min-h-[38px] min-w-[38px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] flex items-center justify-center"
            >
              <LogOut className="h-4 w-4 text-[#18231F]" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto max-w-4xl mt-3 flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { id: 'PENDING', label: `Pending (${data?.counts.pending ?? 0})` },
            { id: 'READY', label: `Ready (${data?.ready.length ?? 0})` },
            { id: 'BENCHES', label: 'Tables' },
            { id: 'REQUESTS', label: `Requests (${data?.counts.requests ?? 0})` },
            { id: 'SETTINGS', label: 'Settings' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`ga-tap shrink-0 min-h-[40px] rounded-xl px-3.5 text-xs font-bold ${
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

      <main className="mx-auto max-w-4xl px-4 pt-4 space-y-4">
        {/* Pending Orders (Reference Image 4 layout in light forest-green theme) */}
        {tab === 'PENDING' && (
          <div className="space-y-3">
            {(data?.pending ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-10 text-center text-sm text-[#66736D]">
                No orders waiting for approval.
              </div>
            ) : (
              data!.pending.map((o) => {
                const mins = minsWaiting(o.createdAt);
                const urgent = mins >= 2;
                return (
                  <article
                    key={o.id}
                    className={`rounded-2xl bg-white border-2 p-4 sm:p-5 space-y-3 shadow-sm ${
                      urgent ? 'border-[#C83C3C]' : 'border-[#E2E5DF]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h2 className="font-extrabold text-base text-[#0F513F] flex items-center gap-2">
                          {o.tableLabel} ({o.tableCode})
                          <span className="rounded-md bg-[#E7F3EC] px-2 py-0.5 font-mono text-xs text-[#0F513F]">
                            {o.sessionCode}
                          </span>
                        </h2>
                        <p className="text-xs text-[#66736D] flex items-center gap-2 mt-0.5">
                          <Clock className={`h-3.5 w-3.5 ${urgent ? 'text-[#C83C3C]' : ''}`} />
                          <span className={urgent ? 'text-[#C83C3C] font-bold' : ''}>
                            {mins}m waiting {urgent ? '• ESCALATED' : ''}
                          </span>
                          <span>•</span>
                          <Users className="h-3.5 w-3.5" /> {o.dinerCount} diners
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {o.roundNumber > 1 && (
                          <span className="rounded-full bg-amber-100 text-[#B7791F] px-2.5 py-1 text-[10px] font-extrabold">
                            ROUND {o.roundNumber} - REPEAT ORDER
                          </span>
                        )}
                        {o.isNewDevice && (
                          <span className="rounded-full bg-sky-50 text-sky-700 border border-sky-200 px-2.5 py-1 text-[10px] font-extrabold">
                            New device
                          </span>
                        )}
                      </div>
                    </div>

                    <ul className="divide-y divide-[#F0F1EC] text-sm">
                      {o.items.map((it) => (
                        <li key={it.id} className="py-2 flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-[#18231F]">
                              {it.qty}× {it.name} {it.variant ? `(${it.variant})` : ''} —{' '}
                              <span className="tabular-nums">{formatINR(it.lineTotalPaise)}</span>
                            </div>
                            {it.cookingNote && (
                              <p className="text-xs font-bold text-[#B7791F] bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 inline-block mt-1">
                                Note: {it.cookingNote}
                              </p>
                            )}
                          </div>
                          <span className="shrink-0 text-[11px] font-semibold text-[#66736D]">
                            {it.stationName}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {o.note && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-bold text-[#B7791F]">
                        Order Note: {o.note}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <span className="text-base font-extrabold text-[#18231F] tabular-nums">
                        {formatINR(o.subtotalPaise)}
                      </span>
                      <div className="flex gap-3">
                        <button
                          type="button"
                          onClick={() => setRejectModal(o)}
                          className="ga-tap min-h-[46px] rounded-xl bg-red-50 border border-red-200 px-5 text-xs font-bold text-[#C83C3C] flex items-center gap-1.5"
                        >
                          <X className="h-4 w-4" /> Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void approve(o.id)}
                          className="ga-tap min-h-[46px] rounded-xl bg-[#0F513F] hover:bg-[#103F32] px-5 text-xs font-bold text-white flex items-center gap-1.5"
                        >
                          <Check className="h-4 w-4" /> Approve to Kitchen
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* Ready Orders (distinguishes Partially Ready vs Fully Ready) */}
        {tab === 'READY' && (
          <div className="space-y-3">
            {(data?.ready ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-10 text-center text-sm text-[#66736D]">
                No dishes waiting to be served.
              </div>
            ) : (
              data!.ready.map((o) => (
                <article
                  key={o.id}
                  className="rounded-2xl bg-white border border-[#E2E5DF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-sm text-[#0F513F]">
                        {o.tableLabel} ({o.sessionCode}) • Round {o.roundNumber}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          o.isPartiallyReady
                            ? 'bg-amber-100 text-[#B7791F]'
                            : 'bg-[#E7F3EC] text-[#16834F]'
                        }`}
                      >
                        {o.isPartiallyReady ? 'PARTIALLY READY' : 'FULLY READY'}
                      </span>
                    </div>
                    <ul className="text-xs text-[#66736D] space-y-0.5">
                      {o.items.map((i) => (
                        <li key={i.id}>
                          <b className={i.stationState === 'READY' ? 'text-[#16834F]' : ''}>
                            {i.qty}× {i.name}
                          </b>{' '}
                          <span className="text-[10px] uppercase">({i.stationState})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => void markServed(o.id)}
                    className="ga-tap min-h-[46px] shrink-0 rounded-xl bg-[#0F513F] px-5 text-xs font-bold text-white"
                  >
                    {o.isPartiallyReady ? 'Serve Ready Items' : 'Mark Served'}
                  </button>
                </article>
              ))
            )}
          </div>
        )}

        {/* Table Overview (supports multiple independent sessions per physical table!) */}
        {tab === 'BENCHES' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(data?.tables ?? []).map((b) => {
              const badgeCls =
                b.gridState === 'READY'
                  ? 'bg-[#E7F3EC] text-[#16834F]'
                  : b.gridState === 'BILL_REQUESTED'
                    ? 'bg-amber-100 text-[#B7791F]'
                    : b.gridState === 'PENDING'
                      ? 'bg-orange-100 text-[#B7791F]'
                      : b.gridState === 'PREPARING'
                        ? 'bg-sky-50 text-sky-700'
                        : b.gridState === 'ACTIVE'
                          ? 'bg-[#E7F3EC] text-[#0F513F]'
                          : 'bg-[#F0EFE9] text-[#66736D]';
              return (
                <div
                  key={b.id}
                  className="rounded-2xl bg-white border border-[#E2E5DF] p-4 space-y-3 shadow-sm"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-extrabold text-sm text-[#18231F]">{b.label}</div>
                      <div className="text-[11px] text-[#66736D]">
                        {b.code} • {b.capacity} seats
                      </div>
                    </div>
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${badgeCls}`}>
                      {b.gridState.replace('_', ' ')}
                    </span>
                  </div>

                  {b.multipleSessions && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-[10px] font-bold text-[#B7791F]">
                      Multiple active billing sessions ({b.sessions.length})
                    </div>
                  )}

                  {b.sessions.length === 0 ? (
                    <div className="text-xs text-[#66736D]">Available</div>
                  ) : (
                    <div className="space-y-2">
                      {b.sessions.map((s) => (
                        <div
                          key={s.sessionId}
                          className="rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-2.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-mono font-bold text-[#0F513F]">{s.sessionCode}</span>
                            <span className="text-[10px] font-semibold text-[#66736D]">
                              {s.gridState}
                            </span>
                          </div>
                          {s.joinCode && (
                            <div className="text-[11px] font-mono text-[#18231F]">
                              PIN: <b>{s.joinCode}</b>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => void rotateSessionPin(s.sessionId, s.sessionCode)}
                              className="rounded-lg border border-[#E2E5DF] bg-white px-2 py-1 text-[10px] font-bold inline-flex items-center gap-1"
                            >
                              <KeyRound className="h-3 w-3" /> Rotate PIN
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMoveSource({ sessionId: s.sessionId, label: `${b.label} (${s.sessionCode})` });
                                setMoveTargetId('');
                              }}
                              className="rounded-lg border border-[#E2E5DF] bg-white px-2 py-1 text-[10px] font-bold inline-flex items-center gap-1"
                            >
                              <ArrowLeftRight className="h-3 w-3" /> Move
                            </button>
                            {s.state === 'BILL_REQUESTED' && (
                              <button
                                type="button"
                                onClick={() => void reopenBill(s.sessionId)}
                                className="rounded-lg border border-[#E2E5DF] bg-white px-2 py-1 text-[10px] font-bold inline-flex items-center gap-1"
                              >
                                <RotateCcw className="h-3 w-3" /> Reopen
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Customer Service Requests (Call Waiter, Water, Bill) */}
        {tab === 'REQUESTS' && (
          <div className="space-y-2.5">
            {(data?.requests ?? []).length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#E2E5DF] p-10 text-center text-sm text-[#66736D]">
                No active customer requests.
              </div>
            ) : (
              data!.requests.map((r) => (
                <div
                  key={r.id}
                  className="rounded-2xl bg-white border border-[#E2E5DF] p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm"
                >
                  <div>
                    <div className="font-extrabold text-sm text-[#18231F]">
                      {r.table_label} ({r.session_code ?? r.table_code})
                    </div>
                    <div className="text-xs font-bold text-[#B7791F] mt-0.5">
                      {r.type.replace(/_/g, ' ')} {r.status === 'ACKNOWLEDGED' ? '• Acknowledged' : ''}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {r.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={() => void acknowledgeReq(r.id)}
                        className="ga-tap min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-4 text-xs font-bold"
                      >
                        Acknowledge
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void markReqDone(r.id)}
                      className="ga-tap min-h-[42px] rounded-xl bg-[#0F513F] px-4 text-xs font-bold text-white"
                    >
                      Mark Attended
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Waiter Alert Settings */}
        {tab === 'SETTINGS' && (
          <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-sm max-w-xl">
            <div className="flex items-center gap-2">
              <Settings className="h-5 w-5 text-[#0F513F]" />
              <h2 className="font-bold text-base">Waiter Alert &amp; Voice Policy Settings</h2>
            </div>
            <p className="text-xs text-[#66736D]">
              New orders, ready dishes, and bill requests play a chime with <b>no speech</b>. Spoken announcements are strictly reserved for <b>Call Waiter</b> requests.
            </p>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <span className="font-bold">Notification Permission</span>
                <span className="font-mono font-bold text-[#0F513F]">{notifPerm}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <span className="font-bold">Connection Status</span>
                <span className={`font-bold ${connected ? 'text-[#16834F]' : 'text-[#C83C3C]'}`}>
                  {connected ? 'Live (Socket.IO)' : 'Reconnecting'}
                </span>
              </div>
              <label className="flex items-center justify-between rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <span className="font-bold">Notification Sounds</span>
                <input
                  type="checkbox"
                  checked={soundOn}
                  onChange={(e) => setSoundOn(e.target.checked)}
                  className="h-4 w-4 accent-[#0F513F]"
                />
              </label>
              <label className="flex items-center justify-between rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <span className="font-bold">Call Waiter Spoken Announcements</span>
                <input
                  type="checkbox"
                  checked={callVoiceOn}
                  onChange={(e) => setCallVoiceOn(e.target.checked)}
                  className="h-4 w-4 accent-[#0F513F]"
                />
              </label>
            </div>
            {notifPerm === 'denied' && (
              <p className="text-[11px] text-[#B7791F] bg-amber-50 border border-amber-200 rounded-xl p-3">
                Browser notifications are blocked. In-app alerts remain visible. To enable system notifications, open your browser site settings and allow Notifications.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void enableAlerts()}
                className="ga-tap min-h-[42px] rounded-xl bg-[#0F513F] text-white px-4 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Bell className="h-3.5 w-3.5" /> Enable Alerts
              </button>
              <button
                type="button"
                onClick={() => alertEngine.playChime('READY', 0.8)}
                className="ga-tap min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-4 text-xs font-bold"
              >
                Test Sound
              </button>
              <button
                type="button"
                onClick={() =>
                  alertEngine.enqueueSpeech(
                    'waiter-test-voice',
                    'Attention. Table 4 is requesting waiter assistance.',
                    { rate: 0.95, volume: 1, bypassDedupe: true },
                  )
                }
                className="ga-tap min-h-[42px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-4 text-xs font-bold inline-flex items-center gap-1"
              >
                <Volume2 className="h-3.5 w-3.5" /> Test Call Voice
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Reject Modal */}
      {rejectModal && (
        <div
          onClick={() => setRejectModal(null)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-center justify-center bg-[#18231F]/40 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ga-sheet-panel w-full max-w-sm rounded-3xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-xl"
          >
            <h3 className="font-bold text-base">
              Reject {rejectModal.tableLabel} ({rejectModal.sessionCode})
            </h3>
            <select
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value as typeof rejectReason)}
              className="w-full min-h-[44px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 text-sm"
            >
              <option value="OUT_OF_STOCK">Out of stock</option>
              <option value="TABLE_EMPTY">Bench empty</option>
              <option value="DUPLICATE">Duplicate order</option>
              <option value="OTHER">Other reason</option>
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="rounded-xl bg-[#F0EFE9] px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void reject()}
                className="rounded-xl bg-[#C83C3C] px-4 py-2 text-xs font-bold text-white"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move / Merge Modal */}
      {moveSource && (
        <div
          onClick={() => setMoveSource(null)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-center justify-center bg-[#18231F]/40 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ga-sheet-panel w-full max-w-sm rounded-3xl bg-white border border-[#E2E5DF] p-5 space-y-3 shadow-xl"
          >
            <h3 className="font-bold text-base">Move or Merge {moveSource.label}</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMoveMode('MOVE')}
                className={`rounded-xl py-2.5 text-xs font-bold border ${
                  moveMode === 'MOVE' ? 'bg-[#0F513F] text-white border-[#0F513F]' : 'border-[#E2E5DF]'
                }`}
              >
                Move to Empty
              </button>
              <button
                type="button"
                onClick={() => setMoveMode('MERGE')}
                className={`rounded-xl py-2.5 text-xs font-bold border ${
                  moveMode === 'MERGE' ? 'bg-[#0F513F] text-white border-[#0F513F]' : 'border-[#E2E5DF]'
                }`}
              >
                Merge into Active
              </button>
            </div>
            <select
              value={moveTargetId}
              onChange={(e) => setMoveTargetId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 text-sm"
            >
              <option value="">Select target table...</option>
              {(data?.tables ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} ({t.gridState})
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMoveSource(null)}
                className="rounded-xl bg-[#F0EFE9] px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitMoveMerge()}
                className="rounded-xl bg-[#0F513F] px-4 py-2 text-xs font-bold text-white"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="ga-toast fixed top-20 left-1/2 z-50 rounded-xl bg-[#18231F] text-white px-4 py-2.5 text-xs font-bold shadow-lg max-w-[92vw]">
          {toast}
        </div>
      )}
    </div>
  );
}
