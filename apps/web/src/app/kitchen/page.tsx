'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Flame,
  Check,
  AlertTriangle,
  WifiOff,
  RotateCcw,
  Volume2,
  VolumeX,
  LogOut,
  Download,
  RefreshCw,
  Bell,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { spokenTableName, spokenSessionSuffix } from '@ga/shared';
import { apiFetch } from '@/lib/api';
import { useRealtime, type RealtimeEventPayload } from '@/lib/useRealtime';
import { useScopedPwa } from '@/lib/usePwaInstall';
import { alertEngine, subscribeToWebPush } from '@/lib/alerts';

interface TicketItem {
  id: string;
  stationCode: string;
  stationName: string;
  name: string;
  variant: string | null;
  spice: string;
  cookingNote: string;
  qty: number;
  stationState: string;
}

interface Ticket {
  id: string;
  sessionCode: string;
  sessionLabel: string;
  tableCode: string;
  tableLabel: string;
  roundNumber: number;
  state: string;
  note: string;
  waiterName: string;
  approvedAt: string;
  preparingAt: string | null;
  items: TicketItem[];
}

interface KitchenData {
  serverTime: string;
  stations: Array<{ id: string; code: string; name: string }>;
  tickets: Ticket[];
  menuStock: Array<{ id: string; name: string; sold_out: boolean }>;
}

export default function KitchenPage() {
  const pwa = useScopedPwa({ swUrl: '/kitchen/sw.js', scope: '/kitchen/' });

  const [data, setData] = useState<KitchenData | null>(null);
  const [station, setStation] = useState('ALL');
  const [alertsUnlocked, setAlertsUnlocked] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [voiceOn, setVoiceOn] = useState(true);
  const [volume, setVolume] = useState(0.9);
  const [speechRate, setSpeechRate] = useState(0.95);
  const [voiceName, setVoiceName] = useState('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [showStock, setShowStock] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>('default');
  const [nowMs, setNowMs] = useState(Date.now());
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [undoOrderId, setUndoOrderId] = useState<string | null>(null);
  const [highlightOrderId, setHighlightOrderId] = useState<string | null>(null);

  const initialLoadDoneRef = useRef(false);
  const stationRef = useRef(station);
  const prefsRef = useRef({ soundOn, voiceOn, volume, speechRate, voiceName, alertsUnlocked });
  stationRef.current = station;
  prefsRef.current = { soundOn, voiceOn, volume, speechRate, voiceName, alertsUnlocked };

  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setNotifPerm(alertEngine.getNotificationPermission());
    const loadVoices = () => setVoices(alertEngine.getAvailableVoices());
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
      return () => window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    }
    return undefined;
  }, []);

  // Keep screen awake & restore when tab becomes visible again
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const acquire = () => {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        (navigator as unknown as { wakeLock: { request: (t: string) => Promise<typeof lock> } }).wakeLock
          .request('screen')
          .then((wl) => {
            lock = wl;
          })
          .catch(() => {});
      }
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<KitchenData>('/api/kitchen/tickets');
      // On initial load, mark existing tickets as already seen so refresh never replays old speech
      if (!initialLoadDoneRef.current) {
        for (const t of res.tickets) {
          alertEngine.markSeen(`kds-order-${t.id}`);
        }
        initialLoadDoneRef.current = true;
      }
      setData(res);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sign in as Kitchen or Owner.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRealtimeEvent = useCallback(
    (eventName?: string, payload?: RealtimeEventPayload) => {
      if (eventName === 'order_approved' && payload?.orderId) {
        const dedupeId = `kds-order-${payload.orderId}`;
        const activeStation = stationRef.current;
        const stationItems = Array.isArray(payload.items)
          ? activeStation === 'ALL'
            ? payload.items
            : payload.items.filter((i) => i.stationCode === activeStation)
          : [];

        if (activeStation !== 'ALL' && stationItems.length === 0) {
          void load();
          return;
        }

        if (!alertEngine.hasSpoken(dedupeId)) {
          setHighlightOrderId(payload.orderId);
          window.setTimeout(() => setHighlightOrderId((prev) => (prev === payload.orderId ? null : prev)), 6000);

          const summary =
            stationItems.length > 0
              ? stationItems.map((i) => `${i.qty} ${i.name}`).join(' and ')
              : 'New approved ticket';

          const tbl = payload.tableCode
            ? `${spokenTableName(payload.tableCode, payload.tableLabel)}${spokenSessionSuffix(payload.sessionCode)}`
            : 'Table';
          const speakLine =
            activeStation === 'ALL' && payload.speakText
              ? payload.speakText
              : `New order for ${tbl}. ${summary}.`;

          showToast(`New Ticket: ${payload.tableLabel ?? payload.tableCode ?? ''} (${payload.sessionCode ?? ''}) — ${summary}`);

          if (prefsRef.current.soundOn) {
            alertEngine.playChime('NEW_ORDER', prefsRef.current.volume);
          }
          alertEngine.showDeviceNotification(
            `New Kitchen Ticket • ${payload.tableLabel ?? ''} (${payload.sessionCode ?? ''})`,
            summary,
            dedupeId,
          );
          if (prefsRef.current.voiceOn) {
            alertEngine.enqueueSpeech(dedupeId, speakLine, {
              rate: prefsRef.current.speechRate,
              volume: prefsRef.current.volume,
              voiceName: prefsRef.current.voiceName || undefined,
            });
          } else {
            alertEngine.markSeen(dedupeId);
          }
        }
      }
      void load();
    },
    [load, showToast],
  );

  const { connected } = useRealtime('kitchen', handleRealtimeEvent, () => {
    showToast('Reconnected — synced latest kitchen tickets.');
  });

  const enableSoundAndVoice = async () => {
    alertEngine.unlock();
    setAlertsUnlocked(true);
    setSoundOn(true);
    setVoiceOn(true);
    alertEngine.playChime('NEW_ORDER', volume);

    if (alertEngine.isNotificationSupported() && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        setNotifPerm(perm);
      } catch {
        setNotifPerm('denied');
      }
    }

    // Attempt Web Push subscription if VAPID keys are configured
    try {
      const cfg = await apiFetch<{ webPushEnabled: boolean; vapidPublicKey: string | null }>('/api/pwa/public-config');
      if (cfg.webPushEnabled && cfg.vapidPublicKey) {
        await subscribeToWebPush('kitchen', '/kitchen/', cfg.vapidPublicKey, {
          soundEnabled: true,
          voiceEnabled: true,
        });
      }
    } catch {
      // Optional push registration
    }

    alertEngine.enqueueSpeech('kds-enable-test', 'Kitchen sound and voice alerts are now active.', {
      rate: speechRate,
      volume,
      voiceName: voiceName || undefined,
      bypassDedupe: true,
    });
    showToast('Sound, voice & alerts enabled for this shift.');
  };

  const startCooking = async (id: string) => {
    try {
      await apiFetch(`/api/kitchen/orders/${id}/start`, { method: 'POST' });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to start ticket.');
    }
  };

  const markReady = async (id: string) => {
    try {
      await apiFetch(`/api/kitchen/orders/${id}/ready`, {
        method: 'POST',
        body: JSON.stringify({ stationCode: station }),
      });
      setUndoOrderId(id);
      window.setTimeout(() => setUndoOrderId((prev) => (prev === id ? null : prev)), 10_000);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to mark ready.');
    }
  };

  const undoReady = async (id: string) => {
    try {
      await apiFetch(`/api/kitchen/orders/${id}/undo-ready`, { method: 'POST' });
      setUndoOrderId(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to undo.');
    }
  };

  const toggleSoldOut = async (dishId: string, soldOut: boolean) => {
    try {
      await apiFetch(`/api/kitchen/menu-items/${dishId}/sold-out`, {
        method: 'POST',
        body: JSON.stringify({ soldOut }),
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update stock.');
    }
  };

  if (err && !data) {
    return (
      <div className="min-h-screen bg-[#F8F7F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-3xl bg-white border border-[#E2E5DF] p-6 text-center space-y-3 shadow-sm">
          <AlertTriangle className="h-9 w-9 text-[#B7791F] mx-auto" />
          <h1 className="font-extrabold text-lg text-[#18231F]">Global Amaravati Kitchen</h1>
          <p className="text-sm text-[#66736D]">{err}</p>
          <Link
            href="/staff/login?next=/kitchen"
            className="ga-tap block w-full min-h-[48px] leading-[48px] rounded-2xl bg-[#0F513F] text-sm font-bold text-white"
          >
            Kitchen Sign In
          </Link>
        </div>
      </div>
    );
  }

  const filteredTickets = (data?.tickets ?? [])
    .map((t) => ({
      ...t,
      items: station === 'ALL' ? t.items : t.items.filter((i) => i.stationCode === station),
    }))
    .filter((t) => t.items.length > 0);

  return (
    <div className="min-h-screen bg-[#F8F7F2] text-[#18231F] pb-14 safe-bottom">
      {!connected && (
        <div className="bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-2 py-2 px-3">
          <WifiOff className="h-4 w-4 shrink-0" /> Connection lost — reconnecting &amp; syncing every 10s
        </div>
      )}

      {pwa.hasUpdate && (
        <div className="bg-[#E7F3EC] border-b border-[#0F513F]/20 text-[#0F513F] text-xs font-bold flex items-center justify-center gap-3 py-2 px-3">
          <span>A new Kitchen App version is available.</span>
          <button
            type="button"
            onClick={pwa.applyUpdate}
            className="rounded-lg bg-[#0F513F] text-white px-3 py-1 inline-flex items-center gap-1"
          >
            <RefreshCw className="h-3 w-3" /> Update
          </button>
        </div>
      )}

      {/* Light-theme Kitchen Header (no owner dashboard nav!) */}
      <header className="sticky top-0 z-20 bg-white border-b border-[#E2E5DF] px-4 py-3 safe-top">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F513F] text-white font-extrabold text-sm">
              GA
            </div>
            <div>
              <h1 className="font-extrabold text-base text-[#18231F] flex items-center gap-2">
                Kitchen Display System
                <span
                  title={connected ? 'Live' : 'Disconnected'}
                  className={`h-2.5 w-2.5 rounded-full ${connected ? 'bg-[#16834F]' : 'bg-[#C83C3C]'}`}
                />
              </h1>
              <p className="text-[11px] text-[#66736D]">
                {filteredTickets.length} active ticket{filteredTickets.length === 1 ? '' : 's'} • Manual confirmation required
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pwa.canInstallNative && !pwa.isInstalled && (
              <button
                type="button"
                onClick={() => void pwa.promptInstall()}
                className="ga-tap min-h-[40px] rounded-xl bg-[#E7F3EC] text-[#0F513F] px-3 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" /> Install App
              </button>
            )}
            {!alertsUnlocked && (
              <button
                type="button"
                onClick={() => void enableSoundAndVoice()}
                className="ga-tap min-h-[40px] rounded-xl bg-[#0F513F] text-white px-3.5 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Bell className="h-3.5 w-3.5" /> Enable Sound &amp; Voice
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowStock((v) => !v)}
              className="ga-tap min-h-[40px] rounded-xl bg-amber-100 text-[#B7791F] px-3 text-xs font-bold"
            >
              Sold-Out Toggle
            </button>
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              aria-label="Audio and voice settings"
              className="ga-tap min-h-[40px] min-w-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] flex items-center justify-center"
            >
              <SlidersHorizontal className="h-4 w-4 text-[#18231F]" />
            </button>
            <button
              type="button"
              onClick={() => {
                alertEngine.unlock();
                setSoundOn((v) => !v);
              }}
              aria-label={soundOn ? 'Mute sound' : 'Unmute sound'}
              className="ga-tap min-h-[40px] min-w-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] flex items-center justify-center"
            >
              {soundOn ? <Volume2 className="h-4 w-4 text-[#0F513F]" /> : <VolumeX className="h-4 w-4 text-[#66736D]" />}
            </button>
            <button
              type="button"
              onClick={async () => {
                await apiFetch('/api/staff/logout', { method: 'POST' });
                window.location.href = '/staff/login?next=/kitchen';
              }}
              aria-label="Sign out"
              className="ga-tap min-h-[40px] min-w-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] flex items-center justify-center"
            >
              <LogOut className="h-4 w-4 text-[#18231F]" />
            </button>
          </div>
        </div>

        {/* Station Selector Pills */}
        <div className="mx-auto max-w-7xl mt-3 flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { code: 'ALL', label: 'All Stations' },
            { code: 'MAIN_KITCHEN', label: 'Main Kitchen' },
            { code: 'TANDOOR', label: 'Tandoor' },
            { code: 'BEVERAGES', label: 'Beverages' },
          ].map((s) => (
            <button
              key={s.code}
              type="button"
              onClick={() => setStation(s.code)}
              className={`ga-tap shrink-0 min-h-[40px] rounded-xl px-4 text-xs font-bold ${
                station === s.code
                  ? 'bg-[#0F513F] text-white'
                  : 'bg-[#F0EFE9] text-[#18231F] hover:bg-[#E7F3EC]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pt-5 space-y-4">
        {err && (
          <div className="rounded-xl bg-red-50 border border-red-200 text-[#C83C3C] px-4 py-2.5 flex items-center justify-between text-xs font-bold">
            <span>{err}</span>
            <button type="button" onClick={() => setErr(null)} className="underline ml-3">Dismiss</button>
          </div>
        )}

        {undoOrderId && (
          <div className="rounded-xl bg-amber-50 border border-amber-300 text-[#18231F] px-4 py-2.5 flex items-center justify-between text-xs font-bold">
            <span>Ticket marked Ready by staff. Undo available for 10 seconds.</span>
            <button
              type="button"
              onClick={() => void undoReady(undoOrderId)}
              className="rounded-lg bg-[#0F513F] text-white px-3 py-1.5 inline-flex items-center gap-1"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Undo
            </button>
          </div>
        )}

        {/* Voice / Sound Status Strip */}
        <div className="rounded-2xl bg-white border border-[#E2E5DF] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-semibold">
            <Volume2 className={`h-4 w-4 ${soundOn && voiceOn ? 'text-[#0F513F]' : 'text-[#66736D]'}`} />
            <span>
              Spoken Orders: <b>{voiceOn ? 'ON' : 'OFF'}</b> • Sound Chime: <b>{soundOn ? 'ON' : 'OFF'}</b> • Device Notifications: <b>{notifPerm}</b>
            </span>
          </div>
          {!alertEngine.isSpeechSupported() && (
            <span className="text-[#B7791F] font-semibold">
              Voice synthesis unavailable in this browser — visual tickets remain active.
            </span>
          )}
        </div>

        {/* Sold-Out Panel */}
        {showStock && (
          <section className="rounded-2xl bg-white border border-[#E2E5DF] p-4 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#66736D]">
                One-Tap Sold Out Management
              </h2>
              <button type="button" onClick={() => setShowStock(false)} aria-label="Close">
                <X className="h-4 w-4 text-[#66736D]" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
              {(data?.menuStock ?? []).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => void toggleSoldOut(m.id, !m.sold_out)}
                  className={`ga-tap min-h-[44px] rounded-xl px-2.5 py-2 text-xs font-bold text-left border ${
                    m.sold_out
                      ? 'bg-red-50 border-red-300 text-[#C83C3C] line-through'
                      : 'bg-[#F8F7F2] border-[#E2E5DF] text-[#18231F] hover:border-[#0F513F]'
                  }`}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Audio & Voice Settings Drawer */}
        {showSettings && (
          <section className="rounded-2xl bg-white border border-[#E2E5DF] p-5 space-y-4 shadow-sm max-w-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm text-[#18231F]">Kitchen Alert &amp; Voice Controls</h2>
              <button type="button" onClick={() => setShowSettings(false)} aria-label="Close">
                <X className="h-4 w-4 text-[#66736D]" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <label className="flex items-center justify-between rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <span className="font-bold">Notification Chime</span>
                <input
                  type="checkbox"
                  checked={soundOn}
                  onChange={(e) => setSoundOn(e.target.checked)}
                  className="h-4 w-4 accent-[#0F513F]"
                />
              </label>
              <label className="flex items-center justify-between rounded-xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <span className="font-bold">Spoken Order Announcements</span>
                <input
                  type="checkbox"
                  checked={voiceOn}
                  onChange={(e) => setVoiceOn(e.target.checked)}
                  className="h-4 w-4 accent-[#0F513F]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-[#66736D]">Volume ({Math.round(volume * 100)}%)</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="w-full accent-[#0F513F]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-[#66736D]">Speech Rate ({speechRate.toFixed(2)}x)</span>
                <input
                  type="range"
                  min={0.75}
                  max={1.3}
                  step={0.05}
                  value={speechRate}
                  onChange={(e) => setSpeechRate(Number(e.target.value))}
                  className="w-full accent-[#0F513F]"
                />
              </label>
              {voices.length > 0 && (
                <label className="space-y-1 sm:col-span-2">
                  <span className="font-bold text-[#66736D]">Preferred Voice</span>
                  <select
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3"
                  >
                    <option value="">System Default (Indian English preferred)</option>
                    {voices.map((v) => (
                      <option key={`${v.name}-${v.lang}`} value={v.name}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => alertEngine.playChime('NEW_ORDER', volume)}
                className="ga-tap rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3.5 py-2 text-xs font-bold"
              >
                Test Sound
              </button>
              <button
                type="button"
                onClick={() =>
                  alertEngine.enqueueSpeech(
                    'kds-test',
                    'New order for Table 1, Session B. One Andhra Chilli Chicken and two Butter Naan.',
                    { rate: speechRate, volume, voiceName: voiceName || undefined, bypassDedupe: true },
                  )
                }
                className="ga-tap rounded-xl bg-[#0F513F] text-white px-3.5 py-2 text-xs font-bold"
              >
                Test Voice
              </button>
            </div>
          </section>
        )}

        {/* Active Kitchen Ticket Grid — tablet landscape grid, vertical phone stack */}
        {filteredTickets.length === 0 ? (
          <div className="rounded-3xl bg-white border border-[#E2E5DF] p-16 text-center space-y-1 shadow-sm">
            <div className="font-extrabold text-base text-[#18231F]">All caught up</div>
            <p className="text-xs text-[#66736D]">No active tickets for the selected kitchen station.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredTickets.map((t) => {
              const startRef = t.preparingAt ?? t.approvedAt;
              const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(startRef).getTime()) / 1000));
              const mins = Math.floor(elapsedSec / 60);
              const secs = elapsedSec % 60;
              const overdue = mins >= 10;
              const warn = mins >= 5 && mins < 10;
              const isHighlighted = highlightOrderId === t.id;

              const cardBorder = isHighlighted
                ? 'border-[#0F513F] ring-2 ring-[#0F513F]/30'
                : overdue
                  ? 'border-[#C83C3C]'
                  : warn
                    ? 'border-[#B7791F]'
                    : 'border-[#E2E5DF]';
              const timerBadge = overdue
                ? 'bg-red-50 text-[#C83C3C] border border-red-200'
                : warn
                  ? 'bg-amber-50 text-[#B7791F] border border-amber-200'
                  : 'bg-[#E7F3EC] text-[#0F513F]';

              return (
                <article
                  key={t.id}
                  className={`rounded-2xl bg-white border-2 p-4 flex flex-col justify-between gap-4 shadow-sm ${cardBorder}`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-2xl font-extrabold tracking-tight text-[#0F513F]">
                            {t.tableCode}
                          </span>
                          <span className="rounded-lg bg-[#E7F3EC] px-2 py-0.5 font-mono text-xs font-extrabold text-[#0F513F]">
                            {t.sessionCode}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#66736D] mt-0.5">
                          Round {t.roundNumber} • {t.waiterName} • {t.state === 'PREPARING' ? 'Cooking' : 'Incoming'}
                        </div>
                      </div>
                      <div className={`flex items-center gap-1 rounded-xl px-2.5 py-1 font-mono text-sm font-extrabold tabular-nums ${timerBadge}`}>
                        {overdue && <AlertTriangle className="h-3.5 w-3.5" />}
                        <span>{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}</span>
                      </div>
                    </div>

                    <ul className="space-y-2 border-t border-[#F0F1EC] pt-3">
                      {t.items.map((it) => (
                        <li key={it.id} className="text-sm">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-[#18231F]">
                              {it.qty}× {it.name} {it.variant ? `(${it.variant})` : ''}
                            </span>
                            <span className="shrink-0 rounded-md bg-[#F8F7F2] px-1.5 py-0.5 text-[10px] font-bold text-[#66736D]">
                              {it.stationState === 'READY' ? 'READY' : it.stationName}
                            </span>
                          </div>
                          {it.cookingNote && (
                            <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 text-[#B7791F] px-2 py-0.5 text-[11px] font-bold">
                              <AlertTriangle className="h-3 w-3" /> {it.cookingNote}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>

                    {t.note && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 text-[#B7791F] px-3 py-2 text-xs font-bold">
                        Note: {t.note}
                      </div>
                    )}
                  </div>

                  {/* Manual staff confirmation only — NEVER auto-transitions to READY */}
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-2">
                      {t.state === 'APPROVED' && (
                        <button
                          type="button"
                          onClick={() => void startCooking(t.id)}
                          className="ga-tap min-h-[48px] rounded-xl bg-amber-100 hover:bg-amber-200 text-[#18231F] text-xs font-extrabold flex items-center justify-center gap-1.5"
                        >
                          <Flame className="h-4 w-4 text-[#B7791F]" /> Start Prep
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void markReady(t.id)}
                        className={`ga-tap min-h-[48px] rounded-xl bg-[#0F513F] hover:bg-[#103F32] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 ${
                          t.state === 'APPROVED' ? '' : 'col-span-2'
                        }`}
                      >
                        <Check className="h-4 w-4" /> Mark Ready
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {toast && (
        <div className="ga-toast fixed top-20 left-1/2 z-50 rounded-xl bg-[#18231F] text-white px-4 py-2.5 text-xs font-bold shadow-lg max-w-[92vw]">
          {toast}
        </div>
      )}
    </div>
  );
}
