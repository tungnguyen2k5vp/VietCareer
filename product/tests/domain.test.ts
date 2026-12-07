import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { analyzeSalary, canonicalPostingUrl, listingResult, normalizeLocation, probeGreenhouseStripe, scanCareerViet } from "../src/lib/sources";
import { parseSource, renderPdf, runTask, sourceCandidates } from "../src/lib/domain";
import { normalizeJd } from "../src/lib/jd-normalization";
import { evaluatePreferences } from "../src/lib/preferences";
import type { Evaluation, Job, Profile, Resume } from "../src/lib/contracts";

const profile = {
  displayName: "Nguyễn Thị Ánh", email: "demo@example.test", phone: "", location: "Hà Nội", links: "",
  claims: [
    { id: "c1", kind: "experience", source: "user_stated", confirmed: true, text: "Tham gia kiểm tra hệ thống tại Hà Nội. Sử dụng PostgreSQL." },
    { id: "c2", kind: "skill", source: "user_stated", confirmed: false, text: "Kubernetes" }
  ]
} as Profile;
const job = {
  title: "Kỹ sư kiểm thử", company: "Công ty mẫu", description: "Yêu cầu PostgreSQL và kiểm tra hệ thống.\nBắt buộc Kubernetes."
} as Job;

test("Salary, location and ID-sensitive canonical URL preserve meaning", () => {
  assert.equal(analyzeSalary("Thỏa thuận").kind, "negotiable");
  assert.deepEqual(analyzeSalary("Up to 50 triệu/tháng gross"), { raw: "Up to 50 triệu/tháng gross", currency: "VND", period: "month", grossNet: "gross", min: null, max: 50_000_000, kind: "up_to" });
  assert.equal(analyzeSalary("10–15 triệu").min, 10_000_000);
  assert.equal(analyzeSalary("2,500 USD per month").max, 2500);
  assert.equal(analyzeSalary("2,500 USD hoặc 3,000 EUR").currency, null);
  assert.equal(analyzeSalary("50 triệu + thưởng 10 triệu").max, 50_000_000);
  assert.equal(normalizeLocation("TP. Hồ Chí Minh"), "VN-SG");
  assert.equal(normalizeLocation("Remote"), null);
  assert.notEqual(canonicalPostingUrl("https://example.com/job?req=1&utm_campaign=x"), canonicalPostingUrl("https://example.com/job?req=2"));
});

test("Source blocked, rate-limited, unknown and parser-changed remain distinguishable", async () => {
  assert.equal(listingResult(403, "").health, "blocked");
  assert.equal(listingResult(429, "").health, "rate_limited");
  assert.equal(listingResult(200, "<div>Markup has changed</div>").health, "partial");
  assert.equal(listingResult(301, "").health, "error");
  await assert.rejects(probeGreenhouseStripe("http://[::ffff:127.0.0.1]/"), { code: "bad_url" });
  const previous = process.env.CAREERVIET_ENABLED;
  delete process.env.CAREERVIET_ENABLED;
  try { assert.equal((await scanCareerViet()).health, "unknown"); }
  finally { if (previous !== undefined) process.env.CAREERVIET_ENABLED = previous; }
  const row = '<div id="job-item-35C90001"><a class="job_link" title="Kỹ sư" href="/vi/tim-viec-lam/demo.35C90001.html">Kỹ sư</a></div>';
  const parsed = listingResult(200, row);
  assert.equal(parsed.health, "healthy");
  assert.equal(parsed.listings[0].id, "35C90001");
});

test("Profile text is reviewed and corrupt PDF fails explicitly", async () => {
  const { claims } = await parseSource(Buffer.from("Nguyễn Thị Ánh\nTham gia kiểm tra hệ thống"), "text/markdown");
  assert.equal(claims[0].text, "Nguyễn Thị Ánh");
  assert.equal(claims[0].quote, claims[0].text);
  assert.equal(claims[0].confirmed, false);
  await assert.rejects(parseSource(Buffer.from("%PDF-corrupt"), "application/pdf"), { code: "bad_pdf" });
  // A minimal page with no text layer exercises the same path as a scan.
  let pdf = "%PDF-1.4\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> >>"
  ];
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  const index = pdf.length;
  pdf += "xref\n0 4\n0000000000 65535 f \n" + offsets.join("") + "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" + index + "\n%%EOF\n";
  await assert.rejects(parseSource(Buffer.from(pdf), "application/pdf"), { code: "scan_pdf" });
});

test("Demo CV preserves exact confirmed text; PDF rejects stronger claims and invented numbers", async () => {
  const resume = await runTask("tailor_resume", profile, job, { mode: "demo", language: "vi" }) as Resume;
  assert.deepEqual(resume.bullets, [{ text: profile.claims[0].text, claimIds: ["c1"] }]);
  assert.ok(!JSON.stringify(resume).includes("Kubernetes"));
  for (const field of ["title", "summary", "coverLetter", "emailDraft"]) {
    await assert.rejects(renderPdf(profile, { ...resume, [field]: "Dẫn dắt đội ngũ 50 người." }, job), { code: "resume_evidence" });
  }
  for (const text of ["Dẫn dắt kiểm tra hệ thống", "Xây dựng PostgreSQL", "Tăng hiệu suất 30%"]) {
    await assert.rejects(renderPdf(profile, { ...resume, bullets: [{ text, claimIds: ["c1"] }] }), { code: "resume_evidence" });
  }
});

test("PDF Vietnamese text round trip with a long controlled CV", { skip: process.env.VC_PDF_TEST !== "1" }, async () => {
  const claims = Array.from({ length: 40 }, (_, index) => ({ ...profile.claims[0], id: String(index), text: "Kinh nghiệm số " + (index + 1) + " tại Việt Nam. " + "Tham gia kiểm thử hệ thống, kiểm tra tính ổn định và ghi nhận kết quả. ".repeat(4) }));
  const resume = { language: "vi", title: "Hồ sơ nghề nghiệp", summary: "", bullets: claims.map((claim) => ({ text: claim.text, claimIds: [claim.id] })), warnings: [], coverLetter: "", emailDraft: "" } as Resume;
  const url = "https://example.test/" + "portfolio".repeat(24);
  const pdf = await renderPdf({ ...profile, links: url, claims }, resume);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = getDocument({ data: Uint8Array.from(pdf) });
  try {
    const doc = await document.promise;
    assert.ok(doc.numPages > 1);
    const firstPage = await doc.getPage(1);
    const { items } = await firstPage.getTextContent();
    const columns = items.filter((item) => "str" in item && /example|portfolio/u.test(item.str));
    assert.ok(columns.length > 1, "Expected long URL to wrap");
    assert.ok(columns.every((item) => "str" in item && item.transform[4] + item.width <= firstPage.view[2]));
  }
  finally { await document.destroy(); }
  const parsed = await parseSource(pdf, "application/pdf");
  assert.match(parsed.text, /Nguyễn Thị Ánh/u);
  assert.match(parsed.text, /Kinh nghiệm/u);
  assert.ok(parsed.text.replace(/\s+/gu, "").includes(url));
  assert.match(parsed.text, /Kinh nghiệm số 40 tại Việt Nam/u);
  assert.ok(parsed.text.indexOf("Kinh nghiệm số 1 tại Việt Nam") < parsed.text.indexOf("Kinh nghiệm số 40 tại Việt Nam"));
});


test("Local HTTP provider validates readiness, output and per-attempt usage", async (context) => {
  const previous = { url: process.env.AI_BASE_URL, model: process.env.AI_MODEL, key: process.env.AI_API_KEY, outputParam: process.env.AI_OUTPUT_TOKEN_PARAM };
  const requests: Array<Record<string, unknown>> = [];
  const server = createServer(async (request, response) => {
    if (request.url === "/v1/models") {
      response.setHeader("Content-Type", "application/json");
      response.end('{"data":[{"id":"fixture"}]}');
      return;
    }
    const body: Buffer[] = [];
    for await (const chunk of request) body.push(Buffer.from(chunk));
    requests.push(JSON.parse(Buffer.concat(body).toString()));
    if (requests.length === 3) return;
    const selected = { quote: "Requires PostgreSQL.", claimIds: ["c1"], importance: "required" };
    const content = requests.length === 1 ? '{"claimIds":["c2"]}' : requests.length === 2 ? "not JSON" :
      JSON.stringify({ requirements: [requests.length === 6 ? { ...selected, quote: "Invented quote" } :
        requests.length === 7 ? { ...selected, claimIds: ["outside-snapshot"] } : selected],
        ...(requests.length === 8 ? { summary: "Led a team of 50 engineers." } : {}) });
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 42, ...(requests.length === 9 ? { completion_tokens: 4097 } : {}) } }));
  });
  server.listen(0, "127.0.0.1");
  context.after(() => {
    server.close();
    server.closeAllConnections();
    if (previous.url === undefined) delete process.env.AI_BASE_URL;
    else process.env.AI_BASE_URL = previous.url;
    if (previous.model === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = previous.model;
    if (previous.outputParam === undefined) delete process.env.AI_OUTPUT_TOKEN_PARAM;
    else process.env.AI_OUTPUT_TOKEN_PARAM = previous.outputParam;
    if (previous.key === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = previous.key;
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  process.env.AI_BASE_URL = "http://127.0.0.1:" + address.port + "/v1";
  process.env.AI_MODEL = "fixture";
  delete process.env.AI_API_KEY;
  delete process.env.AI_OUTPUT_TOKEN_PARAM;

  const { aiReadiness } = await import("../src/lib/domain");
  assert.equal((await aiReadiness()).ready, false);
  process.env.AI_OUTPUT_TOKEN_PARAM = "max_completion_tokens";
  assert.equal((await aiReadiness()).ready, true);
  const reports: Array<number | null> = [];
  const options = { mode: "live", language: "vi", onUsage: ({ inputTokens }: { inputTokens: number | null }) => { reports.push(inputTokens); } } as const;
  await assert.rejects(runTask("tailor_resume", profile, job, options), { code: "ai_evidence" });
  await assert.rejects(runTask("tailor_resume", profile, job, options), { code: "ai_invalid" });
  await assert.rejects(runTask("tailor_resume", profile, job, { ...options, signal: AbortSignal.timeout(150) }), { code: "ai_timeout" });
  assert.deepEqual(reports, [42, 42, null]);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].tools, undefined);
  assert.equal(requests[0].max_completion_tokens, 4096);
  const messages = requests[0].messages as { content: string }[];
  assert.equal(JSON.parse(messages[1].content).claims.length, 1);

  const liveJob = { ...job, workMode: "onsite", description: "Requires Postgr\u202eeSQL." };
  const remote = { ...profile, candidatePreferences: { workModes: { values: ["remote" as const], required: true } } };
  const first = await runTask("evaluate_fit", remote, liveJob, options) as Evaluation;
  const second = await runTask("evaluate_fit", profile, liveJob, options) as Evaluation;
  const liveMessages = requests[3].messages as { content: string }[];
  assert.equal(JSON.parse(liveMessages[1].content).description, "Requires PostgreSQL.");
  assert.notDeepEqual(requests[3].messages, requests[4].messages);
  assert.equal(first.schemaVersion, 2);
  assert.deepEqual(first.jd, { hash: normalizeJd(liveJob.description).hash, version: normalizeJd(liveJob.description).version });
  assert.equal(first.requirements[0].status, "partial");
  assert.deepEqual(first.requirements[0].evidence, [{ claimId: "c1", text: profile.claims[0].text }]);
  assert.equal(first.blockers.length, 1);
  assert.equal(second.blockers.length, 0);
  await assert.rejects(runTask("evaluate_fit", profile, liveJob, options), { code: "ai_evidence" });
  await assert.rejects(runTask("evaluate_fit", profile, liveJob, options), { code: "ai_evidence" });
  await assert.rejects(runTask("evaluate_fit", profile, liveJob, options), { code: "ai_invalid" });
  assert.equal(requests.length, 8);
  process.env.AI_OUTPUT_TOKEN_PARAM = "max_tokens";
  let excessOutput: number | null | undefined;
  await assert.rejects(runTask("evaluate_fit", profile, liveJob, {
    ...options, onUsage: ({ outputTokens }) => { excessOutput = outputTokens; },
  }), { code: "ai_invalid" });
  assert.equal(excessOutput, 4097);
  assert.equal(requests[8].max_tokens, 4096);
  assert.equal(requests[8].max_completion_tokens, undefined);

  const huge = { ...job, description: "ấ".repeat(50_000) };
  await assert.rejects(runTask("evaluate_fit", profile, huge, {
    ...options, beforeRequest: () => assert.fail("Oversized input reached reservation"),
  }), { code: "input_limit" });
  assert.equal(requests.length, 9);
});

test("Canonical JD keeps raw text separate and is idempotent", () => {
  const jd = normalizeJd("\uFEFFPhát triê\u0309n Pyth\u200Bon.\r\nLàm viê\u0323c từ xa.");
  assert.equal(jd.text, "Phát triển Python.\nLàm việc từ xa.");
  assert.deepEqual(normalizeJd(jd.text), jd);
});

test("Preference comparisons preserve unknown salary and distinguish soft conditions", () => {
  const preferred: Profile = {
    ...profile, candidatePreferences: {
      roles: { values: [job.title], required: false },
      workModes: { values: ["remote"], required: false },
      salary: { minimum: 25_000_000, currency: "VND", period: "month", basis: "gross", required: true }
    }
  };
  function check(salaryRaw: string) {
    return evaluatePreferences(preferred, { ...job, workMode: "onsite", locationRaw: "Đà Nẵng", salaryRaw }, "vi")
      .map(({ field, required, status }) => [field, required, status]);
  }
  assert.deepEqual(check(""), [["roles", false, "satisfied"], ["workModes", false, "violated"], ["salary", true, "unknown"]]);
  for (const salary of ["30 triệu VND/năm gross", "3,000 USD/tháng gross", "30 triệu VND/tháng net", "30 triệu VND/tháng", "30 triệu/tháng gross", "20–30 triệu VND/tháng gross"]) {
    assert.deepEqual(check(salary)[2], ["salary", true, "unknown"]);
  }
  assert.deepEqual(check("20–24 triệu VND/tháng gross")[2], ["salary", true, "violated"]);
  assert.deepEqual(check("25–35 triệu VND/tháng gross")[2], ["salary", true, "satisfied"]);
});

test("Import exposes the remaining segment positions without truncating raw text", async () => {
  const sourceId = "00000000-0000-4000-8000-000000000001";
  const text = "  " + Array.from({ length: 120 }, (_, index) => "Công việc số " + (index + 1)).join("\n") + "\n";
  const first = await parseSource(Buffer.from(text), "text/plain", sourceId);
  assert.deepEqual([first.text, first.totalSegments, first.proposedCount, first.limited], [text, 120, 100, true]);
  const tail = sourceCandidates(first.text, 100, sourceId);
  assert.deepEqual([tail.offset, tail.proposedCount, tail.limited], [100, 20, false]);
  assert.equal(tail.claims.at(-1)?.text, "Công việc số 120");
  assert.equal(tail.claims.at(-1)?.confirmed, false);
  assert.equal(tail.claims.at(-1)?.sourceId, sourceId);
  assert.equal(sourceCandidates(text, 119, sourceId).claims[0].id, tail.claims.at(-1)?.id);
});
