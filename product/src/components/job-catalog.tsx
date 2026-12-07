"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, BriefcaseBusiness, Building2, Check, CheckCheck, ChevronLeft, ChevronRight, Clock3, Filter, Globe2, MapPin, RefreshCw, Search, ShieldCheck, X } from "lucide-react";
import type { Workspace } from "@/lib/contracts";
import { displayDate } from "@/lib/i18n";

export type CatalogListing = {
  id: string; sourceId: string; sourceJobId: string; title: string; company: string; description?: string;
  sourceUrl: string; applyUrl: string; locationRaw: string; city: string; country: string;
  workMode: string; department: string; employmentType: string; salaryRaw: string;
  publishedAt: string | null; fetchedAt: string; eligibility: string;
};
type CatalogSource = { id: string; name: string; employer: string; health: string; checkedAt: string | null; lastSuccessAt: string | null; count: number; stale: boolean; scope: string; limitations: string };
export type CatalogResponse = { jobs: CatalogListing[]; total: number; page: number; pageSize: number; facets: { cities: string[]; companies: string[]; departments: string[] }; sources: CatalogSource[]; updatedAt: string | null };
const modeLabels: Record<string, string> = { onsite: "Tại văn phòng", hybrid: "Hybrid", remote: "Remote", unknown: "Chưa công bố" };
const healthLabels: Record<string, string> = { unknown: "Chưa kiểm tra", healthy: "Đọc thành công", partial: "Đọc một phần", blocked: "Nguồn chặn truy cập", rate_limited: "Đang giới hạn yêu cầu", error: "Chưa đọc được nguồn" };
const formatNumber = (number: number) => new Intl.NumberFormat("vi-VN").format(number);

export function EmployerMark({ company }: { company: string }) {
  const name = company.toLowerCase();
  const theme = name.includes("bosch") ? "bosch" : name.includes("grab") ? "grab" : name.includes("axon") ? "axon" : name.includes("renesas") ? "renesas" : name.includes("gameloft") ? "gameloft" : name.includes("endava") ? "endava" : "neutral";
  return <span className={`employer-mark ${theme}`} aria-hidden="true">{company.split(" ").map(word => word[0]).slice(0, 2).join("").toUpperCase()}</span>;
}

export function JobCatalog({ data, onSaved, onPersonal, initialQuery = "" }: { data: Workspace; onSaved: (id: string) => Promise<void>; onPersonal: () => void; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [city, setCity] = useState("");
  const [company, setCompany] = useState("");
  const [workMode, setWorkMode] = useState("");
  const [department, setDepartment] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<CatalogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<CatalogListing | null>(null);
  const [detail, setDetail] = useState<CatalogListing | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const listingButton = useRef<HTMLButtonElement | null>(null);
  const resultsTop = useRef<HTMLDivElement>(null);
  const filterCount = [city, company, workMode, department].filter(Boolean).length;
  const saved = data.jobs.find(job => job.url === (detail || selected)?.sourceUrl);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const params = new URLSearchParams({ q: query, city, company, workMode, department, sort, page: String(page) });
        const response = await fetch(`/api/catalog?${params}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Chưa tải được danh sách công việc. Hãy thử lại sau ít phút.");
        const payload = await response.json() as CatalogResponse;
        if (!controller.signal.aborted) {
          setResult(payload);
          setSelected(previous => window.innerWidth > 960 ? payload.jobs.find(job => job.id === previous?.id) || payload.jobs[0] || null : previous && payload.jobs.some(job => job.id === previous.id) ? previous : null);
        }
      } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Không tải được dữ liệu."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, query ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, city, company, workMode, department, sort, page, reload]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setDetail(null); setDetailLoading(true); setDetailError(""); setSaveError("");
    fetch(`/api/catalog/${encodeURIComponent(selected.id)}`, { signal: controller.signal, cache: "no-store" }).then(async response => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Chưa đọc được mô tả từ nhà tuyển dụng.");
      if (!controller.signal.aborted) setDetail(payload.job);
    }).catch(err => { if (!controller.signal.aborted) setDetailError(err instanceof Error ? err.message : "Không đọc được tin."); }).finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selected?.id]);

  function choose(job: CatalogListing, button: HTMLButtonElement) { listingButton.current = button; setSelected(job); requestAnimationFrame(() => detailHeading.current?.focus({ preventScroll: true })); if (window.innerWidth <= 960) resultsTop.current?.scrollIntoView({ behavior: "instant", block: "start" }); }
  function closeDetail() { setSelected(null); setDetail(null); requestAnimationFrame(() => listingButton.current?.focus({ preventScroll: true })); }
  function resetFilters() { setQuery(""); setCity(""); setCompany(""); setWorkMode(""); setDepartment(""); setPage(1); }
  async function refreshSources() {
    setRefreshing(true); setRefreshNotice("");
    try {
      const response = await fetch("/api/catalog/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Chưa làm mới được nguồn. Danh sách đã lưu vẫn được giữ.");
      setRefreshNotice(payload.skipped ? "Các nguồn vừa được kiểm tra. Đang hiển thị bản cập nhật gần nhất." : "Đã hoàn tất lượt kiểm tra. Xem tình trạng từng nguồn bên dưới.");
      setReload(value => value + 1);
    } catch (err) { setRefreshNotice(err instanceof Error ? err.message : "Chưa làm mới được dữ liệu."); }
    finally { setRefreshing(false); }
  }
  async function saveJob() {
    if (!detail) return;
    setSaving(true); setSaveError("");
    try {
      const response = await fetch(`/api/catalog/${encodeURIComponent(detail.id)}/save`, { method: "POST", headers: { "Content-Type": "application/json", "X-Workspace-Owner":data.user.id }, body: "{}" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Chưa lưu được công việc. Vui lòng thử lại.");
      await onSaved(payload.job.id);
    } catch (err) { setSaveError(err instanceof Error ? err.message : "Chưa lưu được công việc."); }
    finally { setSaving(false); }
  }

  return <div className="catalog-page">
    <section className="discovery-intro"><div><h1>Cơ hội thật.<br /><span>Bước tiếp theo của bạn.</span></h1><p>Việc làm tại Việt Nam, đọc trực tiếp từ trang tuyển dụng của doanh nghiệp. Tìm một vai trò đáng để bạn tiến thêm một bước.</p></div><div className="discovery-proof"><span className="proof-icon"><Globe2 size={26} strokeWidth={1.5} /></span><strong>{result ? formatNumber(result.total) : "…"}<span>cơ hội trong danh sách</span></strong><span className="proof-detail">{result?.facets.companies.length || "…"} doanh nghiệp · Nguồn công khai</span></div></section>
    <section className="catalog-controls" aria-label="Tìm và lọc việc làm"><form className="catalog-search" onSubmit={event => { event.preventDefault(); setPage(1); setReload(value => value + 1); }}><label><Search size={21} /><span className="sr-only">Tìm việc làm thật</span><input type="search" maxLength={200} value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} placeholder="Vị trí, công ty hoặc phòng ban…" /></label><label className="location-search"><MapPin size={19} /><span className="sr-only">Địa điểm</span><select value={city} onChange={event => { setCity(event.target.value); setPage(1); }}><option value="">Tất cả địa điểm</option>{result?.facets.cities.map(value => <option key={value}>{value}</option>)}</select></label><button className="button primary" type="submit">Tìm công việc <ArrowRight size={17} /></button></form><div className="catalog-quick-filters"><button className={showFilters ? "filter-toggle selected" : "filter-toggle"} aria-expanded={showFilters} aria-controls="catalog-filters" onClick={() => setShowFilters(!showFilters)}><Filter size={15} />Bộ lọc{filterCount > 0 && <span>{filterCount}</span>}</button><button className={company === "Bosch Group" ? "filter-pill selected" : "filter-pill"} onClick={() => { setCompany(company === "Bosch Group" ? "" : "Bosch Group"); setPage(1); }}>Bosch Group</button><button className={company === "Grab" ? "filter-pill selected" : "filter-pill"} onClick={() => { setCompany(company === "Grab" ? "" : "Grab"); setPage(1); }}>Grab</button><button className={query === "intern" ? "filter-pill selected" : "filter-pill"} onClick={() => { setQuery(query === "intern" ? "" : "intern"); setPage(1); }}>Thực tập</button><span className="catalog-checked"><ShieldCheck size={14} />Dữ liệu từ nhà tuyển dụng</span></div>{showFilters && <div className="catalog-filter-grid" id="catalog-filters"><label>Doanh nghiệp<select value={company} onChange={event => { setCompany(event.target.value); setPage(1); }}><option value="">Tất cả doanh nghiệp</option>{result?.facets.companies.map(value => <option key={value}>{value}</option>)}</select></label><label>Hình thức làm việc<select value={workMode} onChange={event => { setWorkMode(event.target.value); setPage(1); }}><option value="">Tất cả hình thức</option>{Object.entries(modeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>Phòng ban<select value={department} onChange={event => { setDepartment(event.target.value); setPage(1); }}><option value="">Tất cả phòng ban</option>{result?.facets.departments.map(value => <option key={value}>{value}</option>)}</select></label><button className="text-button" onClick={resetFilters}><X size={14} />Xóa bộ lọc</button></div>}</section>
    <div className="catalog-result-toolbar" ref={resultsTop}><div><h2>{loading ? "Đang tìm cơ hội…" : `${formatNumber(result?.total || 0)} công việc${query ? ` cho “${query}”` : " tại Việt Nam"}`}</h2><p>{result?.updatedAt ? `Dữ liệu đọc ngày ${displayDate(result.updatedAt, true)} · Không phải danh sách toàn bộ thị trường` : "Danh sách từ các doanh nghiệp đã tích hợp"}</p></div><label>Sắp xếp<select value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}><option value="newest">Mới nhất</option><option value="title">Tên vị trí</option><option value="company">Doanh nghiệp</option></select></label></div>
    {error && <div className="inline-alert error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setReload(value => value + 1)}>Thử lại</button></div>}
    <div className={`catalog-workspace ${selected ? "has-selection" : ""}`}>
      <div className="catalog-result-list" aria-busy={loading}>
        {loading && !result && <div className="catalog-skeleton" role="status" aria-label="Đang tải danh sách công việc">{[0, 1, 2, 3].map(index => <div key={index}><span /><div><span /><span /></div></div>)}</div>}
        {result?.jobs.map(job => <button className={`catalog-job-row ${selected?.id === job.id ? "is-selected" : ""}`} key={job.id} onClick={event => choose(job, event.currentTarget)} aria-pressed={selected?.id === job.id}><EmployerMark company={job.company} /><div className="catalog-job-copy"><span className="catalog-company">{job.company}<span className="verified-employer"><ShieldCheck size={12} />Nguồn trực tiếp</span></span><h3>{job.title}</h3><div className="catalog-job-meta"><span><MapPin size={13} />{job.city || job.locationRaw}</span>{job.workMode !== "unknown" && <span>{modeLabels[job.workMode]}</span>}{job.employmentType && <span>{job.employmentType}</span>}</div><span className="catalog-job-salary">{job.salaryRaw || "Xem thông tin lương trong JD"}</span></div><div className="catalog-job-edge">{data.jobs.some(savedJob => savedJob.url === job.sourceUrl) ? <span className="saved-indicator"><CheckCheck size={15} />Đã lưu</span> : <ChevronRight size={18} />}<span>{job.publishedAt ? displayDate(job.publishedAt) : "Chưa rõ ngày đăng"}</span></div></button>)}
        {!loading && result?.jobs.length === 0 && <div className="catalog-empty"><Search size={32} strokeWidth={1.3} /><h3>Chưa tìm thấy công việc theo bộ lọc này</h3><p>Thử tên vị trí rộng hơn hoặc bỏ bớt điều kiện. Nguồn gặp lỗi sẽ được ghi rõ, không coi là thị trường không có việc.</p><button className="button secondary" onClick={resetFilters}>Xem tất cả công việc</button></div>}
        {result && result.total > result.pageSize && <div className="catalog-pagination"><button className="button secondary" disabled={page <= 1 || loading} onClick={() => { setPage(page - 1); resultsTop.current?.scrollIntoView({ block: "start" }); }}><ChevronLeft size={15} />Trước</button><span>Trang {page} / {Math.ceil(result.total / result.pageSize)}</span><button className="button secondary" disabled={page >= Math.ceil(result.total / result.pageSize) || loading} onClick={() => { setPage(page + 1); resultsTop.current?.scrollIntoView({ block: "start" }); }}>Tiếp<ChevronRight size={15} /></button></div>}
      </div>
      <aside className="catalog-detail-pane" aria-label="Chi tiết việc làm">
        {selected ? <><div className="catalog-detail-top"><button className="text-button" onClick={closeDetail}><ArrowLeft size={15} />Danh sách công việc</button><button className="icon-button" aria-label="Đóng chi tiết công việc" onClick={closeDetail}><X size={18} /></button></div><div className="catalog-detail-content"><EmployerMark company={selected.company} /><p className="catalog-detail-company">{selected.company}<ShieldCheck size={14} /></p><h2 ref={detailHeading} tabIndex={-1}>{selected.title}</h2><div className="catalog-detail-meta"><span><MapPin size={15} />{selected.city || selected.locationRaw}</span><span><BriefcaseBusiness size={15} />{selected.employmentType || "Chưa rõ loại hợp đồng"}</span><span><Building2 size={15} />{modeLabels[selected.workMode]}</span></div><div className="catalog-detail-salary">{selected.salaryRaw || "Chưa có mức lương trong dữ liệu nguồn. Xem thêm trong JD."}</div>{data.mode === "demo" ? <div className="catalog-personal-prompt"><p>Đây là tin tuyển dụng thật. Dùng tài khoản cá nhân để lưu và chuẩn bị hồ sơ, giữ riêng với dữ liệu demo.</p><button className="button primary" onClick={onPersonal}>Dùng tài khoản cá nhân <ArrowRight size={16} /></button></div> : <button className="button primary full" disabled={saving || (!saved && (detailLoading || !detail))} onClick={() => saved ? onSaved(saved.id) : saveJob()}>{saved ? <CheckCheck size={17} /> : <Bookmark size={17} />}{saving ? "Đang lưu bản JD…" : saved ? "Mở công việc đã lưu" : "Lưu công việc & chuẩn bị hồ sơ"}</button>}{saveError && <p className="field-error" role="alert">{saveError}</p>}<a className="catalog-original-link" href={selected.sourceUrl} target="_blank" rel="noopener noreferrer">Xem tại trang tuyển dụng<ArrowUpRight size={14} /></a><div className="catalog-detail-divider" />{detailLoading ? <div className="catalog-detail-loading" role="status"><RefreshCw size={18} /><span>Đang đọc JD từ nhà tuyển dụng…</span></div> : detailError ? <div className="inline-alert warning" role="alert">{detailError}</div> : <><h3>Mô tả và yêu cầu</h3><p className="catalog-description">{detail?.description}</p></>}<div className="catalog-provenance"><ShieldCheck size={17} /><p>{detail ? "Đọc JD trực tiếp lúc " : "Đọc danh sách lúc "}{new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date((detail || selected).fetchedAt))}. Tin có thể thay đổi sau lần đọc. Địa điểm tại Việt Nam không tự xác nhận quyền làm việc.</p></div></div></> : <div className="catalog-detail-placeholder"><span className="detail-placeholder-icon"><BriefcaseBusiness size={31} strokeWidth={1.4} /></span><h3>Tìm thấy vai trò đáng quan tâm?</h3><p>Chọn một công việc để đọc yêu cầu, xem nguồn và lưu vào hành trình ứng tuyển.</p><div className="detail-placeholder-steps"><span><Search size={16} />Khám phá cơ hội</span><span><Bookmark size={16} />Lưu công việc</span><span><ShieldCheck size={16} />Đối chiếu hồ sơ của bạn</span></div><div className="source-integrity-note"><Globe2 size={17} /><span>Dữ liệu doanh nghiệp thật.<br />Không dùng tin mẫu trong danh sách này.</span></div></div>}
      </aside>
    </div>
    <section className="catalog-sources"><div><h2>Nguồn dữ liệu, luôn minh bạch</h2><p>Tình trạng lần đọc nguồn độc lập với trạng thái ứng tuyển của bạn.</p></div><button className="button secondary" onClick={refreshSources} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "is-spinning" : ""} />{refreshing ? "Đang kiểm tra…" : "Kiểm tra cập nhật"}</button>{refreshNotice && <p className="source-refresh-notice" role="status">{refreshNotice}</p>}<div className="catalog-source-grid">{result?.sources.map(source => <details key={source.id}><summary><span className={`source-health-dot ${source.health === "healthy" && !source.stale ? "healthy" : "uncertain"}`} /><strong>{source.employer}</strong><span>{source.count} tin</span><ChevronRight size={13} /></summary><p>{healthLabels[source.health]}{source.stale ? " · Dữ liệu lưu trước đó" : ""}</p><p>{source.checkedAt ? `Kiểm tra: ${displayDate(source.checkedAt, true)}` : "Chưa có lần kiểm tra"}</p><p>{source.limitations}</p></details>)}</div></section>
  </div>;
}

export function OpportunityPreview({ onExplore }: { onExplore: (query?: string) => void }) {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => { const controller = new AbortController(); fetch("/api/catalog?sort=newest", { signal: controller.signal, cache: "no-store" }).then(async response => { if (!response.ok) throw new Error(); setCatalog(await response.json()); setError(false); }).catch(() => { if (!controller.signal.aborted) setError(true); }); return () => controller.abort(); }, [revision]);
  return <section className="opportunity-preview"><div className="section-head"><div><h2>Khám phá cơ hội thật</h2><p>{catalog ? `${formatNumber(catalog.total)} tin tại Việt Nam từ ${catalog.facets.companies.length} doanh nghiệp` : "Đọc từ trang tuyển dụng công khai của doanh nghiệp"}</p></div><button className="text-button" onClick={() => onExplore()}>Xem tất cả <ArrowRight size={15} /></button></div>{error ? <div className="preview-error"><p>Chưa tải được danh sách nguồn thật.</p><button className="text-button" onClick={() => setRevision(value => value + 1)}>Thử lại</button></div> : !catalog ? <p className="preview-loading" role="status">Đang tải các cơ hội từ nhà tuyển dụng…</p> : catalog.jobs.slice(0, 4).map(job => <button key={job.id} className="preview-job" onClick={() => onExplore(job.title)}><EmployerMark company={job.company} /><span><strong>{job.title}</strong><span>{job.company}<span>·</span>{job.city || job.locationRaw}</span></span><ArrowUpRight size={17} /></button>)}<div className="preview-source-note"><ShieldCheck size={14} />Nguồn thật, chưa phải kết luận phù hợp với hồ sơ của bạn.</div></section>;
}
