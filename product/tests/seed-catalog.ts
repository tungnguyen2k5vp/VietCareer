import { foldCatalogText } from "../src/lib/catalog";
import { catalogSourceDefinitions, type CatalogJob } from "../src/lib/catalog-sources";
import { db, transaction } from "../src/lib/db";
import { requireTestDatabase } from "./test-database";

await requireTestDatabase();
try {
  const fetchedAt = new Date().toISOString();
  const source = { ...catalogSourceDefinitions[0], health: "healthy", checkedAt: fetchedAt, count: 2 };
  await transaction(async (client) => {
    await client.query(`INSERT INTO catalog_source_run(source_id,checked_at,last_success_at,report) VALUES($1,now(),now(),$2)
      ON CONFLICT(source_id) DO UPDATE SET checked_at=now(),last_success_at=now(),report=excluded.report`, [source.id, source]);
    for (const [index, city] of ["TP. Hồ Chí Minh", "Hà Nội"].entries()) {
      const sourceJobId = String(9876543210 + index);
      const sourceUrl = "https://jobs.smartrecruiters.com/BoschGroup/" + sourceJobId;
      const detail: CatalogJob = { sourceId: source.id, sourceJobId, title: "Chuyên viên kiểm thử tổng hợp " + (index + 1),
        company: "Doanh nghiệp giả lập", sourceUrl, applyUrl: sourceUrl, locationRaw: city, city, country: "VN",
        workMode: "hybrid", department: "Kiểm thử", employmentType: "Toàn thời gian", salaryRaw: "",
        publishedAt: null, fetchedAt, eligibility: "vietnam", description: "Kiểm thử ứng dụng TypeScript với dữ liệu tổng hợp." };
      const { description: _description, ...listing } = detail;
      await client.query(`INSERT INTO catalog_job(source_id,source_job_id,listing,search_text,fetched_at,detail,detail_fetched_at)
        VALUES($1,$2,$3,$4,now(),$5,now())
        ON CONFLICT(source_id,source_job_id) DO UPDATE SET listing=excluded.listing,search_text=excluded.search_text,
          fetched_at=now(),detail=excluded.detail,detail_fetched_at=now()`,
      [source.id, sourceJobId, listing, foldCatalogText(Object.values(listing).join(" ")), detail]);
    }
  });
} finally {
  await db().end();
}
