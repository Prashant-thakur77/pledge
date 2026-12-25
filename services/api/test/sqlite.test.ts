// The local database: made new, or by an earlier version of this service that did not write down how far it was.
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { openSqlite } from '../src/sqlite.ts';

const folder = new URL('../migrations/', import.meta.url);
const files = readdirSync(folder).sort();
const path = join(tmpdir(), `${randomUUID()}.db`);
afterEach(() => {
  for (const end of ['', '-wal', '-shm']) rmSync(path + end, { force: true });
});

const schema = async (db: ReturnType<typeof openSqlite>) =>
  db.all("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name");
const version = async (db: ReturnType<typeof openSqlite>) =>
  (await db.all<{ user_version: number }>('PRAGMA user_version'))[0]!.user_version;
const latest = Math.max(...files.map((f) => parseInt(f, 10)));

it('runs every migration in the folder, once', async () => {
  const db = openSqlite(path);
  expect(await version(db)).toBe(latest);
  await db.batch([["INSERT INTO meta VALUES ('cursor', 'here')"]]);
  const again = openSqlite(path);
  expect(await again.all('SELECT v FROM meta')).toEqual([{ v: 'here' }]);
  expect(await schema(again)).toEqual(await schema(openSqlite()));
});

it.each([1, 3, 4])('brings an unnumbered database after %i migrations up to date, and keeps its data', async (n) => {
  const old = new DatabaseSync(path);
  for (const f of files.slice(0, n)) old.exec(readFileSync(new URL(f, folder), 'utf8'));
  old.exec("INSERT INTO faucet VALUES ('G1', '2026-12-01', 'h')");
  old.close();
  const db = openSqlite(path);
  expect(await version(db)).toBe(latest);
  expect(await schema(db)).toEqual(await schema(openSqlite()));
  expect(await db.all('SELECT account FROM faucet')).toEqual([{ account: 'G1' }]);
});
