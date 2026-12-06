import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { Artifact, Job, Mode, Profile, Resume, TaskKind } from "../src/lib/contracts";
import { db, transaction } from "../src/lib/db";
import { parseDocument } from "../src/lib/document-process";
import { aiReadiness, DomainError, renderPdf, runTask } from "../src/lib/domain";
import { dailyLimit, lockOwner } from "../src/lib/store";

type Lease = {
  owner_id: string; id: string;
  attempt: number; lease_token: string; deadline: Date; input_hash: string;
};
type Claim = Lease & ({
  kind: Exclude<TaskKind, "extract_profile">; job_id: string; profile_version: number; document_id: null;
  input: { mode: Mode; language: "vi" | "en"; profile: Profile; job: Job; edit?: { resume: Resume } };
} | { kind: "extract_profile"; document_id: string; job_id: null; profile_version: null; input: Record<never, never> });
type Usage = { provider: string; model: string; promptVersion?: string; inputTokens?: number | null; outputTokens?: number | null };
type Result = { data: Artifact["data"]; pdf: Buffer | null }
  | { parsed: Awaited<ReturnType<typeof parseDocument>> }
  | { retry: boolean; message: string };

const maxAttempts = 3;
const processTimeout = 90_000;
const artifactKinds = { evaluate_fit: "evaluation", tailor_resume: "resume", prepare_interview: "interview" } as const;

async function claimTask() {
  await db().query(`WITH expired AS (
    UPDATE task_run SET status='failed',error=CASE WHEN deadline<=now() THEN 'Tác vụ hết thời hạn xử lý.'
      ELSE 'Đã hết số lần thử. Hãy tạo tác vụ mới.' END,lease_token=NULL,lease_until=NULL
    WHERE (status IN ('queued','running') AND deadline<=now()) OR (status='running' AND lease_until<=now() AND attempt >= $1)
    RETURNING owner_id,id,attempt
  ) UPDATE usage_ledger u SET outcome='lease_expired' FROM expired e
    WHERE u.owner_id=e.owner_id AND u.task_id=e.id AND u.attempt=e.attempt AND u.outcome='started'`, [maxAttempts]);
  return transaction(async (client) => {
    const { rows: [owner] } = await client.query<{ owner_id: string }>(`SELECT s.owner_id FROM workspace_settings s
      WHERE EXISTS (SELECT 1 FROM task_run t WHERE t.owner_id=s.owner_id AND t.deadline>now() AND
        ((t.status='queued' AND t.available_at<=now()) OR (t.status='running' AND t.lease_until<=now() AND t.attempt<$1)))
      AND NOT EXISTS (SELECT 1 FROM task_run active WHERE active.owner_id=s.owner_id AND active.status='running' AND active.lease_until>now())
      ORDER BY (SELECT MIN(t.available_at) FROM task_run t WHERE t.owner_id=s.owner_id AND t.status IN ('queued','running'))
      LIMIT 1 FOR UPDATE SKIP LOCKED`, [maxAttempts]);
    if (!owner) return;
    const { rows: [task] } = await client.query<Claim>(`SELECT * FROM task_run
      WHERE owner_id=$1 AND deadline>now() AND
       ((status='queued' AND available_at<=now()) OR (status='running' AND lease_until<=now() AND attempt<$2))
      ORDER BY available_at,created_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [owner.owner_id, maxAttempts]);
    if (!task) return;
    const { rowCount } = task.kind === "extract_profile" ? { rowCount: 1 } : await client.query(`INSERT INTO daily_usage(owner_id,day,attempts)
      VALUES($1,(now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(owner_id,day) DO UPDATE SET attempts=daily_usage.attempts+1
      WHERE daily_usage.attempts<$2`, [owner.owner_id, dailyLimit]);
    if (!rowCount) {
      await client.query(`UPDATE task_run SET status='failed',error='Bạn đã dùng hết hạn mức AI hôm nay.',lease_token=NULL,lease_until=NULL
        WHERE owner_id=$1 AND id=$2`, [task.owner_id, task.id]);
      return;
    }
    if (task.attempt) {
      await client.query(`UPDATE usage_ledger SET outcome='lease_expired' WHERE owner_id=$1 AND task_id=$2 AND attempt=$3 AND outcome='started'`,
        [task.owner_id, task.id, task.attempt]);
    }
    const { rows: [active] } = await client.query<Claim>(`UPDATE task_run SET status='running',attempt=attempt+1,
      lease_token=$3,lease_until=now()+interval '20 seconds',error=NULL WHERE owner_id=$1 AND id=$2 RETURNING *`,
    [task.owner_id, task.id, randomUUID()]);
    if (active.kind !== "extract_profile") {
      await client.query(`INSERT INTO usage_ledger(owner_id,task_id,attempt,provider,model,input_hash) VALUES($1,$2,$3,$4,$5,$6)`,
        [active.owner_id, active.id, active.attempt, active.input.mode === "demo" ? "demo" : "unknown", active.input.mode === "demo" ? "fixture" : "unknown", active.input_hash]);
    }
    return active;
  });
}

const leaseValues = (task: Claim) => [task.owner_id, task.id, task.lease_token];

async function heartbeat(task: Claim) {
  const { rowCount } = await db().query(`UPDATE task_run SET lease_until=now()+interval '20 seconds'
    WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND status='running' AND deadline>now() AND lease_until>now()`, leaseValues(task));
  return rowCount === 1;
}

async function finish(task: Claim, usage: Usage, elapsed: number, result: Result) {
  await transaction(async (client) => {
    // The owner row serializes this commit with cancellation and file/profile/account deletions.
    await lockOwner(client, task.owner_id).catch((error: unknown) => {
      if (!(error instanceof Error && "status" in error && error.status === 401)) throw error;
    });
    const { rowCount } = await client.query(`SELECT id FROM task_run WHERE owner_id=$1 AND id=$2 AND lease_token=$3
      AND status='running' AND deadline>now() AND lease_until>now() FOR UPDATE`, leaseValues(task));
    const active = rowCount === 1;
    const canRetry = "retry" in result && result.retry && task.attempt < maxAttempts;
    const outcome = active ? "data" in result ? "completed" : canRetry ? "retry" : "failed" : "discarded";
    await client.query(`UPDATE usage_ledger SET provider=$4,model=$5,prompt_version=$6,input_tokens=$7,output_tokens=$8,
      latency_ms=$9,outcome=CASE WHEN outcome IN ('cancelled','lease_expired') THEN outcome ELSE $10 END
      WHERE owner_id=$1 AND task_id=$2 AND attempt=$3`,
    [task.owner_id, task.id, task.attempt, usage.provider, usage.model, usage.promptVersion ?? null, usage.inputTokens ?? null,
      usage.outputTokens ?? null, elapsed, outcome]);
    if (!active) return;
    if ("parsed" in result && task.kind === "extract_profile") {
      await client.query("UPDATE source_document SET extracted_text=$3,proposed_claims=$4 WHERE owner_id=$1 AND id=$2",
        [task.owner_id, task.document_id, result.parsed.text, JSON.stringify(result.parsed.claims.map((claim) => ({ ...claim, sourceId: task.document_id, confirmed: false })))]);
      await client.query(`UPDATE task_run SET status='completed',result_id=$3,lease_token=NULL,lease_until=NULL
        WHERE owner_id=$1 AND id=$2`, [task.owner_id, task.id, task.document_id]);
      return;
    }
    if ("data" in result && task.kind !== "extract_profile") {
      const id = randomUUID();
      await client.query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [task.owner_id, id, task.job_id, task.id, task.profile_version, artifactKinds[task.kind], task.input.mode, result.data, result.pdf]);
      await client.query(`UPDATE task_run SET status='completed',result_id=$3,lease_token=NULL,lease_until=NULL
        WHERE owner_id=$1 AND id=$2`, [task.owner_id, task.id, id]);
      return;
    }
    if (!("message" in result)) throw new Error("Unexpected task result");
    await client.query(`UPDATE task_run SET status=$3,error=$4,lease_token=NULL,lease_until=NULL,available_at=now()+make_interval(secs=>$5)
      WHERE owner_id=$1 AND id=$2`, [task.owner_id, task.id, canRetry ? "queued" : "failed", result.message, 5 * 2 ** (task.attempt - 1)]);
  });
}

let stopping = false;
const controllers = new Set<AbortController>();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  stopping = true;
  for (const controller of controllers) controller.abort(new Error("worker_shutdown"));
});

async function run(task: Claim) {
  const controller = new AbortController();
  controllers.add(controller);
  const start = Date.now();
  const budget = Math.max(1, Math.min(processTimeout, task.deadline.getTime() - start));
  const timer = setTimeout(() => controller.abort(new Error("attempt_timeout")), budget);
  const pulse = setInterval(async () => {
    try { if (!await heartbeat(task)) controller.abort(new Error("lease_lost")); }
    catch { controller.abort(new Error("lease_lost")); }
  }, 3_000);
  let usage: Usage = task.kind !== "extract_profile" && task.input.mode === "demo" ? { provider: "demo", model: "fixture" } : { provider: "unknown", model: "unknown" };
  let result: Result;
  try {
    if (task.kind === "extract_profile") {
      const { rows: [doc] } = await db().query<{ content: Buffer; content_type: string }>(`SELECT d.content,d.content_type
        FROM source_document d JOIN task_run t ON t.owner_id=d.owner_id AND t.document_id=d.id
        WHERE d.owner_id=$1 AND t.id=$2 AND t.lease_token=$3 AND t.status='running'`, leaseValues(task));
      if (!doc) throw new Error("lease_lost");
      controller.signal.throwIfAborted();
      result = { parsed: await parseDocument(doc.content, doc.content_type, controller.signal) };
      controller.signal.throwIfAborted();
    } else {
    if (task.input.edit) {
      usage = { provider: "local", model: "manual", promptVersion: "manual-v1" };
    } else if (task.input.mode === "live") {
      const config = await aiReadiness();
      usage = { provider: config.provider, model: config.model };
    }
    controller.signal.throwIfAborted();
    const { profile, job, mode, language, edit } = task.input;
    const data = edit?.resume ?? await runTask(task.kind, profile, job, { mode, language, signal: controller.signal, onUsage: (value: Usage) => { usage = value; } });
    const pdf = task.kind === "tailor_resume" ? Buffer.from(await renderPdf(profile, data as Resume, job)) : null;
    controller.signal.throwIfAborted();
    if (pdf && !pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("invalid_pdf");
    result = { data, pdf };
    }
  } catch (error) {
    const reason = controller.signal.reason;
    const timeout = reason instanceof Error && reason.message === "attempt_timeout";
    const retry = timeout || (error instanceof Error && "retryable" in error && error.retryable === true);
    const message = timeout ? "Tác vụ mất quá nhiều thời gian." : task.kind === "extract_profile"
      ? error instanceof DomainError ? error.message : "Không đọc được tài liệu. Hãy thử tệp khác hoặc dán văn bản."
      : "Không thể tạo kết quả hợp lệ. Hãy kiểm tra cấu hình và thử lại.";
    result = { retry, message };
  } finally {
    clearInterval(pulse);
    clearTimeout(timer);
    controllers.delete(controller);
  }
  if (!stopping) await finish(task, usage, Date.now() - start, result);
}

async function poll() {
  while (!stopping) {
    try {
      const task = await claimTask();
      if (task) await run(task);
      else await wait(750);
    } catch {
      console.error("Worker operation failed. Retrying after the lease interval.");
      await wait(3_000);
    }
  }
}

console.log("VietCareer worker started");
try {
  await Promise.all([poll(), poll()]);
} finally {
  await db().end();
}
