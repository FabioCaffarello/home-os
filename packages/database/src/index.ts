import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

export type PostgresDatabase = NodePgDatabase<Record<string, never>>;
export type PostgresTransaction = Parameters<
  Parameters<PostgresDatabase["transaction"]>[0]
>[0];
export type PostgresQueryExecutor = Pick<PostgresDatabase, "execute">;

/** A pool belongs to its caller; in Workers create it inside a request and close it. */
export function openDatabase(connectionString: string) {
  const pool = new pg.Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  const db = drizzle(pool);
  return {
    db,
    async transaction<T>(
      operation: (tx: PostgresTransaction) => Promise<T>,
    ): Promise<T> {
      return db.transaction(operation);
    },
    async close() {
      await pool.end();
    },
  };
}
