import { DatabaseSync } from 'node:sqlite';

/**
 * One entry per schema version, applied in order and recorded in PRAGMA user_version.
 * Never edit an entry that has shipped; add a new one.
 */
const MIGRATIONS: Array<(db: DatabaseSync) => void> = [
  // 1: the schema of releases up to 1.1.1, which never set user_version, so existing files start here.
  (db) => db.exec(`
    CREATE TABLE IF NOT EXISTS traces (
      id TEXT PRIMARY KEY,
      root_span_name TEXT NOT NULL,
      root_service_name TEXT NOT NULL,
      start_time_ms INTEGER NOT NULL,
      duration_ms REAL NOT NULL,
      span_count INTEGER NOT NULL,
      services_json TEXT NOT NULL,
      has_error INTEGER NOT NULL,
      http_status INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS spans (
      id TEXT PRIMARY KEY,
      trace_id TEXT NOT NULL,
      parent_span_id TEXT,
      service_name TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      start_time_ms INTEGER NOT NULL,
      end_time_ms INTEGER NOT NULL,
      duration_ms REAL NOT NULL,
      status_code TEXT NOT NULL,
      status_message TEXT,
      attributes_json TEXT NOT NULL,
      events_json TEXT,
      FOREIGN KEY(trace_id) REFERENCES traces(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_spans_trace_id ON spans(trace_id);
    CREATE INDEX IF NOT EXISTS idx_spans_service ON spans(service_name);
    CREATE INDEX IF NOT EXISTS idx_spans_start ON spans(start_time_ms);
    CREATE INDEX IF NOT EXISTS idx_traces_start ON traces(start_time_ms);
    CREATE INDEX IF NOT EXISTS idx_traces_service ON traces(root_service_name);
    CREATE INDEX IF NOT EXISTS idx_traces_has_error ON traces(has_error);
  `),
  // 2: service metrics read service, duration and status for every span; this index answers that
  // without touching the wide span rows, and hands the rows back already grouped by service.
  (db) => db.exec('CREATE INDEX IF NOT EXISTS idx_spans_service_metrics ON spans(service_name, duration_ms, status_code);'),
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function schemaVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

export function initializeSchema(db: DatabaseSync): void {
  const current = schemaVersion(db);
  if (current > SCHEMA_VERSION) {
    throw new Error(`The database has schema version ${current}, but this server only understands up to ${SCHEMA_VERSION}. Upgrade TracePulse or use another database file.`);
  }

  for (let version = current + 1; version <= SCHEMA_VERSION; version += 1) {
    db.exec('BEGIN;');
    try {
      MIGRATIONS[version - 1](db);
      db.exec(`PRAGMA user_version = ${version};`);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}
