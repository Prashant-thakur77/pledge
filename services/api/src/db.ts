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
