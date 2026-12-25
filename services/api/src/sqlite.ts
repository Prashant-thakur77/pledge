import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from './db.ts';

/** The migrations that D1 runs too, in their order. A file's number is the version of the schema after it. */
const folder = new URL('../migrations/', import.meta.url);
const migrations = readdirSync(folder)
  .filter((f) => /^\d+.*\.sql$/.test(f))
  .sort()
  .map((f) => ({ version: parseInt(f, 10), file: new URL(f, folder) }));

/** The version of a schema. Databases made before the number was written down are known by their tables. */
function versionOf(db: DatabaseSync): number {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (user_version) return user_version;
  const has = (table: string) => db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table) !== undefined;
  // The second and the third migration can run again without harm.
  const version = has('gifts') ? 4 : has('events') ? 1 : 0;
  db.exec(`PRAGMA user_version = ${version}`);
  return version;
}

/** Runs a group of statements whole or not at all. */
function atomically(db: DatabaseSync, work: () => void) {
  db.exec('BEGIN IMMEDIATE');
  try {
    work();
    db.exec('COMMIT');
  } catch (e) {
    // SQLite ends the transaction itself after some errors, and then this fails too. The first error is the one to report.
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already ended */
    }
    throw e;
  }
}

export function openSqlite(path = ':memory:'): Db {
  // A second copy of the service may be writing to the same file.
  const db = new DatabaseSync(path, { timeout: 5_000 });
  db.exec('PRAGMA journal_mode = WAL');
  for (const { version, file } of migrations) {
    atomically(db, () => {
      if (versionOf(db) >= version) return;
      db.exec(readFileSync(file, 'utf8'));
      db.exec(`PRAGMA user_version = ${version}`);
    });
  }
  return {
    all: async (sql, ...args) => db.prepare(sql).all(...args) as never,
    batch: async (statements) =>
      atomically(db, () => {
        for (const [sql, ...args] of statements) db.prepare(sql).run(...args);
      }),
  };
}
