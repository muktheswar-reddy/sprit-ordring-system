import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type http from 'node:http';
import { createApp } from './server.js';
import { closeDb } from './db.js';
import { encryptSecret, decryptSecret, signInvoiceDownloadToken } from './crypto.js';
import { stopWhatsAppWorker } from './whatsapp.js';

let server: http.Server;
let baseUrl: string;

function getCookie(res: Response, name: string): string | null {
  const raw = res.headers.getSetCookie?.() ?? [];
  for (const c of raw) {
    if (c.startsWith(`${name}=`)) {
      return c.split(';')[0] ?? null;
    }
  }
  return null;
}

async function loginStaff(username: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  expect(res.status).toBe(200);
  const cookie = getCookie(res, 'ga_staff_session');
  expect(cookie).toBeTruthy();
  return cookie!;
}

beforeAll(async () => {
  const appBundle = await createApp();
  server = appBundle.server;
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 4001;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  stopWhatsAppWorker();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeDb();
});

describe('Global Amaravati API — Full Production Upgrade & Security Suite', () => {
  it('seeds exactly 10 benches (B01–B10) with unique QR tokens and exposes health/readiness', async () => {
    const health = await fetch(`${baseUrl}/api/health/ready`);
    expect(health.status).toBe(200);
    const hJson = (await health.json()) as { ok: boolean; db: string; timezone: string };
    expect(hJson.ok).toBe(true);
    expect(hJson.db).toBe('connected');
    expect(hJson.timezone).toBe('Asia/Kolkata');

    const res = await fetch(`${baseUrl}/api/dev/benches`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { benches: Array<{ code: string; rawToken: string }> };
    expect(data.benches.length).toBe(10);
    expect(data.benches[0]?.code).toBe('B01');
    expect(data.benches[9]?.code).toBe('B10');
    expect(new Set(data.benches.map((b) => b.rawToken)).size).toBe(10);
  });

  it('encrypts and decrypts secrets cleanly with AES-256-GCM', () => {
    const enc = encryptSecret('4821');
    expect(enc.startsWith('gcm$')).toBe(true);
    expect(enc).not.toContain('4821');
    expect(decryptSecret(enc)).toBe('4821');
  });

  it('rejects invalid QR tokens and blocks unauthenticated/wrong-role access (401/403)', async () => {
    const badQr = await fetch(`${baseUrl}/api/guest/scan/00000000000000000000000000000000`, { method: 'POST' });
    expect(badQr.status).toBe(404);

    const unauth = await fetch(`${baseUrl}/api/admin/overview`);
    expect(unauth.status).toBe(401);

    const waiterCookie = await loginStaff('waiter', 'Amaravati@Wait1');
    const forbidden = await fetch(`${baseUrl}/api/admin/settings`, { headers: { Cookie: waiterCookie } });
    expect(forbidden.status).toBe(403);

    const kitchenCookie = await loginStaff('kitchen', 'Amaravati@Chef1');
    const kitchenPay = await fetch(`${baseUrl}/api/cashier/bills`, { headers: { Cookie: kitchenCookie } });
    expect(kitchenPay.status).toBe(403);
  });

  it('enforces mandatory phone checkpoint, 4-digit PIN sharing, bill collision prevention (B01-A vs B01-B), partial kitchen ready, sold-out check, historical integrity & cookie revocation', async () => {
    const benchesRes = await fetch(`${baseUrl}/api/dev/benches`);
    const { benches } = (await benchesRes.json()) as { benches: Array<{ code: string; rawToken: string }> };
    const bench = benches[0]!; // B01

    // 1. Scan bench QR -> does NOT auto-create session or reveal PIN before checkpoint
    const scan1 = await fetch(`${baseUrl}/api/guest/scan/${bench.rawToken}`, { method: 'POST' });
    expect(scan1.status).toBe(200);
    const scan1Json = (await scan1.json()) as { authenticated: boolean; needsCheckpoint: boolean };
    expect(scan1Json.authenticated).toBe(false);
    expect(scan1Json.needsCheckpoint).toBe(true);

    // Ordering without mobile checkpoint cookie MUST fail (401)
    const noPhoneOrder = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: `nophone-${Date.now()}`, dinerCount: 1, items: [] }),
    });
    expect(noPhoneOrder.status).toBe(401);

    // Invalid phone number rejected (400)
    const badPhone = await fetch(`${baseUrl}/api/guest/session/establish/${bench.rawToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'START_NEW',
        phone: '12345',
        countryCode: '+91',
        whatsappConsent: true,
        confirmed: true,
      }),
    });
    expect(badPhone.status).toBe(400);

    // 2. Group A (Customer 1) establishes Session A with valid mobile + WhatsApp consent
    const estA1 = await fetch(`${baseUrl}/api/guest/session/establish/${bench.rawToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'START_NEW',
        phone: '9876543210',
        countryCode: '+91',
        whatsappConsent: true,
        confirmed: true,
        idempotencyKey: `sess-a-${Date.now()}`,
      }),
    });
    expect(estA1.status).toBe(201);
    const cookieA1 = getCookie(estA1, 'ga_guest_session')!;
    const sessA1 = (await estA1.json()) as {
      sessionId: string;
      sessionCode: string;
      joinCode: string;
      phoneMasked: string;
    };
    expect(sessA1.joinCode).toMatch(/^\d{4}$/);
    expect(sessA1.phoneMasked).toBe('+91 ••••••3210');

    // 3. Unauthenticated scan on same B01 shows hasActiveSessions:true WITHOUT revealing PIN
    const scanCheck = await fetch(`${baseUrl}/api/guest/scan/${bench.rawToken}`, { method: 'POST' });
    const scanCheckJson = (await scanCheck.json()) as Record<string, unknown>;
    expect(scanCheckJson.hasActiveSessions).toBe(true);
    expect(scanCheckJson.joinCode).toBeUndefined();

    // 4. Friend A2 joins Session A using correct 4-digit PIN
    const joinA2 = await fetch(`${baseUrl}/api/guest/session/establish/${bench.rawToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'JOIN_WITH_PIN',
        pin: sessA1.joinCode,
        phone: '9876500002',
        countryCode: '+91',
        whatsappConsent: false,
        confirmed: true,
      }),
    });
    expect(joinA2.status).toBe(200);
    const cookieA2 = getCookie(joinA2, 'ga_guest_session')!;
    const sessA2 = (await joinA2.json()) as { sessionId: string; sessionCode: string };
    expect(sessA2.sessionId).toBe(sessA1.sessionId);
    expect(sessA2.sessionCode).toBe(sessA1.sessionCode);

    // 5. Unrelated Stranger B starts a SEPARATE BILL at the EXACT SAME physical bench B01
    const estB = await fetch(`${baseUrl}/api/guest/session/establish/${bench.rawToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'START_NEW',
        phone: '9123456789',
        countryCode: '+91',
        whatsappConsent: true,
        confirmed: true,
      }),
    });
    expect(estB.status).toBe(201);
    const cookieB = getCookie(estB, 'ga_guest_session')!;
    const sessB = (await estB.json()) as { sessionId: string; sessionCode: string; joinCode: string };
    expect(sessB.sessionId).not.toBe(sessA1.sessionId);
    expect(sessB.sessionCode).not.toBe(sessA1.sessionCode);
    expect(sessB.joinCode).not.toBe(sessA1.joinCode);

    // 6. Fetch menu and pick items from TWO DIFFERENT kitchen stations (Main Kitchen + Tandoor)
    const menuRes = await fetch(`${baseUrl}/api/guest/menu`, { headers: { Cookie: cookieA1 } });
    const menuData = (await menuRes.json()) as {
      items: Array<{ id: string; name: string; basePricePaise: number; stationCode: string }>;
    };
    const biryani = menuData.items.find((i) => i.name.includes('Chicken Dum Biryani'))!;
    const naan = menuData.items.find((i) => i.name.includes('Garlic Naan'))!;
    expect(biryani).toBeTruthy();
    expect(naan).toBeTruthy();

    // 7. Place Group A order attempting to tamper price to 1 paisa (server ignores!)
    const idempA = `order-a-${Date.now()}`;
    const orderARes = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA1 },
      body: JSON.stringify({
        idempotencyKey: idempA,
        dinerCount: 3,
        note: 'Less spicy please',
        items: [
          { menuItemId: biryani.id, qty: 2, pricePaise: 1 },
          { menuItemId: naan.id, qty: 1, pricePaise: 1 },
        ],
      }),
    });
    expect(orderARes.status).toBe(201);
    const orderA = (await orderARes.json()) as { orderId: string; subtotalPaise: number; roundNumber: number };
    expect(orderA.roundNumber).toBe(1);
    expect(orderA.subtotalPaise).toBe(biryani.basePricePaise * 2 + naan.basePricePaise);

    // Duplicate tap returns duplicate:true without creating Round 2
    const dupRes = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA1 },
      body: JSON.stringify({
        idempotencyKey: idempA,
        dinerCount: 3,
        items: [{ menuItemId: biryani.id, qty: 2 }],
      }),
    });
    expect(dupRes.status).toBe(200);
    expect(((await dupRes.json()) as { duplicate: boolean }).duplicate).toBe(true);

    // Friend A2 sees Group A's order; Stranger B MUST see ZERO orders!
    const viewA2 = await (await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: cookieA2 } })).json() as { orders: unknown[] };
    expect(viewA2.orders.length).toBe(1);
    const viewB = await (await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: cookieB } })).json() as { orders: unknown[] };
    expect(viewB.orders.length).toBe(0);

    // Stranger B places their own order on Session B
    const orderBRes = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({
        idempotencyKey: `order-b-${Date.now()}`,
        dinerCount: 1,
        items: [{ menuItemId: biryani.id, qty: 1 }],
      }),
    });
    expect(orderBRes.status).toBe(201);

    // 8. Concurrent waiter approval race on Order A -> [200, 409]
    const waiterCookie = await loginStaff('waiter', 'Amaravati@Wait1');
    const [a1, a2] = await Promise.all([
      fetch(`${baseUrl}/api/waiter/orders/${orderA.orderId}/approve`, { method: 'POST', headers: { Cookie: waiterCookie } }),
      fetch(`${baseUrl}/api/waiter/orders/${orderA.orderId}/approve`, { method: 'POST', headers: { Cookie: waiterCookie } }),
    ]);
    expect([a1.status, a2.status].sort()).toEqual([200, 409]);

    // 9. Partial kitchen completion: Main Kitchen marks ready while Tandoor is still pending -> allReady MUST be false!
    const kitchenCookie = await loginStaff('kitchen', 'Amaravati@Chef1');
    const partReady = await fetch(`${baseUrl}/api/kitchen/orders/${orderA.orderId}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: kitchenCookie },
      body: JSON.stringify({ stationCode: 'MAIN_KITCHEN' }),
    });
    expect(partReady.status).toBe(200);
    expect(((await partReady.json()) as { allReady: boolean }).allReady).toBe(false);

    // Now Tandoor marks ready -> allReady becomes true!
    const fullReady = await fetch(`${baseUrl}/api/kitchen/orders/${orderA.orderId}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: kitchenCookie },
      body: JSON.stringify({ stationCode: 'TANDOOR' }),
    });
    expect(fullReady.status).toBe(200);
    expect(((await fullReady.json()) as { allReady: boolean }).allReady).toBe(true);

    // 10. Group A requests bill -> locks Session A ordering (409), does NOT affect Session B!
    const billReqA = await fetch(`${baseUrl}/api/guest/service-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA1 },
      body: JSON.stringify({ type: 'REQUEST_BILL' }),
    });
    expect(billReqA.status).toBe(201);

    const lockedA = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA1 },
      body: JSON.stringify({
        idempotencyKey: `locked-a-${Date.now()}`,
        dinerCount: 3,
        items: [{ menuItemId: biryani.id, qty: 1 }],
      }),
    });
    expect(lockedA.status).toBe(409);

    // 11. Group A pays via Demo UPI -> invoice PAID & WhatsApp status honestly AWAITING_CONFIG (never fake DELIVERED)
    const payA = await fetch(`${baseUrl}/api/guest/pay/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA1 },
      body: JSON.stringify({ idempotencyKey: `pay-a-${Date.now()}` }),
    });
    expect(payA.status).toBe(200);
    const payAData = (await payA.json()) as { status: string; invoiceNumber: string; whatsappStatus: string };
    expect(payAData.status).toBe('PAID');
    expect(payAData.invoiceNumber.length).toBeLessThanOrEqual(16);
    expect(payAData.whatsappStatus).toBe('AWAITING_CONFIG');

    // Session B MUST remain completely unaffected!
    const sessBAfter = await (await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: cookieB } })).json() as { sessionState: string };
    expect(sessBAfter.sessionState).not.toBe('PAID');
    expect(sessBAfter.sessionState).not.toBe('CLOSED');

    // 12. Verify guest invoice PDF endpoint & signed single-invoice URL
    const pdfRes = await fetch(`${baseUrl}/api/guest/invoice.pdf`, { headers: { Cookie: cookieA1 } });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');

    const billAData = (await (await fetch(`${baseUrl}/api/guest/bill`, { headers: { Cookie: cookieA1 } })).json()) as {
      totalPaise: number;
      invoice: { id: string };
    };
    const exp = Math.floor(Date.now() / 1000) + 300;
    const validSig = signInvoiceDownloadToken(billAData.invoice.id, exp);
    const signedOk = await fetch(`${baseUrl}/api/public/invoices/${billAData.invoice.id}/pdf?exp=${exp}&sig=${validSig}`);
    expect(signedOk.status).toBe(200);
    const signedBad = await fetch(`${baseUrl}/api/public/invoices/${billAData.invoice.id}/pdf?exp=${exp}&sig=bad`);
    expect(signedBad.status).toBe(403);

    // 13. Historical financial integrity: changing dish price does NOT change paid invoice total!
    const ownerCookie = await loginStaff('owner', 'Amaravati@Owner1');
    await fetch(`${baseUrl}/api/admin/menu/items/${biryani.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ basePricePaise: 99900 }),
    });
    const billAAfterPriceChange = (await (await fetch(`${baseUrl}/api/guest/bill`, { headers: { Cookie: cookieA1 } })).json()) as {
      totalPaise: number;
    };
    expect(billAAfterPriceChange.totalPaise).toBe(billAData.totalPaise);
    // Restore sample price
    await fetch(`${baseUrl}/api/admin/menu/items/${biryani.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ basePricePaise: biryani.basePricePaise }),
    });

    // 14. Sold-out backend check rejects new orders for unavailable item (409)
    await fetch(`${baseUrl}/api/kitchen/menu-items/${naan.id}/sold-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: kitchenCookie },
      body: JSON.stringify({ soldOut: true }),
    });
    const soldOutOrder = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({
        idempotencyKey: `soldout-${Date.now()}`,
        dinerCount: 1,
        items: [{ menuItemId: naan.id, qty: 1 }],
      }),
    });
    expect(soldOutOrder.status).toBe(409);
    // Restore stock
    await fetch(`${baseUrl}/api/kitchen/menu-items/${naan.id}/sold-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: kitchenCookie },
      body: JSON.stringify({ soldOut: false }),
    });

    // 15. Close Session A -> revokes A1 & A2 cookies (401), leaves Session B intact!
    const closeA = await fetch(`${baseUrl}/api/cashier/sessions/${sessA1.sessionId}/close`, {
      method: 'POST',
      headers: { Cookie: ownerCookie },
    });
    expect(closeA.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: cookieA1 } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: cookieA2 } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: cookieB } })).status).toBe(200);
  });

  it('rejects wrong PIN attempts and locks out brute-force guessing without revealing session info', async () => {
    const benchesRes = await fetch(`${baseUrl}/api/dev/benches`);
    const { benches } = (await benchesRes.json()) as { benches: Array<{ code: string; rawToken: string }> };
    const bench2 = benches[1]!; // B02

    let lastStatus = 0;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${baseUrl}/api/guest/session/establish/${bench2.rawToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'JOIN_WITH_PIN',
          pin: '0000',
          phone: '9876543211',
          countryCode: '+91',
          whatsappConsent: false,
          confirmed: true,
        }),
      });
      lastStatus = r.status;
    }
    expect(lastStatus).toBe(429);
  });

  it('rejects forged Razorpay and WhatsApp webhook requests', async () => {
    const rp = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'deadbeef',
        'x-razorpay-event-id': 'evt_forged_1',
      },
      body: JSON.stringify({ event: 'payment.captured' }),
    });
    expect([400, 503]).toContain(rp.status);

    const wa = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': 'sha256=deadbeef',
      },
      body: JSON.stringify({ entry: [] }),
    });
    expect([400, 503]).toContain(wa.status);
  });
});
