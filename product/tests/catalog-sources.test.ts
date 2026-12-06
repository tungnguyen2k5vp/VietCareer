import assert from "node:assert/strict";
import { Resolver } from "node:dns/promises";
import { test } from "node:test";
import { catalogEndpoint, parseCatalogJob } from "../src/lib/catalog-sources";
import { publicIp } from "../src/lib/sources";

test("catalog adapters use fixed public boards and preserve only source-backed job metadata", () => {
  const fetchedAt = "2026-12-06T12:00:00.000Z";
  const smartId = "smartrecruiters-gameloft";
  const row = {
    id: "744000162478759",
    name: "Sound Designer Intern",
    releasedDate: "2026-11-19T10:06:35.985Z",
    location: { country: "vn", city: "Hanoi", hybrid: true, remote: false, fullLocation: "Hanoi, Vietnam" },
    typeOfEmployment: { label: "Intern" },
    postingUrl: "https://outside.example/job",
    applyUrl: "javascript:alert(1)",
    jobAd: { sections: { jobDescription: { title: "Job Description", text: "<p>Design game audio.</p><script>hidden</script>" } } }
  };
  assert.deepEqual(catalogEndpoint(smartId, row.id), {
    host: "api.smartrecruiters.com", path: "/v1/companies/Gameloft/postings/" + row.id
  });
  for (const id of ["https://127.0.0.1", "../jobs", row.id + "?host=169.254.169.254", row.id + "\n", "%2e%2e"]) {
    assert.throws(() => catalogEndpoint(smartId, id), { code: "bad_url" });
  }
  assert.throws(() => catalogEndpoint("__proto__", row.id), { code: "bad_url" });
  const job = parseCatalogJob(smartId, row, fetchedAt);
  assert.ok(job);
  assert.equal(job.city, "Hà Nội");
  assert.equal(job.country, "VN");
  assert.equal(job.eligibility, "vietnam");
  assert.equal(job.workMode, "hybrid");
  assert.equal(job.salaryRaw, "");
  assert.equal(job.publishedAt, row.releasedDate);
  assert.equal(job.fetchedAt, fetchedAt);
  assert.equal(job.sourceUrl, "https://jobs.smartrecruiters.com/Gameloft/" + row.id);
  assert.equal(job.applyUrl, job.sourceUrl + "?oga=true");
  assert.equal(job.description, "Job Description\nDesign game audio.");
  assert.equal(parseCatalogJob(smartId, { ...row, active: false }, fetchedAt), null);
  assert.equal(parseCatalogJob(smartId, { ...row, visibility: "INTERNAL" }, fetchedAt), null);
  assert.equal(parseCatalogJob(smartId, { ...row, location: { country: "us", remote: true } }, fetchedAt), null);
  assert.equal(parseCatalogJob(smartId, { ...row, location: { country: "vn" } }, fetchedAt)?.workMode, "unknown");

  const greenRow = { id: 7997833003, title: "Engineer", location: { name: "Ho Chi Minh City, Vietnam" }, updated_at: fetchedAt };
  const axon = parseCatalogJob("greenhouse-axon", greenRow, fetchedAt);
  assert.equal(axon?.city, "TP. Hồ Chí Minh");
  assert.equal(axon?.publishedAt, null);
  assert.equal(axon?.workMode, "unknown");
  assert.equal(parseCatalogJob("greenhouse-axon", { ...greenRow, location: { name: "Remote, US" } }, fetchedAt), null);
});

test("DNS pinning rejects private and mixed results before the HTTP request", async (t) => {
  let addresses = ["8.8.8.8"];
  t.mock.method(Resolver.prototype, "resolve4", async () => addresses);
  assert.equal(await publicIp("api.smartrecruiters.com"), "8.8.8.8");
  for (addresses of [[], ["0.0.0.0"], ["127.0.0.1"], ["8.8.8.8", "169.254.169.254"], ["::1"]]) {
    assert.equal(await publicIp("api.smartrecruiters.com"), null);
  }
});
