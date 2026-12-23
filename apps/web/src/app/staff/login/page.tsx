'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ShieldCheck, ArrowLeft, Lock } from 'lucide-react';
import { apiFetch } from '@/lib/api';

const ROLE_HOME: Record<string, string> = {
  OWNER: '/admin',
  CASHIER: '/admin?tab=BILLING', // Unified Owner + Cashier billing view (no separate cashier login/UI)
  WAITER: '/waiter',
  KITCHEN: '/kitchen',
};

function safeNextPath(next: string | null): string | null {
  if (!next) return null;
  if (!next.startsWith('/') || next.startsWith('//')) return null;
  const allowedPrefixes = ['/admin', '/waiter', '/kitchen'];
  if (allowedPrefixes.some((p) => next === p || next.startsWith(`${p}?`) || next.startsWith(`${p}/`))) {
    return next;
  }
  return null;
}

function StaffLoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = safeNextPath(searchParams.get('next'));
  const contextLabel =
    nextPath?.startsWith('/kitchen')
      ? 'Kitchen Display Sign In'
      : nextPath?.startsWith('/waiter')
        ? 'Waiter App Sign In'
        : 'Owner Dashboard Sign In';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ user: { role: string } }>('/api/staff/login', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          ...(totpCode ? { totpCode } : {}),
        }),
      });
      const role = res.user.role;
      let target = ROLE_HOME[role] ?? '/';
      // Honor requested app only if role is authorized for it
      if (nextPath) {
        if (nextPath.startsWith('/kitchen') && (role === 'KITCHEN' || role === 'OWNER')) target = nextPath;
        else if (nextPath.startsWith('/waiter') && (role === 'WAITER' || role === 'OWNER' || role === 'CASHIER')) target = nextPath;
        else if (nextPath.startsWith('/admin') && (role === 'OWNER' || role === 'CASHIER')) target = nextPath;
      }
      router.push(target);
    } catch (error) {
      const e2 = error as Error & { body?: { requiresTotp?: boolean } };
      if (e2.body?.requiresTotp) setNeedsTotp(true);
      setErr(e2.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F7F2] text-[#18231F] flex items-center justify-center p-4 safe-top safe-bottom">
      <div className="w-full max-w-sm space-y-5">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#66736D] hover:text-[#0F513F]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Application Centre
        </Link>

        <form
          onSubmit={submit}
          className="rounded-3xl bg-white border border-[#E2E5DF] p-6 sm:p-7 space-y-4 shadow-sm"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F513F] text-white shadow-sm">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="font-extrabold text-lg text-[#0F513F]">Global Amaravati</h1>
              <p className="text-xs text-[#66736D]">{contextLabel}</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="staff-username" className="text-xs font-bold text-[#66736D]">
              Username
            </label>
            <input
              id="staff-username"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter your staff username"
              className="w-full min-h-[48px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3.5 text-sm text-[#18231F] focus:border-[#0F513F] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="staff-password" className="text-xs font-bold text-[#66736D]">
              Password
            </label>
            <input
              id="staff-password"
              required
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full min-h-[48px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3.5 text-sm text-[#18231F] focus:border-[#0F513F] focus:bg-white focus:outline-none"
            />
          </div>

          {needsTotp && (
            <div className="space-y-1.5">
              <label htmlFor="staff-totp" className="text-xs font-bold text-[#66736D]">
                6-digit Authenticator Code
              </label>
              <input
                id="staff-totp"
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full min-h-[48px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3 text-center font-mono text-lg tracking-widest focus:border-[#0F513F] focus:bg-white focus:outline-none"
              />
            </div>
          )}

          {err && (
            <p
              role="alert"
              className="text-xs font-semibold text-[#C83C3C] bg-red-50 border border-red-200 rounded-xl p-3"
            >
              {err}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="ga-tap w-full min-h-[48px] rounded-2xl bg-[#0F513F] hover:bg-[#103F32] text-white font-bold text-sm disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <Lock className="h-4 w-4" />
            {busy ? 'Signing in...' : 'Sign In'}
          </button>

          <p className="text-center text-[11px] text-[#66736D] pt-1">
            Protected with session cookies, lockout limits, and role-based access control.
          </p>
        </form>
      </div>
    </div>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8F7F2] flex items-center justify-center p-4">
          <div className="h-80 w-full max-w-sm rounded-3xl ga-shimmer" />
        </div>
      }
    >
      <StaffLoginInner />
    </Suspense>
  );
}
