-- Global Amaravati QR Dine-In Ordering — PostgreSQL Migration 001
-- Compatible with Supabase PostgreSQL (Mumbai ap-south-1) and embedded PGlite.
-- All money is stored as INTEGER PAISE. RLS enabled & deny-by-default on all 20 tables.

CREATE TABLE IF NOT EXISTS restaurants (
  id                UUID PRIMARY KEY,
  brand_name        TEXT NOT NULL,
  legal_name        TEXT NOT NULL,
  address           TEXT NOT NULL,
  city              TEXT NOT NULL DEFAULT 'Bengaluru',
  phone             TEXT NOT NULL DEFAULT '',
  gstin             TEXT NOT NULL,
  fssai_number      TEXT NOT NULL,
  tax_mode          TEXT NOT NULL DEFAULT 'REGULAR_5'
                    CHECK (tax_mode IN ('REGULAR_5', 'COMPOSITION', 'SPECIFIED_18')),
  invoice_prefix    TEXT NOT NULL DEFAULT 'GA',
  next_invoice_seq  INTEGER NOT NULL DEFAULT 1,
  current_fy        TEXT NOT NULL DEFAULT '26-27',
  demo_mode_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tables (
  id            UUID PRIMARY KEY,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id),
  code          TEXT NOT NULL UNIQUE,          -- e.g. B01..B10
  label         TEXT NOT NULL,                 -- e.g. Bench 01..Bench 10
  capacity      INTEGER NOT NULL DEFAULT 4 CHECK (capacity > 0),
  zone          TEXT NOT NULL DEFAULT 'Indoor' CHECK (zone = 'Indoor'),
  qr_token_hash TEXT NOT NULL UNIQUE,
  qr_version    INTEGER NOT NULL DEFAULT 1,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS table_sessions (
  id              UUID PRIMARY KEY,
  table_id        UUID NOT NULL REFERENCES tables(id),
  state           TEXT NOT NULL DEFAULT 'PENDING'
                  CHECK (state IN ('PENDING', 'OPEN', 'BILL_REQUESTED', 'PAID', 'CLOSED')),
  join_code_hash  TEXT NOT NULL,
  join_code_plain TEXT,                        -- cleared when session closes; shown only to primary guest & staff
  join_attempts   INTEGER NOT NULL DEFAULT 0,
  join_locked_at  TIMESTAMPTZ,
  diner_count     INTEGER NOT NULL DEFAULT 1 CHECK (diner_count > 0 AND diner_count <= 20),
  bill_locked_at  TIMESTAMPTZ,
  opened_at       TIMESTAMPTZ,
  closed_at       TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- At most ONE active session per bench/table
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_session_per_table
  ON table_sessions (table_id)
  WHERE state IN ('PENDING', 'OPEN', 'BILL_REQUESTED');

CREATE TABLE IF NOT EXISTS guest_devices (
  id                  UUID PRIMARY KEY,
  session_id          UUID NOT NULL REFERENCES table_sessions(id),
  session_cookie_hash TEXT NOT NULL UNIQUE,
  device_label        TEXT NOT NULL DEFAULT 'Guest Phone',
  is_primary          BOOLEAN NOT NULL DEFAULT FALSE,
  verified            BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stations (
  id            UUID PRIMARY KEY,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id),
  code          TEXT NOT NULL UNIQUE,          -- MAIN_KITCHEN, TANDOOR, BEVERAGES
  name          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id            UUID PRIMARY KEY,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id),
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_items (
  id               UUID PRIMARY KEY,
  restaurant_id    UUID NOT NULL REFERENCES restaurants(id),
  category_id      UUID NOT NULL REFERENCES menu_categories(id),
  station_id       UUID NOT NULL REFERENCES stations(id),
  name             TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  dietary_type     TEXT NOT NULL CHECK (dietary_type IN ('VEG', 'EGG', 'NON_VEG')),
  base_price_paise INTEGER NOT NULL CHECK (base_price_paise >= 0),
  spice_default    TEXT NOT NULL DEFAULT 'MEDIUM'
                   CHECK (spice_default IN ('MILD', 'MEDIUM', 'SPICY', 'EXTRA_SPICY')),
  is_popular       BOOLEAN NOT NULL DEFAULT FALSE,
  sold_out         BOOLEAN NOT NULL DEFAULT FALSE,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  image_path       TEXT NOT NULL DEFAULT '',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS item_variants (
  id                UUID PRIMARY KEY,
  menu_item_id      UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  label             TEXT NOT NULL,             -- Half / Full / Regular / Large
  price_delta_paise INTEGER NOT NULL DEFAULT 0,
  is_default        BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS addons (
  id           UUID PRIMARY KEY,
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  price_paise  INTEGER NOT NULL CHECK (price_paise >= 0),
  active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS staff_users (
  id              UUID PRIMARY KEY,
  restaurant_id   UUID NOT NULL REFERENCES restaurants(id),
  username        TEXT NOT NULL UNIQUE,
  display_name    TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('OWNER', 'CASHIER', 'WAITER', 'KITCHEN')),
  password_hash   TEXT NOT NULL,
  totp_secret_enc TEXT,
  totp_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  pin_hash        TEXT,
  enrolled_device TEXT,
  failed_logins   INTEGER NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  id            UUID PRIMARY KEY,
  staff_user_id UUID NOT NULL REFERENCES staff_users(id),
  token_hash    TEXT NOT NULL UNIQUE,
  device_id     TEXT NOT NULL DEFAULT 'web',
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id              UUID PRIMARY KEY,
  session_id      UUID NOT NULL REFERENCES table_sessions(id),
  guest_device_id UUID REFERENCES guest_devices(id),
  round_number    INTEGER NOT NULL CHECK (round_number > 0),
  source          TEXT NOT NULL DEFAULT 'GUEST' CHECK (source IN ('GUEST', 'MANUAL')),
  state           TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
                  CHECK (state IN (
                    'PENDING_APPROVAL', 'APPROVED', 'PREPARING',
                    'READY', 'SERVED', 'REJECTED', 'CANCELLED'
                  )),
  idempotency_key TEXT NOT NULL UNIQUE,
  note            TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 140),
  subtotal_paise  INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
  diner_count     INTEGER NOT NULL DEFAULT 1,
  handled_by      UUID REFERENCES staff_users(id),
  handled_by_name TEXT,
  reject_reason   TEXT,
  is_new_device   BOOLEAN NOT NULL DEFAULT FALSE,
  approved_at     TIMESTAMPTZ,
  preparing_at    TIMESTAMPTZ,
  ready_at        TIMESTAMPTZ,
  served_at       TIMESTAMPTZ,
  cancelled_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_session ON orders(session_id);
CREATE INDEX IF NOT EXISTS idx_orders_state ON orders(state);

CREATE TABLE IF NOT EXISTS order_items (
  id                 UUID PRIMARY KEY,
  order_id           UUID NOT NULL REFERENCES orders(id),
  menu_item_id       UUID REFERENCES menu_items(id),
  station_id         UUID NOT NULL REFERENCES stations(id),
  station_code       TEXT NOT NULL,
  station_name       TEXT NOT NULL,
  item_name_snapshot TEXT NOT NULL,
  dietary_snapshot   TEXT NOT NULL,
  variant_snapshot   TEXT,
  addons_snapshot    JSONB NOT NULL DEFAULT '[]'::jsonb,
  spice_snapshot     TEXT NOT NULL DEFAULT 'MEDIUM',
  cooking_note       TEXT NOT NULL DEFAULT '' CHECK (char_length(cooking_note) <= 140),
  unit_price_paise   INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  qty                INTEGER NOT NULL CHECK (qty > 0 AND qty <= 50),
  line_total_paise   INTEGER NOT NULL CHECK (line_total_paise >= 0),
  station_state      TEXT NOT NULL DEFAULT 'PENDING'
                     CHECK (station_state IN ('PENDING', 'PREPARING', 'READY', 'SERVED', 'CANCELLED')),
  ready_undo_until   TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_station ON order_items(station_id);

CREATE TABLE IF NOT EXISTS service_requests (
  id              UUID PRIMARY KEY,
  session_id      UUID NOT NULL REFERENCES table_sessions(id),
  guest_device_id UUID REFERENCES guest_devices(id),
  type            TEXT NOT NULL CHECK (type IN ('CALL_WAITER', 'WATER', 'REQUEST_BILL')),
  status          TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'DONE')),
  handled_by      UUID REFERENCES staff_users(id),
  handled_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_requests_status ON service_requests(status);

CREATE TABLE IF NOT EXISTS invoices (
  id                UUID PRIMARY KEY,
  session_id        UUID NOT NULL UNIQUE REFERENCES table_sessions(id),
  invoice_number    TEXT NOT NULL UNIQUE CHECK (char_length(invoice_number) <= 16),
  financial_year    TEXT NOT NULL,
  legal_name        TEXT NOT NULL,
  address           TEXT NOT NULL,
  gstin             TEXT NOT NULL,
  fssai_number      TEXT NOT NULL,
  table_code        TEXT NOT NULL,
  table_label       TEXT NOT NULL,
  tax_mode_snapshot TEXT NOT NULL CHECK (tax_mode_snapshot IN ('REGULAR_5', 'COMPOSITION', 'SPECIFIED_18')),
  cgst_bps          INTEGER NOT NULL DEFAULT 0,
  sgst_bps          INTEGER NOT NULL DEFAULT 0,
  subtotal_paise    INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise    INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  discount_reason   TEXT,
  cgst_paise        INTEGER NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
  sgst_paise        INTEGER NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
  round_off_paise   INTEGER NOT NULL DEFAULT 0,
  total_paise       INTEGER NOT NULL CHECK (total_paise >= 0),
  status            TEXT NOT NULL DEFAULT 'UNPAID'
                    CHECK (status IN ('UNPAID', 'CONFIRMING', 'PAID', 'REFUNDED', 'VOID')),
  paid_method       TEXT,
  issued_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at           TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id                 UUID PRIMARY KEY,
  invoice_id         UUID NOT NULL REFERENCES invoices(id),
  method             TEXT NOT NULL CHECK (method IN ('RAZORPAY_UPI', 'RAZORPAY_CARD', 'CASH', 'CARD_POS', 'DEMO_UPI')),
  razorpay_order_id  TEXT UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  idempotency_key    TEXT UNIQUE,
  amount_paise       INTEGER NOT NULL CHECK (amount_paise > 0),
  currency           TEXT NOT NULL DEFAULT 'INR',
  status             TEXT NOT NULL DEFAULT 'CREATED'
                     CHECK (status IN ('CREATED', 'CONFIRMING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED')),
  card_ref           TEXT,
  confirmed_by       UUID REFERENCES staff_users(id),
  confirmed_by_name  TEXT,
  flagged_double_pay BOOLEAN NOT NULL DEFAULT FALSE,
  refund_reason      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id              UUID PRIMARY KEY,
  event_id        TEXT NOT NULL UNIQUE,
  event_type      TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  payload         JSONB NOT NULL,
  processed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shift_settlements (
  id                  UUID PRIMARY KEY,
  restaurant_id       UUID NOT NULL REFERENCES restaurants(id),
  business_date       DATE NOT NULL UNIQUE,
  expected_cash_paise INTEGER NOT NULL,
  counted_cash_paise  INTEGER NOT NULL,
  diff_paise          INTEGER NOT NULL,
  total_sales_paise   INTEGER NOT NULL DEFAULT 0,
  upi_paise           INTEGER NOT NULL DEFAULT 0,
  cash_paise          INTEGER NOT NULL DEFAULT 0,
  card_paise          INTEGER NOT NULL DEFAULT 0,
  unpaid_table_count  INTEGER NOT NULL DEFAULT 0,
  reason              TEXT NOT NULL DEFAULT '',
  locked              BOOLEAN NOT NULL DEFAULT TRUE,
  closed_by           UUID REFERENCES staff_users(id),
  closed_by_name      TEXT,
  closed_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id             UUID PRIMARY KEY,
  actor_staff_id UUID REFERENCES staff_users(id),
  actor_name     TEXT,
  actor_role     TEXT,
  action         TEXT NOT NULL,
  entity_type    TEXT NOT NULL,
  entity_id      UUID,
  before_state   JSONB,
  after_state    JSONB,
  reason         TEXT,
  ip_address     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Append-only enforcement on audit_logs
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- Deny-by-default Row Level Security on all 20 tables (only API server role bypasses/uses privileges)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'restaurants', 'tables', 'table_sessions', 'guest_devices', 'stations',
    'menu_categories', 'menu_items', 'item_variants', 'addons', 'staff_users',
    'staff_sessions', 'orders', 'order_items', 'service_requests', 'invoices',
    'payments', 'webhook_events', 'shift_settlements', 'audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS deny_all_anon ON %I;', tbl);
    EXECUTE format('CREATE POLICY deny_all_anon ON %I FOR ALL USING (false);', tbl);
  END LOOP;
END $$;
