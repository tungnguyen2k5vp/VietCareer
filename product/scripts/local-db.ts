import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const databaseDir = resolve(process.env.VC_DATA_DIR ?? ".local", "postgres");
const user = "vietcareer";
const database = "vietcareer";
const port = 55432;
const origin = "http://127.0.0.1:3100";
const envFile = resolve(".env.local");
if (!existsSync(envFile)) {
  if (existsSync(resolve(databaseDir, "PG_VERSION"))) {
    throw new Error("Restore this project's .env.local before restarting its existing database.");
  }
  const password = randomBytes(32).toString("hex");
  writeFileSync(envFile, [
    `DATABASE_URL=postgresql://${user}:${password}@127.0.0.1:${port}/${database}`,
    `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`,
    `BETTER_AUTH_URL=${origin}`,
    "PLAYWRIGHT_BROWSERS_PATH=.local/playwright",
    "CAREER_OPS_NO_DNS_CACHE=1",
    "",
  ].join("\n"), { flag: "wx", mode: 0o600 });
}

process.loadEnvFile(envFile);
const url = URL.canParse(process.env.DATABASE_URL ?? "") ? new URL(process.env.DATABASE_URL!) : null;
if (!url || url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== String(port)
  || url.username !== user || url.pathname !== `/${database}` || !/^[a-f0-9]{64}$/.test(url.password)) {
  throw new Error("db:local requires the generated project DATABASE_URL for 127.0.0.1:55432/vietcareer.");
}

mkdirSync(resolve(databaseDir, ".."), { recursive: true });
const postgres = new EmbeddedPostgres({
  databaseDir, user, password: url.password, port,
  authMethod: "scram-sha-256",
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "TimeZone=UTC"],
});
if (!existsSync(resolve(databaseDir, "PG_VERSION"))) await postgres.initialise();
await postgres.start();
try {
  const client = postgres.getPgClient();
  await client.connect();
  try {
    const result = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (!result.rowCount) await postgres.createDatabase(database);
  } finally {
    await client.end();
  }
  console.info(`VietCareer PostgreSQL ready at 127.0.0.1:${port}`);
  await new Promise<void>((done) => {
    process.once("SIGINT", () => done());
    process.once("SIGTERM", () => done());
  });
} finally {
  await postgres.stop();
}
