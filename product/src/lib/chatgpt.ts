import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { z } from "zod";
import { db, transaction } from "./db";
import { ApiError } from "./http";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const tokenEndpoint = issuer + "/api/accounts/oauth/token";
const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const failure = () => new ApiError(502, "Chưa kết nối được OpenAI. Hãy thử đăng nhập lại; không có API tính phí nào được dùng thay thế.");
const scopeList = (value: string) => value.split(/\s+/).filter(Boolean);
const canInvoke = (values: string[]) => ["resource.invoke", "chatgpt.tokens.use.direct"].every(value => values.includes(value));

export function chatgptAvailable() {
  const origin = new URL(process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100");
  return process.env.CHATGPT_PLAN_ENABLED === "1" && origin.protocol === "http:" && origin.hostname === "127.0.0.1" && !origin.username && !origin.password;
}
function requireLocal() {
  if (!chatgptAvailable()) throw new ApiError(403, "Kết nối gói ChatGPT chỉ được bật cho bản local tại 127.0.0.1.");
}
function key() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Missing credential encryption secret");
  return Buffer.from(hkdfSync("sha256", secret, "vietcareer", "chatgpt-credentials-v1", 32));
}
export function sealChatgpt(owner: string, context: string, value: unknown) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(owner + ":" + context));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString("base64url")).join(".");
}
export function openChatgpt(owner: string, context: string, value: string): unknown {
  const [iv, tag, data] = value.split(".").map(part => Buffer.from(part, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(owner + ":" + context)); cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8"));
}
export async function chatgptJson(response: Response) {
  if (!response.ok) { await response.body?.cancel(); throw failure(); }
  const reader = response.body?.getReader();
  if (!reader) throw failure();
  const parts: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const part = await reader.read(); if (part.done) break;
      if ((size += part.value.length) > 128_000) { await reader.cancel(); throw failure(); } parts.push(part.value); }
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  } finally { reader.releaseLock(); }
}
const jwks = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"), {
  [customFetch]: async (url, options) => Response.json(await chatgptJson(await fetch(url, {
    ...options, redirect: "error", signal: AbortSignal.timeout(3_000),
  }))),
});
const tokenSchema = z.object({
  access_token: z.string().min(1).max(32_000), refresh_token: z.string().min(1).max(32_000).optional(),
  id_token: z.string().min(1).max(32_000).optional(), token_type: z.string().refine(value => value.toLowerCase() === "bearer"),
  expires_in: z.number().int().min(60).max(86_400), scope: z.string().max(4_000),
  earliest_refresh_at: z.union([z.number().int().nonnegative(), z.string().max(64).refine(value => Number.isFinite(Date.parse(value)))]).optional(), savedAt: z.number().optional(),
});
type Tokens = z.infer<typeof tokenSchema>;
type Connection = { id: string; client_id: string | null; subject: string | null; email: string; tokens: string | null;
  scopes: string[]; expires_at: Date | null; model: string; active: boolean };
type Pending = { verifier: string; nonce: string; redirect: string; client: string | null; subject: string | null };

export async function validateChatgptIdentity(idToken: string, client: string, nonce?: string, subject?: string | null) {
  const { payload } = await jwtVerify(idToken, jwks, { issuer, audience: client, algorithms: ["RS256"], requiredClaims: ["exp", "sub"] });
  if (!payload.sub || (nonce && payload.nonce !== nonce) || (subject && payload.sub !== subject)) throw failure();
  return { subject: payload.sub!, email: z.string().max(254).parse(payload.email ?? "") };
}
async function exchange(values: Record<string, string>) {
  const response = await fetch(tokenEndpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(3_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...values, resource }) });
  return { ...tokenSchema.parse(await chatgptJson(response)), savedAt: Date.now() };
}
async function cancelConnectionTasks(client: import("pg").PoolClient, owner: string, id?: string) {
  await client.query(`UPDATE task_run SET status='cancelled',error_code='cancelled',lease_token=NULL,lease_until=NULL
    WHERE owner_id=$1 AND status IN ('queued','running') AND input ? 'chatgpt'
      AND ($2::text IS NULL OR input->'chatgpt'->>'id'=$2)`, [owner, id ?? null]);
  await client.query(`UPDATE usage_ledger u SET outcome='cancelled' FROM task_run t
    WHERE u.owner_id=$1 AND t.owner_id=u.owner_id AND t.id=u.task_id AND t.status='cancelled'
    AND u.outcome='started'`, [owner]);
}
export async function chatgptStatus(owner: string) {
  const { rows } = await db().query<Omit<Connection, "tokens"> & { connected: boolean }>(`SELECT id,client_id,subject,email,scopes,expires_at,model,active,tokens IS NOT NULL AS connected
    FROM chatgpt_connection WHERE owner_id=$1 ORDER BY created_at,id`, [owner]);
  return { enabled: chatgptAvailable(), connections: rows.map(({ id, client_id, email, scopes, model, active, connected }) => ({
    id, label: email || "Chưa hoàn tất đăng nhập", registration: client_id?.slice(-8) ?? "Mới",
    connected, planAllowed: canInvoke(scopes), model, active,
  })) };
}

export async function startChatgpt(owner: string, selected?: string) {
  requireLocal();
  return transaction(async client => {
    await client.query('INSERT INTO workspace_settings(owner_id) SELECT id FROM "user" WHERE id=$1 ON CONFLICT DO NOTHING', [owner]);
    const { rows: [settings] } = await client.query<{ mode: string }>("SELECT mode FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [owner]);
    if (!settings || settings.mode !== "live") throw new ApiError(403, "Dùng tài khoản cá nhân để kết nối ChatGPT; tài khoản demo không hỗ trợ.");
    const { rows: previous } = await client.query<Connection>("SELECT * FROM chatgpt_connection WHERE owner_id=$1 ORDER BY created_at", [owner]);
    let connection = selected ? previous.find(row => row.id === selected) : undefined;
    if (selected && !connection) throw new ApiError(404, "Không tìm thấy kết nối.");
    if (!connection) {
      if (previous.length >= 5) throw new ApiError(429, "Đã có năm kết nối. Hãy kết nối lại một tài khoản đã lưu.");
      const { rows: [created] } = await client.query<Connection>(
        "INSERT INTO chatgpt_connection(owner_id,id) VALUES($1,$2) RETURNING *", [owner, randomUUID()]); connection = created;
    }
    const { rows: [pending] } = await client.query<{ recent: boolean }>(
      "SELECT expires_at>now()+interval '9 minutes 45 seconds' AS recent FROM chatgpt_authorization WHERE owner_id=$1", [owner]);
    if (pending?.recent) throw new ApiError(429, "Vui lòng chờ vài giây trước khi đăng nhập lại.");
    await client.query("INSERT INTO chatgpt_host(host_id) VALUES($1) ON CONFLICT DO NOTHING", ["urn:uuid:" + randomUUID()]);
    const { rows: [host] } = await client.query<{ host_id: string }>("SELECT host_id FROM chatgpt_host WHERE singleton");
    const state = randomBytes(32).toString("base64url"), verifier = randomBytes(32).toString("base64url"), nonce = randomBytes(32).toString("base64url");
    const redirect = new URL("/auth/callback", process.env.BETTER_AUTH_URL).href;
    const secret = sealChatgpt(owner, "pending", { verifier, nonce, redirect, client: connection.client_id, subject: connection.subject });
    await client.query(`INSERT INTO chatgpt_authorization(owner_id,state_hash,connection_id,secret,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '10 minutes') ON CONFLICT(owner_id) DO UPDATE
      SET state_hash=$2,connection_id=$3,secret=$4,consumed=false,expires_at=excluded.expires_at`, [owner, digest(state), connection.id, secret]);
    const url = new URL(issuer + "/api/accounts/authorize");
    const params: Record<string, string> = { client_id: connection.client_id ?? "dynamic_agent_client", ext_agent_host_id: host.host_id,
      response_type: "code", redirect_uri: redirect, scope: scopes, resource, state, nonce, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url") };
    if (!connection.client_id) params.agent_name_hint = "VietCareer AI";
    if (connection.tokens) {
      const tokens = tokenSchema.parse(openChatgpt(owner, connection.id, connection.tokens));
      if (tokens.id_token) params.id_token_hint = tokens.id_token;
      if (connection.email) params.login_hint = connection.email;
    }
    url.search = new URLSearchParams(params).toString();
    return { url: url.href };
  });
}

export async function completeChatgpt(owner: string, params: URLSearchParams) {
  requireLocal();
  const state = z.string().min(20).max(128).parse(params.get("state"));
  const { rows: [row] } = await db().query<{ connection_id: string; secret: string }>(`UPDATE chatgpt_authorization SET consumed=true
    WHERE owner_id=$1 AND state_hash=$2 AND expires_at>now() AND NOT consumed RETURNING connection_id,secret`, [owner, digest(state)]);
  if (!row) throw new ApiError(409, "Phiên kết nối đã hết hạn hoặc không thuộc tài khoản đang đăng nhập. Hãy bắt đầu lại.");
  if (params.has("error")) throw new ApiError(403, "Chưa được cấp quyền dùng gói ChatGPT. Với Business, hãy nhờ quản trị viên cho phép VietCareer AI.");
  const pending = openChatgpt(owner, "pending", row.secret) as Pending;
  const client = pending.client ?? z.string().min(1).max(256).parse(params.get("client_id"));
  if (client === "dynamic_agent_client" || (pending.client && params.has("client_id") && params.get("client_id") !== client)) throw failure();
  // Keep an issued registration even if this one-time code cannot be exchanged.
  await db().query("UPDATE chatgpt_connection SET client_id=$3 WHERE owner_id=$1 AND id=$2 AND (client_id IS NULL OR client_id=$3)", [owner, row.connection_id, client]);
  const tokens = await exchange({ grant_type: "authorization_code", client_id: client,
    code: z.string().min(1).max(4096).parse(params.get("code")), code_verifier: pending.verifier, redirect_uri: pending.redirect });
  if (!tokens.id_token) throw failure();
  const identity = await validateChatgptIdentity(tokens.id_token, client, pending.nonce, pending.subject);
  await transaction(async connection => {
    await connection.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [owner]);
    const { rowCount } = await connection.query(`DELETE FROM chatgpt_authorization
      WHERE owner_id=$1 AND state_hash=$2 AND consumed AND expires_at>now()`, [owner, digest(state)]);
    if (!rowCount) throw new ApiError(409, "Một thao tác kết nối mới hơn đã thay thế phiên này. Hãy dùng phiên mới nhất.");
    await cancelConnectionTasks(connection, owner);
    await connection.query("UPDATE chatgpt_connection SET active=false WHERE owner_id=$1", [owner]);
    await connection.query(`UPDATE chatgpt_connection SET subject=$3,email=$4,tokens=$5,scopes=$6,
      expires_at=now()+$7*interval '1 second',active=true WHERE owner_id=$1 AND id=$2`,
    [owner, row.connection_id, identity.subject, identity.email, sealChatgpt(owner, row.connection_id, tokens), scopeList(tokens.scope), tokens.expires_in]);
  });
}

export async function chatgptCredentials(owner: string, id: string, requireActive = true) {
  requireLocal();
  return transaction(async client => {
    const { rows: [row] } = await client.query<Connection>("SELECT * FROM chatgpt_connection WHERE owner_id=$1 AND id=$2 FOR UPDATE", [owner, id]);
    if (!row || (requireActive && !row.active) || !row.tokens || !row.client_id || !row.subject) throw new ApiError(409, "Kết nối ChatGPT đã ngắt. Hãy đăng nhập lại.");
    if (!canInvoke(row.scopes)) throw new ApiError(403, "Gói ChatGPT chưa được cấp quyền cho VietCareer. Hãy nhờ quản trị viên Business kiểm tra External access.");
    let tokens = tokenSchema.parse(openChatgpt(owner, id, row.tokens));
    if (!row.expires_at || row.expires_at.getTime() <= Date.now() + 60_000) {
      const earliest = typeof tokens.earliest_refresh_at === "number" ? tokens.earliest_refresh_at * 1000
        : tokens.earliest_refresh_at ? Date.parse(tokens.earliest_refresh_at) : 0;
      if (earliest > Date.now()) {
        if (row.expires_at && row.expires_at.getTime() > Date.now()) return { accessToken: tokens.access_token, model: row.model };
        throw new ApiError(409, "ChatGPT chưa cho phép làm mới phiên. Vui lòng đợi hoặc đăng nhập lại.");
      }
      if (!tokens.refresh_token) throw new ApiError(409, "Kết nối ChatGPT hết hạn. Hãy đăng nhập lại.");
      const refreshed = await exchange({ grant_type: "refresh_token", client_id: row.client_id, refresh_token: tokens.refresh_token });
      if (!refreshed.refresh_token || !canInvoke(scopeList(refreshed.scope))) throw failure();
      if (refreshed.id_token) await validateChatgptIdentity(refreshed.id_token, row.client_id, undefined, row.subject);
      tokens = { ...refreshed, id_token: refreshed.id_token ?? tokens.id_token };
      await client.query(`UPDATE chatgpt_connection SET tokens=$3,scopes=$4,expires_at=now()+$5*interval '1 second'
        WHERE owner_id=$1 AND id=$2`, [owner, id, sealChatgpt(owner, id, tokens), scopeList(tokens.scope), tokens.expires_in]);
    }
    return { accessToken: tokens.access_token, model: row.model };
  });
}
export async function chatgptModels(owner: string, id: string) {
  const { accessToken } = await chatgptCredentials(owner, id, false);
  const payload = await chatgptJson(await fetch(resource + "/models", { redirect: "error", signal: AbortSignal.timeout(5_000),
    headers: { Authorization: "Bearer " + accessToken } }));
  const models = z.object({ models: z.array(z.object({ slug: z.string().min(1).max(200), display_name: z.string().max(200), visibility: z.string() })).max(500) }).parse(payload);
  return models.models.filter(model => model.visibility === "list").map(model => ({ id: model.slug, name: model.display_name }));
}
export async function selectChatgpt(owner: string, id: string, model?: string) {
  requireLocal();
  if (model && !(await chatgptModels(owner, id)).some(item => item.id === model)) throw new ApiError(422, "Model không nằm trong danh sách của tài khoản ChatGPT này.");
  return transaction(async client => {
    await client.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [owner]);
    const { rowCount } = await client.query("SELECT 1 FROM chatgpt_connection WHERE owner_id=$1 AND id=$2 AND tokens IS NOT NULL", [owner, id]);
    if (!rowCount) throw new ApiError(404, "Hãy đăng nhập lại kết nối đã chọn.");
    await cancelConnectionTasks(client, owner);
    await client.query("DELETE FROM chatgpt_authorization WHERE owner_id=$1", [owner]);
    await client.query("UPDATE chatgpt_connection SET active=false WHERE owner_id=$1", [owner]);
    await client.query("UPDATE chatgpt_connection SET active=true,model=coalesce($3,model) WHERE owner_id=$1 AND id=$2", [owner, id, model ?? null]);
    return { saved: true };
  });
}
export async function disconnectChatgpt(owner: string, id: string) {
  requireLocal();
  const row = await transaction(async client => {
    await client.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [owner]);
    const { rows: [row] } = await client.query<Connection>("SELECT * FROM chatgpt_connection WHERE owner_id=$1 AND id=$2 FOR UPDATE", [owner, id]);
    if (!row) throw new ApiError(404, "Không tìm thấy kết nối.");
    await cancelConnectionTasks(client, owner, id);
    await client.query("DELETE FROM chatgpt_authorization WHERE owner_id=$1 AND connection_id=$2", [owner, id]);
    await client.query("UPDATE chatgpt_connection SET tokens=NULL,scopes='{}',expires_at=NULL WHERE owner_id=$1 AND id=$2", [owner, id]);
    return row;
  });
  if (!row.tokens) return { remoteRevoked: true };
  try {
    const tokens = tokenSchema.parse(openChatgpt(owner, id, row.tokens));
    if (!tokens.refresh_token || !row.client_id) return { remoteRevoked: false };
    const response = await fetch(issuer + "/api/accounts/oauth/revoke", { method: "POST", redirect: "error", signal: AbortSignal.timeout(3_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: tokens.refresh_token, token_type_hint: "refresh_token", client_id: row.client_id }) });
    await response.body?.cancel(); return { remoteRevoked: response.status === 200 };
  } catch { return { remoteRevoked: false }; }
}
export async function selectApiProvider(owner: string) {
  return transaction(async client => {
    await client.query("SELECT owner_id FROM workspace_settings WHERE owner_id=$1 FOR UPDATE", [owner]);
    await cancelConnectionTasks(client, owner);
    await client.query("DELETE FROM chatgpt_authorization WHERE owner_id=$1", [owner]);
    await client.query("UPDATE chatgpt_connection SET active=false WHERE owner_id=$1", [owner]);
    return { saved: true };
  });
}
export async function chatgptReadiness(owner: string, client: Pick<import("pg").PoolClient, "query"> = db()) {
  const { rows: [row] } = await client.query<Pick<Connection, "id" | "model" | "tokens" | "scopes">>(
    "SELECT id,model,tokens,scopes FROM chatgpt_connection WHERE owner_id=$1 AND active", [owner]);
  if (!row) return null;
  const ready = chatgptAvailable() && Boolean(row.tokens && row.model && canInvoke(row.scopes));
  return { ready, provider: "Gói ChatGPT", model: row.model, connectionId: row.id,
    message: ready ? "Đã kết nối gói ChatGPT. Quyền chạy model được xác nhận khi xử lý; không tự chuyển sang API trả phí."
      : "Mở Cài đặt để đăng nhập, cấp quyền dùng gói và chọn model ChatGPT." };
}
