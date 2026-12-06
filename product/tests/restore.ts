import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, transaction } from "../src/lib/db";
import { exportDeletions, replayDeletions, type DeletionJournal } from "../src/lib/deletions";
import { mutate, profileVersion } from "../src/lib/store";

const [retains, removes, deletedOwner] = Array.from({ length: 3 }, () => randomUUID());
const ownerIds = [retains, removes, deletedOwner];
const deletedAt = new Date().toISOString();
const journal: DeletionJournal = { version: 1, accounts: [{ ownerId: deletedOwner, deletedAt }], documents: [] };
const jobIds: { owner: string; job: string }[] = [];

try {
  for (const owner of ownerIds) {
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

  await replayDeletions(journal);
  await replayDeletions(journal);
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
  console.log("Restore replay passed: removes deleted accounts, original source bytes, old profile versions and derived tasks/PDFs. Preserves explicit claim deletion choice.");
} finally {
  await db().query(`DELETE FROM "user" WHERE id=ANY($1::text[])`, [ownerIds]);
  await db().query("DELETE FROM account_deletion WHERE owner_id=ANY($1::text[])", [ownerIds]);
  await db().end();
}
