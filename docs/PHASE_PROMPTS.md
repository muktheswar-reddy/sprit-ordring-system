# Phase 0 - Plan only
Read AGENTS.md and docs/MASTER_PROMPT.md and look at docs/mockups. Write no code. Give me an implementation plan, database diagram, screen list, risks, questions, and the accounts and keys you need.
# Phase 1 - Foundation
Build the monorepo, migrations, row level security, seed data, staff login, roles, and shared money and tax functions with unit tests. Show test results and stop.
# Phase 2 - Customer
Build QR session security, menu, customisation, cart, place order and live status. Test on a 360px screen in the browser. Show screenshots and stop.
# Phase 3 - Waiter and kitchen
Build both live screens, rounds, requests, alerts, reconnect handling and table moves. Test with three browser windows together. Stop.
# Phase 4 - Bill and payment
Build bill lock, invoices, cashier flow and Razorpay test mode with webhooks. Test duplicate, forged, late and mismatched payments. Stop.
# Phase 5 - Owner
Build dashboard, ledger, menu manager, QR standees, staff, settings, exports and day close. Check totals against the database. Stop.
# Phase 6 - Harden and ship
Act as a hostile tester. Try to break security, money and concurrency. Fix findings, run every check in section 15, measure section 12, and give me a report with anything that still fails. Do not deploy until I approve.
