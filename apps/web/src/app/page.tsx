'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { QrCode, UtensilsCrossed, MonitorPlay, ReceiptIndianRupee, LayoutDashboard, ArrowRight, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface BenchLink {
  code: string;
  label: string;
  capacity: number;
  rawToken: string;
  url: string;
}

export default function HomePage() {
  const [benches, setBenches] = useState<BenchLink[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ benches: BenchLink[] }>('/api/dev/benches')
      .then((d) => setBenches(d.benches ?? []))
      .catch(() => setBenches([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="min-h-screen bg-[#FBF8F2] text-[#17201C]">
      <header className="border-b border-[#E5DEC9] bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F5C43] text-[#FBF8F2] font-bold">
              GA
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#0F5C43]">Global Amaravati</h1>
              <p className="text-xs text-[#5C6660]">Bengaluru • Indoor Dine-In • 10 Benches</p>
            </div>
          </div>
          <Link
            href="/staff/login"
            className="ga-tap inline-flex items-center gap-2 rounded-xl bg-[#0F5C43] px-4 py-2.5 text-sm font-semibold text-[#FBF8F2] hover:bg-[#0b4733]"
          >
            Staff Sign In <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-10 space-y-10">
        {/* Hero */}
        <section className="ga-fade-up rounded-3xl bg-[#0F5C43] p-6 sm:p-10 text-[#FBF8F2] shadow-sm">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="max-w-2xl space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E8912D] px-3 py-1 text-xs font-bold text-[#17201C]">
                <ShieldCheck className="h-3.5 w-3.5" /> 10 Benches • 10 Hashed QR Codes
              </span>
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
                Authentic Andhra & North Indian Kitchen — Order Right From Your Bench
              </h2>
              <p className="text-[#DCE8E2] text-sm sm:text-base">
                Scan a bench QR code to browse the menu with no app and no login. Waiter approves every round,
                the kitchen cooks live, and guests pay securely after their meal.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-2xl bg-white/10 p-4">
                <div className="text-3xl font-extrabold">10</div>
                <div className="text-xs text-[#DCE8E2]">Indoor Benches</div>
              </div>
              <div className="rounded-2xl bg-white/10 p-4">
                <div className="text-3xl font-extrabold">10</div>
                <div className="text-xs text-[#DCE8E2]">Unique QR Tokens</div>
              </div>
              <div className="rounded-2xl bg-white/10 p-4">
                <div className="text-3xl font-extrabold">3</div>
                <div className="text-xs text-[#DCE8E2]">Kitchen Stations</div>
              </div>
              <div className="rounded-2xl bg-white/10 p-4">
                <div className="text-3xl font-extrabold">18</div>
                <div className="text-xs text-[#DCE8E2]">Signature Dishes</div>
              </div>
            </div>
          </div>
        </section>

        {/* Staff Console Links */}
        <section className="space-y-4 ga-fade-up" style={{ animationDelay: '90ms' }}>
          <h3 className="text-lg font-bold text-[#17201C]">Staff & Owner Consoles</h3>
          <div className="ga-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Link href="/waiter" className="ga-tap ga-card rounded-2xl bg-[#0E1726] p-5 text-white shadow-sm hover:opacity-95">
              <UtensilsCrossed className="h-6 w-6 text-[#E8912D] mb-3" />
              <div className="font-bold">Waiter App</div>
              <p className="text-xs text-slate-300 mt-1">Approve rounds, requests, bench grid & move/merge.</p>
            </Link>
            <Link href="/kitchen" className="ga-tap ga-card rounded-2xl bg-[#0E1726] p-5 text-white shadow-sm hover:opacity-95">
              <MonitorPlay className="h-6 w-6 text-teal-400 mb-3" />
              <div className="font-bold">Kitchen Display (KDS)</div>
              <p className="text-xs text-slate-300 mt-1">Station filters, timers, mark ready with 10s undo.</p>
            </Link>
            <Link href="/cashier" className="ga-tap ga-card rounded-2xl bg-white p-5 border border-[#E5DEC9] shadow-sm hover:border-[#0F5C43]">
              <ReceiptIndianRupee className="h-6 w-6 text-[#0F5C43] mb-3" />
              <div className="font-bold text-[#17201C]">Cashier Terminal</div>
              <p className="text-xs text-[#5C6660] mt-1">Confirm cash/card payments, discounts & close bench.</p>
            </Link>
            <Link href="/admin" className="ga-tap ga-card rounded-2xl bg-white p-5 border border-[#E5DEC9] shadow-sm hover:border-[#0F5C43]">
              <LayoutDashboard className="h-6 w-6 text-[#0F5C43] mb-3" />
              <div className="font-bold text-[#17201C]">Owner Dashboard</div>
              <p className="text-xs text-[#5C6660] mt-1">Sales KPIs, ledger, menu, 10 bench QRs & close day.</p>
            </Link>
          </div>
        </section>

        {/* 10 Benches Quick Open (Dev) */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold text-[#17201C]">10 Indoor Benches — Guest QR Links</h3>
              <p className="text-xs text-[#5C6660]">Tap any bench below to simulate scanning its unique 128-bit QR code.</p>
            </div>
            <Link href="/admin" className="text-xs font-semibold text-[#0F5C43] hover:underline">
              Download Printable PDF Standees →
            </Link>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="h-24 ga-shimmer rounded-2xl" />
              ))}
            </div>
          ) : benches.length === 0 ? (
            <div className="rounded-2xl border border-[#E5DEC9] bg-white p-6 text-sm text-[#5C6660]">
              No benches loaded yet. Start the API server to auto-seed Bench 01–Bench 10.
            </div>
          ) : (
            <div className="ga-stagger grid grid-cols-2 sm:grid-cols-5 gap-3">
              {benches.map((b) => (
                <Link
                  key={b.code}
                  href={`/t/${b.rawToken}`}
                  className="ga-tap ga-card flex flex-col items-center justify-center rounded-2xl border border-[#E5DEC9] bg-white p-4 text-center shadow-sm hover:border-[#0F5C43]"
                >
                  <QrCode className="h-7 w-7 text-[#0F5C43] mb-2" />
                  <span className="font-bold text-sm text-[#17201C]">{b.label}</span>
                  <span className="text-xs text-[#5C6660]">{b.code} • {b.capacity} seats</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
