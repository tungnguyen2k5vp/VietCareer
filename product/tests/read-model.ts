import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { arch, cpus, platform, totalmem } from "node:os";
import { db } from "../src/lib/db";
import { listArtifacts, listJobEvents, listJobs, listProfiles, taskStatus, workspace } from "../src/lib/store";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
const owner = randomUUID();
const user = { id: owner, name: "Polling fixture", email: "polling@example.invalid" };
const rounds = 50;
const measure = async (read: () => Promise<unknown>) => {
  const durations: number[] = [];
  let bytes = 0;
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    bytes = Buffer.byteLength(JSON.stringify(await read()));
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  return { bytes, p50Ms: Number(durations[Math.floor(rounds * 0.5)].toFixed(2)),
    p95Ms: Number(durations[Math.floor(rounds * 0.95)].toFixed(2)) };
};

try {
  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,$2,$3,now(),now())`, [owner, user.name, user.email]);
  await db().query("INSERT INTO workspace_settings(owner_id,mode,profile_sequence) VALUES($1,'demo',500)", [owner]);
  await db().query(`INSERT INTO profile_version(owner_id,version,id,data)
    SELECT $1,n,gen_random_uuid(),jsonb_build_object('version',n,'claims',jsonb_build_array(jsonb_build_object('text',repeat('A',2000))))
    FROM generate_series(1,500) n`, [owner]);
  await db().query(`INSERT INTO saved_job(owner_id,id,mode,content_hash,snapshot)
    SELECT $1,gen_random_uuid(),'demo','fixture-'||n,jsonb_build_object('title','Fixture '||n,'company','Fixture',
      'description',repeat('A',35000),'salaryRaw','') FROM generate_series(1,200) n`, [owner]);
  const { rows: tasks } = await db().query<{ id: string; job_id: string }>(`WITH inserted AS (
      INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
      SELECT $1,gen_random_uuid(),j.id,500,'evaluate_fit',j.id::text,'{}','fixture','completed' FROM saved_job j WHERE j.owner_id=$1 RETURNING id,job_id
    ), outputs AS (
      INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data)
      SELECT $1,gen_random_uuid(),job_id,id,500,'evaluation','demo',jsonb_build_object('summary',repeat('B',12000)) FROM inserted
    ) SELECT id,job_id FROM inserted`, [owner]);
  await db().query(`INSERT INTO application_event(owner_id,id,job_id,new_status,note)
    SELECT $1,gen_random_uuid(),job.id,'Saved','Fixture' FROM saved_job job CROSS JOIN generate_series(1,5)
    WHERE job.owner_id=$1`, [owner]);

  const ids = tasks.slice(0, 4).map(({ id }) => id);
  const opening = await workspace(user);
  assert.equal(opening.counts.jobs, 200);
  assert.equal(opening.profileVersions.length, 20);
  assert.equal(opening.jobs.length, 20);
  assert.ok(opening.jobs.every(({ description, artifacts }) => !description && !artifacts.length));
  const page = await listJobs(owner, 1, "");
  const nextPage = await listJobs(owner, 2, "");
  assert.equal(page.total, 200);
  assert.equal(nextPage.items.length, 20);
  assert.ok(nextPage.items.every(({ id }) => !page.items.some((first) => first.id === id)));
  assert.equal((await listProfiles(owner, 25)).items.at(-1)?.version, 1);
  assert.equal((await listArtifacts(owner, 10)).items.length, 20);
  assert.equal((await listJobEvents(owner, tasks[0].job_id, 1)).total, 5);

  const bulk = await measure(() => workspace(user));
  const status = await measure(async () => ({ tasks: await taskStatus(owner, ids) }));
  assert.ok(status.bytes < 2_000 && status.bytes < bulk.bytes / 10);
  console.log(JSON.stringify({ fixture: { jobs: 200, profiles: 500, artifacts: 200, events: 1_000, polledTasks: ids.length },
    rounds, machine: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, logicalCpu: cpus().length,
      memoryGiB: Number((totalmem() / 2 ** 30).toFixed(1)) }, workspace: bulk, status }));
} finally {
  await db().query('DELETE FROM "user" WHERE id=$1', [owner]);
  await db().end();
}
