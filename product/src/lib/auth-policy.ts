import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { db } from "./db";

export function signupMode() {
  const mode = process.env.SIGNUP_MODE;
  return mode === "invite" || mode === "open" ? mode : "closed";
}

export const authOrigin = () => new URL(process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100").origin;
export const demoDomain = "demo.example.invalid";
export const demoCreation = new AsyncLocalStorage<Date>();
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export async function rateAllowed(scope: string, seconds: number, max: number) {
  const { rowCount } = await db().query(`INSERT INTO beta_rate(scope,bucket,hits)
    VALUES($1,floor(extract(epoch FROM now())/$2::integer)*$2::integer,1)
    ON CONFLICT(scope,bucket) DO UPDATE SET hits=beta_rate.hits+1 WHERE beta_rate.hits < $3 RETURNING hits`,
  [scope, seconds, max]);
  return Boolean(rowCount);
}

function recoveryFile() {
  const file = process.env.RECOVERY_TEST_OUTBOX;
  if (process.env.VC_TEST_DATABASE !== "1" || !file || !isAbsolute(file) || !URL.canParse(process.env.DATABASE_URL ?? "")) return;
  const database = new URL(process.env.DATABASE_URL!);
  const local = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (/^\/vietcareer_test(?:_[a-z0-9_]+)?$/.test(database.pathname) && local(database.hostname)
    && local(new URL(authOrigin()).hostname)) return file;
}

const senderAddress = z.email().max(254);
function recoveryEmail() {
  const key = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = senderAddress.safeParse(process.env.RECOVERY_EMAIL_FROM?.trim());
  if (/^[A-Za-z0-9_-]+$/.test(key) && from.success) return { key, from: from.data };
}

export const recoveryConfigured = () => Boolean(recoveryFile() || recoveryEmail());

export async function sendRecovery({ user, url }: { user: { email: string }; url: string }) {
  const file = recoveryFile();
  if (file) {
    await appendFile(file, JSON.stringify({ email: user.email, url }) + "\n", { mode: 0o600 }).catch(() => {
      console.error("Recovery test outbox is unavailable.");
    });
    return;
  }
  const mail = recoveryEmail();
  if (!mail) return;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + mail.key },
      body: JSON.stringify({
        from: mail.from,
        to: [user.email],
        subject: "Đặt lại mật khẩu VietCareer",
        text: `Mở liên kết sau để đặt lại mật khẩu VietCareer:\n\n${url}\n\nLiên kết hết hạn sau 15 phút. Nếu bạn không yêu cầu đổi mật khẩu, hãy bỏ qua email này.`,
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error();
  } catch {
    console.error("Recovery email delivery failed.");
  }
}
