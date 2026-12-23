import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type http from 'node:http';
import { createApp } from './server.js';
import { closeDb } from './db.js';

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

beforeAll(async () => {
  const appBundle = await createApp();
  server = appBundle.server;
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 4001;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeDb();
});

describe('Global Amaravati API — Full Journey & Security', () => {
  it('seeds exactly 10 benches (B01–B10) with unique QR tokens', async () => {
    const res = await fetch(`${baseUrl}/api/dev/benches`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { benches: Array<{ code: string; rawToken: string }> };
    expect(data.benches.length).toBe(10);
    expect(data.benches[0]?.code).toBe('B01');
    expect(data.benches[9]?.code).toBe('B10');
    const uniqueTokens = new Set(data.benches.map((b) => b.rawToken));
    expect(uniqueTokens.size).toBe(10);
  });

  it('rejects wrong role access with 403 and unauthenticated with 401', async () => {
    const unauth = await fetch(`${baseUrl}/api/admin/overview`);
    expect(unauth.status).toBe(401);

    const loginWaiter = await fetch(`${baseUrl}/api/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'waiter', password: 'Amaravati@Wait1' }),
    });
    expect(loginWaiter.status).toBe(200);
    const waiterCookie = getCookie(loginWaiter, 'ga_staff_session')!;

    const forbidden = await fetch(`${baseUrl}/api/admin/settings`, {
      headers: { Cookie: waiterCookie },
    });
    expect(forbidden.status).toBe(403);
  });

  it('runs full dine-in journey with price-tamper immunity, idempotency, atomic approval, bill lock & cookie revocation', async () => {
    const benchesRes = await fetch(`${baseUrl}/api/dev/benches`);
    const { benches } = (await benchesRes.json()) as { benches: Array<{ code: string; rawToken: string }> };
    const bench = benches[0]!;

    // 1. Scan bench QR
    const scanRes = await fetch(`${baseUrl}/api/guest/scan/${bench.rawToken}`, { method: 'POST' });
    expect(scanRes.status).toBe(200);
    const guestCookie = getCookie(scanRes, 'ga_guest_session')!;
    expect(guestCookie).toBeTruthy();

    // 2. Fetch menu and pick Chicken Dum Biryani (₹340 = 34000 paise)
    const menuRes = await fetch(`${baseUrl}/api/guest/menu`, { headers: { Cookie: guestCookie } });
    const menuData = (await menuRes.json()) as { items: Array<{ id: string; name: string; basePricePaise: number }> };
    const biryani = menuData.items.find((i) => i.name.includes('Chicken Dum Biryani'))!;
    expect(biryani).toBeTruthy();

    // 3. Place order attempting to tamper price to 1 paisa (server MUST ignore it!)
    const idemp = `test-order-${Date.now()}`;
    const orderRes = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
      body: JSON.stringify({
        idempotencyKey: idemp,
        dinerCount: 3,
        note: 'Less spicy please',
        items: [{ menuItemId: biryani.id, qty: 2, pricePaise: 1 }],
      }),
    });
    expect(orderRes.status).toBe(201);
    const order1 = (await orderRes.json()) as { orderId: string; subtotalPaise: number; roundNumber: number };
    expect(order1.roundNumber).toBe(1);
    expect(order1.subtotalPaise).toBe(biryani.basePricePaise * 2);

    // 4. Double-tap with same idempotency key returns duplicate:true without creating Round 2
    const dupRes = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
      body: JSON.stringify({
        idempotencyKey: idemp,
        dinerCount: 3,
        items: [{ menuItemId: biryani.id, qty: 2 }],
      }),
    });
    expect(dupRes.status).toBe(200);
    const dupData = (await dupRes.json()) as { duplicate: boolean; orderId: string };
    expect(dupData.duplicate).toBe(true);
    expect(dupData.orderId).toBe(order1.orderId);

    // 5. Waiter logs in and two concurrent approve calls race -> exactly one wins (200), one gets 409
    const loginWaiter = await fetch(`${baseUrl}/api/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'waiter', password: 'Amaravati@Wait1' }),
    });
    const waiterCookie = getCookie(loginWaiter, 'ga_staff_session')!;

    const [a1, a2] = await Promise.all([
      fetch(`${baseUrl}/api/waiter/orders/${order1.orderId}/approve`, { method: 'POST', headers: { Cookie: waiterCookie } }),
      fetch(`${baseUrl}/api/waiter/orders/${order1.orderId}/approve`, { method: 'POST', headers: { Cookie: waiterCookie } }),
    ]);
    const statuses = [a1.status, a2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // 6. Kitchen marks ready -> Waiter marks served
    const loginKitchen = await fetch(`${baseUrl}/api/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'kitchen', password: 'Amaravati@Chef1' }),
    });
    const kitchenCookie = getCookie(loginKitchen, 'ga_staff_session')!;
    const readyRes = await fetch(`${baseUrl}/api/kitchen/orders/${order1.orderId}/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: kitchenCookie },
      body: JSON.stringify({ stationCode: 'ALL' }),
    });
    expect(readyRes.status).toBe(200);

    // 7. Request bill -> locks ordering (409 on new order)
    const billReq = await fetch(`${baseUrl}/api/guest/service-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
      body: JSON.stringify({ type: 'REQUEST_BILL' }),
    });
    expect(billReq.status).toBe(201);

    const lockedOrder = await fetch(`${baseUrl}/api/guest/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
      body: JSON.stringify({
        idempotencyKey: `locked-${Date.now()}`,
        dinerCount: 3,
        items: [{ menuItemId: biryani.id, qty: 1 }],
      }),
    });
    expect(lockedOrder.status).toBe(409);

    // 8. Demo pay marks bill PAID with valid <=16 char invoice number
    const payRes = await fetch(`${baseUrl}/api/guest/pay/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
      body: JSON.stringify({ idempotencyKey: `demo-pay-${Date.now()}` }),
    });
    expect(payRes.status).toBe(200);
    const payData = (await payRes.json()) as { status: string; invoiceNumber: string };
    expect(payData.status).toBe('PAID');
    expect(payData.invoiceNumber.length).toBeLessThanOrEqual(16);

    // 9. Waiter closes bench session -> old guest cookie is revoked (401)
    const sessInfo = await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: guestCookie } });
    const { sessionId } = (await sessInfo.json()) as { sessionId: string };
    const closeRes = await fetch(`${baseUrl}/api/cashier/sessions/${sessionId}/close`, {
      method: 'POST',
      headers: { Cookie: waiterCookie },
    });
    expect(closeRes.status).toBe(200);

    const revoked = await fetch(`${baseUrl}/api/guest/session`, { headers: { Cookie: guestCookie } });
    expect(revoked.status).toBe(401);
  });

  it('rejects forged Razorpay webhook requests', async () => {
    const res = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'deadbeef',
        'x-razorpay-event-id': 'evt_forged_1',
      },
      body: JSON.stringify({ event: 'payment.captured' }),
    });
    expect([400, 503]).toContain(res.status);
  });
});
