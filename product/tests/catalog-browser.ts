import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium, type BrowserContext, type Page } from "playwright";
import type { CatalogResponse, CatalogListing } from "../src/components/job-catalog";
import type { Workspace } from "../src/lib/contracts";
import { db } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase().finally(() => process.env.DATABASE_URL && db().end());

const origin = new URL(process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100").origin;
const screenshots = ".local/screenshots";
const catalogPath = "/?view=catalog";
const browser = await chromium.launch();
const desktop = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
const mobile = await browser.newContext({
  baseURL: origin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
});

async function cleanup(context: BrowserContext) {
  if (!(await context.request.get("/api/workspace")).ok()) return;
  const response = await context.request.post("/api/data", {
    headers: { Origin: origin },
    data: { action: "delete_account", confirmed: true },
  });
  assert.equal(response.status(), 200, "Synthetic browser account cleanup failed");
  assert.equal((await context.request.get("/api/workspace")).status(), 401);
}

async function workspace(page: Page): Promise<Workspace> {
  const response = await page.request.get("/api/workspace");
  assert.equal(response.status(), 200);
  return response.json();
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.screenshot({ path: `${screenshots}/${name}.png` });
}

async function verifyLocationControl(page: Page) {
  const select = page.getByRole("combobox", { name: "Địa điểm" });
  assert.ok(await select.evaluate((element) => {
    const control = element.getBoundingClientRect();
    const form = element.closest("form")!.getBoundingClientRect();
    return control.width >= 120 && control.left >= form.left && control.right <= form.right;
  }), "The location filter needs enough room for its label and must stay inside the form.");
}

function listingRow(page: Page, { title, company }: CatalogListing) {
  return page.locator("button.catalog-job-row").filter({
    has: page.getByRole("heading", { name: title, exact: true }),
    hasText: company,
  }).first();
}

const waitForCatalog = (page: Page) => page.getByRole("heading", { name: /Cơ hội thật/ }).waitFor();
const active = (element: Element) => element === document.activeElement;

try {
  await mkdir(screenshots, { recursive: true });
  const demo = await desktop.newPage();
  const personal = await mobile.newPage();
  const pageErrors: string[] = [];
  for (const page of [demo, personal]) page.on("pageerror", (error) => pageErrors.push(error.message));

  assert.equal((await demo.goto(catalogPath))?.status(), 200, "The catalog page must compile before the browser check.");
  await demo.getByRole("button", { name: /Trải nghiệm không gian demo/ }).click();
  await demo.getByText("Không gian demo", { exact: true }).waitFor();
  await waitForCatalog(demo);
  const response = await demo.request.get("/api/catalog");
  assert.equal(response.status(), 200);
  const catalog: CatalogResponse = await response.json();
  assert.ok(catalog.total > 0, "Sync the live employer catalog before the browser check.");
  const listing = catalog.jobs[0];
  const row = listingRow(demo, listing);
  await row.waitFor();
  await capture(demo, "desktop-catalog");
  await row.click();
  const demoPane = demo.getByRole("complementary", { name: "Chi tiết việc làm" });
  await demoPane.getByRole("heading", { name: listing.title, exact: true }).waitFor();
  await demoPane.getByRole("button", { name: "Dùng tài khoản cá nhân" }).waitFor();
  assert.equal(await demoPane.getByRole("button", { name: /Lưu công việc/ }).count(), 0);
  assert.equal(await demoPane.getByRole("link", { name: "Xem tại trang tuyển dụng" }).getAttribute("href"), listing.sourceUrl);
  await demoPane.getByRole("heading", { name: "Mô tả và yêu cầu" }).waitFor();
  await capture(demo, "desktop-catalog-detail");

  const search = demo.getByRole("searchbox", { name: "Tìm việc làm thật" });
  const noMatch = "catalog-no-such-posting-879351";
  await search.fill(noMatch);
  await demo.getByRole("heading", { name: "Chưa tìm thấy công việc theo bộ lọc này" }).waitFor();
  assert.equal(await row.isVisible(), false);
  await demo.getByRole("button", { name: "Xem tất cả công việc" }).click();
  await row.waitFor();
  assert.equal(await search.inputValue(), "");
  const city = demo.getByRole("combobox", { name: "Địa điểm" });
  assert.ok(listing.city);
  await city.selectOption(listing.city);
  await demo.getByRole("button", { name: "Bộ lọc" }).click();
  const employer = demo.getByRole("combobox", { name: "Doanh nghiệp" });
  const filtered = demo.waitForResponse((reply) => {
    const url = new URL(reply.url());
    return reply.ok() && url.pathname === "/api/catalog" &&
      url.searchParams.get("city") === listing.city && url.searchParams.get("company") === listing.company;
  });
  await employer.selectOption(listing.company);
  const filteredCatalog: CatalogResponse = await (await filtered).json();
  assert.ok(filteredCatalog.total > 0);
  await demo.getByRole("heading", { name: `${new Intl.NumberFormat("vi-VN").format(filteredCatalog.total)} công việc tại Việt Nam`, exact: true }).waitFor();
  const filteredRows = demo.locator("button.catalog-job-row");
  assert.equal(await filteredRows.count(), filteredCatalog.jobs.length);
  assert.deepEqual(filteredCatalog.jobs.map(({ city, company }) => [city, company]),
    filteredCatalog.jobs.map(() => [listing.city, listing.company]));
  await demo.getByRole("button", { name: "Xóa bộ lọc" }).click();
  assert.equal(await city.inputValue(), "");
  assert.equal(await employer.inputValue(), "");
  const sources = demo.getByRole("heading", { name: "Nguồn dữ liệu, luôn minh bạch" });
  await sources.waitFor();
  const availableSource = catalog.sources.find(({ id }) => id === listing.sourceId);
  assert.ok(availableSource);
  const sourceStatus = demo.locator("details").filter({ has: demo.getByText(availableSource.employer, { exact: true }) });
  await sourceStatus.locator("summary").click();
  await sourceStatus.getByText(/Kiểm tra:/).waitFor();

  await personal.goto(catalogPath);
  await personal.getByRole("button", { name: "Tạo tài khoản", exact: true }).click();
  await personal.getByLabel("Họ và tên").fill("Kiểm thử danh mục");
  await personal.getByLabel("Email", { exact: true }).fill(`catalog-browser-${randomUUID()}@example.invalid`);
  await personal.getByLabel("Mật khẩu").fill(randomUUID() + "A1!");
  await personal.locator("form").getByRole("button", { name: "Tạo tài khoản" }).click();
  await waitForCatalog(personal);
  assert.equal((await workspace(personal)).mode, "live");
  assert.equal((await workspace(demo)).mode, "demo");
  const mobileListing = listingRow(personal, listing);
  await mobileListing.waitFor();
  await verifyLocationControl(personal);
  await capture(personal, "mobile-catalog");
  await mobileListing.focus();
  await personal.keyboard.press("Enter");
  const mobilePane = personal.getByRole("complementary", { name: "Chi tiết việc làm" });
  const mobileTitle = mobilePane.getByRole("heading", { name: listing.title, exact: true });
  await mobileTitle.waitFor();
  assert.ok(await mobileTitle.evaluate(active), "Mobile role selection should move focus to details.");
  await mobilePane.getByRole("button", { name: "Danh sách công việc" }).click();
  await mobileTitle.waitFor({ state: "hidden" });
  await personal.waitForFunction(() => document.activeElement?.classList.contains("catalog-job-row"));
  assert.ok(await mobileListing.evaluate(active), "Closing details should restore focus to the selected role.");
  await mobileListing.click();
  await mobilePane.getByRole("heading", { name: "Mô tả và yêu cầu" }).waitFor();
  await capture(personal, "mobile-catalog-detail");
  await mobilePane.getByRole("button", { name: "Lưu công việc & chuẩn bị hồ sơ" }).click();
  await personal.getByRole("heading", { name: listing.title, exact: true, level: 1 }).waitFor();
  const saved = (await workspace(personal)).jobs.find(({ url }) => url === listing.sourceUrl);
  assert.ok(saved);
  await personal.reload();
  await personal.getByRole("heading", { name: listing.title, exact: true, level: 1 }).waitFor();
  await personal.goto(catalogPath);
  await mobileListing.getByText("Đã lưu", { exact: true }).waitFor();
  await mobileListing.click();
  await mobilePane.getByRole("button", { name: "Mở công việc đã lưu" }).click();
  await personal.getByRole("heading", { name: listing.title, exact: true, level: 1 }).waitFor();
  assert.deepEqual((await workspace(personal)).jobs.map(({ id }) => id), [saved.id]);
  await demo.goto(catalogPath);
  await row.waitFor();
  assert.equal(await row.getByText("Đã lưu", { exact: true }).count(), 0);
  assert.ok((await workspace(demo)).jobs.every(({ id }) => id !== saved.id));
  await demo.setViewportSize({ width: 820, height: 900 });
  await demo.reload();
  await row.waitFor();
  await verifyLocationControl(demo);
  await capture(demo, "tablet-catalog");
  assert.deepEqual(pageErrors, []);
  console.log("Catalog browser smoke passed at desktop, tablet and mobile widths.");
} finally {
  try {
    const results = await Promise.allSettled([cleanup(desktop), cleanup(mobile)]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  } finally {
    await browser.close();
  }
}
