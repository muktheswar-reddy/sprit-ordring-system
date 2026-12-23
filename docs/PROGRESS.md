# Progress Log — Global Amaravati QR Ordering

## Done
- Full `pnpm` monorepo built in TypeScript strict (`packages/shared`, `apps/api`, `apps/web`, `supabase/migrations/001_init.sql`).
- Configured specifically for **10 indoor benches (`B01`–`B10`)** with **10 unique 128-bit hashed QR tokens**.
- Removed all restaurant Wi-Fi banners/notices while preserving offline cart persistence and 10s reconnect polling.
- Generated authentic Global Amaravati food photography across 18 Andhra / South & North Indian dishes (`apps/web/public/images/dishes/*.jpg`).
- Built all screens: Landing (`/`), Guest QR Menu & Status (`/t/[token]`), Locked GST Bill & Demo UPI (`/t/[token]/bill`), Staff Sign In (`/staff/login`), Waiter/Host Floor (`/waiter` and `/host` redirect), Kitchen Display (`/kitchen`), Cashier Terminal (`/cashier`), Owner Dashboard (`/admin`).
- Added smooth GPU-accelerated animations & transitions (`globals.css`, `template.tsx`, staggered cards/grids, shimmer skeletons, slide-up sheets/cart, animated toasts) honoring `prefers-reduced-motion: reduce`.
- Fixed stuck bottom-sheet / cart overlay bug caused by persistent CSS `transform` on `template.tsx` (switched page wrapper to opacity-only `ga-page-enter` and animation fill modes to `backwards` so `position: fixed` overlays always anchor to the viewport).
- Fixed direct `selAddons.sort()` state mutation in guest cart key builder, added Escape/backdrop-close + scroll lock + live price on `Add to order`, visible cart errors inside drawer, and error handling banners on Kitchen & Admin actions.
- Passed `pnpm typecheck` (0 errors), unit & isolated API tests (13/13 passed: `@ga/shared` 9/9, `@ga/api` 4/4), `pnpm build` (Customer `/t/[token]` First Load JS: **142 kB** < 170 kB target), and live end-to-end verification across Guest → Waiter → Kitchen → Bill → Cashier → Admin (1–8 ms API latency).
- Generated both PDF deliverables:
  - `docs/Global_Amaravati_Post_Build_Blueprint.pdf`
  - `docs/Global_Amaravati_10_Bench_QR_Standees.pdf`

## Pending (Before Production Launch)
- Replace placeholder GSTIN/FSSAI in `/admin` → Tax & Brand Settings.
- Configure Supabase PostgreSQL (`DATABASE_URL`), Razorpay live keys + webhook URL, and `NODE_ENV=production` / `DEMO_MODE=false`.
- Deploy `apps/web` and `apps/api` as always-on services behind HTTPS in Mumbai.

## Known Issues
- Local ports 3000 and 3005 were occupied by other processes, so the local preview runs on `http://localhost:3010` (API on `http://localhost:4000`).
- Live Chrome DevTools verification could not attach because remote debugging (`chrome://inspect/#remote-debugging`) was not enabled; all routes, API proxy endpoints, and 15/15 dish images were verified via HTTP checks (`200 OK` / `307` on `/host`).
