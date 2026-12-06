import { z } from "zod";
import {
  catalogSourceDefinitions, fetchCatalogDetail, fetchCatalogSource,
  type CatalogJob, type CatalogSource,
} from "./catalog-sources";
import { db, transaction } from "./db";
import { DomainError } from "./domain";
import { ApiError } from "./http";
import { canonicalUrl, mutation } from "./inputs";
import { saveCatalogJob } from "./store";

const pageSize = 24;
const sourceIds = new Set(catalogSourceDefinitions.map(({ id }) => id));
const facet = z.string().trim().max(200).default("");
const filters = z.object({
  q: facet, city: facet, company: facet, department: facet,
  workMode: z.enum(["", "onsite", "hybrid", "remote", "unknown"]).default(""),
  sort: z.enum(["newest", "title", "company"]).default("newest"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const sortSql = {
  newest: "coalesce(published_at,fetched_at) DESC",
  title: "lower(listing->>'title')",
  company: "lower(listing->>'company'),lower(listing->>'title')",
};
const sourceErrors = {
  blocked: "Nhà tuyển dụng từ chối truy cập nguồn dữ liệu.",
  rate_limited: "Nguồn tuyển dụng đang giới hạn số lượt truy cập.",
  error: "Chưa thể tải nguồn tuyển dụng.",
};

type CatalogListing = Omit<CatalogJob, "description"> & { description?: string };
export type CatalogItem = CatalogListing & { id: string };
type SourceRun = { source_id: string; report: CatalogSource | null; last_success_at: Date | null; count: number };
type Facets = { cities: string[]; companies: string[]; departments: string[] };

export const foldCatalogText = (text: string) =>
  text.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "").replaceAll("đ", "d");

export function catalogId(sourceId: string, sourceJobId: string) {
  return Buffer.from(JSON.stringify([sourceId, sourceJobId])).toString("base64url");
}

export function parseCatalogId(id: string): [string, string] {
  if (/^[A-Za-z0-9_-]{1,320}$/.test(id)) {
    try {
      const [source, posting] = JSON.parse(Buffer.from(id, "base64url").toString("utf8"));
      if (sourceIds.has(source) && typeof posting === "string" && posting.length > 0 &&
        posting.length <= 128 && id === catalogId(source, posting)) return [source, posting];
    } catch { /* malformed catalog ID */ }
  }
  throw new ApiError(404, "Không tìm thấy tin tuyển dụng.");
}

function catalogItem({ description, ...job }: CatalogListing, includeDescription = false): CatalogItem {
  return { ...job, id: catalogId(job.sourceId, job.sourceJobId), ...(includeDescription ? { description } : {}) };
}

function vietnamJob(job: CatalogJob) {
  const country = foldCatalogText(job.country.trim()).replace(/\s+/g, "");
  return country === "vn" || country === "vietnam" || (job.eligibility === "worldwide" && job.workMode === "remote");
}

export async function listCatalog(query: URLSearchParams) {
  const { q, city, company, department, workMode, sort, page } = filters.parse(Object.fromEntries(query));
  const terms = foldCatalogText(q).split(/\s+/).filter(Boolean);
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const scope = `FROM catalog_job WHERE source_id=ANY($6::text[]) AND NOT EXISTS (
        SELECT 1 FROM unnest($1::text[]) AS term WHERE strpos(search_text,term)=0
      ) AND ($2='' OR listing->>'city'=$2) AND ($3='' OR listing->>'company'=$3)
        AND ($4='' OR listing->>'department'=$4) AND ($5='' OR listing->>'workMode'=$5)`;
    const args = [terms, city, company, department, workMode, [...sourceIds]];
    const { rows: [count] } = await client.query<{ total: number }>(`SELECT count(*)::int AS total ${scope}`, args);
    const { rows } = await client.query<{ listing: CatalogListing }>(
      `SELECT listing ${scope} ORDER BY ${sortSql[sort]}, source_id,source_job_id LIMIT $7 OFFSET $8`,
      [...args, pageSize, (page - 1) * pageSize]);
    const { rows: [all] } = await client.query<Facets & { updated_at: Date | null }>(`SELECT
      array_agg(DISTINCT listing->>'city' ORDER BY listing->>'city') FILTER (WHERE listing->>'city'<>'') AS cities,
      array_agg(DISTINCT listing->>'company' ORDER BY listing->>'company') FILTER (WHERE listing->>'company'<>'') AS companies,
      array_agg(DISTINCT listing->>'department' ORDER BY listing->>'department') FILTER (WHERE listing->>'department'<>'') AS departments,
      max(fetched_at) AS updated_at
      FROM catalog_job WHERE source_id=ANY($1::text[])`, [[...sourceIds]]);
    const { rows: runs } = await client.query<SourceRun>(`SELECT r.source_id,r.report,r.last_success_at,count(j.source_job_id)::int AS count
      FROM catalog_source_run r LEFT JOIN catalog_job j USING (source_id) GROUP BY r.source_id`);
    const sources = catalogSourceDefinitions.map((definition) => {
      const run = runs.find(({ source_id }) => source_id === definition.id);
      const source = run?.report ?? definition;
      const lastSuccessAt = run?.last_success_at?.toISOString() ?? null;
      const stale = Boolean(run?.count && (!lastSuccessAt || (source.health !== "healthy" && source.health !== "partial") ||
        Date.now() - Date.parse(lastSuccessAt) > 24 * 60 * 60 * 1000));
      const error = source.health === "blocked" || source.health === "rate_limited" || source.health === "error" ?
        sourceErrors[source.health] : null;
      return { ...source, count: run?.count ?? 0, lastSuccessAt, stale, error };
    });
    return {
      jobs: rows.map(({ listing }) => catalogItem(listing)), total: count.total, page, pageSize,
      facets: { cities: all.cities ?? [], companies: all.companies ?? [], departments: all.departments ?? [] },
      sources, updatedAt: all.updated_at?.toISOString() ?? null,
    };
  });
}

export async function catalogDetail(owner: string, id: string) {
  const identity = parseCatalogId(id);
  const cached = await transaction(async (client) => {
    const { rows: [entry] } = await client.query<{ detail: CatalogJob | null; can_fetch: boolean }>(`SELECT
      CASE WHEN detail_fetched_at > now()-interval '10 minutes' THEN detail END AS detail,
      detail_attempted_at IS NULL OR detail_attempted_at < now()-interval '15 seconds' AS can_fetch
      FROM catalog_job WHERE source_id=$1 AND source_job_id=$2 FOR UPDATE`, identity);
    if (!entry) throw new ApiError(404, "Không tìm thấy tin tuyển dụng.");
    if (entry.detail) return entry.detail;
    if (!entry.can_fetch) throw new ApiError(503, "Nguồn đang được kiểm tra. Hãy thử lại sau.");

    const { rowCount } = await client.query(`INSERT INTO catalog_detail_limit(owner_id) VALUES($1)
      ON CONFLICT(owner_id) DO UPDATE SET
        attempts=CASE WHEN catalog_detail_limit.window_start<now()-interval '1 minute' THEN 1
          ELSE catalog_detail_limit.attempts+1 END,
        window_start=CASE WHEN catalog_detail_limit.window_start<now()-interval '1 minute' THEN now()
          ELSE catalog_detail_limit.window_start END
      WHERE catalog_detail_limit.window_start<now()-interval '1 minute' OR catalog_detail_limit.attempts<30
      RETURNING 1`, [owner]);
    if (!rowCount) throw new ApiError(429, "Đã đạt giới hạn kiểm tra tin tuyển dụng. Hãy thử lại sau một phút.");
    await client.query("UPDATE catalog_job SET detail_attempted_at=now() WHERE source_id=$1 AND source_job_id=$2", identity);
    return null;
  });
  if (cached) return { job: catalogItem(cached, true) };

  let job: CatalogJob;
  try { job = await fetchCatalogDetail(...identity); }
  catch (error) {
    if (error instanceof DomainError && error.code === "source_posting_missing") {
      await db().query("DELETE FROM catalog_job WHERE source_id=$1 AND source_job_id=$2", identity);
      throw new ApiError(404, "Nhà tuyển dụng không còn hiển thị tin này.");
    }
    if (error instanceof DomainError) throw new ApiError(503, "Chưa thể xác minh tin với nhà tuyển dụng. Hãy thử lại sau.");
    throw error;
  }
  if (job.sourceId !== identity[0] || job.sourceJobId !== identity[1] || !vietnamJob(job)) {
    throw new ApiError(404, "Nhà tuyển dụng không còn hiển thị tin này cho ứng viên ở Việt Nam.");
  }
  await db().query(`UPDATE catalog_job SET detail=$3,detail_fetched_at=$4
    WHERE source_id=$1 AND source_job_id=$2`, [...identity, job, job.fetchedAt]);
  return { job: catalogItem(job, true) };
}

export async function saveFromCatalog(owner: string, id: string) {
  const { rows: [settings] } = await db().query<{ mode: string }>("SELECT mode FROM workspace_settings WHERE owner_id=$1", [owner]);
  if (settings?.mode === "demo") throw new ApiError(422, "Hãy dùng tài khoản thật để lưu việc làm từ nhà tuyển dụng.");
  const { job } = await catalogDetail(owner, id);
  if (!job.description?.trim()) throw new ApiError(422, "Nhà tuyển dụng chưa cung cấp nội dung mô tả công việc.");
  const input = mutation.parse({
    action: "save_job", title: job.title.slice(0, 200), company: job.company.slice(0, 200), description: job.description.slice(0, 50_000),
    url: job.sourceUrl, locationRaw: job.locationRaw.slice(0, 200), workMode: job.workMode, salaryRaw: job.salaryRaw.slice(0, 300),
  });
  if (input.action !== "save_job") throw new Error("Expected a save_job mutation");
  const { action: _action, ...snapshot } = input;
  return saveCatalogJob(owner, snapshot, {
    sourceId: job.sourceId, sourceJobId: job.sourceJobId, fetchedAt: job.fetchedAt, postedAt: job.publishedAt ?? undefined,
  });
}

async function syncSource(definition: CatalogSource) {
  const { id } = definition;
  const { rowCount } = await db().query(`INSERT INTO catalog_source_run(source_id) VALUES($1)
    ON CONFLICT(source_id) DO UPDATE SET attempted_at=now()
    WHERE catalog_source_run.attempted_at<now()-interval '15 minutes' RETURNING 1`, [id]);
  if (!rowCount) return { skipped: true };

  const { source, jobs } = await fetchCatalogSource(id).catch(() => ({
    source: { ...definition, health: "error" as const, checkedAt: new Date().toISOString(),
      limitations: "Chưa thể tải danh sách từ nhà tuyển dụng." },
    jobs: [],
  }));
  const usable = source.health === "healthy" || source.health === "partial";
  const unique = new Map(jobs.filter((job) => job.sourceId === id && job.sourceJobId.length > 0 &&
    job.sourceJobId.length <= 128 && vietnamJob(job) && canonicalUrl(job.sourceUrl) && canonicalUrl(job.applyUrl))
    .map((job) => [job.sourceJobId, job]));
  const rows = [...unique.values()].map(({ description: _description, ...job }) => ({
    source_job_id: job.sourceJobId, listing: job, published_at: job.publishedAt, fetched_at: job.fetchedAt,
    search_text: foldCatalogText([job.title, job.company, job.city, job.locationRaw, job.department, job.employmentType].join(" ")),
  }));
  await transaction(async (client) => {
    if (usable && rows.length) {
      await client.query(`INSERT INTO catalog_job(source_id,source_job_id,listing,search_text,published_at,fetched_at)
        SELECT $1,source_job_id,listing,search_text,published_at,fetched_at FROM jsonb_to_recordset($2::jsonb)
          AS entry(source_job_id text,listing jsonb,search_text text,published_at timestamptz,fetched_at timestamptz)
        ON CONFLICT(source_id,source_job_id) DO UPDATE SET listing=excluded.listing,search_text=excluded.search_text,
          published_at=excluded.published_at,fetched_at=excluded.fetched_at`, [id, JSON.stringify(rows)]);
    }
    if (source.health === "healthy") {
      await client.query("DELETE FROM catalog_job WHERE source_id=$1 AND NOT (source_job_id=ANY($2::text[]))", [id, [...unique.keys()]]);
    }
    await client.query(`UPDATE catalog_source_run SET checked_at=now(),report=$2,
      last_success_at=CASE WHEN $3 THEN now() ELSE last_success_at END WHERE source_id=$1`,
    [id, source, source.health === "healthy" || (usable && rows.length > 0)]);
  });
  return { skipped: false };
}

export async function syncCatalog(sourceId?: string) {
  if (sourceId && !sourceIds.has(sourceId)) throw new ApiError(404, "Không tìm thấy nguồn tuyển dụng.");
  const definitions = catalogSourceDefinitions.filter(({ id }) => !sourceId || id === sourceId);
  let skipped = 0;
  for (let index = 0; index < definitions.length; index += 4) {
    const results = await Promise.all(definitions.slice(index, index + 4).map(syncSource));
    skipped += results.filter((result) => result.skipped).length;
  }
  return { skipped, attempted: definitions.length - skipped };
}
