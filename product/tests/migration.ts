import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { db, transaction } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
const legacy = (await readdir("migrations")).filter((name) => /^00[1-7]_/.test(name)).sort();
const owner = randomUUID();
const doc = randomUUID();
const task = randomUUID();
const lease = randomUUID();
const raw = "Dữ liệu lịch sử tổng hợp.";
try {
  const { rows: [check] } = await db().query("SELECT to_regclass('public.product_migration') AS migration, to_regclass('public.workspace_settings') AS settings");
  assert.equal(check.migration, null, "The fixture database must start empty");
  assert.equal(check.settings, null);
  await transaction(async (client) => {
    await client.query("CREATE TABLE product_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const name of legacy) {
      await client.query(await readFile(`migrations/${name}`, "utf8"));
      await client.query("INSERT INTO product_migration(name) VALUES($1)", [name]);
    }
    await client.query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,'Fixture',$2,now(),now())`,
      [owner, `${owner}@example.invalid`]);
    await client.query("INSERT INTO workspace_settings(owner_id,profile_sequence) VALUES($1,1)", [owner]);
    await client.query("INSERT INTO profile_version(owner_id,version,id,data) VALUES($1,1,$2,$3)", [owner, randomUUID(), { claims: [], legacy: raw }]);
    await client.query(`INSERT INTO source_document(owner_id,id,name,content_type,content,extracted_text)
      VALUES($1,$2,'fixture.txt','text/plain',$3,$4)`, [owner, doc, Buffer.from(raw), raw]);
    await client.query(`INSERT INTO task_run(owner_id,id,document_id,kind,idempotency_key,input,input_hash,status,attempt,lease_token,lease_until)
      VALUES($1,$2,$3,'extract_profile','legacy','{}','fixture','running',1,$4,now()+interval '10 seconds')`, [owner, task, doc, lease]);
  });
  execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], { stdio: "inherit" });
  const { rows: [preserved] } = await db().query(`SELECT t.status,t.attempt,t.lease_token,t.execution_deadline=t.deadline AS deadline_preserved,
    d.content,d.extracted_text,p.data FROM task_run t JOIN source_document d ON d.owner_id=t.owner_id AND d.id=t.document_id
    JOIN profile_version p ON p.owner_id=t.owner_id WHERE t.owner_id=$1 AND t.id=$2`, [owner, task]);
  assert.deepEqual(preserved, { status: "running", attempt: 1, lease_token: lease, deadline_preserved: true,
    content: Buffer.from(raw), extracted_text: raw, data: { claims: [], legacy: raw } });
  execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], { stdio: "inherit" });
  const { rows } = await db().query<{ name: string }>("SELECT name FROM product_migration ORDER BY name");
  assert.deepEqual(rows.map(({ name }) => name), (await readdir("migrations")).filter((name) => /^\d+_.+\.sql$/.test(name)).sort());
  console.log("Legacy upgrade passed: preserved source bytes, profile snapshot and running task lease; second migration was idempotent.");
} finally {
  await db().end();
}
