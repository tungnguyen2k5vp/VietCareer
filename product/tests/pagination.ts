import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import { artifactDetail, jobDetail, listArtifacts, listJobArtifacts, listJobEvents, listJobs, listProfiles, taskStatus, workspace } from "../src/lib/store";
import { requireTestDatabase } from "./test-database";

const user = { id: randomUUID(), name: "Pagination fixture", email: `${randomUUID()}@example.invalid` };
const another = randomUUID();
const raw = "JD tổng hợp dài. ".repeat(400);
await requireTestDatabase();
try {
  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt")
    VALUES($1,$2,$3,now(),now()),($4,'Other fixture',$5,now(),now())`,
  [user.id, user.name, user.email, another, `${another}@example.invalid`]);
  await db().query(`INSERT INTO workspace_settings(owner_id,mode,profile_sequence) VALUES($1,'demo',40)`, [user.id]);
  await db().query(`INSERT INTO profile_version(owner_id,version,id,data)
    SELECT $1,n,gen_random_uuid(),jsonb_build_object('version',n,'claims','[]'::jsonb) FROM generate_series(1,40)n`, [user.id]);
  await db().query(`INSERT INTO saved_job(owner_id,id,mode,snapshot,content_hash)
    SELECT $1,gen_random_uuid(),'demo',jsonb_build_object('title','Fixture '||n,'company','Fixture','description',$2::text,
      'canonicalJd',jsonb_build_object('text',$2::text),'salaryRaw',''),n::text FROM generate_series(1,240)n`, [user.id, raw]);
  const first = await listJobs(user.id, 1, "");
  const primary = first.items[0];
  assert.ok(primary);
  await db().query(`INSERT INTO application_event(owner_id,id,job_id,new_status,note)
    SELECT $1,gen_random_uuid(),$2,'Saved',n::text FROM generate_series(1,44)n`, [user.id, primary.id]);
  await db().query(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
    SELECT $1,gen_random_uuid(),$2,40,'evaluate_fit',n::text,'{}',n::text,'completed' FROM generate_series(1,44)n`, [user.id, primary.id]);
  await db().query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data)
    SELECT owner_id,gen_random_uuid(),job_id,id,profile_version,'evaluation','demo',jsonb_build_object('privateFixture',$2::text)
    FROM task_run WHERE owner_id=$1`, [user.id, raw]);
  const started = performance.now();
  const data = await workspace(user);
  const elapsed = performance.now() - started;
  assert.equal(data.counts.jobs, 240);
  assert.equal(data.counts.statuses.Saved, 240);
  assert.equal(data.counts.profileVersions, 40);
  assert.equal(data.jobs.length, 20);
  assert.equal(data.profileVersions.length, 20);
  assert.ok(data.jobs.every((job) => !job.description && !job.canonicalJd && !job.artifacts.length && !job.events.length));
  const all = [first, ...await Promise.all(Array.from({ length: 11 }, (_, i) => listJobs(user.id, i + 2, "")))];
  assert.equal(new Set(all.flatMap(({ items }) => items.map(({ id }) => id))).size, 240);
  assert.equal((await listJobs(user.id, 1, "%")).total, 0);
  assert.equal((await listJobs(user.id, 1, "Fixture 1", "Saved")).total, 111);
  assert.equal((await listProfiles(user.id, 2)).items.at(-1)?.version, 1);
  const detail = await jobDetail(user.id, primary.id);
  assert.equal(detail.description, raw);
  assert.equal(detail.eventTotal, 44);
  assert.equal(detail.artifactTotal, 44);
  assert.equal(detail.events.length, 20);
  assert.equal(detail.artifacts.length, 1);
  assert.equal((await listJobEvents(user.id, primary.id, 3)).items.length, 4);
  const history = await listJobArtifacts(user.id, primary.id, 3, "evaluation");
  assert.equal(history.total, 44);
  assert.equal(history.items.length, 4);
  assert.ok(history.items.every((artifact) => !("data" in artifact)));
  const id = history.items[0].id;
  assert.equal((await artifactDetail(user.id, id)).id, id);
  assert.equal((await listArtifacts(user.id, 1, "evaluation")).items[0].job.id, primary.id);
  await assert.rejects(jobDetail(another, primary.id), { status: 404 });
  await assert.rejects(listJobEvents(another, primary.id, 1), { status: 404 });
  await assert.rejects(listJobArtifacts(another, primary.id, 1), { status: 404 });
  await assert.rejects(artifactDetail(another, id), { status: 404 });
  const status = await taskStatus(user.id, [data.tasks[0].id]);
  const pollBytes = Buffer.byteLength(JSON.stringify({ tasks: status }));
  const workspaceBytes = Buffer.byteLength(JSON.stringify(data));
  assert.ok(pollBytes < 1_024 && workspaceBytes < 32_768);
  console.log(`Pagination fixture passed: 240 jobs, 40 versions, 44 artifacts/events. Workspace ${workspaceBytes} B in ${elapsed.toFixed(1)} ms; one-task poll ${pollBytes} B.`);
} finally {
  await db().query(`DELETE FROM "user" WHERE id=ANY($1::text[])`, [[user.id, another]]);
  await db().end();
}
