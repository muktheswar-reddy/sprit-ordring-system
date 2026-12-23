import * as webPush from 'web-push';
import { config, isWebPushConfigured } from './config.js';
import { query } from './db.js';
import { logEvent } from './logger.js';

let vapidInitialized = false;

function ensureVapid(): boolean {
  if (!isWebPushConfigured()) return false;
  if (!vapidInitialized) {
    webPush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
    vapidInitialized = true;
  }
  return true;
}

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  eventType: string;
  playSound?: boolean;
  speakText?: string | null;
}

/**
 * Sends standards-based Web Push notifications to all subscribed devices in an app scope.
 * Auto-prunes expired/revoked endpoints (404 / 410). Never fakes delivery if VAPID is unconfigured.
 */
export async function sendWebPushToScope(
  appScope: 'kitchen' | 'waiter' | 'admin',
  payload: PushPayload,
): Promise<{ sent: number; failed: number; configured: boolean }> {
  if (!ensureVapid()) {
    return { sent: 0, failed: 0, configured: false };
  }

  const subs = await query<{
    id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    sound_enabled: boolean;
    voice_enabled: boolean;
  }>(
    `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth, ps.sound_enabled, ps.voice_enabled
     FROM push_subscriptions ps
     JOIN staff_users su ON su.id = ps.staff_user_id
     WHERE ps.app_scope = $1 AND su.active = true`,
    [appScope],
  );

  let sent = 0;
  let failed = 0;

  for (const sub of subs.rows) {
    try {
      await webPush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify({
          ...payload,
          playSound: payload.playSound !== false && sub.sound_enabled,
          // Waiter voice strictly only for CALL_WAITER; Kitchen for approved tickets
          speakText: sub.voice_enabled ? payload.speakText ?? null : null,
        }),
        { TTL: 120, urgency: 'high' },
      );
      sent++;
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
      } else {
        failed++;
        logEvent('warn', 'web_push_send_failed', {
          scope: appScope,
          statusCode: statusCode ?? 0,
        });
      }
    }
  }

  return { sent, failed, configured: true };
}
