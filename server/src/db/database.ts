import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';

export const BUSY_TIMEOUT_MS = 5000;

export function createDatabase(dbPath?: string): DatabaseSync {
  let finalPath = dbPath;

  if (!finalPath) {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    finalPath = path.join(dataDir, 'tracepulse.db');
  }

  const db = new DatabaseSync(finalPath);
  // Set on every connection: these are per-connection settings, except journal_mode which sticks to the file.
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  return db;
}
