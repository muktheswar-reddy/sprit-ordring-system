import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

let pgliteInstance: PGlite | null = null;
let pgPool: pg.Pool | null = null;
let initialized = false;
let initPromise: Promise<void> | null = null;

async function execRaw(sql: string): Promise<void> {
  if (pgPool) {
    await pgPool.query(sql);
  } else if (pgliteInstance) {
    await pgliteInstance.exec(sql);
  }
}

async function queryRaw<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  if (pgPool) {
    const res = await pgPool.query(text, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  }
  const res = await pgliteInstance!.query<T>(text, params);
  return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
}

export async function initDb(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (config.databaseUrl) {
      pgPool = new pg.Pool({ connectionString: config.databaseUrl, max: 15 });
    } else {
      fs.mkdirSync(config.pgliteDataDir, { recursive: true });
      pgliteInstance = new PGlite(config.pgliteDataDir);
      await pgliteInstance.waitReady;
    }

    // Track applied migrations so restarts NEVER re-run superseded DDL (e.g. dropped single-session index!)
    await execRaw(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await queryRaw<{ filename: string }>('SELECT filename FROM schema_migrations');
    const applied = new Set(appliedRes.rows.map((r) => r.filename));

    // Handle pre-existing databases created before schema_migrations existed
    const tableCheck = await queryRaw<{ exists: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'table_sessions'
      ) AS exists;
    `);
    if (tableCheck.rows[0]?.exists && !applied.has('001_init.sql')) {
      await queryRaw(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
        ['001_init.sql'],
      );
      applied.add('001_init.sql');
    }

    // Run any unapplied SQL migrations in sorted order
    const files = fs
      .readdirSync(config.migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const migrationPath = path.join(config.migrationsDir, file);
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await execRaw(sql);
      await queryRaw(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
        [file],
      );
      applied.add(file);
    }

    initialized = true;
  })();

  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  await initDb();
  return queryRaw<T>(text, params);
}

export async function withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  await initDb();
  if (pgPool) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn({
        async query<R = Record<string, unknown>>(text: string, params: unknown[] = []) {
          const res = await client.query(text, params);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
        },
      });
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // PGlite single-connection transaction queue
  return pgliteInstance!.transaction(async (tx) => {
    return fn({
      async query<R = Record<string, unknown>>(text: string, params: unknown[] = []) {
        const res = await tx.query<R>(text, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
    });
  });
}

export async function closeDb(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
  }
  initialized = false;
  initPromise = null;
}

/**
 * Returns YYYY-MM-DD in the configured restaurant timezone (default Asia/Kolkata).
 */
export function getBusinessDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.businessTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}
