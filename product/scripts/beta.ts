import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { digest } from "../src/lib/auth-policy";
import { db, transaction } from "../src/lib/db";

const env = process.env.VC_ENV_FILE ?? ".env.local";
if (existsSync(env)) process.loadEnvFile(env);
const [action, hours = "24"] = process.argv.slice(2);

try {
  if (action === "invite") {
    const ttl = Number(hours);
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 168) throw new Error("Invite TTL must be 1–168 hours");
    const code = randomBytes(32).toString("base64url");
    await db().query("INSERT INTO signup_invite(code_hash,expires_at) VALUES($1,now()+$2::integer*interval '1 hour')", [digest(code), ttl]);
    process.stdout.write(code + "\n");
  } else if (action === "cleanup") {
    const removed = await transaction(async (client) => {
      const expired = `SELECT id FROM "user" WHERE "demoExpiresAt" <= now()`;
      await client.query(`INSERT INTO account_deletion(owner_id) ${expired} ON CONFLICT DO NOTHING`);
      await client.query(`DELETE FROM verification WHERE identifier LIKE 'reset-password:%' AND value IN (${expired})`);
      const result = await client.query(`DELETE FROM "user" WHERE "demoExpiresAt" <= now()`);
      await client.query("DELETE FROM signup_invite WHERE expires_at <= now()");
      await client.query("DELETE FROM beta_rate WHERE bucket < extract(epoch FROM now()) - 900");
      return result.rowCount;
    });
    console.log(`Đã dọn ${removed} tài khoản demo hết hạn.`);
  } else {
    throw new Error("Use beta:invite or demo:cleanup");
  }
} catch {
  process.exitCode = 1;
  console.error("Không thực hiện được thao tác beta. Kiểm tra cấu hình PostgreSQL, migration và giới hạn TTL 1–168 giờ.");
} finally {
  if (process.env.DATABASE_URL) await db().end();
}
