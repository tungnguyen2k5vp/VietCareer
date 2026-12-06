import { Pool, type PoolClient } from "pg";

const globalDb = globalThis as typeof globalThis & { vietCareerPool?: Pool };

export function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  return globalDb.vietCareerPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
}

export async function transaction<T>(callback: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
