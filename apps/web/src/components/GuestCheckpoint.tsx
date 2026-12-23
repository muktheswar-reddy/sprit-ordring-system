'use client';

import { useState } from 'react';
import { KeyRound, ShieldCheck, Smartphone, Users, UserPlus, CheckCircle2 } from 'lucide-react';
import { normalizePhoneE164, GUEST_STRINGS } from '@ga/shared';
import { apiFetch, generateIdempotencyKey } from '@/lib/api';

const t = GUEST_STRINGS.en;

interface GuestCheckpointProps {
  token: string;
  tableCode: string;
  tableLabel: string;
  hasActiveSessions: boolean;
  onEstablished: () => Promise<void>;
}

const COUNTRY_CODES = [
  { code: '+91', label: 'IN +91' },
  { code: '+1', label: 'US +1' },
  { code: '+44', label: 'UK +44' },
  { code: '+971', label: 'AE +971' },
  { code: '+65', label: 'SG +65' },
  { code: '+61', label: 'AU +61' },
];

export function GuestCheckpoint({
  token,
  tableCode,
  tableLabel,
  hasActiveSessions,
  onEstablished,
}: GuestCheckpointProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneInput, setPhoneInput] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [mode, setMode] = useState<'START_NEW' | 'JOIN_WITH_PIN'>(
    hasActiveSessions ? 'JOIN_WITH_PIN' : 'START_NEW',
  );
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const normalized = phoneInput.trim() ? normalizePhoneE164(phoneInput, countryCode) : null;

  const submit = async (overrideMode?: 'START_NEW' | 'JOIN_WITH_PIN') => {
    const activeMode = overrideMode ?? mode;
    setErr(null);

    const check = normalizePhoneE164(phoneInput, countryCode);
    if (!check.valid) {
      setErr(check.error ?? 'Enter a valid mobile number.');
      return;
    }
    if (!confirmed) {
      setErr('Please confirm that your mobile number is correct.');
      return;
    }
    if (activeMode === 'JOIN_WITH_PIN' && !/^\d{4}$/.test(pin)) {
      setErr('Enter the 4-digit Table PIN shared by your friends, or choose Start Separate Bill.');
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/api/guest/session/establish/${token}`, {
        method: 'POST',
        body: JSON.stringify({
          mode: activeMode,
          ...(activeMode === 'JOIN_WITH_PIN' ? { pin } : {}),
          phone: phoneInput,
          countryCode,
          whatsappConsent,
          confirmed: true,
          idempotencyKey: generateIdempotencyKey('sess'),
        }),
      });
      await onEstablished();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to continue. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F7F2] text-[#18231F] flex items-center justify-center p-4 safe-top safe-bottom">
      <div className="w-full max-w-md space-y-4">
        <div className="rounded-3xl bg-white border border-[#E2E5DF] p-6 space-y-5 shadow-sm">
          {/* Branded Header */}
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0F513F] text-white font-extrabold text-base">
              GA
            </div>
            <div>
              <h1 className="font-extrabold text-lg text-[#0F513F] leading-tight">
                {t.brand}
              </h1>
              <p className="text-xs font-semibold text-[#66736D]">
                Welcome to {tableLabel} ({tableCode})
              </p>
            </div>
          </div>

          <p className="text-xs text-[#66736D] leading-relaxed">
            {t.mobileCheckpointTitle}
          </p>

          {/* Mobile Number Input */}
          <div className="space-y-2">
            <label htmlFor="guest-phone" className="text-xs font-bold text-[#18231F] flex items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5 text-[#0F513F]" /> Mobile Number
            </label>
            <div className="flex gap-2">
              <select
                aria-label="Country code"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="min-h-[48px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-2.5 text-xs font-bold text-[#18231F]"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                id="guest-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  setConfirmed(false);
                }}
                placeholder={countryCode === '+91' ? '98765 43210' : 'Mobile number'}
                className="flex-1 min-h-[48px] rounded-xl border border-[#E2E5DF] bg-[#F8F7F2] px-3.5 text-sm font-medium focus:border-[#0F513F] focus:bg-white focus:outline-none"
              />
            </div>

            {normalized && normalized.valid && (
              <p className="text-[11px] font-semibold text-[#16834F] flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" /> Normalized: {normalized.masked}
              </p>
            )}
            {normalized && !normalized.valid && phoneInput.length >= 4 && (
              <p className="text-[11px] font-semibold text-[#C83C3C]">{normalized.error}</p>
            )}
          </div>

          {/* Explicit Confirmation & WhatsApp Transactional Consent */}
          <div className="space-y-2.5 rounded-2xl bg-[#F8F7F2] border border-[#E2E5DF] p-3.5 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0F513F] shrink-0"
              />
              <span className="font-semibold text-[#18231F]">{t.confirmNumberLabel}</span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappConsent}
                onChange={(e) => setWhatsappConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0F513F] shrink-0"
              />
              <span className="text-[#66736D] leading-snug">{t.whatsappConsentLabel}</span>
            </label>

            <p className="text-[10px] text-[#66736D] flex items-start gap-1.5 pt-1 border-t border-[#E2E5DF]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0F513F] shrink-0 mt-0.5" />
              Your number is used only for billing and transactional invoice delivery (no app download, no spam). Browser/PDF invoice is always available.
            </p>
          </div>

          {/* 4-Digit Table PIN vs Separate Bill (Reference Image 5) */}
          {hasActiveSessions ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMode('JOIN_WITH_PIN')}
                  className={`ga-tap min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    mode === 'JOIN_WITH_PIN'
                      ? 'border-[#0F513F] bg-[#E7F3EC] text-[#0F513F]'
                      : 'border-[#E2E5DF] bg-white text-[#66736D]'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" /> Join Friends&apos; Bill
                </button>
                <button
                  type="button"
                  onClick={() => setMode('START_NEW')}
                  className={`ga-tap min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    mode === 'START_NEW'
                      ? 'border-[#0F513F] bg-[#E7F3EC] text-[#0F513F]'
                      : 'border-[#E2E5DF] bg-white text-[#66736D]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" /> Start Separate Bill
                </button>
              </div>

              {mode === 'JOIN_WITH_PIN' ? (
                <div className="space-y-2 rounded-2xl border border-[#E2E5DF] bg-[#F8F7F2] p-3.5">
                  <label htmlFor="table-pin-input" className="text-xs font-bold text-[#18231F] flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-[#0F513F]" /> Enter 4-Digit Table PIN
                  </label>
                  <input
                    id="table-pin-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="w-full min-h-[52px] rounded-xl border border-[#E2E5DF] bg-white text-center font-mono text-2xl font-extrabold tracking-[0.45em] focus:border-[#0F513F] focus:outline-none"
                  />
                  <p className="text-[11px] text-[#66736D]">
                    Don&apos;t have a PIN? Switch to <b>Start Separate Bill</b> so your order stays completely private on its own bill.
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-[#0F513F]/20 bg-[#E7F3EC]/60 p-3.5 text-xs text-[#18231F]">
                  <b>Independent Bill:</b> You&apos;ll get your own private session code (e.g. {tableCode}-B) and 4-digit PIN — completely separate from other guests at this table.
                </div>
              )}
            </div>
          ) : null}

          {err && (
            <p role="alert" className="text-xs font-semibold text-[#C83C3C] bg-red-50 border border-red-200 rounded-xl p-3">
              {err}
            </p>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="ga-tap w-full min-h-[50px] rounded-2xl bg-[#0F513F] hover:bg-[#103F32] text-white font-bold text-sm disabled:opacity-50"
          >
            {busy
              ? 'Starting session...'
              : hasActiveSessions && mode === 'JOIN_WITH_PIN'
                ? 'Join Existing Bill & Continue'
                : hasActiveSessions
                  ? 'Start Separate Bill & Continue'
                  : 'Continue to Menu'}
          </button>
        </div>
      </div>
    </div>
  );
}
