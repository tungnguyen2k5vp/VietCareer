"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Bell, Bookmark, BriefcaseBusiness, Check, CheckCheck, ChevronRight, CircleHelp, Compass, FileText, House, Layers3, LogOut, MapPin, Menu, MessageSquareText, Plus, Search, Settings2, ShieldCheck, Sparkles, Target, UserRound, X } from "lucide-react";
import type { ArtifactSummary, Job, PageResult, Workspace } from "@/lib/contracts";
import { statuses } from "@/lib/contracts";
import { messages, displayDate } from "@/lib/i18n";
import ProfileEditor from "./profile-editor";
import JobDetail from "./job-detail";
import CareerOverview from "./career-overview";
import { JobCatalog } from "./job-catalog";
import ChatgptSettings from "./chatgpt-settings";

export type Mutate = (payload: Record<string, unknown>, options?: { throwOnError?: boolean }) => Promise<Record<string, unknown> | null>;
export const statusLabels: Record<string, string> = { Saved: "Đã lưu", Preparing: "Đang chuẩn bị", Applied: "Đã ứng tuyển", Screening: "Sàng lọc", Interview: "Phỏng vấn", Offer: "Nhận đề nghị", Rejected: "Chưa phù hợp", Withdrawn: "Đã rút", Archived: "Lưu trữ" };
export function Status({ status }: { status: string }) { return <span className={`badge status-${status.toLowerCase()}`}><span className="status-dot" />{statusLabels[status] || status}</span>; }
export function CompanyMark({ name, index = 0 }: { name: string; index?: number }) { return <span className={`company-mark tone-${index % 4}`} aria-hidden="true">{name.substring(0, 1).toUpperCase()}</span>; }
export function Empty({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) { return <div className="empty"><div className="empty-icon"><Layers3 size={25} /></div><h3>{title}</h3><p>{text}</p>{action}</div>; }
const nav = [ ["overview", House], ["catalog", Compass], ["jobs", Bookmark], ["profile", UserRound], ["documents", FileText], ["tracker", Layers3], ["interview", MessageSquareText] ] as const;

export default function WorkspaceApp({ signupMode = "closed", recoveryAvailable = false }: { signupMode?: "closed"|"invite"|"open"; recoveryAvailable?: boolean }) {
  const [data, setData] = useState<Workspace | null>(null);
  const [loadedRevision, setLoadedRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState("overview");
  const [selectedJob, setSelectedJob] = useState<string | null>(null);
  const [selectedArtifact,setSelectedArtifact]=useState<string|undefined>();
  const [detailJob, setDetailJob] = useState<Job | null>(null);
  const [detailOwner,setDetailOwner] = useState("");
  const [detailError, setDetailError] = useState("");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [newJob, setNewJob] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [showTasks, setShowTasks] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const [profileDirty, setProfileDirty] = useState(false);
  const dirtyProfile = useRef(false);
  const currentUrl = useRef("");
  const loadedOwner = useRef("");
  const loadGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation=++loadGeneration.current;
    try {
      const response = await fetch("/api/workspace", { cache: "no-store" });
      if(generation!==loadGeneration.current)return;
      if (response.status === 401) { setData(null); setLoadError(""); return; }
      if (!response.ok) throw new Error("Không kết nối được dữ liệu. Kiểm tra máy chủ và cơ sở dữ liệu rồi thử lại.");
      const next:Workspace=await response.json();
      if(generation!==loadGeneration.current)return;
      if(loadedOwner.current && loadedOwner.current!==next.user.id) {
        setDetailJob(null);setDetailOwner("");setSelectedJob(null);setSelectedArtifact(undefined);setView("overview");setQuery("");setCatalogQuery("");setNewJob(false);setNotice({text:"Tài khoản đã thay đổi ở tab khác. Không gian và bản nháp của tài khoản trước đã được đóng.",error:true});
        dirtyProfile.current=false;setProfileDirty(false);setBusy(false);currentUrl.current="/?view=overview";window.history.replaceState({},"",currentUrl.current);
      }
      loadedOwner.current=next.user.id;
      setData(next); setLoadedRevision(previous=>previous+1); setLoadError("");
    } catch (error) { if(generation===loadGeneration.current)setLoadError(error instanceof Error ? error.message : "Không tải được dữ liệu."); }
    finally { if(generation===loadGeneration.current)setLoading(false); }
  }, []);
  useEffect(() => { void load(); const read = () => { const nextUrl=window.location.pathname+window.location.search; const previousParams=new URLSearchParams(currentUrl.current.split("?")[1]||""); const nextParams=new URLSearchParams(window.location.search); const nextView=nextParams.get("view")||"overview"; if((previousParams.get("view")||"overview")===nextView && (nextView!=="jobs" || (previousParams.get("job")===nextParams.get("job") && previousParams.get("artifact")===nextParams.get("artifact")))) { currentUrl.current=nextUrl; return; } if (dirtyProfile.current && !window.confirm("Hồ sơ có thay đổi chưa lưu. Bạn muốn rời trang và bỏ các thay đổi này?")) { window.history.pushState({}, "", currentUrl.current); return; } dirtyProfile.current = false; setProfileDirty(false); currentUrl.current = window.location.pathname + window.location.search; const params = new URLSearchParams(window.location.search); setView(params.get("view") && params.get("view")! in messages.vi ? params.get("view")! : "overview"); setSelectedJob(params.get("job")); setSelectedArtifact(params.get("artifact")||undefined); }; read(); window.addEventListener("popstate", read); window.addEventListener("focus", load); return () => { window.removeEventListener("popstate", read); window.removeEventListener("focus", load); }; }, [load]);
  const activeTasks = data?.tasks.filter(t => t.status === "running" || t.status === "queued") || [];
  const activeTaskIds = activeTasks.map(task => task.id).sort().join(",");
  useEffect(() => {
    if (!activeTaskIds) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>; let delay=1500;
    const poll = async () => {
      if (document.hidden) { timer=setTimeout(poll,15000); return; }
      try {
        const response=await fetch(`/api/tasks?ids=${activeTaskIds}`,{cache:"no-store",signal:controller.signal,headers:{"X-Workspace-Owner":data?.user.id||""}});
        if (!response.ok) throw new Error();
        const {tasks}=await response.json();
        setData(previous=>previous?{...previous,tasks:previous.tasks.map(task=>tasks.find((item:Workspace["tasks"][number])=>item.id===task.id)||task)}:previous);
        if (tasks.some((task:Workspace["tasks"][number])=>!["queued","running"].includes(task.status))) await load();
        delay=Math.min(delay*1.4,10000);
      } catch { delay=Math.min(delay*2,15000); }
      if (!controller.signal.aborted) timer=setTimeout(poll,delay);
    };
    timer=setTimeout(poll,delay);
    const visible=()=>{ if (!document.hidden) { clearTimeout(timer); timer=setTimeout(poll,100); } };
    document.addEventListener("visibilitychange",visible);
    return ()=>{controller.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",visible);};
  }, [activeTaskIds, load]);
  useEffect(() => {
    if (!selectedJob || !data) { setDetailJob(null); return; }
    const controller=new AbortController(); setDetailError(""); setDetailJob(previous=>previous?.id===selectedJob && detailOwner===data.user.id?previous:null);
    const owner=data.user.id;
    void fetch(`/api/jobs/${selectedJob}`,{cache:"no-store",signal:controller.signal,headers:{"X-Workspace-Owner":owner}}).then(async response=>{if(!response.ok)throw new Error("Chưa tải được công việc. Công việc có thể đã bị xóa hoặc kết nối đang lỗi.");const detail=await response.json();if(!controller.signal.aborted){setDetailOwner(owner);setDetailJob(detail);}}).catch(error=>{if(!controller.signal.aborted)setDetailError(error.message);});
    return ()=>controller.abort();
  }, [selectedJob,loadedRevision,data?.user.id]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(null), 7000); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => { dirtyProfile.current = profileDirty; }, [profileDirty]);
  useEffect(() => {
    if (!mobileMenu) return;
    const previousFocus = document.activeElement as HTMLElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebar.current?.querySelector<HTMLElement>("button, a")?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") { setMobileMenu(false); return; }
      if (event.key !== "Tab") return;
      const controls = [...(sidebar.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input, select, textarea") || [])].filter(element => element.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    const desktop = window.matchMedia("(min-width: 641px)");
    const closeOnDesktop = () => { if (desktop.matches) setMobileMenu(false); };
    document.addEventListener("keydown", handleKey); desktop.addEventListener("change", closeOnDesktop);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", handleKey); desktop.removeEventListener("change", closeOnDesktop); if (previousFocus.isConnected) previousFocus.focus(); };
  }, [mobileMenu]);
  useEffect(() => { if (!profileDirty) return; const preventLoss = (event: BeforeUnloadEvent) => event.preventDefault(); window.addEventListener("beforeunload", preventLoss); return () => window.removeEventListener("beforeunload", preventLoss); }, [profileDirty]);
  function navigate(next: string, jobId?: string, artifactId?: string) { if(next===view && (next!=="jobs" || ((jobId||null)===selectedJob && artifactId===selectedArtifact))){setMobileMenu(false);return;} if (profileDirty && !window.confirm("Hồ sơ có thay đổi chưa lưu. Bạn muốn rời trang và bỏ các thay đổi này?")) return; setProfileDirty(false); setView(next); setSelectedJob(jobId || null); setSelectedArtifact(artifactId); setQuery(""); setNewJob(false); setMobileMenu(false); currentUrl.current = `/?view=${next}${jobId ? `&job=${jobId}` : ""}${artifactId ? `&artifact=${artifactId}` : ""}`; window.history.pushState({}, "", currentUrl.current); window.scrollTo({ top: 0 }); }
  const mutate: Mutate = async (payload, options) => {
    setBusy(true);
    try {
      const response = await fetch("/api/data", { method: "POST", headers: { "Content-Type": "application/json", "X-Workspace-Owner":data?.user.id || "" }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) { if(response.status===409)await load(); throw new Error(result.error || "Thao tác chưa hoàn tất. Vui lòng thử lại."); }
      await load();
      setNotice({ text: payload.action === "enqueue" ? "Đã đưa tác vụ vào hàng đợi. Bạn có thể tiếp tục làm việc." : "Đã lưu thay đổi của bạn.", error: false });
      return result;
    } catch (error) { setNotice({ text: error instanceof Error ? error.message : "Đã có lỗi xảy ra.", error: true }); if(options?.throwOnError)throw error; return null; }
    finally { setBusy(false); }
  };
  const openJob = (id: string, artifactId?: string) => navigate("jobs", id, artifactId);
  const explore = (query = "") => { setCatalogQuery(query.slice(0, 200)); navigate("catalog"); };
  async function signOut() { if (profileDirty && !window.confirm("Hồ sơ có thay đổi chưa lưu. Bạn muốn đăng xuất và bỏ các thay đổi này?")) return; const response = await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); if (!response.ok) { setNotice({ text: "Chưa đăng xuất được. Vui lòng thử lại.", error: true }); return; } setProfileDirty(false); setMobileMenu(false); await load(); }
  if (loading) return <main className="standalone" role="status"><Brand /><div className="loading-line" /><p>Đang mở không gian nghề nghiệp của bạn…</p></main>;
  if (loadError && !data) return <main className="standalone"><Brand /><h1>Chưa kết nối được không gian làm việc</h1><p role="alert">{loadError}</p><button className="button primary" onClick={() => { setLoading(true); void load(); }}>Thử lại</button></main>;
  if (!data) return <Auth onReady={load} signupMode={signupMode} recoveryAvailable={recoveryAvailable} />;
  const selected = detailOwner===data.user.id ? detailJob : null;
  const currentTitle = messages.vi[view as keyof typeof messages.vi] || "Tổng quan";
  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Đến nội dung chính</a>
    {mobileMenu && <button className="menu-scrim" aria-label="Đóng điều hướng" onClick={() => setMobileMenu(false)} />}
    <aside ref={sidebar} id="workspace-navigation" className={`sidebar ${mobileMenu ? "is-open" : ""}`} role={mobileMenu ? "dialog" : undefined} aria-modal={mobileMenu || undefined} aria-label={mobileMenu ? "Điều hướng không gian làm việc" : undefined}>
      <button className="icon-button drawer-close" aria-label="Đóng điều hướng" onClick={() => setMobileMenu(false)}><X size={20} /></button>
      <a className="brand-link" href="/" onClick={e => { e.preventDefault(); navigate("overview"); }}><Brand /></a>
      <div className="workspace-label"><span className="workspace-symbol">V</span><span>Không gian của tôi<small>{data.mode === "demo" ? "Dữ liệu demo tổng hợp" : "Tài khoản cá nhân"}</small></span></div>
      <nav aria-label="Điều hướng chính">{nav.map(([key, Icon]) => <a key={key} href={`/?view=${key}`} onClick={e => { e.preventDefault(); navigate(key); }} className={`nav-item ${view === key ? "active" : ""}`} aria-current={view === key ? "page" : undefined}><Icon size={19} /><span>{messages.vi[key]}</span>{key === "jobs" && data.counts.jobs > 0 && <span className="nav-count">{data.counts.jobs}</span>}</a>)}</nav>
      <div className="sidebar-bottom"><div className="privacy-note"><ShieldCheck size={20} /><strong>Sự nghiệp của bạn.<br />Dữ liệu của bạn.</strong><p>Hồ sơ riêng tư, luôn trong tầm kiểm soát.</p><button className="text-button" onClick={() => navigate("settings")}>Quản lý dữ liệu <ArrowUpRight size={14} /></button></div>
      <a className={`nav-item ${view === "settings" ? "active" : ""}`} href="/?view=settings" onClick={e => { e.preventDefault(); navigate("settings"); }}><Settings2 size={19} />Cài đặt</a>
      <div className="account-row"><span className="avatar">{data.user.name.slice(0, 1).toUpperCase()}</span><span><strong>{data.user.name}</strong><small>{data.mode === "demo" ? "Tài khoản demo" : "Tài khoản cá nhân"}</small></span><button className="icon-button" aria-label="Đăng xuất" title="Đăng xuất" onClick={signOut}><LogOut size={17} /></button></div></div>
    </aside>
    <div className="main-shell" inert={mobileMenu}><header className="topbar"><div className="topbar-context"><button className="icon-button mobile-toggle" aria-label="Mở điều hướng" aria-expanded={mobileMenu} aria-controls="workspace-navigation" onClick={() => setMobileMenu(true)}><Menu size={21} /></button><span>Không gian làm việc</span><ChevronRight size={14} /><strong>{currentTitle}</strong></div><div className="topbar-tools"><span className="today">{new Intl.DateTimeFormat("vi-VN", { weekday: "short", day: "numeric", month: "long", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date())}</span><button className="icon-button" aria-label="Hướng dẫn sử dụng" onClick={() => setShowHelp(!showHelp)}><CircleHelp size={19} /></button><button className="icon-button task-bell" aria-label={`Tác vụ, ${activeTasks.length} đang xử lý`} onClick={() => setShowTasks(!showTasks)}><Bell size={19} />{activeTasks.length > 0 && <span className="notification-dot" />}</button><span className="avatar small">{data.user.name.slice(0, 1).toUpperCase()}</span></div></header>
    {data.mode === "demo" && <div className="demo-strip"><span><Sparkles size={14} /><strong>Không gian demo</strong> <span>Hồ sơ và tracker dùng dữ liệu mẫu. Mục Khám phá việc làm hiển thị tin doanh nghiệp thật.</span></span><button onClick={signOut}>Dùng hồ sơ của tôi <ArrowRight size={14} /></button></div>}
    {loadError && <div className="inline-alert error" role="alert">{loadError}<button className="text-button" onClick={load}>Thử lại</button></div>}
    {showHelp && <div className="help-panel"><h3>Bắt đầu với một cơ hội</h3><p>1. Thêm hồ sơ và xác nhận các dữ kiện.</p><p>2. Khám phá việc làm thật hoặc dán JD, rồi lưu cơ hội bạn quan tâm.</p><p>3. Tạo CV, kiểm tra nguồn và xác nhận tải PDF.</p><p>4. Tự gửi hồ sơ, rồi cập nhật trạng thái ứng tuyển.</p><button className="text-button" onClick={() => setShowHelp(false)}>Đã hiểu <Check size={14} /></button></div>}
    {showTasks && <TaskPanel data={data} mutate={mutate} onClose={() => setShowTasks(false)} />}
    <main key={data.user.id} id="main-content" className="content" tabIndex={-1}>
      {view === "overview" && <CareerOverview data={data} navigate={navigate} onExplore={explore} onNew={() => { navigate("jobs"); setNewJob(true); }} openJob={openJob} />}
      {view === "catalog" && <JobCatalog key={catalogQuery} data={data} initialQuery={catalogQuery} onSaved={async id => { await load(); openJob(id); }} onPersonal={signOut} />}
      {view === "profile" && <ProfileEditor data={data} mutate={mutate} busy={busy} onUploaded={load} onDirty={setProfileDirty} />}
      {view === "jobs" && (selected ? <JobDetail key={selected.id} initialArtifactId={selectedArtifact} job={selected} data={data} mutate={mutate} busy={busy} onBack={() => navigate("jobs")} onProfile={() => navigate("profile")} /> : selectedJob ? <section className="panel form-panel"><p role={detailError ? "alert" : "status"}>{detailError || "Đang tải công việc…"}</p><button className="button secondary" onClick={() => navigate("jobs")}>Về danh sách</button><button className="text-button" onClick={() => setLoadedRevision(previous=>previous+1)}>Thử tải lại</button></section> : <><PageHead title="Công việc bạn đang quan tâm" description="Các cơ hội đã lưu, cùng bản JD và hành trình ứng tuyển của riêng bạn." action={<button className="button primary" onClick={() => setNewJob(!newJob)}>{newJob ? <X size={17} /> : <Plus size={17} />}{newJob ? "Đóng biểu mẫu" : "Thêm công việc"}</button>} />{newJob && <JobForm mutate={mutate} busy={busy} onSaved={id => { setNewJob(false); if (id) openJob(id); }} />}<JobList data={data} query={query} setQuery={setQuery} openJob={openJob} /></>)}
      {view === "tracker" && <Tracker data={data} query={query} setQuery={setQuery} openJob={openJob} mutate={mutate} busy={busy} />}
      {view === "documents" && <Documents data={data} openJob={openJob} onJobs={() => navigate("jobs")} />}
      {view === "interview" && <Interviews data={data} openJob={openJob} mutate={mutate} busy={busy} />}
      {view === "settings" && <Settings data={data} mutate={mutate} busy={busy} load={load} />}
    </main><footer className="workspace-footer"><span>VietCareer AI <span className="footer-dot">·</span> Mỗi bước đi, thêm một cơ hội.</span><span><ShieldCheck size={13} /> Hồ sơ thuộc về bạn</span></footer></div>
    {notice && <div className={`toast ${notice.error ? "error" : ""}`} role={notice.error ? "alert" : "status"}>{notice.error ? <CircleHelp size={19} /> : <CheckCheck size={19} />}<span>{notice.text}</span><button className="icon-button" onClick={() => setNotice(null)} aria-label="Đóng thông báo"><X size={16} /></button></div>}
  </div>;
}

function Brand() { return <div className="brand"><span className="brand-symbol"><svg width="24" height="26" viewBox="0 0 28 30" aria-hidden="true"><path d="m5 8 8 15L24 4M13 23l-1-12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg></span><span>VietCareer<span className="brand-ai">AI</span></span></div>; }
function usePagedJobs(data: Workspace, query: string, status: string) {
  const [page,setPage]=useState(1), [result,setResult]=useState<PageResult<Job>>({items:data.jobs,total:data.counts.jobs,page:1,pageSize:20});
  const [loading,setLoading]=useState(false), [error,setError]=useState("");
  useEffect(()=>setPage(1),[query,status]);
  useEffect(()=>{
    const controller=new AbortController(); setLoading(true); setError("");
    const timer=setTimeout(()=>void fetch(`/api/jobs?page=${page}&q=${encodeURIComponent(query.slice(0,100))}${status!=="all"?`&status=${status}`:""}`,{cache:"no-store",signal:controller.signal,headers:{"X-Workspace-Owner":data.user.id}}).then(async response=>{if(!response.ok)throw new Error();const result=await response.json();if(!controller.signal.aborted)setResult(result);}).catch(()=>{if(!controller.signal.aborted)setError("Chưa tải được danh sách. Đổi trang hoặc tải lại để thử lại.");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);}),200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[page,query,status,data.jobs]);
  return {...result,page,setPage,loading,error};
}
function Pagination({page,pageSize,total,setPage,loading,error}: {page:number;pageSize:number;total:number;setPage:(page:number)=>void;loading:boolean;error:string}) {
  return <div className="pagination"><span role={error?"alert":"status"}>{error || (loading ? "Đang tải…" : `${total} mục · Trang ${page}/${Math.max(1,Math.ceil(total/pageSize))}`)}</span><div className="button-row"><button className="button secondary small-button" disabled={loading || page<=1} onClick={()=>setPage(page-1)}>Trước</button><button className="button secondary small-button" disabled={loading || page*pageSize>=total} onClick={()=>setPage(page+1)}>Sau</button></div></div>;
}
export function PageHead({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) { return <div className="page-head"><div><h1>{title}</h1><p>{description}</p></div>{action}</div>; }

function Auth({ onReady, signupMode, recoveryAvailable }: { onReady: () => Promise<void>; signupMode:"closed"|"invite"|"open"; recoveryAvailable:boolean }) {
  const [register, setRegister] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function authenticate(event?: React.FormEvent<HTMLFormElement>, demo = false) {
    event?.preventDefault(); setBusy(true); setError("");
    const fields = event ? new FormData(event.currentTarget) : null;
    try {
      const response = await fetch(demo ? "/api/demo" : `/api/auth/${register ? "sign-up" : "sign-in"}/email`, { method: "POST", headers: { "Content-Type": "application/json" }, body: demo ? undefined : JSON.stringify({ name: fields?.get("name"), email: fields?.get("email"), password: fields?.get("password"), ...(register && signupMode==="invite" ? {inviteCode:fields?.get("inviteCode")} : {}) }) });
      if (!response.ok) { if (response.status === 429) throw new Error("Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút."); throw new Error(register ? "Chưa tạo được tài khoản. Kiểm tra email và mật khẩu hoặc đăng nhập nếu email đã được sử dụng." : "Email hoặc mật khẩu chưa đúng. Vui lòng kiểm tra lại."); }
      await onReady();
    } catch (err) { setError(err instanceof Error ? err.message : "Chưa đăng nhập được. Vui lòng thử lại."); } finally { setBusy(false); }
  }
  return <main className="auth-layout"><section className="auth-story"><Brand /><div className="auth-story-copy"><span className="auth-leaf"><Target size={38} strokeWidth={1.4} /></span><h1>Công việc phù hợp.<br />Hành trình của bạn.</h1><p>Một không gian để hiểu thế mạnh, chuẩn bị hồ sơ và chủ động với bước tiếp theo.</p><div className="auth-steps"><span><Check size={16} />Hồ sơ có nguồn, CV đúng sự thật</span><span><Check size={16} />Đối chiếu từng yêu cầu công việc</span><span><Check size={16} />Mọi cơ hội trong một hành trình</span></div></div><span className="auth-footnote">Được xây dựng trên Career-Ops · Mã nguồn mở MIT</span></section><section className="auth-form-area"><div className="auth-form-wrap"><span className="welcome-mark"><UserRound size={24} /></span><h2>{register ? "Bắt đầu hành trình mới" : "Chào mừng bạn trở lại"}</h2><p>{register ? "Tạo không gian riêng cho bước tiếp theo trong sự nghiệp." : "Cơ hội tiếp theo đang chờ bạn chuẩn bị."}</p><form onSubmit={e => authenticate(e)}>{register && <label>Họ và tên<input name="name" autoComplete="name" required maxLength={100} placeholder="Nguyễn Minh Anh" /></label>}{register && signupMode==="invite" && <label>Mã mời<input name="inviteCode" required autoComplete="off" maxLength={200} /></label>}<label>Email<input type="email" name="email" autoComplete="email" required placeholder="ban@example.com" /></label><label>Mật khẩu<input type="password" name="password" autoComplete={register ? "new-password" : "current-password"} minLength={12} maxLength={128} required placeholder="Tối thiểu 12 ký tự" /></label>{error && <p className="field-error" role="alert">{error}</p>}<button className="button primary full" disabled={busy}>{busy ? "Đang mở không gian…" : register ? "Tạo tài khoản" : "Đăng nhập"}<ArrowRight size={17} /></button></form>{!register && (recoveryAvailable ? <a className="text-button" href="/quen-mat-khau">Quên mật khẩu?</a> : <p className="hint">Khôi phục mật khẩu chưa được cấu hình. Liên hệ người vận hành nếu bạn mất quyền truy cập.</p>)}{signupMode!=="closed" ? <p className="auth-switch">{register ? "Đã có tài khoản?" : "Chưa có tài khoản?"} <button className="text-button" onClick={() => { setRegister(!register); setError(""); }}>{register ? "Đăng nhập" : signupMode==="invite" ? "Đăng ký bằng mã mời" : "Tạo tài khoản"}</button></p> : <p className="hint">Đăng ký mới đang đóng. Tài khoản hiện có vẫn đăng nhập bình thường.</p>}<div className="divider-label"><span>hoặc khám phá trước</span></div><button className="button demo-button full" disabled={busy} onClick={() => authenticate(undefined, true)}><Sparkles size={17} />Trải nghiệm không gian demo<ArrowUpRight size={16} /></button><p className="auth-disclaimer">Demo tạo tài khoản riêng với dữ liệu tổng hợp.<br />Không cần cung cấp hồ sơ cá nhân.</p><div className="auth-privacy"><ShieldCheck size={16} /><span>Bạn kiểm soát việc xuất và xóa dữ liệu của mình.</span></div></div></section></main>;
}

function JobList({ data, query, setQuery, openJob }: { data: Workspace; query: string; setQuery: (s: string) => void; openJob: (s: string) => void }) {
  const [filter, setFilter] = useState("all");
  const paged=usePagedJobs(data,query,filter); const jobs=paged.items, filtered=jobs;
  return <section className="panel jobs-panel"><div className="list-toolbar"><label className="search-box"><Search size={17} /><input aria-label="Tìm công việc đã lưu" placeholder="Tìm vị trí, công ty, địa điểm…" value={query} onChange={e => setQuery(e.target.value)} /></label><label className="filter-label"><span className="sr-only">Lọc trạng thái</span><select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Tất cả trạng thái</option>{statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select></label><span className="result-count">{paged.total} công việc</span></div>{filtered.length ? <div className="job-grid">{filtered.map((job, index) => { const evaluation = job.artifacts.find(a => a.kind === "evaluation"); const score = evaluation && "score" in evaluation.data ? evaluation.data.score : null; return <button className="job-card" key={job.id} onClick={() => openJob(job.id)}><div className="job-card-top"><CompanyMark name={job.company} index={index} /><span><strong>{job.company}</strong><small>{displayDate(job.createdAt)}</small></span><Bookmark size={17} /></div><h3>{job.title}</h3><div className="job-meta"><span><MapPin size={14} />{job.locationRaw || "Chưa rõ địa điểm"}</span><span><BriefcaseBusiness size={14} />{job.workMode || "Chưa rõ hình thức"}</span></div><div className="salary-line">{job.salaryRaw || "Chưa công bố lương"}</div><div className="job-card-bottom"><Status status={job.status} />{score !== null ? <span className="fit-score"><Target size={14} />{score}/5 phù hợp</span> : <span className="muted">Xem đánh giá trong chi tiết</span>}</div></button>; })}</div> : <Empty title={jobs.length ? "Chưa thấy công việc phù hợp bộ lọc" : "Bạn chưa lưu công việc nào"} text={data.counts.jobs ? "Thử từ khóa khác hoặc chọn tất cả trạng thái." : "Thêm JD để giữ lại mô tả và chuẩn bị hồ sơ theo từng vị trí."} />}<Pagination {...paged} /></section>;
}

function JobForm({ mutate, busy, onSaved }: { mutate: Mutate; busy: boolean; onSaved: (id?: string) => void }) {
  return <section className="panel form-panel"><h2>Thêm công việc từ JD</h2><p className="muted">Dán nguyên văn mô tả để giữ lại nguồn đối chiếu. Trạng thái tin sẽ là “chưa xác nhận”.</p><form onSubmit={async e => { e.preventDefault(); const form = new FormData(e.currentTarget); const fields=Object.fromEntries(form); const relocation=fields.relocationRequired; delete fields.relocationRequired; const result = await mutate({ action: "save_job", ...fields, ...(relocation==="unknown"?{}:{relocationRequired:relocation==="true"}) }); if (result) onSaved((result.id || (result.job as Job | undefined)?.id) as string | undefined); }}><div className="form-grid"><label>Chức danh<input name="title" required maxLength={200} placeholder="Frontend Engineer" /></label><label>Công ty<input name="company" required maxLength={200} placeholder="Tên công ty" /></label><label>Địa điểm<input name="locationRaw" maxLength={200} placeholder="TP. Hồ Chí Minh" /></label><label>Hình thức làm việc<select name="workMode"><option value="">Chưa rõ</option><option>Onsite</option><option>Hybrid</option><option>Remote</option></select></label><label>JD yêu cầu chuyển nơi ở<select name="relocationRequired"><option value="unknown">Không có thông tin</option><option value="true">Có yêu cầu rõ trong JD</option><option value="false">JD xác nhận không yêu cầu</option></select></label><label>Lương theo tin gốc<input name="salaryRaw" maxLength={200} placeholder="Ví dụ: Up to 50 triệu gross/tháng" /></label><label>URL nguồn (tùy chọn)<input type="url" name="url" maxLength={2000} placeholder="https://…" /></label><label className="span-2">Mô tả công việc<textarea name="description" required minLength={40} maxLength={50000} rows={9} placeholder="Mô tả vai trò, yêu cầu, quyền lợi và điều kiện tuyển dụng…" /></label></div><div className="form-footer"><span className="hint"><ShieldCheck size={14} />JD được lưu nguyên văn cho lần đánh giá.</span><button className="button primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu công việc"}<ArrowRight size={16} /></button></div></form></section>;
}

function Tracker({ data, query, setQuery, openJob, mutate, busy }: { data: Workspace; query: string; setQuery: (q: string) => void; openJob: (id: string) => void; mutate: Mutate; busy: boolean }) {
  const [filter, setFilter] = useState("all");
  const paged=usePagedJobs(data,query,filter); const jobs=paged.items;
  return <><PageHead title="Mọi cơ hội, một hành trình" description="Ghi lại bước tiến và giữ quyền chủ động trong quá trình ứng tuyển." /><section className="panel"><div className="list-toolbar"><label className="search-box"><Search size={17} /><input aria-label="Tìm trong tracker" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm vị trí hoặc công ty…" /></label><select aria-label="Lọc tracker theo trạng thái" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Tất cả trạng thái</option>{statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select></div>{jobs.length ? <div className="table-scroll"><table><thead><tr><th>Công việc</th><th>Trạng thái</th><th>Cập nhật</th><th>Ghi chú</th><th><span className="sr-only">Chi tiết</span></th></tr></thead><tbody>{jobs.map((job, i) => <tr key={job.id}><td><button className="table-job" onClick={() => openJob(job.id)}><CompanyMark name={job.company} index={i} /><span><strong>{job.title}</strong><small>{job.company}</small></span></button></td><td><Status status={job.status} /></td><td className="nowrap">{displayDate(job.updatedAt, true)}</td><td className="notes-cell">{job.notes || "Chưa có ghi chú"}</td><td><button className="icon-button" onClick={() => openJob(job.id)} aria-label={`Mở ${job.title}`}><ArrowUpRight size={18} /></button></td></tr>)}</tbody></table></div> : <Empty title="Chưa có công việc trong danh sách này" text="Lưu JD và cập nhật trạng thái khi bạn hoàn thành một bước ứng tuyển." />}<Pagination {...paged} /></section><p className="hint tracker-hint"><ShieldCheck size={15} />Mở liên kết tuyển dụng không thay đổi trạng thái. Chỉ đánh dấu “Đã ứng tuyển” sau khi bạn xác nhận đã gửi.</p></>;
}

function Documents({ data, openJob, onJobs }: { data: Workspace; openJob: (id: string, artifactId?:string) => void; onJobs: () => void }) {
  const [page,setPage]=useState(1),[result,setResult]=useState<PageResult<{job:Pick<Job,"id"|"title"|"company">;artifact:ArtifactSummary}>>({items:[],total:data.counts.resumes,page:1,pageSize:20});
  const [loading,setLoading]=useState(true),[error,setError]=useState("");
  useEffect(()=>{const controller=new AbortController();setLoading(true);setError("");void fetch(`/api/artifacts?kind=resume&page=${page}`,{cache:"no-store",signal:controller.signal}).then(async response=>{if(!response.ok)throw new Error();const result=await response.json();if(!controller.signal.aborted)setResult(result);}).catch(()=>{if(!controller.signal.aborted)setError("Chưa tải được tài liệu. Hãy tải lại để thử lại.");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[page,data.jobs]);
  const docs=result.items;
  return <><PageHead title="Hồ sơ cho từng cơ hội" description="CV, thư ứng tuyển và email nháp — dựa trên phiên bản hồ sơ bạn đã duyệt." action={<button className="button primary" onClick={onJobs}><Plus size={17} />Chuẩn bị hồ sơ</button>} /><section className="panel">{docs.length ? <div className="document-list">{docs.map(({ job, artifact }) => <button key={artifact.id} className="document-row" onClick={() => openJob(job.id, artifact.id)}><span className="document-icon"><FileText size={24} /></span><span><strong>{job.title}</strong><small>{job.company} · Hồ sơ v{artifact.profileVersion} · {displayDate(artifact.createdAt, true)}</small><span className="document-language">{artifact.language === "en" ? "Mẫu tiếng Anh · giữ nguyên dữ kiện" : "Mẫu tiếng Việt"}{artifact.mode === "demo" ? " · Bản demo" : ""}</span></span><span className="document-state">{artifact.fileReady ? <><Check size={14} />PDF sẵn sàng</> : "Xem bản nháp"}</span><ChevronRight size={18} /></button>)}</div> : <Empty title="Mỗi vị trí xứng đáng một bản CV riêng" text="Mở một công việc đã lưu, chọn “CV & thư” để tạo bản nháp từ dữ kiện đã xác nhận." action={<button className="button secondary" onClick={onJobs}>Chọn công việc <ArrowRight size={16} /></button>} />}</section></>;
}

function Interviews({ data, openJob, mutate, busy }: { data: Workspace; openJob: (id: string) => void; mutate: Mutate; busy: boolean }) {
  const paged=usePagedJobs(data,"","all"); const candidates=paged.items;
  return <><PageHead title="Bước vào phỏng vấn, có chuẩn bị" description="Câu hỏi theo JD và gợi ý STAR từ chính trải nghiệm của bạn." /><section className="panel"><div className="section-head"><h2>Chọn cơ hội để chuẩn bị</h2><MessageSquareText size={20} /></div>{candidates.length ? <div className="interview-jobs">{candidates.map((job, i) => <div className="interview-job" key={job.id}><CompanyMark name={job.company} index={i} /><div><h3>{job.title}</h3><p>{job.company}</p><Status status={job.status} /></div><button className="button secondary" onClick={() => openJob(job.id)}>Chuẩn bị câu hỏi <ArrowRight size={15} /></button></div>)}</div> : <Empty title="Thêm cơ hội bạn muốn chinh phục" text="Bạn có thể chuẩn bị trước khi nhận lời mời phỏng vấn. Hãy bắt đầu bằng một JD." />}<Pagination {...paged} /></section><div className="information-note"><ShieldCheck size={19} /><p>Câu trả lời gợi ý là tài liệu luyện tập. Nội dung đó không tự trở thành dữ kiện trong hồ sơ của bạn.</p></div></>;
}

function TaskPanel({ data, mutate, onClose }: { data: Workspace; mutate: Mutate; onClose: () => void }) { const names: Record<string, string> = { extract_profile: "Đọc tài liệu hồ sơ", evaluate_fit: "Đánh giá phù hợp", tailor_resume: "Chuẩn bị CV & PDF", prepare_interview: "Chuẩn bị phỏng vấn" }; const states: Record<string, string> = { queued: "Đang chờ worker", running: "Đang xử lý", completed: "Hoàn tất", failed: "Chưa hoàn tất", cancelled: "Đã hủy" }; return <aside className="task-panel"><div className="section-head"><h2>Tác vụ của bạn</h2><button className="icon-button" aria-label="Đóng danh sách tác vụ" onClick={onClose}><X size={18} /></button></div>{data.tasks.length ? data.tasks.slice(0, 8).map(task => <div className="task-item" key={task.id}><div><strong>{names[task.kind] || task.kind}</strong><small>{task.errorCode==="queue_timeout" ? "Đã hết thời gian chờ" : task.status==="queued" && Date.now()-Date.parse(task.createdAt)>60000 ? "Đang chờ lâu, chưa bắt đầu" : states[task.status]} · Lần {task.attempt || 0}</small>{task.error && <p className="field-error">{task.error}</p>}</div>{["queued", "running"].includes(task.status) && <button className="text-button" onClick={() => mutate({ action: "cancel_task", id: task.id })}>Hủy</button>}{task.status === "completed" && <Check size={16} />}</div>) : <p className="muted">Bạn chưa chạy tác vụ nào.</p>}<p className="hint">Trạng thái được lưu trên máy chủ. Đóng trang không làm mất tác vụ.</p></aside>; }

function Settings({ data, mutate, busy, load }: { data: Workspace; mutate: Mutate; busy: boolean; load: () => Promise<void> }) {
  const [deleteMode, setDeleteMode] = useState(false); const [confirmation, setConfirmation] = useState("");
  return <><PageHead title="Không gian theo cách của bạn" description="Biết dữ liệu đi đâu. Chủ động giữ lại hoặc xóa khi cần." /><ChatgptSettings key={data.user.id} data={data} refresh={load} /><div className="settings-grid"><section className="panel settings-panel"><h2>AI và quyền riêng tư</h2><div className="setting-row"><span>Chế độ đang dùng</span><strong>{data.mode === "demo" ? "Demo · dữ liệu tổng hợp" : "Hồ sơ cá nhân"}</strong></div><div className="setting-row"><span>Nhà cung cấp AI</span><strong>{data.ai.model ? data.ai.provider : "Chưa kết nối"}</strong></div><div className="setting-row"><span>Mô hình</span><strong>{data.ai.model || "Chưa cấu hình"}</strong></div><div className={`inline-alert ${data.ai.ready ? "success" : "warning"}`}><ShieldCheck size={18} /><span>{!data.ai.ready && !data.ai.model ? "Chưa có kết nối AI sẵn sàng. Hãy chọn phương thức kết nối và model." : data.ai.message}</span></div><p className="hint">Khi chạy AI thật, hồ sơ đã duyệt và JD được gửi đến nhà cung cấp hiển thị ở trên. Khóa truy cập được quản lý tại máy chủ.</p><div className="setting-row"><span>Số lần xử lý trong hạn mức</span><strong>{data.usage.attempts} / {data.usage.limit}</strong></div><div className="setting-row"><span>Chi phí nhà cung cấp</span><strong>{data.usage.cost === null ? "Chưa xác định" : `${data.usage.cost}`}</strong></div></section><section className="panel settings-panel"><h2>Ngôn ngữ và thời gian</h2><div className="setting-row"><span>Ngôn ngữ giao diện</span><strong>Tiếng Việt</strong></div><div className="setting-row"><span>Múi giờ hiển thị</span><strong>Asia/Ho_Chi_Minh</strong></div><p className="hint">Ngôn ngữ CV được chọn riêng khi tạo tài liệu. Khung bản dịch tiếng Anh đã được chuẩn bị; giao diện hiện tại dùng tiếng Việt.</p><h2 className="settings-subhead">Dữ liệu của bạn</h2><p>Tải bản xuất JSON chứa hồ sơ, JD, lịch sử ứng tuyển và tài liệu của tài khoản.</p><a className="button secondary" href="/api/export" download><ArrowDownToLine size={16} />Xuất dữ liệu tài khoản</a></section></div><section className="panel danger-zone"><h2>Xóa tài khoản và dữ liệu</h2><p>Thao tác xóa hồ sơ, tài liệu nguồn, bản CV, lịch sử, tác vụ và phiên đăng nhập. Ứng dụng không thể xóa bản sao mà nhà cung cấp AI có thể đã giữ.</p>{!deleteMode ? <button className="button danger" onClick={() => setDeleteMode(true)}>Xóa tài khoản của tôi</button> : <form onSubmit={async e => { e.preventDefault(); if (confirmation !== "XÓA TÀI KHOẢN") return; const result = await mutate({ action: "delete_account", confirmed: true }); if (result) await load(); }}><label>Gõ XÓA TÀI KHOẢN để xác nhận<input value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="off" /></label><div className="button-row"><button className="button danger" disabled={busy || confirmation !== "XÓA TÀI KHOẢN"}>Xóa vĩnh viễn dữ liệu</button><button type="button" className="button secondary" onClick={() => setDeleteMode(false)}>Giữ tài khoản</button></div></form>}</section></>;
}
