import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { db } from "../src/lib/db";
import { auth } from "../src/lib/auth";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
const baseURL = process.env.BETTER_AUTH_URL!;
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
const page = await context.newPage(), errors: string[] = [];
page.on("pageerror", error => errors.push(error.message));
const email = `siwc-${randomUUID()}@example.invalid`, password = randomUUID() + "Aa1!";
const first = randomUUID(), second = randomUUID();
let modelsAvailable = false, active = false;
const metadata = () => ({ enabled: true, connections: [
  { id: first, label: "cung-email-workspace-business@example.invalid", registration: "workspaceA", connected: true, planAllowed: true, model: active ? "account-model" : "", active },
  { id: second, label: "cung-email-workspace-business@example.invalid", registration: "workspaceB", connected: true, planAllowed: false, model: "", active: false },
] });
try {
  // Provision the fixture internally so this suite does not spend the shared HTTP signup allowance.
  const signup = await auth().api.signUpEmail({ headers: new Headers({ origin: baseURL }),
    body: { name: "Fixture ChatGPT", email, password }, asResponse: true });
  assert.equal(signup.status, 200);
  const user = (await signup.json()).user;
  const login = await context.request.post("/api/auth/sign-in/email", { headers: { origin: baseURL }, data: { email, password } });
  assert.equal(login.status(), 200);
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: "Continue with ChatGPT", exact: true }).waitFor();
  const connect = await context.request.post("/api/chatgpt", { headers: { origin: baseURL, "X-Workspace-Owner": user.id }, data: { action: "connect" } });
  assert.equal(connect.status(), 200);
  const url = new URL((await connect.json()).url);
  assert.equal(url.origin, "https://auth.openai.com");
  const rejected = await context.request.post("/api/chatgpt", { headers: { origin: "https://other.invalid" }, data: { action: "connect" } });
  assert.equal(rejected.status(), 403);
  const otherOwner = await context.request.get("/api/chatgpt", { headers: { "X-Workspace-Owner": "wrong-owner" } });
  assert.equal(otherOwner.status(), 409);
  const denied = await context.request.get("/auth/callback?" + new URLSearchParams({ state: url.searchParams.get("state")!, error: "access_denied" }), { maxRedirects: 0 });
  assert.equal(denied.status(), 303); assert.equal(denied.headers()["referrer-policy"], "no-referrer");
  assert.equal(denied.headers()["cache-control"], "no-store"); assert.match(denied.headers().location, /chatgpt=permission$/);
  await page.goto(denied.headers().location);
  await page.getByRole("alert").filter({ hasText: "Chưa được cấp quyền dùng gói" }).waitFor();
  assert.ok(!page.url().includes("state="));

  // UI fixtures intercept local metadata only. No browser request goes to OpenAI.
  await page.route("**/api/chatgpt*", async route => {
    const request = route.request();
    if (request.method() === "POST") {
      const input = request.postDataJSON(); assert.equal(input.action, "select"); assert.equal(input.id, first); assert.equal(input.model, "account-model");
      active = true; await route.fulfill({ json: { saved: true } }); return;
    }
    if (new URL(request.url()).searchParams.has("models")) {
      await route.fulfill(modelsAvailable ? { json: { models: [{ id: "account-model", name: "Model từ gói của bạn" }] } }
        : { status: 502, json: { error: "Chưa tải được model. Kiểm tra kết nối rồi thử lại." } }); return;
    }
    await route.fulfill({ json: metadata() });
  });
  await page.route("**/api/workspace", async route => {
    const response = await route.fetch(), data = await response.json();
    if (active) data.ai = { ready: true, provider: "Gói ChatGPT", model: "account-model", connectionId: first,
      message: "Đã kết nối gói ChatGPT. Quyền chạy model được xác nhận khi xử lý; không tự chuyển sang API trả phí." };
    else data.ai = { ready: false, provider: "OpenAI-compatible", model: "", message: "Missing server configuration" };
    await route.fulfill({ json: data });
  });
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: "Tải lại model" }).waitFor();
  await page.getByText("Chưa có kết nối AI sẵn sàng. Hãy chọn phương thức kết nối và model.", { exact: true }).waitFor();
  modelsAvailable = true; await page.getByRole("button", { name: "Tải lại model" }).click();
  await page.getByLabel("Model từ tài khoản ChatGPT").selectOption("account-model");
  await page.getByRole("button", { name: "Lưu model và sử dụng" }).click();
  await page.getByRole("status").filter({ hasText: "Đã lưu model" }).waitFor();
  const selector = page.getByLabel("Kết nối đã lưu");
  assert.equal(await selector.locator("option").count(), 2);
  await selector.selectOption(second);
  await page.getByText("Đã đăng nhập nhưng chưa có quyền dùng gói.", { exact: false }).waitFor();
  assert.equal(await page.getByLabel("Model từ tài khoản ChatGPT").count(), 0);
  await selector.selectOption(first);
  await page.getByLabel("Model từ tài khoản ChatGPT").selectOption("account-model");
  await page.getByText("Quyền Business và giới hạn hiện tại", { exact: true }).click();
  await mkdir(".local/screenshots", { recursive: true });
  for (const [width, height, name] of [[1440, 1000, "desktop"], [820, 1000, "tablet"], [390, 844, "mobile"]] as const) {
    await page.setViewportSize({ width, height }); await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} horizontal overflow`);
    const label = page.getByLabel("Kết nối đã lưu"); await label.focus();
    assert.ok(await label.evaluate(element => getComputedStyle(element).outlineStyle !== "none"));
    await page.screenshot({ path: `.local/screenshots/chatgpt-${name}.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log("ChatGPT browser passed: real connect/CSRF/owner/callback routes, denied permission, model retry, separate same-email registrations, keyboard and three viewport sizes.");
} finally {
  await context.request.post("/api/data", { headers: { origin: baseURL }, data: { action: "delete_account", confirmed: true } }).catch(() => undefined);
  await browser.close();
  await db().end();
}
