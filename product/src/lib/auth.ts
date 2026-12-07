import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { db } from "./db";
import { authOrigin, demoCreation, demoDomain, digest, rateAllowed, recoveryConfigured, sendRecovery, signupMode } from "./auth-policy";

let instance: ReturnType<typeof createAuth> | undefined;

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be at least 32 characters");
  return betterAuth({
    database: db(),
    secret,
    baseURL: authOrigin(),
    advanced: {
      backgroundTasks: {
        // ponytail: Self-hosted Node keeps the process alive. A serverless deployment needs a lifecycle hook or durable queue.
        handler: (task) => { void task.catch(() => console.error("Auth background task failed.")); },
      },
    },
    emailAndPassword: {
      enabled: true, minPasswordLength: 12, resetPasswordTokenExpiresIn: 900,
      revokeSessionsOnPasswordReset: true,
      ...(recoveryConfigured() ? { sendResetPassword: sendRecovery } : {}),
    },
    user: { additionalFields: { demoExpiresAt: { type: "date", required: false, input: false, returned: false } } },
    databaseHooks: {
      user: { create: { before: async (user) => {
        const expiresAt = demoCreation.getStore();
        if (expiresAt) return { data: { ...user, demoExpiresAt: expiresAt } };
      } } },
      session: {
        create: { before: async (session) => {
          const expiresAt = demoCreation.getStore();
          if (expiresAt) return { data: { ...session, expiresAt } };
        } },
        update: { before: async (session, ctx) => {
          const id = ctx?.context.session?.user.id;
          if (!id || !session.expiresAt) return;
          const { rows: [user] } = await db().query<{ expiry: Date | null }>(
            `SELECT "demoExpiresAt" AS expiry FROM "user" WHERE id=$1`, [id]);
          if (user?.expiry) return { data: { ...session, expiresAt: user.expiry } };
        } },
      },
    },
    hooks: { before: createAuthMiddleware(async (ctx) => {
      const path = ctx.path;
      if (path === "/sign-up/email" && !demoCreation.getStore()) {
        const mode = signupMode();
        if (mode === "closed" || ctx.body?.email?.toLowerCase().endsWith("@" + demoDomain)) {
          throw new APIError("FORBIDDEN", { message: "Hiện chưa mở đăng ký tài khoản." });
        }
        if (mode === "invite") {
          const code = ctx.body?.inviteCode;
          const used = typeof code === "string" && /^[A-Za-z0-9_-]{43}$/.test(code)
            && await db().query(`UPDATE signup_invite SET used_at=now()
              WHERE code_hash=$1 AND expires_at > now() AND used_at IS NULL RETURNING code_hash`, [digest(code)]);
          if (!used || !used.rowCount) throw new APIError("FORBIDDEN", { message: "Mã mời không hợp lệ hoặc đã hết hạn." });
        }
      }
      if (path === "/request-password-reset" || path === "/reset-password") {
        if (!recoveryConfigured()) throw new APIError("FORBIDDEN", { message: "Chưa cấu hình khôi phục mật khẩu." });
        const email = typeof ctx.body?.email === "string" ? ctx.body.email.toLowerCase() : "";
        if (!await rateAllowed(path, 60, 30) || (email && !await rateAllowed("recovery:" + digest(email), 900, 4))) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "Quá nhiều yêu cầu. Vui lòng thử lại sau." });
        }
      }
    }) },
    logger: { disabled: true },
  });
}

export function auth() {
  return instance ??= createAuth();
}
