"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowUp, ArrowUpRight, Check, ChevronRight, CircleHelp, Clock3, FileText, History, MapPin, MessageSquareText, Pencil, Save, ShieldCheck, Sparkles, Target, Trash2 } from "lucide-react";
import type { Artifact, ArtifactSummary, Evaluation, Interview, Job, PageResult, PreferenceCheck, Profile, Resume, TaskKind, Workspace } from "@/lib/contracts";
import { statuses } from "@/lib/contracts";
import { displayDate } from "@/lib/i18n";
import { resumeSections } from "@/lib/resume-sections";
import { CompanyMark, Empty, Status, statusLabels, type Mutate } from "./workspace";

export default function JobDetail({ job, data, mutate, busy, onBack, onProfile, initialArtifactId }: { job: Job & { artifactTotal?: number; eventTotal?: number }; data: Workspace; mutate: Mutate; busy: boolean; onBack: () => void; onProfile: () => void; initialArtifactId?: string }) {
  const [tab, setTab] = useState("jd"); const [language, setLanguage] = useState<"vi" | "en">("vi");
  const [status, setStatus] = useState(job.status); const [notes, setNotes] = useState(job.notes); const [confirmed, setConfirmed] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false); const [exportConfirmed, setExportConfirmed] = useState(false);
  const [diff, setDiff] = useState(false); const [selectedArtifact, setSelectedArtifact] = useState("");
  const [savedProfile, setSavedProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState("");
  const [editing, setEditing] = useState(false);
  const [artifactPage, setArtifactPage] = useState(1);
  const [history, setHistory] = useState<PageResult<ArtifactSummary> | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [historicalArtifact, setHistoricalArtifact] = useState<Artifact | null>(null);
  const [artifactError, setArtifactError] = useState("");
  const [eventPage, setEventPage] = useState(1);
  const [events, setEvents] = useState<PageResult<Job["events"][number]> | null>(null);
  const [eventError, setEventError] = useState("");
  const [usedArtifactId, setUsedArtifactId] = useState("");
  const [applicationResume, setApplicationResume] = useState<Artifact | null>(null);
  const taskKeys = useRef<Record<string, string>>({});
  const kind = tab === "fit" ? "evaluation" : tab === "resume" ? "resume" : "interview";
  const latest = job.artifacts.find((artifact) => artifact.kind === kind);
  const artifact = selectedArtifact && selectedArtifact !== latest?.id ?
    (historicalArtifact?.id === selectedArtifact && historicalArtifact.kind === kind ? historicalArtifact : undefined) : latest;
  const applicationResumes = job.artifacts.filter((artifact) => artifact.kind === "resume");
  if (applicationResume && !applicationResumes.some(({ id }) => id === applicationResume.id)) applicationResumes.push(applicationResume);
  const running = data.tasks.find(task => task.jobId === job.id && ["running", "queued"].includes(task.status));
  const failed = data.tasks.find(task => task.jobId === job.id && task.status === "failed");
  useEffect(() => { setStatus(job.status); setNotes(job.notes); }, [job.status, job.notes]);
  useEffect(() => {
    const requested = initialArtifactId ?? new URLSearchParams(window.location.search).get("artifact");
    if (!requested || !/^[0-9a-f-]{36}$/iu.test(requested)) return;
    const controller = new AbortController();
    fetch(`/api/artifacts/${requested}`, { signal: controller.signal, headers: { "X-Workspace-Owner": data.user.id } }).then(async (response) => {
      if (!response.ok) throw new Error();
      const result: Artifact = await response.json();
      if (result.jobId !== job.id) throw new Error();
      if (controller.signal.aborted) return;
      setHistoricalArtifact(result);
      setSelectedArtifact(requested);
      setArtifactPage(1);
      setExportConfirmed(false);
      setEditing(false);
      setTab(({ evaluation: "fit", resume: "resume", interview: "interview" })[result.kind]);
    }).catch(() => { if (!controller.signal.aborted) setArtifactError("Không tải được phiên bản đã chọn."); });
    return () => controller.abort();
  }, [initialArtifactId, job.id, data.user.id]);
  useEffect(() => {
    if (tab === "jd" || (!latest && !job.artifactTotal)) return;
    const controller = new AbortController();
    setHistoryError("");
    setHistory(null);
    fetch(`/api/jobs/${job.id}/artifacts?kind=${kind}&page=${artifactPage}`, { signal: controller.signal, headers: { "X-Workspace-Owner": data.user.id } }).then(async (response) => {
      if (!response.ok) throw new Error();
      const result: PageResult<ArtifactSummary> = await response.json();
      if (!controller.signal.aborted) setHistory(result);
    }).catch(() => { if (!controller.signal.aborted) setHistoryError("Không tải được các phiên bản khác. Hãy thử tải lại trang."); });
    return () => controller.abort();
  }, [tab, job.id, kind, artifactPage, job.artifactTotal, latest?.id, data.user.id]);
  useEffect(() => {
    if (!selectedArtifact || selectedArtifact === latest?.id || historicalArtifact?.id === selectedArtifact) return;
    const controller = new AbortController();
    fetch(`/api/artifacts/${selectedArtifact}`, { signal: controller.signal, headers: { "X-Workspace-Owner": data.user.id } }).then(async (response) => {
      if (!response.ok) throw new Error();
      const result: Artifact = await response.json();
      if (result.jobId !== job.id || result.kind !== kind) throw new Error();
      if (!controller.signal.aborted) setHistoricalArtifact(result);
    }).catch(() => { if (!controller.signal.aborted) setArtifactError("Không tải được phiên bản đã chọn."); });
    return () => controller.abort();
  }, [selectedArtifact, job.id, kind, latest?.id, historicalArtifact?.id, data.user.id]);
  useEffect(() => {
    if (eventPage === 1) return;
    const controller = new AbortController();
    setEventError("");
    fetch(`/api/jobs/${job.id}/events?page=${eventPage}`, { signal: controller.signal, headers: { "X-Workspace-Owner": data.user.id } }).then(async (response) => {
      if (!response.ok) throw new Error();
      const result: PageResult<Job["events"][number]> = await response.json();
      if (!controller.signal.aborted) setEvents(result);
    }).catch(() => { if (!controller.signal.aborted) setEventError("Không tải được lịch sử. Hãy thử tải lại trang."); });
    return () => controller.abort();
  }, [job.id, eventPage, job.eventTotal, data.user.id]);
  useEffect(() => {
    let active = true; setProfileError("");
    if (!artifact || artifact.profileVersion === data.profile?.version) { setSavedProfile(data.profile); return; }
    setSavedProfile(null);
    fetch(`/api/profiles/${artifact.profileVersion}`, { headers: { "X-Workspace-Owner": data.user.id } }).then(async response => { if (!response.ok) throw new Error(); const result = await response.json(); if (active) setSavedProfile(result); }).catch(() => { if (active) setProfileError("Không tải được dữ kiện của phiên bản hồ sơ này. Hãy thử tải lại trang."); });
    return () => { active = false; };
  }, [artifact?.id, artifact?.profileVersion, data.profile?.id, data.user.id]);
  const profile = artifact?.profileVersion === data.profile?.version ? data.profile :
    savedProfile?.version === artifact?.profileVersion ? savedProfile : null;
  const staleProfileVersion = tab === "fit" && artifact && data.profile?.version !== artifact.profileVersion ? data.profile?.version : null;
  async function enqueue(task: TaskKind) { if (!data.profile) { onProfile(); return; } const intent = `${task}:${data.profile.version}:${language}`; const idempotencyKey = taskKeys.current[intent] ??= crypto.randomUUID(); const result = await mutate({ action: "enqueue", kind: task, jobId: job.id, profileVersion: data.profile.version, language, idempotencyKey }); if (result) { delete taskKeys.current[intent]; setSelectedArtifact(""); } }
  function openTab(next: string) {
    if (next === tab) return;
    setSelectedArtifact("");
    setArtifactPage(1);
    setHistory(null);
    setArtifactError("");
    setExportConfirmed(false);
    setEditing(false);
    setTab(next);
  }
  function chooseArtifact(id: string) {
    setSelectedArtifact(id);
    setArtifactError("");
    setExportConfirmed(false);
    setEditing(false);
  }
  const selectedEventPage = events?.page === eventPage ? events : null;
  const eventItems = eventPage === 1 ? job.events : selectedEventPage?.items ?? [];
  return <><button className="back-button" onClick={onBack}><ArrowLeft size={16} />Công việc của tôi</button><section className="job-detail-header"><CompanyMark name={job.company} /><div><h1>{job.title}</h1><p>{job.company}<span className="inline-dot">·</span><MapPin size={14} />{job.locationRaw || "Chưa rõ địa điểm"}<span className="inline-dot">·</span>{({ onsite: "Tại văn phòng", hybrid: "Hybrid", remote: "Remote", unknown: "Chưa rõ hình thức" } as Record<string,string>)[job.workMode] || job.workMode || "Chưa rõ hình thức"}</p><div className="job-detail-tags"><Status status={job.status} /><span className="badge neutral">{job.provenance ? `Đọc từ nhà tuyển dụng · ${displayDate(job.provenance.fetchedAt, true)}` : "Tin tuyển dụng: chưa xác nhận"}</span><span className="salary-line">{job.salaryRaw || "Chưa công bố lương"}</span></div></div>{job.url && <a className="button secondary" href={job.url} target="_blank" rel="noopener noreferrer">Mở tin gốc <ArrowUpRight size={16} /></a>}</section>
  <div className="detail-layout"><div className="detail-main"><nav className="tabs" aria-label="Nội dung công việc">{[{ id: "jd", label: "Mô tả công việc", Icon: FileText }, { id: "fit", label: "Độ phù hợp", Icon: Target }, { id: "resume", label: "CV & thư", Icon: FileText }, { id: "interview", label: "Phỏng vấn", Icon: MessageSquareText }].map(({ id, label, Icon }) => <button key={id} className={tab === id ? "active" : ""} aria-current={tab === id ? "page" : undefined} onClick={() => openTab(id)}><Icon size={16} />{label}</button>)}</nav>
  {running && <div className="inline-alert processing" role="status"><span className="processing-dot" /><div><strong>{running.status === "queued" ? "Tác vụ đang chờ worker" : "Đang xử lý hồ sơ của bạn"}</strong><p>Trạng thái được lưu trên máy chủ. Bạn có thể chuyển trang và quay lại sau.</p></div><button className="text-button" onClick={() => mutate({ action: "cancel_task", id: running.id })}>Hủy</button></div>}
  {failed && !running && <div className="inline-alert error"><CircleHelp size={18} /><span>{failed.error || "Tác vụ chưa hoàn tất. Kiểm tra cấu hình và thử lại."}</span></div>}
  {!data.profile && tab !== "jd" && <div className="inline-alert warning"><ShieldCheck size={18} /><span>Thêm và xác nhận hồ sơ trước khi đánh giá hoặc tạo tài liệu.</span><button className="text-button" onClick={onProfile}>Thêm hồ sơ</button></div>}
  {artifactError && tab === "jd" && <p className="field-error" role="alert">{artifactError}</p>}
  {tab === "jd" && <section className="panel jd-panel"><div className="section-head"><h2>JD đã lưu</h2><span className="hint">{displayDate(job.createdAt, true)}</span></div><p className="jd-text">{job.description}</p><div className="jd-footnote"><ShieldCheck size={16} /><p>Đây là bản mô tả đã được lưu để đối chiếu. Nội dung được dán không chứng minh công việc vẫn đang tuyển.</p></div><button className="button primary" onClick={() => openTab("fit")}><Target size={16} />Đối chiếu với hồ sơ<ChevronRight size={16} /></button></section>}
  {tab !== "jd" && <><div className="artifact-toolbar"><div><h2>{tab === "fit" ? "Hiểu mức độ phù hợp" : tab === "resume" ? "Đúng thế mạnh, đúng vị trí" : "Chuẩn bị câu chuyện của bạn"}</h2><p>{tab === "fit" ? "Đối chiếu từng yêu cầu với dữ kiện trong hồ sơ." : tab === "resume" ? "Nội dung giữ nguyên lời đã xác nhận. Tiếng Việt và tiếng Anh áp dụng cho nhãn mẫu." : "Câu hỏi và gợi ý STAR dựa trên trải nghiệm thật."}</p></div>{tab === "resume" && <label className="cv-language">Ngôn ngữ mẫu CV<select value={language} onChange={e => setLanguage(e.target.value as "vi" | "en")}><option value="vi">Tiếng Việt</option><option value="en">English</option></select></label>}</div>
  {(latest || history?.items.length) && <>
    <div className="artifact-version"><History size={15} aria-hidden="true" /><label><span className="sr-only">Chọn phiên bản tài liệu</span>
      <select value={selectedArtifact || latest?.id || ""} onChange={e => chooseArtifact(e.target.value)}>
        {latest && <option value={latest.id}>Mới nhất · Hồ sơ v{latest.profileVersion} · {displayDate(latest.createdAt, true)}</option>}
        {!!selectedArtifact && selectedArtifact !== latest?.id && !history?.items.some(({id}) => id === selectedArtifact) &&
          <option value={selectedArtifact}>Phiên bản đang chọn{artifact ? ` · Hồ sơ v${artifact.profileVersion}` : ""}</option>}
        {history?.items.filter(item => item.id !== latest?.id).map(item => <option key={item.id} value={item.id}>
          Hồ sơ v{item.profileVersion} · {displayDate(item.createdAt, true)}{item.language ? ` · Mẫu ${item.language === "en" ? "Anh" : "Việt"}` : ""}
        </option>)}
      </select></label>{artifact?.mode === "demo" && <span className="badge">Kết quả demo</span>}
    </div>
    <HistoryPager label="Trang phiên bản tài liệu" current={artifactPage} pages={history ? Math.ceil(history.total / history.pageSize) : artifactPage}
      pending={!history && !historyError} onPage={setArtifactPage} />
  </>}
  {historyError && <p className="field-error" role="alert">{historyError}</p>}
  {artifactError && <p className="field-error" role="alert">{artifactError} <button className="text-button" onClick={() => chooseArtifact("")}>Về phiên bản mới nhất</button></p>}
  {selectedArtifact && !artifact && !artifactError && <p role="status" className="hint">Đang tải phiên bản đã chọn…</p>}
  {profileError && <p className="field-error" role="alert">{profileError}</p>}
  {staleProfileVersion && artifact && <div className="inline-alert warning stale-fit" role="status">
    <Clock3 size={18} aria-hidden="true" />
    <div><strong>Đánh giá dùng hồ sơ v{artifact.profileVersion}</strong><p>Hồ sơ hiện tại là v{staleProfileVersion}. Đánh giá lại để áp dụng dữ kiện và nguyện vọng mới.</p></div>
    <button className="button secondary" disabled={busy || !!running || !data.ai.ready} onClick={() => enqueue("evaluate_fit")}>Đánh giá lại</button>
  </div>}
  {artifact && tab === "fit" && <FitReport evaluation={artifact.data as Evaluation} profile={profile} />}
  {artifact && tab === "resume" && <><div className="preview-controls"><button className={`button ${diff ? "forest" : "secondary"}`} onClick={() => setDiff(!diff)}><LayersIcon />{diff ? "Đang xem nguồn đối chiếu" : "So sánh với hồ sơ gốc"}</button><span className="hint">Hồ sơ v{artifact.profileVersion} · JD đã lưu</span></div><div className="resume-edit-toggle"><button className="text-button" onClick={() => setEditing(!editing)}><Pencil size={14} />{editing ? "Đóng chỉnh sửa" : "Chỉnh bản CV"}</button>
    {artifact.fileReady && usedArtifactId !== artifact.id && <button className="text-button" onClick={() => { setApplicationResume(artifact); setUsedArtifactId(artifact.id); }}>Ghi nhận bản CV này khi lưu ứng tuyển</button>}</div>{editing && profile && <ResumeEditor key={artifact.id} artifact={artifact} profile={profile} mutate={mutate} busy={busy} onSaved={() => setEditing(false)} />}<ResumePreview resume={artifact.data as Resume} profile={profile} diff={diff} /><section className="panel cover-panel"><h3>Thư ứng tuyển · bản nháp</h3><p className="draft-text">{(artifact.data as Resume).coverLetter}</p><h3>Email ứng tuyển · bản nháp</h3><p className="draft-text">{(artifact.data as Resume).emailDraft}</p><p className="hint">Bạn tự kiểm tra và gửi. Ứng dụng không gửi email hoặc hồ sơ thay bạn.</p></section><div className="export-panel"><label className="checkbox-label"><input type="checkbox" checked={exportConfirmed} onChange={e => setExportConfirmed(e.target.checked)} />Tôi đã xem bản CV, đối chiếu dữ kiện và xác nhận xuất tài liệu này.</label><button className="button primary" disabled={busy || !exportConfirmed || !artifact.fileReady} onClick={async () => { const result = await mutate({ action: "export_resume", artifactId: artifact.id, confirmed: true }); if (result?.downloadUrl) window.location.assign(String(result.downloadUrl)); }}><ArrowDownToLine size={16} />Tải CV PDF</button></div><div className="manual-edit-note"><FileText size={19} /><p>Muốn bổ sung hoặc sửa nội dung? Chỉnh dữ kiện trong hồ sơ, xác nhận và tạo lại CV từ phiên bản mới.</p><button className="text-button" onClick={onProfile}>Chỉnh hồ sơ <ArrowUpRight size={14} /></button></div></>}
  {artifact && tab === "interview" && <InterviewContent key={artifact.id} artifact={artifact} mutate={mutate} busy={busy} />}
  {!artifact && !selectedArtifact && <Empty title={tab === "fit" ? "Đã đến lúc đối chiếu thế mạnh" : tab === "resume" ? "Tạo hồ sơ dành riêng cho vị trí này" : "Luyện tập từ những điều bạn thực sự đã làm"} text={data.ai.ready ? "Kết quả sẽ tham chiếu phiên bản hồ sơ hiện tại và bản JD đã lưu." : data.ai.message} />}
  <div className="generate-row"><span className="hint">{data.profile ? `Dùng hồ sơ hiện tại · v${data.profile.version}` : "Cần hồ sơ đã xác nhận"}</span><button className="button primary" disabled={busy || !!running || !data.ai.ready || !data.profile} onClick={() => enqueue(tab === "fit" ? "evaluate_fit" : tab === "resume" ? "tailor_resume" : "prepare_interview")}><Sparkles size={16} />{artifact ? "Tạo từ hồ sơ hiện tại" : tab === "fit" ? "Phân tích độ phù hợp" : tab === "resume" ? "Tạo CV & thư ứng tuyển" : "Chuẩn bị câu hỏi"}</button></div></>}
  </div><aside className="detail-aside"><section className="panel status-editor"><h2>Theo dõi ứng tuyển</h2><form onSubmit={async e => { e.preventDefault(); const result = await mutate({ action: "update_job", id: job.id, version: job.version, status, notes, confirmedApplied: confirmed, ...(usedArtifactId ? { artifactId: usedArtifactId } : {}) }); if (result) setConfirmed(false); }}><label>Trạng thái<select value={status} onChange={e => setStatus(e.target.value as Job["status"])}>{statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select></label><label>CV dùng khi ứng tuyển (tùy chọn)<select value={usedArtifactId} onChange={e => setUsedArtifactId(e.target.value)}><option value="">Chưa chọn bản CV</option>{applicationResumes.map(item => <option key={item.id} value={item.id}>CV · hồ sơ v{item.profileVersion} · {displayDate(item.createdAt, true)}</option>)}</select></label><label>Ghi chú<textarea rows={4} maxLength={5000} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Điều cần nhớ, bước tiếp theo…" /></label>{status === "Applied" && job.status !== "Applied" && <label className="checkbox-label"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />Tôi xác nhận đã gửi hồ sơ ứng tuyển.</label>}<button className="button secondary full" disabled={busy}><Save size={15} />Lưu cập nhật</button></form></section><section className="detail-history"><h3><History size={17} />Lịch sử của cơ hội</h3><ol className="activity-list">{eventItems.map(event => <li key={event.id}><span className="activity-point" /><div><strong>{statusLabels[event.to] || event.to}</strong>{event.note && <p>{event.note}</p>}{event.artifactId && <p>Đã ghi nhận bản CV sử dụng</p>}<time dateTime={event.createdAt}>{displayDate(event.createdAt, true)}</time></div></li>)}</ol>
    {eventError && <p className="field-error" role="alert">{eventError}</p>}
    {eventPage !== 1 && !selectedEventPage && !eventError && <p className="hint" role="status">Đang tải lịch sử…</p>}
    <HistoryPager label="Trang lịch sử ứng tuyển" current={eventPage} pages={Math.ceil((selectedEventPage?.total ?? job.eventTotal ?? job.events.length) / (selectedEventPage?.pageSize ?? 20))}
      pending={eventPage !== 1 && !selectedEventPage && !eventError} onPage={setEventPage} />
    </section><div className="evidence-note"><ShieldCheck size={17} /><span>Công việc và hồ sơ của bạn được lưu riêng theo tài khoản.</span></div>{!deleteMode ? <button className="text-button danger-text" onClick={() => setDeleteMode(true)}><Trash2 size={14} />Xóa công việc</button> : <div className="delete-source"><p>Xóa JD cùng đánh giá, CV, tác vụ và lịch sử liên quan?</p><div className="button-row"><button className="button danger small-button" disabled={busy} onClick={async () => { const result = await mutate({ action: "delete_job", id: job.id }); if (result) onBack(); }}>Xóa công việc</button><button className="text-button" onClick={() => setDeleteMode(false)}>Giữ lại</button></div></div>}</aside></div></>;
}

function HistoryPager({ label, current, pages, pending, onPage }: { label: string; current: number; pages: number; pending: boolean; onPage: (page: number) => void }) {
  if (pages <= 1 && current === 1) return null;
  return <nav className="history-pager" aria-label={label}>
    <button className="text-button" disabled={current <= 1 || pending} onClick={() => onPage(current - 1)}>Trang trước</button>
    <span className="hint">Trang {current}{pages > 1 && ` / ${pages}`}</span>
    <button className="text-button" disabled={current >= pages || pending} onClick={() => onPage(current + 1)}>Trang sau</button>
  </nav>;
}

function LayersIcon() { return <FileText size={15} />; }
const preferenceLabels: Record<PreferenceCheck["field"], string> = {
  roles: "Vị trí mong muốn",
  locations: "Địa điểm",
  workModes: "Hình thức làm việc",
  relocation: "Chuyển nơi ở",
  salary: "Lương tối thiểu",
};

const preferenceStatuses = {
  satisfied: { label: "Đáp ứng", style: "supported" },
  violated: { label: "Chưa đáp ứng", style: "conflicting" },
  unknown: { label: "Chưa xác định", style: "unknown" },
};

function FitReport({ evaluation, profile }: { evaluation: Evaluation; profile: Profile | null }) {
  const current = evaluation.schemaVersion === 2;
  const labels = { supported: "Trùng nguyên văn", partial: "Cần đối chiếu", not_in_profile: "Chưa có trong hồ sơ", conflicting: "Cần đối chiếu lại", unknown: "Chưa có liên kết" };
  if (!current) return <section className="panel requirements-panel fit-evidence-panel">
    <div className="inline-alert warning"><History size={18} aria-hidden="true" /><span>Kết quả cũ dùng cách kiểm chứng trước đây. Tạo đánh giá mới để kiểm tra nguồn và nguyện vọng.</span></div>
    <details className="source-quote"><summary>Xem nội dung đánh giá cũ</summary>
      <p>{evaluation.summary}</p>
      {evaluation.requirements?.map((requirement, index) => <div className="requirement" key={index}><blockquote>{requirement.quote}</blockquote><p>{requirement.explanation}</p></div>)}
      {Object.entries({
        "Thế mạnh": evaluation.strengths, "Khoảng trống": evaluation.gaps, "Điều cần làm rõ": evaluation.unknowns,
        "Điều kiện chặn": evaluation.blockers, "Câu hỏi tuyển dụng": evaluation.recruiterQuestions, "Gợi ý CV": evaluation.resumeAdvice,
      }).map(([label, items]) => !!items?.length && <div key={label}><h3>{label}</h3><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>)}
      <p>{evaluation.recommendation}</p>
    </details>
  </section>;
  return <>
    <section className="fit-summary">
      <div className="fit-number"><Target size={24} aria-hidden="true" /><strong>{evaluation.score === null ? "—" : evaluation.score}<small>/5</small></strong><span>Điểm bằng chứng</span></div>
      <div><h3>{evaluation.score === null ? "Chưa đủ bằng chứng để chấm điểm" : "Mức bao phủ của bằng chứng"}</h3>
        <p>Điểm dựa trên các yêu cầu đã đối chiếu. Điều kiện bắt buộc được xét riêng.</p>
        <small>Điểm này không dự báo khả năng được tuyển.</small>
      </div>
    </section>
    <section className="panel requirements-panel fit-evidence-panel">
      <h3>Đối chiếu nguyện vọng</h3>
      {!evaluation.preferenceChecks?.length && <p className="hint">Hồ sơ phiên bản này chưa có nguyện vọng để đối chiếu.</p>}
      {evaluation.preferenceChecks?.map((check) => {
        const status = preferenceStatuses[check.status];
        return <div className="requirement" key={check.field}>
          <div className="requirement-head"><strong>{preferenceLabels[check.field]}</strong><span className={`badge evidence-${status.style}`}>{status.label}</span>
            <small>{check.required ? "Bắt buộc" : "Ưu tiên"}</small>
          </div>
          <p>{check.explanation}</p>
          <details className="source-quote"><summary>Xem nguồn đối chiếu</summary>
            <p><strong>Hồ sơ</strong> · {check.profileSource}</p>
            <p><strong>Tin tuyển dụng</strong> · {check.jobSource}</p>
          </details>
        </div>;
      })}
      {!!evaluation.blockers?.length && <p className="inline-alert warning" role="status"><ShieldCheck size={18} aria-hidden="true" />{evaluation.blockers.length} điều kiện bắt buộc chưa đáp ứng.</p>}
    </section>
    <section className="panel requirements-panel fit-evidence-panel">
      <h3>Từng yêu cầu, từng bằng chứng</h3>
      {evaluation.jd && <details className="source-quote"><summary>Thông tin bản JD đã chuẩn hóa</summary>
        <p>Trích dẫn bên dưới lấy từ bản JD chuẩn hóa. Bản này chưa có vị trí tương ứng trong JD thô.</p>
        <p className="jd-text">Phiên bản {evaluation.jd.version}<br />SHA-256 {evaluation.jd.hash}</p>
      </details>}
      {!evaluation.requirements?.length && <p className="hint">Chưa có yêu cầu được trích xuất từ JD.</p>}
      {evaluation.requirements?.map((requirement, index) => <div className="requirement" key={requirement.id ?? index}>
        <div className="requirement-head">
          <span className={`badge evidence-${requirement.status}`}>{labels[requirement.status]}</span>
          <small>{requirement.importance === "required" ? "Phân loại bắt buộc" : requirement.importance === "preferred" ? "Phân loại ưu tiên" : "Phân loại suy luận"}</small>
        </div>
        <blockquote>{requirement.quote}</blockquote><p>{requirement.explanation}</p>
        {!!requirement.evidence?.length && <details className="source-quote">
          <summary>Xem {requirement.evidence.length} dữ kiện đã xác nhận</summary>
          {requirement.evidence.map((fact) => {
            const claim = profile?.claims.find(({ id, text, confirmed }) => id === fact.claimId && text === fact.text && confirmed);
            return <div key={fact.claimId}><blockquote>{fact.text}</blockquote>
              {claim?.quote && claim.quote !== fact.text && <p className="hint">Trích từ tài liệu · {claim.quote}</p>}
            </div>;
          })}
        </details>}
      </div>)}
    </section>
    <div className="recommendation"><Sparkles size={19} aria-hidden="true" /><p>{evaluation.recommendation}</p></div>
    <div className="report-sections">{[
      { title: "Câu hỏi dành cho nhà tuyển dụng", values: evaluation.recruiterQuestions },
      { title: "Gợi ý chỉnh CV", values: evaluation.resumeAdvice },
    ].filter(({ values }) => values?.length).map(({ title, values }) =>
      <section key={title}><h3>{title}</h3><ul>{values.map((item, index) => <li key={index}>{item}</li>)}</ul></section>)}</div>
  </>;
}

function ResumePreview({ resume, profile, diff }: { resume: Resume; profile: Profile | null; diff: boolean }) {
  const sections = resumeSections(resume.bullets, profile?.claims ?? [], resume.language);
  return <div className={`resume-comparison ${diff ? "show-diff" : ""}`}>
    {diff && <section className="source-comparison">
      <h3>Dữ kiện hồ sơ gốc</h3>
      {profile && <p className="hint">Hồ sơ v{profile.version} · do bạn xác nhận</p>}
      {profile?.claims.filter(claim => claim.confirmed).map(claim => <div key={claim.id}><p>{claim.text}</p></div>)}
    </section>}
    <article className="resume-paper" aria-label="Bản xem trước CV">
      <h2>{profile?.displayName || "Chưa tải thông tin hồ sơ"}</h2>
      <p className="resume-title" lang={resume.language}>{resume.title}</p>
      <p className="resume-contact">{[profile?.email, profile?.phone, profile?.location].filter(Boolean).join(" · ")}</p>
      {profile?.links && <p className="resume-contact">{profile.links}</p>}
      {resume.summary && <><h3 lang={resume.language}>{resume.language === "en" ? "Profile" : "Giới thiệu"}</h3><p>{resume.summary}</p></>}
      {sections.map(({ kind, heading, entries }) => <section key={kind}>
        <h3 lang={resume.language}>{heading}</h3>
        <ul>{entries.map((bullet, index) => <li key={index}>{bullet.text}{diff && <small><ShieldCheck size={11} aria-hidden="true" />{bullet.claimIds.length} dữ kiện tham chiếu</small>}</li>)}</ul>
      </section>)}
      {resume.warnings.length > 0 && <div className="resume-warnings"><strong>Lưu ý dữ kiện</strong>{resume.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>}
    </article>
  </div>;
}

function InterviewContent({ artifact, mutate, busy }: { artifact: Artifact; mutate: Mutate; busy: boolean }) {
  const interview = artifact.data as Interview;
  const [notes, setNotes] = useState(interview.notes || "");
  return <section className="panel interview-content"><h3>Câu hỏi để bạn luyện tập</h3>{interview.questions.map((question, i) => <details key={i} open={i === 0}><summary>{question.question}</summary><p>{question.guidance}</p>{question.claimIds.length > 0 && <small className="hint">Gợi ý từ {question.claimIds.length} dữ kiện trong hồ sơ đã duyệt.</small>}</details>)}<h3>Câu hỏi hỏi ngược</h3><ul>{interview.recruiterQuestions.map((question, i) => <li key={i}>{question}</li>)}</ul><form className="interview-notes" onSubmit={async e => { e.preventDefault(); await mutate({ action: "save_interview_notes", artifactId: artifact.id, notes }); }}><label>Ghi chú sau phỏng vấn<textarea value={notes} onChange={e => setNotes(e.target.value)} rows={5} maxLength={8000} placeholder="Điều bạn học được, câu hỏi cần trao đổi thêm…" /></label><p className="hint">Ghi chú luyện tập không tự trở thành dữ kiện hồ sơ.</p><button className="button secondary" disabled={busy}><Save size={15} />Lưu ghi chú</button></form></section>;
}

function ResumeEditor({ artifact, profile, mutate, busy, onSaved }: { artifact: Artifact; profile: Profile; mutate: Mutate; busy: boolean; onSaved: () => void }) {
  const resume = artifact.data as Resume;
  const [bullets, setBullets] = useState(resume.bullets);
  const nextClaim = profile.claims.find(claim => claim.confirmed && !bullets.some(item => item.claimIds.includes(claim.id)));
  function move(index: number, direction: number) { setBullets(previous => { const next = [...previous]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; return next; }); }
  return <section className="resume-editor"><h3>Chỉnh nội dung trước khi xuất</h3><p>Đổi thứ tự, lược bỏ hoặc chọn dữ kiện đã xác nhận. Nội dung mới cần được bổ sung vào hồ sơ trước; bản cũ được giữ nguyên.</p>{bullets.map((bullet, index) => <div className="resume-edit-bullet" key={`${index}-${bullet.claimIds[0]}`}><label><span className="sr-only">Dữ kiện cho gạch đầu dòng {index + 1}</span><select value={bullet.claimIds[0]} onChange={e => { const claim = profile.claims.find(c => c.id === e.target.value); if (claim) setBullets(previous => previous.map((item, i) => i === index ? { text: claim.text, claimIds: [claim.id] } : item)); }}>{profile.claims.filter(claim => claim.confirmed && (!bullets.some((item, i) => i !== index && item.claimIds.includes(claim.id)))).map(claim => <option key={claim.id} value={claim.id}>{claim.text}</option>)}</select></label><label><span className="sr-only">Nội dung dữ kiện đã xác nhận {index + 1}</span><textarea value={bullet.text} rows={3} readOnly aria-readonly="true" /></label><div className="bullet-tools"><button className="icon-button" disabled={index === 0} aria-label={`Đưa gạch đầu dòng ${index + 1} lên`} onClick={() => move(index, -1)}><ArrowUp size={15} /></button><button className="icon-button" disabled={index === bullets.length - 1} aria-label={`Đưa gạch đầu dòng ${index + 1} xuống`} onClick={() => move(index, 1)}><ArrowDown size={15} /></button><button className="icon-button" disabled={bullets.length <= 1} aria-label={`Bỏ gạch đầu dòng ${index + 1}`} onClick={() => setBullets(previous => previous.filter((_, i) => i !== index))}><Trash2 size={15} /></button></div></div>)}{nextClaim && bullets.length < 20 && <button className="text-button" onClick={() => setBullets(previous => [...previous, { text: nextClaim.text, claimIds: [nextClaim.id] }])}>Thêm dữ kiện đã xác nhận</button>}<p className="hint">Mỗi gạch đầu dòng phải giữ đúng lời dữ kiện đã xác nhận. Muốn sửa lời hoặc thêm thành tích, hãy cập nhật và xác nhận dữ kiện trong hồ sơ trước.</p><button className="button secondary" disabled={busy || !bullets.length} onClick={async () => { const result = await mutate({ action: "save_resume", artifactId: artifact.id, bullets }); if (result) onSaved(); }}><Save size={15} />Lưu thành bản CV mới</button></section>;
}
