'use client';

import { useEffect, useMemo, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  Search,
  ShoppingBag,
  Plus,
  Minus,
  X,
  Bell,
  Droplets,
  ReceiptIndianRupee,
  Clock,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  ChevronRight,
  KeyRound,
  Utensils,
} from 'lucide-react';
import { formatINR, GUEST_STRINGS, type SpiceLevel } from '@ga/shared';
import { apiFetch, generateIdempotencyKey } from '@/lib/api';
import { useRealtime } from '@/lib/useRealtime';
import { DietMark } from '@/components/DietMark';
import { GuestCheckpoint } from '@/components/GuestCheckpoint';

interface Variant {
  id: string;
  label: string;
  priceDeltaPaise: number;
  isDefault: boolean;
}

interface Addon {
  id: string;
  name: string;
  pricePaise: number;
}

interface MenuItem {
  id: string;
  categoryId: string;
  stationName: string;
  name: string;
  description: string;
  dietaryType: 'VEG' | 'EGG' | 'NON_VEG';
  basePricePaise: number;
  spiceDefault: SpiceLevel;
  isPopular: boolean;
  soldOut: boolean;
  imagePath: string;
  variants: Variant[];
  addons: Addon[];
}

interface Category {
  id: string;
  slug: string;
  name: string;
}

interface CartEntry {
  key: string;
  menuItemId: string;
  name: string;
  dietaryType: 'VEG' | 'EGG' | 'NON_VEG';
  variantId: string | null;
  variantLabel: string | null;
  addonIds: string[];
  addonNames: string[];
  spiceLevel: SpiceLevel;
  cookingNote: string;
  unitPricePaise: number;
  qty: number;
}

interface OrderRound {
  id: string;
  roundNumber: number;
  state: string;
  note: string;
  subtotalPaise: number;
  rejectReason: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    name: string;
    variant: string | null;
    qty: number;
    lineTotalPaise: number;
    stationState: string;
  }>;
}

const t = GUEST_STRINGS.en;
const SPICE_OPTIONS: SpiceLevel[] = ['MILD', 'MEDIUM', 'SPICY', 'EXTRA_SPICY'];
const STEP_ORDER = ['PENDING_APPROVAL', 'APPROVED', 'PREPARING', 'READY', 'SERVED'];

export default function GuestBenchPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tableLabel, setTableLabel] = useState('');
  const [tableCode, setTableCode] = useState('');
  const [sessionCode, setSessionCode] = useState('');
  const [needsCheckpoint, setNeedsCheckpoint] = useState(false);
  const [hasActiveSessions, setHasActiveSessions] = useState(false);
  const [phoneMasked, setPhoneMasked] = useState('');
  const [requiresJoinCode, setRequiresJoinCode] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinCodeShown, setJoinCodeShown] = useState<string | null>(null);
  const [billLocked, setBillLocked] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<OrderRound[]>([]);
  const [sessionState, setSessionState] = useState('PENDING');

  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [viewTab, setViewTab] = useState<'MENU' | 'STATUS'>('MENU');

  // Cart (persisted on phone during disconnects)
  const storageKey = `ga_cart_${token?.slice(0, 12) ?? 'default'}`;
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [dinerCount, setDinerCount] = useState(2);
  const [orderNote, setOrderNote] = useState('');
  const [placing, setPlacing] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [cooldowns, setCooldowns] = useState<Record<string, number>>({});

  // Bottom sheet customization
  const [sheetItem, setSheetItem] = useState<MenuItem | null>(null);
  const [selVariant, setSelVariant] = useState<string | null>(null);
  const [selAddons, setSelAddons] = useState<string[]>([]);
  const [selSpice, setSelSpice] = useState<SpiceLevel>('MEDIUM');
  const [selNote, setSelNote] = useState('');

  // Lock background scroll & support Escape key when customization sheet or cart drawer is open
  useEffect(() => {
    const anyModal = Boolean(sheetItem) || cartOpen;
    if (!anyModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSheetItem(null);
        setCartOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [sheetItem, cartOpen]);

  // Load saved cart
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) setCart(JSON.parse(saved) as CartEntry[]);
    } catch {
      // ignore storage errors
    }
  }, [storageKey]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, storageKey]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  };

  const refreshSession = useCallback(async () => {
    try {
      const s = await apiFetch<{
        tableCode: string;
        tableLabel: string;
        sessionCode: string;
        sessionState: string;
        requiresJoinCode: boolean;
        joinCode: string | null;
        phoneMasked: string;
        billLocked: boolean;
        orders: OrderRound[];
        demoMode: boolean;
      }>('/api/guest/session');
      setTableCode(s.tableCode);
      setTableLabel(s.tableLabel);
      setSessionCode(s.sessionCode);
      setSessionState(s.sessionState);
      setRequiresJoinCode(s.requiresJoinCode);
      setJoinCodeShown(s.joinCode);
      setPhoneMasked(s.phoneMasked);
      setBillLocked(s.billLocked);
      setOrders(s.orders);
      setDemoMode(s.demoMode);
    } catch {
      // ignore silent poll errors
    }
  }, []);

  const boot = useCallback(async () => {
    if (!token) return;
    setBooting(true);
    setError(null);
    try {
      const scan = await apiFetch<{
        tableCode: string;
        tableLabel: string;
        hasActiveSessions: boolean;
        authenticated: boolean;
        needsCheckpoint: boolean;
        requiresJoinCode?: boolean;
        sessionCode?: string;
        sessionState?: string;
        demoMode?: boolean;
      }>(`/api/guest/scan/${token}`, { method: 'POST' });

      setTableCode(scan.tableCode);
      setTableLabel(scan.tableLabel);
      setHasActiveSessions(Boolean(scan.hasActiveSessions));
      setDemoMode(Boolean(scan.demoMode));

      if (!scan.authenticated || scan.needsCheckpoint) {
        setNeedsCheckpoint(true);
        setBooting(false);
        return;
      }

      setNeedsCheckpoint(false);
      setSessionCode(scan.sessionCode ?? '');
      setRequiresJoinCode(Boolean(scan.requiresJoinCode));
      setSessionState(scan.sessionState ?? 'PENDING');

      const menuData = await apiFetch<{
        categories: Category[];
        items: MenuItem[];
        demoMode: boolean;
      }>('/api/guest/menu');
      setCategories(menuData.categories);
      setItems(menuData.items);
      setDemoMode(menuData.demoMode);

      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open bench menu.');
    } finally {
      setBooting(false);
    }
  }, [token, refreshSession]);

  useEffect(() => {
    void boot();
  }, [boot]);

  const { connected } = useRealtime('guest', () => {
    void refreshSession();
  });

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    try {
      await apiFetch('/api/guest/join', {
        method: 'POST',
        body: JSON.stringify({ code: joinInput.trim() }),
      });
      setRequiresJoinCode(false);
      await refreshSession();
      showToast('Welcome to the table!');
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Invalid code');
    }
  };

  const openCustomizer = (item: MenuItem) => {
    if (item.soldOut || billLocked) return;
    const defVariant = item.variants.find((v) => v.isDefault) ?? item.variants[0] ?? null;
    setSheetItem(item);
    setSelVariant(defVariant?.id ?? null);
    setSelAddons([]);
    setSelSpice(item.spiceDefault);
    setSelNote('');
  };

  const addFromSheet = () => {
    if (!sheetItem) return;
    const variant = sheetItem.variants.find((v) => v.id === selVariant) ?? null;
    const addons = sheetItem.addons.filter((a) => selAddons.includes(a.id));
    const unitPrice =
      sheetItem.basePricePaise +
      (variant?.priceDeltaPaise ?? 0) +
      addons.reduce((s, a) => s + a.pricePaise, 0);
    const sortedAddonIds = [...selAddons].sort();
    const key = `${sheetItem.id}|${selVariant ?? ''}|${sortedAddonIds.join(',')}|${selSpice}|${selNote.trim()}`;

    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        return prev.map((c) => (c.key === key ? { ...c, qty: c.qty + 1 } : c));
      }
      return [
        ...prev,
        {
          key,
          menuItemId: sheetItem.id,
          name: sheetItem.name,
          dietaryType: sheetItem.dietaryType,
          variantId: variant?.id ?? null,
          variantLabel: variant?.label ?? null,
          addonIds: addons.map((a) => a.id),
          addonNames: addons.map((a) => a.name),
          spiceLevel: selSpice,
          cookingNote: selNote.trim(),
          unitPricePaise: unitPrice,
          qty: 1,
        },
      ];
    });
    setSheetItem(null);
    showToast(`Added ${sheetItem.name}`);
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0),
    );
  };

  const cartCount = cart.reduce((s, c) => s + c.qty, 0);
  const cartSubtotalPaise = cart.reduce((s, c) => s + c.unitPricePaise * c.qty, 0);
  const sheetUnitPricePaise = sheetItem
    ? sheetItem.basePricePaise +
      (sheetItem.variants.find((v) => v.id === selVariant)?.priceDeltaPaise ?? 0) +
      sheetItem.addons
        .filter((a) => selAddons.includes(a.id))
        .reduce((s, a) => s + a.pricePaise, 0)
    : 0;

  const placeOrder = async () => {
    if (cart.length === 0 || placing) return;
    setPlacing(true);
    setCartError(null);
    try {
      const idempotencyKey = generateIdempotencyKey('ord');
      const res = await apiFetch<{ roundNumber: number; subtotalPaise: number }>('/api/guest/orders', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey,
          dinerCount: orders.length === 0 ? dinerCount : 1,
          note: orderNote.trim(),
          items: cart.map((c) => ({
            menuItemId: c.menuItemId,
            variantId: c.variantId,
            addonIds: c.addonIds,
            spiceLevel: c.spiceLevel,
            qty: c.qty,
            cookingNote: c.cookingNote,
          })),
        }),
      });
      setCart([]);
      setOrderNote('');
      setCartOpen(false);
      setViewTab('STATUS');
      await refreshSession();
      showToast(`Round ${res.roundNumber} sent to your waiter for approval!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not place order. Please try again.';
      setCartError(msg);
      showToast(msg);
    } finally {
      setPlacing(false);
    }
  };

  const sendServiceRequest = async (type: 'CALL_WAITER' | 'WATER' | 'REQUEST_BILL') => {
    const now = Date.now();
    if (cooldowns[type] && cooldowns[type]! > now && type !== 'REQUEST_BILL') return;
    try {
      await apiFetch('/api/guest/service-request', {
        method: 'POST',
        body: JSON.stringify({ type }),
      });
      setCooldowns((prev) => ({ ...prev, [type]: now + 30_000 }));
      if (type === 'REQUEST_BILL') {
        await refreshSession();
        window.location.href = `/t/${token}/bill`;
      } else {
        showToast(type === 'WATER' ? 'Water requested — waiter notified.' : 'Waiter called to your bench.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send request.');
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (vegOnly && i.dietaryType !== 'VEG') return false;
      if (activeCategory !== 'ALL' && i.categoryId !== activeCategory) return false;
      if (q && !i.name.toLowerCase().includes(q) && !i.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, vegOnly, activeCategory, search]);

  if (booting) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] p-4 max-w-md mx-auto space-y-4 ga-fade-in">
        <div className="h-14 ga-shimmer rounded-2xl" />
        <div className="h-12 ga-shimmer rounded-2xl" />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-28 ga-shimmer rounded-2xl" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-white border border-[#E5DEC9] p-6 text-center space-y-3 shadow-sm">
          <AlertTriangle className="h-10 w-10 text-[#E8912D] mx-auto" />
          <h1 className="font-bold text-lg text-[#17201C]">Bench QR Issue</h1>
          <p className="text-sm text-[#5C6660]">{error}</p>
          <button
            onClick={() => void boot()}
            className="ga-tap w-full min-h-[48px] rounded-xl bg-[#0F5C43] text-white font-semibold text-sm"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (needsCheckpoint) {
    return (
      <GuestCheckpoint
        token={token}
        tableCode={tableCode}
        tableLabel={tableLabel}
        hasActiveSessions={hasActiveSessions}
        onEstablished={boot}
      />
    );
  }

  if (requiresJoinCode) {
    return (
      <div className="min-h-screen bg-[#FBF8F2] flex items-center justify-center p-6">
        <form
          onSubmit={handleJoinSubmit}
          className="max-w-sm w-full rounded-2xl bg-white border border-[#E5DEC9] p-6 text-center space-y-4 shadow-sm"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F5C43]/10 text-[#0F5C43]">
            <KeyRound className="h-6 w-6" />
          </div>
          <div>
            <h1 className="font-bold text-xl text-[#0F5C43]">{t.brand}</h1>
            <p className="text-sm font-semibold text-[#17201C] mt-1">{tableLabel} is already open</p>
            <p className="text-xs text-[#5C6660] mt-2">{t.joinCodePrompt}</p>
          </div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="0000"
            className="w-full min-h-[52px] rounded-xl border border-[#D4CCB8] text-center text-2xl font-bold tracking-[0.4em] focus:border-[#0F5C43] focus:outline-none"
          />
          {joinError && <p className="text-xs text-red-700 font-medium">{joinError}</p>}
          <button
            type="submit"
            disabled={joinInput.length !== 4}
            className="ga-tap w-full min-h-[48px] rounded-xl bg-[#0F5C43] text-white font-semibold disabled:opacity-50"
          >
            Join {tableLabel}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FBF8F2] text-[#17201C] pb-28">
      {/* Demo Banner (Dev/Staging only) */}
      {demoMode && (
        <div className="bg-[#E8912D] text-[#17201C] text-[11px] font-bold text-center py-1 px-2 tracking-wide">
          DEMO MODE — Sample prices & test payments only
        </div>
      )}

      {/* Offline Banner */}
      {!connected && (
        <div className="bg-amber-900 text-amber-50 text-xs flex items-center justify-center gap-2 py-2 px-3">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>{t.offlineBanner}</span>
        </div>
      )}

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 bg-[#FBF8F2]/95 backdrop-blur border-b border-[#E5DEC9]">
        <div className="mx-auto max-w-md px-4 pt-3 pb-2 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F5C43] text-[#FBF8F2] font-bold text-sm">
                GA
              </div>
              <div>
                <h1 className="text-base font-extrabold text-[#0F5C43] leading-tight">{t.brand}</h1>
                <p className="text-[11px] text-[#5C6660]">{t.tagline}</p>
              </div>
            </div>
            <div className="rounded-xl bg-[#0F5C43]/10 px-3 py-1.5 text-xs font-bold text-[#0F5C43]">
              {tableLabel || tableCode}
            </div>
          </div>

          {/* Primary guest tab switcher */}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#EFE9DA] p-1">
            <button
              onClick={() => setViewTab('MENU')}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                viewTab === 'MENU' ? 'bg-white text-[#0F5C43] shadow-sm' : 'text-[#5C6660]'
              }`}
            >
              Menu
            </button>
            <button
              onClick={() => setViewTab('STATUS')}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                viewTab === 'STATUS' ? 'bg-white text-[#0F5C43] shadow-sm' : 'text-[#5C6660]'
              }`}
            >
              Status {orders.length > 0 ? `(${orders.length})` : ''}
            </button>
            <Link
              href={`/t/${token}/bill`}
              className="flex min-h-[38px] items-center justify-center rounded-lg text-xs font-bold text-[#5C6660] hover:text-[#0F5C43]"
            >
              Bill
            </Link>
          </div>

          {viewTab === 'MENU' && (
            <>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-[#78827B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t.searchPlaceholder}
                    className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] bg-white pl-9 pr-3 text-sm focus:border-[#0F5C43] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setVegOnly((v) => !v)}
                  className={`ga-tap min-h-[42px] shrink-0 rounded-xl border px-3 text-xs font-bold flex items-center gap-1.5 ${
                    vegOnly
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-[#DDD5C1] bg-white text-[#17201C]'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${vegOnly ? 'bg-white' : 'bg-emerald-700'}`} />
                  Veg
                </button>
              </div>

              {/* Sticky Category Chips */}
              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                <button
                  onClick={() => setActiveCategory('ALL')}
                  className={`ga-tap shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold ${
                    activeCategory === 'ALL'
                      ? 'bg-[#0F5C43] text-white'
                      : 'bg-white border border-[#DDD5C1] text-[#17201C]'
                  }`}
                >
                  {t.allCategories}
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setActiveCategory(cat.id)}
                    className={`ga-tap shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold ${
                      activeCategory === cat.id
                        ? 'bg-[#0F5C43] text-white'
                        : 'bg-white border border-[#DDD5C1] text-[#17201C]'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 pt-4 space-y-4">
        {/* Quick service actions */}
        <div className="grid grid-cols-3 gap-2">
          <button
            onClick={() => void sendServiceRequest('CALL_WAITER')}
            className="ga-tap min-h-[44px] rounded-xl bg-white border border-[#E5DEC9] px-2 text-xs font-semibold flex items-center justify-center gap-1.5 text-[#17201C]"
          >
            <Bell className="h-3.5 w-3.5 text-[#E8912D]" /> {t.callWaiter}
          </button>
          <button
            onClick={() => void sendServiceRequest('WATER')}
            className="ga-tap min-h-[44px] rounded-xl bg-white border border-[#E5DEC9] px-2 text-xs font-semibold flex items-center justify-center gap-1.5 text-[#17201C]"
          >
            <Droplets className="h-3.5 w-3.5 text-sky-600" /> {t.requestWater}
          </button>
          <button
            onClick={() => void sendServiceRequest('REQUEST_BILL')}
            className="ga-tap min-h-[44px] rounded-xl bg-white border border-[#E5DEC9] px-2 text-xs font-semibold flex items-center justify-center gap-1.5 text-[#0F5C43]"
          >
            <ReceiptIndianRupee className="h-3.5 w-3.5" /> Bill
          </button>
        </div>

        {/* Join PIN & independent session badge for authorized participants only */}
        {joinCodeShown && (
          <div className="rounded-2xl bg-[#E7F3EC] border border-[#0F513F]/20 px-4 py-3 flex items-center justify-between gap-2">
            <div className="text-xs text-[#0F513F]">
              <div className="font-bold">
                Bill {sessionCode || tableCode} • Share Table PIN with friends
              </div>
              {phoneMasked && <div className="text-[11px] opacity-80">Invoice phone: {phoneMasked}</div>}
            </div>
            <span className="font-mono text-lg font-extrabold tracking-widest text-[#0F513F] bg-white rounded-xl px-3 py-1 border border-[#0F513F]/20">
              {joinCodeShown}
            </span>
          </div>
        )}

        {billLocked && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-center justify-between">
            <span>Bill requested — ordering is paused.</span>
            <Link href={`/t/${token}/bill`} className="font-bold underline">View Bill →</Link>
          </div>
        )}

        {viewTab === 'MENU' ? (
          <div key={`menu-${activeCategory}-${vegOnly}`} className="ga-stagger space-y-3">
            {filteredItems.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-8 text-center text-sm text-[#5C6660]">
                <Utensils className="h-8 w-8 mx-auto mb-2 text-[#B8B09E]" />
                No dishes match your filter.
              </div>
            ) : (
              filteredItems.map((item) => {
                const qtyInCart = cart
                  .filter((c) => c.menuItemId === item.id)
                  .reduce((s, c) => s + c.qty, 0);
                return (
                  <article
                    key={item.id}
                    className={`ga-card rounded-2xl bg-white border border-[#E5DEC9] p-3 flex gap-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${
                      item.soldOut ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <DietMark type={item.dietaryType} />
                          {item.isPopular && (
                            <span className="rounded-full bg-[#E8912D]/15 px-2 py-0.5 text-[10px] font-bold text-[#9A580A]">
                              Popular
                            </span>
                          )}
                        </div>
                        <h3 className="font-bold text-[15px] text-[#17201C] mt-1 leading-snug">{item.name}</h3>
                        <p className="text-xs text-[#5C6660] line-clamp-2 mt-0.5">{item.description}</p>
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="font-extrabold text-[15px] text-[#17201C]">
                          {formatINR(item.basePricePaise)}
                        </span>
                        {item.soldOut ? (
                          <span className="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600">
                            {t.soldOut}
                          </span>
                        ) : (
                          <button
                            onClick={() => openCustomizer(item)}
                            disabled={billLocked}
                            className="ga-tap min-h-[38px] rounded-xl bg-[#0F5C43] px-4 text-xs font-bold text-white flex items-center gap-1 disabled:opacity-40"
                          >
                            {qtyInCart > 0 ? `${qtyInCart} added` : (
                              <>
                                <Plus className="h-3.5 w-3.5" /> {t.add}
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-[#EFE9DA]">
                      <img
                        src={item.imagePath}
                        alt={item.name}
                        loading="lazy"
                        className="ga-img-zoom h-full w-full object-cover"
                      />
                    </div>
                  </article>
                );
              })
            )}
          </div>
        ) : (
          /* LIVE STATUS VIEW */
          <div key="status-view" className="ga-fade-up space-y-3">
            {orders.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-8 text-center text-sm text-[#5C6660]">
                <Clock className="h-8 w-8 mx-auto mb-2 text-[#B8B09E]" />
                No rounds placed yet. Browse the menu to order!
              </div>
            ) : (
              orders.map((ord) => {
                const idx = STEP_ORDER.indexOf(ord.state);
                const rejected = ord.state === 'REJECTED' || ord.state === 'CANCELLED';
                return (
                  <div key={ord.id} className="rounded-2xl bg-white border border-[#E5DEC9] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-sm text-[#0F5C43]">Round {ord.roundNumber}</span>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          rejected
                            ? 'bg-red-100 text-red-700'
                            : ord.state === 'SERVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-[#E8912D]/15 text-[#9A580A]'
                        }`}
                      >
                        {t.roundStatus[ord.state as keyof typeof t.roundStatus] ?? ord.state}
                      </span>
                    </div>

                    {rejected ? (
                      <p className="text-xs text-red-700 bg-red-50 rounded-xl p-2.5">
                        Reason: {ord.rejectReason ?? 'Unable to prepare this order.'}
                      </p>
                    ) : (
                      <div className="grid grid-cols-5 gap-1">
                        {['Sent', 'Accepted', 'Cooking', 'Ready', 'Served'].map((label, stepIdx) => (
                          <div key={label} className="text-center space-y-1">
                            <div
                              className={`h-1.5 rounded-full transition-colors ${
                                stepIdx <= idx ? 'bg-[#0F5C43]' : 'bg-[#E5DEC9]'
                              }`}
                            />
                            <span
                              className={`block text-[10px] font-semibold ${
                                stepIdx <= idx ? 'text-[#0F5C43]' : 'text-[#8C948F]'
                              }`}
                            >
                              {label}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <ul className="divide-y divide-[#F2ECE0] text-xs">
                      {ord.items.map((it) => (
                        <li key={it.id} className="py-1.5 flex justify-between gap-2">
                          <span>
                            <b>{it.qty}×</b> {it.name} {it.variant ? `(${it.variant})` : ''}
                          </span>
                          <span className="font-semibold">{formatINR(it.lineTotalPaise)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })
            )}

            <Link
              href={`/t/${token}/bill`}
              className="ga-tap flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F5C43] text-sm font-bold text-white"
            >
              View Bill & Pay ({sessionState}) <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </main>

      {/* Sticky Bottom Cart Bar */}
      {cartCount > 0 && !cartOpen && (
        <div className="ga-bar-in fixed bottom-4 left-0 right-0 z-30 px-4">
          <button
            onClick={() => setCartOpen(true)}
            className="ga-tap mx-auto flex w-full max-w-md min-h-[54px] items-center justify-between rounded-2xl bg-[#0F5C43] px-5 text-white shadow-lg"
          >
            <div className="flex items-center gap-2.5 text-sm font-bold">
              <ShoppingBag className="h-5 w-5 text-[#E8912D]" />
              <span>{cartCount} {cartCount === 1 ? 'item' : 'items'}</span>
            </div>
            <div className="flex items-center gap-1.5 text-sm font-extrabold">
              <span>{formatINR(cartSubtotalPaise)}</span>
              <ChevronRight className="h-4 w-4" />
            </div>
          </button>
        </div>
      )}

      {/* Customization Bottom Sheet */}
      {sheetItem && (
        <div
          onClick={() => setSheetItem(null)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ga-sheet-panel w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#FBF8F2] max-h-[88vh] overflow-y-auto p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <DietMark type={sheetItem.dietaryType} />
                  <h2 className="font-extrabold text-lg text-[#17201C]">{sheetItem.name}</h2>
                </div>
                <p className="text-xs text-[#5C6660] mt-1">{sheetItem.description}</p>
              </div>
              <button
                onClick={() => setSheetItem(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EFE9DA]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sheetItem.variants.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#5C6660]">Portion Size</h3>
                <div className="grid grid-cols-2 gap-2">
                  {sheetItem.variants.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => setSelVariant(v.id)}
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold flex items-center justify-between ${
                        selVariant === v.id
                          ? 'border-[#0F5C43] bg-[#0F5C43]/10 text-[#0F5C43]'
                          : 'border-[#DDD5C1] bg-white'
                      }`}
                    >
                      <span>{v.label}</span>
                      <span>{formatINR(sheetItem.basePricePaise + v.priceDeltaPaise)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#5C6660]">Spice Level</h3>
              <div className="grid grid-cols-2 gap-2">
                {SPICE_OPTIONS.map((sp) => (
                  <button
                    key={sp}
                    onClick={() => setSelSpice(sp)}
                    className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold ${
                      selSpice === sp
                        ? 'border-[#E8912D] bg-[#E8912D]/15 text-[#9A580A]'
                        : 'border-[#DDD5C1] bg-white'
                    }`}
                  >
                    {t.spiceLabels[sp]}
                  </button>
                ))}
              </div>
            </div>

            {sheetItem.addons.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#5C6660]">Add-ons</h3>
                <div className="space-y-1.5">
                  {sheetItem.addons.map((a) => {
                    const checked = selAddons.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        onClick={() =>
                          setSelAddons((prev) =>
                            checked ? prev.filter((id) => id !== a.id) : [...prev, a.id],
                          )
                        }
                        className={`w-full min-h-[44px] rounded-xl border px-3 text-xs font-semibold flex items-center justify-between ${
                          checked
                            ? 'border-[#0F5C43] bg-[#0F5C43]/10 text-[#0F5C43]'
                            : 'border-[#DDD5C1] bg-white'
                        }`}
                      >
                        <span>{a.name}</span>
                        <span>+{formatINR(a.pricePaise)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-[#5C6660]">
                Cooking Note ({selNote.length}/140)
              </label>
              <input
                maxLength={140}
                value={selNote}
                onChange={(e) => setSelNote(e.target.value)}
                placeholder="e.g., Less oil, no onion, extra crispy"
                className="w-full min-h-[44px] rounded-xl border border-[#DDD5C1] bg-white px-3 text-sm focus:border-[#0F5C43] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={addFromSheet}
              className="ga-tap w-full min-h-[50px] rounded-2xl bg-[#0F5C43] text-white font-bold text-sm"
            >
              Add to order • {formatINR(sheetUnitPricePaise)}
            </button>
          </div>
        </div>
      )}

      {/* Cart Drawer */}
      {cartOpen && (
        <div
          onClick={() => setCartOpen(false)}
          className="ga-sheet-backdrop fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ga-sheet-panel w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#FBF8F2] max-h-[88vh] overflow-y-auto p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-lg text-[#17201C]">Your Order ({tableLabel})</h2>
              <button
                onClick={() => setCartOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EFE9DA]"
                aria-label="Close cart"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {cart.map((c) => (
                <div key={c.key} className="rounded-2xl bg-white border border-[#E5DEC9] p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <DietMark type={c.dietaryType} />
                      <span className="font-bold text-sm truncate">{c.name}</span>
                    </div>
                    <p className="text-[11px] text-[#5C6660]">
                      {[c.variantLabel, t.spiceLabels[c.spiceLevel], ...c.addonNames].filter(Boolean).join(' • ')}
                    </p>
                    {c.cookingNote && (
                      <p className="text-[11px] text-[#9A580A] font-medium mt-0.5">Note: {c.cookingNote}</p>
                    )}
                    <p className="text-xs font-extrabold mt-1">{formatINR(c.unitPricePaise * c.qty)}</p>
                  </div>
                  <div className="flex items-center gap-2 rounded-xl bg-[#0F5C43] text-white px-2 py-1">
                    <button onClick={() => updateCartQty(c.key, -1)} className="h-7 w-7 flex items-center justify-center">
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-xs font-bold w-4 text-center">{c.qty}</span>
                    <button onClick={() => updateCartQty(c.key, 1)} className="h-7 w-7 flex items-center justify-center">
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {orders.length === 0 && (
              <div className="rounded-2xl bg-white border border-[#E5DEC9] p-3 flex items-center justify-between">
                <span className="text-xs font-bold">{t.dinerCountLabel}</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setDinerCount((n) => Math.max(1, n - 1))}
                    className="h-8 w-8 rounded-lg bg-[#EFE9DA] font-bold"
                  >
                    -
                  </button>
                  <span className="w-6 text-center text-sm font-bold">{dinerCount}</span>
                  <button
                    onClick={() => setDinerCount((n) => Math.min(12, n + 1))}
                    className="h-8 w-8 rounded-lg bg-[#EFE9DA] font-bold"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            <input
              maxLength={140}
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder="Optional order note (e.g., Serve starters first)"
              className="w-full min-h-[42px] rounded-xl border border-[#DDD5C1] bg-white px-3 text-xs focus:border-[#0F5C43] focus:outline-none"
            />

            <div className="border-t border-[#E5DEC9] pt-3 flex items-center justify-between text-sm">
              <span className="text-[#5C6660] font-medium">{t.subtotalBeforeTaxes}</span>
              <span className="font-extrabold text-lg">{formatINR(cartSubtotalPaise)}</span>
            </div>

            <p className="text-[11px] text-center text-[#5C6660]">{t.approvalNotice}</p>

            {cartError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">
                {cartError}
              </div>
            )}

            <button
              type="button"
              onClick={() => void placeOrder()}
              disabled={placing || billLocked}
              className="ga-tap w-full min-h-[52px] rounded-2xl bg-[#0F5C43] text-white font-bold text-sm disabled:opacity-50"
            >
              {placing ? 'Sending order...' : `${t.placeOrder} • ${formatINR(cartSubtotalPaise)}`}
            </button>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="ga-toast fixed top-20 left-1/2 z-50 rounded-xl bg-[#17201C] text-white px-4 py-2.5 text-xs font-semibold shadow-lg flex items-center gap-2 max-w-[90vw]">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
