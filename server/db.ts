import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.ts';

mkdirSync(dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS searches (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT, query TEXT NOT NULL, result_count INTEGER, best TEXT);
CREATE TABLE IF NOT EXISTS observations (observed_at INTEGER NOT NULL, origin TEXT, destination TEXT, date TEXT, cabin TEXT, source TEXT, miles INTEGER, taxes REAL,
  PRIMARY KEY (origin, destination, date, cabin, source, observed_at));
CREATE INDEX IF NOT EXISTS obs_route ON observations (origin, destination, cabin);
CREATE TABLE IF NOT EXISTS watches (id TEXT PRIMARY KEY, name TEXT, query TEXT NOT NULL, interval_minutes INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, last_run_at INTEGER, next_run_at INTEGER, last_result TEXT, last_error TEXT, match_count INTEGER DEFAULT 0, best TEXT);
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, watch_id TEXT, title TEXT, body TEXT, data TEXT, read INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS email_deliveries (notification_id INTEGER PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL, sent_at INTEGER, last_error TEXT);
CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, note TEXT);
CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, title TEXT, state TEXT, llm_messages TEXT, display TEXT);
`);

export function kvGet<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try { return JSON.parse(row.value) as T; } catch { return fallback; }
}

export function kvSet(key: string, value: unknown) {
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

export function cacheGet(key: string): unknown | undefined {
  const row = db.prepare('SELECT value, expires_at FROM cache WHERE key = ?').get(key) as { value: string; expires_at: number } | undefined;
  if (!row) return undefined;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM cache WHERE key = ?').run(key);
    return undefined;
  }
  return JSON.parse(row.value);
}

export function cacheSet(key: string, value: unknown, ttlMs: number) {
  const now = Date.now();
  db.prepare('INSERT INTO cache (key, value, created_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, created_at = excluded.created_at, expires_at = excluded.expires_at')
    .run(key, JSON.stringify(value), now, now + ttlMs);
}

export function cacheClear(): number {
  const r = db.prepare('DELETE FROM cache').run();
  return Number(r.changes);
}

export function cacheStats() {
  return db.prepare('SELECT COUNT(*) AS entries, COALESCE(SUM(LENGTH(value)), 0) AS bytes FROM cache WHERE expires_at > ?').get(Date.now()) as { entries: number; bytes: number };
}

setInterval(() => db.prepare('DELETE FROM cache WHERE expires_at < ?').run(Date.now()), 10 * 60_000).unref();

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try { return JSON.parse(text) as T; } catch { return fallback; }
}
