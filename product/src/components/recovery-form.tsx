"use client";

import { useState, type FormEvent } from "react";

export default function RecoveryForm({ token }: { token?: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const response = await fetch(token ? "/api/auth/reset-password" : "/api/auth/request-password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(token ? { token, newPassword: fields.get("newPassword") }
          : { email: fields.get("email"), redirectTo: "/dat-lai-mat-khau" }),
      });
      setDone(response.ok);
      setMessage(response.ok
        ? token ? "Đã đổi mật khẩu. Bạn có thể đăng nhập lại." : "Nếu email có tài khoản, bạn sẽ nhận được liên kết đặt lại mật khẩu."
        : response.status === 429 ? "Quá nhiều yêu cầu. Vui lòng thử lại sau."
          : token ? "Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới."
            : "Chưa xử lý được yêu cầu. Vui lòng thử lại.");
    } catch {
      setMessage("Không kết nối được máy chủ. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    {!done && <form onSubmit={submit}>
      {token
        ? <label>Mật khẩu mới<input name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
        : <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>}
      <button className="button primary full" disabled={busy}>{token ? "Đổi mật khẩu" : "Gửi liên kết đặt lại"}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </>;
}
