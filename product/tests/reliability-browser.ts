import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Page } from "playwright";
import type { Artifact, Job, Profile, Resume, Task, Workspace } from "../src/lib/contracts";
import { db } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

assert.ok(process.env.BETTER_AUTH_URL, "Set BETTER_AUTH_URL to the isolated fixture web origin.");
await requireTestDatabase();
const baseURL = new URL(process.env.BETTER_AUTH_URL).origin;
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
const a = await context.newPage();
const b = await context.newPage();
const origin = { Origin: baseURL };
const post = (data: unknown) => context.request.post("/api/data", { data, headers: origin });
const workspace = async (): Promise<Workspace> => {
  const response = await context.request.get("/api/workspace");
  assert.equal(response.status(), 200);
  return response.json();
};
async function save(profile: Partial<Profile>) {
  const response = await post({ action: "save_profile", profile });
  assert.equal(response.status(), 200, "Fixture profile API save failed");
}
const capture = async (page: Page, name: string) => {
  const toastClose = page.getByRole("button", { name: "Đóng thông báo" });
  if (await toastClose.isVisible()) await toastClose.click();
  await page.evaluate(() => document.fonts.ready);
  // Keyboard focus and scroll anchoring can move the viewport on the next frame.
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    const deadline = performance.now() + 5_000;
    let stableFrames = 0;
    while (stableFrames < 3 && performance.now() < deadline) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (window.scrollY === 0) stableFrames++;
      else {
        stableFrames = 0;
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    }
    if (stableFrames < 3) throw new Error("Viewport did not settle at the top within five seconds");
  });
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth <= 1));
  if (name === "reliability-desktop-fit") {
    const rail = page.getByRole("navigation", { name: "Điều hướng chính" });
    assert.ok((await rail.boundingBox())!.y < 210, "Expected the desktop sidebar to start within the first viewport");
  }
  await page.screenshot({ path: `.local/screenshots/${name}.png`, fullPage: true });
};
async function verifyPreferences(page: Page, device: "desktop" | "mobile") {
  await page.getByRole("heading", { name: "Điều kiện công việc" }).waitFor();
  const label = page.getByText(/Chức danh được so theo tên chính xác/);
  await label.waitFor();
  const { foreground, background } = await label.evaluate(element => {
    let background: string | undefined;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color !== "rgba(0, 0, 0, 0)" && color !== "transparent") { background = color; break; }
    }
    return { foreground: getComputedStyle(element).color, background };
  });
  const luminance = (color: string) => {
      const values = color.match(/\d+/g)?.slice(0, 3).map(channel => {
        const value = Number(channel) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      }) ?? [0, 0, 0];
      return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
    };
  const white = luminance(background ?? "rgb(255, 255, 255)");
  const ink = luminance(foreground);
  const ratio = (Math.max(white, ink) + 0.05) / (Math.min(white, ink) + 0.05);
  assert.ok(ratio >= 4.5, `Preference hint contrast ${ratio.toFixed(2)}:1 on ${device}`);
  const workModes = page.getByRole("group", { name: "Hình thức làm việc" });
  const remote = workModes.getByRole("checkbox", { name: "Từ xa" });
  assert.ok(await remote.isChecked());
  await remote.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.equal(await remote.evaluate(element => document.activeElement === element && getComputedStyle(element).outlineStyle !== "none"), true);
  await capture(page, `reliability-${device}-profile`);
}

const detailsUrl = (id: string) => `/?view=jobs&job=${id}`;
const headline = (page: Page) => page.getByLabel("Tiêu đề nghề nghiệp");
const saveButton = (page: Page) => page.getByRole("button", { name: "Lưu phiên bản hồ sơ" });
const saved = (page: Page) => page.getByText("Đã lưu thay đổi của bạn.", { exact: true }).waitFor();
const refreshOnFocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
let authenticated = false;

try {
  const signup = await context.request.post("/api/auth/sign-up/email", {
    headers: origin,
    data: { name: "Ứng viên tổng hợp", email: `reliability-${randomUUID()}@example.invalid`, password: randomUUID() },
  });
  assert.equal(signup.status(), 200);
  authenticated = true;
  const claimText = "Tôi dùng PostgreSQL để kiểm thử dữ liệu tiếng Việt.";
  await save({
    displayName: "Nguyễn Thị Ánh tổng hợp", email: "", phone: "", location: "Hà Nội", headline: "Hồ sơ ban đầu",
    targetRole: "", workPreference: "", salaryExpectation: "", links: "https://example.test/" + "portfolio".repeat(27),
    claims: [
      { id: randomUUID(), kind: "experience", text: claimText, source: "user_stated", confirmed: true },
      { id: randomUUID(), kind: "skill", text: "Kiểm thử tính năng với Playwright.", source: "user_stated", confirmed: true },
    ],
    candidatePreferences: { workModes: { values: ["remote"], required: true } },
  });
  const jobResponse = await post({
    action: "save_job", title: "Kỹ sư chất lượng tổng hợp", company: "Công ty mô phỏng",
    description: "Yêu cầu sử dụng Postgre​SQL.", locationRaw: "Đà Nẵng", workMode: "onsite",
  });
  assert.equal(jobResponse.status(), 200);
  const { job } = await jobResponse.json() as { job: Job };
  await mkdir(".local/screenshots", { recursive: true });
  await a.goto(detailsUrl(job.id));
  await a.getByRole("button", { name: "Độ phù hợp" }).click();
  await a.getByRole("button", { name: "Phân tích độ phù hợp" }).click();
  await a.getByRole("heading", { name: "Từng yêu cầu, từng bằng chứng" }).waitFor({ timeout: 30_000 });
  await a.getByText("Yêu cầu sử dụng PostgreSQL.", { exact: true }).waitFor();
  await a.getByText("1 điều kiện bắt buộc chưa đáp ứng.").waitFor();
  await a.getByText("Xem 1 dữ kiện đã xác nhận").click();
  await a.getByText(claimText, { exact: true }).waitFor();
  await a.getByText("Xem nguồn đối chiếu").click();
  await a.getByText("Tin tuyển dụng", { exact: true }).waitFor();
  await a.getByText("Thông tin bản JD đã chuẩn hóa").click();
  await capture(a, "reliability-desktop-fit");

  let originalResume: Artifact;
  const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await context.storageState() });
  try {
    const page = await mobile.newPage();
    await page.goto(detailsUrl(job.id));
    await page.getByRole("button", { name: "Độ phù hợp" }).click();
    await page.getByText("Xem 1 dữ kiện đã xác nhận").click();
    await capture(page, "reliability-mobile-fit");
    await page.getByRole("button", { name: "CV & thư", exact: true }).click();
    await page.getByLabel("Ngôn ngữ mẫu CV").selectOption("en");
    await page.getByRole("button", { name: "Tạo CV & thư ứng tuyển" }).click();
    const preview = page.getByRole("article", { name: "Bản xem trước CV" });
    await preview.getByRole("heading", { name: "Experience" }).waitFor({ timeout: 45_000 });
    await preview.getByRole("heading", { name: "Skills" }).waitFor();
    await preview.getByText(claimText, { exact: true }).waitFor();
    await capture(page, "reliability-mobile-resume");
    const details = await context.request.get(`/api/jobs/${job.id}`);
    assert.equal(details.status(), 200);
    const savedJob: Job = await details.json();
    originalResume = savedJob.artifacts.find(({ kind }) => kind === "resume")!;
    assert.ok(originalResume);
    await page.goto("/?view=profile");
    await verifyPreferences(page, "mobile");
  } finally { await mobile.close(); }

  await a.goto("/?view=profile");
  await b.goto("/?view=profile");
  await verifyPreferences(a, "desktop");
  await headline(a).fill("Bản nháp giữ qua lần làm mới");
  const prompts: string[] = [];
  const dismissNavigation = async (dialog: import("playwright").Dialog) => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  };
  a.on("dialog", dismissNavigation);
  const primaryNav = a.getByRole("navigation", { name: "Điều hướng chính" });
  await primaryNav.getByRole("link", { name: "Hồ sơ của tôi" }).click();
  assert.equal(prompts.length, 0);
  await primaryNav.getByRole("link", { name: "Công việc đã lưu" }).click();
  assert.equal(prompts.length, 1);
  assert.equal(await headline(a).inputValue(), "Bản nháp giữ qua lần làm mới");
  a.off("dialog", dismissNavigation);

  const staleCaptured = Promise.withResolvers<void>();
  const releaseStale = Promise.withResolvers<void>();
  const staleDelivered = Promise.withResolvers<void>();
  await a.route("**/api/workspace", async route => {
    try {
      const old = await route.fetch();
      staleCaptured.resolve();
      await releaseStale.promise;
      await route.fulfill({ response: old });
      staleDelivered.resolve();
    } catch (error) { staleCaptured.reject(error); staleDelivered.reject(error); }
  }, { times: 1 });
  await refreshOnFocus(a);
  await staleCaptured.promise;
  await b.getByLabel("Số điện thoại (tùy chọn)").fill("0900000123");
  await saveButton(b).click();
  await saved(b);
  await refreshOnFocus(a);
  await a.getByRole("heading", { name: /Có phiên bản hồ sơ mới/ }).waitFor();
  releaseStale.resolve();
  await staleDelivered.promise;
  assert.match(await a.getByRole("heading", { name: /Có phiên bản hồ sơ mới/ }).textContent() ?? "", /v2/);
  assert.equal(await headline(a).inputValue(), "Bản nháp giữ qua lần làm mới");
  await a.getByText("So sánh nội dung thay đổi").click();
  await a.getByText("Máy chủ: 0900000123").waitFor();
  await a.getByRole("button", { name: "Giữ thay đổi trên phiên bản mới" }).click();
  assert.equal(await a.getByLabel("Số điện thoại (tùy chọn)").inputValue(), "0900000123");

  const sent = Promise.withResolvers<void>();
  const deliver = Promise.withResolvers<void>();
  await a.route("**/api/data", async route => {
    try {
      const response = await route.fetch();
      sent.resolve();
      await deliver.promise;
      await route.fulfill({ response });
    } catch (error) { sent.reject(error); throw error; }
  }, { times: 1 });
  await saveButton(a).click();
  await sent.promise;
  await headline(a).fill("Nội dung gõ thêm khi chờ phản hồi");
  deliver.resolve();
  await saved(a);
  assert.equal((await workspace()).profile?.headline, "Bản nháp giữ qua lần làm mới");
  assert.equal(await headline(a).inputValue(), "Nội dung gõ thêm khi chờ phản hồi");

  const server = (await workspace()).profile!;
  await save({ ...server, phone: "0900000456" });
  await saveButton(a).click();
  await a.getByText(/Bản nháp vẫn được giữ/).waitFor();
  assert.equal(await headline(a).inputValue(), "Nội dung gõ thêm khi chờ phản hồi");
  await a.getByRole("button", { name: "Giữ thay đổi trên phiên bản mới" }).click();

  await a.route("**/api/data", route => route.abort("failed"), { times: 1 });
  await saveButton(a).click();
  await a.getByText(/Bản nháp vẫn được giữ/).waitFor();
  assert.equal(await headline(a).inputValue(), "Nội dung gõ thêm khi chờ phản hồi");
  await saveButton(a).click();
  await saved(a);
  assert.equal((await workspace()).profile?.headline, "Nội dung gõ thêm khi chờ phản hồi");

  await headline(a).fill("Bản nháp giữ trong lúc nhập tài liệu");
  await a.locator('input[type="file"]').setInputFiles({
    name: "du-kien-120-doan.txt", mimeType: "text/plain",
    buffer: Buffer.from(Array.from({ length: 120 }, (_, index) => "Dữ kiện tổng hợp số " + (index + 1)).join("\n")),
  });
  await a.getByRole("button", { name: "Xem dữ kiện đề xuất" }).click({ timeout: 30_000 });
  await a.getByText(/Đang xem đoạn 1–100 \/ 120/).waitFor();
  await a.getByRole("button", { name: "Trang sau" }).click();
  await a.getByRole("checkbox", { name: "Dữ kiện tổng hợp số 120" }).check();
  await a.getByRole("button", { name: "Thêm 1 đoạn được chọn" }).click();
  assert.equal(await headline(a).inputValue(), "Bản nháp giữ trong lúc nhập tài liệu");
  assert.equal(await a.getByLabel("Nội dung dữ kiện 3").inputValue(), "Dữ kiện tổng hợp số 120");
  assert.equal(await a.getByRole("checkbox", { name: /Tôi đã xem và xác nhận/ }).nth(2).isChecked(), false);
  await saveButton(a).click();
  await saved(a);

  await a.goto(detailsUrl(job.id));
  await a.getByRole("button", { name: "Độ phù hợp" }).click();
  await a.getByRole("button", { name: "Đánh giá lại" }).click();
  await a.getByRole("button", { name: "Đánh giá lại" }).waitFor({ state: "hidden", timeout: 30_000 });
  const oldReport = a.getByRole("combobox", { name: "Chọn phiên bản tài liệu" });
  await oldReport.locator("option").nth(1).waitFor({ state: "attached" });
  await oldReport.selectOption({ index: 1 });
  await a.getByRole("button", { name: "Đánh giá lại" }).waitFor();
  const edit = await post({ action: "save_resume", artifactId: originalResume.id, bullets: [...(originalResume.data as Resume).bullets].reverse() });
  assert.equal(edit.status(), 200);
  const { task } = await edit.json() as { task: Task };
  let resultId: string | undefined;
  for (let attempt = 0; attempt < 40 && !resultId; attempt++) {
    const result = (await workspace()).tasks.find(({ id }) => id === task.id);
    assert.ok(result?.status !== "failed", "The manually edited historical CV failed to render");
    if (result?.status === "completed") resultId = result.resultId;
    else await delay(500);
  }
  assert.ok(resultId);
  await a.goto(`${detailsUrl(job.id)}&artifact=${originalResume.id}`);
  await a.getByRole("article", { name: "Bản xem trước CV" }).getByRole("heading", { name: "Experience" }).waitFor({ timeout: 30_000 });
  assert.equal(await a.getByRole("combobox", { name: "Chọn phiên bản tài liệu" }).inputValue(), originalResume.id);
  await capture(a, "reliability-desktop-resume");

  const owner = (await workspace()).user.id;
  const latestDetail: Job = await (await context.request.get(`/api/jobs/${job.id}`)).json();
  const currentReport = latestDetail.artifacts.find(({ kind }) => kind === "evaluation");
  assert.ok(currentReport && "schemaVersion" in currentReport.data);
  const legacy = { ...currentReport.data, schemaVersion: undefined };
  await db().query(`WITH archived_runs AS (
    INSERT INTO task_run(owner_id,id,job_id,profile_version,kind,idempotency_key,input,input_hash,status)
    SELECT $1,gen_random_uuid(),$2,$3,'evaluate_fit',gen_random_uuid()::text,'{}','browser-fixture','completed' FROM generate_series(1,20)
    RETURNING owner_id,id,job_id,profile_version
  ) INSERT INTO artifact(owner_id,id,job_id,task_id,profile_version,kind,mode,data,created_at)
    SELECT owner_id,gen_random_uuid(),job_id,id,profile_version,'evaluation','live',$4::jsonb,now()-interval '1 year'
    FROM archived_runs`, [owner, job.id, originalResume.profileVersion, JSON.stringify(legacy)]);
  await db().query(`INSERT INTO application_event(owner_id,id,job_id,new_status,note,created_at)
    SELECT $1,gen_random_uuid(),$2,'Saved','Mốc thử nghiệm ' || n,now()-interval '1 day'-n*interval '1 minute'
    FROM generate_series(1,21)n`, [owner, job.id]);

  await a.goto(detailsUrl(job.id));
  const eventPager = a.getByRole("navigation", { name: "Trang lịch sử ứng tuyển" });
  await eventPager.getByRole("button", { name: "Trang sau" }).click();
  await a.getByText("Mốc thử nghiệm 21", { exact: true }).waitFor();
  await eventPager.getByRole("button", { name: "Trang trước" }).click();
  await a.getByText("Mốc thử nghiệm 1", { exact: true }).waitFor();
  await a.getByRole("button", { name: "Độ phù hợp" }).click();
  const artifactPager = a.getByRole("navigation", { name: "Trang phiên bản tài liệu" });
  await artifactPager.getByRole("button", { name: "Trang sau" }).click();
  const historicalVersions = a.getByRole("combobox", { name: "Chọn phiên bản tài liệu" });
  await historicalVersions.locator("option").nth(2).waitFor({ state: "attached" });
  await historicalVersions.selectOption({ index: 2 });
  await a.getByText(/Kết quả cũ dùng cách kiểm chứng trước đây/).waitFor();
  assert.equal(await a.getByText("Điểm bằng chứng", { exact: true }).count(), 0);
  await a.getByText("Xem nội dung đánh giá cũ").click();
  await a.getByText("Yêu cầu sử dụng PostgreSQL.", { exact: true }).waitFor();
  await capture(a, "reliability-desktop-history");
  const firstAccount = await workspace();
  await a.goto("/?view=profile");
  await headline(a).fill("Bản nháp riêng của tài khoản A");
  const originalCookies = await context.cookies();
  const other = await browser.newContext({ baseURL });
  let otherCreated = false;
  try {
    const signupB = await other.request.post("/api/auth/sign-up/email", {
      headers: origin,
      data: { name: "Tài khoản tổng hợp B", email: `reliability-${randomUUID()}@example.invalid`, password: randomUUID() },
    });
    assert.equal(signupB.status(), 200);
    otherCreated = true;
    const { id, createdAt, version, ...profileFields } = firstAccount.profile!;
    const expectedHeadline = "Hồ sơ của tài khoản B";
    for (let baseVersion = 0; baseVersion < version; baseVersion++) {
      const snapshot = await other.request.post("/api/data", { headers: origin, data: { action: "save_profile", profile: {
        ...profileFields, displayName: "Tài khoản tổng hợp B", claims: [],
        headline: baseVersion + 1 === version ? expectedHeadline : `Phiên bản fixture B ${baseVersion}`,
        version: baseVersion,
      } } });
      assert.equal(snapshot.status(), 200);
    }
    await context.clearCookies();
    await context.addCookies(await other.cookies());
    const crossAccountResult = a.waitForResponse(response => response.url().endsWith("/api/data") && response.request().method() === "POST");
    await saveButton(a).click();
    const crossAccount = await crossAccountResult;
    assert.equal(crossAccount.request().headers()["x-workspace-owner"], firstAccount.user.id);
    assert.equal(crossAccount.status(), 409);
    await a.getByText(/Tài khoản đã thay đổi ở tab khác/).first().waitFor();
    await a.getByRole("navigation", { name: "Điều hướng chính" }).getByRole("link", { name: "Hồ sơ của tôi" }).click();
    assert.equal(await headline(a).inputValue(), expectedHeadline);
    assert.equal((await workspace()).profile?.version, version);
    assert.equal((await workspace()).profile?.claims.length, 0);
  } finally {
    await context.clearCookies();
    await context.addCookies(originalCookies);
    if (otherCreated) assert.equal((await other.request.post("/api/data", { headers: origin,
      data: { action: "delete_account", confirmed: true } })).status(), 200);
    await other.close();
  }
  console.log("Reliability browser fixture passed: canonical evidence, blockers, English CV template, historical artifacts, two tabs, delayed save, conflict, network retry, and import paging.");
} finally {
  try { if (authenticated) assert.equal((await post({ action: "delete_account", confirmed: true })).status(), 200); }
  finally { await Promise.all([browser.close(), db().end()]); }
}
