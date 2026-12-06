import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, transaction } from "../src/lib/db";
import { deletionJournal, exportDeletions, replayDeletions } from "../src/lib/deletions";
import { mutate, profileVersion } from "../src/lib/store";
import { requireTestDatabase } from "./test-database";

const [retains, removes, deletedOwner, jobOwner] = Array.from({ length: 4 }, () => randomUUID());
const ownerIds = [retains, removes, deletedOwner, jobOwner];
const deletedAt = new Date().toISOString();
const journal = deletionJournal.parse({ version: 1, accounts: [{ ownerId: deletedOwner, deletedAt }], documents: [] });
const jobIds: { owner: string; job: string }[] = [];

await requireTestDatabase();
try {
  for (const owner of [retains, removes, deletedOwner]) {
    await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,'Fixture',$2,now(),now())`, [owner, `${owner}@example.invalid`]);
    const evidence = "Đã phối hợp cùng nhóm thiết kế giao diện.";
    const documentId = randomUUID();
    await db().query(`INSERT INTO source_document(owner_id,id,name,content_type,content,extracted_text) VALUES($1,$2,'fixture.txt','text/plain',$3,$4)`,
      [owner, documentId, Buffer.from(evidence), evidence]);
    const claims = [{ id: randomUUID(), kind: "experience", text: evidence, source: "document" as const, sourceId: documentId, quote: evidence }];
    const profile = await mutate(owner, { action: "save_profile", profile: { displayName: "Fixture", email: "", phone: "", location: "", headline: "", targetRole: "", workPreference: "", salaryExpectation: "", links: "", claims: claims.map((claim) => ({ ...claim, confirmed: true })) } });
    const job = await mutate(owner, { action: "save_job", title: "Fixture", company: "Fixture", description: "Fixture", url: "", locationRaw: "", workMode: "", salaryRaw: "" });
    assert.ok(profile && "profile" in profile);
    assert.ok(job && "job" in job);
    const task = randomUUID();
    await transaction(async (client) => {
      await client.query(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
        VALUES($1,$2,$3,$4,'tailor_resume',$2::uuid::text,'{}','fixture','completed')`, [owner, task, job.job.id, profile.profile.version]);
      await client.query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf,export_confirmed)
        VALUES($1,$2,$3,$4,$5,'resume','live','{}',$6,true)`, [owner, randomUUID(), job.job.id, task, profile.profile.version, Buffer.from("%PDF-fixture")]);
    });
    jobIds.push({ owner, job: job.job.id });
    if (owner !== deletedOwner) journal.documents.push({ ownerId: owner, documentId, deletedAt, deleteClaims: owner === removes });
  }

  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,'Fixture',$2,now(),now())`, [jobOwner, `${jobOwner}@example.invalid`]);
  const profile = await mutate(jobOwner, { action: "save_profile", profile: { displayName: "Fixture", email: "", phone: "", location: "", headline: "", targetRole: "", workPreference: "", salaryExpectation: "", links: "", claims: [] } });
  const controls = await Promise.all(["Deleted", "Control"].map((title) =>
    mutate(jobOwner, { action: "save_job", title, company: "Fixture", description: title, url: "", locationRaw: "", workMode: "", salaryRaw: "" })));
  assert.ok(profile && "profile" in profile);
  const [deletedJob, controlJob] = controls.map((item) => {
    assert.ok(item && "job" in item);
    return item.job.id;
  });
  const restoreTables = ["saved_job", "application_event", "task_run", "artifact"] as const;
  for (const job of [deletedJob, controlJob]) {
    const task = randomUUID();
    await db().query(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
      VALUES($1,$2,$3,$4,'tailor_resume',$2::uuid::text,'{}','fixture','completed')`, [jobOwner, task, job, profile.profile.version]);
    await db().query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf)
      VALUES($1,$2,$3,$4,$5,'resume','live','{}',$6)`, [jobOwner, randomUUID(), job, task, profile.profile.version, Buffer.from("%PDF-fixture")]);
  }
  const snapshot = await transaction(async (client) => {
    const rows: unknown[] = [];
    for (const table of restoreTables) {
      const key = table === "saved_job" ? "id" : "job_id";
      const result = await client.query(`SELECT json_agg(t) AS rows FROM ${table} t WHERE owner_id=$1 AND ${key}=$2`, [jobOwner, deletedJob]);
      rows.push(JSON.stringify(result.rows[0].rows ?? []));
    }
    return rows;
  });
  await mutate(jobOwner, { action: "delete_job", id: deletedJob });
  await assert.rejects(mutate(retains, { action: "delete_job", id: controlJob }), { status: 404 });
  const updated = await exportDeletions();
  journal.jobs.push(...updated.jobs.filter(({ ownerId }) => ownerId === jobOwner));
  assert.equal(journal.jobs.length, 1);
  await transaction(async (client) => {
    await client.query("DELETE FROM saved_job_deletion WHERE owner_id=$1", [jobOwner]);
    for (const [index, table] of restoreTables.entries()) {
      await client.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table},$1::json)`, [snapshot[index]]);
    }
  });

  await replayDeletions(journal);
  await replayDeletions(journal);
  for (const table of restoreTables) {
    const key = table === "saved_job" ? "id" : "job_id";
    assert.equal((await db().query(`SELECT 1 FROM ${table} WHERE owner_id=$1 AND ${key}=$2`, [jobOwner, deletedJob])).rowCount, 0);
    assert.equal((await db().query(`SELECT 1 FROM ${table} WHERE owner_id=$1 AND ${key}=$2`, [jobOwner, controlJob])).rowCount, 1);
  }
  assert.equal((await db().query(`SELECT 1 FROM "user" WHERE id=$1`, [deletedOwner])).rowCount, 0);
  const kept = await profileVersion(retains, 2);
  assert.equal(kept.claims.length, 1);
  assert.equal(kept.claims[0].sourceId, undefined);
  assert.equal(kept.claims[0].quote, undefined);
  assert.equal((await profileVersion(removes, 2)).claims.length, 0);
  for (const { owner, job } of jobIds) {
    assert.equal((await db().query("SELECT 1 FROM source_document WHERE owner_id=$1", [owner])).rowCount, 0);
    assert.equal((await db().query("SELECT 1 FROM profile_version WHERE owner_id=$1 AND version=1", [owner])).rowCount, 0);
    assert.equal((await db().query("SELECT 1 FROM task_run WHERE owner_id=$1 AND job_id=$2", [owner, job])).rowCount, 0);
    assert.equal((await db().query("SELECT 1 FROM artifact WHERE owner_id=$1 AND job_id=$2", [owner, job])).rowCount, 0);
  }
  const exported = await exportDeletions();
  assert.deepEqual(exported.accounts.find(({ ownerId }) => ownerId === deletedOwner), journal.accounts[0]);
  for (const deletion of journal.documents) assert.deepEqual(exported.documents.find(({ ownerId }) => ownerId === deletion.ownerId), deletion);
  console.log("Restore replay passed for deleted jobs, accounts, sources and derived tasks/PDFs. Kept the control job and explicit claim deletion choice.");
} finally {
  await db().query(`DELETE FROM "user" WHERE id=ANY($1::text[])`, [ownerIds]);
  await db().query("DELETE FROM account_deletion WHERE owner_id=ANY($1::text[])", [ownerIds]);
  await db().query("DELETE FROM document_deletion WHERE owner_id=ANY($1::text[])", [ownerIds]);
  await db().query("DELETE FROM saved_job_deletion WHERE owner_id=ANY($1::text[])", [ownerIds]);
  await db().end();
}
