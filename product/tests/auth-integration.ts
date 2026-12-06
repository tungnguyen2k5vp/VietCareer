import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auth } from "../src/lib/auth";
import { authOrigin, demoDomain, digest } from "../src/lib/auth-policy";
import { db } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
const directory = await mkdtemp(join(tmpdir(), "vietcareer-recovery-"));
process.env.RECOVERY_TEST_OUTBOX = join(directory, "outbox.jsonl");
const email = `${randomUUID()}@example.invalid`;
const password = randomUUID();
const nextPassword = randomUUID();
const accounts: string[] = [];
const codes = Array.from({ length: 2 }, () => randomBytes(32).toString("base64url"));
const [code, expired] = codes;
const origin = authOrigin();
const request = (path: string, data: unknown, cookie = "") => new Request(origin + path, {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify(data),
});
const submit = (path: string, data: unknown, cookie?: string) => auth().handler(request("/api/auth" + path, data, cookie));
const signup = (inviteCode?: string, address = email) => submit("/sign-up/email", {
  name: "Fixture", email: address, password, inviteCode,
});
const cookieOf = (response: Response) => response.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");

try {
  process.env.SIGNUP_MODE = "closed";
  assert.equal((await signup()).status, 403);
  process.env.SIGNUP_MODE = "invite";
  assert.equal((await signup()).status, 403);
  await db().query(`INSERT INTO signup_invite(code_hash,expires_at)
    VALUES($1,now()+interval '1 hour'),($2,now()-interval '1 hour')`, codes.map(digest));
  assert.equal((await signup(expired)).status, 403);
  const [a, b] = await Promise.all([signup(code), signup(code, `${randomUUID()}@example.invalid`)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 403]);
  const signed = a.ok ? a : b;
  const { user } = await signed.json();
  accounts.push(user.id);
  assert.equal((await db().query(`SELECT "demoExpiresAt" AS expiry FROM "user" WHERE id=$1`, accounts)).rows[0].expiry, null);
  assert.equal((await signup(code)).status, 403);
  process.env.SIGNUP_MODE = "closed";
  assert.equal((await submit("/sign-in/email", { email: user.email, password })).status, 200);
  process.env.SIGNUP_MODE = "open";
  assert.equal((await signup(undefined, `forged@${demoDomain}`)).status, 403);

  const forgot = (address: string) => submit("/request-password-reset", { email: address, redirectTo: "/dat-lai-mat-khau" });
  assert.deepEqual(await (await forgot(user.email)).json(), await (await forgot(`${randomUUID()}@example.invalid`)).json());
  const getUrls = async () => (await readFile(process.env.RECOVERY_TEST_OUTBOX!, "utf8")).trim().split("\n")
    .map((entry) => new URL(JSON.parse(entry).url));
  const [url] = await getUrls();
  const callback = await auth().handler(new Request(url));
  assert.equal(callback.status, 302);
  const destination = new URL(callback.headers.get("location")!);
  assert.equal(destination.pathname, "/dat-lai-mat-khau");
  const token = destination.searchParams.get("token");
  assert.ok(token);
  const attempts = await Promise.all([1, 2].map(() => submit("/reset-password", { token, newPassword: nextPassword })));
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 400]);
  const session = await auth().handler(new Request(origin + "/api/auth/get-session", { headers: { Cookie: cookieOf(signed) } }));
  assert.equal(await session.json(), null);
  assert.equal((await submit("/sign-in/email", { email: user.email, password })).status, 401);
  assert.equal((await submit("/sign-in/email", { email: user.email, password: nextPassword })).status, 200);
  await forgot(user.email);
  const token2 = (await getUrls()).at(-1)!.pathname.split("/").at(-1)!;
  await db().query(`UPDATE verification SET "expiresAt"=now()-interval '1 minute' WHERE identifier=$1`, [`reset-password:${token2}`]);
  assert.equal((await submit("/reset-password", { token: token2, newPassword: password })).status, 400);
  await forgot(user.email);
  await forgot(user.email);
  assert.equal((await forgot(user.email)).status, 429);

  const demoRequest = request("/api/demo", {});
  const created = await fetch(demoRequest);
  assert.equal(created.status, 200);
  const { user: demo } = await created.json();
  accounts.push(demo.id);
  const { rows: [lifetime] } = await db().query(`SELECT u."demoExpiresAt" AS expiry, w.mode,
    s."expiresAt" AS session_expiry FROM "user" u JOIN workspace_settings w ON w.owner_id=u.id
    JOIN session s ON s."userId"=u.id WHERE u.id=$1`, [demo.id]);
  assert.equal(lifetime.mode, "demo");
  assert.ok(lifetime.expiry.getTime() > Date.now());
  assert.equal(lifetime.expiry.getTime(), lifetime.session_expiry.getTime());
  const workspace = async (cookie: string) => fetch(origin + "/api/workspace", { headers: { Cookie: cookie } });
  assert.equal((await workspace(cookieOf(created))).status, 200);
  // A client may drop the remember-me cookie. The server must still cap the session.
  await workspace(cookieOf(created).split("; ").find((cookie) => cookie.includes("session_token"))!);
  const refreshed = await db().query(`SELECT "expiresAt" AS expiry FROM session WHERE "userId"=$1`, [demo.id]);
  assert.equal(refreshed.rows[0].expiry.getTime(), lifetime.expiry.getTime());
  const signOut = await fetch(request("/api/auth/sign-out", {}, cookieOf(created)));
  assert.equal(signOut.status, 200);
  assert.equal((await workspace(cookieOf(created))).status, 401);
  const signIn = await fetch(request("/api/auth/sign-in/email", { email: user.email, password: nextPassword }));
  assert.equal((await (await workspace(cookieOf(signIn))).json()).mode, "live");
  const protectedLegacy = randomUUID();
  accounts.push(protectedLegacy);
  await db().query(`INSERT INTO "user"(id,name,email,"createdAt","updatedAt")
    VALUES($1,'Legacy fixture',$2,now()-interval '7 days',now())`, [protectedLegacy, `demo-${protectedLegacy}@example.invalid`]);
  await db().query("INSERT INTO workspace_settings(owner_id,mode) VALUES($1,'demo')", [protectedLegacy]);
  await db().query(`UPDATE "user" SET "demoExpiresAt"=now()-interval '1 minute' WHERE id=$1`, [demo.id]);
  for (const expected of [1, 0]) {
    assert.match(execFileSync(process.execPath, ["--import", "tsx", "scripts/beta.ts", "cleanup"], { encoding: "utf8" }),
      new RegExp(`dọn ${expected} tài khoản`));
  }
  assert.equal((await db().query(`SELECT 1 FROM "user" WHERE id=ANY($1::text[])`, [accounts])).rowCount, 2);
  assert.equal((await db().query("SELECT 1 FROM account_deletion WHERE owner_id=$1", [demo.id])).rowCount, 1);
  console.log("Signup, concurrent invite redemption, recovery token lifecycle, rate limit, isolated demo sessions and idempotent demo cleanup passed.");
} finally {
  await db().query(`DELETE FROM verification WHERE value=ANY($1::text[])`, [accounts]);
  await db().query(`DELETE FROM "user" WHERE id=ANY($1::text[])`, [accounts]);
  await db().query("DELETE FROM account_deletion WHERE owner_id=ANY($1::text[])", [accounts]);
  await db().query("DELETE FROM signup_invite WHERE code_hash=ANY($1::text[])", [codes.map(digest)]);
  await db().end();
  await rm(process.env.RECOVERY_TEST_OUTBOX!, { force: true });
  await rmdir(directory);
}
