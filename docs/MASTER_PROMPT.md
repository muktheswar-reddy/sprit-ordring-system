# 1. Role and goal
You are a senior full-stack engineer, product designer and security engineer. Build a production-ready QR dine-in ordering system for "Global Amaravati", Bengaluru. Guests order from their phone with no app and no login. A waiter approves every order, the kitchen cooks from a live screen, the guest pays after the meal, and the owner sees every rupee. Priorities in order: correct money, security, reliability, speed, beauty.

# 2. Stack
- pnpm monorepo, TypeScript strict: apps/web (Next.js App Router, Tailwind), apps/api (Node, Express, Socket.io), packages/shared (Zod schemas, types, money and tax functions).
- Supabase PostgreSQL (Mumbai region) with SQL migrations; Supabase Storage for dish images. Row Level Security on every table, deny by default; only the API writes.
- Deploy web and API as always-on services in or near Mumbai, behind one domain with HTTPS. Do not host Socket.io on serverless functions.
- Use current stable versions, pin them, commit the lockfile.

# 3. Table security
- QR opens /t/{token}: a random 128-bit token per table, stored hashed. Owner can rotate it and reprint.
- Each phone gets an HttpOnly, Secure, SameSite session cookie. Table number always comes from the server, never from the client.
- A table session becomes OPEN only when a waiter approves its first order. Other phones join an open session with a 4-digit code shown to the first guest and the waiter. Limit wrong attempts.
- Cookies stop working when the session closes. A new guest never sees an old bill.
- Waiter sees a "New device" badge. Rate limit by device and table, not only by IP, because guests share the restaurant Wi-Fi.
- No phone number or personal data is required from guests.

# 4. Customer screens (mobile first, 360px up)
- Header: brand, table number. Search, Veg only switch, Veg / Egg / Non-veg marks, sticky category chips: Starters, Main Course, Breads, Rice & Biryani, Beverages, Desserts.
- Dish card: photo, name, short text, price, Add or stepper, Sold out state.
- Bottom sheet: Half/Full or Regular/Large, spice level, add-ons, cooking note (140 characters).
- Cart with quantity edit and clear subtotal "before taxes". Button: Place order. Note: "Sent to your waiter for approval. Pay after your meal."
- Ask diner count on the first order.
- Live status per round: Sent, Accepted, Cooking, Ready, Served, or Rejected with reason.
- Buttons: Call waiter, Water, Request bill. Each has a cooldown.
- Repeat orders join the same bill as Round 2, Round 3.
- Never show "order sent" until the server confirms it.

# 5. Waiter app (/waiter, dark)
- Tabs with counts: Pending, Preparing, Ready, Requests. Sound and vibration after a one-time "Enable alerts" tap.
- Card: table, time waiting, diners, items, options, highlighted note. Repeat orders show an amber badge: "ROUND 2 - REPEAT ORDER (SAME TABLE)".
- Approve, or Reject with reason (out of stock, table empty, duplicate, other). Edit quantity only after confirming with the guest.
- Ready items have a Served button. Table grid: Empty, Pending, Active, Bill requested. Move or merge table.
- Manual order for guests who do not scan.
- Two waiters tapping the same order: only the first wins; the second sees who handled it.
- Escalate visually if an order waits over 2 minutes.

# 6. Kitchen screen (/kitchen, dark, tablet or TV)
- Ticket per order per station: All, Main Kitchen, Tandoor, Beverages. Large table number, round badge, waiter, items, warning pills for notes.
- Timer from server time: 0-5 min teal, 5-10 amber, 10+ red with icon (never colour alone).
- Start cooking and Mark ready, with 10-second Undo. Order is Ready when all its station tickets are ready.
- Keep screen awake, sound toggle, clear "Reconnecting" banner. One-tap Sold out for a dish.

# 7. Bill and payment
- One bill per table session, all approved rounds, no splitting. Rejected and cancelled items are excluded.
- Tax mode set by owner: REGULAR_5 (CGST 2.5% + SGST 2.5% on separate lines), COMPOSITION (bill of supply, no tax lines, required declaration), SPECIFIED_18. Default REGULAR_5. Save the rates used on each bill. Show round-off as its own line.
- Invoice shows: legal name, address, GSTIN, FSSAI number, unique consecutive number per financial year (16 characters max, such as GA/26-27/000123), date, table, items, taxes, total, payment method. Never add service charge automatically.
- Request bill locks ordering. Waiter can reopen it, which cancels the unpaid payment order.
- Online: server creates a Razorpay order for the exact total; open Razorpay Standard Checkout with UPI intent on phones and UPI QR on larger screens. No UPI ID or Collect flow.
- Verify the checkout signature on the server. Verify webhooks with X-Razorpay-Signature over the raw body using the webhook secret. Deduplicate by x-razorpay-event-id. Check order id, amount and currency.
- Mark PAID only from server verification. If the webhook is late, query Razorpay and show "Confirming payment", never "Failed".
- Cash or card: cashier confirms amount and method, with card reference. Flag any double payment for owner refund.
- Demo mode exists only in development and staging, shows a DEMO banner, and the server refuses to start in production if it is on.

# 8. Owner dashboard (/admin, light)
- Today: sales, UPI, cash, card, average bill, tables served, active and unpaid tables, percent change.
- Ledger with search, date and status filters, pagination, full receipt drawer with history.
- Menu manager (categories, dishes, variants, add-ons, stations, photos, stock), tables and QR standee PDF/PNG, staff, brand and tax settings.
- Charts: payment split, top dishes, busy hours. Export CSV, Excel and PDF.
- Close day: expected cash, counted cash, difference, reason, locked record. Warn about unpaid tables.
- Cancel, discount and refund need owner or cashier permission and a reason.

# 9. Database
Tables: restaurants, tables, table_sessions, guest_devices, menu_categories, menu_items, item_variants, addons, stations, orders, order_items, service_requests, invoices, payments, webhook_events, staff_users, staff_sessions, shift_settlements, audit_logs.
- order_items keeps name, variant, add-ons, spice, station and price snapshots.
- Order states: PENDING_APPROVAL, APPROVED, PREPARING, READY, SERVED, REJECTED, CANCELLED. Session states: PENDING, OPEN, BILL_REQUESTED, PAID, CLOSED. Server enforces allowed changes inside transactions.
- Unique constraints: one open session per table, webhook event id, payment id, invoice number, order idempotency key.
- Audit log is append-only. Never hard delete money records.

# 10. Security
- Roles: OWNER, CASHIER, WAITER, KITCHEN. Separate login per person. argon2id hashes, lockout, short revocable sessions in HttpOnly cookies, not localStorage. Owner uses two-factor (TOTP). PIN login only on enrolled devices.
- Check role on every route and every socket join. A guest can only join their own session room.
- Validate all input with Zod. Parameterised queries. CSRF origin checks, strict CORS, CSP (allow Razorpay only where needed), HSTS.
- Re-encode uploads, limit size and type. Block spreadsheet formula injection in exports.
- No secrets or personal data in logs. Run dependency and secret scans.

# 11. Reliability
- Every place-order and payment request carries an idempotency key.
- Sockets only announce changes; screens then refetch from the API. Refetch on reconnect and poll every 10s while disconnected.
- Keep the cart on the phone during network loss. Show a plain offline message.
- Health check, error tracking, daily database backup with a tested restore, and a one-page paper fallback for staff.

# 12. Speed targets (measure on a mid-range Android, 4G)
- Menu main content under 2.0s, interaction response under 200ms, layout shift under 0.1, Lighthouse mobile performance 90+.
- Customer route JavaScript under 170KB gzipped. Server-render the menu. Lazy-load Razorpay and images. AVIF/WebP thumbnails under 60KB. Cache menu and refresh on change.
- New order reaches waiter in under 1s (95th percentile) with 60 phones and 100 orders in a load test.

# 13. Design: calm, premium, satisfying
- Customer: warm ivory #FBF8F2, ink #17201C, deep green #0F5C43, saffron accent #E8912D. Staff dark: #0E1726 with white cards.
- One clean typeface, 8px spacing, large food photos, soft 16px corners, few shadows, 48px touch targets, WCAG AA contrast.
- Motion 150-250ms using only transform and opacity: spring bottom sheet, gentle cart bump, smooth status progress, short success tick, skeleton loaders. Respect reduced motion. Animation never delays a tap.
- All money in INR format. Original UI; do not copy another brand.
- Put all guest text in a translation file, ready for Kannada, Telugu and Hindi.

# 14. Seed and handover
- 12 indoor tables, realistic South and North Indian menu, clearly marked sample prices and placeholder GSTIN/FSSAI.
- Demo staff for each role in development only; production forces a new owner password.
- README, .env.example, one command to start, deployment and restore guide, staff guide in simple English.

# 15. Definition of done (prove each with a test)
- Full journey: scan, order, approve, cook, serve, second round, bill, pay, invoice, ledger.
- Changed client price is ignored. Old cookie and another table's session are refused.
- Double tap makes one order. Duplicate and forged webhooks are safe.
- Tax and rounding unit tests pass. Wrong role gets 403.
- Network drop and reconnect loses nothing. Playwright, load test and build pass.
