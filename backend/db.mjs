/**
 * LiSpeak SQLite Database Layer (node:sqlite — zero external dependencies)
 * Schema com migração idempotente:
 * - users (plan: 'free' | 'pro' | 'founder', plan_updated_at)
 * - paid_emails (CRÍTICA para quem paga ANTES de criar conta)
 * - funnel_events (telemetria server-side: purchase_confirmed)
 * - licenses & quotas (retrocompatibilidade com chaves LSPK-XXXX e cota diária grátis)
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function initDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'lispeak.db');
  const db = new DatabaseSync(dbPath);

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // 1. Tabela users
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'free',
      plan_updated_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Migração idempotente caso tabela users pré-exista sem plan / plan_updated_at
  const userCols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!userCols.includes('plan')) {
    db.exec("ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';");
  }
  if (!userCols.includes('plan_updated_at')) {
    db.exec('ALTER TABLE users ADD COLUMN plan_updated_at TEXT;');
  }

  // 2. Tabela paid_emails (CRÍTICA para quem paga ANTES de criar conta)
  db.exec(`
    CREATE TABLE IF NOT EXISTS paid_emails (
      email TEXT PRIMARY KEY,
      plan TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // 3. Telemetria de funil (grava purchase_confirmed exclusivamente server-side)
  db.exec(`
    CREATE TABLE IF NOT EXISTS funnel_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT '',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);

  // 4. Licenças LSPK-XXXX (retrocompatibilidade)
  db.exec(`
    CREATE TABLE IF NOT EXISTS licenses (
      key TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'pro',
      status TEXT NOT NULL DEFAULT 'active',
      provider TEXT NOT NULL DEFAULT 'manual',
      external_id TEXT NOT NULL DEFAULT '',
      activations TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      expires_at TEXT
    );
  `);

  // 5. Cota diária do plano free
  db.exec(`
    CREATE TABLE IF NOT EXISTS quotas (
      quota_key TEXT PRIMARY KEY,
      day_utc TEXT NOT NULL,
      chars_used INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `);

  return db;
}
