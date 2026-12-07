import type { CandidatePreferences, Job, PreferenceCheck, Profile } from "./contracts";
import { analyzeSalary, normalizeLocation } from "./job-metadata";

const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase("vi").trim().replace(/\s+/gu, " ");
const missing = /^(?:unknown|không rõ|không xác định|chưa rõ|n\/a)$/iu;
const statusFor = (accepted: string[], known: string | null) => known === null ? "unknown" :
  accepted.includes(known) ? "satisfied" : "violated";

export function evaluatePreferences(profile: Profile, job: Job, language: "vi" | "en"): PreferenceCheck[] {
  const rows: PreferenceCheck[] = [];
  const { roles, locations, workModes, relocation, salary } = profile.candidatePreferences ?? {};
  const vi = language === "vi";
  const source = job.provenance ? job.provenance.sourceId + " · " + job.provenance.sourceJobId :
    (vi ? "JD đã lưu" : "Saved job");
  const fieldSource = (value?: string) => source + " · " + (value || (vi ? "chưa có dữ liệu" : "unavailable"));
  const add = (field: keyof CandidatePreferences, required: boolean, status: PreferenceCheck["status"], profileSource: string, jobSource: string, explanation?: string) =>
    rows.push({ field, required, status, profileSource, jobSource, explanation: explanation ?? {
      satisfied: vi ? "Thông tin nguồn phù hợp với nguyện vọng đã chọn." : "The source matches this preference.",
      violated: vi ? "Thông tin nguồn nằm ngoài nguyện vọng đã chọn." : "The source is outside this preference.",
      unknown: vi ? "Chưa đủ thông tin có thể đối chiếu." : "There is insufficient comparable information."
    }[status] });
  if (roles) {
    const actual = fold(job.title);
    // ponytail: exact roles only; compare aliases when a user-reviewed role taxonomy exists.
    add("roles", roles.required, statusFor(roles.values.map(fold), actual && !missing.test(actual) ? actual : null),
      roles.values.join(" · "), fieldSource(job.title));
  }
  if (locations) {
    const actual = fold(job.locationRaw ?? "");
    const city = normalizeLocation(actual);
    const values = locations.values.map((value) => normalizeLocation(value) ?? fold(value));
    // Unstructured multi-site and regional postings cannot prove a mismatch.
    const status = actual && !missing.test(actual) && values.includes(city ?? actual) ? "satisfied" :
      city && locations.values.every((value) => normalizeLocation(value)) ? "violated" : "unknown";
    add("locations", locations.required, status, locations.values.join(" · "), fieldSource(job.locationRaw));
  }
  if (workModes) {
    const actual = fold(job.workMode ?? "");
    add("workModes", workModes.required, statusFor(workModes.values, /^(remote|hybrid|onsite)$/u.test(actual) ? actual : null),
      workModes.values.join(" · "), fieldSource(job.workMode));
  }
  if (relocation) {
    const required = job.relocationRequired;
    const status = required === undefined ? "unknown" : required && !relocation.willing ? "violated" : "satisfied";
    add("relocation", relocation.required, status, relocation.willing ? (vi ? "Có thể chuyển nơi ở" : "Willing to relocate") :
      (vi ? "Không thể chuyển nơi ở" : "Cannot relocate"), fieldSource(required === undefined ? undefined :
        required ? (vi ? "Cần chuyển nơi ở" : "Relocation required") : (vi ? "Không cần chuyển nơi ở" : "Relocation not required")));
  }
  if (salary) {
    const published = analyzeSalary(job.salaryRaw ?? "", false);
    const comparable = salary.basis !== "unknown" && published.currency === salary.currency && published.period === salary.period && published.grossNet === salary.basis;
    const status = !comparable ? "unknown" : published.max !== null && published.max < salary.minimum ? "violated" :
      published.min !== null && published.min >= salary.minimum ? "satisfied" : "unknown";
    add("salary", salary.required, status, salary.minimum + " " + salary.currency + "/" + salary.period + " " + salary.basis,
      fieldSource(job.salaryRaw), status === "unknown" ? (vi ? "Nguồn thiếu đơn vị so sánh hoặc khoảng lương chưa xác nhận được mức tối thiểu." :
        "Comparable units are missing or the range does not establish the minimum.") : undefined);
  }
  return rows;
}
