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

export async function initDb(): Promise<void> {
  if (initialized) return;

  if (config.databaseUrl) {
    pgPool = new pg.Pool({ connectionString: config.databaseUrl, max: 15 });
  } else {
    fs.mkdirSync(config.pgliteDataDir, { recursive: true });
    pgliteInstance = new PGlite(config.pgliteDataDir);
    await pgliteInstance.waitReady;
  }

  // Run SQL migration
  const migrationPath = path.join(config.migrationsDir, '001_init.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  if (pgPool) {
    await pgPool.query(sql);
  } else if (pgliteInstance) {
    await pgliteInstance.exec(sql);
  }

  initialized = true;
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  await initDb();
  if (pgPool) {
    const res = await pgPool.query(text, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  }
  const res = await pgliteInstance!.query<T>(text, params);
  return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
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
}
