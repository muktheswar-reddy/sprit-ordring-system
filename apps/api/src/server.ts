import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Server as SocketServer } from 'socket.io';
import {
  calculateBill,
  formatInvoiceNumber,
  getIndianFinancialYear,
  getTaxConfig,
  sanitizeSpreadsheetCell,
  normalizePhoneE164,
  maskPhoneNumber,
  spokenTableName,
  spokenSessionSuffix,
  PlaceOrderSchema,
  ManualOrderSchema,
  JoinCodeSchema,
  GuestSessionChoiceSchema,
  OtpVerifySchema,
  UpdateBillingRecipientSchema,
  RejectOrderSchema,
  UpdateOrderQtySchema,
  ServiceRequestCreateSchema,
  MoveOrMergeTableSchema,
  CashierConfirmPaymentSchema,
  DiscountOrCancelSchema,
  RefundInvoiceSchema,
  TableUpsertSchema,
  StaffLoginSchema,
  StaffCreateSchema,
  StaffUpdateSchema,
  MenuItemUpsertSchema,
  SettingsUpdateSchema,
  CloseDaySchema,
  PushSubscribeSchema,
  type Role,
  type TaxMode,
} from '@ga/shared';
import { config, isOtpConfigured, isWebPushConfigured, isWhatsAppConfigured } from './config.js';
import { getBusinessDateString, initDb, query, withTransaction, type DbClient } from './db.js';
import { runSeed, type BenchQrRecord } from './seed.js';
import {
  randomTokenHex,
  hashQrToken,
  hashSessionToken,
  hashPinForTable,
  hashPassword,
  verifyPassword,
  verifyTotpCode,
  generateBase32Secret,
  encryptSecret,
  decryptSecret,
  hmacSha256Hex,
  verifyRazorpaySignature,
  verifyMetaWebhookSignature,
  verifyInvoiceDownloadToken,
} from './crypto.js';
import { writeAudit } from './audit.js';
import { logEvent } from './logger.js';
import {
  generateQrPngBuffer,
  generateBenchQrStandeesPdf,
  generateLedgerPdf,
  generateTaxInvoicePdf,
} from './pdf.js';
import {
  allocateSessionCode,
  generateUniqueTablePin,
  revealSessionPin,
  loadInvoicePdfSnapshot,
} from './session-utils.js';
import {
  applyWhatsAppStatusUpdate,
  enqueueWhatsAppInvoiceJob,
  setWhatsAppStatusListener,
  startWhatsAppWorker,
} from './whatsapp.js';
import { sendWebPushToScope } from './push.js';

// Express augmentation
interface StaffPrincipal {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  restaurantId: string;
  sessionId: string;
}

interface GuestPrincipal {
  deviceId: string;
  sessionId: string;
  sessionCode: string;
  sessionLabel: string;
  tableId: string;
  tableCode: string;
  tableLabel: string;
  isPrimary: boolean;
  verified: boolean;
  phoneE164: string | null;
  phoneVerified: boolean;
  whatsappConsent: boolean;
  sessionState: string;
}

declare global {
  namespace Express {
    interface Request {
      staff?: StaffPrincipal;
      guest?: GuestPrincipal;
      rawBody?: Buffer;
      requestId?: string;
    }
  }
}

const GUEST_COOKIE = 'ga_guest_session';
const STAFF_COOKIE = 'ga_staff_session';
const COOLDOWN_MS = 30_000;

function cookieOptions(maxAgeMs: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.isProd,
    path: '/',
    maxAge: maxAgeMs,
  };
}

function paramStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? (val[0] ?? '') : (val ?? '');
}

function getClientIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip || 'unknown';
}

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

export async function createApp(): Promise<{ app: express.Express; server: http.Server; io: SocketServer }> {
  await initDb();

  // Auto-seed if no restaurant exists yet
  const restCheck = await query<{ id: string }>('SELECT id FROM restaurants LIMIT 1');
  if (restCheck.rows.length === 0) {
    await runSeed({ silent: false });
  }

  const app = express();
  const server = http.createServer(app);

  const allowedOrigins = new Set([
    config.webOrigin,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:3010',
    'http://127.0.0.1:3010',
  ]);

  function isOriginAllowed(origin: string | undefined): boolean {
    if (!origin) return true;
    if (allowedOrigins.has(origin)) return true;
    if (!config.isProd) {
      // Allow local dev previews & LAN phone QR testing on any port
      if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin)) {
        return true;
      }
    }
    return false;
  }

  const io = new SocketServer(server, {
    cors: {
      origin: (origin, cb) => {
        if (isOriginAllowed(origin)) return cb(null, true);
        return cb(new Error('CORS blocked'));
      },
      credentials: true,
    },
  });

  function emitUpdate(rooms: string[], event = 'state_changed', payload: Record<string, unknown> = {}) {
    const eventId = crypto.randomUUID();
    const body = { ...payload, eventId, ts: Date.now() };
    for (const room of rooms) {
      io.to(room).emit(event, body);
    }
    // Persist critical events to notification_outbox asynchronously for audit & recovery
    if (
      [
        'order_placed',
        'order_approved',
        'order_rejected',
        'order_ready',
        'order_served',
        'service_request',
        'bill_paid',
        'session_closed',
        'whatsapp_status',
      ].includes(event)
    ) {
      const targetRole = rooms.find((r) => r.startsWith('role:'))?.slice(5) ?? null;
      const sessionRoom = rooms.find((r) => r.startsWith('session:'))?.slice(8) ?? null;
      void query(
        `INSERT INTO notification_outbox (id, event_id, event_type, target_role, session_id, payload, processed_at)
         VALUES ($1,$2,$3,$4,$5,$6,NOW()) ON CONFLICT (event_id) DO NOTHING`,
        [crypto.randomUUID(), eventId, event, targetRole, sessionRoom, JSON.stringify(body)],
      ).catch(() => {});
    }
  }

  setWhatsAppStatusListener((invoiceId, status) => {
    emitUpdate(['role:admin', 'role:cashier'], 'whatsapp_status', { invoiceId, status });
  });

  startWhatsAppWorker();

  app.set('trust proxy', 1);

  // Request correlation ID & structured latency log (redacts secrets/phones/PINs)
  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const reqId = typeof incomingId === 'string' && incomingId.length <= 64 ? incomingId : crypto.randomUUID();
    req.requestId = reqId;
    res.setHeader('x-request-id', reqId);
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      logEvent(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
        reqId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - start,
      });
    });
    next();
  });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: config.isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'unsafe-inline'", 'https://checkout.razorpay.com'],
              connectSrc: ["'self'", 'wss:', 'https://api.razorpay.com', 'https://lumberjack.razorpay.com'],
              frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
              imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
              styleSrc: ["'self'", "'unsafe-inline'"],
            },
          }
        : false,
    }),
  );
  app.use(
    cors({
      origin: (origin, cb) => {
        if (isOriginAllowed(origin)) return cb(null, true);
        return cb(new Error('Origin not allowed'));
      },
      credentials: true,
    }),
  );
  app.use(cookieParser());

  // Capture raw body for Razorpay webhook HMAC verification BEFORE JSON parsing
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    }),
  );

  // Basic CSRF origin check for state-changing browser requests
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.path === '/api/webhooks/razorpay' || req.path === '/api/webhooks/whatsapp') return next();
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin)) {
      res.status(403).json({ error: 'Invalid request origin' });
      return;
    }
    next();
  });

  // Gentle general rate limit (keyed by device cookie + table/IP rather than IP alone)
  const guestLimiter = rateLimit({
    windowMs: 60_000,
    max: 120,
    keyGenerator: (req) => {
      const guestCookie = req.cookies?.[GUEST_COOKIE];
      if (guestCookie) return `g:${guestCookie.slice(0, 16)}`;
      return `ip:${getClientIp(req)}`;
    },
    standardHeaders: true,
    legacyHeaders: false,
  });

  // Helpers: load menu
  async function loadFullMenu(includeInactive = false) {
    const categories = await query<{
      id: string;
      slug: string;
      name: string;
      sort_order: number;
      active: boolean;
    }>(
      `SELECT id, slug, name, sort_order, active FROM menu_categories
       ${includeInactive ? '' : 'WHERE active = true'}
       ORDER BY sort_order ASC`,
    );
    const stations = await query<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM stations ORDER BY sort_order ASC`,
    );
    const items = await query<{
      id: string;
      category_id: string;
      station_id: string;
      name: string;
      description: string;
      dietary_type: string;
      base_price_paise: number;
      spice_default: string;
      is_popular: boolean;
      sold_out: boolean;
      active: boolean;
      image_path: string;
      sort_order: number;
    }>(
      `SELECT id, category_id, station_id, name, description, dietary_type,
              base_price_paise, spice_default, is_popular, sold_out, active, image_path, sort_order
       FROM menu_items
       ${includeInactive ? '' : 'WHERE active = true'}
       ORDER BY sort_order ASC, name ASC`,
    );
    const variants = await query<{
      id: string;
      menu_item_id: string;
      label: string;
      price_delta_paise: number;
      is_default: boolean;
      sort_order: number;
    }>(`SELECT id, menu_item_id, label, price_delta_paise, is_default, sort_order FROM item_variants ORDER BY sort_order ASC`);
    const addons = await query<{
      id: string;
      menu_item_id: string;
      name: string;
      price_paise: number;
      active: boolean;
    }>(`SELECT id, menu_item_id, name, price_paise, active FROM addons WHERE active = true ORDER BY name ASC`);

    const stationMap = new Map(stations.rows.map((s) => [s.id, s]));
    return {
      categories: categories.rows,
      stations: stations.rows,
      items: items.rows.map((item) => ({
        id: item.id,
        categoryId: item.category_id,
        stationId: item.station_id,
        stationName: stationMap.get(item.station_id)?.name ?? 'Main Kitchen',
        stationCode: stationMap.get(item.station_id)?.code ?? 'MAIN_KITCHEN',
        name: item.name,
        description: item.description,
        dietaryType: item.dietary_type,
        basePricePaise: item.base_price_paise,
        spiceDefault: item.spice_default,
        isPopular: item.is_popular,
        soldOut: item.sold_out,
        active: item.active,
        imagePath: item.image_path,
        variants: variants.rows
          .filter((v) => v.menu_item_id === item.id)
          .map((v) => ({
            id: v.id,
            label: v.label,
            priceDeltaPaise: v.price_delta_paise,
            isDefault: v.is_default,
          })),
        addons: addons.rows
          .filter((a) => a.menu_item_id === item.id)
          .map((a) => ({ id: a.id, name: a.name, pricePaise: a.price_paise })),
      })),
    };
  }

  // Helper: resolve guest from cookie
  async function requireGuest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const raw = req.cookies?.[GUEST_COOKIE];
      if (!raw || typeof raw !== 'string') {
        res.status(401).json({ error: 'Please scan the QR code on your bench to begin.' });
        return;
      }
      const tokenHash = hashSessionToken(raw);
      const found = await query<{
        device_id: string;
        session_id: string;
        session_code: string | null;
        session_label: string | null;
        is_primary: boolean;
        verified: boolean;
        phone_e164: string | null;
        phone_verified: boolean;
        whatsapp_consent: boolean;
        revoked_at: string | null;
        session_state: string;
        table_id: string;
        table_code: string;
        table_label: string;
      }>(
        `SELECT gd.id AS device_id, gd.session_id, ts.session_code, ts.session_label,
                gd.is_primary, gd.verified, gd.phone_e164, gd.phone_verified, gd.whatsapp_consent,
                gd.revoked_at, ts.state AS session_state,
                t.id AS table_id, t.code AS table_code, t.label AS table_label
         FROM guest_devices gd
         JOIN table_sessions ts ON ts.id = gd.session_id
         JOIN tables t ON t.id = ts.table_id
         WHERE gd.session_cookie_hash = $1`,
        [tokenHash],
      );
      const row = found.rows[0];
      if (!row || row.revoked_at || row.session_state === 'CLOSED') {
        res.clearCookie(GUEST_COOKIE, { path: '/' });
        res.status(401).json({ error: 'This dining session has ended. Please scan the bench QR code again.' });
        return;
      }
      req.guest = {
        deviceId: row.device_id,
        sessionId: row.session_id,
        sessionCode: row.session_code ?? `${row.table_code}-A`,
        sessionLabel: row.session_label ?? 'Session A',
        tableId: row.table_id,
        tableCode: row.table_code,
        tableLabel: row.table_label,
        isPrimary: row.is_primary,
        verified: row.verified,
        phoneE164: row.phone_e164,
        phoneVerified: row.phone_verified,
        whatsappConsent: row.whatsapp_consent,
        sessionState: row.session_state,
      };
      next();
    } catch (err) {
      next(err);
    }
  }

  // Helper: resolve staff from cookie
  async function loadStaffByCookie(raw: string | undefined): Promise<StaffPrincipal | null> {
    if (!raw || typeof raw !== 'string') return null;
    const tokenHash = hashSessionToken(raw);
    const res = await query<{
      session_id: string;
      expires_at: string;
      revoked_at: string | null;
      user_id: string;
      username: string;
      display_name: string;
      role: Role;
      restaurant_id: string;
      active: boolean;
    }>(
      `SELECT ss.id AS session_id, ss.expires_at, ss.revoked_at,
              su.id AS user_id, su.username, su.display_name, su.role, su.restaurant_id, su.active
       FROM staff_sessions ss
       JOIN staff_users su ON su.id = ss.staff_user_id
       WHERE ss.token_hash = $1`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row || row.revoked_at || !row.active) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;
    return {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      restaurantId: row.restaurant_id,
      sessionId: row.session_id,
    };
  }

  function requireStaff(...allowedRoles: Role[]) {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const staff = await loadStaffByCookie(req.cookies?.[STAFF_COOKIE]);
        if (!staff) {
          res.status(401).json({ error: 'Staff sign-in required' });
          return;
        }
        if (allowedRoles.length > 0 && !allowedRoles.includes(staff.role)) {
          res.status(403).json({ error: 'You do not have permission for this action.' });
          return;
        }
        req.staff = staff;
        next();
      } catch (err) {
        next(err);
      }
    };
  }

  // Parse cookies from Socket.io handshake
  function parseCookieHeader(header: string | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!header) return out;
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      out[k] = v;
    }
    return out;
  }

  io.on('connection', (socket) => {
    const cookies = parseCookieHeader(socket.handshake.headers.cookie);

    socket.on('join_guest', async (ack?: (res: { ok: boolean }) => void) => {
      const raw = cookies[GUEST_COOKIE];
      if (!raw) return ack?.({ ok: false });
      const found = await query<{ session_id: string; revoked_at: string | null; state: string }>(
        `SELECT gd.session_id, gd.revoked_at, ts.state
         FROM guest_devices gd JOIN table_sessions ts ON ts.id = gd.session_id
         WHERE gd.session_cookie_hash = $1`,
        [hashSessionToken(raw)],
      );
      const row = found.rows[0];
      if (!row || row.revoked_at || row.state === 'CLOSED') return ack?.({ ok: false });
      socket.join(`session:${row.session_id}`);
      ack?.({ ok: true });
    });

    socket.on('join_staff', async (room: string, ack?: (res: { ok: boolean }) => void) => {
      const staff = await loadStaffByCookie(cookies[STAFF_COOKIE]);
      if (!staff) return ack?.({ ok: false });
      if (room === 'waiter' && ['WAITER', 'CASHIER', 'OWNER'].includes(staff.role)) {
        socket.join('role:waiter');
        return ack?.({ ok: true });
      }
      if (room === 'kitchen' && ['KITCHEN', 'OWNER'].includes(staff.role)) {
        socket.join('role:kitchen');
        return ack?.({ ok: true });
      }
      if (room === 'cashier' && ['CASHIER', 'OWNER'].includes(staff.role)) {
        socket.join('role:cashier');
        return ack?.({ ok: true });
      }
      if (room === 'admin' && staff.role === 'OWNER') {
        socket.join('role:admin');
        return ack?.({ ok: true });
      }
      ack?.({ ok: false });
    });
  });

  // Helper: compute session bill from approved/active orders only
  async function computeSessionBill(sessionId: string, tx?: DbClient) {
    const run = <T = Record<string, unknown>>(s: string, p?: unknown[]) =>
      tx ? tx.query<T>(s, p) : query<T>(s, p);

    const restRes = await run<{
      id: string;
      brand_name: string;
      legal_name: string;
      address: string;
      gstin: string;
      fssai_number: string;
      tax_mode: TaxMode;
      invoice_prefix: string;
      next_invoice_seq: number;
      current_fy: string;
    }>('SELECT * FROM restaurants LIMIT 1');
    const rest = restRes.rows[0]!;

    const invRes = await run<{
      id: string;
      invoice_number: string;
      tax_mode_snapshot: TaxMode;
      discount_paise: number;
      discount_reason: string | null;
      status: string;
      paid_method: string | null;
      issued_at: string;
      paid_at: string | null;
    }>('SELECT * FROM invoices WHERE session_id = $1', [sessionId]);
    const existingInv = invRes.rows[0] ?? null;

    const itemsRes = await run<{
      id: string;
      order_id: string;
      round_number: number;
      item_name_snapshot: string;
      variant_snapshot: string | null;
      addons_snapshot: Array<{ name: string; pricePaise: number }>;
      spice_snapshot: string;
      unit_price_paise: number;
      qty: number;
      line_total_paise: number;
      station_state: string;
    }>(
      `SELECT oi.id, oi.order_id, o.round_number, oi.item_name_snapshot, oi.variant_snapshot,
              oi.addons_snapshot, oi.spice_snapshot, oi.unit_price_paise, oi.qty, oi.line_total_paise,
              oi.station_state
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.session_id = $1
         AND o.state IN ('APPROVED', 'PREPARING', 'READY', 'SERVED')
         AND oi.station_state != 'CANCELLED'
       ORDER BY o.round_number ASC, oi.created_at ASC`,
      [sessionId],
    );

    const subtotalPaise = itemsRes.rows.reduce((sum, item) => sum + item.line_total_paise, 0);
    const taxMode: TaxMode = existingInv?.tax_mode_snapshot ?? rest.tax_mode;
    const discountPaise = existingInv?.discount_paise ?? 0;
    const calc = calculateBill(subtotalPaise, taxMode, discountPaise);
    const taxCfg = getTaxConfig(taxMode);

    return {
      restaurant: rest,
      existingInvoice: existingInv,
      items: itemsRes.rows.map((i) => ({
        id: i.id,
        roundNumber: i.round_number,
        name: i.item_name_snapshot,
        variant: i.variant_snapshot,
        addons: i.addons_snapshot ?? [],
        spice: i.spice_snapshot,
        unitPricePaise: i.unit_price_paise,
        qty: i.qty,
        lineTotalPaise: i.line_total_paise,
      })),
      taxMode,
      taxLabel: taxCfg.label,
      taxDeclaration: taxCfg.declaration,
      ...calc,
    };
  }

  // Helper: ensure invoice exists for a session (locks tax rates & assigns FY invoice number)
  async function ensureInvoice(sessionId: string, tx: DbClient) {
    const existing = await tx.query<{
      id: string;
      invoice_number: string;
      total_paise: number;
      status: string;
      subtotal_paise: number;
      cgst_paise: number;
      sgst_paise: number;
      round_off_paise: number;
      tax_mode_snapshot: TaxMode;
    }>('SELECT * FROM invoices WHERE session_id = $1 FOR UPDATE', [sessionId]);

    const bill = await computeSessionBill(sessionId, tx);
    const sessRow = await tx.query<{
      table_code: string;
      table_label: string;
      session_code: string | null;
      primary_phone_e164: string | null;
      whatsapp_consent: boolean;
    }>(
      `SELECT t.code AS table_code, t.label AS table_label, ts.session_code,
              ts.primary_phone_e164, ts.whatsapp_consent
       FROM table_sessions ts JOIN tables t ON t.id = ts.table_id
       WHERE ts.id = $1`,
      [sessionId],
    );
    const tbl = sessRow.rows[0]!;

    if (existing.rows[0]) {
      const inv = existing.rows[0];
      if (inv.status === 'PAID') return { invoice: inv, bill };
      await tx.query(
        `UPDATE invoices SET subtotal_paise=$1, cgst_paise=$2, sgst_paise=$3,
         round_off_paise=$4, total_paise=$5,
         session_code=COALESCE(session_code, $6),
         recipient_phone_e164=COALESCE(recipient_phone_e164, $7),
         whatsapp_consent_snapshot=COALESCE($8, whatsapp_consent_snapshot),
         updated_at=NOW() WHERE id=$9`,
        [
          bill.subtotalPaise,
          bill.cgstPaise,
          bill.sgstPaise,
          bill.roundOffPaise,
          bill.totalPaise,
          tbl.session_code,
          tbl.primary_phone_e164,
          tbl.whatsapp_consent,
          inv.id,
        ],
      );
      return {
        invoice: {
          ...inv,
          subtotal_paise: bill.subtotalPaise,
          cgst_paise: bill.cgstPaise,
          sgst_paise: bill.sgstPaise,
          round_off_paise: bill.roundOffPaise,
          total_paise: bill.totalPaise,
        },
        bill,
      };
    }

    const fy = getIndianFinancialYear();
    const restRow = await tx.query<{ next_invoice_seq: number; current_fy: string; invoice_prefix: string }>(
      'SELECT next_invoice_seq, current_fy, invoice_prefix FROM restaurants WHERE id = $1 FOR UPDATE',
      [bill.restaurant.id],
    );
    const r = restRow.rows[0]!;
    const seq = r.current_fy === fy ? r.next_invoice_seq : 1;
    const invoiceNumber = formatInvoiceNumber(r.invoice_prefix, fy, seq);

    await tx.query(
      'UPDATE restaurants SET next_invoice_seq = $1, current_fy = $2, updated_at = NOW() WHERE id = $3',
      [seq + 1, fy, bill.restaurant.id],
    );

    const invId = crypto.randomUUID();
    await tx.query(
      `INSERT INTO invoices (
        id, session_id, invoice_number, financial_year, legal_name, address,
        gstin, fssai_number, table_code, table_label, session_code, tax_mode_snapshot,
        cgst_bps, sgst_bps, subtotal_paise, discount_paise, cgst_paise,
        sgst_paise, round_off_paise, total_paise, status,
        recipient_phone_e164, whatsapp_consent_snapshot
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'UNPAID',$21,$22)`,
      [
        invId,
        sessionId,
        invoiceNumber,
        fy,
        bill.restaurant.legal_name,
        bill.restaurant.address,
        bill.restaurant.gstin,
        bill.restaurant.fssai_number,
        tbl.table_code,
        tbl.table_label,
        tbl.session_code,
        bill.taxMode,
        bill.cgstBps,
        bill.sgstBps,
        bill.subtotalPaise,
        bill.discountPaise,
        bill.cgstPaise,
        bill.sgstPaise,
        bill.roundOffPaise,
        bill.totalPaise,
        tbl.primary_phone_e164,
        tbl.whatsapp_consent,
      ],
    );

    return {
      invoice: {
        id: invId,
        invoice_number: invoiceNumber,
        total_paise: bill.totalPaise,
        status: 'UNPAID',
        subtotal_paise: bill.subtotalPaise,
        cgst_paise: bill.cgstPaise,
        sgst_paise: bill.sgstPaise,
        round_off_paise: bill.roundOffPaise,
        tax_mode_snapshot: bill.taxMode,
      },
      bill,
    };
  }

  // Helper: build server-verified order items from cart payload (ignores any client prices!)
  async function priceCartItems(
    items: Array<{
      menuItemId: string;
      variantId?: string | null;
      addonIds: string[];
      spiceLevel: string;
      qty: number;
      cookingNote: string;
    }>,
    tx: DbClient,
  ) {
    const priced: Array<{
      menuItemId: string;
      stationId: string;
      stationCode: string;
      stationName: string;
      name: string;
      dietary: string;
      variantLabel: string | null;
      addons: Array<{ id: string; name: string; pricePaise: number }>;
      spice: string;
      cookingNote: string;
      unitPricePaise: number;
      qty: number;
      lineTotalPaise: number;
    }> = [];

    for (const item of items) {
      const mRes = await tx.query<{
        id: string;
        name: string;
        dietary_type: string;
        base_price_paise: number;
        sold_out: boolean;
        active: boolean;
        station_id: string;
        station_code: string;
        station_name: string;
      }>(
        `SELECT m.id, m.name, m.dietary_type, m.base_price_paise, m.sold_out, m.active,
                s.id AS station_id, s.code AS station_code, s.name AS station_name
         FROM menu_items m JOIN stations s ON s.id = m.station_id
         WHERE m.id = $1`,
        [item.menuItemId],
      );
      const dish = mRes.rows[0];
      if (!dish || !dish.active) throw Object.assign(new Error('One of the selected dishes is unavailable.'), { status: 400 });
      if (dish.sold_out) throw Object.assign(new Error(`${dish.name} is currently sold out.`), { status: 409 });

      let unitPrice = dish.base_price_paise;
      let variantLabel: string | null = null;
      if (item.variantId) {
        const vRes = await tx.query<{ label: string; price_delta_paise: number }>(
          'SELECT label, price_delta_paise FROM item_variants WHERE id = $1 AND menu_item_id = $2',
          [item.variantId, dish.id],
        );
        const v = vRes.rows[0];
        if (!v) throw Object.assign(new Error(`Invalid option selected for ${dish.name}`), { status: 400 });
        unitPrice += v.price_delta_paise;
        variantLabel = v.label;
      }

      const addonSnapshots: Array<{ id: string; name: string; pricePaise: number }> = [];
      for (const aid of item.addonIds) {
        const aRes = await tx.query<{ id: string; name: string; price_paise: number }>(
          'SELECT id, name, price_paise FROM addons WHERE id = $1 AND menu_item_id = $2 AND active = true',
          [aid, dish.id],
        );
        const addon = aRes.rows[0];
        if (!addon) throw Object.assign(new Error(`Invalid add-on for ${dish.name}`), { status: 400 });
        unitPrice += addon.price_paise;
        addonSnapshots.push({ id: addon.id, name: addon.name, pricePaise: addon.price_paise });
      }

      if (unitPrice < 0) unitPrice = 0;
      const lineTotal = unitPrice * item.qty;

      priced.push({
        menuItemId: dish.id,
        stationId: dish.station_id,
        stationCode: dish.station_code,
        stationName: dish.station_name,
        name: dish.name,
        dietary: dish.dietary_type,
        variantLabel,
        addons: addonSnapshots,
        spice: item.spiceLevel,
        cookingNote: item.cookingNote.trim().slice(0, 140),
        unitPricePaise: unitPrice,
        qty: item.qty,
        lineTotalPaise: lineTotal,
      });
    }

    const subtotalPaise = priced.reduce((sum, p) => sum + p.lineTotalPaise, 0);
    return { priced, subtotalPaise };
  }

  // ==================== HEALTH & PUBLIC META ====================
  app.get('/api/health', asyncHandler(async (_req, res) => {
    await query('SELECT 1');
    const tblCount = await query<{ c: number }>('SELECT COUNT(*)::int AS c FROM tables WHERE active = true');
    res.json({
      ok: true,
      service: 'global-amaravati-api',
      demoMode: config.demoMode,
      benchCount: tblCount.rows[0]?.c ?? config.benchCount,
      timezone: config.businessTimezone,
      timestamp: new Date().toISOString(),
    });
  }));

  app.get('/api/health/ready', asyncHandler(async (_req, res) => {
    await query('SELECT 1');
    const pendingJobs = await query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM invoice_delivery_jobs WHERE status IN ('QUEUED','FAILED') AND attempts < max_attempts`,
    );
    res.json({
      ok: true,
      db: 'connected',
      whatsappConfigured: isWhatsAppConfigured(),
      webPushConfigured: isWebPushConfigured(),
      razorpayConfigured: Boolean(config.razorpayKeyId && config.razorpayKeySecret),
      otpConfigured: isOtpConfigured(),
      pendingWhatsAppJobs: pendingJobs.rows[0]?.c ?? 0,
      timezone: config.businessTimezone,
      timestamp: new Date().toISOString(),
    });
  }));

  app.get('/api/pwa/public-config', (_req, res) => {
    res.json({
      appName: 'Global Amaravati',
      version: '2.0.0',
      timezone: config.businessTimezone,
      webPushEnabled: isWebPushConfigured(),
      vapidPublicKey: isWebPushConfigured() ? config.vapidPublicKey : null,
      otpEnabled: isOtpConfigured(),
      whatsappConfigured: isWhatsAppConfigured(),
    });
  });

  // Public QR codes ONLY for staff app installation links (kitchen / waiter) — no credentials or table tokens!
  app.get('/api/pwa/qr/:app.png', asyncHandler(async (req, res) => {
    const appName = paramStr(req.params.app).toLowerCase();
    if (appName !== 'kitchen' && appName !== 'waiter') {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const reqOrigin = req.headers.host
      ? `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers.host}`
      : config.publicBaseUrl;
    const base = config.isProd ? config.publicBaseUrl : reqOrigin;
    const url = `${String(base).replace(/\/$/, '')}/${appName}`;
    const png = await generateQrPngBuffer(url);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(png);
  }));

  // Public helper list ONLY in development (so automated tests can look up bench tokens)
  app.get('/api/dev/benches', asyncHandler(async (_req, res) => {
    if (config.isProd) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const qrFile = path.join(config.dataDir, 'bench-qrs.json');
    if (!fs.existsSync(qrFile)) {
      res.json({ benches: [] });
      return;
    }
    const benches = JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[];
    res.json({ benches });
  }));

  // ==================== WEB PUSH SUBSCRIPTIONS ====================
  app.post('/api/push/subscribe', requireStaff('OWNER', 'CASHIER', 'WAITER', 'KITCHEN'), asyncHandler(async (req, res) => {
    const parsed = PushSubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid push subscription payload.' });
      return;
    }
    const staff = req.staff!;
    const { appScope, subscription, soundEnabled, voiceEnabled } = parsed.data;
    if (appScope === 'kitchen' && !['KITCHEN', 'OWNER'].includes(staff.role)) {
      res.status(403).json({ error: 'Kitchen role required for kitchen push alerts.' });
      return;
    }
    if (appScope === 'waiter' && !['WAITER', 'CASHIER', 'OWNER'].includes(staff.role)) {
      res.status(403).json({ error: 'Waiter role required for waiter push alerts.' });
      return;
    }
    if (appScope === 'admin' && staff.role !== 'OWNER') {
      res.status(403).json({ error: 'Owner role required for admin push alerts.' });
      return;
    }

    await query(
      `INSERT INTO push_subscriptions (
        id, staff_user_id, app_scope, endpoint, p256dh, auth, sound_enabled, voice_enabled, user_agent
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (endpoint) DO UPDATE SET
        staff_user_id = EXCLUDED.staff_user_id,
        app_scope = EXCLUDED.app_scope,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        sound_enabled = EXCLUDED.sound_enabled,
        voice_enabled = EXCLUDED.voice_enabled,
        user_agent = EXCLUDED.user_agent,
        updated_at = NOW()`,
      [
        crypto.randomUUID(),
        staff.id,
        appScope,
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth,
        soundEnabled,
        voiceEnabled,
        String(req.headers['user-agent'] ?? '').slice(0, 180),
      ],
    );

    res.json({ ok: true, webPushConfigured: isWebPushConfigured() });
  }));

  app.delete('/api/push/subscribe', requireStaff('OWNER', 'CASHIER', 'WAITER', 'KITCHEN'), asyncHandler(async (req, res) => {
    const endpoint = String(req.body?.endpoint ?? '');
    if (endpoint) {
      await query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND staff_user_id = $2', [
        endpoint,
        req.staff!.id,
      ]);
    }
    res.json({ ok: true });
  }));

  // ==================== PUBLIC SIGNED INVOICE PDF & WHATSAPP WEBHOOK ====================
  app.get('/api/public/invoices/:id/pdf', asyncHandler(async (req, res) => {
    const invoiceId = paramStr(req.params.id);
    const exp = Number(req.query.exp ?? 0);
    const sig = String(req.query.sig ?? '');
    if (!verifyInvoiceDownloadToken(invoiceId, exp, sig)) {
      res.status(403).json({ error: 'Invoice link is invalid or expired.' });
      return;
    }
    const snap = await loadInvoicePdfSnapshot(invoiceId);
    if (!snap) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const pdf = await generateTaxInvoicePdf(snap);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="Global-Amaravati-${snap.invoiceNumber.replace(/\//g, '-')}.pdf"`,
    );
    res.send(pdf);
  }));

  app.get('/api/webhooks/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (
      mode === 'subscribe' &&
      config.whatsappWebhookVerifyToken &&
      token === config.whatsappWebhookVerifyToken
    ) {
      res.status(200).send(String(challenge ?? ''));
      return;
    }
    res.status(403).json({ error: 'Verification failed' });
  });

  app.post('/api/webhooks/whatsapp', asyncHandler(async (req, res) => {
    const sigHeader = String(req.headers['x-hub-signature-256'] ?? '');
    if (!config.whatsappAppSecret) {
      res.status(503).json({ error: 'WhatsApp webhook secret not configured' });
      return;
    }
    if (!req.rawBody || !verifyMetaWebhookSignature(req.rawBody, sigHeader, config.whatsappAppSecret)) {
      res.status(400).json({ error: 'Invalid WhatsApp webhook signature' });
      return;
    }

    const payload = req.body as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            statuses?: Array<{
              id?: string;
              status?: string;
              errors?: Array<{ message?: string; title?: string }>;
            }>;
          };
        }>;
      }>;
    };

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const st of change.value?.statuses ?? []) {
          if (st.id && st.status) {
            await applyWhatsAppStatusUpdate(
              st.id,
              st.status,
              st.errors?.[0]?.message ?? st.errors?.[0]?.title,
            );
          }
        }
      }
    }
    res.json({ ok: true });
  }));

  // ==================== GUEST ROUTES ====================
  // Step 1: Validate QR token on backend. NEVER reveals PINs, phones, orders, or bills of other sessions.
  app.post('/api/guest/scan/:token', guestLimiter, asyncHandler(async (req, res) => {
    const rawToken = paramStr(req.params.token);
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'Invalid bench QR code.' });
      return;
    }

    const tokenHash = hashQrToken(rawToken);
    const tblRes = await query<{ id: string; code: string; label: string; capacity: number; active: boolean }>(
      'SELECT id, code, label, capacity, active FROM tables WHERE qr_token_hash = $1',
      [tokenHash],
    );
    const table = tblRes.rows[0];
    if (!table || !table.active) {
      res.status(404).json({ error: 'This QR code is inactive or has been rotated. Please scan the updated standee.' });
      return;
    }

    // Check if caller already has a valid, non-revoked device cookie for THIS table
    const existingCookie = req.cookies?.[GUEST_COOKIE];
    if (existingCookie && typeof existingCookie === 'string') {
      const devCheck = await query<{
        device_id: string;
        session_id: string;
        session_code: string | null;
        session_label: string | null;
        table_id: string;
        verified: boolean;
        is_primary: boolean;
        phone_e164: string | null;
        revoked_at: string | null;
        state: string;
      }>(
        `SELECT gd.id AS device_id, gd.session_id, ts.session_code, ts.session_label,
                ts.table_id, gd.verified, gd.is_primary, gd.phone_e164, gd.revoked_at, ts.state
         FROM guest_devices gd JOIN table_sessions ts ON ts.id = gd.session_id
         WHERE gd.session_cookie_hash = $1`,
        [hashSessionToken(existingCookie)],
      );
      const dev = devCheck.rows[0];
      if (dev && !dev.revoked_at && dev.table_id === table.id && dev.state !== 'CLOSED') {
        res.json({
          tableCode: table.code,
          tableLabel: table.label,
          hasActiveSessions: true,
          authenticated: true,
          needsCheckpoint: !dev.phone_e164 || !dev.verified,
          sessionCode: dev.session_code ?? `${table.code}-A`,
          sessionLabel: dev.session_label ?? 'Session A',
          sessionState: dev.state,
          requiresJoinCode: !dev.verified,
          isPrimary: dev.is_primary,
          otpEnabled: isOtpConfigured(),
          demoMode: config.demoMode,
        });
        return;
      }
    }

    // Count active sessions ONLY as a boolean (never leak session codes, PINs, or counts!)
    const activeCheck = await query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM table_sessions
       WHERE table_id = $1 AND state IN ('PENDING', 'OPEN', 'BILL_REQUESTED')`,
      [table.id],
    );

    res.json({
      tableCode: table.code,
      tableLabel: table.label,
      hasActiveSessions: (activeCheck.rows[0]?.c ?? 0) > 0,
      authenticated: false,
      needsCheckpoint: true,
      otpEnabled: isOtpConfigured(),
      demoMode: config.demoMode,
    });
  }));

  // Step 2: Mandatory mobile number checkpoint + choose Start Separate Bill (B01-B) or Join Existing Bill via 4-digit PIN (B01-A)
  app.post('/api/guest/session/establish/:token', guestLimiter, asyncHandler(async (req, res) => {
    const rawToken = paramStr(req.params.token);
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'Invalid bench QR code.' });
      return;
    }
    const parsed = GuestSessionChoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please check your details and try again.' });
      return;
    }

    const phoneResult = normalizePhoneE164(parsed.data.phone, parsed.data.countryCode);
    if (!phoneResult.valid) {
      res.status(400).json({ error: phoneResult.error ?? 'Enter a valid mobile number.' });
      return;
    }

    const tableRes = await query<{ id: string; code: string; label: string; active: boolean }>(
      'SELECT id, code, label, active FROM tables WHERE qr_token_hash = $1',
      [hashQrToken(rawToken)],
    );
    const table = tableRes.rows[0];
    if (!table || !table.active) {
      res.status(404).json({ error: 'This QR code is inactive or has been rotated.' });
      return;
    }

    const { mode, pin, whatsappConsent, idempotencyKey } = parsed.data;
    const ipHash = hashSessionToken(getClientIp(req)).slice(0, 24);
    const rateKey = `table:${table.id}:ip:${ipHash}`;

    const result = await withTransaction(async (tx) => {
      if (mode === 'JOIN_WITH_PIN') {
        if (!pin) {
          throw Object.assign(new Error('Enter the 4-digit Table PIN to join an existing bill.'), { status: 400 });
        }

        // Check persistent lockout for PIN brute-force prevention
        const rlRes = await tx.query<{ attempts: number; locked_until: string | null }>(
          'SELECT attempts, locked_until FROM pin_rate_limits WHERE key = $1 FOR UPDATE',
          [rateKey],
        );
        const rl = rlRes.rows[0];
        if (rl?.locked_until && new Date(rl.locked_until).getTime() > Date.now()) {
          throw Object.assign(
            new Error('Too many incorrect PIN attempts. Please wait 5 minutes or ask your waiter.'),
            { status: 429 },
          );
        }

        const pinHash = hashPinForTable(table.id, pin);
        const matchRes = await tx.query<{
          id: string;
          session_code: string | null;
          session_label: string | null;
          state: string;
          join_code_enc: string | null;
          join_code_plain: string | null;
        }>(
          `SELECT id, session_code, session_label, state, join_code_enc, join_code_plain
           FROM table_sessions
           WHERE table_id = $1
             AND state IN ('PENDING', 'OPEN')
             AND join_code_hash = $2
           FOR UPDATE`,
          [table.id, pinHash],
        );

        const targetSession = matchRes.rows[0];
        if (!targetSession) {
          const nextAttempts = (rl?.attempts ?? 0) + 1;
          const lockUntil = nextAttempts >= 5 ? new Date(Date.now() + 5 * 60_000).toISOString() : null;
          await tx.query(
            `INSERT INTO pin_rate_limits (key, attempts, locked_until, last_attempt_at)
             VALUES ($1,$2,$3,NOW())
             ON CONFLICT (key) DO UPDATE SET
               attempts = $2,
               locked_until = COALESCE($3, pin_rate_limits.locked_until),
               last_attempt_at = NOW()`,
            [rateKey, nextAttempts, lockUntil],
          );
          await writeAudit(
            {
              action: 'TABLE_PIN_FAILED',
              entityType: 'table',
              entityId: table.id,
              afterState: { tableCode: table.code, attempts: nextAttempts, locked: Boolean(lockUntil) },
              ipAddress: getClientIp(req),
            },
            tx,
          );
          // Return failure object instead of throwing so the transaction COMMITS the rate-limit increment!
          return {
            failedStatus: lockUntil ? 429 : 403,
            failedError: lockUntil
              ? 'Too many incorrect PIN attempts. Please wait 5 minutes or ask your waiter.'
              : 'Invalid Table PIN or the session is no longer accepting guests. Check the PIN or start a separate bill.',
          };
        }

        // Clear rate limit on valid join
        await tx.query('DELETE FROM pin_rate_limits WHERE key = $1', [rateKey]);

        const rawCookie = randomTokenHex(24);
        const deviceId = crypto.randomUUID();
        await tx.query(
          `INSERT INTO guest_devices (
            id, session_id, session_cookie_hash, is_primary, verified,
            phone_e164, phone_verified, phone_confirmed_at, whatsapp_consent, whatsapp_consent_at
          ) VALUES ($1,$2,$3,false,true,$4,false,NOW(),$5,CASE WHEN $5 THEN NOW() ELSE NULL END)`,
          [deviceId, targetSession.id, hashSessionToken(rawCookie), phoneResult.e164, whatsappConsent],
        );
        await tx.query(
          `INSERT INTO dining_session_participants (
            id, session_id, guest_device_id, phone_e164, phone_verified, whatsapp_consent,
            whatsapp_consent_at, is_primary, display_label
          ) VALUES ($1,$2,$3,$4,false,$5,CASE WHEN $5 THEN NOW() ELSE NULL END,false,$6)`,
          [
            crypto.randomUUID(),
            targetSession.id,
            deviceId,
            phoneResult.e164,
            whatsappConsent,
            `Guest (${phoneResult.masked.slice(-4)})`,
          ],
        );

        await writeAudit(
          {
            action: 'SESSION_JOINED_VIA_PIN',
            entityType: 'table_session',
            entityId: targetSession.id,
            afterState: { tableCode: table.code, sessionCode: targetSession.session_code, phoneMasked: phoneResult.masked },
            ipAddress: getClientIp(req),
          },
          tx,
        );

        return {
          rawCookie,
          sessionId: targetSession.id,
          sessionCode: targetSession.session_code ?? `${table.code}-A`,
          sessionLabel: targetSession.session_label ?? 'Session A',
          sessionState: targetSession.state,
          isPrimary: false,
          joinCode: revealSessionPin(targetSession.join_code_enc, targetSession.join_code_plain),
        };
      }

      // mode === 'START_NEW': create an independent dining session (B01-A, B01-B, ...)
      if (idempotencyKey) {
        const existing = await tx.query<{
          id: string;
          session_code: string | null;
          session_label: string | null;
          state: string;
          join_code_enc: string | null;
          join_code_plain: string | null;
        }>(
          'SELECT id, session_code, session_label, state, join_code_enc, join_code_plain FROM table_sessions WHERE idempotency_key = $1',
          [idempotencyKey],
        );
        if (existing.rows[0]) {
          const s = existing.rows[0];
          const rawCookie = randomTokenHex(24);
          const deviceId = crypto.randomUUID();
          await tx.query(
            `INSERT INTO guest_devices (
              id, session_id, session_cookie_hash, is_primary, verified,
              phone_e164, phone_verified, phone_confirmed_at, whatsapp_consent, whatsapp_consent_at
            ) VALUES ($1,$2,$3,true,true,$4,false,NOW(),$5,CASE WHEN $5 THEN NOW() ELSE NULL END)`,
            [deviceId, s.id, hashSessionToken(rawCookie), phoneResult.e164, whatsappConsent],
          );
          return {
            rawCookie,
            sessionId: s.id,
            sessionCode: s.session_code ?? `${table.code}-A`,
            sessionLabel: s.session_label ?? 'Session A',
            sessionState: s.state,
            isPrimary: true,
            joinCode: revealSessionPin(s.join_code_enc, s.join_code_plain),
          };
        }
      }

      const { sessionCode, sessionLabel } = await allocateSessionCode(table.id, table.code, tx);
      const { pin: generatedPin, hash: pinHash, encrypted: pinEnc } = await generateUniqueTablePin(table.id, tx);
      const sessionId = crypto.randomUUID();
      const deviceId = crypto.randomUUID();
      const participantId = crypto.randomUUID();
      const rawCookie = randomTokenHex(24);

      await tx.query(
        `INSERT INTO table_sessions (
          id, table_id, session_code, session_label, state,
          join_code_hash, join_code_enc, join_code_plain, diner_count,
          primary_phone_e164, primary_phone_verified, whatsapp_consent, whatsapp_consent_at,
          billing_recipient_participant_id, idempotency_key
        ) VALUES ($1,$2,$3,$4,'PENDING',$5,$6,NULL,1,$7,false,$8,CASE WHEN $8 THEN NOW() ELSE NULL END,$9,$10)`,
        [
          sessionId,
          table.id,
          sessionCode,
          sessionLabel,
          pinHash,
          pinEnc,
          phoneResult.e164,
          whatsappConsent,
          participantId,
          idempotencyKey ?? null,
        ],
      );

      await tx.query(
        `INSERT INTO guest_devices (
          id, session_id, session_cookie_hash, is_primary, verified,
          phone_e164, phone_verified, phone_confirmed_at, whatsapp_consent, whatsapp_consent_at
        ) VALUES ($1,$2,$3,true,true,$4,false,NOW(),$5,CASE WHEN $5 THEN NOW() ELSE NULL END)`,
        [deviceId, sessionId, hashSessionToken(rawCookie), phoneResult.e164, whatsappConsent],
      );

      await tx.query(
        `INSERT INTO dining_session_participants (
          id, session_id, guest_device_id, phone_e164, phone_verified, whatsapp_consent,
          whatsapp_consent_at, is_primary, display_label
        ) VALUES ($1,$2,$3,$4,false,$5,CASE WHEN $5 THEN NOW() ELSE NULL END,true,$6)`,
        [
          participantId,
          sessionId,
          deviceId,
          phoneResult.e164,
          whatsappConsent,
          `Primary (${phoneResult.masked.slice(-4)})`,
        ],
      );

      await writeAudit(
        {
          action: 'SESSION_CREATED',
          entityType: 'table_session',
          entityId: sessionId,
          afterState: {
            tableCode: table.code,
            sessionCode,
            phoneMasked: phoneResult.masked,
            whatsappConsent,
          },
          ipAddress: getClientIp(req),
        },
        tx,
      );

      return {
        rawCookie,
        sessionId,
        sessionCode,
        sessionLabel,
        sessionState: 'PENDING',
        isPrimary: true,
        joinCode: generatedPin,
      };
    });

    if ('failedStatus' in result && result.failedStatus) {
      res.status(result.failedStatus).json({ error: result.failedError });
      return;
    }

    res.cookie(GUEST_COOKIE, result.rawCookie, cookieOptions(8 * 60 * 60 * 1000));
    emitUpdate(['role:waiter'], 'guest_joined', {
      sessionId: result.sessionId,
      tableCode: table.code,
      sessionCode: result.sessionCode,
    });

    res.status(mode === 'START_NEW' ? 201 : 200).json({
      ok: true,
      tableCode: table.code,
      tableLabel: table.label,
      sessionId: result.sessionId,
      sessionCode: result.sessionCode,
      sessionLabel: result.sessionLabel,
      sessionState: result.sessionState,
      isPrimary: result.isPrimary,
      joinCode: result.joinCode,
      phoneMasked: phoneResult.masked,
      whatsappConsent,
      otpEnabled: isOtpConfigured(),
    });
  }));

  // Optional OTP verification hook (never fakes verified status if provider isn't configured)
  app.post('/api/guest/otp/request', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    if (!guest.phoneE164) {
      res.status(400).json({ error: 'Complete the mobile number checkpoint first.' });
      return;
    }
    if (!isOtpConfigured()) {
      res.status(501).json({
        otpConfigured: false,
        verified: false,
        error: 'SMS OTP verification provider is not configured yet. Your mobile number is recorded as confirmed (unverified).',
      });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const expires = new Date(Date.now() + 5 * 60_000).toISOString();
    await query(
      'UPDATE guest_devices SET otp_code_hash=$1, otp_expires_at=$2, otp_attempts=0 WHERE id=$3',
      [hashSessionToken(code), expires, guest.deviceId],
    );

    const providerRes = await fetch(config.otpProviderUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.otpProviderApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: guest.phoneE164, code, template: 'global_amaravati_otp' }),
    });
    if (!providerRes.ok) {
      res.status(502).json({ error: 'Could not dispatch OTP right now. Try again shortly.' });
      return;
    }
    res.json({ ok: true, otpConfigured: true, expiresInSec: 300 });
  }));

  app.post('/api/guest/otp/verify', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const parsed = OtpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter the 6-digit OTP code.' });
      return;
    }
    const guest = req.guest!;
    const devRes = await query<{ otp_code_hash: string | null; otp_expires_at: string | null; otp_attempts: number }>(
      'SELECT otp_code_hash, otp_expires_at, otp_attempts FROM guest_devices WHERE id=$1',
      [guest.deviceId],
    );
    const dev = devRes.rows[0];
    if (!dev?.otp_code_hash || !dev.otp_expires_at || new Date(dev.otp_expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'OTP expired. Please request a new code.' });
      return;
    }
    if (dev.otp_attempts >= 5) {
      res.status(429).json({ error: 'Too many wrong OTP attempts.' });
      return;
    }
    if (hashSessionToken(parsed.data.code) !== dev.otp_code_hash) {
      await query('UPDATE guest_devices SET otp_attempts = otp_attempts + 1 WHERE id = $1', [guest.deviceId]);
      res.status(403).json({ error: 'Incorrect OTP code.' });
      return;
    }
    await query(
      `UPDATE guest_devices SET phone_verified=true, otp_code_hash=NULL, otp_expires_at=NULL WHERE id=$1`,
      [guest.deviceId],
    );
    await query(
      `UPDATE dining_session_participants SET phone_verified=true WHERE guest_device_id=$1`,
      [guest.deviceId],
    );
    if (guest.isPrimary) {
      await query(`UPDATE table_sessions SET primary_phone_verified=true WHERE id=$1`, [guest.sessionId]);
    }
    res.json({ ok: true, phoneVerified: true });
  }));

  app.post('/api/guest/join', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const parsed = JoinCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid 4-digit PIN.' });
      return;
    }
    const guest = req.guest!;
    if (guest.verified) {
      res.json({ ok: true, verified: true });
      return;
    }

    const ok = await withTransaction(async (tx) => {
      const sRes = await tx.query<{ join_code_hash: string; join_attempts: number; join_locked_at: string | null }>(
        'SELECT join_code_hash, join_attempts, join_locked_at FROM table_sessions WHERE id = $1 FOR UPDATE',
        [guest.sessionId],
      );
      const sess = sRes.rows[0]!;
      if (sess.join_attempts >= 5 && sess.join_locked_at) {
        const lockedMs = Date.now() - new Date(sess.join_locked_at).getTime();
        if (lockedMs < 5 * 60_000) {
          throw Object.assign(new Error('Too many wrong attempts. Please ask your waiter.'), { status: 429 });
        }
      }

      const candidateHash = hashPinForTable(guest.tableId, parsed.data.code);
      const legacyHash = hashSessionToken(parsed.data.code);
      if (candidateHash !== sess.join_code_hash && legacyHash !== sess.join_code_hash) {
        const attempts = sess.join_attempts + 1;
        await tx.query(
          'UPDATE table_sessions SET join_attempts=$1, join_locked_at=CASE WHEN $1>=5 THEN NOW() ELSE join_locked_at END WHERE id=$2',
          [attempts, guest.sessionId],
        );
        return false;
      }

      await tx.query('UPDATE guest_devices SET verified = true WHERE id = $1', [guest.deviceId]);
      await tx.query('UPDATE table_sessions SET join_attempts = 0, join_locked_at = NULL WHERE id = $1', [guest.sessionId]);
      return true;
    });

    if (!ok) {
      res.status(403).json({ error: 'Incorrect 4-digit PIN. Check with your group or start a separate bill.' });
      return;
    }

    emitUpdate(['role:waiter'], 'guest_joined', {
      sessionId: guest.sessionId,
      tableCode: guest.tableCode,
      sessionCode: guest.sessionCode,
    });
    res.json({ ok: true, verified: true });
  }));

  app.get('/api/guest/menu', guestLimiter, requireGuest, asyncHandler(async (_req, res) => {
    const menu = await loadFullMenu(false);
    const rest = await query<{ brand_name: string; city: string; tax_mode: TaxMode }>(
      'SELECT brand_name, city, tax_mode FROM restaurants LIMIT 1',
    );
    res.json({
      restaurant: rest.rows[0],
      demoMode: config.demoMode,
      ...menu,
    });
  }));

  app.get('/api/guest/session', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    const sessRes = await query<{
      id: string;
      session_code: string | null;
      session_label: string | null;
      state: string;
      diner_count: number;
      join_code_enc: string | null;
      join_code_plain: string | null;
      bill_locked_at: string | null;
      primary_phone_e164: string | null;
      primary_phone_verified: boolean;
      whatsapp_consent: boolean;
      billing_recipient_participant_id: string | null;
    }>(
      `SELECT id, session_code, session_label, state, diner_count, join_code_enc, join_code_plain,
              bill_locked_at, primary_phone_e164, primary_phone_verified, whatsapp_consent,
              billing_recipient_participant_id
       FROM table_sessions WHERE id = $1`,
      [guest.sessionId],
    );
    const sess = sessRes.rows[0]!;

    const participantsRes = await query<{
      id: string;
      phone_e164: string | null;
      phone_verified: boolean;
      whatsapp_consent: boolean;
      is_primary: boolean;
      display_label: string;
      joined_at: string;
    }>(
      `SELECT id, phone_e164, phone_verified, whatsapp_consent, is_primary, display_label, joined_at
       FROM dining_session_participants WHERE session_id = $1 AND left_at IS NULL
       ORDER BY is_primary DESC, joined_at ASC`,
      [guest.sessionId],
    );

    const ordersRes = await query<{
      id: string;
      round_number: number;
      state: string;
      note: string;
      subtotal_paise: number;
      reject_reason: string | null;
      created_at: string;
      approved_at: string | null;
      preparing_at: string | null;
      ready_at: string | null;
      served_at: string | null;
    }>(
      `SELECT id, round_number, state, note, subtotal_paise, reject_reason,
              created_at, approved_at, preparing_at, ready_at, served_at
       FROM orders WHERE session_id = $1 ORDER BY round_number DESC`,
      [guest.sessionId],
    );

    const itemsRes = await query<{
      id: string;
      order_id: string;
      item_name_snapshot: string;
      variant_snapshot: string | null;
      addons_snapshot: Array<{ name: string; pricePaise: number }>;
      spice_snapshot: string;
      cooking_note: string;
      qty: number;
      line_total_paise: number;
      station_state: string;
    }>(
      `SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.session_id = $1 ORDER BY oi.created_at ASC`,
      [guest.sessionId],
    );

    const reqRes = await query<{ id: string; type: string; status: string; created_at: string }>(
      `SELECT id, type, status, created_at FROM service_requests
       WHERE session_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [guest.sessionId],
    );

    // Reveal active 4-digit PIN ONLY to authorized verified participants of this session
    const revealedPin =
      guest.verified && sess.state !== 'CLOSED'
        ? revealSessionPin(sess.join_code_enc, sess.join_code_plain)
        : null;

    res.json({
      tableCode: guest.tableCode,
      tableLabel: guest.tableLabel,
      sessionId: guest.sessionId,
      sessionCode: sess.session_code ?? `${guest.tableCode}-A`,
      sessionLabel: sess.session_label ?? 'Session A',
      sessionState: sess.state,
      dinerCount: sess.diner_count,
      isPrimary: guest.isPrimary,
      requiresJoinCode: !guest.verified,
      joinCode: revealedPin,
      phoneMasked: maskPhoneNumber(guest.phoneE164 ?? sess.primary_phone_e164),
      phoneVerified: guest.phoneVerified,
      whatsappConsent: sess.whatsapp_consent,
      recipientMasked: maskPhoneNumber(sess.primary_phone_e164),
      billingRecipientParticipantId: sess.billing_recipient_participant_id,
      participants: participantsRes.rows.map((p) => ({
        id: p.id,
        label: p.display_label,
        phoneMasked: maskPhoneNumber(p.phone_e164),
        verified: p.phone_verified,
        whatsappConsent: p.whatsapp_consent,
        isPrimary: p.is_primary,
        isRecipient: p.id === sess.billing_recipient_participant_id,
      })),
      billLocked: sess.state === 'BILL_REQUESTED' || sess.state === 'PAID',
      orders: ordersRes.rows.map((o) => ({
        id: o.id,
        roundNumber: o.round_number,
        state: o.state,
        note: o.note,
        subtotalPaise: o.subtotal_paise,
        rejectReason: o.reject_reason,
        createdAt: o.created_at,
        approvedAt: o.approved_at,
        preparingAt: o.preparing_at,
        readyAt: o.ready_at,
        servedAt: o.served_at,
        items: itemsRes.rows
          .filter((i) => i.order_id === o.id)
          .map((i) => ({
            id: i.id,
            name: i.item_name_snapshot,
            variant: i.variant_snapshot,
            addons: i.addons_snapshot ?? [],
            spice: i.spice_snapshot,
            cookingNote: i.cooking_note,
            qty: i.qty,
            lineTotalPaise: i.line_total_paise,
            stationState: i.station_state,
          })),
      })),
      serviceRequests: reqRes.rows,
      demoMode: config.demoMode,
    });
  }));

  app.patch('/api/guest/billing-recipient', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    const parsed = UpdateBillingRecipientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid billing recipient.' });
      return;
    }

    const { participantId, phone, countryCode, whatsappConsent } = parsed.data;
    if (participantId) {
      const pRes = await query<{ id: string; phone_e164: string | null; whatsapp_consent: boolean }>(
        'SELECT id, phone_e164, whatsapp_consent FROM dining_session_participants WHERE id=$1 AND session_id=$2',
        [participantId, guest.sessionId],
      );
      const p = pRes.rows[0];
      if (!p) {
        res.status(404).json({ error: 'Participant not found on this bill.' });
        return;
      }
      await query(
        `UPDATE table_sessions
         SET billing_recipient_participant_id=$1,
             primary_phone_e164=COALESCE($2, primary_phone_e164),
             whatsapp_consent=COALESCE($3, whatsapp_consent),
             updated_at=NOW()
         WHERE id=$4`,
        [p.id, p.phone_e164, typeof whatsappConsent === 'boolean' ? whatsappConsent : p.whatsapp_consent, guest.sessionId],
      );
    } else if (phone) {
      const norm = normalizePhoneE164(phone, countryCode);
      if (!norm.valid) {
        res.status(400).json({ error: norm.error ?? 'Invalid mobile number.' });
        return;
      }
      await query(
        `UPDATE table_sessions
         SET primary_phone_e164=$1,
             primary_phone_verified=false,
             whatsapp_consent=COALESCE($2, whatsapp_consent),
             whatsapp_consent_at=CASE WHEN $2 = true THEN NOW() ELSE whatsapp_consent_at END,
             updated_at=NOW()
         WHERE id=$3`,
        [norm.e164, whatsappConsent ?? null, guest.sessionId],
      );
    } else if (typeof whatsappConsent === 'boolean') {
      await query(
        `UPDATE table_sessions
         SET whatsapp_consent=$1,
             whatsapp_consent_at=CASE WHEN $1 THEN NOW() ELSE NULL END,
             updated_at=NOW()
         WHERE id=$2`,
        [whatsappConsent, guest.sessionId],
      );
      await query(
        `UPDATE guest_devices SET whatsapp_consent=$1, whatsapp_consent_at=CASE WHEN $1 THEN NOW() ELSE NULL END WHERE id=$2`,
        [whatsappConsent, guest.deviceId],
      );
    }

    res.json({ ok: true });
  }));

  app.post('/api/guest/orders', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    if (!guest.phoneE164) {
      res.status(403).json({ error: 'Please enter and confirm your mobile number before ordering.' });
      return;
    }
    if (!guest.verified) {
      res.status(403).json({ error: 'Please enter the 4-digit table PIN before ordering.' });
      return;
    }

    const parsed = PlaceOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid order request.' });
      return;
    }

    const payload = parsed.data;
    const outcome = await withTransaction(async (tx) => {
      // Idempotency check (double-tap safety)
      const dup = await tx.query<{ id: string; round_number: number; state: string; subtotal_paise: number }>(
        'SELECT id, round_number, state, subtotal_paise FROM orders WHERE idempotency_key = $1',
        [payload.idempotencyKey],
      );
      if (dup.rows[0]) {
        return { duplicate: true, order: dup.rows[0] };
      }

      const sRes = await tx.query<{ state: string; diner_count: number }>(
        'SELECT state, diner_count FROM table_sessions WHERE id = $1 FOR UPDATE',
        [guest.sessionId],
      );
      const sess = sRes.rows[0]!;
      if (sess.state === 'BILL_REQUESTED') {
        throw Object.assign(new Error('Ordering is locked because the bill has been requested. Ask your waiter to reopen the bill.'), { status: 409 });
      }
      if (sess.state === 'PAID' || sess.state === 'CLOSED') {
        throw Object.assign(new Error('This session is already closed.'), { status: 409 });
      }

      const roundRes = await tx.query<{ max_round: number }>(
        'SELECT COALESCE(MAX(round_number), 0)::int AS max_round FROM orders WHERE session_id = $1',
        [guest.sessionId],
      );
      const nextRound = (roundRes.rows[0]?.max_round ?? 0) + 1;

      const { priced, subtotalPaise } = await priceCartItems(payload.items, tx);

      const orderId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO orders (
          id, session_id, guest_device_id, round_number, source, state,
          idempotency_key, note, subtotal_paise, diner_count, is_new_device
        ) VALUES ($1,$2,$3,$4,'GUEST','PENDING_APPROVAL',$5,$6,$7,$8,$9)`,
        [
          orderId,
          guest.sessionId,
          guest.deviceId,
          nextRound,
          payload.idempotencyKey,
          payload.note.trim().slice(0, 140),
          subtotalPaise,
          nextRound === 1 ? payload.dinerCount : sess.diner_count,
          !guest.isPrimary,
        ],
      );

      if (nextRound === 1) {
        await tx.query('UPDATE table_sessions SET diner_count = $1, updated_at = NOW() WHERE id = $2', [
          payload.dinerCount,
          guest.sessionId,
        ]);
      }

      for (const p of priced) {
        await tx.query(
          `INSERT INTO order_items (
            id, order_id, menu_item_id, station_id, station_code, station_name,
            item_name_snapshot, dietary_snapshot, variant_snapshot, addons_snapshot,
            spice_snapshot, cooking_note, unit_price_paise, qty, line_total_paise, station_state
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'PENDING')`,
          [
            crypto.randomUUID(),
            orderId,
            p.menuItemId,
            p.stationId,
            p.stationCode,
            p.stationName,
            p.name,
            p.dietary,
            p.variantLabel,
            JSON.stringify(p.addons),
            p.spice,
            p.cookingNote,
            p.unitPricePaise,
            p.qty,
            p.lineTotalPaise,
          ],
        );
      }

      await writeAudit(
        {
          action: 'ORDER_PLACED',
          entityType: 'order',
          entityId: orderId,
          afterState: { roundNumber: nextRound, subtotalPaise, tableCode: guest.tableCode },
          ipAddress: getClientIp(req),
        },
        tx,
      );

      return { duplicate: false, order: { id: orderId, round_number: nextRound, state: 'PENDING_APPROVAL', subtotal_paise: subtotalPaise } };
    });

    if (!outcome.duplicate) {
      emitUpdate(['role:waiter', `session:${guest.sessionId}`], 'order_placed', {
        orderId: outcome.order.id,
        tableCode: guest.tableCode,
        sessionCode: guest.sessionCode,
        roundNumber: outcome.order.round_number,
        speakText: null, // Strictly NO voice for new orders on Waiter PWA
      });
      void sendWebPushToScope('waiter', {
        title: `New Order • ${guest.tableLabel} (${guest.sessionCode})`,
        body: `Round ${outcome.order.round_number} waiting for approval.`,
        tag: `order-placed-${outcome.order.id}`,
        url: '/waiter',
        eventType: 'order_placed',
        playSound: true,
        speakText: null,
      }).catch(() => {});
    }

    res.status(outcome.duplicate ? 200 : 201).json({
      orderId: outcome.order.id,
      roundNumber: outcome.order.round_number,
      state: outcome.order.state,
      subtotalPaise: outcome.order.subtotal_paise,
      duplicate: outcome.duplicate,
    });
  }));

  app.post('/api/guest/service-request', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    if (!guest.verified) {
      res.status(403).json({ error: 'Verify your table code first.' });
      return;
    }
    const parsed = ServiceRequestCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request type.' });
      return;
    }

    const type = parsed.data.type;
    // Cooldown check per session & type
    const recent = await query<{ created_at: string }>(
      `SELECT created_at FROM service_requests
       WHERE session_id = $1 AND type = $2 ORDER BY created_at DESC LIMIT 1`,
      [guest.sessionId, type],
    );
    if (recent.rows[0]) {
      const elapsed = Date.now() - new Date(recent.rows[0].created_at).getTime();
      if (elapsed < COOLDOWN_MS && type !== 'REQUEST_BILL') {
        res.status(429).json({ error: `Please wait ${Math.ceil((COOLDOWN_MS - elapsed) / 1000)}s before sending this again.` });
        return;
      }
    }

    const result = await withTransaction(async (tx) => {
      if (type === 'REQUEST_BILL') {
        const billCheck = await computeSessionBill(guest.sessionId, tx);
        if (billCheck.items.length === 0) {
          throw Object.assign(new Error('No approved items to bill yet.'), { status: 400 });
        }
        await tx.query(
          `UPDATE table_sessions SET state = 'BILL_REQUESTED', bill_locked_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND state IN ('OPEN', 'PENDING', 'BILL_REQUESTED')`,
          [guest.sessionId],
        );
        await ensureInvoice(guest.sessionId, tx);
      }

      const id = crypto.randomUUID();
      const dedupeKey = `${guest.sessionId}:${type}:${Math.floor(Date.now() / COOLDOWN_MS)}`;
      await tx.query(
        `INSERT INTO service_requests (id, session_id, guest_device_id, type, status, dedupe_key)
         VALUES ($1,$2,$3,$4,'OPEN',$5)`,
        [id, guest.sessionId, guest.deviceId, type, dedupeKey],
      );
      return { id };
    });

    const isCallWaiter = type === 'CALL_WAITER';
    const speakText = isCallWaiter
      ? `Attention. ${spokenTableName(guest.tableCode, guest.tableLabel)}${spokenSessionSuffix(guest.sessionCode)} is requesting waiter assistance.`
      : null;

    emitUpdate(['role:waiter', 'role:cashier', 'role:admin', `session:${guest.sessionId}`], 'service_request', {
      requestId: result.id,
      type,
      tableCode: guest.tableCode,
      tableLabel: guest.tableLabel,
      sessionCode: guest.sessionCode,
      speakText, // Waiter speech ONLY for CALL_WAITER
    });

    void sendWebPushToScope('waiter', {
      title:
        type === 'CALL_WAITER'
          ? `Call Waiter • ${guest.tableLabel} (${guest.sessionCode})`
          : type === 'REQUEST_BILL'
            ? `Bill Requested • ${guest.tableLabel} (${guest.sessionCode})`
            : `Water Requested • ${guest.tableLabel} (${guest.sessionCode})`,
      body: isCallWaiter ? 'Customer requested assistance at table.' : 'Tap to view request.',
      tag: `sr-${result.id}`,
      url: '/waiter',
      eventType: 'service_request',
      playSound: true,
      speakText,
    }).catch(() => {});

    if (type === 'REQUEST_BILL') {
      void sendWebPushToScope('admin', {
        title: `Bill Requested • ${guest.tableLabel} (${guest.sessionCode})`,
        body: 'Ready for settlement in Owner Dashboard Billing.',
        tag: `bill-req-${guest.sessionId}`,
        url: '/admin?tab=BILLING',
        eventType: 'bill_requested',
        playSound: false,
        speakText: null,
      }).catch(() => {});
    }

    res.status(201).json({ ok: true, id: result.id, type });
  }));

  app.get('/api/guest/bill', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    const bill = await computeSessionBill(guest.sessionId);
    const sessRes = await query<{
      primary_phone_e164: string | null;
      whatsapp_consent: boolean;
      session_code: string | null;
      session_label: string | null;
    }>(
      'SELECT primary_phone_e164, whatsapp_consent, session_code, session_label FROM table_sessions WHERE id=$1',
      [guest.sessionId],
    );
    const sessMeta = sessRes.rows[0];
    const invMeta = bill.existingInvoice
      ? (
          await query<{
            whatsapp_status: string | null;
            recipient_phone_e164: string | null;
          }>('SELECT whatsapp_status, recipient_phone_e164 FROM invoices WHERE id=$1', [bill.existingInvoice.id])
        ).rows[0]
      : null;

    const payments = bill.existingInvoice
      ? await query<{ id: string; method: string; status: string; amount_paise: number; razorpay_order_id: string | null }>(
          'SELECT id, method, status, amount_paise, razorpay_order_id FROM payments WHERE invoice_id = $1 ORDER BY created_at DESC',
          [bill.existingInvoice.id],
        )
      : { rows: [] };

    res.json({
      tableCode: guest.tableCode,
      tableLabel: guest.tableLabel,
      sessionCode: sessMeta?.session_code ?? guest.sessionCode,
      sessionLabel: sessMeta?.session_label ?? guest.sessionLabel,
      sessionState: guest.sessionState,
      recipientMasked: maskPhoneNumber(invMeta?.recipient_phone_e164 ?? sessMeta?.primary_phone_e164),
      whatsappConsent: Boolean(sessMeta?.whatsapp_consent),
      whatsappStatus: invMeta?.whatsapp_status ?? 'NOT_QUEUED',
      whatsappConfigured: isWhatsAppConfigured(),
      restaurant: {
        brandName: bill.restaurant.brand_name,
        legalName: bill.restaurant.legal_name,
        address: bill.restaurant.address,
        gstin: bill.restaurant.gstin,
        fssaiNumber: bill.restaurant.fssai_number,
      },
      invoice: bill.existingInvoice
        ? {
            id: bill.existingInvoice.id,
            invoiceNumber: bill.existingInvoice.invoice_number,
            status: bill.existingInvoice.status,
            paidMethod: bill.existingInvoice.paid_method,
            issuedAt: bill.existingInvoice.issued_at,
            paidAt: bill.existingInvoice.paid_at,
            pdfUrl: `/api/guest/invoice.pdf`,
          }
        : null,
      items: bill.items,
      taxMode: bill.taxMode,
      taxLabel: bill.taxLabel,
      taxDeclaration: bill.taxDeclaration,
      subtotalPaise: bill.subtotalPaise,
      discountPaise: bill.discountPaise,
      cgstBps: bill.cgstBps,
      sgstBps: bill.sgstBps,
      cgstPaise: bill.cgstPaise,
      sgstPaise: bill.sgstPaise,
      roundOffPaise: bill.roundOffPaise,
      totalPaise: bill.totalPaise,
      payments: payments.rows,
      razorpayKeyId: config.razorpayKeyId || null,
      demoMode: config.demoMode,
    });
  }));

  app.get('/api/guest/invoice.pdf', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    const invRow = await query<{ id: string }>('SELECT id FROM invoices WHERE session_id = $1', [guest.sessionId]);
    const invId = invRow.rows[0]?.id;
    if (!invId) {
      res.status(404).json({ error: 'Invoice has not been generated yet.' });
      return;
    }
    const snap = await loadInvoicePdfSnapshot(invId);
    if (!snap) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const pdf = await generateTaxInvoicePdf(snap);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Global-Amaravati-${snap.invoiceNumber.replace(/\//g, '-')}.pdf"`,
    );
    res.send(pdf);
  }));

  // Create Razorpay order (live/test) for the exact server-calculated total
  app.post('/api/guest/pay/razorpay-order', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    if (!config.razorpayKeyId || !config.razorpayKeySecret) {
      res.status(400).json({ error: 'Razorpay keys are not configured. Use Demo UPI (dev mode) or pay at cashier.' });
      return;
    }

    const result = await withTransaction(async (tx) => {
      const { invoice } = await ensureInvoice(guest.sessionId, tx);
      if (invoice.status === 'PAID') throw Object.assign(new Error('Bill is already paid.'), { status: 409 });
      if (invoice.total_paise <= 0) throw Object.assign(new Error('Nothing to pay.'), { status: 400 });

      const auth = Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString('base64');
      const rpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: invoice.total_paise,
          currency: 'INR',
          receipt: invoice.invoice_number,
        }),
      });
      if (!rpRes.ok) {
        const text = await rpRes.text();
        throw Object.assign(new Error(`Razorpay order creation failed: ${text}`), { status: 502 });
      }
      const orderData = (await rpRes.json()) as { id: string; amount: number; currency: string };

      const paymentId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO payments (id, invoice_id, method, razorpay_order_id, amount_paise, currency, status)
         VALUES ($1,$2,'RAZORPAY_UPI',$3,$4,'INR','CREATED')`,
        [paymentId, invoice.id, orderData.id, invoice.total_paise],
      );
      await tx.query(
        `UPDATE table_sessions SET state = 'BILL_REQUESTED', bill_locked_at = NOW() WHERE id = $1 AND state = 'OPEN'`,
        [guest.sessionId],
      );

      return {
        orderId: orderData.id,
        amountPaise: orderData.amount,
        currency: orderData.currency,
        keyId: config.razorpayKeyId,
        invoiceNumber: invoice.invoice_number,
      };
    });

    res.json(result);
  }));

  // Verify Razorpay checkout signature on the server
  app.post('/api/guest/pay/razorpay-verify', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    const guest = req.guest!;
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as Record<string, string>;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      res.status(400).json({ error: 'Missing payment verification fields.' });
      return;
    }

    const expected = hmacSha256Hex(`${razorpay_order_id}|${razorpay_payment_id}`, config.razorpayKeySecret);
    if (expected !== razorpay_signature) {
      res.status(400).json({ error: 'Invalid payment signature.' });
      return;
    }

    const invMeta = await withTransaction(async (tx) => {
      const pRes = await tx.query<{ id: string; invoice_id: string; amount_paise: number; status: string }>(
        'SELECT id, invoice_id, amount_paise, status FROM payments WHERE razorpay_order_id = $1 FOR UPDATE',
        [razorpay_order_id],
      );
      const pay = pRes.rows[0];
      if (!pay) throw Object.assign(new Error('Payment order not found.'), { status: 404 });

      const invRes = await tx.query<{
        id: string;
        session_id: string;
        status: string;
        total_paise: number;
        invoice_number: string;
        recipient_phone_e164: string | null;
        whatsapp_consent_snapshot: boolean;
      }>(
        'SELECT id, session_id, status, total_paise, invoice_number, recipient_phone_e164, whatsapp_consent_snapshot FROM invoices WHERE id = $1 FOR UPDATE',
        [pay.invoice_id],
      );
      const inv = invRes.rows[0]!;
      if (inv.session_id !== guest.sessionId) {
        throw Object.assign(new Error('Payment does not match your bench session.'), { status: 403 });
      }

      const doublePay = inv.status === 'PAID' && pay.status !== 'PAID';
      await tx.query(
        `UPDATE payments SET status='PAID', razorpay_payment_id=$1, flagged_double_pay=$2, updated_at=NOW() WHERE id=$3`,
        [razorpay_payment_id, doublePay, pay.id],
      );
      await tx.query(
        `UPDATE invoices SET status='PAID', paid_method='RAZORPAY_UPI', paid_at=NOW(), updated_at=NOW() WHERE id=$1`,
        [inv.id],
      );
      await tx.query(
        `UPDATE table_sessions SET state='PAID', updated_at=NOW() WHERE id=$1`,
        [inv.session_id],
      );
      return inv;
    });

    if (invMeta.recipient_phone_e164) {
      void enqueueWhatsAppInvoiceJob({
        invoiceId: invMeta.id,
        recipientPhoneE164: invMeta.recipient_phone_e164,
        consentVerified: invMeta.whatsapp_consent_snapshot,
        invoiceNumber: invMeta.invoice_number,
        totalPaise: invMeta.total_paise,
      }).catch(() => {});
    }

    emitUpdate([`session:${guest.sessionId}`, 'role:waiter', 'role:cashier', 'role:admin'], 'bill_paid', {
      invoiceId: invMeta.id,
      sessionCode: guest.sessionCode,
    });
    res.json({ ok: true, status: 'PAID' });
  }));

  // Demo UPI payment (development & staging ONLY — hard-blocked in production)
  app.post('/api/guest/pay/demo', guestLimiter, requireGuest, asyncHandler(async (req, res) => {
    if (!config.demoMode || config.isProd) {
      res.status(403).json({ error: 'Demo payment mode is disabled.' });
      return;
    }
    const guest = req.guest!;
    const idempotencyKey = String(req.body?.idempotencyKey ?? `demo-${guest.sessionId}`);

    const paid = await withTransaction(async (tx) => {
      const { invoice } = await ensureInvoice(guest.sessionId, tx);
      const sessInfo = await tx.query<{ primary_phone_e164: string | null; whatsapp_consent: boolean }>(
        'SELECT primary_phone_e164, whatsapp_consent FROM table_sessions WHERE id=$1',
        [guest.sessionId],
      );
      if (invoice.status === 'PAID') {
        return {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          totalPaise: invoice.total_paise,
          alreadyPaid: true,
          recipientPhone: sessInfo.rows[0]?.primary_phone_e164 ?? null,
          whatsappConsent: Boolean(sessInfo.rows[0]?.whatsapp_consent),
        };
      }
      if (invoice.total_paise <= 0) throw Object.assign(new Error('No approved items to pay.'), { status: 400 });

      const dupPay = await tx.query<{ id: string }>('SELECT id FROM payments WHERE idempotency_key = $1', [idempotencyKey]);
      if (dupPay.rows.length === 0) {
        await tx.query(
          `INSERT INTO payments (id, invoice_id, method, razorpay_payment_id, idempotency_key, amount_paise, currency, status)
           VALUES ($1,$2,'DEMO_UPI',$3,$4,$5,'INR','PAID')`,
          [crypto.randomUUID(), invoice.id, `demo_pay_${randomTokenHex(6)}`, idempotencyKey, invoice.total_paise],
        );
      }

      await tx.query(
        `UPDATE invoices SET status='PAID', paid_method='DEMO_UPI', paid_at=NOW(), updated_at=NOW() WHERE id=$1`,
        [invoice.id],
      );
      await tx.query(
        `UPDATE table_sessions SET state='PAID', updated_at=NOW() WHERE id=$1`,
        [guest.sessionId],
      );
      await writeAudit(
        {
          action: 'PAYMENT_DEMO_PAID',
          entityType: 'invoice',
          entityId: invoice.id,
          afterState: { invoiceNumber: invoice.invoice_number, totalPaise: invoice.total_paise },
          ipAddress: getClientIp(req),
        },
        tx,
      );
      return {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoice_number,
        totalPaise: invoice.total_paise,
        alreadyPaid: false,
        recipientPhone: sessInfo.rows[0]?.primary_phone_e164 ?? null,
        whatsappConsent: Boolean(sessInfo.rows[0]?.whatsapp_consent),
      };
    });

    let whatsappStatus = 'NOT_QUEUED';
    if (paid.recipientPhone && !paid.alreadyPaid) {
      const job = await enqueueWhatsAppInvoiceJob({
        invoiceId: paid.invoiceId,
        recipientPhoneE164: paid.recipientPhone,
        consentVerified: paid.whatsappConsent,
        invoiceNumber: paid.invoiceNumber,
        totalPaise: paid.totalPaise,
      });
      whatsappStatus = job.status;
    }

    emitUpdate([`session:${guest.sessionId}`, 'role:waiter', 'role:cashier', 'role:admin'], 'bill_paid', {
      invoiceId: paid.invoiceId,
      sessionCode: guest.sessionCode,
    });
    res.json({
      ok: true,
      status: 'PAID',
      invoiceNumber: paid.invoiceNumber,
      totalPaise: paid.totalPaise,
      alreadyPaid: paid.alreadyPaid,
      whatsappStatus,
    });
  }));

  // ==================== RAZORPAY WEBHOOK (RAW BODY HMAC) ====================
  app.post('/api/webhooks/razorpay', asyncHandler(async (req, res) => {
    const signature = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'];
    if (typeof signature !== 'string' || typeof eventId !== 'string' || !req.rawBody) {
      res.status(400).json({ error: 'Missing webhook headers or raw body' });
      return;
    }

    const secret = config.razorpayWebhookSecret;
    if (!secret) {
      res.status(503).json({ error: 'Webhook secret not configured' });
      return;
    }

    const valid = verifyRazorpaySignature(req.rawBody, signature, secret);
    if (!valid) {
      await query(
        `INSERT INTO webhook_events (id, event_id, event_type, signature_valid, payload)
         VALUES ($1,$2,'forged',false,$3) ON CONFLICT (event_id) DO NOTHING`,
        [crypto.randomUUID(), `invalid-${eventId}`, JSON.stringify({ note: 'signature verification failed' })],
      );
      res.status(400).json({ error: 'Invalid webhook signature' });
      return;
    }

    const body = req.body as {
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; currency?: string } } };
    };

    const dedupe = await withTransaction(async (tx) => {
      const exists = await tx.query<{ id: string }>('SELECT id FROM webhook_events WHERE event_id = $1', [eventId]);
      if (exists.rows[0]) return { duplicate: true };

      await tx.query(
        `INSERT INTO webhook_events (id, event_id, event_type, signature_valid, payload)
         VALUES ($1,$2,$3,true,$4)`,
        [crypto.randomUUID(), eventId, body.event ?? 'unknown', JSON.stringify(body)],
      );

      if (body.event === 'payment.captured') {
        const entity = body.payload?.payment?.entity;
        if (!entity?.order_id || !entity?.id || typeof entity.amount !== 'number') {
          return { duplicate: false, ignored: true };
        }
        const pRes = await tx.query<{ id: string; invoice_id: string; amount_paise: number; currency: string; status: string }>(
          'SELECT id, invoice_id, amount_paise, currency, status FROM payments WHERE razorpay_order_id = $1 FOR UPDATE',
          [entity.order_id],
        );
        const pay = pRes.rows[0];
        if (!pay) return { duplicate: false, ignored: true };
        if (pay.amount_paise !== entity.amount || entity.currency !== 'INR') {
          await writeAudit({
            action: 'WEBHOOK_AMOUNT_MISMATCH',
            entityType: 'payment',
            entityId: pay.id,
            afterState: { expected: pay.amount_paise, received: entity.amount, currency: entity.currency },
          }, tx);
          return { duplicate: false, mismatch: true };
        }

        const invRes = await tx.query<{
          id: string;
          session_id: string;
          status: string;
          invoice_number: string;
          total_paise: number;
          recipient_phone_e164: string | null;
          whatsapp_consent_snapshot: boolean;
        }>(
          'SELECT id, session_id, status, invoice_number, total_paise, recipient_phone_e164, whatsapp_consent_snapshot FROM invoices WHERE id = $1 FOR UPDATE',
          [pay.invoice_id],
        );
        const inv = invRes.rows[0]!;
        const doublePay = inv.status === 'PAID' && pay.status !== 'PAID';

        await tx.query(
          `UPDATE payments SET status='PAID', razorpay_payment_id=$1, flagged_double_pay=$2, updated_at=NOW() WHERE id=$3`,
          [entity.id, doublePay, pay.id],
        );
        await tx.query(
          `UPDATE invoices SET status='PAID', paid_method='RAZORPAY_UPI', paid_at=NOW(), updated_at=NOW() WHERE id=$1`,
          [inv.id],
        );
        await tx.query(`UPDATE table_sessions SET state='PAID', updated_at=NOW() WHERE id=$1`, [inv.session_id]);

        if (inv.recipient_phone_e164) {
          void enqueueWhatsAppInvoiceJob({
            invoiceId: inv.id,
            recipientPhoneE164: inv.recipient_phone_e164,
            consentVerified: inv.whatsapp_consent_snapshot,
            invoiceNumber: inv.invoice_number,
            totalPaise: inv.total_paise,
          }).catch(() => {});
        }
        emitUpdate([`session:${inv.session_id}`, 'role:waiter', 'role:cashier', 'role:admin'], 'bill_paid', {
          invoiceId: inv.id,
        });
      }

      return { duplicate: false };
    });

    res.json({ ok: true, ...dedupe });
  }));

  // ==================== STAFF AUTH ====================
  app.post('/api/staff/login', asyncHandler(async (req, res) => {
    const parsed = StaffLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter your username and password.' });
      return;
    }

    const { username, password, totpCode } = parsed.data;
    const uRes = await query<{
      id: string;
      username: string;
      display_name: string;
      role: Role;
      password_hash: string;
      totp_enabled: boolean;
      totp_secret_enc: string | null;
      failed_logins: number;
      locked_until: string | null;
      active: boolean;
    }>('SELECT * FROM staff_users WHERE username = $1', [username.trim().toLowerCase()]);

    const user = uRes.rows[0];
    if (!user || !user.active) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      res.status(423).json({ error: 'Account temporarily locked after failed attempts. Try again in 15 minutes.' });
      return;
    }

    if (!verifyPassword(password, user.password_hash)) {
      const fails = user.failed_logins + 1;
      await query(
        `UPDATE staff_users SET failed_logins=$1,
         locked_until=CASE WHEN $1>=5 THEN NOW() + INTERVAL '15 minutes' ELSE locked_until END
         WHERE id=$2`,
        [fails, user.id],
      );
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    if (user.totp_enabled && user.totp_secret_enc) {
      const secret = decryptSecret(user.totp_secret_enc);
      if (!secret || !totpCode || !verifyTotpCode(secret, totpCode)) {
        res.status(401).json({ error: 'Valid 6-digit authenticator code required.', requiresTotp: true });
        return;
      }
    }

    const rawToken = randomTokenHex(24);
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
    await query('UPDATE staff_users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [user.id]);
    await query(
      `INSERT INTO staff_sessions (id, staff_user_id, token_hash, device_id, expires_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [crypto.randomUUID(), user.id, hashSessionToken(rawToken), String(req.headers['user-agent'] ?? 'web').slice(0, 80), expiresAt.toISOString()],
    );

    res.cookie(STAFF_COOKIE, rawToken, cookieOptions(12 * 60 * 60 * 1000));
    res.json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        role: user.role,
      },
    });
  }));

  app.post('/api/staff/logout', asyncHandler(async (req, res) => {
    const raw = req.cookies?.[STAFF_COOKIE];
    if (raw && typeof raw === 'string') {
      await query('UPDATE staff_sessions SET revoked_at = NOW() WHERE token_hash = $1', [hashSessionToken(raw)]);
    }
    res.clearCookie(STAFF_COOKIE, { path: '/' });
    res.json({ ok: true });
  }));

  app.get('/api/staff/me', asyncHandler(async (req, res) => {
    const staff = await loadStaffByCookie(req.cookies?.[STAFF_COOKIE]);
    if (!staff) {
      res.status(401).json({ error: 'Not signed in' });
      return;
    }
    res.json({ user: staff, demoMode: config.demoMode });
  }));

  // ==================== WAITER ROUTES ====================
  app.get('/api/waiter/dashboard', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (_req, res) => {
    const physicalTablesRes = await query<{
      id: string;
      code: string;
      label: string;
      capacity: number;
    }>('SELECT id, code, label, capacity FROM tables WHERE active = true ORDER BY code ASC');

    const activeSessionsRes = await query<{
      id: string;
      table_id: string;
      session_code: string | null;
      session_label: string | null;
      state: string;
      diner_count: number;
      join_code_enc: string | null;
      join_code_plain: string | null;
      created_at: string;
    }>(
      `SELECT id, table_id, session_code, session_label, state, diner_count,
              join_code_enc, join_code_plain, created_at
       FROM table_sessions
       WHERE state IN ('PENDING', 'OPEN', 'BILL_REQUESTED')
       ORDER BY created_at ASC`,
    );

    const ordersRes = await query<{
      id: string;
      session_id: string;
      session_code: string | null;
      session_label: string | null;
      table_code: string;
      table_label: string;
      round_number: number;
      state: string;
      note: string;
      subtotal_paise: number;
      diner_count: number;
      is_new_device: boolean;
      handled_by_name: string | null;
      created_at: string;
    }>(
      `SELECT o.id, o.session_id, ts.session_code, ts.session_label,
              t.code AS table_code, t.label AS table_label,
              o.round_number, o.state, o.note, o.subtotal_paise, o.diner_count,
              o.is_new_device, o.handled_by_name, o.created_at
       FROM orders o
       JOIN table_sessions ts ON ts.id = o.session_id
       JOIN tables t ON t.id = ts.table_id
       WHERE o.state IN ('PENDING_APPROVAL', 'APPROVED', 'PREPARING', 'READY')
       ORDER BY o.created_at ASC`,
    );

    const orderItemsRes = await query<{
      id: string;
      order_id: string;
      item_name_snapshot: string;
      variant_snapshot: string | null;
      addons_snapshot: Array<{ name: string; pricePaise: number }>;
      spice_snapshot: string;
      cooking_note: string;
      unit_price_paise: number;
      qty: number;
      line_total_paise: number;
      station_code: string;
      station_name: string;
      station_state: string;
    }>(
      `SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.state IN ('PENDING_APPROVAL', 'APPROVED', 'PREPARING', 'READY')
       ORDER BY oi.created_at ASC`,
    );

    const reqRes = await query<{
      id: string;
      session_id: string;
      session_code: string | null;
      table_code: string;
      table_label: string;
      type: string;
      status: string;
      acknowledged_at: string | null;
      created_at: string;
    }>(
      `SELECT sr.id, sr.session_id, ts.session_code, t.code AS table_code, t.label AS table_label,
              sr.type, sr.status, sr.acknowledged_at, sr.created_at
       FROM service_requests sr
       JOIN table_sessions ts ON ts.id = sr.session_id
       JOIN tables t ON t.id = ts.table_id
       WHERE sr.status IN ('OPEN', 'ACKNOWLEDGED')
       ORDER BY sr.created_at ASC`,
    );

    const mapOrders = ordersRes.rows.map((o) => {
      const items = orderItemsRes.rows
        .filter((i) => i.order_id === o.id)
        .map((i) => ({
          id: i.id,
          name: i.item_name_snapshot,
          variant: i.variant_snapshot,
          addons: i.addons_snapshot ?? [],
          spice: i.spice_snapshot,
          cookingNote: i.cooking_note,
          unitPricePaise: i.unit_price_paise,
          qty: i.qty,
          lineTotalPaise: i.line_total_paise,
          stationCode: i.station_code,
          stationName: i.station_name,
          stationState: i.station_state,
        }));
      const activeItems = items.filter((i) => i.stationState !== 'CANCELLED');
      const readyCount = activeItems.filter((i) => i.stationState === 'READY').length;
      const servedCount = activeItems.filter((i) => i.stationState === 'SERVED').length;
      const pendingPrepCount = activeItems.filter(
        (i) => i.stationState === 'PENDING' || i.stationState === 'PREPARING',
      ).length;
      const isPartiallyReady = readyCount > 0 && pendingPrepCount > 0;
      const isFullyReady =
        activeItems.length > 0 && pendingPrepCount === 0 && readyCount > 0 && servedCount < activeItems.length;

      return {
        id: o.id,
        sessionId: o.session_id,
        sessionCode: o.session_code ?? `${o.table_code}-A`,
        sessionLabel: o.session_label ?? 'Session A',
        tableCode: o.table_code,
        tableLabel: o.table_label,
        roundNumber: o.round_number,
        state: o.state,
        note: o.note,
        subtotalPaise: o.subtotal_paise,
        dinerCount: o.diner_count,
        isNewDevice: o.is_new_device,
        handledByName: o.handled_by_name,
        createdAt: o.created_at,
        readyCount,
        pendingPrepCount,
        isPartiallyReady,
        isFullyReady,
        items,
      };
    });

    const pending = mapOrders.filter((o) => o.state === 'PENDING_APPROVAL');
    const preparing = mapOrders.filter(
      (o) => (o.state === 'APPROVED' || o.state === 'PREPARING') && o.pendingPrepCount > 0,
    );
    // Include BOTH partially ready and fully ready orders in Ready tab
    const ready = mapOrders.filter((o) => o.state === 'READY' || o.isPartiallyReady);

    const pendingSessionIds = new Set(pending.map((p) => p.sessionId));
    const readySessionIds = new Set(ready.map((r) => r.sessionId));
    const preparingSessionIds = new Set(preparing.map((p) => p.sessionId));

    const tables = physicalTablesRes.rows.map((t) => {
      const sessions = activeSessionsRes.rows
        .filter((s) => s.table_id === t.id)
        .map((s) => {
          let sState: 'EMPTY' | 'PENDING' | 'PREPARING' | 'READY' | 'ACTIVE' | 'BILL_REQUESTED' = 'ACTIVE';
          if (s.state === 'BILL_REQUESTED') sState = 'BILL_REQUESTED';
          else if (pendingSessionIds.has(s.id) || s.state === 'PENDING') sState = 'PENDING';
          else if (readySessionIds.has(s.id)) sState = 'READY';
          else if (preparingSessionIds.has(s.id)) sState = 'PREPARING';
          return {
            sessionId: s.id,
            sessionCode: s.session_code ?? `${t.code}-A`,
            sessionLabel: s.session_label ?? 'Session A',
            state: s.state,
            gridState: sState,
            dinerCount: s.diner_count,
            joinCode: revealSessionPin(s.join_code_enc, s.join_code_plain),
          };
        });

      const primary = sessions[0] ?? null;
      let gridState: 'EMPTY' | 'PENDING' | 'PREPARING' | 'READY' | 'ACTIVE' | 'BILL_REQUESTED' = 'EMPTY';
      if (sessions.some((s) => s.gridState === 'PENDING')) gridState = 'PENDING';
      else if (sessions.some((s) => s.gridState === 'READY')) gridState = 'READY';
      else if (sessions.some((s) => s.gridState === 'BILL_REQUESTED')) gridState = 'BILL_REQUESTED';
      else if (sessions.some((s) => s.gridState === 'PREPARING')) gridState = 'PREPARING';
      else if (sessions.length > 0) gridState = 'ACTIVE';

      return {
        id: t.id,
        code: t.code,
        label: t.label,
        capacity: t.capacity,
        sessionId: primary?.sessionId ?? null,
        sessionCode: primary?.sessionCode ?? null,
        sessionState: primary?.state ?? null,
        gridState,
        dinerCount: sessions.reduce((sum, s) => sum + s.dinerCount, 0) || null,
        joinCode: primary?.joinCode ?? null,
        multipleSessions: sessions.length > 1,
        sessions,
      };
    });

    const menu = await loadFullMenu(false);

    res.json({
      serverTime: new Date().toISOString(),
      tables,
      pending,
      preparing,
      ready,
      requests: reqRes.rows,
      counts: {
        pending: pending.length,
        preparing: preparing.length,
        ready: ready.length,
        requests: reqRes.rows.length,
      },
      menuItems: menu.items.filter((m) => !m.soldOut),
    });
  }));

  // Atomic approve (two waiters tapping at once -> only first wins!)
  app.post('/api/waiter/orders/:id/approve', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const orderId = paramStr(req.params.id);
    const staff = req.staff!;

    const result = await withTransaction(async (tx) => {
      const check = await tx.query<{
        id: string;
        session_id: string;
        state: string;
        handled_by_name: string | null;
        round_number: number;
      }>(
        'SELECT id, session_id, state, handled_by_name, round_number FROM orders WHERE id = $1 FOR UPDATE',
        [orderId],
      );
      const order = check.rows[0];
      if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
      if (order.state !== 'PENDING_APPROVAL') {
        throw Object.assign(
          new Error(`Already handled by ${order.handled_by_name ?? 'another staff member'}`),
          { status: 409 },
        );
      }

      // Re-validate item availability on approval (prevents approving sold-out items)
      const soldOutCheck = await tx.query<{ item_name_snapshot: string }>(
        `SELECT oi.item_name_snapshot
         FROM order_items oi
         JOIN menu_items mi ON mi.id = oi.menu_item_id
         WHERE oi.order_id = $1 AND mi.sold_out = true AND oi.station_state != 'CANCELLED'`,
        [orderId],
      );
      if (soldOutCheck.rows.length > 0) {
        const names = soldOutCheck.rows.map((r) => r.item_name_snapshot).join(', ');
        throw Object.assign(
          new Error(`Cannot approve — sold out: ${names}. Reject or remove the unavailable item first.`),
          { status: 409 },
        );
      }

      await tx.query(
        `UPDATE orders SET state='APPROVED', handled_by=$1, handled_by_name=$2, approved_at=NOW(), updated_at=NOW()
         WHERE id=$3`,
        [staff.id, staff.displayName, orderId],
      );
      await tx.query(
        `UPDATE table_sessions SET state='OPEN', opened_at=COALESCE(opened_at, NOW()), updated_at=NOW()
         WHERE id=$1 AND state='PENDING'`,
        [order.session_id],
      );

      const meta = await tx.query<{ table_code: string; table_label: string; session_code: string | null }>(
        `SELECT t.code AS table_code, t.label AS table_label, ts.session_code
         FROM table_sessions ts JOIN tables t ON t.id = ts.table_id WHERE ts.id=$1`,
        [order.session_id],
      );
      const items = await tx.query<{ station_code: string; item_name_snapshot: string; qty: number }>(
        `SELECT station_code, item_name_snapshot, qty FROM order_items
         WHERE order_id=$1 AND station_state != 'CANCELLED' ORDER BY created_at ASC`,
        [orderId],
      );

      await writeAudit(
        {
          actorStaffId: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'ORDER_APPROVED',
          entityType: 'order',
          entityId: orderId,
          afterState: { state: 'APPROVED', tableCode: meta.rows[0]?.table_code, sessionCode: meta.rows[0]?.session_code },
        },
        tx,
      );
      return {
        sessionId: order.session_id,
        tableCode: meta.rows[0]?.table_code ?? '',
        tableLabel: meta.rows[0]?.table_label ?? '',
        sessionCode: meta.rows[0]?.session_code ?? `${meta.rows[0]?.table_code ?? 'T'}-A`,
        roundNumber: order.round_number,
        items: items.rows,
      };
    });

    const summary = result.items.map((i) => `${i.qty} ${i.item_name_snapshot}`).join(' and ');
    const spoken = `New order for ${spokenTableName(result.tableCode, result.tableLabel)}${spokenSessionSuffix(result.sessionCode)}. ${summary}.`;

    emitUpdate([`session:${result.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_approved', {
      orderId,
      tableCode: result.tableCode,
      tableLabel: result.tableLabel,
      sessionCode: result.sessionCode,
      roundNumber: result.roundNumber,
      items: result.items.map((i) => ({
        stationCode: i.station_code,
        name: i.item_name_snapshot,
        qty: i.qty,
      })),
      speakText: spoken,
    });

    void sendWebPushToScope('kitchen', {
      title: `New Kitchen Ticket • ${result.tableLabel} (${result.sessionCode})`,
      body: summary || `Round ${result.roundNumber}`,
      tag: `kds-${orderId}`,
      url: '/kitchen',
      eventType: 'order_approved',
      playSound: true,
      speakText: spoken,
    }).catch(() => {});

    res.json({ ok: true, orderId, state: 'APPROVED' });
  }));

  app.post('/api/waiter/orders/:id/reject', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const orderId = paramStr(req.params.id);
    const staff = req.staff!;
    const parsed = RejectOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid rejection reason.' });
      return;
    }

    const reasonText = parsed.data.details
      ? `${parsed.data.reason}: ${parsed.data.details}`
      : parsed.data.reason.replace(/_/g, ' ');

    const result = await withTransaction(async (tx) => {
      const check = await tx.query<{ session_id: string; state: string; handled_by_name: string | null }>(
        'SELECT session_id, state, handled_by_name FROM orders WHERE id = $1 FOR UPDATE',
        [orderId],
      );
      const order = check.rows[0];
      if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
      if (order.state !== 'PENDING_APPROVAL') {
        throw Object.assign(new Error(`Already handled by ${order.handled_by_name ?? 'staff'}`), { status: 409 });
      }
      await tx.query(
        `UPDATE orders SET state='REJECTED', handled_by=$1, handled_by_name=$2, reject_reason=$3, updated_at=NOW()
         WHERE id=$4`,
        [staff.id, staff.displayName, reasonText, orderId],
      );
      await writeAudit(
        {
          actorStaffId: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'ORDER_REJECTED',
          entityType: 'order',
          entityId: orderId,
          reason: reasonText,
        },
        tx,
      );
      return { sessionId: order.session_id };
    });

    emitUpdate([`session:${result.sessionId}`, 'role:waiter'], 'order_rejected', { orderId });
    res.json({ ok: true, orderId, state: 'REJECTED' });
  }));

  app.patch('/api/waiter/order-items/:id/qty', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const parsed = UpdateOrderQtySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid quantity and reason.' });
      return;
    }
    const staff = req.staff!;
    const itemId = paramStr(req.params.id);

    const result = await withTransaction(async (tx) => {
      const itemRes = await tx.query<{ id: string; order_id: string; unit_price_paise: number; qty: number; session_id: string }>(
        `SELECT oi.id, oi.order_id, oi.unit_price_paise, oi.qty, o.session_id
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE oi.id = $1 FOR UPDATE`,
        [itemId],
      );
      const item = itemRes.rows[0];
      if (!item) throw Object.assign(new Error('Item not found'), { status: 404 });

      const newQty = parsed.data.qty;
      const newLine = item.unit_price_paise * newQty;
      if (newQty === 0) {
        await tx.query(`UPDATE order_items SET qty=0, line_total_paise=0, station_state='CANCELLED', updated_at=NOW() WHERE id=$1`, [itemId]);
      } else {
        await tx.query(`UPDATE order_items SET qty=$1, line_total_paise=$2, updated_at=NOW() WHERE id=$3`, [newQty, newLine, itemId]);
      }
      const sumRes = await tx.query<{ s: number }>(
        `SELECT COALESCE(SUM(line_total_paise),0)::int AS s FROM order_items WHERE order_id=$1 AND station_state != 'CANCELLED'`,
        [item.order_id],
      );
      await tx.query('UPDATE orders SET subtotal_paise=$1, updated_at=NOW() WHERE id=$2', [sumRes.rows[0]?.s ?? 0, item.order_id]);

      await writeAudit({
        actorStaffId: staff.id,
        actorName: staff.displayName,
        actorRole: staff.role,
        action: 'ORDER_ITEM_QTY_EDITED',
        entityType: 'order_item',
        entityId: itemId,
        beforeState: { qty: item.qty },
        afterState: { qty: newQty },
        reason: parsed.data.reason,
      }, tx);

      return { sessionId: item.session_id };
    });

    emitUpdate([`session:${result.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_updated');
    res.json({ ok: true });
  }));

  app.post('/api/waiter/orders/:id/served', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const orderId = paramStr(req.params.id);
    const staff = req.staff!;
    const itemIds = Array.isArray(req.body?.itemIds)
      ? (req.body.itemIds as unknown[]).filter((x): x is string => typeof x === 'string')
      : null;

    const out = await withTransaction(async (tx) => {
      const o = await tx.query<{ session_id: string }>('SELECT session_id FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
      if (!o.rows[0]) throw Object.assign(new Error('Order not found'), { status: 404 });

      if (itemIds && itemIds.length > 0) {
        await tx.query(
          `UPDATE order_items SET station_state='SERVED', updated_at=NOW()
           WHERE order_id=$1 AND id = ANY($2::uuid[]) AND station_state = 'READY'`,
          [orderId, itemIds],
        );
      } else {
        // Serve READY items only if some items are still cooking, otherwise mark all non-cancelled served
        const stillCooking = await tx.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM order_items WHERE order_id=$1 AND station_state IN ('PENDING','PREPARING')`,
          [orderId],
        );
        if ((stillCooking.rows[0]?.c ?? 0) > 0) {
          await tx.query(
            `UPDATE order_items SET station_state='SERVED', updated_at=NOW()
             WHERE order_id=$1 AND station_state = 'READY'`,
            [orderId],
          );
        } else {
          await tx.query(
            `UPDATE order_items SET station_state='SERVED', updated_at=NOW()
             WHERE order_id=$1 AND station_state != 'CANCELLED'`,
            [orderId],
          );
        }
      }

      const remaining = await tx.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM order_items
         WHERE order_id=$1 AND station_state NOT IN ('SERVED','CANCELLED')`,
        [orderId],
      );
      const fullyServed = (remaining.rows[0]?.c ?? 0) === 0;
      if (fullyServed) {
        await tx.query(
          `UPDATE orders SET state='SERVED', served_at=NOW(), handled_by=$1, handled_by_name=$2, updated_at=NOW() WHERE id=$3`,
          [staff.id, staff.displayName, orderId],
        );
      }
      return { sessionId: o.rows[0].session_id, fullyServed };
    });
    emitUpdate([`session:${out.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_served', {
      orderId,
      fullyServed: out.fullyServed,
    });
    res.json({ ok: true, fullyServed: out.fullyServed });
  }));

  app.post('/api/waiter/orders/manual', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const parsed = ManualOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid manual order.' });
      return;
    }
    const staff = req.staff!;
    const payload = parsed.data;

    const out = await withTransaction(async (tx) => {
      let sRes = await tx.query<{ id: string }>(
        `SELECT id FROM table_sessions WHERE table_id = $1 AND state IN ('PENDING', 'OPEN') FOR UPDATE`,
        [payload.tableId],
      );
      let sessionId = sRes.rows[0]?.id;
      if (!sessionId) {
        sessionId = crypto.randomUUID();
        const tblRes = await tx.query<{ code: string }>('SELECT code FROM tables WHERE id=$1', [payload.tableId]);
        const tableCode = tblRes.rows[0]?.code ?? 'T01';
        const { sessionCode, sessionLabel } = await allocateSessionCode(payload.tableId, tableCode, tx);
        const { hash: pinHash, encrypted: pinEnc } = await generateUniqueTablePin(payload.tableId, tx);
        await tx.query(
          `INSERT INTO table_sessions (id, table_id, session_code, session_label, state, join_code_hash, join_code_enc, join_code_plain, diner_count, opened_at)
           VALUES ($1,$2,$3,$4,'OPEN',$5,$6,NULL,$7,NOW())`,
          [sessionId, payload.tableId, sessionCode, sessionLabel, pinHash, pinEnc, payload.dinerCount],
        );
      } else {
        await tx.query(`UPDATE table_sessions SET state='OPEN', opened_at=COALESCE(opened_at,NOW()) WHERE id=$1`, [sessionId]);
      }

      const roundRes = await tx.query<{ max_round: number }>(
        'SELECT COALESCE(MAX(round_number),0)::int AS max_round FROM orders WHERE session_id=$1',
        [sessionId],
      );
      const nextRound = (roundRes.rows[0]?.max_round ?? 0) + 1;
      const { priced, subtotalPaise } = await priceCartItems(payload.items, tx);

      const orderId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO orders (
          id, session_id, round_number, source, state, idempotency_key, note,
          subtotal_paise, diner_count, handled_by, handled_by_name, approved_at
        ) VALUES ($1,$2,$3,'MANUAL','APPROVED',$4,$5,$6,$7,$8,$9,NOW())`,
        [orderId, sessionId, nextRound, payload.idempotencyKey, payload.note, subtotalPaise, payload.dinerCount, staff.id, staff.displayName],
      );

      for (const p of priced) {
        await tx.query(
          `INSERT INTO order_items (
            id, order_id, menu_item_id, station_id, station_code, station_name,
            item_name_snapshot, dietary_snapshot, variant_snapshot, addons_snapshot,
            spice_snapshot, cooking_note, unit_price_paise, qty, line_total_paise, station_state
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'PENDING')`,
          [
            crypto.randomUUID(), orderId, p.menuItemId, p.stationId, p.stationCode, p.stationName,
            p.name, p.dietary, p.variantLabel, JSON.stringify(p.addons), p.spice, p.cookingNote,
            p.unitPricePaise, p.qty, p.lineTotalPaise,
          ],
        );
      }

      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'MANUAL_ORDER_CREATED', entityType: 'order', entityId: orderId,
      }, tx);

      return { orderId, sessionId };
    });

    emitUpdate([`session:${out.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_approved');
    res.status(201).json({ ok: true, ...out });
  }));

  app.post('/api/waiter/requests/:id/acknowledge', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const staff = req.staff!;
    await query(
      `UPDATE service_requests SET status='ACKNOWLEDGED', acknowledged_at=NOW(), acknowledged_by=$1, acknowledged_by_name=$2, updated_at=NOW()
       WHERE id=$3 AND status='OPEN'`,
      [staff.id, staff.displayName, req.params.id],
    );
    emitUpdate(['role:waiter'], 'request_acknowledged', { requestId: req.params.id });
    res.json({ ok: true });
  }));

  app.post('/api/waiter/requests/:id/done', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const staff = req.staff!;
    await query(
      `UPDATE service_requests SET status='DONE', handled_by=$1, handled_by_name=$2, updated_at=NOW() WHERE id=$3`,
      [staff.id, staff.displayName, req.params.id],
    );
    emitUpdate(['role:waiter'], 'request_done');
    res.json({ ok: true });
  }));

  app.post('/api/waiter/sessions/:id/rotate-pin', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const sessionId = paramStr(req.params.id);
    const staff = req.staff!;
    const out = await withTransaction(async (tx) => {
      const sRes = await tx.query<{ table_id: string; state: string; session_code: string | null }>(
        'SELECT table_id, state, session_code FROM table_sessions WHERE id=$1 FOR UPDATE',
        [sessionId],
      );
      const sess = sRes.rows[0];
      if (!sess || sess.state === 'CLOSED') throw Object.assign(new Error('Active session not found.'), { status: 404 });
      const { pin, hash, encrypted } = await generateUniqueTablePin(sess.table_id, tx);
      await tx.query(
        `UPDATE table_sessions SET join_code_hash=$1, join_code_enc=$2, join_code_plain=NULL,
         join_attempts=0, join_locked_at=NULL, updated_at=NOW() WHERE id=$3`,
        [hash, encrypted, sessionId],
      );
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'SESSION_PIN_ROTATED', entityType: 'table_session', entityId: sessionId,
        afterState: { sessionCode: sess.session_code },
      }, tx);
      return { pin, sessionCode: sess.session_code };
    });
    emitUpdate([`session:${sessionId}`, 'role:waiter'], 'pin_rotated', { sessionId });
    res.json({ ok: true, joinCode: out.pin, sessionCode: out.sessionCode });
  }));

  app.post('/api/waiter/sessions/:id/reopen-bill', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const sessionId = paramStr(req.params.id);
    const staff = req.staff!;
    await withTransaction(async (tx) => {
      await tx.query(`UPDATE table_sessions SET state='OPEN', bill_locked_at=NULL, updated_at=NOW() WHERE id=$1 AND state='BILL_REQUESTED'`, [sessionId]);
      const invRes = await tx.query<{ id: string }>(`SELECT id FROM invoices WHERE session_id=$1 AND status='UNPAID'`, [sessionId]);
      if (invRes.rows[0]) {
        await tx.query(`UPDATE payments SET status='CANCELLED', updated_at=NOW() WHERE invoice_id=$1 AND status IN ('CREATED','CONFIRMING')`, [invRes.rows[0].id]);
      }
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'BILL_REOPENED', entityType: 'table_session', entityId: sessionId,
      }, tx);
    });
    emitUpdate([`session:${sessionId}`, 'role:waiter', 'role:cashier'], 'bill_reopened');
    res.json({ ok: true });
  }));

  app.post('/api/waiter/tables/move-merge', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const parsed = MoveOrMergeTableSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid move/merge request.' });
      return;
    }
    const { sourceSessionId, targetTableId, mode } = parsed.data;
    const staff = req.staff!;

    await withTransaction(async (tx) => {
      const targetActive = await tx.query<{ id: string }>(
        `SELECT id FROM table_sessions WHERE table_id=$1 AND state IN ('PENDING','OPEN','BILL_REQUESTED') FOR UPDATE`,
        [targetTableId],
      );
      if (mode === 'MOVE') {
        if (targetActive.rows[0]) {
          throw Object.assign(new Error('Target bench is occupied. Use Merge instead.'), { status: 409 });
        }
        await tx.query('UPDATE table_sessions SET table_id=$1, updated_at=NOW() WHERE id=$2', [targetTableId, sourceSessionId]);
      } else {
        const targetSess = targetActive.rows[0];
        if (!targetSess) throw Object.assign(new Error('Target bench has no active session to merge into.'), { status: 400 });
        if (targetSess.id === sourceSessionId) throw Object.assign(new Error('Cannot merge a bench with itself.'), { status: 400 });
        const maxR = await tx.query<{ m: number }>('SELECT COALESCE(MAX(round_number),0)::int AS m FROM orders WHERE session_id=$1', [targetSess.id]);
        let nextR = (maxR.rows[0]?.m ?? 0) + 1;
        const srcOrders = await tx.query<{ id: string }>('SELECT id FROM orders WHERE session_id=$1 ORDER BY round_number ASC', [sourceSessionId]);
        for (const o of srcOrders.rows) {
          await tx.query('UPDATE orders SET session_id=$1, round_number=$2 WHERE id=$3', [targetSess.id, nextR++, o.id]);
        }
        await tx.query(`UPDATE table_sessions SET state='CLOSED', closed_at=NOW(), join_code_plain=NULL WHERE id=$1`, [sourceSessionId]);
        await tx.query(`UPDATE guest_devices SET session_id=$1 WHERE session_id=$2`, [targetSess.id, sourceSessionId]);
      }

      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: mode === 'MOVE' ? 'TABLE_MOVED' : 'TABLE_MERGED',
        entityType: 'table_session', entityId: sourceSessionId,
        afterState: { targetTableId, mode },
      }, tx);
    });

    emitUpdate(['role:waiter', 'role:kitchen', 'role:cashier'], 'tables_changed');
    res.json({ ok: true });
  }));

  // ==================== KITCHEN (KDS) ROUTES ====================
  app.get('/api/kitchen/tickets', requireStaff('KITCHEN', 'OWNER'), asyncHandler(async (_req, res) => {
    const stationsRes = await query<{ id: string; code: string; name: string }>(
      'SELECT id, code, name FROM stations ORDER BY sort_order ASC',
    );
    const ordersRes = await query<{
      id: string;
      session_code: string | null;
      session_label: string | null;
      table_code: string;
      table_label: string;
      round_number: number;
      state: string;
      note: string;
      handled_by_name: string | null;
      approved_at: string;
      preparing_at: string | null;
    }>(
      `SELECT o.id, ts.session_code, ts.session_label, t.code AS table_code, t.label AS table_label,
              o.round_number, o.state, o.note, o.handled_by_name, o.approved_at, o.preparing_at
       FROM orders o
       JOIN table_sessions ts ON ts.id = o.session_id
       JOIN tables t ON t.id = ts.table_id
       WHERE o.state IN ('APPROVED', 'PREPARING')
       ORDER BY o.approved_at ASC`,
    );

    const itemsRes = await query<{
      id: string;
      order_id: string;
      station_code: string;
      station_name: string;
      item_name_snapshot: string;
      variant_snapshot: string | null;
      addons_snapshot: Array<{ name: string }>;
      spice_snapshot: string;
      cooking_note: string;
      qty: number;
      station_state: string;
      ready_undo_until: string | null;
    }>(
      `SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.state IN ('APPROVED', 'PREPARING') AND oi.station_state != 'CANCELLED'
       ORDER BY oi.created_at ASC`,
    );

    const menuItems = await query<{ id: string; name: string; sold_out: boolean; category_id: string }>(
      'SELECT id, name, sold_out, category_id FROM menu_items WHERE active=true ORDER BY name ASC',
    );

    res.json({
      serverTime: new Date().toISOString(),
      stations: stationsRes.rows,
      tickets: ordersRes.rows.map((o) => ({
        id: o.id,
        sessionCode: o.session_code ?? `${o.table_code}-A`,
        sessionLabel: o.session_label ?? 'Session A',
        tableCode: o.table_code,
        tableLabel: o.table_label,
        roundNumber: o.round_number,
        state: o.state,
        note: o.note,
        waiterName: o.handled_by_name ?? 'Staff',
        approvedAt: o.approved_at,
        preparingAt: o.preparing_at,
        items: itemsRes.rows
          .filter((i) => i.order_id === o.id)
          .map((i) => ({
            id: i.id,
            stationCode: i.station_code,
            stationName: i.station_name,
            name: i.item_name_snapshot,
            variant: i.variant_snapshot,
            addons: i.addons_snapshot ?? [],
            spice: i.spice_snapshot,
            cookingNote: i.cooking_note,
            qty: i.qty,
            stationState: i.station_state,
            readyUndoUntil: i.ready_undo_until,
          })),
      })),
      menuStock: menuItems.rows,
    });
  }));

  app.post('/api/kitchen/orders/:id/start', requireStaff('KITCHEN', 'OWNER'), asyncHandler(async (req, res) => {
    const orderId = paramStr(req.params.id);
    const out = await withTransaction(async (tx) => {
      const o = await tx.query<{ session_id: string }>('SELECT session_id FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
      if (!o.rows[0]) throw Object.assign(new Error('Order not found'), { status: 404 });
      await tx.query(`UPDATE orders SET state='PREPARING', preparing_at=COALESCE(preparing_at,NOW()), updated_at=NOW() WHERE id=$1`, [orderId]);
      await tx.query(`UPDATE order_items SET station_state='PREPARING', updated_at=NOW() WHERE order_id=$1 AND station_state='PENDING'`, [orderId]);
      return { sessionId: o.rows[0].session_id };
    });
    emitUpdate([`session:${out.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_preparing');
    res.json({ ok: true });
  }));

  app.post('/api/kitchen/orders/:id/ready', requireStaff('KITCHEN', 'OWNER'), asyncHandler(async (req, res) => {
    const orderId = paramStr(req.params.id);
    const stationCode = req.body?.stationCode as string | undefined;

    const out = await withTransaction(async (tx) => {
      const o = await tx.query<{ session_id: string; table_code: string; table_label: string; session_code: string | null }>(
        `SELECT o.session_id, t.code AS table_code, t.label AS table_label, ts.session_code
         FROM orders o JOIN table_sessions ts ON ts.id = o.session_id JOIN tables t ON t.id = ts.table_id
         WHERE o.id=$1 FOR UPDATE`,
        [orderId],
      );
      if (!o.rows[0]) throw Object.assign(new Error('Order not found'), { status: 404 });

      const undoUntil = new Date(Date.now() + 10_000).toISOString();
      if (stationCode && stationCode !== 'ALL') {
        await tx.query(
          `UPDATE order_items SET station_state='READY', ready_undo_until=$1, updated_at=NOW()
           WHERE order_id=$2 AND station_code=$3 AND station_state != 'CANCELLED'`,
          [undoUntil, orderId, stationCode],
        );
      } else {
        await tx.query(
          `UPDATE order_items SET station_state='READY', ready_undo_until=$1, updated_at=NOW()
           WHERE order_id=$2 AND station_state != 'CANCELLED'`,
          [undoUntil, orderId],
        );
      }

      const pendingCount = await tx.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM order_items WHERE order_id=$1 AND station_state IN ('PENDING','PREPARING')`,
        [orderId],
      );
      const allReady = (pendingCount.rows[0]?.c ?? 0) === 0;
      if (allReady) {
        await tx.query(`UPDATE orders SET state='READY', ready_at=NOW(), updated_at=NOW() WHERE id=$1`, [orderId]);
      }
      return {
        sessionId: o.rows[0].session_id,
        tableCode: o.rows[0].table_code,
        tableLabel: o.rows[0].table_label,
        sessionCode: o.rows[0].session_code ?? `${o.rows[0].table_code}-A`,
        allReady,
        undoUntil,
      };
    });

    // Waiter notification & chime WITHOUT spoken announcement (per PDF §10!)
    emitUpdate([`session:${out.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_ready', {
      orderId,
      tableCode: out.tableCode,
      tableLabel: out.tableLabel,
      sessionCode: out.sessionCode,
      allReady: out.allReady,
      partiallyReady: !out.allReady,
      speakText: null,
    });
    void sendWebPushToScope('waiter', {
      title: `${out.allReady ? 'Order Ready' : 'Item Ready'} • ${out.tableLabel} (${out.sessionCode})`,
      body: out.allReady ? 'All dishes are ready to serve.' : 'Partial station items ready to serve.',
      tag: `ready-${orderId}-${stationCode ?? 'ALL'}`,
      url: '/waiter',
      eventType: 'order_ready',
      playSound: true,
      speakText: null,
    }).catch(() => {});

    res.json({ ok: true, ...out });
  }));

  app.post('/api/kitchen/orders/:id/undo-ready', requireStaff('KITCHEN', 'OWNER'), asyncHandler(async (req, res) => {
    const orderId = paramStr(req.params.id);
    const out = await withTransaction(async (tx) => {
      const o = await tx.query<{ session_id: string }>('SELECT session_id FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
      if (!o.rows[0]) throw Object.assign(new Error('Order not found'), { status: 404 });
      await tx.query(`UPDATE orders SET state='PREPARING', ready_at=NULL, updated_at=NOW() WHERE id=$1`, [orderId]);
      await tx.query(
        `UPDATE order_items SET station_state='PREPARING', ready_undo_until=NULL, updated_at=NOW()
         WHERE order_id=$1 AND station_state='READY'`,
        [orderId],
      );
      return { sessionId: o.rows[0].session_id };
    });
    emitUpdate([`session:${out.sessionId}`, 'role:waiter', 'role:kitchen'], 'order_preparing');
    res.json({ ok: true });
  }));

  app.post('/api/kitchen/menu-items/:id/sold-out', requireStaff('KITCHEN', 'OWNER'), asyncHandler(async (req, res) => {
    const soldOut = Boolean(req.body?.soldOut);
    await query('UPDATE menu_items SET sold_out=$1, updated_at=NOW() WHERE id=$2', [soldOut, req.params.id]);
    emitUpdate(['role:waiter', 'role:kitchen', 'role:admin'], 'menu_changed');
    res.json({ ok: true, soldOut });
  }));

  // ==================== CASHIER ROUTES (unified under Owner Dashboard; preserved for backward compatibility) ====================
  app.get('/api/cashier/bills', requireStaff('CASHIER', 'OWNER'), asyncHandler(async (_req, res) => {
    const sessions = await query<{
      id: string;
      session_code: string | null;
      session_label: string | null;
      state: string;
      table_code: string;
      table_label: string;
      diner_count: number;
      primary_phone_e164: string | null;
      whatsapp_consent: boolean;
      created_at: string;
    }>(
      `SELECT ts.id, ts.session_code, ts.session_label, ts.state,
              t.code AS table_code, t.label AS table_label, ts.diner_count,
              ts.primary_phone_e164, ts.whatsapp_consent, ts.created_at
       FROM table_sessions ts JOIN tables t ON t.id = ts.table_id
       WHERE ts.state IN ('OPEN', 'BILL_REQUESTED', 'PAID')
       ORDER BY CASE ts.state WHEN 'BILL_REQUESTED' THEN 0 WHEN 'OPEN' THEN 1 ELSE 2 END, t.code ASC, ts.created_at ASC`,
    );

    const bills = [];
    for (const s of sessions.rows) {
      const b = await computeSessionBill(s.id);
      if (b.items.length === 0 && s.state === 'OPEN') continue;
      let whatsappStatus = 'NOT_QUEUED';
      let recipientPhone = s.primary_phone_e164;
      if (b.existingInvoice) {
        const invMeta = await query<{ whatsapp_status: string | null; recipient_phone_e164: string | null }>(
          'SELECT whatsapp_status, recipient_phone_e164 FROM invoices WHERE id=$1',
          [b.existingInvoice.id],
        );
        whatsappStatus = invMeta.rows[0]?.whatsapp_status ?? 'NOT_QUEUED';
        recipientPhone = invMeta.rows[0]?.recipient_phone_e164 ?? recipientPhone;
      }
      bills.push({
        sessionId: s.id,
        sessionCode: s.session_code ?? `${s.table_code}-A`,
        sessionLabel: s.session_label ?? 'Session A',
        tableCode: s.table_code,
        tableLabel: s.table_label,
        sessionState: s.state,
        dinerCount: s.diner_count,
        recipientMasked: maskPhoneNumber(recipientPhone),
        whatsappConsent: s.whatsapp_consent,
        whatsappStatus,
        invoiceId: b.existingInvoice?.id ?? null,
        invoiceNumber: b.existingInvoice?.invoice_number ?? null,
        invoiceStatus: b.existingInvoice?.status ?? 'UNPAID',
        paidMethod: b.existingInvoice?.paid_method ?? null,
        subtotalPaise: b.subtotalPaise,
        discountPaise: b.discountPaise,
        cgstPaise: b.cgstPaise,
        sgstPaise: b.sgstPaise,
        roundOffPaise: b.roundOffPaise,
        totalPaise: b.totalPaise,
        items: b.items,
      });
    }
    res.json({ bills });
  }));

  // Ensure an invoice is generated for an active session directly from the unified Owner Billing panel
  app.post('/api/cashier/sessions/:id/prepare-invoice', requireStaff('CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const sessionId = paramStr(req.params.id);
    const out = await withTransaction(async (tx) => {
      const { invoice } = await ensureInvoice(sessionId, tx);
      await tx.query(
        `UPDATE table_sessions SET state='BILL_REQUESTED', bill_locked_at=COALESCE(bill_locked_at, NOW()), updated_at=NOW()
         WHERE id=$1 AND state IN ('OPEN','PENDING')`,
        [sessionId],
      );
      return invoice;
    });
    emitUpdate([`session:${sessionId}`, 'role:waiter', 'role:cashier', 'role:admin'], 'bill_updated');
    res.json({ ok: true, invoiceId: out.id, invoiceNumber: out.invoice_number, totalPaise: out.total_paise });
  }));

  app.post('/api/cashier/pay/confirm', requireStaff('CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const parsed = CashierConfirmPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment confirmation.' });
      return;
    }
    const staff = req.staff!;
    const { invoiceId, method, amountPaise, cardRef, idempotencyKey, recipientPhone, sendWhatsApp } = parsed.data;

    let overridePhoneE164: string | null = null;
    if (recipientPhone && recipientPhone.trim()) {
      const norm = normalizePhoneE164(recipientPhone);
      if (!norm.valid) {
        res.status(400).json({ error: norm.error ?? 'Invalid recipient mobile number.' });
        return;
      }
      overridePhoneE164 = norm.e164;
    }

    const out = await withTransaction(async (tx) => {
      const invRes = await tx.query<{
        id: string;
        session_id: string;
        invoice_number: string;
        total_paise: number;
        status: string;
        recipient_phone_e164: string | null;
        whatsapp_consent_snapshot: boolean;
      }>(
        'SELECT id, session_id, invoice_number, total_paise, status, recipient_phone_e164, whatsapp_consent_snapshot FROM invoices WHERE id=$1 FOR UPDATE',
        [invoiceId],
      );
      const inv = invRes.rows[0];
      if (!inv) throw Object.assign(new Error('Invoice not found'), { status: 404 });
      if (amountPaise !== inv.total_paise) {
        throw Object.assign(new Error(`Amount must match exact bill total (${inv.total_paise} paise).`), { status: 400 });
      }

      const doublePay = inv.status === 'PAID';
      const dup = await tx.query<{ id: string }>('SELECT id FROM payments WHERE idempotency_key=$1', [idempotencyKey]);
      if (dup.rows.length === 0) {
        await tx.query(
          `INSERT INTO payments (
            id, invoice_id, method, idempotency_key, amount_paise, currency,
            status, card_ref, confirmed_by, confirmed_by_name, flagged_double_pay
          ) VALUES ($1,$2,$3,$4,$5,'INR','PAID',$6,$7,$8,$9)`,
          [crypto.randomUUID(), inv.id, method, idempotencyKey, amountPaise, cardRef ?? null, staff.id, staff.displayName, doublePay],
        );
      }

      const targetPhone = overridePhoneE164 ?? inv.recipient_phone_e164;
      const consent = typeof sendWhatsApp === 'boolean' ? sendWhatsApp : inv.whatsapp_consent_snapshot;

      await tx.query(
        `UPDATE invoices SET status='PAID', paid_method=$1, paid_at=NOW(),
         recipient_phone_e164=COALESCE($2, recipient_phone_e164),
         whatsapp_consent_snapshot=$3, updated_at=NOW() WHERE id=$4`,
        [method, targetPhone, consent, inv.id],
      );
      await tx.query(`UPDATE table_sessions SET state='PAID', updated_at=NOW() WHERE id=$1`, [inv.session_id]);
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: doublePay ? 'DOUBLE_PAYMENT_FLAGGED' : 'CASHIER_PAYMENT_CONFIRMED',
        entityType: 'invoice', entityId: inv.id,
        afterState: { method, amountPaise, cardRef, doublePay },
      }, tx);
      return {
        sessionId: inv.session_id,
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        totalPaise: inv.total_paise,
        doublePay,
        targetPhone,
        consent,
      };
    });

    let whatsappStatus = 'NOT_QUEUED';
    if (out.targetPhone && !out.doublePay) {
      const wa = await enqueueWhatsAppInvoiceJob({
        invoiceId: out.invoiceId,
        recipientPhoneE164: out.targetPhone,
        consentVerified: out.consent,
        invoiceNumber: out.invoiceNumber,
        totalPaise: out.totalPaise,
      });
      whatsappStatus = wa.status;
    }

    emitUpdate([`session:${out.sessionId}`, 'role:waiter', 'role:cashier', 'role:admin'], 'bill_paid', {
      invoiceId: out.invoiceId,
      whatsappStatus,
    });
    res.json({ ok: true, flaggedDoublePay: out.doublePay, whatsappStatus });
  }));

  app.post('/api/cashier/sessions/:id/close', requireStaff('WAITER', 'CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const sessionId = paramStr(req.params.id);
    const staff = req.staff!;
    await withTransaction(async (tx) => {
      const sRes = await tx.query<{ state: string }>('SELECT state FROM table_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
      if (!sRes.rows[0]) throw Object.assign(new Error('Session not found'), { status: 404 });
      if (sRes.rows[0].state !== 'PAID') {
        throw Object.assign(new Error('Cannot close bench before bill is paid.'), { status: 409 });
      }
      await tx.query(
        `UPDATE table_sessions SET state='CLOSED', closed_at=NOW(), join_code_plain=NULL, join_code_enc=NULL, updated_at=NOW() WHERE id=$1`,
        [sessionId],
      );
      await tx.query(`UPDATE guest_devices SET revoked_at=NOW() WHERE session_id=$1`, [sessionId]);
      await tx.query(`UPDATE dining_session_participants SET left_at=NOW() WHERE session_id=$1 AND left_at IS NULL`, [sessionId]);
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'SESSION_CLOSED', entityType: 'table_session', entityId: sessionId,
      }, tx);
    });
    emitUpdate([`session:${sessionId}`, 'role:waiter', 'role:cashier', 'role:admin'], 'session_closed', { sessionId });
    res.json({ ok: true });
  }));

  app.post('/api/cashier/invoices/:id/discount', requireStaff('CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const parsed = DiscountOrCancelSchema.safeParse(req.body);
    if (!parsed.success || typeof parsed.data.discountPaise !== 'number') {
      res.status(400).json({ error: 'Provide discount amount and reason.' });
      return;
    }
    const staff = req.staff!;
    const invId = paramStr(req.params.id);
    await withTransaction(async (tx) => {
      const iRes = await tx.query<{ session_id: string; tax_mode_snapshot: TaxMode; subtotal_paise: number; status: string }>(
        'SELECT session_id, tax_mode_snapshot, subtotal_paise, status FROM invoices WHERE id=$1 FOR UPDATE',
        [invId],
      );
      const inv = iRes.rows[0];
      if (!inv || inv.status === 'PAID') throw Object.assign(new Error('Invoice cannot be discounted.'), { status: 409 });
      const calc = calculateBill(inv.subtotal_paise, inv.tax_mode_snapshot, parsed.data.discountPaise);
      await tx.query(
        `UPDATE invoices SET discount_paise=$1, discount_reason=$2, cgst_paise=$3, sgst_paise=$4,
         round_off_paise=$5, total_paise=$6, updated_at=NOW() WHERE id=$7`,
        [calc.discountPaise, parsed.data.reason, calc.cgstPaise, calc.sgstPaise, calc.roundOffPaise, calc.totalPaise, invId],
      );
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'INVOICE_DISCOUNT_APPLIED', entityType: 'invoice', entityId: invId,
        afterState: { discountPaise: calc.discountPaise, totalPaise: calc.totalPaise }, reason: parsed.data.reason,
      }, tx);
    });
    emitUpdate(['role:cashier', 'role:admin'], 'bill_updated');
    res.json({ ok: true });
  }));

  app.post('/api/cashier/orders/:id/cancel', requireStaff('CASHIER', 'OWNER'), asyncHandler(async (req, res) => {
    const parsed = DiscountOrCancelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a reason for cancellation.' });
      return;
    }
    const staff = req.staff!;
    const orderId = paramStr(req.params.id);
    await withTransaction(async (tx) => {
      await tx.query(
        `UPDATE orders SET state='CANCELLED', cancelled_at=NOW(), handled_by=$1, handled_by_name=$2, reject_reason=$3, updated_at=NOW() WHERE id=$4`,
        [staff.id, staff.displayName, parsed.data.reason, orderId],
      );
      await tx.query(`UPDATE order_items SET station_state='CANCELLED', updated_at=NOW() WHERE order_id=$1`, [orderId]);
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'ORDER_CANCELLED', entityType: 'order', entityId: orderId, reason: parsed.data.reason,
      }, tx);
    });
    emitUpdate(['role:waiter', 'role:kitchen', 'role:cashier'], 'order_cancelled');
    res.json({ ok: true });
  }));

  // ==================== OWNER / ADMIN ROUTES ====================
  app.get('/api/admin/overview', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (_req, res) => {
    const bizDate = getBusinessDateString();
    const tz = config.businessTimezone;
    const invToday = await query<{
      total_paise: number;
      refunded_paise: number;
      paid_method: string | null;
      status: string;
      issued_at: string;
    }>(
      `SELECT total_paise, COALESCE(refunded_paise, 0)::int AS refunded_paise, paid_method, status, issued_at
       FROM invoices
       WHERE (issued_at AT TIME ZONE $1)::date = $2::date`,
      [tz, bizDate],
    );

    const paid = invToday.rows.filter((r) => r.status === 'PAID');
    const unpaidRows = invToday.rows.filter((r) => r.status === 'UNPAID' || r.status === 'CONFIRMING');
    const totalSalesPaise = paid.reduce((s, r) => s + r.total_paise, 0);
    const refundsPaise = invToday.rows.reduce((s, r) => s + (r.refunded_paise ?? 0), 0);
    const unpaidValuePaise = unpaidRows.reduce((s, r) => s + r.total_paise, 0);
    const upiPaise = paid
      .filter((r) => r.paid_method === 'RAZORPAY_UPI' || r.paid_method === 'DEMO_UPI' || r.paid_method === 'UPI_MANUAL')
      .reduce((s, r) => s + r.total_paise, 0);
    const cashPaise = paid.filter((r) => r.paid_method === 'CASH').reduce((s, r) => s + r.total_paise, 0);
    const cardPaise = paid
      .filter((r) => r.paid_method === 'CARD_POS' || r.paid_method === 'RAZORPAY_CARD')
      .reduce((s, r) => s + r.total_paise, 0);
    const avgBillPaise = paid.length > 0 ? Math.round(totalSalesPaise / paid.length) : 0;

    const pendingOrderValueRes = await query<{ v: number }>(
      `SELECT COALESCE(SUM(subtotal_paise), 0)::int AS v FROM orders WHERE state IN ('PENDING_APPROVAL','APPROVED','PREPARING','READY')`,
    );
    const cancelledOrdersRes = await query<{ c: number; v: number }>(
      `SELECT COUNT(*)::int AS c, COALESCE(SUM(subtotal_paise), 0)::int AS v
       FROM orders WHERE state IN ('CANCELLED','REJECTED') AND (created_at AT TIME ZONE $1)::date = $2::date`,
      [tz, bizDate],
    );

    const activeSess = await query<{ c: number; tables_occupied: number }>(
      `SELECT COUNT(*)::int AS c, COUNT(DISTINCT table_id)::int AS tables_occupied
       FROM table_sessions WHERE state IN ('OPEN','BILL_REQUESTED')`,
    );
    const totalTablesRes = await query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM tables WHERE active = true`);
    const unpaidInv = await query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM invoices WHERE status IN ('UNPAID','CONFIRMING')`);

    const topDishes = await query<{ name: string; qty: number; revenue_paise: number }>(
      `SELECT oi.item_name_snapshot AS name, SUM(oi.qty)::int AS qty, SUM(oi.line_total_paise)::int AS revenue_paise
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.state IN ('APPROVED','PREPARING','READY','SERVED') AND oi.station_state != 'CANCELLED'
       GROUP BY oi.item_name_snapshot ORDER BY qty DESC LIMIT 6`,
    );

    const busyHours = await query<{ hour: number; count: number }>(
      `SELECT EXTRACT(HOUR FROM (created_at AT TIME ZONE $1))::int AS hour, COUNT(*)::int AS count
       FROM orders GROUP BY hour ORDER BY hour ASC`,
      [tz],
    );

    const doublePays = await query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM payments WHERE flagged_double_pay = true`);

    res.json({
      businessDate: bizDate,
      timezone: tz,
      totalSalesPaise,
      upiPaise,
      cashPaise,
      cardPaise,
      avgBillPaise,
      pendingOrderValuePaise: pendingOrderValueRes.rows[0]?.v ?? 0,
      unpaidBillValuePaise: unpaidValuePaise,
      refundsPaise,
      cancelledOrdersCount: cancelledOrdersRes.rows[0]?.c ?? 0,
      cancelledOrdersValuePaise: cancelledOrdersRes.rows[0]?.v ?? 0,
      tablesServed: paid.length,
      activeTables: activeSess.rows[0]?.tables_occupied ?? 0,
      activeSessions: activeSess.rows[0]?.c ?? 0,
      totalTables: totalTablesRes.rows[0]?.c ?? config.benchCount,
      unpaidTables: unpaidInv.rows[0]?.c ?? 0,
      flaggedDoublePays: doublePays.rows[0]?.c ?? 0,
      topDishes: topDishes.rows,
      busyHours: busyHours.rows,
      whatsappConfigured: isWhatsAppConfigured(),
      webPushConfigured: isWebPushConfigured(),
      demoMode: config.demoMode,
    });
  }));

  app.get('/api/admin/ledger', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (req, res) => {
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const status = String(req.query.status ?? '').trim().toUpperCase();
    const rows = await query<{
      id: string;
      invoice_number: string;
      table_code: string;
      table_label: string;
      session_code: string | null;
      status: string;
      paid_method: string | null;
      subtotal_paise: number;
      discount_paise: number;
      cgst_paise: number;
      sgst_paise: number;
      round_off_paise: number;
      total_paise: number;
      refunded_paise: number;
      whatsapp_status: string | null;
      recipient_phone_e164: string | null;
      issued_at: string;
      paid_at: string | null;
    }>(`SELECT * FROM invoices ORDER BY issued_at DESC LIMIT 200`);

    const filtered = rows.rows
      .filter((r) => {
        if (status && status !== 'ALL' && r.status !== status) return false;
        if (
          q &&
          !r.invoice_number.toLowerCase().includes(q) &&
          !r.table_label.toLowerCase().includes(q) &&
          !(r.session_code ?? '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .map(({ recipient_phone_e164, ...rest }) => ({
        ...rest,
        recipient_masked: recipient_phone_e164 ? maskPhoneNumber(recipient_phone_e164) : null,
      }));

    res.json({ rows: filtered });
  }));

  app.get('/api/admin/export/csv', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (_req, res) => {
    const rows = await query<{
      invoice_number: string;
      table_label: string;
      tax_mode_snapshot: string;
      subtotal_paise: number;
      cgst_paise: number;
      sgst_paise: number;
      round_off_paise: number;
      total_paise: number;
      status: string;
      paid_method: string | null;
      issued_at: string;
    }>('SELECT * FROM invoices ORDER BY issued_at DESC LIMIT 500');

    const headers = ['Invoice Number', 'Bench', 'Tax Mode', 'Subtotal (INR)', 'CGST (INR)', 'SGST (INR)', 'Round Off (INR)', 'Total (INR)', 'Status', 'Method', 'Issued At'];
    const lines = [headers.join(',')];
    for (const r of rows.rows) {
      const cells = [
        r.invoice_number,
        r.table_label,
        r.tax_mode_snapshot,
        (r.subtotal_paise / 100).toFixed(2),
        (r.cgst_paise / 100).toFixed(2),
        (r.sgst_paise / 100).toFixed(2),
        (r.round_off_paise / 100).toFixed(2),
        (r.total_paise / 100).toFixed(2),
        r.status,
        r.paid_method ?? '',
        new Date(r.issued_at).toISOString(),
      ].map((c) => `"${sanitizeSpreadsheetCell(c).replace(/"/g, '""')}"`);
      lines.push(cells.join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="global-amaravati-ledger.csv"');
    res.send(lines.join('\n'));
  }));

  app.get('/api/admin/export/pdf', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (_req, res) => {
    const rows = await query<{
      invoice_number: string;
      table_label: string;
      status: string;
      paid_method: string | null;
      total_paise: number;
      issued_at: string;
    }>('SELECT invoice_number, table_label, status, paid_method, total_paise, issued_at FROM invoices ORDER BY issued_at DESC LIMIT 200');
    const settled = rows.rows.filter((r) => r.status === 'PAID').reduce((s, r) => s + r.total_paise, 0);
    const pdf = await generateLedgerPdf(
      'Sales Ledger Report',
      rows.rows.map((r) => ({
        invoiceNumber: r.invoice_number,
        tableLabel: r.table_label,
        status: r.status,
        paidMethod: r.paid_method,
        totalPaise: r.total_paise,
        issuedAt: r.issued_at,
      })),
      settled,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="global-amaravati-ledger.pdf"');
    res.send(pdf);
  }));

  app.get('/api/admin/menu', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    res.json(await loadFullMenu(true));
  }));

  app.post('/api/admin/menu/items', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const parsed = MenuItemUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid dish data.' });
      return;
    }
    const rest = await query<{ id: string }>('SELECT id FROM restaurants LIMIT 1');
    const id = crypto.randomUUID();
    const d = parsed.data;
    await query(
      `INSERT INTO menu_items (
        id, restaurant_id, category_id, station_id, name, description,
        dietary_type, base_price_paise, spice_default, is_popular, sold_out, image_path
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, rest.rows[0]!.id, d.categoryId, d.stationId, d.name, d.description, d.dietaryType, d.basePricePaise, d.spiceDefault, d.isPopular, d.soldOut, d.imagePath],
    );
    emitUpdate(['role:waiter', 'role:kitchen', 'role:admin'], 'menu_changed');
    res.status(201).json({ ok: true, id });
  }));

  app.patch('/api/admin/menu/items/:id', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const id = paramStr(req.params.id);
    const { soldOut, basePricePaise, name, description, active } = req.body as Record<string, unknown>;
    if (typeof soldOut === 'boolean') await query('UPDATE menu_items SET sold_out=$1, updated_at=NOW() WHERE id=$2', [soldOut, id]);
    if (typeof basePricePaise === 'number' && Number.isInteger(basePricePaise) && basePricePaise >= 0) {
      await query('UPDATE menu_items SET base_price_paise=$1, updated_at=NOW() WHERE id=$2', [basePricePaise, id]);
    }
    if (typeof name === 'string' && name.trim().length >= 2) {
      await query('UPDATE menu_items SET name=$1, updated_at=NOW() WHERE id=$2', [name.trim(), id]);
    }
    if (typeof description === 'string') {
      await query('UPDATE menu_items SET description=$1, updated_at=NOW() WHERE id=$2', [description.trim(), id]);
    }
    if (typeof active === 'boolean') await query('UPDATE menu_items SET active=$1, updated_at=NOW() WHERE id=$2', [active, id]);

    emitUpdate(['role:waiter', 'role:kitchen', 'role:admin'], 'menu_changed');
    res.json({ ok: true });
  }));

  app.get('/api/admin/tables', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    const rows = await query<{ id: string; code: string; label: string; capacity: number; zone: string; qr_version: number; active: boolean }>(
      'SELECT id, code, label, capacity, zone, qr_version, active FROM tables ORDER BY code ASC',
    );
    const qrFile = path.join(config.dataDir, 'bench-qrs.json');
    const qrs = fs.existsSync(qrFile) ? (JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[]) : [];
    res.json({
      tables: rows.rows.map((t) => {
        const q = qrs.find((x) => x.code === t.code);
        return {
          ...t,
          url: q?.url ?? null,
          rawToken: q?.rawToken ?? null,
        };
      }),
    });
  }));

  app.patch('/api/admin/tables/:id', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const tableId = paramStr(req.params.id);
    const { label, capacity, active } = req.body as Record<string, unknown>;
    if (typeof label === 'string' && label.trim().length >= 2) {
      await query('UPDATE tables SET label=$1, updated_at=NOW() WHERE id=$2', [label.trim().slice(0, 40), tableId]);
    }
    if (typeof capacity === 'number' && Number.isInteger(capacity) && capacity >= 1 && capacity <= 24) {
      await query('UPDATE tables SET capacity=$1, updated_at=NOW() WHERE id=$2', [capacity, tableId]);
    }
    if (typeof active === 'boolean') {
      await query('UPDATE tables SET active=$1, updated_at=NOW() WHERE id=$2', [active, tableId]);
    }
    res.json({ ok: true });
  }));

  app.post('/api/admin/tables/:id/rotate-qr', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const tableId = paramStr(req.params.id);
    const rawToken = randomTokenHex(16);
    const tokenHash = hashQrToken(rawToken);
    const updated = await query<{ code: string; label: string; capacity: number; qr_version: number }>(
      `UPDATE tables SET qr_token_hash=$1, qr_version=qr_version+1, updated_at=NOW()
       WHERE id=$2 RETURNING code, label, capacity, qr_version`,
      [tokenHash, tableId],
    );
    const t = updated.rows[0];
    if (!t) {
      res.status(404).json({ error: 'Bench not found' });
      return;
    }

    const url = `${config.publicBaseUrl}/t/${rawToken}`;
    const qrFile = path.join(config.dataDir, 'bench-qrs.json');
    const qrs = fs.existsSync(qrFile) ? (JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[]) : [];
    const nextQrs = qrs.map((x) => (x.code === t.code ? { ...x, rawToken, url } : x));
    fs.writeFileSync(qrFile, JSON.stringify(nextQrs, null, 2), 'utf8');

    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'QR_TOKEN_ROTATED', entityType: 'table', entityId: tableId,
      afterState: { code: t.code, qrVersion: t.qr_version },
    });

    res.json({ ok: true, code: t.code, qrVersion: t.qr_version, url });
  }));

  app.get('/api/admin/tables/:code/qr.png', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const qrFile = path.join(config.dataDir, 'bench-qrs.json');
    const qrs = fs.existsSync(qrFile) ? (JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[]) : [];
    const rec = qrs.find((x) => x.code === req.params.code);
    if (!rec) {
      res.status(404).json({ error: 'Bench QR not found' });
      return;
    }
    const png = await generateQrPngBuffer(rec.url);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="${rec.code}-qr.png"`);
    res.send(png);
  }));

  app.get('/api/admin/tables/qr-pdf', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    const qrFile = path.join(config.dataDir, 'bench-qrs.json');
    const qrs = fs.existsSync(qrFile) ? (JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[]) : [];
    const pdf = await generateBenchQrStandeesPdf(qrs);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="global-amaravati-10-bench-qrs.pdf"');
    res.send(pdf);
  }));

  app.get('/api/admin/settings', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    const r = await query('SELECT id, brand_name, legal_name, address, city, phone, gstin, fssai_number, tax_mode, invoice_prefix, current_fy, next_invoice_seq FROM restaurants LIMIT 1');
    res.json({ settings: r.rows[0] });
  }));

  app.patch('/api/admin/settings', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const parsed = SettingsUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings.' });
      return;
    }
    const d = parsed.data;
    const rest = await query<{ id: string }>('SELECT id FROM restaurants LIMIT 1');
    const id = rest.rows[0]!.id;
    if (d.brandName) await query('UPDATE restaurants SET brand_name=$1 WHERE id=$2', [d.brandName, id]);
    if (d.legalName) await query('UPDATE restaurants SET legal_name=$1 WHERE id=$2', [d.legalName, id]);
    if (d.address) await query('UPDATE restaurants SET address=$1 WHERE id=$2', [d.address, id]);
    if (d.phone !== undefined) await query('UPDATE restaurants SET phone=$1 WHERE id=$2', [d.phone, id]);
    if (d.gstin) await query('UPDATE restaurants SET gstin=$1 WHERE id=$2', [d.gstin, id]);
    if (d.fssaiNumber) await query('UPDATE restaurants SET fssai_number=$1 WHERE id=$2', [d.fssaiNumber, id]);
    if (d.taxMode) await query('UPDATE restaurants SET tax_mode=$1 WHERE id=$2', [d.taxMode, id]);
    if (d.invoicePrefix) await query('UPDATE restaurants SET invoice_prefix=$1 WHERE id=$2', [d.invoicePrefix.toUpperCase(), id]);
    await query('UPDATE restaurants SET updated_at=NOW() WHERE id=$1', [id]);
    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'SETTINGS_UPDATED', entityType: 'restaurant', entityId: id, afterState: d,
    });
    res.json({ ok: true });
  }));

  app.get('/api/admin/staff', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    const users = await query(
      'SELECT id, username, display_name, role, totp_enabled, active, failed_logins, locked_until, created_at FROM staff_users ORDER BY role ASC, username ASC',
    );
    res.json({ staff: users.rows });
  }));

  app.post('/api/admin/staff', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const parsed = StaffCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid staff details.' });
      return;
    }
    const { username, displayName, role, password } = parsed.data;
    const rest = await query<{ id: string }>('SELECT id FROM restaurants LIMIT 1');
    const id = crypto.randomUUID();
    await query(
      `INSERT INTO staff_users (id, restaurant_id, username, display_name, role, password_hash, active)
       VALUES ($1,$2,$3,$4,$5,$6,true)`,
      [id, rest.rows[0]!.id, username.trim().toLowerCase(), displayName.trim(), role, hashPassword(password)],
    );
    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'STAFF_CREATED', entityType: 'staff_user', entityId: id,
      afterState: { username: username.trim().toLowerCase(), role },
    });
    res.status(201).json({ ok: true, id });
  }));

  app.patch('/api/admin/staff/:id', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const staffId = paramStr(req.params.id);
    const parsed = StaffUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update.' });
      return;
    }
    if (parsed.data.displayName) {
      await query('UPDATE staff_users SET display_name=$1, updated_at=NOW() WHERE id=$2', [parsed.data.displayName, staffId]);
    }
    if (typeof parsed.data.active === 'boolean') {
      await query('UPDATE staff_users SET active=$1, updated_at=NOW() WHERE id=$2', [parsed.data.active, staffId]);
      if (!parsed.data.active) {
        await query('UPDATE staff_sessions SET revoked_at=NOW() WHERE staff_user_id=$1 AND revoked_at IS NULL', [staffId]);
      }
    }
    if (parsed.data.password) {
      await query('UPDATE staff_users SET password_hash=$1, failed_logins=0, locked_until=NULL, updated_at=NOW() WHERE id=$2', [
        hashPassword(parsed.data.password),
        staffId,
      ]);
      await query('UPDATE staff_sessions SET revoked_at=NOW() WHERE staff_user_id=$1 AND revoked_at IS NULL', [staffId]);
    }
    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'STAFF_UPDATED', entityType: 'staff_user', entityId: staffId,
      afterState: { active: parsed.data.active, passwordReset: Boolean(parsed.data.password) },
    });
    res.json({ ok: true });
  }));

  // Table management: add new benches/tables
  app.post('/api/admin/tables', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const parsed = TableUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid table details.' });
      return;
    }
    const rest = await query<{ id: string }>('SELECT id FROM restaurants LIMIT 1');
    const code = parsed.data.code.toUpperCase();
    const rawToken = randomTokenHex(16);
    const id = crypto.randomUUID();
    await query(
      `INSERT INTO tables (id, restaurant_id, code, label, capacity, zone, qr_token_hash, qr_version, active)
       VALUES ($1,$2,$3,$4,$5,'Indoor',$6,1,$7)`,
      [id, rest.rows[0]!.id, code, parsed.data.label, parsed.data.capacity, hashQrToken(rawToken), parsed.data.active],
    );
    const url = `${config.publicBaseUrl}/t/${rawToken}`;
    const qrFile = path.join(config.dataDir, 'bench-qrs.json');
    const qrs = fs.existsSync(qrFile) ? (JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[]) : [];
    qrs.push({ code, label: parsed.data.label, capacity: parsed.data.capacity, rawToken, url });
    fs.writeFileSync(qrFile, JSON.stringify(qrs, null, 2), 'utf8');
    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'TABLE_CREATED', entityType: 'table', entityId: id, afterState: { code, label: parsed.data.label },
    });
    res.status(201).json({ ok: true, id, code, url });
  }));

  // Owner invoice PDF, WhatsApp delivery tracking, manual resend, and audited refund workflow
  app.get('/api/admin/invoices/:id/pdf', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (req, res) => {
    const snap = await loadInvoicePdfSnapshot(paramStr(req.params.id));
    if (!snap) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const pdf = await generateTaxInvoicePdf(snap);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="Global-Amaravati-${snap.invoiceNumber.replace(/\//g, '-')}.pdf"`,
    );
    res.send(pdf);
  }));

  app.get('/api/admin/invoices/deliveries', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (_req, res) => {
    const rows = await query<{
      id: string;
      invoice_id: string;
      invoice_number: string;
      table_label: string;
      session_code: string | null;
      total_paise: number;
      invoice_status: string;
      recipient_phone_e164: string;
      consent_verified: boolean;
      status: string;
      attempts: number;
      provider_message_id: string | null;
      last_error: string | null;
      last_sent_at: string | null;
      delivered_at: string | null;
      created_at: string;
    }>(
      `SELECT j.id, j.invoice_id, i.invoice_number, i.table_label, i.session_code,
              i.total_paise, i.status AS invoice_status, j.recipient_phone_e164,
              j.consent_verified, j.status, j.attempts, j.provider_message_id,
              j.last_error, j.last_sent_at, j.delivered_at, j.created_at
       FROM invoice_delivery_jobs j
       JOIN invoices i ON i.id = j.invoice_id
       ORDER BY j.created_at DESC LIMIT 100`,
    );
    res.json({
      whatsappConfigured: isWhatsAppConfigured(),
      deliveries: rows.rows.map((r) => ({
        id: r.id,
        invoiceId: r.invoice_id,
        invoiceNumber: r.invoice_number,
        tableLabel: r.table_label,
        sessionCode: r.session_code,
        totalPaise: r.total_paise,
        invoiceStatus: r.invoice_status,
        recipientMasked: maskPhoneNumber(r.recipient_phone_e164),
        consentVerified: r.consent_verified,
        status: r.status,
        attempts: r.attempts,
        providerMessageId: r.provider_message_id,
        lastError: r.last_error,
        lastSentAt: r.last_sent_at,
        deliveredAt: r.delivered_at,
        createdAt: r.created_at,
      })),
    });
  }));

  app.post('/api/admin/invoices/:id/resend-whatsapp', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const invId = paramStr(req.params.id);
    const invRes = await query<{
      id: string;
      invoice_number: string;
      total_paise: number;
      status: string;
      recipient_phone_e164: string | null;
      whatsapp_consent_snapshot: boolean;
    }>('SELECT id, invoice_number, total_paise, status, recipient_phone_e164, whatsapp_consent_snapshot FROM invoices WHERE id=$1', [invId]);
    const inv = invRes.rows[0];
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (inv.status !== 'PAID') {
      res.status(409).json({ error: 'Only paid invoices can be dispatched via WhatsApp.' });
      return;
    }
    if (!inv.recipient_phone_e164) {
      res.status(400).json({ error: 'No customer phone number attached to this invoice.' });
      return;
    }
    const job = await enqueueWhatsAppInvoiceJob({
      invoiceId: inv.id,
      recipientPhoneE164: inv.recipient_phone_e164,
      consentVerified: inv.whatsapp_consent_snapshot,
      invoiceNumber: inv.invoice_number,
      totalPaise: inv.total_paise,
      isManualResend: true,
    });
    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'WHATSAPP_INVOICE_RESEND', entityType: 'invoice', entityId: inv.id,
      afterState: { status: job.status, recipientMasked: maskPhoneNumber(inv.recipient_phone_e164) },
    });
    res.json({ ok: true, ...job });
  }));

  app.post('/api/admin/invoices/:id/refund', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const invId = paramStr(req.params.id);
    const parsed = RefundInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Provide valid refund amount and reason.' });
      return;
    }
    const staff = req.staff!;
    const out = await withTransaction(async (tx) => {
      const iRes = await tx.query<{ id: string; invoice_number: string; total_paise: number; refunded_paise: number; status: string }>(
        'SELECT id, invoice_number, total_paise, COALESCE(refunded_paise,0)::int AS refunded_paise, status FROM invoices WHERE id=$1 FOR UPDATE',
        [invId],
      );
      const inv = iRes.rows[0];
      if (!inv || inv.status !== 'PAID') {
        throw Object.assign(new Error('Only paid invoices can be refunded.'), { status: 409 });
      }
      const nextRefunded = inv.refunded_paise + parsed.data.amountPaise;
      if (nextRefunded > inv.total_paise) {
        throw Object.assign(new Error('Refund cannot exceed total invoice amount.'), { status: 400 });
      }
      const creditNote = `CN-${inv.invoice_number.slice(-6)}-${String(Date.now()).slice(-4)}`;
      await tx.query(
        `UPDATE invoices SET refunded_paise=$1, refund_reason=$2, credit_note_number=$3,
         status=CASE WHEN $1>=total_paise THEN 'REFUNDED' ELSE status END, updated_at=NOW()
         WHERE id=$4`,
        [nextRefunded, parsed.data.reason, creditNote, invId],
      );
      await writeAudit({
        actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
        action: 'INVOICE_REFUND_RECORDED', entityType: 'invoice', entityId: invId,
        afterState: { refundPaise: parsed.data.amountPaise, totalRefundedPaise: nextRefunded, creditNote },
        reason: parsed.data.reason,
      }, tx);
      return { creditNote, nextRefunded };
    });
    emitUpdate(['role:admin', 'role:cashier'], 'bill_updated');
    res.json({ ok: true, ...out });
  }));

  // Owner TOTP 2FA setup & enable (encrypted with AES-256-GCM)
  app.post('/api/admin/totp/setup', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const secret = generateBase32Secret(20);
    await query('UPDATE staff_users SET totp_secret_enc=$1, totp_enabled=false WHERE id=$2', [
      encryptSecret(secret),
      req.staff!.id,
    ]);
    const otpauthUrl = `otpauth://totp/Global%20Amaravati:${encodeURIComponent(req.staff!.username)}?secret=${secret}&issuer=Global%20Amaravati`;
    res.json({ ok: true, secret, otpauthUrl });
  }));

  app.post('/api/admin/totp/verify', requireStaff('OWNER'), asyncHandler(async (req, res) => {
    const code = String(req.body?.code ?? '');
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Enter a valid 6-digit authenticator code.' });
      return;
    }
    const uRes = await query<{ totp_secret_enc: string | null }>('SELECT totp_secret_enc FROM staff_users WHERE id=$1', [req.staff!.id]);
    const secret = decryptSecret(uRes.rows[0]?.totp_secret_enc);
    if (!secret || !verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Verification code did not match.' });
      return;
    }
    await query('UPDATE staff_users SET totp_enabled=true WHERE id=$1', [req.staff!.id]);
    await writeAudit({
      actorStaffId: req.staff!.id, actorName: req.staff!.displayName, actorRole: req.staff!.role,
      action: 'OWNER_TOTP_ENABLED', entityType: 'staff_user', entityId: req.staff!.id,
    });
    res.json({ ok: true, totpEnabled: true });
  }));

  // Integration readiness status (never reveals secret values)
  app.get('/api/admin/health/integrations', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    await query('SELECT 1');
    const pendingJobs = await query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM invoice_delivery_jobs WHERE status IN ('QUEUED','FAILED','AWAITING_CONFIG')`,
    );
    res.json({
      database: config.databaseUrl ? 'PostgreSQL (DATABASE_URL)' : 'Embedded PGlite (Local Dev)',
      isProductionDb: Boolean(config.databaseUrl),
      timezone: config.businessTimezone,
      whatsappConfigured: isWhatsAppConfigured(),
      webPushConfigured: isWebPushConfigured(),
      razorpayConfigured: Boolean(config.razorpayKeyId && config.razorpayKeySecret),
      otpConfigured: isOtpConfigured(),
      demoMode: config.demoMode,
      pendingWhatsAppJobs: pendingJobs.rows[0]?.c ?? 0,
    });
  }));

  app.get('/api/admin/close-day', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (_req, res) => {
    const bizDate = getBusinessDateString();
    const tz = config.businessTimezone;
    const paidToday = await query<{ total_paise: number; paid_method: string | null }>(
      `SELECT total_paise, paid_method FROM invoices
       WHERE status='PAID' AND (paid_at AT TIME ZONE $1)::date = $2::date`,
      [tz, bizDate],
    );
    const unpaidCount = await query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM table_sessions WHERE state IN ('OPEN','BILL_REQUESTED')`);
    const cashPaise = paidToday.rows.filter((r) => r.paid_method === 'CASH').reduce((s, r) => s + r.total_paise, 0);
    const upiPaise = paidToday.rows
      .filter((r) => r.paid_method === 'RAZORPAY_UPI' || r.paid_method === 'DEMO_UPI' || r.paid_method === 'UPI_MANUAL')
      .reduce((s, r) => s + r.total_paise, 0);
    const cardPaise = paidToday.rows.filter((r) => r.paid_method === 'CARD_POS' || r.paid_method === 'RAZORPAY_CARD').reduce((s, r) => s + r.total_paise, 0);
    const totalSalesPaise = paidToday.rows.reduce((s, r) => s + r.total_paise, 0);

    const existing = await query('SELECT * FROM shift_settlements WHERE business_date = $1::date', [bizDate]);
    res.json({
      businessDate: bizDate,
      timezone: tz,
      expectedCashPaise: cashPaise,
      upiPaise,
      cardPaise,
      totalSalesPaise,
      unpaidTableCount: unpaidCount.rows[0]?.c ?? 0,
      existingSettlement: existing.rows[0] ?? null,
    });
  }));

  app.post('/api/admin/close-day', requireStaff('OWNER', 'CASHIER'), asyncHandler(async (req, res) => {
    const parsed = CloseDaySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide counted cash amount.' });
      return;
    }
    const staff = req.staff!;
    const bizDate = getBusinessDateString();
    const tz = config.businessTimezone;
    const rest = await query<{ id: string }>('SELECT id FROM restaurants LIMIT 1');
    const paidToday = await query<{ total_paise: number; paid_method: string | null }>(
      `SELECT total_paise, paid_method FROM invoices
       WHERE status='PAID' AND (paid_at AT TIME ZONE $1)::date = $2::date`,
      [tz, bizDate],
    );
    const unpaidCount = await query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM table_sessions WHERE state IN ('OPEN','BILL_REQUESTED')`);

    const cashPaise = paidToday.rows.filter((r) => r.paid_method === 'CASH').reduce((s, r) => s + r.total_paise, 0);
    const upiPaise = paidToday.rows
      .filter((r) => r.paid_method === 'RAZORPAY_UPI' || r.paid_method === 'DEMO_UPI' || r.paid_method === 'UPI_MANUAL')
      .reduce((s, r) => s + r.total_paise, 0);
    const cardPaise = paidToday.rows.filter((r) => r.paid_method === 'CARD_POS' || r.paid_method === 'RAZORPAY_CARD').reduce((s, r) => s + r.total_paise, 0);
    const totalSalesPaise = paidToday.rows.reduce((s, r) => s + r.total_paise, 0);
    const diffPaise = parsed.data.countedCashPaise - cashPaise;

    const id = crypto.randomUUID();
    await query(
      `INSERT INTO shift_settlements (
        id, restaurant_id, business_date, expected_cash_paise, counted_cash_paise,
        diff_paise, total_sales_paise, upi_paise, cash_paise, card_paise,
        unpaid_table_count, reason, locked, closed_by, closed_by_name
      ) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12,true,$13,$14)`,
      [
        id, rest.rows[0]!.id, bizDate, cashPaise, parsed.data.countedCashPaise, diffPaise,
        totalSalesPaise, upiPaise, cashPaise, cardPaise, unpaidCount.rows[0]?.c ?? 0,
        parsed.data.reason, staff.id, staff.displayName,
      ],
    );
    await writeAudit({
      actorStaffId: staff.id, actorName: staff.displayName, actorRole: staff.role,
      action: 'DAY_CLOSED', entityType: 'shift_settlement', entityId: id,
      afterState: { expectedCashPaise: cashPaise, countedCashPaise: parsed.data.countedCashPaise, diffPaise },
      reason: parsed.data.reason,
    });
    res.status(201).json({ ok: true, id, diffPaise });
  }));

  app.get('/api/admin/audit-logs', requireStaff('OWNER'), asyncHandler(async (_req, res) => {
    const logs = await query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100');
    res.json({ logs: logs.rows });
  }));

  // Global error handler (no stack traces or secrets leaked to clients)
  app.use((err: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status ?? 500;
    if (status >= 500) {
      logEvent('error', 'api_unhandled_error', {
        reqId: req.requestId,
        method: req.method,
        path: req.path,
        error: err.message,
      });
    }
    res.status(status).json({
      error: status >= 500 ? 'Something went wrong on our side. Please try again.' : err.message,
      ...(req.requestId ? { requestId: req.requestId } : {}),
    });
  });

  return { app, server, io };
}

import { fileURLToPath } from 'node:url';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createApp()
    .then(({ server }) => {
      server.listen(config.port, () => {
        console.log(`Global Amaravati API listening on http://localhost:${config.port} (demoMode=${config.demoMode})`);
      });
    })
    .catch((err) => {
      console.error('Failed to start API server:', err);
      process.exit(1);
    });
}
