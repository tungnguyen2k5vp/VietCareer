import { Pool, type PoolClient } from "pg";

const globalDb = globalThis as typeof globalThis & { vietCareerPool?: Pool };

export function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  return globalDb.vietCareerPool ??= new Pool({
    connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 3_000,
    statement_timeout: 10_000, query_timeout: 12_000, idle_in_transaction_session_timeout: 15_000,
  });
}

export async function transaction<T>(callback: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}
