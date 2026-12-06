import { db } from "@/lib/db";
import { reply } from "@/lib/http";
import { taskPolicy } from "@/lib/task-policy";

export const runtime = "nodejs";
export const GET = async () => {
  try {
    taskPolicy();
    const { rowCount } = await db().query("SELECT 1 FROM worker_heartbeat WHERE seen_at>now()-interval '30 seconds' LIMIT 1");
    if (rowCount) return reply({ status: "ready" });
  } catch {}
  return reply({ status: "unavailable" }, 503);
};
