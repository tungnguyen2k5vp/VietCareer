import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { db } from "../src/lib/db";
import { mutate } from "../src/lib/store";
import { checkTestConnection, requireTestDatabase } from "./test-database";

await requireTestDatabase();
const source = new URL(process.env.DATABASE_URL!);
const restored = new URL(process.env.VC_RESTORE_DATABASE_URL!);
const name = (url: URL) => {
  const value = url.pathname.slice(1);
  assert.match(value, /^vietcareer_test(?:_[a-z0-9_]+)?$/, "Use dedicated fixture database names");
  return value;
};
assert.equal(source.host, restored.host);
assert.notEqual(name(source), name(restored));
const restorePool = new Pool({ connectionString: restored.href });
const directory = await mkdtemp(join(tmpdir(), "vietcareer-restore-fixture-"));
const journal = join(directory, "deletions.json");
const owner = randomUUID();
const cli = (command: string, args: string[], env = process.env) =>
  execFileSync(process.execPath, ["--import", "tsx", command, ...args], { env, stdio: "inherit" });
function postgres(command: string, url: URL, options: string[], input?: Buffer) {
  const container = process.env.VC_FIXTURE_PG_CONTAINER;
  const username = decodeURIComponent(url.username);
  const args = ["-U", username, "-d", name(url), ...options];
  const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGPASSWORD: decodeURIComponent(url.password) };
  return container ? execFileSync("docker", ["exec", "-i", container, command, ...args], { input }) :
    execFileSync(command, args, { input, env });
}

try {
  await checkTestConnection(restored, restorePool);
  const { rows: [target] } = await restorePool.query(`SELECT
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') AS occupied`);
  assert.deepEqual(target, { occupied: false }, "The restore fixture database must be empty");
  assert.equal((await db().query('SELECT 1 FROM "user" LIMIT 1')).rowCount, 0, "The source fixture must not contain existing accounts");
  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,'Fixture',$2,now(),now())`, [owner, `${owner}@example.invalid`]);
  const saved = await mutate(owner, { action: "save_profile", profile: { displayName: "Fixture", email: "", phone: "", location: "", headline: "",
    targetRole: "", workPreference: "", salaryExpectation: "", links: "", claims: [] } });
  assert.ok(saved && "profile" in saved);
  const jobs = [];
  for (const title of ["Removed", "Retained"]) {
    const job = await mutate(owner, { action: "save_job", title, company: "Fixture", description: title, url: "", locationRaw: "", workMode: "", salaryRaw: "" });
    assert.ok(job && "job" in job);
    jobs.push(job.job.id);
    const task = randomUUID();
    await db().query(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
      VALUES($1,$2,$3,$4,'tailor_resume',$2::uuid::text,'{}','fixture','completed')`, [owner, task, job.job.id, saved.profile.version]);
    await db().query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf)
      VALUES($1,$2,$3,$4,$5,'resume','live','{}',$6)`, [owner, randomUUID(), job.job.id, task, saved.profile.version, Buffer.from("%PDF-fixture")]);
  }
  const dump = postgres("pg_dump", source, ["--format=custom", "--no-owner"]);
  await mutate(owner, { action: "delete_job", id: jobs[0] });
  cli("scripts/deletions.ts", ["export", journal]);
  postgres("pg_restore", restored, ["--exit-on-error", "--no-owner"], dump);
  assert.equal((await restorePool.query("SELECT 1 FROM saved_job WHERE owner_id=$1", [owner])).rowCount, 2);
  const restoreEnv = { ...process.env, DATABASE_URL: restored.href };
  cli("scripts/deletions.ts", ["replay", journal], restoreEnv);
  cli("scripts/deletions.ts", ["replay", journal], restoreEnv);
  for (const [table, column] of [["saved_job", "id"], ["artifact", "job_id"], ["task_run", "job_id"], ["application_event", "job_id"]]) {
    const { rows } = await restorePool.query(`SELECT ${column} AS id FROM ${table} WHERE owner_id=$1`, [owner]);
    assert.deepEqual(rows, [{ id: jobs[1] }]);
  }
  console.log("PostgreSQL dump, restore and two deletion journal replays passed; the control job and PDF survived.");
} finally {
  await rm(journal, { force: true });
  await rmdir(directory);
  await restorePool.end();
  await db().end();
}
