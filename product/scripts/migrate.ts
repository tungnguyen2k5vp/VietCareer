import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { db, transaction } from "../src/lib/db";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

try {
  const directory = join(process.cwd(), "migrations");
  const files = (await readdir(directory)).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(76375811)");
    await client.query("CREATE TABLE IF NOT EXISTS product_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const file of files) {
      const { rowCount } = await client.query("SELECT 1 FROM product_migration WHERE name = $1", [file]);
      if (rowCount) continue;
      await client.query(await readFile(join(directory, file), "utf8"));
      await client.query("INSERT INTO product_migration(name) VALUES($1)", [file]);
      console.log(`Applied ${file}`);
    }
  });
} catch (error) {
  console.error("Database migration failed", error instanceof Error && "code" in error ? error.code : "Check DATABASE_URL and PostgreSQL");
  process.exitCode = 1;
} finally {
  if (process.env.DATABASE_URL) await db().end();
}
