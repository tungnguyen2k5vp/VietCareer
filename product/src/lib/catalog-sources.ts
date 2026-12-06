import { createRequire } from "node:module";
import { z } from "zod";
import type { SourceInfo } from "./contracts";
import { DomainError } from "./domain";
import { normalizeLocation, publicIp, readListing } from "./sources";

const { htmlToText } = createRequire(process.cwd() + "/package.json")("../providers/_html-to-text.mjs") as {
  htmlToText(html: string, options: { cap: number }): string;
};

export type CatalogJob = {
  sourceId: string; sourceJobId: string; title: string; company: string; description: string;
  sourceUrl: string; applyUrl: string; locationRaw: string; city: string; country: string;
  workMode: "onsite" | "hybrid" | "remote" | "unknown"; department: string; employmentType: string;
  salaryRaw: string; publishedAt: string | null; fetchedAt: string; eligibility: "vietnam" | "worldwide" | "unknown";
};

type Health = "unknown" | "healthy" | "partial" | "rate_limited" | "blocked" | "error";
export type CatalogSource = SourceInfo & { employer: string; health: Health; count: number };

const employers = [
  ["smartrecruiters-bosch", "BoschGroup", "Bosch Group"],
  ["smartrecruiters-grab", "Grab", "Grab"],
  ["smartrecruiters-renesas", "RenesasElectronics", "Renesas Electronics"],
  ["smartrecruiters-gameloft", "Gameloft", "Gameloft"],
  ["smartrecruiters-endava", "Endava", "Endava"],
  ["smartrecruiters-qima", "QIMA", "QIMA"],
  ["smartrecruiters-avery-dennison", "AveryDennison", "Avery Dennison"],
  ["greenhouse-axon", "axon", "Axon"]
] as const;

type Employer = (typeof employers)[number];
const pageSize = 100;
// ponytail: Three pages cover the current boards. Raise the cap when the source reports partial coverage.
const maxPages = 3;
export const catalogSourceDefinitions: CatalogSource[] = employers.map(([id, , employer]) => ({
  id, employer, name: employer + (id === "greenhouse-axon" ? " · Greenhouse" : " · SmartRecruiters"),
  capability: "experimental", health: "unknown", checkedAt: null, count: 0,
  scope: "Tin tuyển dụng công khai có địa điểm tại Việt Nam.",
  limitations: "Theo danh sách doanh nghiệp đã kết nối. Địa điểm không xác nhận quyền làm việc; tin có thể đóng sau lần kiểm tra."
}));

const shortText = z.string().trim().max(500);
const label = z.object({ label: shortText.nullish() }).nullish();
const section = z.object({ title: shortText.nullish(), text: z.string().max(300_000).nullish() }).nullish();
const smart = z.object({
  id: z.string().regex(/^\d{9,20}$/), name: shortText.min(1),
  releasedDate: shortText.nullish(), visibility: shortText.nullish(), active: z.boolean().nullish(),
  location: z.object({
    country: shortText, city: shortText.nullish(), region: shortText.nullish(),
    fullLocation: shortText.nullish(), remote: z.boolean().nullish(), hybrid: z.boolean().nullish()
  }),
  department: label, function: label, typeOfEmployment: label,
  jobAd: z.object({ sections: z.object({ jobDescription: section, qualifications: section, additionalInformation: section }) }).nullish()
});
const green = z.object({
  id: z.number().int().min(10_000).max(999_999_999_999), title: shortText.min(1), first_published: shortText.nullish(),
  location: z.object({ name: shortText }), content: z.string().max(300_000).nullish(),
  metadata: z.array(z.object({ name: z.string(), value: z.unknown() })).nullish()
});
const smartList = z.object({ content: z.array(z.unknown()).max(pageSize), totalFound: z.number().int().nonnegative() });
const greenList = z.object({ jobs: z.array(z.unknown()) });

function employerFor(sourceId: string) {
  const employer = employers.find(([id]) => id === sourceId);
  if (!employer) throw new DomainError("bad_url", "Nguồn tuyển dụng không hợp lệ.");
  return employer;
}

export function catalogEndpoint(sourceId: string, jobId?: string) {
  const [id, board] = employerFor(sourceId);
  const isGreen = id === "greenhouse-axon";
  if (jobId !== undefined && !(isGreen ? /^\d{5,12}$/ : /^\d{9,20}$/).test(jobId))
    throw new DomainError("bad_url", "Mã tin tuyển dụng không hợp lệ.");
  const host = isGreen ? "boards-api.greenhouse.io" : "api.smartrecruiters.com";
  const base = isGreen ? "/v1/boards/" + board + "/jobs" : "/v1/companies/" + board + "/postings";
  return { host, path: jobId === undefined ? base : base + "/" + jobId };
}

function ascii(raw: string) {
  return raw.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
}

function cityName(city: string) {
  const labels: Record<string, string> = { "VN-SG": "TP. Hồ Chí Minh", "VN-HN": "Hà Nội", "VN-DN": "Đà Nẵng" };
  return labels[normalizeLocation(city) ?? ""] ?? city;
}

function published(raw: string | null | undefined) {
  const parsed = z.iso.datetime({ offset: true }).safeParse(raw);
  const millis = parsed.success ? Date.parse(parsed.data) : NaN;
  return Number.isFinite(millis) ? new Date(millis).toISOString() : null;
}

function parseJob(employer: Employer, row: unknown, fetchedAt: string): CatalogJob | null {
  const [sourceId, board, company] = employer;
  const shared = { sourceId, company, fetchedAt, salaryRaw: "", eligibility: "vietnam", country: "VN" } as const;
  if (sourceId === "greenhouse-axon") {
    const data = green.parse(row);
    const locationRaw = data.location.name;
    const parts = locationRaw.split(",").map((part) => part.trim()).filter(Boolean);
    if (!parts.some((part) => /^(?:viet\s?nam|vn)$/.test(ascii(part)))) return null;
    const field = (name: string) => shortText.safeParse(data.metadata?.find((item) => item.name === name)?.value).data ?? "";
    const sourceJobId = String(data.id);
    const sourceUrl = "https://job-boards.greenhouse.io/" + board + "/jobs/" + sourceJobId;
    return {
      ...shared, sourceJobId, title: data.title, sourceUrl, applyUrl: sourceUrl,
      locationRaw, city: parts.length > 1 ? cityName(parts[0]) : "",
      workMode: "unknown", department: field("Job Family"), employmentType: field("Employee Type"),
      publishedAt: published(data.first_published),
      description: data.content ? htmlToText(data.content, { cap: 30_000 }) : ""
    };
  }
  const data = smart.parse(row);
  if (data.location.country.toLowerCase() !== "vn" || data.active === false || (data.visibility && data.visibility !== "PUBLIC")) return null;
  const { city, region, fullLocation, remote, hybrid } = data.location;
  const { jobDescription, qualifications, additionalInformation } = data.jobAd?.sections ?? {};
  const description = [jobDescription, qualifications, additionalInformation].map((part) => {
    const body = part?.text ? htmlToText(part.text, { cap: 30_000 }) : "";
    return body ? [part?.title, body].filter(Boolean).join("\n") : "";
  }).filter(Boolean).join("\n\n").slice(0, 30_000);
  const sourceUrl = "https://jobs.smartrecruiters.com/" + board + "/" + data.id;
  return {
    ...shared, sourceJobId: data.id, title: data.name, sourceUrl, applyUrl: sourceUrl + "?oga=true",
    locationRaw: fullLocation || [city, region, "Vietnam"].filter(Boolean).join(", "), city: cityName(city || region || ""),
    workMode: remote === true ? "remote" : hybrid === true ? "hybrid" : remote === false && hybrid === false ? "onsite" : "unknown",
    department: data.department?.label || data.function?.label || "", employmentType: data.typeOfEmployment?.label || "",
    publishedAt: published(data.releasedDate), description
  };
}

export function parseCatalogJob(sourceId: string, row: unknown, fetchedAt: string) {
  return parseJob(employerFor(sourceId), row, fetchedAt);
}

function failedHealth(status: number): Health {
  if (status === 429) return "rate_limited";
  if ([401, 403, 451].includes(status)) return "blocked";
  return "error";
}

export async function fetchCatalogSource(sourceId: string): Promise<{ source: CatalogSource; jobs: CatalogJob[] }> {
  const employer = employerFor(sourceId);
  const definition = catalogSourceDefinitions.find(({ id }) => id === sourceId)!;
  const checkedAt = new Date().toISOString();
  const jobs = new Map<string, CatalogJob>();
  const result = (health: Health) => ({
    source: { ...definition, health, checkedAt, count: jobs.size }, jobs: [...jobs.values()]
  });
  let partial = false;
  const isGreen = sourceId === "greenhouse-axon";
  const { host, path } = catalogEndpoint(sourceId);
  const timeout = AbortSignal.timeout(8_000);
  try {
    const ip = await publicIp(host);
    if (!ip) return result("blocked");
    for (let page = 0; page < (isGreen ? 1 : maxPages); page++) {
      const offset = page * pageSize;
      const query = isGreen ? "" : "?country=vn&destination=PUBLIC&limit=" + pageSize + "&offset=" + offset;
      const { status, text } = await readListing(host, path + query, ip, "application/json", timeout);
      if (status !== 200 || !text) return result(jobs.size ? "partial" : failedHealth(status));
      const payload: unknown = JSON.parse(text);
      const batch = isGreen ? { content: greenList.parse(payload).jobs, totalFound: 0 } : smartList.parse(payload);
      for (const row of batch.content) {
        try {
          const job = parseJob(employer, row, checkedAt);
          if (job) {
            if (jobs.has(job.sourceJobId)) partial = true;
            jobs.set(job.sourceJobId, job);
          }
        } catch (error) {
          if (!(error instanceof z.ZodError)) throw error;
          partial = true;
        }
      }
      if (offset + batch.content.length >= batch.totalFound) return result(partial ? "partial" : "healthy");
      if (batch.content.length < pageSize) break;
    }
    return result("partial");
  } catch {
    return result(jobs.size ? "partial" : "error");
  }
}

export async function fetchCatalogDetail(sourceId: string, sourceJobId: string): Promise<CatalogJob> {
  const { host, path } = catalogEndpoint(sourceId, sourceJobId);
  const timeout = AbortSignal.timeout(8_000);
  const checkedAt = new Date().toISOString();
  try {
    const ip = await publicIp(host);
    if (!ip) throw new Error("No public IPv4 address");
    const { status, text } = await readListing(host, path, ip, "application/json", timeout);
    if (status === 404 || status === 410) throw missingPosting();
    if (status !== 200 || !text) throw new Error("Source unavailable");
    const job = parseCatalogJob(sourceId, JSON.parse(text), checkedAt);
    if (!job || job.sourceJobId !== sourceJobId) throw missingPosting();
    if (!job.description) throw new Error("Source returned no job description");
    return job;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("source_unavailable", "Đang không lấy được mô tả từ nguồn tuyển dụng.", true);
  }
}

function missingPosting() {
  return new DomainError("source_posting_missing", "Tin đã đóng hoặc không còn địa điểm tại Việt Nam.");
}
