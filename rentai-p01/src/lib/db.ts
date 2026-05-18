// better-sqlite3 wrapper. Synchronous, file-backed, schema-on-boot.
// Single connection reused across hot reloads via globalThis cache.
import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const DB_FILE = process.env.DATABASE_FILE || './data/rentai.db';

function openDb(): Database.Database {
  const abs = path.resolve(process.cwd(), DB_FILE);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const db = new Database(abs);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL CHECK (role IN ('SOLICITANTE','ESPECIALISTA')),
      full_name     TEXT NOT NULL,
      specialties   TEXT NOT NULL DEFAULT '[]',
      is_verified   INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS consultations (
      id                 TEXT PRIMARY KEY,
      requester_id       TEXT NOT NULL REFERENCES users(id),
      assignee_id        TEXT REFERENCES users(id),
      patient_label      TEXT NOT NULL,
      patient_birthdate  TEXT NOT NULL,
      specialty          TEXT NOT NULL
                         CHECK (specialty IN ('CARDIOLOGIA','CIRURGIA_ROBOTICA','ODONTOLOGIA','DOENCAS_RARAS','OXIGENOTERAPIA')),
      hypothesis         TEXT NOT NULL,
      clinical_history   TEXT NOT NULL,
      status             TEXT NOT NULL DEFAULT 'PENDENTE'
                         CHECK (status IN ('PENDENTE','EM_ANDAMENTO','CONCLUIDA','CANCELADA')),
      created_at         TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_consultations_status_created ON consultations(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_consultations_requester ON consultations(requester_id);
    CREATE INDEX IF NOT EXISTS idx_consultations_assignee ON consultations(assignee_id);

    CREATE TABLE IF NOT EXISTS attachments (
      id              TEXT PRIMARY KEY,
      consultation_id TEXT NOT NULL UNIQUE REFERENCES consultations(id) ON DELETE CASCADE,
      filename        TEXT NOT NULL,
      storage_path    TEXT NOT NULL,
      mime            TEXT NOT NULL,
      size_bytes      INTEGER NOT NULL,
      sha256          TEXT NOT NULL,
      created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_validations (
      id                 TEXT PRIMARY KEY,
      consultation_id    TEXT NOT NULL UNIQUE REFERENCES consultations(id) ON DELETE CASCADE,
      score              REAL NOT NULL,
      threshold_applied  REAL NOT NULL,
      provider           TEXT NOT NULL,
      provider_version   TEXT NOT NULL,
      accepted           INTEGER NOT NULL,
      raw_response_json  TEXT NOT NULL,
      validated_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pareceres (
      id              TEXT PRIMARY KEY,
      consultation_id TEXT NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
      author_id       TEXT NOT NULL REFERENCES users(id),
      content         TEXT NOT NULL,
      created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_pareceres_consult ON pareceres(consultation_id);

    CREATE TABLE IF NOT EXISTS status_events (
      id              TEXT PRIMARY KEY,
      consultation_id TEXT NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
      from_status     TEXT
                      CHECK (from_status IS NULL OR from_status IN ('PENDENTE','EM_ANDAMENTO','CONCLUIDA','CANCELADA')),
      to_status       TEXT NOT NULL
                      CHECK (to_status IN ('PENDENTE','EM_ANDAMENTO','CONCLUIDA','CANCELADA')),
      actor_id        TEXT NOT NULL REFERENCES users(id),
      reason          TEXT,
      at              TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_status_events_consult ON status_events(consultation_id, at);
  `);

  // BB-014 trust gradient — add users.is_verified if missing on a DB that
  // predates this column. `CREATE TABLE IF NOT EXISTS` above is a no-op
  // when the table already exists, so the DEFAULT 0 column above wouldn't
  // land on an upgraded DB. Idempotent ALTER guarded by PRAGMA.
  const userCols = db
    .prepare(`PRAGMA table_info(users)`)
    .all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'is_verified')) {
    db.exec(`ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0`);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __rentai_db: Database.Database | undefined;
  // eslint-disable-next-line no-var
  var __rentai_boot_pruned: boolean | undefined;
}

export const db: Database.Database = globalThis.__rentai_db ?? openDb();
if (process.env.NODE_ENV !== 'production') globalThis.__rentai_db = db;

// One-time boot housekeeping: prune staging orphans older than the TTL.
// Best-effort, errors logged but never throw — boot must not fail because
// of a stuck file. Skipped during build (NEXT_PHASE=phase-production-build)
// to avoid running fs side effects during route collection.
if (
  !globalThis.__rentai_boot_pruned &&
  process.env.NEXT_PHASE !== 'phase-production-build'
) {
  globalThis.__rentai_boot_pruned = true;
  import('./uploads')
    .then(({ pruneStagingOrphans }) => pruneStagingOrphans())
    .then((r) => {
      if (r.removed > 0) console.log(`[uploads] pruned ${r.removed} staging orphans on boot`);
    })
    .catch((e) => console.warn('[uploads] orphan prune failed:', e));
}

// Tiny helpers
export function uuid(): string {
  return randomUUID();
}
