'use client';

import { useCallback, useEffect, useState } from 'react';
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
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useRealtime } from '@/lib/useRealtime';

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
  tableCode: string;
  tableLabel: string;
  roundNumber: number;
  state: string;
  note: string;
  waiterName: string;
  approvedAt: string;
  items: TicketItem[];
}

interface KitchenData {
  serverTime: string;
  stations: Array<{ id: string; code: string; name: string }>;
  tickets: Ticket[];
  menuStock: Array<{ id: string; name: string; sold_out: boolean }>;
}

export default function KitchenPage() {
  const [data, setData] = useState<KitchenData | null>(null);
  const [station, setStation] = useState('ALL');
  const [soundOn, setSoundOn] = useState(true);
  const [nowMs, setNowMs] = useState(Date.now());
  const [err, setErr] = useState<string | null>(null);
  const [undoOrderId, setUndoOrderId] = useState<string | null>(null);
  const [showStock, setShowStock] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Keep screen awake (Wake Lock API)
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    if ('wakeLock' in navigator) {
      (navigator as unknown as { wakeLock: { request: (t: string) => Promise<typeof lock> } }).wakeLock
        .request('screen')
        .then((wl) => {
          lock = wl;
        })
        .catch(() => {});
    }
    return () => {
      void lock?.release();
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<KitchenData>('/api/kitchen/tickets');
      setData(res);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sign in as Kitchen or Owner.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { connected } = useRealtime('kitchen', () => void load());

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
      <div className="min-h-screen bg-[#0E1726] text-white flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white text-[#17201C] p-6 text-center space-y-3">
          <AlertTriangle className="h-9 w-9 text-[#E8912D] mx-auto" />
          <h1 className="font-bold text-lg">Kitchen Display (KDS)</h1>
          <p className="text-sm text-[#5C6660]">{err}</p>
          <Link href="/staff/login" className="block w-full rounded-xl bg-[#0F5C43] py-3 text-sm font-bold text-white">
            Staff Sign In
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
    <div className="min-h-screen bg-[#0E1726] text-white pb-12">
      {!connected && (
        <div className="bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-2 py-2">
          <WifiOff className="h-4 w-4" /> Reconnecting… auto-refreshing
        </div>
      )}

      <header className="sticky top-0 z-20 bg-[#0E1726]/95 backdrop-blur border-b border-white/10 px-4 py-3">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <div>
              <h1 className="font-extrabold text-base">Kitchen Display System (KDS)</h1>
              <p className="text-[11px] text-slate-400">{filteredTickets.length} active tickets</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {['ALL', 'MAIN_KITCHEN', 'TANDOOR', 'BEVERAGES'].map((code) => (
              <button
                key={code}
                onClick={() => setStation(code)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                  station === code ? 'bg-[#0F5C43] text-white' : 'bg-white/10 text-slate-300'
                }`}
              >
                {code.replace('_', ' ')}
              </button>
            ))}
            <button
              onClick={() => setShowStock((v) => !v)}
              className="rounded-xl bg-[#E8912D] text-[#17201C] px-3 py-1.5 text-xs font-bold"
            >
              Sold-Out Toggle
            </button>
            <button
              onClick={() => setSoundOn((v) => !v)}
              className="rounded-xl bg-white/10 p-1.5"
              aria-label="Toggle sound"
            >
              {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-slate-400" />}
            </button>
            <button
              onClick={async () => {
                await apiFetch('/api/staff/logout', { method: 'POST' });
                window.location.href = '/staff/login';
              }}
              className="rounded-xl bg-white/10 p-1.5"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pt-5 space-y-5">
        {err && (
          <div className="rounded-xl bg-red-600 text-white px-4 py-2.5 flex items-center justify-between text-xs font-bold">
            <span>{err}</span>
            <button onClick={() => setErr(null)} className="underline ml-3">Dismiss</button>
          </div>
        )}
        {undoOrderId && (
          <div className="rounded-xl bg-amber-500 text-[#17201C] px-4 py-2.5 flex items-center justify-between text-xs font-bold">
            <span>Ticket marked Ready. Undo available for 10 seconds.</span>
            <button
              onClick={() => void undoReady(undoOrderId)}
              className="rounded-lg bg-[#17201C] text-white px-3 py-1 flex items-center gap-1"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Undo
            </button>
          </div>
        )}

        {showStock && (
          <section className="rounded-2xl bg-white/10 border border-white/10 p-4 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">One-Tap Sold Out</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
              {(data?.menuStock ?? []).map((m) => (
                <button
                  key={m.id}
                  onClick={() => void toggleSoldOut(m.id, !m.sold_out)}
                  className={`rounded-xl px-2.5 py-2 text-xs font-bold text-left border ${
                    m.sold_out
                      ? 'bg-red-900/60 border-red-400 text-red-100 line-through'
                      : 'bg-white/5 border-white/15 text-white'
                  }`}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {filteredTickets.length === 0 ? (
          <div className="rounded-2xl bg-white/5 border border-white/10 p-16 text-center text-slate-400">
            All caught up — no active kitchen tickets.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredTickets.map((t) => {
              const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(t.approvedAt).getTime()) / 1000));
              const mins = Math.floor(elapsedSec / 60);
              const secs = elapsedSec % 60;
              // Timer bands from MASTER_PROMPT §6: 0-5 teal, 5-10 amber, 10+ red with icon
              const bandClass =
                mins >= 10
                  ? 'border-red-500 bg-red-950/40'
                  : mins >= 5
                    ? 'border-amber-400 bg-amber-950/30'
                    : 'border-teal-400 bg-teal-950/30';
              const timerColor =
                mins >= 10 ? 'text-red-400' : mins >= 5 ? 'text-amber-300' : 'text-teal-300';

              return (
                <article key={t.id} className={`rounded-2xl border-2 p-4 flex flex-col justify-between gap-4 ${bandClass}`}>
                  <div className="space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-3xl font-extrabold tracking-tight">{t.tableCode}</div>
                        <div className="text-[11px] text-slate-300">
                          Round {t.roundNumber} • {t.waiterName}
                        </div>
                      </div>
                      <div className={`flex items-center gap-1 font-mono text-lg font-bold ${timerColor}`}>
                        {mins >= 10 && <AlertTriangle className="h-4 w-4" />}
                        <span>{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}</span>
                      </div>
                    </div>

                    <ul className="space-y-2 border-t border-white/10 pt-3">
                      {t.items.map((it) => (
                        <li key={it.id} className="text-sm">
                          <div className="font-bold">
                            {it.qty}× {it.name} {it.variant ? `(${it.variant})` : ''}
                          </div>
                          {it.cookingNote && (
                            <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-400/20 text-amber-200 px-2 py-0.5 text-[11px] font-bold">
                              <AlertTriangle className="h-3 w-3" /> {it.cookingNote}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>

                    {t.note && (
                      <div className="rounded-lg bg-amber-400/20 text-amber-100 px-2.5 py-1.5 text-xs font-bold">
                        {t.note}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {t.state === 'APPROVED' && (
                      <button
                        onClick={() => void startCooking(t.id)}
                        className="ga-tap min-h-[44px] rounded-xl bg-amber-500 text-[#17201C] text-xs font-extrabold flex items-center justify-center gap-1"
                      >
                        <Flame className="h-4 w-4" /> Start
                      </button>
                    )}
                    <button
                      onClick={() => void markReady(t.id)}
                      className={`ga-tap min-h-[44px] rounded-xl bg-emerald-500 text-[#17201C] text-xs font-extrabold flex items-center justify-center gap-1 ${
                        t.state === 'APPROVED' ? '' : 'col-span-2'
                      }`}
                    >
                      <Check className="h-4 w-4" /> Mark Ready
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
