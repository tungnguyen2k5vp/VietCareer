import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { CatalogItem } from "../src/lib/catalog";
import type { Job, Workspace } from "../src/lib/contracts";
import { db } from "../src/lib/db";
import { jobHash } from "../src/lib/inputs";
import { requireTestDatabase } from "./test-database";

const origin = new URL(process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100").origin;
const owners: string[] = [];

const api = (path: string, cookie = "", body?: unknown, requestOrigin = origin) => fetch(origin + path, {
  headers: { Cookie: cookie, Origin: requestOrigin, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
  method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
});

async function json<T>(response: Response) {
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result.error ?? ""));
  return result as T;
}

async function signup(demo = false) {
  const response = await (demo ? api("/api/demo", "", {}) : api("/api/auth/sign-up/email", "", { name: "Catalog tester", email: randomUUID() + "@example.com", password: randomUUID() }));
  const { user } = await json<{ user: { id: string } }>(response);
  owners.push(user.id);
  return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
}

try {
  await requireTestDatabase();
  assert.equal((await api("/api/catalog")).status, 401);
  const live = await signup();
  const demo = await signup(true);
  const list = await json<{ jobs: CatalogItem[]; total: number; sources: { health: string }[] }>(await api("/api/catalog", demo));
  assert.ok(list.total > 0, "Populate the catalog before running this check");
  assert.ok(list.sources.some(({ health }) => health === "healthy"));
  assert.ok(list.jobs.every(({ country, description, sourceUrl }) => country === "VN" && description === undefined && sourceUrl.startsWith("https://")));
  const city = "TP. Hồ Chí Minh";
  const accent = await json<{ jobs: CatalogItem[]; total: number }>(await api("/api/catalog?" + new URLSearchParams({ q: "ho chi minh", city }), demo));
  assert.ok(accent.total > 0);
  assert.ok(accent.jobs.every((job) => job.city === city));
  const item = list.jobs[0];
  const detailPath = "/api/catalog/" + item.id;
  const savePath = detailPath + "/save";
  assert.equal((await api("/api/catalog/_", live)).status, 404);
  assert.equal((await api(savePath, demo, {})).status, 422);
  assert.equal((await api(savePath, live, {}, "https://example.invalid")).status, 403);
  const { job: detail } = await json<{ job: CatalogItem }>(await api(detailPath, live));
  assert.ok(detail.description);
  assert.equal(detail.id, item.id);
  const { job, duplicate } = await json<{ job: Job; duplicate: boolean }>(
    await api(savePath, live, { description: "Forged description" }));
  assert.equal(duplicate, false);
  assert.equal(job.provenance?.sourceId, item.sourceId);
  assert.equal(job.provenance?.sourceJobId, item.sourceJobId);
  assert.equal(job.provenance?.fetchedAt, detail.fetchedAt);
  assert.equal(job.contentHash, jobHash(job));
  assert.equal(job.description, detail.description);
  await json(await api("/api/data", live, { action: "update_job", id: job.id, version: job.version, status: job.status, notes: "Keep this note." }));
  const savedAgain = await json<{ job: Job; duplicate: boolean }>(await api(savePath, live, {}));
  assert.equal(savedAgain.duplicate, true);
  assert.equal(savedAgain.job.id, job.id);
  assert.equal(savedAgain.job.notes, "Keep this note.");
  const other = await json<Workspace>(await api("/api/workspace", demo));
  assert.ok(other.jobs.every(({ id }) => id !== job.id));
  console.log("Catalog integration passed");
} finally {
  if (owners.length) await db().query('DELETE FROM "user" WHERE id=ANY($1::text[])', [owners]);
  await db().end();
}
