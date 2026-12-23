'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ShieldCheck, ArrowLeft } from 'lucide-react';
import { apiFetch } from '@/lib/api';

const ROLE_HOME: Record<string, string> = {
  OWNER: '/admin',
  CASHIER: '/cashier',
  WAITER: '/waiter',
  KITCHEN: '/kitchen',
};

export default function StaffLoginPage() {
  const router = useRouter();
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
      router.push(ROLE_HOME[res.user.role] ?? '/');
    } catch (error) {
      const e2 = error as Error & { body?: { requiresTotp?: boolean } };
      if (e2.body?.requiresTotp) setNeedsTotp(true);
      setErr(e2.message || 'Sign in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0E1726] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Home
        </Link>

        <form onSubmit={submit} className="rounded-3xl bg-white text-[#17201C] p-6 space-y-4 shadow-xl">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0F5C43] text-white font-bold">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="font-extrabold text-lg text-[#0F5C43]">Global Amaravati</h1>
              <p className="text-xs text-[#5C6660]">Staff Console Sign In</p>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-[#5C6660]">Username</label>
            <input
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="owner / waiter / kitchen / cashier"
              className="w-full min-h-[46px] rounded-xl border border-[#DDD5C1] px-3 text-sm focus:border-[#0F5C43] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-[#5C6660]">Password</label>
            <input
              required
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full min-h-[46px] rounded-xl border border-[#DDD5C1] px-3 text-sm focus:border-[#0F5C43] focus:outline-none"
            />
          </div>

          {needsTotp && (
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#5C6660]">6-digit Authenticator Code</label>
              <input
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full min-h-[46px] rounded-xl border border-[#DDD5C1] px-3 text-center font-mono text-lg tracking-widest"
              />
            </div>
          )}

          {err && <p className="text-xs font-medium text-red-700 bg-red-50 rounded-xl p-2.5">{err}</p>}

          <button
            type="submit"
            disabled={busy}
            className="ga-tap w-full min-h-[48px] rounded-xl bg-[#0F5C43] text-white font-bold text-sm disabled:opacity-50"
          >
            {busy ? 'Signing in...' : 'Sign In'}
          </button>

          <div className="rounded-xl bg-[#FBF8F2] border border-[#E5DEC9] p-3 text-[11px] text-[#5C6660] space-y-1">
            <div className="font-bold text-[#17201C]">Dev demo accounts:</div>
            <div>owner / <code>Amaravati@Owner1</code></div>
            <div>waiter / <code>Amaravati@Wait1</code></div>
            <div>kitchen / <code>Amaravati@Chef1</code></div>
            <div>cashier / <code>Amaravati@Cash1</code></div>
          </div>
        </form>
      </div>
    </div>
  );
}
