import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { db } from "../src/lib/db";
import { runTask } from "../src/lib/domain";
import { mutate, queueDocument, retryDocument, sourceProposals, taskStatus } from "../src/lib/store";
import type { Job, Profile, Task } from "../src/lib/contracts";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
assert.equal((await db().query("SELECT 1 FROM provider_budget")).rowCount, 0, "Use a fresh fixture database for worker budget tests");
const owners: string[] = [];
const workers: ChildProcess[] = [];
let sent = 0;
let late: ServerResponse | undefined;
const http = createServer(async (request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/v1/models") return response.end(JSON.stringify({ data: [{ id: "worker-fixture" }] }));
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const json = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(json.max_tokens, 4096);
  sent++;
  if (sent === 1) { late = response; return; }
  response.end(fixtureResult);
});
const fixtureResult = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ requirements: [] }) } }] });
http.listen(0, "127.0.0.1");
await once(http, "listening");
const address = http.address();
assert.ok(address && typeof address !== "string");
Object.assign(process.env, { AI_BASE_URL: `http://127.0.0.1:${address.port}/v1`, AI_MODEL: "worker-fixture",
  AI_API_KEY: "", AI_OUTPUT_TOKEN_PARAM: "max_tokens", VC_PROVIDER_REQUESTS_PER_DAY: "5", VC_PROVIDER_CONCURRENCY: "1",
  VC_PROVIDER_TOKENS_PER_DAY: "12000", VC_WORKER_CONCURRENCY: "2", VC_QUEUE_TTL_MS: "15000", VC_EXECUTION_TIMEOUT_MS: "12000" });

async function eventually<T>(read: () => Promise<T>, accept: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const value = await read();
    if (accept(value)) return value;
    await wait(100);
  }
  throw new Error("Fixture did not reach the expected state");
}

async function account(): Promise<{ owner: string; profile: Profile; job: Job }> {
  const owner = randomUUID();
  owners.push(owner);
  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,'Fixture',$2,now(),now())`, [owner, `${owner}@example.invalid`]);
  const p = await mutate(owner, { action: "save_profile", profile: { displayName: "Fixture", email: "", phone: "", location: "", headline: "",
    targetRole: "", workPreference: "", salaryExpectation: "", links: "", claims: [
      { id: randomUUID(), kind: "skill", text: "Python", source: "user_stated", confirmed: true },
    ] } });
  const j = await mutate(owner, { action: "save_job", title: "Python", company: "Fixture", description: "Python", url: "",
    locationRaw: "", workMode: "", salaryRaw: "" });
  assert.ok(p && "profile" in p && j && "job" in j);
  return { owner, profile: p.profile, job: j.job };
}

async function enqueue({ owner, profile, job }: Awaited<ReturnType<typeof account>>) {
  const result = await mutate(owner, { action: "enqueue", kind: "evaluate_fit", jobId: job.id,
    profileVersion: profile.version, language: "vi", idempotencyKey: randomUUID() });
  assert.ok(result && "task" in result && result.task);
  return result.task;
}

const lookup = async (owner: string, task: Task) => (await taskStatus(owner, [task.id]))[0];

try {
  const [a, b, c] = await Promise.all([account(), account(), account()]);
  const expired = await queueDocument(c.owner, "expired.txt", "text/plain", Buffer.from("Fixture already expired"));
  await db().query("UPDATE task_run SET deadline=now()-interval '1 second' WHERE id=$1", [expired.task.id]);
  const stranded = await queueDocument(c.owner, "stranded.txt", "text/plain", Buffer.from("Fixture from a stopped worker"));
  await db().query(`UPDATE task_run SET status='running',attempt=1,lease_token=$2,lease_until=now()-interval '1 second',
    execution_deadline=now()+interval '1 minute' WHERE id=$1`, [stranded.task.id, randomUUID()]);
  const source = await queueDocument(c.owner, "source.txt", "text/plain", Buffer.from(
    Array.from({ length: 120 }, (_, i) => `Synthetic đoạn dữ kiện ${i + 1}`).join("\n")));
  await mutate(c.owner, { action: "cancel_task", id: source.task.id });
  const retries = await Promise.all([retryDocument(c.owner, source.document.id), retryDocument(c.owner, source.document.id)]);
  assert.deepEqual(retries.map(({ duplicate }) => duplicate).sort(), [false, true]);
  assert.ok(retries.every(({ task }) => task.id === source.task.id));
  await assert.rejects(retryDocument(a.owner, source.document.id), { status: 404 });

  for (let i = 0; i < 2; i++) {
    const worker = spawn(process.execPath, ["--import", "tsx", "scripts/worker.ts"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    worker.stdout.on("data", (data) => process.stdout.write(data));
    worker.stderr.on("data", (data) => process.stderr.write(data));
    workers.push(worker);
  }
  assert.equal((await eventually(() => lookup(c.owner, expired.task), (task) => task.status === "failed")).errorCode, "queue_timeout");
  assert.equal((await eventually(() => lookup(c.owner, stranded.task), (task) => task.status === "completed")).attempt, 2);
  await eventually(() => lookup(c.owner, source.task), (task) => task.status === "completed");
  const page = await sourceProposals(c.owner, source.document.id);
  assert.equal(page.metadata.total, 120);
  assert.equal(page.metadata.nextOffset, 100);
  assert.equal((await sourceProposals(c.owner, source.document.id, 100)).claims.at(-1)?.text, "Synthetic đoạn dữ kiện 120");
  const invalid = await queueDocument(c.owner, "bad.pdf", "application/pdf", Buffer.from("Not a PDF"));
  await eventually(() => lookup(c.owner, invalid.task), (task) => task.status === "failed");
  await assert.rejects(retryDocument(c.owner, invalid.document.id), { status: 409 });

  const first = await enqueue(a);
  await eventually(async () => late, Boolean);
  const second = await enqueue(b);
  await eventually(() => lookup(b.owner, second), (task) => task.errorCode === "provider_busy");
  assert.equal(sent, 1);
  // Simulate a reclaimed lease while a provider response is still in flight.
  await db().query("UPDATE task_run SET lease_until=now()-interval '1 second',attempt=3 WHERE id=$1", [first.id]);
  late?.end(fixtureResult);
  await eventually(() => lookup(a.owner, first), (task) => task.status === "failed");
  await eventually(() => lookup(b.owner, second), (task) => task.status === "completed");
  assert.deepEqual(await taskStatus(c.owner, [second.id]), []);
  assert.equal((await db().query("SELECT 1 FROM artifact WHERE task_id=$1", [first.id])).rowCount, 0);
  assert.equal((await db().query("SELECT 1 FROM artifact WHERE task_id=$1", [second.id])).rowCount, 1);
  const over = await enqueue(c);
  assert.equal((await eventually(() => lookup(c.owner, over), (task) => task.status === "failed")).errorCode, "provider_global_limit");
  assert.equal(sent, 2);
  const { rows: [budget] } = await db().query("SELECT requests,tokens FROM provider_budget");
  assert.equal(budget.requests, 2);
  assert.ok(Number(budget.tokens) >= 2 * 4096);
  assert.equal((await db().query("SELECT 1 FROM usage_ledger WHERE task_id=$1 AND input_tokens IS NULL AND output_tokens IS NULL", [second.id])).rowCount, 1);
  await db().query("UPDATE provider_budget SET requests=5,tokens=0");
  const overRequests = await enqueue(c);
  assert.equal((await eventually(() => lookup(c.owner, overRequests), (task) => task.status === "failed")).errorCode, "provider_global_limit");
  assert.equal(sent, 2);

  const resume = await runTask("tailor_resume", a.profile, a.job, { mode: "demo", language: "vi" });
  assert.ok("bullets" in resume);
  const artifact = randomUUID();
  await db().query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf)
    VALUES($1,$2,$3,$4,$5,'resume','live',$6,$7)`, [a.owner, artifact, a.job.id, first.id, a.profile.version, resume, Buffer.from("%PDF-fixture")]);
  await db().query("UPDATE daily_usage SET attempts=20 WHERE owner_id=$1", [a.owner]);
  const manual = await mutate(a.owner, { action: "save_resume", artifactId: artifact, bullets: resume.bullets });
  assert.ok(manual && "task" in manual && manual.task);
  const manualTask = manual.task;
  await eventually(() => lookup(a.owner, manualTask), (task) => task.status === "completed");
  assert.equal((await db().query("SELECT attempts FROM daily_usage WHERE owner_id=$1", [a.owner])).rows[0].attempts, 20);
  assert.equal((await db().query("SELECT 1 FROM usage_ledger WHERE task_id=$1", [manualTask.id])).rowCount, 0);
  await assert.rejects(enqueue(a), { status: 429 });

  await db().query(`INSERT INTO profile_version(owner_id,version,id,data)
    SELECT $1,version,gen_random_uuid(),jsonb_set($2::jsonb,'{version}',to_jsonb(version)) FROM generate_series(2,500) version`, [c.owner, c.profile]);
  await assert.rejects(mutate(c.owner, { action: "save_profile", profile: { ...c.profile, version: 500, displayName: "Another version" } }), { status: 429 });
  assert.equal((await db().query("SELECT count(*)::int AS count FROM profile_version WHERE owner_id=$1", [c.owner])).rows[0].count, 500);

  await db().query(`INSERT INTO application_event(owner_id,id,job_id,new_status,note)
    SELECT $1,gen_random_uuid(),$2,'Saved','Fixture' FROM generate_series(1,2499)`, [b.owner, b.job.id]);
  await assert.rejects(mutate(b.owner, { action: "update_job", id: b.job.id, version: b.job.version, status: "Saved",
    notes: "Another event", confirmedApplied: false }), { status: 429 });
  assert.equal((await db().query("SELECT count(*)::int AS count FROM application_event WHERE owner_id=$1", [b.owner])).rows[0].count, 2500);

  await db().query(`WITH tasks AS (
      INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
      SELECT $1,gen_random_uuid(),$2,$3,'tailor_resume','storage:'||n,'{}','fixture','completed' FROM generate_series(1,498) n RETURNING id
    ) INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf)
    SELECT $1,gen_random_uuid(),$2,id,$3,'resume','live',$4,$5 FROM tasks`, [a.owner, a.job.id, a.profile.version, resume, Buffer.from("%PDF-fixture")]);
  await assert.rejects(mutate(a.owner, { action: "save_resume", artifactId: artifact, idempotencyKey: randomUUID(), bullets: resume.bullets }), { status: 429 });
  assert.equal((await db().query("SELECT count(*)::int AS count FROM artifact WHERE owner_id=$1", [a.owner])).rows[0].count, 500);

  console.log("Worker fixtures passed: provider budgets, lease fencing, queue wait, extraction retry and paging, quota-free PDF, and retained history under storage limits.");
} finally {
  late?.end();
  const exit = workers.map((worker) => {
    if (worker.exitCode !== null || worker.signalCode !== null) return;
    const exited = once(worker, "exit");
    worker.kill("SIGTERM");
    return exited;
  });
  http.closeAllConnections();
  http.close();
  await Promise.all(exit);
  await db().query('DELETE FROM "user" WHERE id=ANY($1::text[])', [owners]);
  await db().end();
}
