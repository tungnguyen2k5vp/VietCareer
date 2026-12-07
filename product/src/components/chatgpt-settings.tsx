"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Workspace } from "@/lib/contracts";

type Connection = { id: string; label: string; registration: string; connected: boolean; planAllowed: boolean; model: string; active: boolean };
type Status = { enabled: boolean; connections: Connection[] };
const callbackMessages: Record<string, string> = {
  connected: "Đã đăng nhập ChatGPT. Chọn model để bắt đầu dùng gói trong VietCareer.",
  permission: "Chưa được cấp quyền dùng gói. Với Business, hãy nhờ quản trị viên cho phép VietCareer AI trong External access.",
  session: "Phiên VietCareer đã kết thúc. Đăng nhập VietCareer rồi kết nối ChatGPT lại.",
  expired: "Phiên kết nối đã hết hạn hoặc bị thay thế. Chọn Continue with ChatGPT để bắt đầu lại.",
  failed: "Chưa hoàn tất kết nối OpenAI. Thử đăng nhập lại vào đúng tài khoản và workspace ChatGPT.",
};

export default function ChatgptSettings({ data, refresh }: { data: Workspace; refresh: () => Promise<void> }) {
  const [status, setStatus] = useState<Status | null>(null), [selected, setSelected] = useState("");
  const [models, setModels] = useState<{ id: string; name: string }[]>([]), [model, setModel] = useState("");
  const [busy, setBusy] = useState(false), [loadingModels, setLoadingModels] = useState(false);
  const [modelReload, setModelReload] = useState(0);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const pending = useRef(false);
  const headers = { "X-Workspace-Owner": data.user.id };
  const connection = status?.connections.find(item => item.id === selected);
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch("/api/chatgpt", { headers: { "X-Workspace-Owner": data.user.id }, cache: "no-store", signal });
    if (!response.ok) throw new Error("Chưa tải được kết nối ChatGPT. Hãy thử lại.");
    const next: Status = await response.json();
    if (signal?.aborted) return;
    setStatus(next);
    setSelected(previous => next.connections.some(item => item.id === previous) ? previous
      : (next.connections.find(item => item.active) ?? next.connections[0])?.id ?? "");
  }, [data.user.id]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    const url = new URL(window.location.href), result = url.searchParams.get("chatgpt");
    if (result) {
      if (result === "connected") setNotice(callbackMessages.connected); else setError(callbackMessages[result] ?? callbackMessages.failed);
      url.searchParams.delete("chatgpt"); window.history.replaceState(window.history.state, "", url.pathname + url.search);
    }
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    const controller = new AbortController();
    setModels([]); setModel(connection?.model ?? "");
    if (!connection?.connected || !connection.planAllowed || !status?.enabled) { setLoadingModels(false); return; }
    setLoadingModels(true);
    void fetch("/api/chatgpt?models=" + connection.id, { headers, cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Chưa tải được model. Hãy đăng nhập ChatGPT lại.");
      if (!controller.signal.aborted) setModels(result.models);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoadingModels(false); });
    return () => controller.abort();
  }, [connection?.id, connection?.connected, connection?.planAllowed, connection?.model, status?.enabled, modelReload]);
  async function act(payload: Record<string, string>) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/chatgpt", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Thao tác chưa hoàn tất. Vui lòng thử lại.");
      if (result.url) { window.location.assign(result.url); return; }
      await load(); await refresh();
      setNotice(payload.action === "disconnect" ? result.remoteRevoked ? "Đã ngắt kết nối và thu hồi phiên ChatGPT."
        : "Đã ngắt tại VietCareer. Chưa xác nhận thu hồi trên OpenAI; hãy ngắt ứng dụng trong Cài đặt ChatGPT."
        : payload.action === "api" ? "Đã chọn cấu hình API của máy chủ. Chỉ tác vụ bạn chủ động chạy mới gọi API."
          : "Đã lưu model và chọn kết nối ChatGPT.");
    } catch (e) { setError(e instanceof Error ? e.message : "Chưa hoàn tất. Hãy thử lại."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <section className="panel settings-panel chatgpt-settings" aria-labelledby="chatgpt-title" aria-busy={busy}>
    <h2 id="chatgpt-title">Dùng gói ChatGPT của bạn</h2>
    <p>Kết nối riêng với tài khoản VietCareer này. Chọn workspace Business khi đăng nhập; mức dùng phụ thuộc quyền và hạn mức chia sẻ của workspace.</p>
    {error && <p className="inline-alert warning" role="alert">{error}</p>}
    {notice && <p className="inline-alert success" role="status">{notice}</p>}
    {!status && <p role="status">Đang tải kết nối…</p>}
    {!status && error && <button className="button secondary" onClick={() => { setError(""); void load().catch(e => setError(e.message)); }}>Thử tải lại</button>}
    {data.mode === "demo" ? <p className="hint">Đăng nhập tài khoản VietCareer cá nhân để kết nối gói ChatGPT.</p>
      : status && !status.enabled ? <p className="hint">Kết nối hiện chỉ hỗ trợ bản local tại 127.0.0.1, với CHATGPT_PLAN_ENABLED=1.</p>
      : status && <>
        <div className="button-row"><button className={`button ${status.connections.some(item => item.connected) ? "secondary" : "primary"}`} disabled={busy} onClick={() => void act({ action: "connect" })}>Continue with ChatGPT</button></div>
        {status.connections.length > 0 && <div className="chatgpt-controls">
          <label>Kết nối đã lưu<select value={selected} disabled={busy} onChange={e => { setError(""); setNotice(""); setSelected(e.target.value); }}>
            {status.connections.map(item => <option value={item.id} key={item.id}>{item.registration} · {item.label}{item.active ? " · Đang chọn" : ""}</option>)}
          </select></label>
          {connection && <>
            <p className="hint">Đăng ký {connection.registration} · {connection.label}</p>
            <p className="hint">{!connection.connected ? "Chưa có phiên đăng nhập. Kết nối lại để tiếp tục."
              : !connection.planAllowed ? "Đã đăng nhập nhưng chưa có quyền dùng gói. Kết nối lại sau khi admin cho phép."
                : connection.active ? "Đang chọn kết nối này. Quyền chạy model được xác nhận ở tác vụ đầu tiên." : "Kết nối sẵn có. Chọn model và lưu để sử dụng."}</p>
            {connection.connected && connection.planAllowed && <label>Model từ tài khoản ChatGPT<select value={model} disabled={busy || loadingModels} onChange={e => setModel(e.target.value)}>
              <option value="">{loadingModels ? "Đang tải model…" : "Chọn model"}</option>
              {models.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>}
            {connection.connected && connection.planAllowed && !loadingModels && !models.length && <button className="button secondary" disabled={busy} onClick={() => { setError(""); setModelReload(value => value + 1); }}>Tải lại model</button>}
            <div className="button-row">
              {connection.connected && connection.planAllowed && <button className="button primary" disabled={busy || loadingModels || !models.some(item => item.id === model)} onClick={() => void act({ action: "select", id: connection.id, model })}>Lưu model và sử dụng</button>}
              <button className="button secondary" disabled={busy} onClick={() => void act({ action: "connect", id: connection.id })}>Đăng nhập lại</button>
              {connection.connected && <button className="button secondary" disabled={busy} onClick={() => void act({ action: "disconnect", id: connection.id })}>Ngắt kết nối</button>}
            </div>
          </>}
        </div>}
        {status.connections.some(item => item.active) && <button className="text-button" disabled={busy} onClick={() => void act({ action: "api" })}>Chuyển sang cấu hình API của máy chủ</button>}
      </>}
    <details><summary>Quyền Business và giới hạn hiện tại</summary>
      <p>Admin vào Admin Console → Tenant settings → External access → VietCareer AI → Use ChatGPT plan: Allowed, rồi kiểm tra hạn mức Usage in other services. Tài khoản Member cần nhờ admin thực hiện.</p>
      <p>Bản thử nghiệm local giới hạn số yêu cầu, thời gian và dung lượng phản hồi. OpenAI chưa hỗ trợ đặt trần token đầu ra cho luồng này. VietCareer không tự chuyển sang API trả phí.</p>
      <p>Hồ sơ đã xác nhận và JD được gửi tới OpenAI khi bạn chạy tác vụ. Ngắt kết nối sẽ hủy các tác vụ ChatGPT đang chờ hoặc đang chạy; không xóa kết quả đã lưu.</p>
      <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">Xem mức dùng ChatGPT</a>{" · "}
      <a href="https://chatgpt.com/#settings" target="_blank" rel="noreferrer">Quản lý quyền ứng dụng trong ChatGPT</a>
    </details>
  </section>;
}
