import { randomUUID } from "node:crypto";
import { auth } from "@/lib/auth";
import { authOrigin, demoCreation, demoDomain, rateAllowed } from "@/lib/auth-policy";
import { transaction, db } from "@/lib/db";
import { reply } from "@/lib/http";
import { seedDemo } from "@/lib/store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (request.headers.get("origin") !== authOrigin()) return reply({ error: "Nguồn yêu cầu không hợp lệ." }, 403);
  let owner: string | undefined;
  try {
    const current = await auth().api.getSession({ headers: request.headers });
    if (current) return reply({ error: "Hãy đăng xuất trước khi tạo không gian demo." }, 409);
    if (!await rateAllowed("demo", 60, 8)) return reply({ error: "Demo đang bận, vui lòng thử lại sau." }, 429);
    return await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(76375819)");
      const { rows: [count] } = await client.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM "user" WHERE "demoExpiresAt" IS NOT NULL`);
      if (count.count >= 100) return reply({ error: "Demo đã đầy. Quản trị viên có thể dọn các phiên hết hạn." }, 429);
      const result = await demoCreation.run(new Date(Date.now() + 24 * 60 * 60 * 1000), () =>
        auth().api.signUpEmail({
          body: { name: "Minh Anh", email: `${randomUUID()}@${demoDomain}`, password: randomUUID(), rememberMe: false },
          headers: request.headers,
          asResponse: true,
        }));
      if (!result.ok) return reply({ error: "Chưa tạo được tài khoản demo." }, 503);
      owner = (await result.clone().json()).user.id;
      await seedDemo(client, owner!);
      return result;
    });
  } catch {
    if (owner) await db().query(`DELETE FROM "user" WHERE id=$1 AND "demoExpiresAt" IS NOT NULL`, [owner]).catch(() => {});
    return reply({ error: "Chưa tạo được không gian demo. Vui lòng thử lại." }, 503);
  }
}
