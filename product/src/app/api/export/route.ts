import { authenticated } from "@/lib/http";
import { exportData } from "@/lib/store";

export const runtime = "nodejs";
export const GET = (request: Request) => authenticated(request, async (user) => Response.json(await exportData(user), { headers: {
  "Cache-Control": "private, no-store", "Content-Disposition": 'attachment; filename="VietCareer-export.json"',
  "X-Content-Type-Options": "nosniff",
} }));
