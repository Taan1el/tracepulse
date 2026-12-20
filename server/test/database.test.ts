import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUSY_TIMEOUT_MS, createDatabase } from '../src/db/database.js';
import { initializeSchema, schemaVersion, SCHEMA_VERSION } from '../src/db/schema.js';
import { TraceRepository } from '../src/repositories/trace.repository.js';
import { computeDependencies, computeServiceMetrics } from '../../shared/analytics.js';
import { buildTraceFromInput } from '../../shared/trace-builder.js';
import { spanId } from './helpers.js';

const pragma = (db: DatabaseSync, name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[0];

describe('SQLite connection', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracepulse-db-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('sets WAL, normal synchronous writes, a busy timeout and foreign keys on every connection', () => {
    const file = path.join(dir, 'a.db');
    for (let connection = 0; connection < 2; connection += 1) {
      const db = createDatabase(file);
      expect(pragma(db, 'journal_mode')).toBe('wal');
      expect(pragma(db, 'synchronous')).toBe(1);
      expect(pragma(db, 'busy_timeout')).toBe(BUSY_TIMEOUT_MS);
      expect(pragma(db, 'foreign_keys')).toBe(1);
      db.close();
    }
  });

  it('refuses a span whose trace does not exist, and removes spans with their trace', () => {
    const db = createDatabase(path.join(dir, 'b.db'));
    initializeSchema(db);
    const insertSpan = (traceId: string) => db.prepare(`INSERT INTO spans (id, trace_id, service_name, name, kind, start_time_ms, end_time_ms,
      duration_ms, status_code, attributes_json) VALUES ('s1', ?, 'svc', 'op', 'SERVER', 0, 1, 1, 'OK', '{}')`).run(traceId);
    expect(() => insertSpan('missing')).toThrow(/FOREIGN KEY/);
    db.prepare(`INSERT INTO traces VALUES ('t1', 'op', 'svc', 0, 1, 1, '[]', 0, NULL, 'now')`).run();
    insertSpan('t1');
    db.prepare('DELETE FROM traces WHERE id = ?').run('t1');
    expect(db.prepare('SELECT COUNT(*) AS n FROM spans').get()).toEqual({ n: 0 });
    db.close();
  });
});

describe('schema versions', () => {
  // The schema of releases up to 1.1.1: no user_version, no metrics index.
  const OLD_SCHEMA = `
    CREATE TABLE traces (id TEXT PRIMARY KEY, root_span_name TEXT NOT NULL, root_service_name TEXT NOT NULL, start_time_ms INTEGER NOT NULL,
      duration_ms REAL NOT NULL, span_count INTEGER NOT NULL, services_json TEXT NOT NULL, has_error INTEGER NOT NULL, http_status INTEGER, created_at TEXT NOT NULL);
    CREATE TABLE spans (id TEXT PRIMARY KEY, trace_id TEXT NOT NULL, parent_span_id TEXT, service_name TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
      start_time_ms INTEGER NOT NULL, end_time_ms INTEGER NOT NULL, duration_ms REAL NOT NULL, status_code TEXT NOT NULL, status_message TEXT,
      attributes_json TEXT NOT NULL, events_json TEXT, FOREIGN KEY(trace_id) REFERENCES traces(id) ON DELETE CASCADE);
    CREATE INDEX idx_spans_trace_id ON spans(trace_id);
    CREATE INDEX idx_spans_service ON spans(service_name);
    CREATE INDEX idx_spans_start ON spans(start_time_ms);
    CREATE INDEX idx_traces_start ON traces(start_time_ms);
    CREATE INDEX idx_traces_service ON traces(root_service_name);
    CREATE INDEX idx_traces_has_error ON traces(has_error);
    INSERT INTO traces VALUES ('t1', 'GET /', 'gateway', 0, 5, 1, '["gateway"]', 0, 200, 'then');
    INSERT INTO spans VALUES ('s1', 't1', NULL, 'gateway', 'GET /', 'SERVER', 0, 5, 5, 'OK', NULL, '{"k":"v"}', '[]');
  `;
  const indexes = (db: DatabaseSync) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>).map((row) => row.name);

  it('upgrades a file written by 1.1.1 in place and keeps its data', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(OLD_SCHEMA);
    expect(schemaVersion(db)).toBe(0);
    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(indexes(db)).toContain('idx_spans_service_metrics');
    expect(db.prepare('SELECT attributes_json FROM spans WHERE id = ?').get('s1')).toEqual({ attributes_json: '{"k":"v"}' });
    expect(new TraceRepository(db).getServiceMetrics()).toMatchObject([{ serviceName: 'gateway', requestCount: 1 }]);
    db.close();
  });

  it('creates a new database at the current version and applies nothing twice', () => {
    const db = new DatabaseSync(':memory:');
    initializeSchema(db);
    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it('refuses a database from a newer release instead of changing it', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => initializeSchema(db)).toThrow(/newer|understands/);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION + 1);
    db.close();
  });
});

describe('service metrics and calls from SQLite', () => {
  it('match the shared calculations over the same spans', () => {
    const db = new DatabaseSync(':memory:');
    initializeSchema(db);
    const repo = new TraceRepository(db);
    const services = ['gateway', 'auth', 'orders', 'db'];
    const rows: Array<{ id: string; parentSpanId: string | null; serviceName: string; durationMs: number; statusCode: string }> = [];
    for (let trace = 1; trace <= 40; trace += 1) {
      const traceId = trace.toString(16).padStart(32, '0');
      const batch = [];
      for (let i = 0; i < 6; i += 1) {
        const id = spanId(trace * 10 + i);
        const parentSpanId = i === 0 ? null : spanId(trace * 10 + ((i * 7 + trace) % i));
        const serviceName = services[(trace + i * 3) % services.length];
        const statusCode = (trace * i) % 5 === 0 ? 'ERROR' : 'OK';
        const start = trace * 100 + i;
        const end = start + ((trace * 13 + i * 17) % 90) / 4 + 0.25;
        batch.push({ id, traceId, parentSpanId, serviceName, name: 'op', kind: 'SERVER', statusCode, startTimeMs: start, endTimeMs: end, attributes: {} });
      }
      const detail = buildTraceFromInput(batch);
      repo.saveTraceWithSpans(detail.summary, detail.rawSpans);
      detail.rawSpans.forEach((s) => rows.push({ id: s.id, parentSpanId: s.parentSpanId ?? null, serviceName: s.serviceName, durationMs: s.durationMs, statusCode: s.statusCode }));
    }
    expect(repo.getServiceMetrics()).toEqual(computeServiceMetrics(rows));
    const sortByKey = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
    const edges = repo.getServiceDependencies();
    expect(edges.length).toBeGreaterThan(3);
    expect(sortByKey(edges)).toEqual(sortByKey(computeDependencies(rows)));
    db.close();
  });
});
