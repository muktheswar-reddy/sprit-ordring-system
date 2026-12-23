# Global Amaravati — QR Dine-In Ordering System

Production-ready QR dine-in ordering platform for **Global Amaravati**, Bengaluru.
- **10 Indoor Benches (`B01`–`B10`)** with **10 unique 128-bit hashed QR tokens**
- **3 Kitchen Stations**: Main Kitchen, Tandoor, Beverages
- **18 Signature Dishes** across 6 categories with authentic food photography
- **Full Stack Monorepo** (`pnpm` + TypeScript strict):
  - `apps/web` — Next.js App Router, Tailwind CSS (Guest, Waiter, KDS, Cashier, Owner)
  - `apps/api` — Node.js, Express, Socket.io, PDFKit, QRCode, dual PostgreSQL (`DATABASE_URL` or embedded PGlite)
  - `packages/shared` — Zod schemas, integer-paise money/tax/round-off/invoice-number helpers, i18n strings
  - `supabase/migrations/001_init.sql` — 20 tables with deny-by-default RLS & append-only audit log trigger

## Quick Start (One Command)
```bash
pnpm install
pnpm build
pnpm dev
```
- Web App: `http://localhost:3000`
- API Server: `http://localhost:4000` (auto-creates database, runs migrations, seeds 10 benches & QR tokens)

## Verification
```bash
pnpm typecheck
pnpm test
pnpm build
```

## Development Staff Credentials (Dev Only)
| Role | Username | Password | Console |
|---|---|---|---|
| Owner | `owner` | `Amaravati@Owner1` | `/admin` |
| Cashier | `cashier` | `Amaravati@Cash1` | `/cashier` |
| Waiter | `waiter` | `Amaravati@Wait1` | `/waiter` |
| Kitchen | `kitchen` | `Amaravati@Chef1` | `/kitchen` |

## 10 Bench QR Standees
Sign in as Owner at `/admin` → **10 Benches & QRs** → **Download All 10 Standees (PDF)** (or rotate any bench's QR token).
