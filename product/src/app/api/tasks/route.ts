import { authenticated, reply } from "@/lib/http";
import { id } from "@/lib/inputs";
import { taskStatus } from "@/lib/store";
import { z } from "zod";

export const runtime = "nodejs";
export const GET = (request: Request) => authenticated(request, async (user) => {
  const raw = new URL(request.url).searchParams.get("ids");
  const ids = z.array(id).min(1).max(100).parse(raw?.split(","));
  return reply({ tasks: await taskStatus(user.id, ids) });
});
