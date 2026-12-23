-- Global Amaravati Production Upgrade — Additive Migration 002
-- Preserves all existing tables and records. Compatible with Supabase PostgreSQL and embedded PGlite.

-- 1. Restaurant timezone & integration flags
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS otp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Independent dining sessions per physical table (e.g. B01-A, B01-B)
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS session_code TEXT;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS session_label TEXT;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS join_code_enc TEXT;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS primary_phone_e164 TEXT;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS primary_phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS whatsapp_consent BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS whatsapp_consent_at TIMESTAMPTZ;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS billing_recipient_participant_id UUID;
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

-- Backfill existing sessions with session_code based on table code
UPDATE table_sessions ts
SET
  session_code = t.code || '-A',
  session_label = 'Session A'
FROM tables t
WHERE ts.table_id = t.id AND ts.session_code IS NULL;

-- Drop single-active-session constraint so unrelated customers at the same bench can hold independent bills
DROP INDEX IF EXISTS uniq_active_session_per_table;

-- Enforce unique active session_code per table (e.g. only one active B01-A at a time)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_session_code_per_table
  ON table_sessions (table_id, session_code)
  WHERE state IN ('PENDING', 'OPEN', 'BILL_REQUESTED') AND session_code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_table_sessions_idempotency
  ON table_sessions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 3. Customer device phone checkpoint & consent
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS phone_e164 TEXT;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS phone_confirmed_at TIMESTAMPTZ;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS whatsapp_consent BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS whatsapp_consent_at TIMESTAMPTZ;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS otp_code_hash TEXT;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ;
ALTER TABLE guest_devices ADD COLUMN IF NOT EXISTS otp_attempts INTEGER NOT NULL DEFAULT 0;

-- 4. Dining session participants (tracks shared bill members & billing recipient selection)
CREATE TABLE IF NOT EXISTS dining_session_participants (
  id                UUID PRIMARY KEY,
  session_id        UUID NOT NULL REFERENCES table_sessions(id),
  guest_device_id   UUID REFERENCES guest_devices(id),
  phone_e164        TEXT,
  phone_verified    BOOLEAN NOT NULL DEFAULT FALSE,
  whatsapp_consent  BOOLEAN NOT NULL DEFAULT FALSE,
  whatsapp_consent_at TIMESTAMPTZ,
  is_primary        BOOLEAN NOT NULL DEFAULT FALSE,
  display_label     TEXT NOT NULL DEFAULT 'Guest',
  joined_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at           TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dsp_session ON dining_session_participants(session_id);

-- 5. Persistent PIN attempt rate limiting (prevents brute force & survives restarts)
CREATE TABLE IF NOT EXISTS pin_rate_limits (
  key             TEXT PRIMARY KEY,          -- e.g. table:{tableId}:ip:{ipHash}
  attempts        INTEGER NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Service requests deduplication & acknowledgement
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS acknowledged_by UUID REFERENCES staff_users(id);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS acknowledged_by_name TEXT;

CREATE INDEX IF NOT EXISTS idx_sr_session_status ON service_requests(session_id, status);

-- 7. Invoices: WhatsApp status, recipient snapshot, refund/credit note audit fields
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS session_code TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS recipient_phone_e164 TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS whatsapp_consent_snapshot BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS whatsapp_status TEXT NOT NULL DEFAULT 'NOT_QUEUED';
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS refunded_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS refund_reason TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS credit_note_number TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pdf_generated_at TIMESTAMPTZ;

-- 8. Allow manual external UPI counter payments alongside cash/card/gateway
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
  CHECK (method IN ('RAZORPAY_UPI', 'RAZORPAY_CARD', 'CASH', 'CARD_POS', 'UPI_MANUAL', 'DEMO_UPI'));

-- 9. Durable WhatsApp E-Bill delivery outbox
CREATE TABLE IF NOT EXISTS invoice_delivery_jobs (
  id                    UUID PRIMARY KEY,
  invoice_id            UUID NOT NULL REFERENCES invoices(id),
  recipient_phone_e164  TEXT NOT NULL,
  consent_verified      BOOLEAN NOT NULL DEFAULT FALSE,
  status                TEXT NOT NULL DEFAULT 'QUEUED'
                        CHECK (status IN (
                          'QUEUED', 'SENDING', 'ACCEPTED', 'SENT',
                          'DELIVERED', 'FAILED', 'SKIPPED_NO_CONSENT', 'AWAITING_CONFIG'
                        )),
  attempts              INTEGER NOT NULL DEFAULT 0,
  max_attempts          INTEGER NOT NULL DEFAULT 5,
  next_attempt_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  provider              TEXT NOT NULL DEFAULT 'WHATSAPP_CLOUD_API',
  provider_message_id   TEXT UNIQUE,
  idempotency_key       TEXT NOT NULL UNIQUE,
  last_error            TEXT,
  last_sent_at          TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_idj_status_next ON invoice_delivery_jobs(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_idj_invoice ON invoice_delivery_jobs(invoice_id);

-- 10. Standards-based Web Push subscriptions for Kitchen / Waiter / Owner PWAs
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id              UUID PRIMARY KEY,
  staff_user_id   UUID NOT NULL REFERENCES staff_users(id),
  app_scope       TEXT NOT NULL CHECK (app_scope IN ('kitchen', 'waiter', 'admin')),
  endpoint        TEXT NOT NULL UNIQUE,
  p256dh          TEXT NOT NULL,
  auth            TEXT NOT NULL,
  sound_enabled   BOOLEAN NOT NULL DEFAULT TRUE,
  voice_enabled   BOOLEAN NOT NULL DEFAULT TRUE,
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_scope ON push_subscriptions(app_scope);

-- 11. Durable notification outbox for reliable event replay & recovery
CREATE TABLE IF NOT EXISTS notification_outbox (
  id              UUID PRIMARY KEY,
  event_id        TEXT NOT NULL UNIQUE,
  event_type      TEXT NOT NULL,
  target_role     TEXT,
  session_id      UUID,
  station_code    TEXT,
  payload         JSONB NOT NULL,
  processed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_created ON notification_outbox(created_at DESC);

-- 12. Deny-by-default RLS on all newly added tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'dining_session_participants', 'pin_rate_limits',
    'invoice_delivery_jobs', 'push_subscriptions', 'notification_outbox'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS deny_all_anon ON %I;', tbl);
    EXECUTE format('CREATE POLICY deny_all_anon ON %I FOR ALL USING (false);', tbl);
  END LOOP;
END $$;
