import { isIPv4 } from "node:net";
import { z } from "zod";
import { createRequire } from "node:module";
import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import type { SourceInfo } from "./contracts";
import { DomainError } from "./domain";

const rootRequire = createRequire(process.cwd() + "/package.json");
const { parseListingPage } = rootRequire("../providers/careerviet.mjs") as {
  parseListingPage(html: string): { url: string; title: string; company: string; location: string; postedAt?: number }[];
};
const { htmlToText } = rootRequire("../providers/_html-to-text.mjs") as { htmlToText(html: string, options: { cap: number }): string };
const { isBlockedAddress } = rootRequire("../providers/_ip-guard.mjs") as { isBlockedAddress(address: string): boolean };

export function normalizeLocation(raw: string) {
  const normalized = raw.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string> = {
    tphochiminh: "VN-SG", tphcm: "VN-SG", hcm: "VN-SG", hcmc: "VN-SG", hochiminh: "VN-SG",
    hochiminhcity: "VN-SG", thanhphohochiminh: "VN-SG", saigon: "VN-SG",
    hanoi: "VN-HN", danang: "VN-DN"
  };
  return aliases[normalized] ?? null;
}

export function analyzeSalary(raw: string) {
  const value = raw.normalize("NFC").toLocaleLowerCase("vi");
  const currencies = new Set(value.match(/\bvnd\b|vnđ|₫|\busd\b|\beur\b|€|\bsgd\b|\bjpy\b|\baud\b|\bgbp\b|£|\bcad\b/gu)?.map((unit) => ({ "₫": "vnd", "vnđ": "vnd", "€": "eur", "£": "gbp" }[unit] ?? unit)));
  const unit = [...currencies][0];
  const currency = currencies.size > 1 ? null : unit?.toUpperCase() ?? (/triệu|nghìn|ngàn/u.test(value) ? "VND" : null);
  const period = /tháng|month|monthly/u.test(value) ? "month" : /năm|year|annual/u.test(value) ? "year" : /giờ|hour/u.test(value) ? "hour" : null;
  const grossNet = /\bgross\b/u.test(value) && !/\bnet\b/u.test(value) ? "gross" : /\bnet\b/u.test(value) && !/\bgross\b/u.test(value) ? "net" : "unknown";
  const result = { raw, currency, period, grossNet, min: null as number | null, max: null as number | null, kind: "undisclosed" };
  if (/th[ỏo]a\s*thu[ậa]n|negotiable|thương lượng/u.test(value)) return { ...result, kind: "negotiable" };
  const amount = value.split(/\+|\bbonus\b|\bcommission\b|\bthưởng\b|\bhoa hồng\b/u, 1)[0];
  const numbers = [...amount.matchAll(/(\d+(?:[.,]\d+)*)(?:\s*(triệu|nghìn|ngàn|[kKmM]\b))?/gu)];
  if (!currency || !numbers.length || numbers.length > 2) return result;
  const magnitude = numbers.at(-1)?.[2];
  const parsed = numbers.map((match) => {
    const suffix = match[2] ?? magnitude;
    const separator = /^\d{1,3}(?:[.,]\d{3})+$/u.test(match[1]);
    const base = Number(separator ? match[1].replace(/[.,]/gu, "") : match[1].replace(",", "."));
    return base * (suffix === "triệu" || suffix === "m" ? 1_000_000 : suffix ? 1_000 : 1);
  });
  const [min, max] = parsed;
  if (parsed.some((number) => !Number.isFinite(number) || number < 0)) return result;
  if (parsed.length === 1 && /tối đa|lên đến|up to/u.test(amount)) return { ...result, max: min, kind: "up_to" };
  if (parsed.length === 1 && /(?:^|\s)từ\s|\bfrom\b/u.test(amount)) return { ...result, min, kind: "from" };
  if (parsed.length === 2 && min <= max && /\d\s*(?:(?:triệu|nghìn|ngàn|[km]|vnd|usd|eur)\s*)?[-–—~]|\s(?:đến|to)\s/u.test(amount)) return { ...result, min, max, kind: "range" };
  return parsed.length === 1 ? { ...result, min, max: min, kind: "fixed" } : result;
}

export function canonicalPostingUrl(raw: string) {
  const url = new URL(raw);
  if (!["https:", "http:"].includes(url.protocol) || url.password || url.username) throw new DomainError("bad_url", "URL tin tuyển dụng không hợp lệ.");
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) if (/^(utm_|gclid$|fbclid$)/i.test(name)) url.searchParams.delete(name);
  url.searchParams.sort();
  return url.href;
}

const HOST = "careerviet.vn";
const PATH = "/viec-lam";
const GREENHOUSE_HOST = "boards-api.greenhouse.io";
const GREENHOUSE_SCOPE = "Một tin Stripe qua Greenhouse Job Board API công khai.";
const SCOPE = "Một trang danh sách công khai, chỉ đọc tiêu đề, công ty và địa điểm.";
const enabled = () => process.env.CAREERVIET_ENABLED === "1";

export function sourceStatus(): SourceInfo[] {
  return [
    { id: "manual", name: "Nhập JD thủ công", capability: "manual_only", health: "unknown", checkedAt: null, scope: "Nội dung ứng viên dán.", limitations: "Chưa xác nhận tình trạng tuyển dụng." },
    { id: "careerviet", name: "CareerViet", capability: enabled() ? "experimental" : "disabled", health: "unknown", checkedAt: null, scope: SCOPE, limitations: "Cần quyền sử dụng của nguồn. Chưa kiểm tra trực tiếp." },
    { id: "greenhouse-stripe", name: "Greenhouse · Stripe", capability: "experimental", health: "unknown", checkedAt: null, scope: GREENHOUSE_SCOPE, limitations: "Chỉ đọc theo ID, không suy ra quyền làm việc hoặc liveness từ JD đã dán." },
    { id: "itviec", name: "ITviec", capability: "disabled", health: "unknown", checkedAt: null, scope: "Đã khảo sát parser upstream.", limitations: "Chưa cấu hình và kiểm tra trực tiếp." },
    { id: "topdev", name: "TopDev", capability: "disabled", health: "unknown", checkedAt: null, scope: "Đã khảo sát scanner upstream.", limitations: "Chưa chạy Chromium với nguồn." }
  ];
}

export type SourceListing = { id: string; url: string; title: string; company: string; locationRaw: string; postedAt?: string; description?: string };
type Health = "unknown" | "healthy" | "partial" | "rate_limited" | "blocked" | "error";
type ListingResult = { health: Health; checkedAt: string; scope: string; listings: SourceListing[] };

export function readListing(host: string, path: string, ip: string, contentType: string, signal: AbortSignal): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    // A single fixed-host URL with a pinned public IP; redirects and page subresources are never loaded.
    const req = request({ hostname: ip, servername: host, port: 443, path, signal,
      headers: { Host: host, "User-Agent": "VietCareerAI/0.1", Accept: contentType } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status !== 200 || !String(res.headers["content-type"]).startsWith(contentType)) {
        res.destroy();
        resolve({ status, text: "" });
        return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2_000_000) req.destroy(new Error("Response too large"));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve({ status, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

export function listingResult(status: number, html: string): Pick<ListingResult, "health" | "listings"> {
  if (status === 429) return { health: "rate_limited", listings: [] };
  if ([401, 403, 451].includes(status) || /cloudflare challenge|cf-chl-|<title>access denied/i.test(html))
    return { health: "blocked", listings: [] };
  if (status !== 200 || !html) return { health: "error", listings: [] };
  try {
    const rows = parseListingPage(html);
    const listings = new Map<string, SourceListing>();
    for (const row of rows.slice(0, 40)) {
      const url = canonicalPostingUrl(row.url);
      const id = /\.([a-f\d]{8})\.html$/i.exec(new URL(url).pathname)?.[1].toUpperCase() ?? url;
      if (!listings.has(id)) listings.set(id, { id, url, title: row.title, company: row.company, locationRaw: row.location, ...(row.postedAt ? { postedAt: new Date(row.postedAt).toISOString() } : {}) });
    }
    return { health: listings.size ? "healthy" : "partial", listings: [...listings.values()] };
  } catch {
    return { health: "partial", listings: [] };
  }
}

export async function publicIp(host: string) {
  const resolver = new Resolver({ timeout: 2_000, tries: 1 });
  const addresses = await resolver.resolve4(host);
  return addresses.length && addresses.every((ip) => isIPv4(ip) && !isBlockedAddress(ip)) ? addresses[0] : null;
}

export async function scanCareerViet(signal?: AbortSignal): Promise<ListingResult> {
  const checkedAt = new Date().toISOString();
  const scope = SCOPE;
  if (!enabled()) return { health: "unknown", checkedAt, scope, listings: [] };
  const timeout = AbortSignal.timeout(8_000);
  try {
    const address = await publicIp(HOST);
    if (!address) return { health: "blocked", checkedAt, scope, listings: [] };
    const { status, text } = await readListing(HOST, PATH, address, "text/html", signal ? AbortSignal.any([timeout, signal]) : timeout);
    return { ...listingResult(status, text), checkedAt, scope };
  } catch {
    return { health: "error", checkedAt, scope, listings: [] };
  }
}

const greenhouseJob = z.object({
  id: z.number().int().positive(), title: z.string().min(1).max(300), content: z.string().min(1).max(300_000),
  first_published: z.iso.datetime({ offset: true }).nullish(), location: z.object({ name: z.string().max(500) })
});

export async function probeGreenhouseStripe(jobId: string, signal?: AbortSignal): Promise<ListingResult> {
  if (!/^\d{5,12}$/.test(jobId)) throw new DomainError("bad_url", "ID tin tuyển dụng Greenhouse không hợp lệ.");
  const checkedAt = new Date().toISOString();
  const scope = GREENHOUSE_SCOPE;
  const timeout = AbortSignal.timeout(8_000);
  try {
    const address = await publicIp(GREENHOUSE_HOST);
    if (!address) return { health: "blocked", checkedAt, scope, listings: [] };
    const { status, text } = await readListing(GREENHOUSE_HOST, "/v1/boards/stripe/jobs/" + jobId, address, "application/json",
      signal ? AbortSignal.any([timeout, signal]) : timeout);
    if (status !== 200 || !text) {
      const { health } = listingResult(status, "");
      return { health, checkedAt, scope, listings: [] };
    }
    const result = greenhouseJob.safeParse(JSON.parse(text));
    if (!result.success || String(result.data.id) !== jobId) return { health: "partial", checkedAt, scope, listings: [] };
    const job = result.data;
    const description = htmlToText(job.content, { cap: 30_000 });
    if (!description) return { health: "partial", checkedAt, scope, listings: [] };
    return { health: "healthy", checkedAt, scope, listings: [{
      id: jobId, title: job.title, company: "Stripe", locationRaw: job.location.name, description,
      url: "https://job-boards.greenhouse.io/stripe/jobs/" + jobId,
      ...(job.first_published ? { postedAt: new Date(job.first_published).toISOString() } : {})
    }] };
  } catch {
    return { health: "error", checkedAt, scope, listings: [] };
  }
}
