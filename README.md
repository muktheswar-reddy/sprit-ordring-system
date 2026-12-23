# Global Amaravati — Restaurant Management & Smart QR Ordering System

Commercial-grade, light-themed QR dine-in ordering and restaurant operations platform for **Global Amaravati**, Bengaluru.

## Product Architecture (Single Centralized Backend & Database)
- **Public Application Installation Centre (`/`)**: Pre-login landing page with 3 cards — Owner Dashboard, Kitchen Display System (install + QR), and Waiter Application (install + QR). Exposes zero internal sales, orders, credentials, or customer phone numbers.
- **Unified Owner & Cashier Dashboard (`/admin`)**: Combines analytics, live sales ledger (`Asia/Kolkata`), Billing & Payments (cash/card/UPI), menu & price management, table & QR standee management, WhatsApp e-bill status/resends, staff accounts, Owner TOTP 2FA, Close Day, and append-only Audit Trail. Legacy `/cashier` safely redirects to `/admin?tab=BILLING`.
- **Global Amaravati Kitchen PWA (`/kitchen`)**: Independent installable route-scoped PWA (`/kitchen/manifest.webmanifest`, `/kitchen/sw.js`). Light white & forest-green theme, station routing (`Main Kitchen`, `Tandoor`, `Beverages`), real server-timestamp timers (**never auto-marks food ready** — manual chef confirmation required), sound chime + Web Speech order announcements with queue/deduplication, and Wake Lock.
- **Global Amaravati Waiter PWA (`/waiter`)**: Independent installable route-scoped PWA (`/waiter/manifest.webmanifest`, `/waiter/sw.js`). Light theme, pending approvals, partial/full ready orders, multi-session table overview, Call Waiter / Water / Bill requests, and strict voice policy (spoken announcements strictly only for `Call Waiter`).
- **Customer QR Ordering (`/t/[token]`, `/t/[token]/bill`)**: Browser-based, no app download required. Mandatory mobile number checkpoint (`+91` default, E.164 normalization, explicit confirmation, transactional WhatsApp consent), **4-digit Table PIN & separate billing sessions** (`B01-A`, `B01-B`, etc.) preventing bill collisions, live order tracking, GST invoice PDF download, and automatic WhatsApp e-bill delivery queue after payment.

## Quick Start
```bash
pnpm install
pnpm build
pnpm dev
```
- Web App: `http://localhost:3000`
- API Server: `http://localhost:4000` (auto-runs sorted SQL migrations `001_init.sql` + `002_production_upgrade.sql` and seeds 10 benches & QR tokens)

## Verification
```bash
pnpm typecheck
pnpm test
pnpm build
```

## Development Staff Accounts (Development Only — Not Seeded in Production)
| Role | Username | Password | Destination |
|---|---|---|---|
| Owner | `owner` | `Amaravati@Owner1` | `/admin` |
| Legacy Cashier | `cashier` | `Amaravati@Cash1` | `/admin?tab=BILLING` |
| Waiter | `waiter` | `Amaravati@Wait1` | `/waiter` |
| Kitchen | `kitchen` | `Amaravati@Chef1` | `/kitchen` |

## PWA Installation Instructions
1. Open the public Installation Centre (`/`) on Android Chrome, iOS Safari, or desktop Chrome/Edge.
2. Scan the QR code (or tap **Open Kitchen App** / **Open Waiter App**) on the target device.
3. On Android/Desktop: tap **Install App** (or browser menu → **Install app**). On iOS Safari: tap **Share → Add to Home Screen**.
4. After installing and signing in, tap **Enable Sound & Voice** (Kitchen) or **Enable Alerts** (Waiter) once at the start of the shift.

## Production Deployment & Blockers
See `.env.example` for all required server-side secrets (`DATABASE_URL`, `SESSION_SECRET`, `QR_TOKEN_PEPPER`, `TOTP_ENCRYPTION_KEY`, `RAZORPAY_*`, `WHATSAPP_*`, `VAPID_*`). Always keep `NODE_ENV=production` and `DEMO_MODE=false` in production.

### Remaining External Production Configuration Items
- Replace placeholder GSTIN/FSSAI in `/admin` → Settings.
- Provision managed PostgreSQL (`DATABASE_URL`) and stable HTTPS domain before printing production QR standees.
- Configure official Meta WhatsApp Business Cloud API credentials and approved utility template.
- Configure Razorpay live keys and webhook URL (if online payments are enabled).
- Configure VAPID keys (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`) for background Web Push alerts.
- Complete physical-device testing on target Android tablets/smartphones and iOS Safari devices.
