import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Pool } from 'pg';
import { getDb, getResolvedDbPath } from './schema.ts';

export interface CloudPersistenceStatus {
  enabled: boolean;
  mode: 'cloud-postgres' | 'ephemeral-local';
  lastSyncedAt: string | null;
  lastSizeBytes: number | null;
  lastError: string | null;
}

let pool: Pool | null = null;
let lastSyncedHash: string | null = null;
let lastSyncedAt: string | null = null;
let lastSizeBytes: number | null = null;
let lastError: string | null = null;
let restoreFailed = false;
let dirty = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let inflightFlush: Promise<void> | null = null;

function getDatabaseUrl(): string | null {
  if (process.env.NODE_ENV === 'test') return null;
  const url = (process.env.DATABASE_URL ?? '').trim();
  return url.length > 0 ? url : null;
}

function getPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (!pool) {
    const isLocal = url.includes('localhost') || url.includes('127.0.0.1');
    pool = new Pool({
      connectionString: url,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 12_000,
    });
  }
  return pool;
}

async function ensureSnapshotTable(p: Pool): Promise<void> {
  await p.query(`
    CREATE TABLE IF NOT EXISTS so_thu_chi_state (
      id TEXT PRIMARY KEY,
      db_gzip BYTEA NOT NULL,
      sha256 TEXT NOT NULL,
      revision BIGINT NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export function getCloudPersistenceStatus(): CloudPersistenceStatus {
  const enabled = Boolean(getDatabaseUrl());
  return {
    enabled,
    mode: enabled ? 'cloud-postgres' : 'ephemeral-local',
    lastSyncedAt,
    lastSizeBytes,
    lastError,
  };
}

/**
 * Restores the latest compressed SQLite database snapshot from PostgreSQL
 * before SQLite is opened on server boot (survives Render deploys & restarts).
 */
export async function restoreFromCloudIfNeeded(): Promise<boolean> {
  const p = getPool();
  if (!p) {
    console.log('[CloudDB] Chưa cấu hình DATABASE_URL — đang dùng SQLite cục bộ.');
    return false;
  }

  try {
    await ensureSnapshotTable(p);
    const res = await p.query<{
      db_gzip: Buffer;
      sha256: string;
      revision: string;
      updated_at: Date;
    }>('SELECT db_gzip, sha256, revision, updated_at FROM so_thu_chi_state WHERE id = $1', [
      'primary',
    ]);

    if (res.rows.length === 0) {
      console.log('[CloudDB] Đã kết nối PostgreSQL mây (chưa có bản lưu cũ, sẽ tự lưu từ bây giờ).');
      lastError = null;
      restoreFailed = false;
      return false;
    }

    const row = res.rows[0];
    const actualHash = crypto.createHash('sha256').update(row.db_gzip).digest('hex');
    if (actualHash !== row.sha256) {
      throw new Error('SHA-256 mismatch when restoring cloud snapshot');
    }

    const rawDb = zlib.gunzipSync(row.db_gzip);
    const targetPath = getResolvedDbPath();
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    const tmpRestore = `${targetPath}.restore-${Date.now()}`;
    fs.writeFileSync(tmpRestore, rawDb);

    // Clean any stale WAL/SHM sidecars before swapping in the restored snapshot
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${targetPath}${suffix}`)) {
        fs.unlinkSync(`${targetPath}${suffix}`);
      }
    }
    fs.renameSync(tmpRestore, targetPath);

    lastSyncedHash = actualHash;
    lastSyncedAt = new Date(row.updated_at).toISOString();
    lastSizeBytes = row.db_gzip.length;
    lastError = null;
    restoreFailed = false;

    console.log(
      `[CloudDB] Đã khôi phục dữ liệu từ PostgreSQL mây (rev=${row.revision}, ${(
        row.db_gzip.length / 1024
      ).toFixed(1)} KB)!`
    );
    return true;
  } catch (err) {
    restoreFailed = true;
    lastError = err instanceof Error ? err.message : String(err);
    console.error('[CloudDB] Lỗi khôi phục từ PostgreSQL:', lastError);
    return false;
  }
}

async function performBackup(): Promise<void> {
  const p = getPool();
  if (!p) return;
  if (restoreFailed) {
    console.error('[CloudDB] Từ chối ghi đè bản lưu mây vì khôi phục khởi động trước đó bị lỗi.');
    return;
  }

  const tmpPath = path.join(
    os.tmpdir(),
    `so-thu-chi-snap-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.db`
  );

  try {
    const db = getDb();
    const userCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as
      | { cnt: number }
      | undefined;
    if ((userCountRow?.cnt ?? 0) === 0) {
      await ensureSnapshotTable(p);
      const existingCloud = await p.query('SELECT 1 FROM so_thu_chi_state WHERE id = $1 LIMIT 1', [
        'primary',
      ]);
      if (existingCloud.rows.length > 0) {
        console.warn('[CloudDB] Bỏ qua ghi đè vì SQLite cục bộ đang trống (0 người dùng) trong khi cloud đã có dữ liệu.');
        dirty = false;
        return;
      }
    }

    await db.backup(tmpPath);
    const rawBytes = fs.readFileSync(tmpPath);
    const gzipped = zlib.gzipSync(rawBytes, { level: 6 });
    const sha256 = crypto.createHash('sha256').update(gzipped).digest('hex');

    if (sha256 === lastSyncedHash) {
      dirty = false;
      return;
    }

    await ensureSnapshotTable(p);
    await p.query(
      `INSERT INTO so_thu_chi_state (id, db_gzip, sha256, revision, updated_at)
       VALUES ('primary', $1, $2, 1, NOW())
       ON CONFLICT (id) DO UPDATE
       SET db_gzip = EXCLUDED.db_gzip,
           sha256 = EXCLUDED.sha256,
           revision = so_thu_chi_state.revision + 1,
           updated_at = NOW()`,
      [gzipped, sha256]
    );

    lastSyncedHash = sha256;
    lastSyncedAt = new Date().toISOString();
    lastSizeBytes = gzipped.length;
    lastError = null;
    dirty = false;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.error('[CloudDB] Lỗi đồng bộ bản sao lưu lên PostgreSQL:', lastError);
  } finally {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

export function scheduleCloudBackup(): void {
  if (!getDatabaseUrl()) return;
  dirty = true;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushCloudBackupNow();
  }, 1200);
}

export async function flushCloudBackupNow(): Promise<void> {
  if (!getDatabaseUrl()) return;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (inflightFlush) {
    await inflightFlush;
    if (!dirty) return;
  }
  inflightFlush = performBackup().finally(() => {
    inflightFlush = null;
  });
  await inflightFlush;
}

export async function shutdownCloudPersistence(): Promise<void> {
  if (dirty || inflightFlush) {
    await flushCloudBackupNow();
  }
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
}
