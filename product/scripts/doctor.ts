import { constants, existsSync } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { db } from "../src/lib/db";
import { taskPolicy } from "../src/lib/task-policy";

const env = process.env.VC_ENV_FILE ?? ".env.local";
if (existsSync(env)) process.loadEnvFile(env);
const { chromium } = await import("playwright");
const { aiConfigurationReady } = await import("../src/lib/domain");
const { chatgptAvailable } = await import("../src/lib/chatgpt");
const report = (ok: boolean, check: string, fix: string, required = true) => {
  console.log(`${ok ? "OK" : required ? "LỖI" : "THIẾU"}  ${check}${ok ? "" : " — " + fix}`);
  if (!ok && required) process.exitCode = 1;
};
const accessible = (file: string, mode: number) => access(file, mode).then(() => true, () => false);

report(Number(process.versions.node.split(".")[0]) >= 24, "Node.js 24+", "Cài Node.js 24 trở lên.");
report((process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32, "Better Auth", "Đặt BETTER_AUTH_SECRET dài ít nhất 32 ký tự.");
report(await accessible(chromium.executablePath(), constants.X_OK), "Chromium", "Chạy npx playwright install chromium với PLAYWRIGHT_BROWSERS_PATH của worker.");
report(chatgptAvailable() || aiConfigurationReady(), "Kết nối AI", "Bật ChatGPT local hoặc kiểm tra AI_BASE_URL, AI_MODEL, AI_OUTPUT_TOKEN_PARAM và khóa API nếu cần. Demo vẫn dùng fixture.", false);
if (chatgptAvailable()) console.log("THÔNG TIN  ChatGPT local đã bật; đăng nhập và chọn model riêng trong Cài đặt của từng tài khoản.");
try {
  taskPolicy();
  report(true, "Giới hạn worker và provider", "");
} catch {
  report(false, "Giới hạn worker và provider", "Kiểm tra số nguyên và bộ ba cấu hình ngân sách VC_PROVIDER_*.");
}
report(await accessible(process.env.VC_DATA_DIR ?? ".local", constants.R_OK | constants.W_OK), "Thư mục dữ liệu cục bộ", "Tạo thư mục hoặc đặt VC_DATA_DIR.", false);
try {
  const connection = db();
  await connection.query("SELECT 1");
  report(true, "PostgreSQL", "");
  try {
    const migrations = (await readdir("migrations")).filter((name) => /^\d+_.+\.sql$/.test(name));
    const { rows } = await connection.query<{ name: string }>("SELECT name FROM product_migration");
    report(migrations.every((name) => rows.some((row) => row.name === name)), "Migration", "Sao lưu rồi chạy npm run db:migrate.");
  } catch {
    report(false, "Migration", "Kiểm tra bảng product_migration và chạy npm run db:migrate sau khi sao lưu.");
  }
  try {
    const { rowCount } = await connection.query("SELECT 1 FROM worker_heartbeat WHERE seen_at > now() - interval '30 seconds' LIMIT 1");
    report(Boolean(rowCount), "Worker heartbeat", "Khởi động worker và kiểm tra log.");
  } catch {
    report(false, "Worker heartbeat", "Kiểm tra migration và log worker.");
  }
} catch {
  report(false, "PostgreSQL", "Kiểm tra DATABASE_URL và tiến trình PostgreSQL.");
} finally {
  if (process.env.DATABASE_URL) await db().end();
}
