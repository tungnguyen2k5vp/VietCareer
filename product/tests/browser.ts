import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, type Page } from "playwright";
import type { Artifact, ArtifactSummary, Job, PageResult, Workspace } from "../src/lib/contracts";
import { db } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase().finally(() => process.env.DATABASE_URL && db().end());

const baseURL = process.env.BETTER_AUTH_URL || "http://127.0.0.1:3100";
const screenshotDir = ".local/screenshots";
const browser = await chromium.launch();
const desktopContext = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
const mobileContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const desktop = await desktopContext.newPage();
const mobile = await mobileContext.newPage();
const pageErrors: string[] = [];
for (const page of [desktop, mobile]) {
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) pageErrors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 500 && response.url().startsWith(baseURL)) pageErrors.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `${name} overflows horizontally by ${overflow}px`);
  await page.screenshot({ path: `${screenshotDir}/${name}.png`, fullPage: true });
}

async function workspace(page: Page): Promise<Workspace> {
  const response = await page.request.get("/api/workspace");
  assert.equal(response.status(), 200);
  return response.json();
}

async function deleteAccount(page: Page) {
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: "Xóa tài khoản của tôi" }).click();
  await page.getByLabel("Gõ XÓA TÀI KHOẢN để xác nhận").fill("XÓA TÀI KHOẢN");
  await page.getByRole("button", { name: "Xóa vĩnh viễn dữ liệu" }).click();
  await page.getByRole("heading", { name: "Chào mừng bạn trở lại" }).waitFor();
  assert.equal((await page.request.get("/api/workspace")).status(), 401);
}

try {
  await mkdir(screenshotDir, { recursive: true });
  await desktop.goto("/");
  await desktop.getByRole("heading", { name: "Chào mừng bạn trở lại" }).waitFor();
  await capture(desktop, "desktop-auth");
  await desktop.getByRole("button", { name: /Trải nghiệm không gian demo/ }).click();
  await desktop.getByText("Không gian demo", { exact: true }).waitFor();
  await capture(desktop, "desktop-dashboard");
  await desktop.reload();
  await desktop.getByRole("link", { name: "Đến nội dung chính" }).waitFor();
  await desktop.keyboard.press("Tab");
  if (await desktop.evaluate(() => document.activeElement?.tagName === "NEXTJS-PORTAL")) await desktop.keyboard.press("Tab");
  const focus = await desktop.getByRole("link", { name: "Đến nội dung chính" }).evaluate((link) => ({
    active: document.activeElement === link, outline: getComputedStyle(link).outlineStyle, element: document.activeElement?.tagName,
  }));
  assert.ok(focus.active && focus.outline !== "none", `Skip link focus: ${JSON.stringify(focus)}`);
  await desktop.keyboard.press("Enter");
  assert.equal(await desktop.evaluate(() => document.activeElement?.id), "main-content");
  const demo = await workspace(desktop);
  assert.equal(demo.mode, "demo");
  const demoJob = demo.jobs.find((job) => job.title === "Frontend Engineer");
  assert.ok(demoJob);
  await desktop.goto("/?view=jobs");
  await desktop.getByRole("heading", { name: "Công việc bạn đang quan tâm" }).waitFor();
  await capture(desktop, "desktop-jobs");
  await desktop.goto(`/?view=jobs&job=${demoJob.id}`);
  await desktop.getByRole("button", { name: "Độ phù hợp" }).click();
  await desktop.getByRole("heading", { name: "Từng yêu cầu, từng bằng chứng" }).waitFor({ timeout: 30000 });
  await capture(desktop, "desktop-fit");
  await desktop.getByRole("button", { name: "CV & thư", exact: true }).click();
  await desktop.getByRole("button", { name: "Tạo CV & thư ứng tuyển", exact: true }).click();
  await desktop.getByRole("article", { name: "Bản xem trước CV" }).waitFor({ timeout: 60000 });
  await desktop.reload();
  await desktop.getByRole("button", { name: "CV & thư", exact: true }).click();
  await desktop.getByRole("button", { name: "So sánh với hồ sơ gốc" }).click();
  await desktop.getByRole("heading", { name: "Dữ kiện hồ sơ gốc" }).waitFor();
  await capture(desktop, "desktop-cv");
  await desktop.getByRole("checkbox", { name: /Tôi đã xem bản CV/ }).check();
  const [pdf] = await Promise.all([
    desktop.waitForEvent("download"),
    desktop.getByRole("button", { name: "Tải CV PDF" }).click(),
  ]);
  assert.equal((await readFile((await pdf.path())!)).subarray(0, 5).toString(), "%PDF-");
  const detail = await desktop.request.get(`/api/jobs/${demoJob.id}`);
  assert.equal(detail.status(), 200);
  const artifact = ((await detail.json()) as Job).artifacts.find((entry) => entry.kind === "resume");
  assert.ok(artifact);
  assert.equal(artifact.mode, "demo");
  assert.ok("bullets" in artifact.data && artifact.data.bullets.length > 1);

  await desktop.getByRole("button", { name: "Chỉnh bản CV" }).click();
  await desktop.getByRole("button", { name: "Đưa gạch đầu dòng 1 xuống" }).click();
  await desktop.getByRole("button", { name: "Lưu thành bản CV mới" }).click();
  await desktop.getByRole("combobox", { name: /Chọn phiên bản tài liệu/ }).locator("option").nth(1)
    .waitFor({ state: "attached", timeout: 60000 });
  const history = await desktop.request.get(`/api/jobs/${demoJob.id}/artifacts?kind=resume`);
  assert.equal(history.status(), 200);
  const revisions = ((await history.json()) as PageResult<ArtifactSummary>).items;
  const editedSummary = revisions.find((entry) => entry.id !== artifact.id);
  assert.ok(editedSummary && revisions.some((entry) => entry.id === artifact.id));
  const editedResponse = await desktop.request.get(`/api/artifacts/${editedSummary.id}`);
  assert.equal(editedResponse.status(), 200);
  const edited: Artifact = await editedResponse.json();
  assert.ok("bullets" in edited.data);
  assert.deepEqual(edited.data.bullets[0], artifact.data.bullets[1]);
  const originalResponse = await desktop.request.get(`/api/artifacts/${artifact.id}`);
  assert.equal(originalResponse.status(), 200);
  assert.deepEqual(((await originalResponse.json()) as Artifact).data, artifact.data);

  await desktop.getByRole("button", { name: "Phỏng vấn", exact: true }).click();
  await desktop.getByRole("button", { name: "Chuẩn bị câu hỏi", exact: true }).click();
  const note = "Hỏi lại phạm vi phối hợp với nhóm kỹ thuật.";
  const interviewNote = desktop.getByLabel("Ghi chú sau phỏng vấn");
  await interviewNote.fill(note, { timeout: 30000 });
  await desktop.getByRole("button", { name: "Lưu ghi chú", exact: true }).click();
  await desktop.getByText("Đã lưu thay đổi của bạn.", { exact: true }).waitFor();
  await desktop.reload();
  await desktop.getByRole("button", { name: "Phỏng vấn", exact: true }).click();
  assert.equal(await interviewNote.inputValue(), note);
  await capture(desktop, "desktop-interview");

  await mobile.goto("/");
  await mobile.getByRole("heading", { name: "Chào mừng bạn trở lại" }).waitFor();
  await capture(mobile, "mobile-auth");
  await mobile.getByRole("button", { name: "Tạo tài khoản", exact: true }).click();
  await mobile.getByLabel("Họ và tên").fill("Ứng viên Kiểm thử");
  await mobile.getByLabel("Email", { exact: true }).fill(`browser-${randomUUID()}@example.invalid`);
  await mobile.getByLabel("Mật khẩu").fill(randomUUID() + "A1!");
  await mobile.locator("form").getByRole("button", { name: "Tạo tài khoản" }).click();
  await mobile.getByRole("heading", { name: /Chào thử/i }).waitFor();
  await capture(mobile, "mobile-dashboard");
  const personal = await workspace(mobile);
  assert.equal(personal.mode, "live");
  assert.equal(personal.profile, null);
  assert.equal(personal.jobs.length, 0);
  assert.equal((await mobile.request.get(`/api/files/${artifact.id}`)).status(), 404);
  assert.equal((await mobile.request.post("/api/data", {
    data: { action: "delete_job", id: demoJob.id }, headers: { Origin: baseURL },
  })).status(), 404);

  const mobileToggle = mobile.getByRole("button", { name: "Mở điều hướng" });
  const menu = mobile.getByRole("dialog", { name: "Điều hướng không gian làm việc" });
  const primaryNav = mobile.getByRole("navigation", { name: "Điều hướng chính" });
  assert.equal(await primaryNav.isVisible(), false);
  await mobileToggle.focus();
  await mobile.keyboard.press("Enter");
  await menu.waitFor();
  const firstControl = menu.getByRole("button", { name: "Đóng điều hướng" });
  const lastControl = menu.getByRole("button", { name: "Đăng xuất" });
  await firstControl.focus();
  await mobile.keyboard.press("Shift+Tab");
  assert.ok(await lastControl.evaluate((control) => document.activeElement === control));
  await mobile.keyboard.press("Tab");
  assert.ok(await firstControl.evaluate((control) => document.activeElement === control));
  await mobile.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await mobileToggle.evaluate((control) => document.activeElement === control));
  assert.equal(await primaryNav.isVisible(), false);
  await mobileToggle.click();
  await primaryNav.getByRole("link", { name: "Hồ sơ của tôi" }).click();
  await mobile.getByLabel("Tiêu đề nghề nghiệp").fill("Kỹ sư kiểm thử");
  await mobileToggle.click();
  mobile.once("dialog", (dialog) => dialog.dismiss());
  await primaryNav.getByRole("link", { name: "Công việc đã lưu", exact: true }).click();
  await mobile.keyboard.press("Escape");
  assert.equal(await mobile.getByLabel("Tiêu đề nghề nghiệp").inputValue(), "Kỹ sư kiểm thử");
  await mobile.getByRole("button", { name: "Thêm dữ kiện" }).click();
  const evidence = "Tham gia kiểm thử giao diện với Playwright tại Đà Nẵng.";
  await mobile.getByLabel("Nội dung dữ kiện 1").fill(evidence);
  await mobile.getByRole("checkbox", { name: /Tôi đã xem và xác nhận/ }).check();
  await mobile.getByRole("button", { name: "Lưu phiên bản hồ sơ" }).click();
  await mobile.getByText("Đã lưu thay đổi của bạn.", { exact: true }).waitFor();
  assert.equal((await workspace(mobile)).profile?.claims[0]?.text, evidence);
  const sourceText = "Tôi tham gia chuẩn bị bộ kịch bản kiểm thử tiếng Việt cho một hệ thống quản lý đơn hàng giả lập.";
  const [upload] = await Promise.all([
    mobile.waitForResponse((response) => response.url().endsWith("/api/upload")),
    mobile.locator('input[type="file"]').setInputFiles({ name: "ho-so-mau.md", mimeType: "text/markdown", buffer: Buffer.from(sourceText) }),
  ]);
  assert.equal(upload.status(), 201);
  assert.equal((await upload.json()).task.status, "queued");
  await mobile.reload();
  const proposals = mobile.getByRole("button", { name: "Xem dữ kiện đề xuất" });
  await proposals.click({ timeout: 30000 });
  await mobile.getByRole("checkbox", { name: sourceText }).check();
  await mobile.getByRole("button", { name: "Thêm 1 đoạn được chọn", exact: true }).click();
  const proposed = mobile.getByLabel("Nội dung dữ kiện 2");
  assert.equal(await proposed.inputValue(), sourceText);
  const proposedConfirmation = mobile.getByRole("checkbox", { name: /Tôi đã xem và xác nhận/ }).nth(1);
  assert.equal(await proposedConfirmation.isChecked(), false);
  await proposedConfirmation.check();
  await mobile.getByRole("button", { name: "Lưu phiên bản hồ sơ" }).click();
  await mobile.getByText("Đã lưu thay đổi của bạn.", { exact: true }).waitFor();
  const updatedProfile = await workspace(mobile);
  assert.ok(updatedProfile.tasks.some((entry) => entry.kind === "extract_profile" && entry.status === "completed"));
  assert.equal(updatedProfile.profile?.claims[1]?.confirmed, true);
  assert.equal(updatedProfile.profile?.claims[1]?.sourceId, updatedProfile.documents[0]?.id);
  await capture(mobile, "mobile-profile");

  await mobile.goto("/?view=jobs");
  await mobile.getByRole("button", { name: "Thêm công việc" }).click();
  const title = "Kỹ sư QA tổng hợp";
  await mobile.getByLabel("Chức danh").fill(title);
  await mobile.getByLabel("Công ty").fill("Công ty thử nghiệm");
  await mobile.getByLabel("Mô tả công việc").fill("Kiểm thử luồng thanh toán bằng Playwright, viết báo cáo và phối hợp cùng nhóm kỹ thuật.");
  await mobile.getByRole("button", { name: "Lưu công việc" }).click();
  await mobile.getByRole("heading", { name: title }).waitFor();
  const job = (await workspace(mobile)).jobs.find((entry) => entry.title === title);
  assert.ok(job);
  await mobile.getByRole("combobox", { name: /^Trạng thái/ }).selectOption("Applied");
  await mobile.getByRole("checkbox", { name: "Tôi xác nhận đã gửi hồ sơ ứng tuyển." }).check();
  await mobile.getByLabel("Ghi chú", { exact: true }).fill("Xác nhận gửi hồ sơ thử nghiệm.");
  await mobile.getByRole("button", { name: "Lưu cập nhật" }).click();
  await mobile.getByRole("listitem").filter({ hasText: "Xác nhận gửi hồ sơ thử nghiệm." }).waitFor();
  await mobile.reload();
  await mobile.getByRole("heading", { name: title }).waitFor();
  assert.equal((await workspace(mobile)).jobs.find((entry) => entry.id === job.id)?.status, "Applied");
  assert.ok(!(await workspace(desktop)).jobs.some((entry) => entry.id === job.id));
  await capture(mobile, "mobile-job");

  await mobile.goto("/?view=settings");
  const [download] = await Promise.all([
    mobile.waitForEvent("download"),
    mobile.getByRole("link", { name: "Xuất dữ liệu tài khoản" }).click(),
  ]);
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  assert.equal(exported.user.id, personal.user.id);
  assert.ok(exported.jobs.some((entry: { id: string }) => entry.id === job.id));
  assert.ok(!exported.jobs.some((entry: { id: string }) => entry.id === demoJob.id));
  await deleteAccount(mobile);
  await deleteAccount(desktop);
  assert.deepEqual(pageErrors, []);
  console.log("Browser smoke passed for desktop demo and mobile personal accounts, including PDF, ownership, persistence, export and deletion.");
} finally {
  await browser.close();
}
