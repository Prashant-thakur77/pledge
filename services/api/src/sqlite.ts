import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from './db.ts';

const schema = new URL('../migrations/0001_init.sql', import.meta.url);
const later = ['0002_list_indexes.sql', '0003_watch.sql'].map((f) => new URL(`../migrations/${f}`, import.meta.url));
/** Changes a table, so it runs once. */
const visitors = new URL('../migrations/0004_visitors.sql', import.meta.url);

export function openSqlite(path = ':memory:'): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  const fresh = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'events'").all().length === 0;
  if (fresh) db.exec(readFileSync(schema, 'utf8'));
  for (const file of later) db.exec(readFileSync(file, 'utf8'));
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'gifts'").all().length === 0)
    db.exec(readFileSync(visitors, 'utf8'));
  return {
    all: async (sql, ...args) => db.prepare(sql).all(...args) as never,
    batch: async (statements) => {
      db.exec('BEGIN');
      try {
        for (const [sql, ...args] of statements) db.prepare(sql).run(...args);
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
    },
  };
}
