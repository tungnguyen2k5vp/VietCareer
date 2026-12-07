import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { SignJWT, generateKeyPair, exportJWK } from "jose";
import { db } from "../src/lib/db";
import { chatgptCredentials, chatgptModels, chatgptReadiness, chatgptStatus, completeChatgpt, disconnectChatgpt,
  openChatgpt, sealChatgpt, selectApiProvider, selectChatgpt, startChatgpt, validateChatgptIdentity } from "../src/lib/chatgpt";
import { exportData, mutate, workspace } from "../src/lib/store";
import { reserveProvider, releaseProvider } from "../src/lib/task-policy";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
assert.equal(process.env.CHATGPT_PLAN_ENABLED, "1");
assert.equal((await db().query("SELECT 1 FROM provider_budget")).rowCount, 0, "Use a fresh fixture database");
const issuer = "https://auth.openai.com", scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = { ...await exportJWK(publicKey), kid: "fixture", alg: "RS256", use: "sig" };
const originalFetch = globalThis.fetch, owners: string[] = [];
let worker: ChildProcess | undefined;
let refreshes = 0, exchanges = 0, revokes = 0, holdExchange: Promise<void> | undefined;
let tokenScope = scopes, revokeStatus = 200;
const grants = new Map<string, { nonce: string; client: string; subject: string }>();
async function idToken(client: string, nonce?: string, subject = "subject-a", overrides: Record<string, unknown> = {}) {
  return new SignJWT({ email: "same-email@example.invalid", nonce, ...overrides }).setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .setIssuer(issuer).setAudience(client).setSubject(subject).setExpirationTime("1h").sign(privateKey);
}
globalThis.fetch = async (input, options) => {
  const url = String(input);
  if (url === issuer + "/.well-known/jwks.json") return Response.json({ keys: [jwk] });
  if (url === issuer + "/api/accounts/oauth/token") {
    const form = new URLSearchParams(String(options?.body));
    assert.equal(form.get("resource"), "https://api.openai.com/v1");
    assert.equal(form.get("scope"), null);
    if (form.get("grant_type") === "authorization_code") {
      exchanges++;
      const grant = grants.get(form.get("code")!); assert.ok(grant);
      assert.equal(form.get("client_id"), grant.client);
      const pending = await db().query("SELECT owner_id,secret FROM chatgpt_authorization");
      const stored = pending.rows.map(row => openChatgpt(row.owner_id, "pending", row.secret) as { nonce: string; verifier: string; redirect: string })
        .find(value => value.nonce === grant.nonce);
      assert.ok(stored); assert.equal(form.get("code_verifier"), stored.verifier); assert.equal(form.get("redirect_uri"), stored.redirect);
      if (holdExchange) await holdExchange;
      return Response.json({ access_token: "synthetic-access", refresh_token: "synthetic-refresh", token_type: "Bearer", expires_in: 3600,
        scope: tokenScope, id_token: await idToken(grant.client, grant.nonce, grant.subject) });
    }
    refreshes++; await wait(30);
    assert.equal(form.get("refresh_token"), "synthetic-refresh");
    return Response.json({ access_token: "synthetic-rotated", refresh_token: "synthetic-refresh-next", token_type: "Bearer", expires_in: 3600, scope: scopes });
  }
  if (url === "https://api.openai.com/v1/models") return Response.json({ models: [
    { slug: "account-model", display_name: "Model tài khoản", visibility: "list" },
    { slug: "hidden-model", display_name: "Hidden", visibility: "hidden" },
  ] });
  if (url === issuer + "/api/accounts/oauth/revoke") { revokes++; return new Response(null, { status: revokeStatus }); }
  throw new Error("Unexpected network call in isolated fixture");
};
async function account() {
  const owner = randomUUID(); owners.push(owner);
  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt") VALUES($1,'Fixture',$2,now(),now())`, [owner, owner + "@example.invalid"]);
  const p = await mutate(owner, { action: "save_profile", profile: { displayName: "Fixture", email: "", phone: "", location: "", headline: "",
    targetRole: "", workPreference: "", salaryExpectation: "", links: "", claims: [
      { id: randomUUID(), kind: "skill", text: "TypeScript", source: "user_stated", confirmed: true },
    ] } });
  const j = await mutate(owner, { action: "save_job", title: "Fixture", company: "Fixture", description: "TypeScript", url: "", locationRaw: "", workMode: "", salaryRaw: "" });
  assert.ok(p && "profile" in p && j && "job" in j);
  return { owner, profile: p.profile, job: j.job };
}
async function attempt(owner: string, selected?: string, client = "oaiapp_" + randomUUID(), subject = "subject-a") {
  await db().query("UPDATE chatgpt_authorization SET expires_at=now()+interval '9 minutes' WHERE owner_id=$1", [owner]);
  const url = new URL((await startChatgpt(owner, selected)).url);
  assert.equal(url.origin, issuer); assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), process.env.BETTER_AUTH_URL + "/auth/callback");
  const { rows: [pending] } = await db().query("SELECT connection_id,secret FROM chatgpt_authorization WHERE owner_id=$1", [owner]);
  const secret = openChatgpt(owner, "pending", pending.secret) as { verifier: string };
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(secret.verifier).digest("base64url"));
  const code = randomUUID(); grants.set(code, { nonce: url.searchParams.get("nonce")!, client, subject });
  return { id: pending.connection_id as string, url, client, params: new URLSearchParams({ code, state: url.searchParams.get("state")!, client_id: client }) };
}
async function enqueue(a: Awaited<ReturnType<typeof account>>) {
  const result = await mutate(a.owner, { action: "enqueue", kind: "evaluate_fit", jobId: a.job.id,
    profileVersion: a.profile.version, language: "vi", idempotencyKey: randomUUID() });
  assert.ok(result && "task" in result && result.task); return result.task;
}
try {
  const a = await account(), b = await account();
  const first = await attempt(a.owner);
  const firstHost = first.url.searchParams.get("ext_agent_host_id");
  assert.equal(first.url.searchParams.get("client_id"), "dynamic_agent_client");
  await assert.rejects(completeChatgpt(b.owner, first.params), { status: 409 });
  await assert.rejects(completeChatgpt(a.owner, new URLSearchParams({ state: "x".repeat(32), code: "wrong" })), { status: 409 });
  await completeChatgpt(a.owner, first.params);
  await assert.rejects(completeChatgpt(a.owner, first.params), { status: 409 });
  assert.equal(exchanges, 1);
  assert.deepEqual(await chatgptModels(a.owner, first.id), [{ id: "account-model", name: "Model tài khoản" }]);
  await assert.rejects(chatgptCredentials(b.owner, first.id), { status: 409 });
  await assert.rejects(selectChatgpt(b.owner, first.id), { status: 404 });
  await assert.rejects(selectChatgpt(a.owner, first.id, "hidden-model"), { status: 422 });
  await selectChatgpt(a.owner, first.id, "account-model");
  assert.equal((await chatgptReadiness(a.owner))?.ready, true);

  const token = await idToken(first.client, "nonce");
  await assert.rejects(validateChatgptIdentity(token, "wrong-audience", "nonce"));
  await assert.rejects(validateChatgptIdentity(token, first.client, "wrong-nonce"));
  await assert.rejects(validateChatgptIdentity(token, first.client, "nonce", "wrong-subject"));
  const wrongIssuer = await new SignJWT({ nonce: "nonce" }).setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .setIssuer("https://other.invalid").setAudience(first.client).setSubject("subject-a").setExpirationTime("1h").sign(privateKey);
  await assert.rejects(validateChatgptIdentity(wrongIssuer, first.client, "nonce"));
  const expiredToken = await new SignJWT({ nonce: "nonce" }).setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .setIssuer(issuer).setAudience(first.client).setSubject("subject-a").setExpirationTime(0).sign(privateKey);
  await assert.rejects(validateChatgptIdentity(expiredToken, first.client, "nonce"));

  const task = await enqueue(a);
  const { rows: [snapshot] } = await db().query("SELECT input FROM task_run WHERE owner_id=$1 AND id=$2", [a.owner, task.id]);
  assert.deepEqual(snapshot.input.chatgpt, { id: first.id, model: "account-model" });
  const exported = JSON.stringify(await exportData({ id: a.owner, name: "Fixture", email: "fixture@example.invalid" }));
  assert.ok(exported.includes(a.profile.claims[0].id));
  assert.ok(!exported.includes("synthetic-access")); assert.ok(!exported.includes("synthetic-refresh"));
  assert.ok(!JSON.stringify(await chatgptStatus(a.owner)).includes("synthetic-refresh"));
  const { rows: [raw] } = await db().query("SELECT tokens FROM chatgpt_connection WHERE owner_id=$1 AND id=$2", [a.owner, first.id]);
  assert.ok(!raw.tokens.includes("synthetic-access"));

  const lease = randomUUID();
  await db().query(`UPDATE task_run SET status='running',attempt=1,lease_token=$3,lease_until=now()+interval '20 seconds',
    execution_deadline=now()+interval '1 minute' WHERE owner_id=$1 AND id=$2`, [a.owner, task.id, lease]);
  await reserveProvider({ owner_id: a.owner, id: task.id, lease_token: lease },
    { inputBytes: 500, maxOutputTokens: null, meter: "chatgpt_plan", provider: "Gói ChatGPT", model: "account-model" });
  const { rows: [budget] } = await db().query("SELECT requests,tokens,plan_requests FROM provider_budget");
  assert.equal(budget.plan_requests, 1); assert.equal(budget.tokens, "0");
  await releaseProvider(lease);

  const stored = openChatgpt(a.owner, first.id, raw.tokens) as Record<string, unknown>;
  await db().query("UPDATE chatgpt_connection SET tokens=$3,expires_at=now()+interval '10 seconds' WHERE owner_id=$1 AND id=$2",
    [a.owner, first.id, sealChatgpt(a.owner, first.id, { ...stored, earliest_refresh_at: Math.ceil(Date.now() / 1000) + 60 })]);
  assert.equal((await chatgptCredentials(a.owner, first.id)).accessToken, "synthetic-access"); assert.equal(refreshes, 0);
  await db().query("UPDATE chatgpt_connection SET expires_at=now()-interval '1 second' WHERE owner_id=$1 AND id=$2", [a.owner, first.id]);
  await assert.rejects(chatgptCredentials(a.owner, first.id), { status: 409 }); assert.equal(refreshes, 0);
  await db().query("UPDATE chatgpt_connection SET tokens=$3 WHERE owner_id=$1 AND id=$2", [a.owner, first.id, raw.tokens]);
  const credentials = await Promise.all(Array.from({ length: 4 }, () => chatgptCredentials(a.owner, first.id)));
  assert.equal(refreshes, 1); assert.ok(credentials.every(item => item.accessToken === "synthetic-rotated"));
  const second = await attempt(a.owner);
  assert.equal(second.url.searchParams.get("ext_agent_host_id"), firstHost);
  await completeChatgpt(a.owner, second.params);
  assert.equal((await chatgptStatus(a.owner)).connections.length, 2, "same email stays separate across issued registrations");
  assert.equal((await db().query("SELECT status FROM task_run WHERE id=$1", [task.id])).rows[0].status, "cancelled");
  await selectChatgpt(a.owner, first.id, "account-model"); // Inactive registrations can list models and switch back.
  const returning = await attempt(a.owner, first.id, first.client);
  assert.equal(returning.url.searchParams.get("client_id"), first.client);
  assert.equal(returning.url.searchParams.get("agent_name_hint"), null);
  await assert.rejects(completeChatgpt(a.owner, new URLSearchParams({ ...Object.fromEntries(returning.params), client_id: "other" })), { status: 502 });

  const late = await attempt(a.owner, second.id, second.client);
  let release!: () => void;
  holdExchange = new Promise<void>(resolve => { release = resolve; });
  const old = completeChatgpt(a.owner, late.params); const oldResult = assert.rejects(old, { status: 409 });
  await wait(50);
  const newer = await attempt(a.owner, first.id, first.client);
  release(); holdExchange = undefined; await oldResult;
  await completeChatgpt(a.owner, newer.params);
  assert.equal((await chatgptStatus(a.owner)).connections.find(item => item.active)?.id, first.id);

  const workerTask = await enqueue(a);
  worker = spawn(process.execPath, ["--import", "tsx", "--import", "./tests/chatgpt-worker-fixture.ts", "scripts/worker.ts"], {
    env: { ...process.env, VC_CHATGPT_WORKER_FIXTURE: "1" }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let workerLogs = ""; worker.stdout?.on("data", chunk => { workerLogs += chunk; }); worker.stderr?.on("data", chunk => { workerLogs += chunk; });
  let done = false;
  for (let i = 0; i < 150; i++) {
    const { rows: [run] } = await db().query("SELECT status FROM task_run WHERE owner_id=$1 AND id=$2", [a.owner, workerTask.id]);
    if (run.status === "completed") { done = true; break; }
    assert.ok(!["failed", "cancelled"].includes(run.status), "Worker fixture did not complete");
    await wait(100);
  }
  assert.ok(done, "Worker fixture timed out");
  const { rows: [usage] } = await db().query("SELECT input_tokens,output_tokens,provider,outcome FROM usage_ledger WHERE owner_id=$1 AND task_id=$2", [a.owner, workerTask.id]);
  assert.deepEqual(usage, { input_tokens: 11, output_tokens: 7, provider: "Gói ChatGPT", outcome: "completed" });
  worker.kill("SIGTERM"); await once(worker, "exit"); worker = undefined;
  assert.ok(!workerLogs.includes("synthetic-access") && !workerLogs.includes("synthetic-refresh"));

  tokenScope = "openid profile email";
  const denied = await attempt(b.owner); await completeChatgpt(b.owner, denied.params);
  await assert.rejects(chatgptCredentials(b.owner, denied.id), { status: 403 });
  await assert.rejects(enqueue(b), { status: 503 }); tokenScope = scopes;
  const mismatch = await attempt(a.owner, first.id, first.client, "other-subject");
  await assert.rejects(completeChatgpt(a.owner, mismatch.params), { status: 502 });
  await assert.rejects(disconnectChatgpt(b.owner, first.id), { status: 404 });
  revokeStatus = 503;
  assert.equal((await disconnectChatgpt(a.owner, first.id)).remoteRevoked, false);
  assert.equal((await chatgptReadiness(a.owner))?.ready, false);
  await assert.rejects(enqueue(a), { status: 503 }, "disconnect never falls back to an API key");
  assert.equal(revokes, 1);
  await selectApiProvider(a.owner); assert.equal(await chatgptReadiness(a.owner), null);
  assert.equal((await workspace({ id: b.owner, name: "Fixture", email: "fixture@example.invalid" })).ai.provider, "Gói ChatGPT");
  console.log("ChatGPT fixture passed: PKCE/state/JWT, callback race, tenant isolation, encrypted tokens, snapshot, plan budget, refresh rotation, switching and disconnect.");
} finally {
  if (worker && worker.exitCode === null) { worker.kill("SIGTERM"); await once(worker, "exit"); }
  globalThis.fetch = originalFetch;
  for (const owner of owners) await db().query('DELETE FROM "user" WHERE id=$1', [owner]);
  await db().end();
}
