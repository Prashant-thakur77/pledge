/** The few operations that D1 and node:sqlite both offer. */
export type Value = string | number | null;
export type Statement = [sql: string, ...args: Value[]];

export interface Db {
  all<T = Record<string, Value>>(sql: string, ...args: Value[]): Promise<T[]>;
  /** Runs every statement or none. */
  batch(statements: Statement[]): Promise<void>;
}

export async function first<T>(db: Db, sql: string, ...args: Value[]): Promise<T | undefined> {
  return (await db.all<T>(sql, ...args))[0];
}

/** What the service has written down for itself under a name, such as how far it has read. */
export const getMeta = async (db: Db, k: string): Promise<string | undefined> =>
  (await first<{ v: string }>(db, 'SELECT v FROM meta WHERE k = ?', k))?.v;

export const setMeta = (k: string, v: string): Statement => [
  'INSERT INTO meta VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v',
  k,
  v,
];
