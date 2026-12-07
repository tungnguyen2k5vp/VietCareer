import type { PoolClient } from "pg";
import { db, transaction } from "./db";
import { ApiError } from "./http";

function integer(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

function costTokenCap() {
  const daily = process.env.VC_PROVIDER_DAILY_BUDGET_MICRO_USD?.trim() || undefined;
  const price = process.env.VC_PROVIDER_PRICE_MICRO_USD_PER_MILLION?.trim() || undefined;
  const source = process.env.VC_PROVIDER_PRICE_SOURCE?.trim();
  if (daily === undefined && price === undefined && !source) return Infinity;
  if (daily === undefined || price === undefined || !source) throw new Error("Provider budget requires a price, price source and daily limit");
  const budget = integer("VC_PROVIDER_DAILY_BUDGET_MICRO_USD", 0, 1, 1_000_000_000);
  const upperUnitPrice = integer("VC_PROVIDER_PRICE_MICRO_USD_PER_MILLION", 0, 1, 1_000_000_000);
  return Math.floor(budget * 1_000_000 / upperUnitPrice);
}

export const taskPolicy = () => ({
  queueTtl: integer("VC_QUEUE_TTL_MS", 600_000, 1_000, 86_400_000),
  executionTimeout: integer("VC_EXECUTION_TIMEOUT_MS", 90_000, 1_000, 300_000),
  workerConcurrency: integer("VC_WORKER_CONCURRENCY", 2, 1, 8),
  globalExecution: integer("VC_GLOBAL_EXECUTION_CONCURRENCY", 4, 1, 32),
  globalQueue: integer("VC_GLOBAL_QUEUE_LIMIT", 100, 1, 1_000),
  providerConcurrency: integer("VC_PROVIDER_CONCURRENCY", 2, 1, 32),
  providerRequests: integer("VC_PROVIDER_REQUESTS_PER_DAY", 100, 1, 100_000),
  providerTokens: Math.min(integer("VC_PROVIDER_TOKENS_PER_DAY", 2_000_000, 1, 1_000_000_000), costTokenCap()),
});

export const dailyLimit = 20;
export const maxAttempts = 3;
export const pendingLimit = 4;
export const retryableExtraction = ["queue_timeout", "execution_timeout", "lease_expired", "parse_timeout", "parse_unavailable", "cancelled"];
export const taskColumns = "id,kind,job_id,document_id,status,attempt,error,error_code,result_id,created_at";

export async function checkQueueCapacity(client: PoolClient, owner: string) {
  await client.query("SELECT pg_advisory_xact_lock(1862572400)");
  const { rows: [counts] } = await client.query<{ all_pending: number; owner_pending: number }>(`SELECT count(*)::int AS all_pending,
    count(*) FILTER (WHERE owner_id=$1)::int AS owner_pending FROM task_run
    WHERE (status='queued' AND deadline>now()) OR (status='running' AND execution_deadline>now())`, [owner]);
  if (counts.owner_pending >= pendingLimit) throw new ApiError(429, "Bạn đã có 4 tác vụ đang xử lý hoặc chờ xử lý.");
  if (counts.all_pending >= taskPolicy().globalQueue) throw new ApiError(429, "Hàng chờ đang đầy. Hãy thử lại sau.");
}

export async function checkTaskHistory(client: PoolClient, owner: string, snapshotBytes: number) {
  const { rows: [history] } = await client.query<{ count: number; bytes: string }>(`SELECT count(*)::int AS count,
    coalesce(sum(octet_length(input::text)),0)::text AS bytes FROM task_run WHERE owner_id=$1`, [owner]);
  if (history.count >= 2_000 || Number(history.bytes) + snapshotBytes * 2 > 64 * 1024 * 1024)
    throw new ApiError(429, "Lịch sử tác vụ đã đầy. Hãy xóa một công việc hoặc tài liệu nguồn không cần nữa.");
}

export async function checkArtifactCapacity(client: PoolClient, owner: string, outputBytes = 0, addsRecord = true) {
  const { rows: [history] } = await client.query<{ count: number; bytes: string }>(`SELECT count(*)::int AS count,
    coalesce(sum(octet_length(data::text)+coalesce(octet_length(pdf),0)),0)::text AS bytes FROM artifact WHERE owner_id=$1`, [owner]);
  if ((addsRecord && history.count >= 500) || Number(history.bytes) + outputBytes >= 64 * 1024 * 1024)
    throw new ApiError(429, "Kho kết quả đã đầy. Hãy xóa một công việc không cần nữa để tạo kết quả mới.");
}

export type ProviderRequest = { provider: string; model: string; inputBytes: number } &
  ({ maxOutputTokens: number; meter?: "api" } | { maxOutputTokens: null; meter: "chatgpt_plan" });

export class ProviderLimit extends Error {
  constructor(public code: "provider_owner_limit" | "provider_global_limit" | "provider_busy" | "lease_lost") { super(code); }
}

export async function reserveProvider(task: { owner_id: string; id: string; lease_token: string }, request: ProviderRequest) {
  const policy = taskPolicy();
  await transaction(async (client) => {
    // Acquire owner, task, then budget locks in that order. Cancellation and deletion use the same owner lock.
    await client.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [task.owner_id]);
    const { rows: [active] } = await client.query<{ attempt: number; execution_deadline: Date; input_hash: string; plan: boolean }>(`SELECT attempt,execution_deadline,input_hash,input ? 'chatgpt' AS plan
      FROM task_run WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND status='running'
      AND lease_until>clock_timestamp() AND execution_deadline>clock_timestamp()
      AND input->>'mode'='live' AND NOT (input ? 'edit') AND kind<>'extract_profile' FOR UPDATE`, [task.owner_id, task.id, task.lease_token]);
    if (!active) throw new ProviderLimit("lease_lost");
    if (active.plan !== (request.meter === "chatgpt_plan")) throw new ProviderLimit("lease_lost");
    await checkArtifactCapacity(client, task.owner_id);
    await client.query("SELECT pg_advisory_xact_lock(1862572401)");
    await client.query("DELETE FROM provider_slot WHERE expires_at<=now()");
    const { rows: [slots] } = await client.query<{ count: number }>("SELECT count(*)::int FROM provider_slot");
    if (slots.count >= policy.providerConcurrency) throw new ProviderLimit("provider_busy");
    const owner = await client.query(`INSERT INTO daily_usage(owner_id,day,attempts)
      VALUES($1,(now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(owner_id,day) DO UPDATE SET attempts=daily_usage.attempts+1
      WHERE daily_usage.attempts<$2`, [task.owner_id, dailyLimit]);
    if (!owner.rowCount) throw new ProviderLimit("provider_owner_limit");
    // Byte count is a conservative input allowance. Unknown usage is never refunded after dispatch.
    const plan = request.meter === "chatgpt_plan";
    const tokens = plan ? 0 : request.inputBytes + request.maxOutputTokens;
    const budget = plan ? await client.query(`INSERT INTO provider_budget(day,requests,tokens,plan_requests)
      VALUES((now() AT TIME ZONE 'UTC')::date,1,0,1)
      ON CONFLICT(day) DO UPDATE SET requests=provider_budget.requests+1,plan_requests=provider_budget.plan_requests+1
      WHERE provider_budget.requests<$1`, [policy.providerRequests]) : await client.query(`INSERT INTO provider_budget(day,requests,tokens)
      SELECT (now() AT TIME ZONE 'UTC')::date, 1, $1::bigint WHERE $1<=$3
      ON CONFLICT(day) DO UPDATE SET requests=provider_budget.requests+1,tokens=provider_budget.tokens+excluded.tokens
      WHERE provider_budget.requests<$2 AND provider_budget.tokens+excluded.tokens<=$3`,
    [tokens, policy.providerRequests, policy.providerTokens]);
    if (!budget.rowCount) throw new ProviderLimit("provider_global_limit");
    await client.query("INSERT INTO provider_slot(token,expires_at) VALUES($1,$2)", [task.lease_token, active.execution_deadline]);
    await client.query(`INSERT INTO usage_ledger(owner_id,task_id,attempt,provider,model,input_hash)
      VALUES($1,$2,$3,$4,$5,$6)`, [task.owner_id, task.id, active.attempt, request.provider, request.model, active.input_hash]);
  });
}

export const releaseProvider = (token: string) => db().query("DELETE FROM provider_slot WHERE token=$1", [token]);
