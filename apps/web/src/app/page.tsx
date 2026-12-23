'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  LayoutDashboard,
  ChefHat,
  ConciergeBell,
  Download,
  ExternalLink,
  Smartphone,
  QrCode,
  ShieldCheck,
  CheckCircle2,
  X,
  Copy,
} from 'lucide-react';
import { useScopedPwa } from '@/lib/usePwaInstall';

interface InstallModalState {
  app: 'kitchen' | 'waiter';
  title: string;
  url: string;
}

export default function ApplicationCentrePage() {
  const { isIos, isInstalled } = useScopedPwa();
  const [origin, setOrigin] = useState('');
  const [modal, setModal] = useState<InstallModalState | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const copyLink = async (path: string, key: string) => {
    const full = `${origin || window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(full);
      setCopied(key);
      window.setTimeout(() => setCopied(null), 2200);
    } catch {
      // clipboard unavailable
    }
  };

  const openInstallGuide = (app: 'kitchen' | 'waiter', title: string) => {
    const path = app === 'kitchen' ? '/kitchen' : '/waiter';
    setModal({
      app,
      title,
      url: `${origin || (typeof window !== 'undefined' ? window.location.origin : '')}${path}`,
    });
  };

  return (
    <main className="min-h-screen bg-[#F8F7F2] text-[#18231F] safe-top safe-bottom">
      {/* Header */}
      <header className="border-b border-[#E2E5DF] bg-white/95 backdrop-blur sticky top-0 z-20">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0F513F] text-white font-extrabold text-base shadow-sm">
              GA
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold tracking-tight text-[#0F513F] truncate">
                Global Amaravati
              </h1>
              <p className="text-xs text-[#66736D] truncate">
                Application Installation Centre • Bengaluru
              </p>
            </div>
          </div>

          <Link
            href="/staff/login?next=/admin"
            className="ga-tap inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#0F513F] px-4 text-sm font-semibold text-white hover:bg-[#103F32]"
          >
            Owner Sign In
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-8 sm:py-12 space-y-8">
        {/* Intro banner */}
        <section className="ga-fade-up rounded-3xl bg-white border border-[#E2E5DF] p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="max-w-2xl space-y-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F3EC] px-3 py-1 text-xs font-bold text-[#0F513F]">
                <ShieldCheck className="h-3.5 w-3.5" /> Official Staff Apps • Direct Web Install
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#18231F] leading-tight">
                Install Global Amaravati apps on your restaurant devices
              </h2>
              <p className="text-sm text-[#66736D] leading-relaxed">
                Install the Kitchen Display System on kitchen tablets and the Waiter Application on
                staff smartphones directly from the browser — no app store required. All restaurant
                data remains protected behind individual staff login.
              </p>
            </div>

            <div className="flex items-center gap-2 rounded-2xl bg-[#F8F7F2] border border-[#E2E5DF] px-4 py-3 text-xs text-[#66736D] shrink-0">
              <Smartphone className="h-4 w-4 text-[#0F513F] shrink-0" />
              <div>
                <div className="font-bold text-[#18231F]">Android • iOS • Desktop</div>
                <div>{isInstalled ? 'Running as installed app' : 'HTTPS & browser install supported'}</div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Primary Application Cards */}
        <section className="ga-stagger grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Card 1: Owner Dashboard (Unified Owner + Cashier) */}
          <article className="ga-card flex flex-col justify-between rounded-3xl bg-white border border-[#E2E5DF] p-6 shadow-sm">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F513F] text-white">
                  <LayoutDashboard className="h-6 w-6" />
                </div>
                <span className="rounded-full bg-[#E7F3EC] px-2.5 py-1 text-[11px] font-bold text-[#0F513F]">
                  Desktop First
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-[#18231F]">Owner Dashboard</h3>
                <p className="text-sm text-[#66736D] leading-relaxed">
                  Manage restaurant operations, tables, orders, menu items, payments, billing,
                  sales and reports from one unified owner &amp; cashier counter interface.
                </p>
              </div>

              <ul className="space-y-1.5 text-xs text-[#66736D] pt-1">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#16834F] shrink-0" />
                  Live sales, UPI, cash &amp; card analytics
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#16834F] shrink-0" />
                  Unified billing, GST invoices &amp; WhatsApp e-bill
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#16834F] shrink-0" />
                  Tables, QR management, staff &amp; audit logs
                </li>
              </ul>
            </div>

            <div className="pt-6">
              <Link
                href="/staff/login?next=/admin"
                className="ga-tap flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F513F] px-4 text-sm font-bold text-white hover:bg-[#103F32]"
              >
                Open Owner Dashboard <ExternalLink className="h-4 w-4" />
              </Link>
              <p className="mt-2.5 text-center text-[11px] text-[#66736D]">
                Redirects to secure owner authentication
              </p>
            </div>
          </article>

          {/* Card 2: Kitchen Display System PWA */}
          <article className="ga-card flex flex-col justify-between rounded-3xl bg-white border border-[#E2E5DF] p-6 shadow-sm">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F3EC] text-[#0F513F]">
                  <ChefHat className="h-6 w-6" />
                </div>
                <span className="rounded-full bg-[#F8F7F2] border border-[#E2E5DF] px-2.5 py-1 text-[11px] font-bold text-[#66736D]">
                  Tablet / Phone PWA
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-[#18231F]">Kitchen Display System</h3>
                <p className="text-sm text-[#66736D] leading-relaxed">
                  Receive approved orders, manage food preparation and notify waiters when dishes
                  are ready. Includes sound chimes and spoken order announcements.
                </p>
              </div>

              {/* QR Setup Box */}
              <div className="flex items-center gap-3 rounded-2xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <img
                  src="/api/pwa/qr/kitchen.png"
                  alt="Scan to open Kitchen App on tablet"
                  className="h-20 w-20 rounded-xl border border-[#E2E5DF] bg-white p-1 shrink-0"
                />
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1 text-xs font-bold text-[#18231F]">
                    <QrCode className="h-3.5 w-3.5 text-[#0F513F]" /> Tablet Setup QR
                  </div>
                  <p className="text-[11px] text-[#66736D] leading-snug">
                    Scan on the kitchen tablet or phone to open and install.
                  </p>
                  <button
                    type="button"
                    onClick={() => void copyLink('/kitchen', 'kitchen')}
                    className="ga-tap inline-flex items-center gap-1 rounded-lg bg-white border border-[#E2E5DF] px-2.5 py-1 text-[11px] font-semibold text-[#0F513F]"
                  >
                    <Copy className="h-3 w-3" />
                    {copied === 'kitchen' ? 'Link copied' : 'Copy setup link'}
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-5 space-y-2">
              <button
                type="button"
                onClick={() => openInstallGuide('kitchen', 'Install Global Amaravati Kitchen')}
                className="ga-tap flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F513F] px-4 text-sm font-bold text-white hover:bg-[#103F32]"
              >
                <Download className="h-4 w-4" /> Install Kitchen App
              </button>
              <Link
                href="/kitchen"
                className="ga-tap flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-[#E2E5DF] bg-[#F8F7F2] px-4 text-sm font-bold text-[#18231F] hover:border-[#0F513F]"
              >
                Open Kitchen App <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </article>

          {/* Card 3: Waiter Application PWA */}
          <article className="ga-card flex flex-col justify-between rounded-3xl bg-white border border-[#E2E5DF] p-6 shadow-sm">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F3EC] text-[#0F513F]">
                  <ConciergeBell className="h-6 w-6" />
                </div>
                <span className="rounded-full bg-[#F8F7F2] border border-[#E2E5DF] px-2.5 py-1 text-[11px] font-bold text-[#66736D]">
                  Phone / Tablet PWA
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-[#18231F]">Waiter Application</h3>
                <p className="text-sm text-[#66736D] leading-relaxed">
                  Manage customer orders, approve orders, attend customer requests and serve
                  prepared dishes with live floor notifications and Call Waiter voice alerts.
                </p>
              </div>

              {/* QR Setup Box */}
              <div className="flex items-center gap-3 rounded-2xl bg-[#F8F7F2] border border-[#E2E5DF] p-3">
                <img
                  src="/api/pwa/qr/waiter.png"
                  alt="Scan to open Waiter App on smartphone"
                  className="h-20 w-20 rounded-xl border border-[#E2E5DF] bg-white p-1 shrink-0"
                />
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1 text-xs font-bold text-[#18231F]">
                    <QrCode className="h-3.5 w-3.5 text-[#0F513F]" /> Smartphone Setup QR
                  </div>
                  <p className="text-[11px] text-[#66736D] leading-snug">
                    Scan on waiter smartphones to install independently.
                  </p>
                  <button
                    type="button"
                    onClick={() => void copyLink('/waiter', 'waiter')}
                    className="ga-tap inline-flex items-center gap-1 rounded-lg bg-white border border-[#E2E5DF] px-2.5 py-1 text-[11px] font-semibold text-[#0F513F]"
                  >
                    <Copy className="h-3 w-3" />
                    {copied === 'waiter' ? 'Link copied' : 'Copy setup link'}
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-5 space-y-2">
              <button
                type="button"
                onClick={() => openInstallGuide('waiter', 'Install Global Amaravati Waiter')}
                className="ga-tap flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F513F] px-4 text-sm font-bold text-white hover:bg-[#103F32]"
              >
                <Download className="h-4 w-4" /> Install Waiter App
              </button>
              <Link
                href="/waiter"
                className="ga-tap flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-[#E2E5DF] bg-[#F8F7F2] px-4 text-sm font-bold text-[#18231F] hover:border-[#0F513F]"
              >
                Open Waiter App <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </article>
        </section>

        {/* Privacy & Guest Notice */}
        <footer className="rounded-2xl border border-[#E2E5DF] bg-white px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#66736D]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#0F513F] shrink-0" />
            <span>
              Public installation centre exposes no sales, orders, credentials, or customer phone numbers.
            </span>
          </div>
          <span>Guests scan the physical QR standee placed on their table to order — no install needed.</span>
        </footer>
      </div>

      {/* Browser-accurate PWA Install Instructions Modal */}
      {modal && (
        <div
          onClick={() => setModal(null)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-[#18231F]/40 p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-modal-title"
            className="ga-sheet-panel w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white border border-[#E2E5DF] p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="install-modal-title" className="text-lg font-extrabold text-[#18231F]">
                  {modal.title}
                </h3>
                <p className="text-xs text-[#66736D] mt-0.5">
                  Each app installs separately with its own icon and full-screen window.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F8F7F2] text-[#18231F]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#18231F]">
              <div className="rounded-2xl bg-[#E7F3EC] p-3.5 space-y-1">
                <div className="font-bold text-[#0F513F]">
                  {isIos ? 'Recommended on iPhone / iPad (Safari)' : 'Recommended on Android (Chrome)'}
                </div>
                {isIos ? (
                  <ol className="list-decimal list-inside space-y-1 text-[#18231F]">
                    <li>Tap <b>Open App Page</b> below in Safari.</li>
                    <li>Tap the <b>Share</b> button at the bottom of Safari.</li>
                    <li>Choose <b>Add to Home Screen</b>, then tap <b>Add</b>.</li>
                  </ol>
                ) : (
                  <ol className="list-decimal list-inside space-y-1 text-[#18231F]">
                    <li>Tap <b>Open App Page</b> below on the target tablet or phone.</li>
                    <li>Tap the <b>Install App</b> button inside the app header, or Chrome menu ⋮ → <b>Install app</b>.</li>
                    <li>Confirm installation to add the standalone icon to the home screen.</li>
                  </ol>
                )}
              </div>

              <div className="rounded-2xl bg-[#F8F7F2] border border-[#E2E5DF] p-3 space-y-1">
                <div className="font-bold text-[#66736D]">Desktop (Chrome / Edge)</div>
                <p>Open the app page and click the install icon in the browser address bar.</p>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <Link
                href={`/${modal.app}?install=1`}
                className="ga-tap flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F513F] text-sm font-bold text-white"
              >
                Open {modal.app === 'kitchen' ? 'Kitchen' : 'Waiter'} App Page
              </Link>
              <button
                type="button"
                onClick={() => void copyLink(`/${modal.app}`, `modal-${modal.app}`)}
                className="ga-tap min-h-[44px] w-full rounded-2xl border border-[#E2E5DF] bg-white text-xs font-bold text-[#18231F]"
              >
                {copied === `modal-${modal.app}` ? 'Setup link copied!' : `Copy link (${modal.url})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
