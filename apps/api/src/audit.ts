import crypto from 'node:crypto';
import type { DbClient } from './db.js';
import { query } from './db.js';

export interface AuditEntry {
  actorStaffId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
}

export async function writeAudit(entry: AuditEntry, tx?: DbClient): Promise<void> {
  const sql = `
    INSERT INTO audit_logs (
      id, actor_staff_id, actor_name, actor_role, action,
      entity_type, entity_id, before_state, after_state, reason, ip_address
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  `;
  const params = [
    crypto.randomUUID(),
    entry.actorStaffId ?? null,
    entry.actorName ?? null,
    entry.actorRole ?? null,
    entry.action,
    entry.entityType,
    entry.entityId ?? null,
    entry.beforeState ? JSON.stringify(entry.beforeState) : null,
    entry.afterState ? JSON.stringify(entry.afterState) : null,
    entry.reason ?? null,
    entry.ipAddress ?? null,
  ];
  if (tx) {
    await tx.query(sql, params);
  } else {
    await query(sql, params);
  }
}
