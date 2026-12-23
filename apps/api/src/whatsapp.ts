import crypto from 'node:crypto';
import { formatINR, maskPhoneNumber } from '@ga/shared';
import { config, isWhatsAppConfigured } from './config.js';
import { query, withTransaction } from './db.js';
import { signInvoiceDownloadToken } from './crypto.js';
import { logEvent } from './logger.js';

export interface EnqueueWhatsAppParams {
  invoiceId: string;
  recipientPhoneE164: string;
  consentVerified: boolean;
  invoiceNumber: string;
  totalPaise: number;
  isManualResend?: boolean;
}

export interface WhatsAppDeliverySummary {
  jobId: string;
  status: string;
  providerMessageId: string | null;
  lastError: string | null;
  attempts: number;
}

let workerTimer: NodeJS.Timeout | null = null;
let onStatusUpdate: ((invoiceId: string, status: string) => void) | null = null;

export function setWhatsAppStatusListener(fn: (invoiceId: string, status: string) => void) {
  onStatusUpdate = fn;
}

/**
 * Builds a signed, single-invoice PDF URL valid for 72 hours for WhatsApp document delivery.
 */
export function buildSignedInvoicePdfUrl(invoiceId: string, ttlSeconds = 72 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = signInvoiceDownloadToken(invoiceId, exp);
  return `${config.publicBaseUrl}/api/public/invoices/${invoiceId}/pdf?exp=${exp}&sig=${sig}`;
}

/**
 * Enqueues a durable WhatsApp invoice delivery job in PostgreSQL.
 * Never reverses or blocks payment completion. Never fakes "DELIVERED".
 */
export async function enqueueWhatsAppInvoiceJob(
  params: EnqueueWhatsAppParams,
): Promise<WhatsAppDeliverySummary> {
  const { invoiceId, recipientPhoneE164, consentVerified, isManualResend } = params;

  if (!consentVerified) {
    const existing = await query<{ id: string }>(
      'SELECT id FROM invoice_delivery_jobs WHERE invoice_id = $1 ORDER BY created_at DESC LIMIT 1',
      [invoiceId],
    );
    if (!existing.rows[0]) {
      const id = crypto.randomUUID();
      await query(
        `INSERT INTO invoice_delivery_jobs (
          id, invoice_id, recipient_phone_e164, consent_verified, status,
          idempotency_key, last_error
        ) VALUES ($1,$2,$3,false,'SKIPPED_NO_CONSENT',$4,$5)
        ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          id,
          invoiceId,
          recipientPhoneE164,
          `wa-noconsent-${invoiceId}`,
          'Customer did not consent to WhatsApp invoice delivery. Browser/print PDF available.',
        ],
      );
    }
    await query(
      `UPDATE invoices SET whatsapp_status='SKIPPED_NO_CONSENT', updated_at=NOW() WHERE id=$1`,
      [invoiceId],
    );
    onStatusUpdate?.(invoiceId, 'SKIPPED_NO_CONSENT');
    return {
      jobId: existing.rows[0]?.id ?? '',
      status: 'SKIPPED_NO_CONSENT',
      providerMessageId: null,
      lastError: 'Consent not granted',
      attempts: 0,
    };
  }

  const configured = isWhatsAppConfigured();
  const initialStatus = configured ? 'QUEUED' : 'AWAITING_CONFIG';
  const idempotencyKey = isManualResend
    ? `wa-resend-${invoiceId}-${Date.now()}`
    : `wa-auto-${invoiceId}`;

  const jobId = await withTransaction(async (tx) => {
    if (!isManualResend) {
      const existing = await tx.query<{ id: string; status: string; provider_message_id: string | null; attempts: number }>(
        'SELECT id, status, provider_message_id, attempts FROM invoice_delivery_jobs WHERE idempotency_key = $1',
        [idempotencyKey],
      );
      if (existing.rows[0]) return existing.rows[0].id;
    }

    const newId = crypto.randomUUID();
    await tx.query(
      `INSERT INTO invoice_delivery_jobs (
        id, invoice_id, recipient_phone_e164, consent_verified, status,
        idempotency_key, last_error, next_attempt_at
      ) VALUES ($1,$2,$3,true,$4,$5,$6,NOW())`,
      [
        newId,
        invoiceId,
        recipientPhoneE164,
        initialStatus,
        idempotencyKey,
        configured
          ? null
          : 'WhatsApp Business Cloud API credentials or approved template name are not configured.',
      ],
    );
    await tx.query(
      `UPDATE invoices SET whatsapp_status=$1, recipient_phone_e164=$2, whatsapp_consent_snapshot=true, updated_at=NOW()
       WHERE id=$3`,
      [initialStatus, recipientPhoneE164, invoiceId],
    );
    return newId;
  });

  onStatusUpdate?.(invoiceId, initialStatus);

  // Trigger async send attempt immediately when configured
  if (configured) {
    void processSingleJob(jobId).catch((err) => {
      logEvent('error', 'whatsapp_job_dispatch_error', { jobId, error: String(err) });
    });
  }

  return {
    jobId,
    status: initialStatus,
    providerMessageId: null,
    lastError: configured ? null : 'WhatsApp Business credentials not configured',
    attempts: 0,
  };
}

/**
 * Processes one queued WhatsApp Cloud API delivery job using the official Graph API.
 */
export async function processSingleJob(jobId: string): Promise<void> {
  if (!isWhatsAppConfigured()) {
    await query(
      `UPDATE invoice_delivery_jobs SET status='AWAITING_CONFIG', updated_at=NOW() WHERE id=$1 AND status IN ('QUEUED','FAILED')`,
      [jobId],
    );
    return;
  }

  const claimed = await withTransaction(async (tx) => {
    const r = await tx.query<{
      id: string;
      invoice_id: string;
      recipient_phone_e164: string;
      consent_verified: boolean;
      status: string;
      attempts: number;
      max_attempts: number;
      invoice_number: string;
      total_paise: number;
    }>(
      `SELECT j.id, j.invoice_id, j.recipient_phone_e164, j.consent_verified, j.status,
              j.attempts, j.max_attempts, i.invoice_number, i.total_paise
       FROM invoice_delivery_jobs j
       JOIN invoices i ON i.id = j.invoice_id
       WHERE j.id = $1 AND j.status IN ('QUEUED', 'FAILED') AND j.attempts < j.max_attempts
       FOR UPDATE`,
      [jobId],
    );
    const job = r.rows[0];
    if (!job) return null;
    if (!job.consent_verified) {
      await tx.query(`UPDATE invoice_delivery_jobs SET status='SKIPPED_NO_CONSENT', updated_at=NOW() WHERE id=$1`, [job.id]);
      return null;
    }
    await tx.query(
      `UPDATE invoice_delivery_jobs SET status='SENDING', attempts=attempts+1, updated_at=NOW() WHERE id=$1`,
      [job.id],
    );
    return { ...job, attempts: job.attempts + 1 };
  });

  if (!claimed) return;

  const pdfUrl = buildSignedInvoicePdfUrl(claimed.invoice_id);
  const toDigits = claimed.recipient_phone_e164.replace(/^\+/, '');
  const formattedTotal = formatINR(claimed.total_paise, { alwaysShowPaise: false });

  try {
    const endpoint = `https://graph.facebook.com/${config.whatsappApiVersion}/${config.whatsappPhoneNumberId}/messages`;
    const body = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toDigits,
      type: 'template',
      template: {
        name: config.whatsappTemplateName,
        language: { code: config.whatsappTemplateLanguage },
        components: [
          {
            type: 'header',
            parameters: [
              {
                type: 'document',
                document: {
                  link: pdfUrl,
                  filename: `Global-Amaravati-${claimed.invoice_number.replace(/\//g, '-')}.pdf`,
                },
              },
            ],
          },
          {
            type: 'body',
            parameters: [
              { type: 'text', text: formattedTotal },
              { type: 'text', text: claimed.invoice_number },
            ],
          },
        ],
      },
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.whatsappAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!res.ok || !data.messages?.[0]?.id) {
      throw new Error(data.error?.message ?? `WhatsApp API HTTP ${res.status}`);
    }

    const messageId = data.messages[0].id;
    await query(
      `UPDATE invoice_delivery_jobs
       SET status='ACCEPTED', provider_message_id=$1, last_sent_at=NOW(), last_error=NULL, updated_at=NOW()
       WHERE id=$2`,
      [messageId, claimed.id],
    );
    await query(
      `UPDATE invoices SET whatsapp_status='ACCEPTED', whatsapp_message_id=$1, updated_at=NOW() WHERE id=$2`,
      [messageId, claimed.invoice_id],
    );
    logEvent('info', 'whatsapp_invoice_accepted', {
      invoiceId: claimed.invoice_id,
      recipient: maskPhoneNumber(claimed.recipient_phone_e164),
      messageId,
    });
    onStatusUpdate?.(claimed.invoice_id, 'ACCEPTED');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown WhatsApp delivery error';
    const retryDelaySec = Math.min(3600, 30 * Math.pow(2, claimed.attempts - 1));
    await query(
      `UPDATE invoice_delivery_jobs
       SET status='FAILED', last_error=$1,
           next_attempt_at=NOW() + ($2::text || ' seconds')::interval,
           updated_at=NOW()
       WHERE id=$3`,
      [message.slice(0, 400), String(retryDelaySec), claimed.id],
    );
    await query(
      `UPDATE invoices SET whatsapp_status='FAILED', updated_at=NOW() WHERE id=$1`,
      [claimed.invoice_id],
    );
    logEvent('warn', 'whatsapp_invoice_failed', {
      invoiceId: claimed.invoice_id,
      attempt: claimed.attempts,
      error: message.slice(0, 200),
    });
    onStatusUpdate?.(claimed.invoice_id, 'FAILED');
  }
}

/**
 * Processes any due retries from the persistent outbox (safe across backend restarts).
 */
export async function processDueWhatsAppJobs(): Promise<void> {
  if (!isWhatsAppConfigured()) return;
  const due = await query<{ id: string }>(
    `SELECT id FROM invoice_delivery_jobs
     WHERE status IN ('QUEUED', 'FAILED')
       AND attempts < max_attempts
       AND next_attempt_at <= NOW()
     ORDER BY next_attempt_at ASC
     LIMIT 10`,
  );
  for (const row of due.rows) {
    await processSingleJob(row.id);
  }
}

export function startWhatsAppWorker(): void {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    void processDueWhatsAppJobs().catch((err) => {
      logEvent('error', 'whatsapp_worker_tick_error', { error: String(err) });
    });
  }, 30_000);
  workerTimer.unref?.();
}

export function stopWhatsAppWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}

/**
 * Applies a verified Meta WhatsApp Cloud API delivery status webhook update.
 */
export async function applyWhatsAppStatusUpdate(
  providerMessageId: string,
  metaStatus: string,
  errorDetail?: string,
): Promise<void> {
  const mapped =
    metaStatus === 'delivered' || metaStatus === 'read'
      ? 'DELIVERED'
      : metaStatus === 'sent'
        ? 'SENT'
        : metaStatus === 'failed'
          ? 'FAILED'
          : null;
  if (!mapped) return;

  const updated = await query<{ invoice_id: string }>(
    `UPDATE invoice_delivery_jobs
     SET status=$1,
         delivered_at=CASE WHEN $1='DELIVERED' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
         last_error=CASE WHEN $1='FAILED' THEN $2 ELSE last_error END,
         updated_at=NOW()
     WHERE provider_message_id=$3
     RETURNING invoice_id`,
    [mapped, errorDetail?.slice(0, 300) ?? null, providerMessageId],
  );
  const invId = updated.rows[0]?.invoice_id;
  if (invId) {
    await query(
      `UPDATE invoices SET whatsapp_status=$1, updated_at=NOW() WHERE id=$2`,
      [mapped, invId],
    );
    onStatusUpdate?.(invId, mapped);
  }
}
