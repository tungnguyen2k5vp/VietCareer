import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import type { ApplicationStatus, Artifact, ArtifactSummary, Claim, Job, JobProvenance, Mode, PageResult, Profile, Resume, Task, Workspace } from "./contracts";
import { db, transaction } from "./db";
import { demoJobs, demoProfile } from "./demo";
import { aiReadiness, sourceCandidates } from "./domain";
import { chatgptReadiness } from "./chatgpt";
import { ApiError } from "./http";
import { canonicalUrl, hash, jobHash, type JobInput, type Mutation, type ProfileInput } from "./inputs";
import { AI_PROMPT_VERSION, normalizeJd } from "./jd-normalization";
import { analyzeSalary, probeGreenhouseStripe, scanCareerViet, sourceStatus } from "./sources";
import { checkArtifactCapacity, checkQueueCapacity, checkTaskHistory, dailyLimit, maxAttempts, retryableExtraction, taskColumns, taskPolicy } from "./task-policy";

type Owner = Workspace["user"];
type Settings = { mode: Mode; profile_sequence: number };
type JobSnapshot = JobInput & { provenance?: JobProvenance };
type JobRow = { id: string; snapshot: JobSnapshot; content_hash: string; status: ApplicationStatus; notes: string; version: number; created_at: Date; updated_at: Date; submitted_at: Date | null; mode: Mode };
type ArtifactRow = { id: string; kind: Artifact["kind"]; job_id: string; profile_version: number; mode: Mode; data: Artifact["data"]; ready: boolean; created_at: Date };
type TaskRow = { id: string; kind: Task["kind"]; job_id: string | null; document_id: string | null; status: Task["status"]; attempt: number; error: string | null; error_code: string | null; result_id: string | null; created_at: Date };
type DocumentRow = { id: string; name: string; content_type: string; created_at: Date; status?: Task["status"]; error?: string | null; error_code?: string | null; attempt?: number };
type EventRow = { id: string; job_id: string; old_status: string | null; new_status: string; note: string; created_at: Date; artifact_id: string | null };
type ProfileSummaryRow = { id: string; version: number; created_at: Date };
const pageSize = 20;
const jobSummaryColumns = `id, snapshot - 'description' - 'canonicalJd' AS snapshot, content_hash,
  status, left(notes,240) AS notes, version, created_at, updated_at, submitted_at, mode`;
const artifactColumns = "id,kind,job_id,profile_version,mode,data,pdf IS NOT NULL AS ready,created_at";

const notFound = () => new ApiError(404, "Không tìm thấy dữ liệu này.");
const conflict = () => new ApiError(409, "Dữ liệu đã thay đổi. Hãy tải lại và thử lại.");
type Probe = Awaited<ReturnType<typeof scanCareerViet>> & { requestedJobId?: string };

export async function lockOwner(client: PoolClient, owner: string) {
  await client.query("INSERT INTO workspace_settings(owner_id) SELECT id FROM \"user\" WHERE id=$1 ON CONFLICT DO NOTHING", [owner]);
  const { rows } = await client.query<Settings>("SELECT mode, profile_sequence FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [owner]);
  if (!rows[0]) throw new ApiError(401, "Phiên đăng nhập đã kết thúc.");
  return rows[0];
}

export async function workspace(user: Owner): Promise<Workspace> {
  const result = await transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const owner = [user.id];
    const { rows: settings } = await client.query<Settings>("SELECT mode FROM workspace_settings WHERE owner_id=$1", owner);
    const { rows: [latest] } = await client.query<{ data: Profile }>("SELECT data FROM profile_version WHERE owner_id=$1 ORDER BY version DESC LIMIT 1", owner);
    const { rows: versions } = await client.query<ProfileSummaryRow>("SELECT id,version,created_at FROM profile_version WHERE owner_id=$1 ORDER BY version DESC LIMIT 20", owner);
    const { rows: jobs } = await client.query<JobRow>(`SELECT ${jobSummaryColumns} FROM saved_job WHERE owner_id=$1 ORDER BY updated_at DESC,id DESC LIMIT 20`, owner);
    const { rows: grouped } = await client.query<{ status: ApplicationStatus; count: number; submitted: number }>(
      "SELECT status,count(*)::integer AS count,count(submitted_at)::integer AS submitted FROM saved_job WHERE owner_id=$1 GROUP BY status", owner);
    const { rows: [totals] } = await client.query<Omit<Workspace["counts"], "jobs" | "statuses" | "submitted">>(`SELECT
      (SELECT count(*)::integer FROM profile_version WHERE owner_id=$1) AS "profileVersions",
      count(*) FILTER (WHERE kind='resume')::integer AS resumes,
      count(*) FILTER (WHERE kind='interview')::integer AS interviews FROM artifact WHERE owner_id=$1`, owner);
    const { rows: tasks } = await client.query<TaskRow>(`SELECT ${taskColumns} FROM task_run WHERE owner_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100`, owner);
    const { rows: documents } = await client.query<DocumentRow>(`SELECT d.id,d.name,d.content_type,d.created_at,t.status,t.error,t.error_code,t.attempt FROM source_document d
      LEFT JOIN task_run t ON t.owner_id=d.owner_id AND t.document_id=d.id WHERE d.owner_id=$1 ORDER BY d.created_at DESC`, owner);
    const mode = settings[0]?.mode ?? "live";
    const usageTable = mode === "demo" ? "demo_daily_usage" : "daily_usage";
    const { rows: [usage] } = await client.query<{ attempts: number }>(
      `SELECT attempts FROM ${usageTable} WHERE owner_id=$1 AND day=(now() AT TIME ZONE 'UTC')::date`, owner);
    return {
      mode,
      profile: latest?.data ?? null,
      profileVersions: versions.map(toProfileSummary),
      jobs: jobs.map((job) => toJob(job)),
      tasks: tasks.map(toTask),
      documents: documents.map(toDocument),
      usage: { attempts: usage?.attempts ?? 0, limit: dailyLimit, cost: null },
      counts: { ...totals, jobs: grouped.reduce((total, entry) => total + entry.count, 0),
        submitted: grouped.reduce((total, entry) => total + entry.submitted, 0),
        statuses: Object.fromEntries(grouped.map(({ status, count }) => [status, count])) },
    };
  });
  const ai = result.mode === "demo"
    ? { ready: true, provider: "demo", model: "fixture", message: "Đang dùng dữ liệu minh họa tổng hợp." }
    : await chatgptReadiness(user.id) ?? await aiReadiness();
  const sources = sourceStatus();
  if (result.mode === "live") {
    const { rows: probes } = await db().query<{ source_id: string; result: Probe }>("SELECT source_id,result FROM source_probe WHERE result IS NOT NULL");
    for (const probe of probes) {
      const source = sources.find((item) => item.id === probe.source_id && item.capability !== "disabled");
      if (source) Object.assign(source, { health: probe.result.health, checkedAt: probe.result.checkedAt, scope: probe.result.scope });
    }
  }
  return { user, ...result, ai, sources };
}

function toArtifact(item: ArtifactRow): Artifact {
  return { id: item.id, kind: item.kind, jobId: item.job_id, profileVersion: item.profile_version,
    mode: item.mode, data: item.data, fileReady: item.ready, createdAt: item.created_at.toISOString() };
}

function toEvent(event: EventRow): Job["events"][number] {
  return { id: event.id, from: event.old_status, to: event.new_status, note: event.note,
    createdAt: event.created_at.toISOString(), artifactId: event.artifact_id };
}

const toProfileSummary = (version: ProfileSummaryRow) => ({
  id: version.id, version: version.version, createdAt: version.created_at.toISOString(),
});

function toJob(row: JobRow, artifacts: ArtifactRow[] = [], events: EventRow[] = []): Job {
  const job = {
    ...row.snapshot, description: row.snapshot.description ?? "", id: row.id, contentHash: row.content_hash,
    salary: { ...analyzeSalary(row.snapshot.salaryRaw) }, liveness: "unknown" as const,
    status: row.status, notes: row.notes, version: row.version,
    createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(), submittedAt: row.submitted_at?.toISOString() ?? null,
    artifacts: artifacts.map(toArtifact),
    events: events.map(toEvent),
  };
  return job satisfies Job;
}

async function readPage<Row extends QueryResultRow, Item>(page: number, select: string, from: string,
  order: string, values: unknown[], map: (row: Row) => Item, jobId?: string): Promise<PageResult<Item>> {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    if (jobId && !(await client.query("SELECT 1 FROM saved_job WHERE owner_id=$1 AND id=$2", [values[0], jobId])).rowCount) throw notFound();
    const { rows: [{ total }] } = await client.query<{ total: number }>(`SELECT count(*)::integer AS total FROM ${from}`, values);
    const { rows } = await client.query<Row>(`SELECT ${select} FROM ${from} ORDER BY ${order}
      LIMIT 20 OFFSET $${values.length + 1}`, [...values, (page - 1) * pageSize]);
    return { page, pageSize, total, items: rows.map(map) };
  });
}

async function readJob(client: PoolClient, owner: string, jobId: string) {
  const { rows: [job] } = await client.query<JobRow>("SELECT * FROM saved_job WHERE owner_id=$1 AND id=$2", [owner, jobId]);
  if (!job) throw notFound();
  return job;
}

export async function jobDetail(owner: string, jobId: string) {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const job = await readJob(client, owner, jobId);
    const { rows: artifacts } = await client.query<ArtifactRow>(`SELECT DISTINCT ON (kind) ${artifactColumns} FROM artifact
      WHERE owner_id=$1 AND job_id=$2 ORDER BY kind,created_at DESC,id DESC`, [owner, jobId]);
    const { rows: events } = await client.query<EventRow>(`SELECT id,job_id,old_status,new_status,note,created_at,artifact_id
      FROM application_event WHERE owner_id=$1 AND job_id=$2 ORDER BY created_at DESC,id DESC LIMIT 20`, [owner, jobId]);
    const { rows: [count] } = await client.query<{ artifactTotal: number; eventTotal: number }>(`SELECT
      (SELECT count(*)::integer FROM artifact WHERE owner_id=$1 AND job_id=$2) AS "artifactTotal",
      (SELECT count(*)::integer FROM application_event WHERE owner_id=$1 AND job_id=$2) AS "eventTotal"`, [owner, jobId]);
    return { ...toJob(job, artifacts, events), ...count };
  });
}

export function listJobs(owner: string, page: number, query: string, status?: ApplicationStatus) {
  const search = query.replace(/[\\%_]/g, "\\$&");
  return readPage(page, jobSummaryColumns, `saved_job WHERE owner_id=$1
    AND ($2='' OR snapshot->>'title' ILIKE '%' || $2 || '%' OR snapshot->>'company' ILIKE '%' || $2 || '%' OR snapshot->>'locationRaw' ILIKE '%' || $2 || '%')
    AND ($3::text IS NULL OR status=$3)`, "updated_at DESC,id DESC", [owner, search, status ?? null], (row: JobRow) => toJob(row));
}

export function listProfiles(owner: string, page: number) {
  return readPage(page, "id,version,created_at", "profile_version WHERE owner_id=$1", "version DESC", [owner], toProfileSummary);
}

export function listJobEvents(owner: string, jobId: string, page: number) {
  return readPage(page, "id,job_id,old_status,new_status,note,created_at,artifact_id",
    "application_event WHERE owner_id=$1 AND job_id=$2", "created_at DESC,id DESC", [owner, jobId], toEvent, jobId);
}

type ArtifactSummaryRow = Omit<ArtifactRow, "data"> & { language: Resume["language"] | null; export_confirmed: boolean; title: string; company: string };
const summaryColumns = `a.id,a.kind,a.job_id,a.profile_version,a.mode,a.data->>'language' AS language,
  a.pdf IS NOT NULL AS ready,a.created_at,a.export_confirmed`;
function toArtifactSummary(row: ArtifactSummaryRow): ArtifactSummary {
  return { id: row.id, kind: row.kind, jobId: row.job_id, profileVersion: row.profile_version,
    mode: row.mode, fileReady: row.ready, createdAt: row.created_at.toISOString(), language: row.language ?? undefined,
    exportConfirmed: row.export_confirmed };
}

export function listJobArtifacts(owner: string, jobId: string, page: number, kind?: Artifact["kind"]) {
  return readPage(page, summaryColumns, "artifact a WHERE a.owner_id=$1 AND a.job_id=$2 AND ($3::text IS NULL OR a.kind=$3)",
    "a.created_at DESC,a.id DESC", [owner, jobId, kind ?? null], toArtifactSummary, jobId);
}

export function listArtifacts(owner: string, page: number, kind?: Artifact["kind"]) {
  return readPage(page, `${summaryColumns},j.snapshot->>'title' AS title,j.snapshot->>'company' AS company`,
    `artifact a JOIN saved_job j ON j.owner_id=a.owner_id AND j.id=a.job_id
      WHERE a.owner_id=$1 AND ($2::text IS NULL OR a.kind=$2)`,
    "a.created_at DESC,a.id DESC", [owner, kind ?? null], (row: ArtifactSummaryRow) => ({
      job: { id: row.job_id, title: row.title, company: row.company }, artifact: toArtifactSummary(row),
    }));
}

export async function artifactDetail(owner: string, artifactId: string) {
  const { rows: [artifact] } = await db().query<ArtifactRow>(`SELECT ${artifactColumns} FROM artifact WHERE owner_id=$1 AND id=$2`,
    [owner, artifactId]);
  if (!artifact) throw notFound();
  return toArtifact(artifact);
}

function toTask(row: TaskRow): Task {
  const task = { id: row.id, kind: row.kind, jobId: row.job_id ?? "", documentId: row.document_id ?? undefined, status: row.status, attempt: row.attempt,
    error: row.error ?? undefined, errorCode: row.error_code ?? undefined, resultId: row.result_id ?? undefined, createdAt: row.created_at.toISOString() };
  return task;
}

function canRetryExtraction(doc: { status?: string; error_code?: string | null; attempt?: number }) {
  return (doc.attempt ?? maxAttempts) < maxAttempts && (doc.status === "cancelled" ||
    (doc.status === "failed" && (!doc.error_code || retryableExtraction.includes(doc.error_code))));
}

const toDocument = (doc: DocumentRow) => ({ id: doc.id, name: doc.name, contentType: doc.content_type,
  createdAt: doc.created_at.toISOString(), parseStatus: doc.status ?? "completed" as const, error: doc.error ?? undefined,
  canRetry: canRetryExtraction(doc) });

export async function taskStatus(owner: string, ids: string[]) {
  const { rows } = await db().query<TaskRow>(`SELECT ${taskColumns} FROM task_run WHERE owner_id=$1 AND id=ANY($2::uuid[])`, [owner, ids]);
  return rows.map(toTask);
}

async function audit(client: PoolClient, owner: string, action: string, id?: string) {
  await client.query("INSERT INTO audit_event(owner_id,action,resource_id) VALUES($1,$2,$3)", [owner, action, id ?? null]);
}

async function appendProfile(client: PoolClient, owner: string, input: ProfileInput): Promise<Profile> {
  const { rows: [counter] } = await client.query<{ profile_sequence: number }>(
    "UPDATE workspace_settings SET profile_sequence=profile_sequence+1 WHERE owner_id=$1 RETURNING profile_sequence", [owner]);
  const profile = { ...input, id: randomUUID(), version: counter.profile_sequence, createdAt: new Date().toISOString() };
  await client.query("INSERT INTO profile_version(owner_id,version,id,data,created_at) VALUES($1,$2,$3,$4,$5)",
    [owner, profile.version, profile.id, profile, profile.createdAt]);
  return profile;
}

async function saveProfile(client: PoolClient, owner: string, input: ProfileInput) {
  const { rows: [latest] } = await client.query<{ data: Profile }>(
    "SELECT data FROM profile_version WHERE owner_id=$1 ORDER BY version DESC LIMIT 1", [owner]);
  if (input.version !== undefined && input.version > 0 && input.version !== latest?.data.version && !latest) throw conflict();
  const docs = new Map<string, string>();
  const claims: Claim[] = [];
  for (const claim of input.claims) {
    if (claim.source === "user_stated" && !claim.sourceId) {
      claims.push({ id: claim.id, kind: claim.kind, text: claim.text, source: claim.source, confirmed: claim.confirmed });
      continue;
    }
    const prior = latest?.data.claims.find(({ id }) => id === claim.id);
    if (!claim.sourceId) {
      if (prior?.source !== "document" || prior.sourceId || claim.quote) throw notFound();
      claims.push(claim.text === prior.text ? claim : { ...claim, source: "user_stated" });
      continue;
    }
    if (!docs.has(claim.sourceId)) {
      const { rows: [doc] } = await client.query<{ extracted_text: string }>(
        "SELECT extracted_text FROM source_document WHERE owner_id=$1 AND id=$2", [owner, claim.sourceId]);
      if (!doc) throw notFound();
      docs.set(claim.sourceId, doc.extracted_text);
    }
    if (!claim.quote || !docs.get(claim.sourceId)?.includes(claim.quote)) throw new ApiError(422, "Không tìm thấy trích dẫn trong tài liệu nguồn.");
    claims.push(claim.text === claim.quote ? claim : { ...claim, source: "user_stated" });
  }
  const { version, ...data } = input;
  const next = { ...data, claims };
  if (latest) {
    const { id: _id, version: latestVersion, createdAt: _date, ...current } = latest.data;
    if (hash(next) === hash(current)) return { profile: latest.data };
    if (version !== undefined && version !== latestVersion) throw conflict();
  }
  const { rows: [history] } = await client.query<{ count: number; bytes: string }>(`SELECT count(*)::int AS count,
    coalesce(sum(octet_length(data::text)),0)::text AS bytes FROM profile_version WHERE owner_id=$1`, [owner]);
  if (history.count >= 500 || Number(history.bytes) + Buffer.byteLength(JSON.stringify(next)) + 128 > 25 * 1024 * 1024)
    throw new ApiError(429, "Lịch sử hồ sơ đã đạt giới hạn lưu trữ. Hãy xuất dữ liệu và liên hệ quản trị viên.");
  const profile = await appendProfile(client, owner, next);
  await audit(client, owner, "save_profile", profile.id);
  return { profile };
}

export function saveCatalogJob(owner: string, job: JobInput, provenance: JobProvenance) {
  return transaction(async (client) => {
    const { mode } = await lockOwner(client, owner);
    if (mode !== "live") throw new ApiError(422, "Hãy dùng tài khoản thật để lưu việc làm từ nhà tuyển dụng.");
    return saveJob(client, owner, mode, job, "Saved", provenance);
  });
}

async function saveJob(client: PoolClient, owner: string, mode: Mode, job: JobInput, status: ApplicationStatus = "Saved", provenance?: JobSnapshot["provenance"]) {
  const url = canonicalUrl(job.url);
  const checksum = jobHash(job);
  const { rows } = await client.query<JobRow>(`SELECT * FROM saved_job WHERE owner_id=$1 AND
    (canonical_url=$2 OR (content_hash=$3 AND ($2::text IS NULL OR canonical_url IS NULL)))
    ORDER BY (canonical_url=$2) DESC NULLS LAST, created_at LIMIT 1`, [owner, url, checksum]);
  if (rows[0]) return { job: toJob(rows[0]), duplicate: true };
  const { rows: [count] } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM saved_job WHERE owner_id=$1", [owner]);
  if (count.count >= 200) throw new ApiError(429, "Bạn đã lưu 200 công việc. Hãy xóa một công việc trước khi thêm.");
  await checkEventCapacity(client, owner);
  const snapshot: JobSnapshot = { ...job };
  if (provenance) snapshot.provenance = provenance;
  else if (url && mode === "live") {
    const { rows: probes } = await client.query<{ source_id: string; result: Probe }>("SELECT source_id,result FROM source_probe WHERE result IS NOT NULL");
    for (const { source_id, result } of probes) {
      const listing = result.listings.find((listing) => canonicalUrl(listing.url) === url && listing.description?.trim() === job.description);
      if (listing) {
        snapshot.provenance = { sourceId: source_id, sourceJobId: listing.id, fetchedAt: result.checkedAt, postedAt: listing.postedAt };
        break;
      }
    }
  }
  const { rows: [saved] } = await client.query<JobRow>(`INSERT INTO saved_job(owner_id,id,mode,snapshot,canonical_url,content_hash,status,updated_at,submitted_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp(),CASE WHEN $7='Applied' THEN now() END) RETURNING *`, [owner, randomUUID(), mode, snapshot, url, checksum, status]);
  await client.query(`INSERT INTO application_event(owner_id,id,job_id,new_status,note,submitted_at)
    VALUES($1,$2,$3,$4,'',CASE WHEN $4='Applied' THEN now() END)`, [owner, randomUUID(), saved.id, status]);
  return { job: toJob(saved), duplicate: false };
}

async function checkEventCapacity(client: PoolClient, owner: string) {
  const { rows: [history] } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM application_event WHERE owner_id=$1", [owner]);
  if (history.count >= 2_500) throw new ApiError(429, "Lịch sử ứng tuyển đã đầy. Hãy xóa một công việc không cần nữa.");
}

async function updateJob(client: PoolClient, owner: string, input: Extract<Mutation, { action: "update_job" }>) {
  const { rows: [current] } = await client.query<JobRow>("SELECT * FROM saved_job WHERE owner_id=$1 AND id=$2", [owner, input.id]);
  if (!current) throw notFound();
  if (current.version !== input.version) throw conflict();
  if (input.status === current.status && input.notes === current.notes && !input.artifactId) return { job: toJob(current) };
  const submitted = input.status === "Applied" && current.status !== "Applied";
  if (submitted && !input.confirmedApplied) throw new ApiError(422, "Bạn đã xác nhận gửi hồ sơ chưa?");
  if (input.artifactId) {
    const { rowCount } = await client.query("SELECT 1 FROM artifact WHERE owner_id=$1 AND job_id=$2 AND id=$3 AND kind='resume'", [owner, input.id, input.artifactId]);
    if (!rowCount) throw notFound();
  }
  await checkEventCapacity(client, owner);
  const { rows: [job] } = await client.query<JobRow>(`UPDATE saved_job SET status=$4,notes=$5,updated_at=now(),version=version+1,
    submitted_at=CASE WHEN $6 THEN coalesce(submitted_at,now()) ELSE submitted_at END
    WHERE owner_id=$1 AND id=$2 AND version=$3 RETURNING *`, [owner, input.id, input.version, input.status, input.notes, submitted]);
  if (!job) throw conflict();
  await client.query(`INSERT INTO application_event(owner_id,id,job_id,old_status,new_status,note,submitted_at,artifact_id)
    VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN now() END,$8)`,
  [owner, randomUUID(), job.id, current.status, job.status, job.notes, submitted, input.artifactId ?? null]);
  return { job: toJob(job) };
}

async function enqueue(client: PoolClient, owner: string, mode: Mode, input: Extract<Mutation, { action: "enqueue" }>, edit?: { resume: Resume; baseArtifactId: string }, readiness?: Workspace["ai"]) {
  const { rows: [prior] } = await client.query<TaskRow & { profile_version: number; input: { language: string; edit?: { resume: Resume; baseArtifactId: string } } }>(
    "SELECT * FROM task_run WHERE owner_id=$1 AND idempotency_key=$2", [owner, input.idempotencyKey]);
  if (prior) {
    if (prior.job_id !== input.jobId || prior.kind !== input.kind || prior.profile_version !== input.profileVersion || prior.input.language !== input.language || hash(prior.input.edit ?? null) !== hash(edit ?? null)) {
      throw new ApiError(409, "Mã tác vụ đã dùng cho một yêu cầu khác.");
    }
    return { task: toTask(prior), duplicate: true };
  }
  const { rows: [profile] } = await client.query<{ data: Profile }>(
    "SELECT data FROM profile_version WHERE owner_id=$1 AND version=$2", [owner, input.profileVersion]);
  const { rows: [job] } = await client.query<JobRow>("SELECT * FROM saved_job WHERE owner_id=$1 AND id=$2 AND mode=$3", [owner, input.jobId, mode]);
  if (!job || !profile) throw notFound();
  const claims = profile.data.claims.filter((claim) => claim.confirmed);
  if (!claims.length) throw new ApiError(422, "Hãy xem lại và xác nhận ít nhất một dữ kiện trong hồ sơ đã chọn.");
  if (claims.reduce((length, claim) => length + claim.text.length, 0) > 120_000) throw new ApiError(422, "Tổng nội dung dữ kiện đã xác nhận vượt giới hạn xử lý.");
  const live = mode === "live" && !edit;
  const plan = live ? await chatgptReadiness(owner, client) : null;
  if (live && (readiness?.connectionId !== plan?.connectionId || (plan && plan.model !== readiness?.model))) throw conflict();
  if (live && !(plan ?? readiness)?.ready) throw new ApiError(503, (plan ?? readiness)?.message ?? "Hãy kiểm tra lại cấu hình AI.");
  if (live) {
    const { rows: [limits] } = await client.query<{ attempts: number; queued: number }>(`SELECT
    coalesce((SELECT attempts FROM daily_usage WHERE owner_id=$1 AND day=(now() AT TIME ZONE 'UTC')::date),0) AS attempts,
    count(*) FILTER (WHERE status='queued' AND deadline>now() AND kind<>'extract_profile' AND input->>'mode'='live'
      AND NOT (input ? 'edit'))::int AS queued FROM task_run WHERE owner_id=$1`, [owner]);
    if (limits.attempts + limits.queued >= dailyLimit) throw new ApiError(429, "Bạn đã dùng hết hạn mức AI hôm nay.");
  }
  if (mode === "demo" && !edit) {
    const demo = await client.query(`INSERT INTO demo_daily_usage(owner_id,day,attempts)
      VALUES($1,(now() AT TIME ZONE 'UTC')::date,1)
      ON CONFLICT(owner_id,day) DO UPDATE SET attempts=demo_daily_usage.attempts+1
      WHERE demo_daily_usage.attempts<$2`, [owner, dailyLimit]);
    if (!demo.rowCount) throw new ApiError(429, "Không gian demo đã đạt giới hạn tác vụ hôm nay.");
  }
  const snapshot = { profile: { ...profile.data, claims }, job: { ...toJob(job), canonicalJd: normalizeJd(job.snapshot.description) },
    language: input.language, mode, edit, promptVersion: AI_PROMPT_VERSION,
    ...(plan ? { chatgpt: { id: plan.connectionId, model: plan.model } } : {}) };
  await checkArtifactCapacity(client, owner);
  await checkTaskHistory(client, owner, Buffer.byteLength(JSON.stringify(snapshot)));
  await checkQueueCapacity(client, owner);
  const { rows: [task] } = await client.query<TaskRow>(`INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,deadline)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+$9*interval '1 millisecond') RETURNING *`,
  [owner, randomUUID(), input.jobId, input.profileVersion, input.kind, input.idempotencyKey, snapshot, hash(snapshot), taskPolicy().queueTtl]);
  return { task: toTask(task), duplicate: false };
}

async function saveResume(client: PoolClient, owner: string, mode: Mode, input: Extract<Mutation, { action: "save_resume" }>) {
  const { rows: [artifact] } = await client.query<{ data: Resume; profile: Profile; job_id: string }>(`SELECT a.data,p.data AS profile,a.job_id
    FROM artifact a JOIN profile_version p ON p.owner_id=a.owner_id AND p.version=a.profile_version
    WHERE a.owner_id=$1 AND a.id=$2 AND a.kind='resume'`, [owner, input.artifactId]);
  if (!artifact) throw notFound();
  const used = new Set<string>();
  for (const bullet of input.bullets) {
    const [id] = bullet.claimIds;
    if (used.has(id) || !artifact.profile.claims.some((claim) => claim.id === id && claim.confirmed && claim.text === bullet.text)) {
      throw new ApiError(422, "Mỗi gạch đầu dòng cần khớp nguyên văn với một dữ kiện đã xác nhận. Hãy thêm thành tích mới vào hồ sơ trước.");
    }
    used.add(id);
  }
  const resume = { ...artifact.data, bullets: input.bullets };
  const idempotencyKey = input.idempotencyKey ?? `edit:${hash([input.artifactId, input.bullets])}`;
  return enqueue(client, owner, mode, { action: "enqueue", kind: "tailor_resume", jobId: artifact.job_id,
    profileVersion: artifact.profile.version, language: resume.language, idempotencyKey }, { resume, baseArtifactId: input.artifactId });
}

export async function deleteDocument(client: PoolClient, owner: string, document: string, deleteClaims: boolean, replayedAt?: string) {
  await client.query("DELETE FROM usage_ledger WHERE owner_id=$1 AND task_id IN (SELECT id FROM task_run WHERE owner_id=$1 AND document_id=$2)", [owner, document]);
  const { rowCount } = await client.query("DELETE FROM source_document WHERE owner_id=$1 AND id=$2", [owner, document]);
  if (!rowCount && !replayedAt) throw notFound();
  await client.query(`INSERT INTO document_deletion(owner_id,document_id,delete_claims,deleted_at)
    VALUES($1,$2,$3,coalesce($4::timestamptz,now())) ON CONFLICT(owner_id,document_id) DO UPDATE SET
    deleted_at=least(document_deletion.deleted_at,excluded.deleted_at), delete_claims=excluded.delete_claims
    WHERE excluded.deleted_at<=document_deletion.deleted_at`, [owner, document, deleteClaims, replayedAt ?? null]);
  const { rows: [latest] } = await client.query<{ data: Profile }>(
    "SELECT data FROM profile_version WHERE owner_id=$1 ORDER BY version DESC LIMIT 1", [owner]);
  if (latest?.data.claims.some((claim) => claim.sourceId === document)) {
    const claims = latest.data.claims.flatMap((claim) => {
      if (claim.sourceId !== document) return [claim];
      if (deleteClaims || !claim.confirmed) return [];
      return [{ id: claim.id, kind: claim.kind, text: claim.text, source: claim.source, confirmed: true }];
    });
    await appendProfile(client, owner, { ...latest.data, claims });
  }
  await client.query(`DELETE FROM usage_ledger WHERE owner_id=$1 AND task_id IN (
    SELECT id FROM task_run WHERE owner_id=$1 AND profile_version IN (
      SELECT version FROM profile_version WHERE owner_id=$1 AND data->'claims' @> $2::jsonb))`, [owner, JSON.stringify([{ sourceId: document }])]);
  await client.query("DELETE FROM profile_version WHERE owner_id=$1 AND data->'claims' @> $2::jsonb", [owner, JSON.stringify([{ sourceId: document }])]);
  if (rowCount) await audit(client, owner, "delete_document", document);
  return { deleted: true };
}

export async function deleteJob(client: PoolClient, owner: string, job: string, replayedAt?: string) {
  await client.query("DELETE FROM usage_ledger WHERE owner_id=$1 AND task_id IN (SELECT id FROM task_run WHERE owner_id=$1 AND job_id=$2)", [owner, job]);
  const { rowCount } = await client.query("DELETE FROM saved_job WHERE owner_id=$1 AND id=$2", [owner, job]);
  if (!rowCount && !replayedAt) throw notFound();
  await client.query(`INSERT INTO saved_job_deletion(owner_id,job_id,deleted_at)
    VALUES($1,$2,coalesce($3::timestamptz,now())) ON CONFLICT(owner_id,job_id) DO UPDATE
    SET deleted_at=least(saved_job_deletion.deleted_at,excluded.deleted_at)`, [owner, job, replayedAt ?? null]);
  if (rowCount) await audit(client, owner, "delete_job", job);
  return { deleted: true };
}

export async function mutate(owner: string, input: Mutation) {
  if (input.action === "probe_source") return probeSource(owner, input.sourceId, input.jobId);
  let readiness: Workspace["ai"] | undefined;
  if (input.action === "enqueue") {
    const { rowCount } = await db().query(`SELECT 1 FROM saved_job j JOIN profile_version p ON p.owner_id=j.owner_id
      WHERE j.owner_id=$1 AND j.id=$2 AND p.version=$3 AND j.mode='live'
      AND NOT EXISTS (SELECT 1 FROM task_run WHERE owner_id=$1 AND idempotency_key=$4)`,
    [owner, input.jobId, input.profileVersion, input.idempotencyKey]);
    if (rowCount) readiness = await chatgptReadiness(owner) ?? await aiReadiness();
  }
  return transaction(async (client) => {
    const { mode } = await lockOwner(client, owner);
    switch (input.action) {
      case "save_profile": return saveProfile(client, owner, input.profile);
      case "save_job": {
        const { action: _action, ...job } = input;
        return saveJob(client, owner, mode, job);
      }
      case "update_job": return updateJob(client, owner, input);
      case "enqueue": return enqueue(client, owner, mode, input, undefined, readiness);
      case "cancel_task": {
        const { rows: [task] } = await client.query<TaskRow>(`UPDATE task_run SET status='cancelled',lease_token=NULL,lease_until=NULL,
          error=NULL,error_code='cancelled' WHERE owner_id=$1 AND id=$2 AND status IN ('queued','running') RETURNING *`, [owner, input.id]);
        if (!task) throw notFound();
        await client.query(`UPDATE usage_ledger SET outcome='cancelled' WHERE owner_id=$1 AND task_id=$2 AND attempt=$3 AND outcome='started'`,
          [owner, task.id, task.attempt]);
        return { task: toTask(task) };
      }
      case "delete_job": return deleteJob(client, owner, input.id);
      case "delete_document": return deleteDocument(client, owner, input.id, input.deleteClaims);
      case "delete_account": {
        await client.query("INSERT INTO account_deletion(owner_id) VALUES($1) ON CONFLICT DO NOTHING", [owner]);
        await client.query(`DELETE FROM verification WHERE identifier=(SELECT email FROM "user" WHERE id=$1)
          OR (identifier LIKE 'reset-password:%' AND value=$1)`, [owner]);
        await client.query("DELETE FROM \"user\" WHERE id=$1", [owner]);
        return { deleted: true };
      }
      case "export_resume": {
        const { rowCount } = await client.query(`UPDATE artifact SET export_confirmed=true WHERE owner_id=$1 AND id=$2
          AND kind='resume' AND pdf IS NOT NULL`, [owner, input.artifactId]);
        if (!rowCount) throw notFound();
        return { downloadUrl: `/api/files/${input.artifactId}` };
      }
      case "save_resume": return saveResume(client, owner, mode, input);
      case "save_interview_notes": {
        const { rows: [size] } = await client.query<{ added: number }>(`SELECT
          octet_length(jsonb_set(data,'{notes}',to_jsonb($3::text))::text)-octet_length(data::text) AS added
          FROM artifact WHERE owner_id=$1 AND id=$2 AND kind='interview'`, [owner, input.artifactId, input.notes]);
        if (!size) throw notFound();
        if (size.added > 0) await checkArtifactCapacity(client, owner, size.added, false);
        const { rowCount } = await client.query(`UPDATE artifact SET data=jsonb_set(data,'{notes}',to_jsonb($3::text))
          WHERE owner_id=$1 AND id=$2 AND kind='interview'`, [owner, input.artifactId, input.notes]);
        if (!rowCount) throw notFound();
        return { saved: true };
      }
    }
  });
}

export async function seedDemo(client: PoolClient, owner: string) {
  await client.query(`INSERT INTO workspace_settings(owner_id,mode) VALUES($1,'demo')`, [owner]);
  const profile = await appendProfile(client, owner, demoProfile);
  let jobId = "";
  for (const { status, ...job } of [...demoJobs].reverse()) {
    jobId = (await saveJob(client, owner, "demo", job, status)).job.id;
  }
  await enqueue(client, owner, "demo", { action: "enqueue", kind: "evaluate_fit", jobId, profileVersion: profile.version, language: "vi", idempotencyKey: "seed:demo:evaluation" });
}

async function probeSource(owner: string, sourceId: "careerviet" | "greenhouse-stripe", jobId?: string) {
  const source = sourceStatus().find(({ id }) => id === sourceId);
  if (!source || source.capability === "disabled") throw new ApiError(503, "Nguồn này chưa được bật.");
  if (sourceId === "greenhouse-stripe" && !jobId) throw new ApiError(422, "Hãy nhập mã công việc Stripe trên Greenhouse.");
  const token = await transaction(async (client) => {
    if ((await lockOwner(client, owner)).mode !== "live") throw new ApiError(422, "Dùng tài khoản thật để kiểm tra nguồn trực tuyến.");
    const { rows: [reservation] } = await client.query<{ checked_at: Date }>(`INSERT INTO source_probe(source_id) VALUES($1)
      ON CONFLICT(source_id) DO UPDATE SET checked_at=now() WHERE source_probe.checked_at<now()-interval '10 seconds' RETURNING checked_at`, [sourceId]);
    return reservation?.checked_at;
  });
  let result: Probe | undefined;
  if (token) {
    result = sourceId === "careerviet" ? await scanCareerViet() : { ...await probeGreenhouseStripe(jobId!), requestedJobId: jobId };
    await db().query("UPDATE source_probe SET result=$1 WHERE source_id=$2 AND date_trunc('milliseconds',checked_at)=$3", [result, sourceId, token]);
  } else {
    const { rows: [cached] } = await db().query<{ result: Probe }>("SELECT result FROM source_probe WHERE source_id=$1", [sourceId]);
    result = cached?.result;
  }
  if (!result || (sourceId === "greenhouse-stripe" && result.requestedJobId !== jobId)) throw new ApiError(429, "Nguồn đang được kiểm tra. Hãy thử lại sau.");
  return { source: { ...source, health: result.health, checkedAt: result.checkedAt, scope: result.scope }, listings: result.listings };
}

export async function queueDocument(owner: string, name: string, contentType: string, bytes: Buffer) {
  return transaction(async (client) => {
    const { mode } = await lockOwner(client, owner);
    if (mode === "demo") throw new ApiError(422, "Dùng tài khoản thật để nhập tài liệu cá nhân.");
    const { rows: [usage] } = await client.query<{ count: number; bytes: number }>(`SELECT count(*)::int AS count,
      coalesce(sum(octet_length(content)),0)::int AS bytes
      FROM source_document WHERE owner_id=$1`, [owner]);
    if (usage.count >= 20 || usage.bytes + bytes.length > 20 * 1024 * 1024) throw new ApiError(429, "Bạn đã dùng hết dung lượng tài liệu (20 MB hoặc 20 tài liệu).");
    await checkTaskHistory(client, owner, 2);
    await checkQueueCapacity(client, owner);
    const documentId = randomUUID();
    const { rows: [doc] } = await client.query<DocumentRow>(`INSERT INTO source_document(owner_id,id,name,content_type,content,extracted_text)
      VALUES($1,$2,$3,$4,$5,'') RETURNING id,name,content_type,created_at`, [owner, documentId, name, contentType, bytes]);
    const { rows: [task] } = await client.query<TaskRow>(`INSERT INTO task_run(owner_id,id,document_id,kind,idempotency_key,input,input_hash,deadline)
      VALUES($1,$2,$3,'extract_profile',$4,'{}',$5,now()+$6*interval '1 millisecond') RETURNING *`,
    [owner, randomUUID(), documentId, `source:${documentId}`, hash(bytes.toString("base64")), taskPolicy().queueTtl]);
    return { document: toDocument({ ...doc, status: "queued" }), task: toTask(task), claims: [] };
  });
}

export async function retryDocument(owner: string, document: string) {
  return transaction(async (client) => {
    await lockOwner(client, owner);
    const { rows: [prior] } = await client.query<TaskRow>(`SELECT ${taskColumns} FROM task_run
      WHERE owner_id=$1 AND document_id=$2 FOR UPDATE`, [owner, document]);
    if (!prior) throw notFound();
    if (prior.status === "queued" || prior.status === "running") return { task: toTask(prior), duplicate: true };
    if (!canRetryExtraction(prior)) throw new ApiError(409, "Tài liệu này không thể thử đọc lại hoặc đã hết số lần thử.");
    await checkQueueCapacity(client, owner);
    const { rows: [task] } = await client.query<TaskRow>(`UPDATE task_run SET status='queued',error=NULL,error_code=NULL,
      deadline=now()+$3*interval '1 millisecond',execution_deadline=NULL,available_at=now(),lease_until=NULL,lease_token=NULL
      WHERE owner_id=$1 AND id=$2 RETURNING *`, [owner, prior.id, taskPolicy().queueTtl]);
    return { task: toTask(task), duplicate: false };
  });
}

export async function sourceProposals(owner: string, document: string, offset = 0) {
  const { rows: [doc] } = await db().query<DocumentRow & { proposed_claims: Claim[]; extracted_text: string }>(`SELECT
    d.id,d.name,d.content_type,d.created_at,d.proposed_claims,d.extracted_text,t.status,t.error,t.error_code,t.attempt
    FROM source_document d LEFT JOIN task_run t ON t.owner_id=d.owner_id AND t.document_id=d.id WHERE d.owner_id=$1 AND d.id=$2`, [owner, document]);
  if (!doc) throw notFound();
  const page = sourceCandidates(doc.extracted_text, offset, document);
  const claims = offset === 0 && doc.proposed_claims.length ? doc.proposed_claims :
    page.claims.map((claim) => ({ ...claim, sourceId: document }));
  const nextOffset = offset + claims.length;
  return { document: toDocument(doc), claims, metadata: {
    offset, total: page.totalSegments, returned: claims.length, dropped: Math.max(0, page.totalSegments - nextOffset),
    limited: page.totalSegments > 100, nextOffset: claims.length && nextOffset < page.totalSegments ? nextOffset : null,
  } };
}

export async function downloadPdf(owner: string, id: string) {
  const { rows: [artifact] } = await db().query<{ pdf: Buffer }>(`SELECT pdf FROM artifact WHERE owner_id=$1 AND id=$2
    AND kind='resume' AND export_confirmed AND pdf IS NOT NULL`, [owner, id]);
  if (!artifact) throw notFound();
  return artifact.pdf;
}

export async function downloadSource(owner: string, id: string) {
  const { rows: [doc] } = await db().query<{ content: Buffer; name: string; content_type: string }>(
    "SELECT content,name,content_type FROM source_document WHERE owner_id=$1 AND id=$2", [owner, id]);
  if (!doc) throw notFound();
  return doc;
}

export async function profileVersion(owner: string, version: number) {
  const { rows: [profile] } = await db().query<{ data: Profile }>("SELECT data FROM profile_version WHERE owner_id=$1 AND version=$2", [owner, version]);
  if (!profile) throw notFound();
  return profile.data;
}

export async function exportData(user: Owner) {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const owner = [user.id];
    const { rows: [size] } = await client.query<{ bytes: string }>(`SELECT coalesce(sum(bytes),0)::text AS bytes FROM (
      SELECT sum(octet_length(data::text)+512) AS bytes FROM profile_version WHERE owner_id=$1
      UNION ALL SELECT sum(octet_length(snapshot::text)+octet_length(notes)+512) FROM saved_job WHERE owner_id=$1
      UNION ALL SELECT sum(octet_length(note)+512) FROM application_event WHERE owner_id=$1
      UNION ALL SELECT sum(octet_length(content)*2+octet_length(extracted_text)+octet_length(proposed_claims::text)+512) FROM source_document WHERE owner_id=$1
      UNION ALL SELECT sum(octet_length(data::text)+CASE WHEN export_confirmed THEN coalesce(octet_length(pdf),0)*2 ELSE 0 END+512) FROM artifact WHERE owner_id=$1
      UNION ALL SELECT count(*)*1024 FROM task_run WHERE owner_id=$1
      UNION ALL SELECT count(*)*1024 FROM usage_ledger WHERE owner_id=$1
    ) data`, owner);
    if (Number(size.bytes) > 32 * 1024 * 1024) throw new ApiError(413, "Dữ liệu vượt giới hạn xuất 32 MB. Bạn vẫn có thể tải từng CV và tài liệu nguồn.");
    const { rows: [settings] } = await client.query("SELECT mode FROM workspace_settings WHERE owner_id=$1", owner);
    const { rows: profiles } = await client.query("SELECT data FROM profile_version WHERE owner_id=$1 ORDER BY version", owner);
    const { rows: jobs } = await client.query("SELECT id,snapshot,content_hash,canonical_url,status,notes,version,created_at,updated_at,submitted_at FROM saved_job WHERE owner_id=$1", owner);
    const { rows: events } = await client.query("SELECT id,job_id,old_status,new_status,note,submitted_at,artifact_id,created_at FROM application_event WHERE owner_id=$1", owner);
    const { rows: documents } = await client.query("SELECT id,name,content_type,encode(content,'base64') AS base64,extracted_text,proposed_claims,created_at FROM source_document WHERE owner_id=$1", owner);
    const { rows: artifacts } = await client.query("SELECT id,kind,job_id,profile_version,mode,data,CASE WHEN export_confirmed THEN encode(pdf,'base64') END AS pdf_base64,created_at FROM artifact WHERE owner_id=$1", owner);
    const { rows: tasks } = await client.query("SELECT id,kind,job_id,document_id,profile_version,status,attempt,error,result_id,created_at FROM task_run WHERE owner_id=$1", owner);
    const { rows: usage } = await client.query("SELECT task_id,attempt,provider,model,prompt_version,input_hash,input_tokens,output_tokens,latency_ms,outcome,created_at FROM usage_ledger WHERE owner_id=$1", owner);
    return { user, mode: settings?.mode ?? "live", exportedAt: new Date().toISOString(), profiles: profiles.map(({ data }) => data), jobs, events, documents, artifacts, tasks, usage };
  });
}
