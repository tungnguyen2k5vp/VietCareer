import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser } from "playwright";
import type { Job } from "../src/lib/contracts";
import { demoJobs, demoProfile } from "../src/lib/demo";
import { renderPdf, runTask } from "../src/lib/domain";

test("a wedged PDF hits its deadline, stops its Chromium process and releases the renderer", {
  skip: process.env.VC_PDF_TEST !== "1", timeout: 20_000,
}, async (t) => {
  const profile = { ...demoProfile, id: "fixture", version: 1, createdAt: "2025-01-01T00:00:00Z" };
  const job: Job = { ...demoJobs[0], id: "job", contentHash: "fixture", version: 1, artifacts: [], events: [],
    liveness: "unknown", notes: "", createdAt: profile.createdAt, updatedAt: profile.createdAt };
  const resume = await runTask("tailor_resume", profile, job, { mode: "demo", language: "vi" });
  assert.ok("bullets" in resume);

  const unrelated = await chromium.launch({ headless: true });
  t.after(() => unrelated.close());
  const originalLaunch = chromium.launch.bind(chromium);
  let taskBrowser: Browser | undefined;
  let taskPid: number | undefined;
  let stalled = false;
  const mock = t.mock.method(chromium, "launch", async (...args: Parameters<typeof originalLaunch>) => {
    const browser = taskBrowser = await originalLaunch(...args);
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    taskPid = processInfo.find(({ type }) => type === "browser")?.id;
    await session.detach();
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...args) => {
      const context = await newContext(...args);
      const newPage = context.newPage.bind(context);
      context.newPage = async (...pageArgs) => {
        const page = await newPage(...pageArgs);
        page.pdf = async () => {
          stalled = true;
          const disconnected = new Promise<void>((resolve) => browser.once("disconnected", () => resolve()));
          await disconnected;
          throw new Error("browser disconnected before printing");
        };
        return page;
      };
      return context;
    };
    return browser;
  });
  await assert.rejects(renderPdf(profile, resume, job, undefined, Date.now() + 5_000), { code: "render_timeout" });
  assert.ok(stalled, "The PDF call must enter the injected stall");
  assert.ok(taskBrowser && taskPid);
  assert.equal(taskBrowser.isConnected(), false);
  assert.throws(() => process.kill(taskPid!, 0), { code: "ESRCH" });
  assert.equal(unrelated.isConnected(), true);
  mock.mock.restore();
  const pdf = await renderPdf(profile, resume, job);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});
