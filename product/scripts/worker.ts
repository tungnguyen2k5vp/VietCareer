import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { Artifact, Job, Mode, Profile, Resume, TaskKind } from "../src/lib/contracts";
import { db, transaction } from "../src/lib/db";
import { parseDocument } from "../src/lib/document-process";
import { DomainError, renderPdf, runTask } from "../src/lib/domain";
import { chatgptCredentials } from "../src/lib/chatgpt";
import { ApiError } from "../src/lib/http";
import { lockOwner } from "../src/lib/store";
import { checkArtifactCapacity, maxAttempts, ProviderLimit, releaseProvider, reserveProvider, taskPolicy } from "../src/lib/task-policy";

type Lease = {
  owner_id: string; id: string;
  attempt: number; lease_token: string; deadline: Date; execution_deadline: Date; input_hash: string;
};
type Claim = Lease & ({
  kind: Exclude<TaskKind, "extract_profile">; job_id: string; profile_version: number; document_id: null;
  input: { mode: Mode; language: "vi" | "en"; profile: Profile; job: Job; edit?: { resume: Resume }; chatgpt?: { id: string; model: string } };
} | { kind: "extract_profile"; document_id: string; job_id: null; profile_version: null; input: Record<never, never> });
type Usage = { provider: string; model: string; promptVersion?: string; inputTokens?: number | null; outputTokens?: number | null };
type Result = { data: Artifact["data"]; pdf: Buffer | null }
  | { parsed: Awaited<ReturnType<typeof parseDocument>> }
  | { retry: boolean; message: string; code: string };

const policy = taskPolicy();
const workerId = randomUUID();
const artifactKinds = { evaluate_fit: "evaluation", tailor_resume: "resume", prepare_interview: "interview" } as const;

async function claimTask() {
  await db().query(`WITH expired AS (
    UPDATE task_run SET status='failed',
      error=CASE WHEN status='queued' THEN 'Tác vụ đã chờ quá lâu trước khi bắt đầu.'
        WHEN execution_deadline<=now() THEN 'Tác vụ mất quá nhiều thời gian xử lý.' ELSE 'Đã hết số lần thử.' END,
      error_code=CASE WHEN status='queued' THEN 'queue_timeout' WHEN execution_deadline<=now() THEN 'execution_timeout' ELSE 'lease_expired' END,
      lease_token=NULL,lease_until=NULL
    WHERE (status='queued' AND deadline<=now()) OR (status='running' AND
      (execution_deadline<=now() OR (lease_until<=now() AND (attempt >= $1 OR deadline<=now()))))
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
    await client.query("SELECT pg_advisory_xact_lock(1862572402)");
    await client.query("DELETE FROM execution_slot WHERE expires_at<=now()");
    const { rows: [current] } = await client.query<{ count: number }>("SELECT count(*)::int FROM execution_slot");
    if (current.count >= policy.globalExecution) return;
    const { rows: [task] } = await client.query<Claim>(`SELECT * FROM task_run
      WHERE owner_id=$1 AND deadline>now() AND
       ((status='queued' AND available_at<=now()) OR (status='running' AND lease_until<=now() AND attempt<$2))
      ORDER BY available_at,created_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [owner.owner_id, maxAttempts]);
    if (!task) return;
    if (task.attempt) {
      await client.query(`UPDATE usage_ledger SET outcome='lease_expired' WHERE owner_id=$1 AND task_id=$2 AND attempt=$3 AND outcome='started'`,
        [task.owner_id, task.id, task.attempt]);
    }
    const { rows: [active] } = await client.query<Claim>(`UPDATE task_run SET status='running',attempt=attempt+1,
      lease_token=$3,lease_until=now()+interval '20 seconds',execution_deadline=now()+$4*interval '1 millisecond',
      error=NULL,error_code=NULL WHERE owner_id=$1 AND id=$2 RETURNING *`,
    [task.owner_id, task.id, randomUUID(), policy.executionTimeout]);
    await client.query("INSERT INTO execution_slot(token,expires_at) VALUES($1,$2)", [active.lease_token, active.execution_deadline]);
    return active;
  });
}

const leaseValues = (task: Claim) => [task.owner_id, task.id, task.lease_token];

async function heartbeat(task: Claim) {
  const { rowCount } = await db().query(`UPDATE task_run SET lease_until=now()+interval '20 seconds'
    WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND status='running' AND execution_deadline>now() AND lease_until>now()`, leaseValues(task));
  return rowCount === 1;
}

async function finish(task: Claim, usage: Usage, elapsed: number, result: Result) {
  return transaction(async (client) => {
    // The owner row serializes this commit with cancellation and file/profile/account deletions.
    await lockOwner(client, task.owner_id).catch((error: unknown) => {
      if (!(error instanceof Error && "status" in error && error.status === 401)) throw error;
    });
    const { rowCount } = await client.query(`SELECT id FROM task_run WHERE owner_id=$1 AND id=$2 AND lease_token=$3
      AND status='running' AND execution_deadline>clock_timestamp() AND lease_until>clock_timestamp() FOR UPDATE`, leaseValues(task));
    const active = rowCount === 1 && !stopping;
    if (active && "data" in result) {
      try {
        await checkArtifactCapacity(client, task.owner_id, Buffer.byteLength(JSON.stringify(result.data)) * 2 + (result.pdf?.length ?? 0));
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 429) throw error;
        result = { retry: false, code: "artifact_capacity", message: error.message };
      }
    }
    const deferred = "code" in result && result.code === "provider_busy";
    const canRetry = "retry" in result && (deferred || (result.retry && task.attempt < maxAttempts));
    const outcome = active ? "message" in result ? canRetry ? "retry" : "failed" : "completed" : "discarded";
    await client.query(`UPDATE usage_ledger SET provider=$4,model=$5,prompt_version=$6,input_tokens=$7,output_tokens=$8,
      latency_ms=$9,outcome=CASE WHEN outcome IN ('cancelled','lease_expired') THEN outcome ELSE $10 END
      WHERE owner_id=$1 AND task_id=$2 AND attempt=$3`,
    [task.owner_id, task.id, task.attempt, usage.provider, usage.model, usage.promptVersion ?? null, usage.inputTokens ?? null,
      usage.outputTokens ?? null, elapsed, outcome]);
    if (!active) return outcome;
    if ("parsed" in result && task.kind === "extract_profile") {
      await client.query("UPDATE source_document SET extracted_text=$3,proposed_claims=$4 WHERE owner_id=$1 AND id=$2",
        [task.owner_id, task.document_id, result.parsed.text, JSON.stringify(result.parsed.claims.map((claim) => ({ ...claim, sourceId: task.document_id, confirmed: false })))]);
      const updated = await client.query(`UPDATE task_run SET status='completed',result_id=$3,lease_token=NULL,lease_until=NULL
        WHERE owner_id=$1 AND id=$2 AND execution_deadline>clock_timestamp() AND lease_until>clock_timestamp()`,
      [task.owner_id, task.id, task.document_id]);
      if (!updated.rowCount || stopping) throw new Error("lease_lost");
      return outcome;
    }
    if ("data" in result && task.kind !== "extract_profile") {
      const id = randomUUID();
      await client.query(`INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,pdf)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [task.owner_id, id, task.job_id, task.id, task.profile_version, artifactKinds[task.kind], task.input.mode, result.data, result.pdf]);
      const updated = await client.query(`UPDATE task_run SET status='completed',result_id=$3,lease_token=NULL,lease_until=NULL
        WHERE owner_id=$1 AND id=$2 AND execution_deadline>clock_timestamp() AND lease_until>clock_timestamp()`,
      [task.owner_id, task.id, id]);
      if (!updated.rowCount || stopping) throw new Error("lease_lost");
      return outcome;
    }
    if (!("message" in result)) throw new Error("Unexpected task result");
    await client.query(`UPDATE task_run SET status=$3,error=$4,lease_token=NULL,lease_until=NULL,
      available_at=now()+make_interval(secs=>$5),execution_deadline=NULL,error_code=$6,attempt=attempt-$7
      WHERE owner_id=$1 AND id=$2`, [task.owner_id, task.id, canRetry ? "queued" : "failed", result.message,
      deferred ? 2 : 5 * 2 ** (task.attempt - 1), result.code, deferred ? 1 : 0]);
    return outcome;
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
  const budget = Math.max(1, task.execution_deadline.getTime() - start);
  const timer = setTimeout(() => controller.abort(new Error("attempt_timeout")), budget);
  const pulseController = new AbortController();
  const pulse = (async () => {
    try {
      while (!pulseController.signal.aborted) {
        await wait(3_000, undefined, { signal: pulseController.signal });
        if (!await heartbeat(task)) {
          controller.abort(new Error("lease_lost"));
          return;
        }
      }
    } catch {
      if (!pulseController.signal.aborted) controller.abort(new Error("lease_lost"));
    }
  })();
  let usage: Usage = task.kind !== "extract_profile" && task.input.mode === "demo" ? { provider: "demo", model: "fixture" } : { provider: "unknown", model: "unknown" };
  let result: Result;
  let reserved = false;
  try {
    if (task.kind === "extract_profile") {
      const { rows: [doc] } = await db().query<{ content: Buffer; content_type: string }>(`SELECT d.content,d.content_type
        FROM source_document d JOIN task_run t ON t.owner_id=d.owner_id AND t.document_id=d.id
        WHERE d.owner_id=$1 AND t.id=$2 AND t.lease_token=$3 AND t.status='running'`, leaseValues(task));
      if (!doc) throw new Error("lease_lost");
      controller.signal.throwIfAborted();
      result = { parsed: await parseDocument(doc.content, doc.content_type, controller.signal, task.document_id) };
      controller.signal.throwIfAborted();
    } else {
      const { profile, job, mode, language, edit } = task.input;
      const signal = controller.signal;
      signal.throwIfAborted();
      let data: Artifact["data"];
      try {
        const chatgpt = !edit && mode === "live" && task.input.chatgpt
          ? { ...await chatgptCredentials(task.owner_id, task.input.chatgpt.id), model: task.input.chatgpt.model } : undefined;
        data = edit?.resume ?? await runTask(task.kind, profile, job, {
          mode, language, signal, chatgpt,
          beforeRequest: async (request) => {
            signal.throwIfAborted();
            await reserveProvider(task, request);
            reserved = true;
            usage = { provider: request.provider, model: request.model };
            signal.throwIfAborted();
          },
          onUsage: (value: Usage) => { usage = value; },
        });
      } finally {
        if (reserved) await releaseProvider(task.lease_token).catch(() => undefined);
      }
      const pdf = task.kind === "tailor_resume" ? await renderPdf(profile, data as Resume, job, signal, task.execution_deadline.getTime()) : null;
      signal.throwIfAborted();
      if (pdf && !pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("invalid_pdf");
      result = { data, pdf };
    }
  } catch (error) {
    const reason = controller.signal.reason;
    const timeout = reason instanceof Error && reason.message === "attempt_timeout";
    const code = timeout ? "execution_timeout" : error instanceof ProviderLimit || error instanceof DomainError ? error.code
      : error instanceof ApiError && error.status === 429 ? "artifact_capacity"
      : reason instanceof Error ? reason.message : "worker_failure";
    const retry = task.kind !== "extract_profile" && error instanceof DomainError && error.retryable;
    const message = error instanceof ProviderLimit
      ? error.code === "provider_busy" ? "Đang chờ lượt gọi dịch vụ AI." : "Dịch vụ AI đã đạt hạn mức yêu cầu."
      : timeout ? "Tác vụ mất quá nhiều thời gian." : error instanceof DomainError || error instanceof ApiError ? error.message
      : task.kind === "extract_profile" ? "Dịch vụ đọc tài liệu tạm thời gặp lỗi." : "Không thể hoàn tất tác vụ. Vui lòng thử lại.";
    result = { retry, message, code: task.kind === "extract_profile" && code === "worker_failure" ? "parse_unavailable" : code };
  } finally {
    pulseController.abort();
    clearTimeout(timer);
    controllers.delete(controller);
    await pulse;
  }
  const durationMs = Date.now() - start;
  const status = await (async () => {
    try { return stopping ? "interrupted" : await finish(task, usage, durationMs, result); }
    finally { await db().query("DELETE FROM execution_slot WHERE token=$1", [task.lease_token]).catch(() => undefined); }
  })();
  console.log(JSON.stringify({ event: "task_finished", taskId: task.id, kind: task.kind, status, durationMs,
    errorCode: "code" in result ? result.code : undefined, attempt: task.attempt, providerReservation: reserved,
    inputTokens: usage.inputTokens ?? null, outputTokens: usage.outputTokens ?? null }));
}

async function poll() {
  while (!stopping) {
    try {
      const task = await claimTask();
      if (task) await run(task);
      else await wait(750);
    } catch {
      console.error(JSON.stringify({ event: "worker_poll_failed", errorCode: "worker_operation" }));
      await wait(3_000);
    }
  }
}

async function reportHeartbeat() {
  let samples = 0;
  while (!stopping) {
    try {
      await db().query(`INSERT INTO worker_heartbeat(worker_id,seen_at) VALUES($1,now())
        ON CONFLICT(worker_id) DO UPDATE SET seen_at=excluded.seen_at`, [workerId]);
      await db().query("DELETE FROM worker_heartbeat WHERE seen_at<now()-interval '1 day'");
      if (samples++ % 6 === 0) {
        const { rows: [queue] } = await db().query(`SELECT count(*) FILTER (WHERE status='queued')::int AS queued,
          count(*) FILTER (WHERE status='running')::int AS running, count(*) FILTER (WHERE status='queued' AND error_code IS NOT NULL)::int AS retrying,
          coalesce(max(extract(epoch FROM now()-created_at)) FILTER (WHERE status='queued'),0)::int AS oldest_queued_seconds,
          count(*) FILTER (WHERE status='failed')::int AS recently_failed
          FROM task_run WHERE status IN ('queued','running') OR (status='failed' AND created_at>now()-interval '1 hour')`);
        console.log(JSON.stringify({ event: "queue_heartbeat", ...queue }));
      }
    } catch {
      console.error(JSON.stringify({ event: "worker_heartbeat_failed", errorCode: "database_unavailable" }));
    }
    await wait(5_000);
  }
}

console.log(JSON.stringify({ event: "worker_started" }));
try {
  await Promise.all([reportHeartbeat(), ...Array.from({ length: policy.workerConcurrency }, () => poll())]);
} finally {
  await db().query("DELETE FROM worker_heartbeat WHERE worker_id=$1", [workerId]).catch(() => undefined);
  await db().end();
}
