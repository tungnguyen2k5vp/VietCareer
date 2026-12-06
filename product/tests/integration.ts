import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { Artifact, Claim, Job, Profile, SourceDocument, Task, Workspace } from "../src/lib/contracts";
import { db, transaction } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

const origin = new URL(process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100").origin;
const accounts: { cookie: string; owner: string }[] = [];

async function api(path: string, cookie?: string, body?: Record<string, unknown> | FormData, otherOrigin = origin) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (body) headers.set("Origin", otherOrigin);
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  return fetch(`${origin}${path}`, { headers, method: body ? "POST" : "GET", body: body instanceof FormData ? body : body && JSON.stringify(body) });
}

async function json<T>(response: Response, status = 200): Promise<T> {
  const body = await response.json();
  assert.equal(response.status, status, `Expected HTTP ${status}, got ${response.status}: ${JSON.stringify(body.error ?? "")}`);
  return body as T;
}

async function signup(demo = false) {
  const response = await (demo ? api("/api/demo", undefined, {}) :
    api("/api/auth/sign-up/email", undefined, { name: "Ứng viên kiểm thử", email: `${randomUUID()}@example.com`, password: randomUUID() }));
  const body = await json<{ user: { id: string; emailVerified: boolean } }>(response);
  assert.equal(body.user.emailVerified, false);
  const cookie = response.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
  assert.ok(cookie);
  const account = { cookie, owner: body.user.id };
  accounts.push(account);
  return account;
}

const act = (cookie: string, action: string, data: Record<string, unknown> = {}) => api("/api/data", cookie, { action, ...data });
const workspace = async (cookie: string) => json<Workspace>(await api("/api/workspace", cookie));
const taskInput = (jobId: string, profileVersion: number, kind: string, idempotencyKey = randomUUID()) =>
  ({ jobId, profileVersion, kind, language: "vi", idempotencyKey });

async function completion(cookie: string, id: string) {
  const expires = Date.now() + 90_000;
  while (Date.now() < expires) {
    const data = await workspace(cookie);
    const task = data.tasks.find((item) => item.id === id);
    if (task?.status === "failed") assert.fail(task.error);
    if (task?.status === "completed") {
      assert.ok(task.resultId, "Completed task must have an artifact");
      return json<Artifact>(await api(`/api/artifacts/${task.resultId}`, cookie));
    }
    await wait(500);
  }
  assert.fail("Worker did not complete task in 90 seconds");
}

const sample = {
  displayName: "Ứng viên Hà Nội", email: "", phone: "", location: "Hà Nội", headline: "", targetRole: "Frontend Engineer",
  workPreference: "Remote", salaryExpectation: "", links: "",
};

async function completedSource(cookie: string, id: string) {
  const expires = Date.now() + 25_000;
  while (Date.now() < expires) {
    const source = await json<{ document: SourceDocument; claims: Claim[] }>(await api(`/api/source-proposals/${id}`, cookie));
    if (source.document.parseStatus === "completed" || source.document.parseStatus === "failed") return source;
    await wait(500);
  }
  assert.fail("Document processing did not reach a terminal state");
}

try {
  await requireTestDatabase();
  assert.equal((await api("/api/workspace")).status, 401);
  const [a, b, c] = await Promise.all([signup(true), signup(true), signup()]);
  assert.equal((await api("/api/data", a.cookie, { action: "demo" }, "https://example.invalid")).status, 403);
  const [first, second] = await Promise.all([workspace(a.cookie), workspace(b.cookie)]);
  assert.equal(first.mode, "demo");
  assert.equal(first.jobs.length, 5);
  assert.equal(second.jobs.length, 5);
  assert.ok(first.profile && second.profile);
  assert.notEqual(first.profile.id, second.profile.id);
  const work = first.jobs.find(({ status }) => status === "Preparing")!;
  const peer = second.jobs.find(({ status }) => status === "Preparing")!;
  assert.equal((await act(a.cookie, "probe_source", { sourceId: "greenhouse-stripe", jobId: "7292520" })).status, 422);
  assert.equal((await act(c.cookie, "probe_source", { sourceId: "greenhouse-stripe", jobId: "1234" })).status, 400);
  const liveJob = await json<{ job: Job }>(await act(c.cookie, "save_job", { title: "Kiểm thử", company: "Tổng hợp", description: "Sử dụng TypeScript.", locationRaw: "Hà Nội" }));
  if (process.env.VIETCARE_TEST_LIVE_SOURCE === "1") {
    const probe = await json<{ source: { health: string }; listings: { id: string; url: string; title: string; company: string; description?: string }[] }>(await act(c.cookie, "probe_source", { sourceId: "greenhouse-stripe", jobId: "7292520" }));
    assert.equal(probe.source.health, "healthy");
    const listing = probe.listings.find(({ id, description }) => id === "7292520" && description);
    assert.ok(listing);
    const changed = await json<{ job: Job & { provenance?: unknown } }>(await act(c.cookie, "save_job", { ...listing, description: "Private pasted text." }));
    assert.equal(changed.job.provenance, undefined);
    await json(await act(c.cookie, "delete_job", { id: changed.job.id }));
    const saved = await json<{ job: Job & { provenance?: { sourceId: string; sourceJobId: string } } }>(await act(c.cookie, "save_job", listing));
    assert.equal(saved.job.provenance?.sourceId, "greenhouse-stripe");
    assert.equal(saved.job.provenance?.sourceJobId, listing.id);
    console.log("Live source passed: public Greenhouse Stripe listing 7292520.");
  }
  const version = first.profile.version;
  assert.equal((await act(b.cookie, "update_job", { id: work.id, version: work.version, status: "Applied", confirmedApplied: true })).status, 404);
  assert.equal((await act(b.cookie, "enqueue", taskInput(work.id, version, "tailor_resume"))).status, 404);
  assert.equal((await act(a.cookie, "update_job", { id: work.id, version: work.version, status: "Applied" })).status, 422);
  const updated = await json<{ job: Job }>(await act(a.cookie, "update_job", { id: work.id, version: work.version, status: "Applied", confirmedApplied: true }));
  assert.equal(updated.job.version, work.version + 1);
  assert.ok(updated.job.submittedAt);
  assert.equal((await act(a.cookie, "update_job", { id: work.id, version: work.version, status: "Archived" })).status, 409);

  const sameJob = { title: "UI thử nghiệm", company: "Công ty tổng hợp", description: "Phát triển giao diện Vue.", locationRaw: "Hà Nội" };
  const original = await json<{ job: Job }>(await act(a.cookie, "save_job", { ...sameJob, url: "https://example.com/job?id=1&utm_campaign=test" }));
  const repeated = await json<{ job: Job; duplicate: boolean }>(await act(a.cookie, "save_job", { ...sameJob, url: "https://example.com/job?id=1" }));
  const distinct = await json<{ job: Job }>(await act(a.cookie, "save_job", { ...sameJob, url: "https://example.com/job?id=2" }));
  assert.equal(repeated.job.id, original.job.id);
  assert.equal(repeated.duplicate, true);
  assert.notEqual(distinct.job.id, original.job.id);

  const request = taskInput(work.id, version, "tailor_resume");
  const [x, y, z] = await Promise.all([
    act(a.cookie, "enqueue", request).then((res) => json<{ task: Task }>(res)),
    act(a.cookie, "enqueue", request).then((res) => json<{ task: Task }>(res)),
    act(b.cookie, "enqueue", taskInput(peer.id, second.profile.version, "tailor_resume")).then((res) => json<{ task: Task }>(res)),
  ]);
  assert.equal(x.task.id, y.task.id);
  assert.notEqual(x.task.id, z.task.id);
  const newProfile = { ...first.profile, headline: "Tiêu đề mới", claims: first.profile.claims };
  const newVersion = await json<{ profile: Profile }>(await act(a.cookie, "save_profile", { profile: newProfile }));
  const sameVersion = await json<{ profile: Profile }>(await act(a.cookie, "save_profile", { profile: newProfile }));
  assert.equal(newVersion.profile.version, version + 1);
  assert.equal(sameVersion.profile.version, version + 1);
  const oldVersion = await json<Profile>(await api(`/api/profiles/${version}`, a.cookie));
  assert.equal(oldVersion.headline, first.profile.headline);
  assert.equal((await api(`/api/profiles/${version + 1}`, b.cookie)).status, 404);

  const [resume, otherResume] = await Promise.all([completion(a.cookie, x.task.id), completion(b.cookie, z.task.id)]);
  assert.equal(resume.profileVersion, version);
  assert.notEqual(resume.id, otherResume.id);
  assert.equal(resume.fileReady, true);
  assert.equal((await api(`/api/files/${resume.id}`, a.cookie)).status, 404);
  assert.equal((await act(b.cookie, "export_resume", { artifactId: resume.id, confirmed: true })).status, 404);
  const { downloadUrl } = await json<{ downloadUrl: string }>(await act(a.cookie, "export_resume", { artifactId: resume.id, confirmed: true }));
  const file = await api(downloadUrl, a.cookie);
  assert.equal(file.status, 200);
  const resumePdf = await file.arrayBuffer();
  assert.equal(Buffer.from(resumePdf).subarray(0, 5).toString(), "%PDF-");
  assert.equal((await api(downloadUrl, b.cookie)).status, 404);
  const advanced = await json<{ job: Job }>(await act(a.cookie, "update_job", { id: work.id, version: updated.job.version, status: "Interview", artifactId: resume.id }));
  assert.equal(advanced.job.submittedAt, updated.job.submittedAt);
  const tracked = await json<Job>(await api(`/api/jobs/${work.id}`, a.cookie));
  assert.equal(tracked?.events.find(({ to }) => to === "Interview")?.artifactId, resume.id);

  const restartedTaskId = randomUUID();
  await transaction(async (client) => {
    await client.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [b.owner]);
    const { rows: [expired] } = await client.query<{ input_hash: string }>(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,
      status,attempt,lease_token,lease_until,execution_deadline) SELECT owner_id,$3,job_id,profile_version,'evaluate_fit',$3::uuid::text,input,input_hash,
      'running',1,$4,now()-interval '1 second',now()+interval '30 seconds' FROM task_run WHERE owner_id=$1 AND id=$2 RETURNING input_hash`,
    [b.owner, z.task.id, restartedTaskId, randomUUID()]);
    await client.query(`INSERT INTO usage_ledger(owner_id,task_id,attempt,provider,model,input_hash) VALUES($1,$2,1,'demo','fixture',$3)`,
      [b.owner, restartedTaskId, expired.input_hash]);
  });
  await completion(b.cookie, restartedTaskId);
  assert.equal((await workspace(b.cookie)).tasks.find(({ id }) => id === restartedTaskId)?.attempt, 2);
  const { rows: attemptLogs } = await db().query<{ outcome: string }>("SELECT outcome FROM usage_ledger WHERE owner_id=$1 AND task_id=$2 ORDER BY attempt", [b.owner, restartedTaskId]);
  assert.deepEqual(attemptLogs.map(({ outcome }) => outcome), ["lease_expired"]);
  assert.deepEqual(await json(await api(`/api/tasks?ids=${restartedTaskId}`, a.cookie)), { tasks: [] });

  const cancelledTaskId = randomUUID();
  await transaction(async (client) => {
    await client.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [b.owner]);
    const { rows: [running] } = await client.query<{ input_hash: string }>(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,
      status,attempt,lease_token,lease_until) SELECT owner_id,$3,job_id,profile_version,'evaluate_fit',$3::uuid::text,input,input_hash,
      'running',1,$4,now()+interval '20 seconds' FROM task_run WHERE owner_id=$1 AND id=$2 RETURNING input_hash`,
    [b.owner, z.task.id, cancelledTaskId, randomUUID()]);
    await client.query(`INSERT INTO usage_ledger(owner_id,task_id,attempt,provider,model,input_hash) VALUES($1,$2,1,'demo','fixture',$3)`,
      [b.owner, cancelledTaskId, running.input_hash]);
  });
  assert.equal((await json<{ task: Task }>(await act(b.cookie, "cancel_task", { id: cancelledTaskId }))).task.status, "cancelled");
  const { rows: [cancelledLog] } = await db().query<{ outcome: string }>("SELECT outcome FROM usage_ledger WHERE owner_id=$1 AND task_id=$2", [b.owner, cancelledTaskId]);
  assert.equal(cancelledLog.outcome, "cancelled");

  assert.ok("bullets" in resume.data);
  const bullets = resume.data.bullets;
  assert.equal((await act(a.cookie, "save_resume", { artifactId: resume.id, bullets: [{ ...bullets[0], text: "Dẫn dắt nhóm 100 người." }] })).status, 422);
  const edited = await json<{ task: Task }>(await act(a.cookie, "save_resume", { artifactId: resume.id, bullets: bullets.slice().reverse() }));
  const editArtifact = await completion(a.cookie, edited.task.id);
  assert.notEqual(editArtifact.id, resume.id);
  assert.equal(editArtifact.profileVersion, resume.profileVersion);
  assert.ok("bullets" in editArtifact.data);
  assert.equal(editArtifact.data.bullets[0].text, bullets.at(-1)!.text);

  const underlyingTask = await json<{ task: Task }>(await act(a.cookie, "enqueue", taskInput(work.id, version, "tailor_resume")));
  for (let attempt = 0; attempt < 50; attempt++) {
    const { rows: [row] } = await db().query<{ status: string }>("SELECT status FROM task_run WHERE owner_id=$1 AND id=$2", [a.owner, underlyingTask.task.id]);
    if (row.status !== "queued") break;
    await wait(50);
  }
  await json(await act(a.cookie, "delete_job", { id: work.id }));
  await wait(500);
  assert.equal((await api(downloadUrl, a.cookie)).status, 404);
  assert.ok(!(await workspace(a.cookie)).tasks.some((item) => item.id === underlyingTask.task.id));
  const { rowCount: orphan } = await db().query("SELECT 1 FROM artifact WHERE owner_id=$1 AND job_id=$2", [a.owner, work.id]);
  assert.equal(orphan, 0);

  const form = new FormData();
  form.set("file", new Blob(["Tham gia phát triển ứng dụng với TypeScript và React.\nTốt nghiệp Đại học Mẫu."], { type: "text/plain" }), "hồ-sơ.txt");
  const queued = await json<{ document: SourceDocument; task: Task; claims: Claim[] }>(await api("/api/upload", c.cookie, form), 201);
  assert.equal(queued.document.parseStatus, "queued");
  assert.equal(queued.task.kind, "extract_profile");
  assert.deepEqual(queued.claims, []);
  assert.equal((await api(`/api/source-proposals/${queued.document.id}`, a.cookie)).status, 404);
  const uploaded = await completedSource(c.cookie, queued.document.id);
  assert.equal(uploaded.document.parseStatus, "completed");
  assert.ok(uploaded.claims.length > 0);
  assert.ok(uploaded.claims.every((claim) => !claim.confirmed && claim.sourceId === uploaded.document.id));
  assert.equal((await workspace(c.cookie)).profile, null);
  assert.equal((await api(`/api/sources/${uploaded.document.id}`, a.cookie)).status, 404);
  assert.equal((await api(`/api/sources/${uploaded.document.id}`, c.cookie)).status, 200);
  assert.equal((await api("/api/demo", c.cookie, {})).status, 409);
  const reviewed = await json<{ profile: Profile }>(await act(c.cookie, "save_profile", { profile: { ...sample, claims: uploaded.claims.map((claim, index) => ({ ...claim, text: index === 0 ? "Tôi đã dùng TypeScript và React." : claim.text, confirmed: true })) } }));
  assert.equal(reviewed.profile.claims[0].source, "user_stated");
  assert.equal(reviewed.profile.claims[0].sourceId, uploaded.document.id);
  assert.equal(reviewed.profile.claims[0].quote, uploaded.claims[0].quote);
  if (!(await workspace(c.cookie)).ai.ready) {
    assert.equal((await act(c.cookie, "enqueue", taskInput(liveJob.job.id, reviewed.profile.version, "evaluate_fit"))).status, 503);
    assert.ok(!(await workspace(c.cookie)).tasks.some(({ kind }) => kind === "evaluate_fit"));
  } else {
    const evaluation = await json<{ task: Task }>(await act(c.cookie, "enqueue", taskInput(liveJob.job.id, reviewed.profile.version, "evaluate_fit")));
    const evaluated = await completion(c.cookie, evaluation.task.id);
    assert.equal(evaluated.mode, "live");
    assert.ok("requirements" in evaluated.data && evaluated.data.requirements.some(({ quote }) => quote === "Sử dụng TypeScript."));
    assert.equal((await api(`/api/artifacts/${evaluated.id}`, a.cookie)).status, 404);
    assert.equal((await api(`/api/jobs/${liveJob.job.id}/artifacts`, a.cookie)).status, 404);
  }
  const deleted = await json<{ deleted: boolean }>(await act(c.cookie, "delete_document", { id: uploaded.document.id, deleteClaims: false }));
  assert.equal(deleted.deleted, true);
  assert.equal((await api(`/api/profiles/${reviewed.profile.version}`, c.cookie)).status, 404);
  assert.equal((await api(`/api/sources/${uploaded.document.id}`, c.cookie)).status, 404);
  assert.equal((await api(`/api/source-proposals/${uploaded.document.id}`, c.cookie)).status, 404);
  assert.ok(!(await workspace(c.cookie)).tasks.some(({ id }) => id === queued.task.id));
  const broken = new FormData();
  broken.set("file", new Blob(["%PDF-1.4\nInvalid body\n%%EOF"], { type: "application/pdf" }), "broken.pdf");
  const invalidPdf = await json<{ document: SourceDocument }>(await api("/api/upload", c.cookie, broken), 201);
  const failed = await completedSource(c.cookie, invalidPdf.document.id);
  assert.equal(failed.document.parseStatus, "failed");
  assert.match(failed.document.error ?? "", /PDF/);
  assert.deepEqual(failed.claims, []);
  const pdfForm = new FormData();
  pdfForm.set("file", new Blob([resumePdf], { type: "application/pdf" }), "demo-fixture.pdf");
  const pdfQueued = await json<{ document: SourceDocument }>(await api("/api/upload", c.cookie, pdfForm), 201);
  const parsedPdf = await completedSource(c.cookie, pdfQueued.document.id);
  assert.equal(parsedPdf.document.parseStatus, "completed", parsedPdf.document.error);
  assert.ok(parsedPdf.claims.some(({ text }) => text.includes("Nguyễn Minh Anh")));
  const after = await workspace(c.cookie);
  assert.ok(after.profile?.claims.every((claim) => !claim.sourceId && !claim.quote));
  assert.equal(after.profile?.claims.length, uploaded.claims.length);
  const { artifacts } = await json<{ artifacts: Artifact[] }>(await api("/api/export", b.cookie));
  assert.ok(artifacts.some(({ id }) => id === otherResume.id));
  assert.ok(!artifacts.some(({ id }) => id === resume.id));
  await db().query(`INSERT INTO daily_usage(owner_id,day,attempts) VALUES($1,(now() AT TIME ZONE 'UTC')::date,20)
    ON CONFLICT(owner_id,day) DO UPDATE SET attempts=20`, [b.owner]);
  const demoWithProviderExhausted = await json<{ task: Task }>(
    await act(b.cookie, "enqueue", taskInput(peer.id, second.profile.version, "evaluate_fit")));
  assert.equal((await completion(b.cookie, demoWithProviderExhausted.task.id)).mode, "demo");
  await db().query(`UPDATE demo_daily_usage SET attempts=20 WHERE owner_id=$1`, [b.owner]);
  assert.equal((await workspace(b.cookie)).usage.attempts, 20);
  assert.equal((await act(b.cookie, "enqueue", taskInput(peer.id, second.profile.version, "evaluate_fit"))).status, 429);
  if (after.ai.ready && after.profile) {
    await db().query(`INSERT INTO daily_usage(owner_id,day,attempts) VALUES($1,(now() AT TIME ZONE 'UTC')::date,20)
      ON CONFLICT(owner_id,day) DO UPDATE SET attempts=20`, [c.owner]);
    assert.equal((await act(c.cookie, "enqueue", taskInput(liveJob.job.id, after.profile.version, "evaluate_fit"))).status, 429);
  }
  console.log("Integration passed: sessions, CSRF, demo isolation, immutable versions, idempotency, mutable tracker, PDF and source ownership, and deletion.");
} finally {
  for (const account of accounts) {
    await json(await act(account.cookie, "delete_account", { confirmed: true }));
    assert.equal((await api("/api/workspace", account.cookie)).status, 401);
    const { rowCount } = await db().query("SELECT 1 FROM account_deletion WHERE owner_id=$1", [account.owner]);
    assert.equal(rowCount, 1);
    const { rowCount: records } = await db().query("SELECT 1 FROM workspace_settings WHERE owner_id=$1", [account.owner]);
    assert.equal(records, 0);
  }
  await db().end();
}
