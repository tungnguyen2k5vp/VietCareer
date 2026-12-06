import assert from "node:assert/strict";
import type { Pool } from "pg";
import { db } from "../src/lib/db";

export async function requireTestDatabase() {
  assert.equal(process.env.VC_TEST_DATABASE, "1", "Set VC_TEST_DATABASE=1 for a disposable PostgreSQL database.");
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.match(url.pathname, /^\/vietcareer_test(?:_[a-z0-9_]+)?$/);
  if (process.env.BETTER_AUTH_URL) {
    const origin = new URL(process.env.BETTER_AUTH_URL);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) && origin.port !== "3100",
      "Use a dedicated local test web port.");
  }
  await checkTestConnection(url, db());
}

export async function checkTestConnection(url: URL, pool: Pool) {
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && !url.search && !url.hash);
  const { rows: [database] } = await pool.query<{ name: string }>("SELECT current_database() AS name");
  assert.equal(database.name, url.pathname.slice(1));
}
