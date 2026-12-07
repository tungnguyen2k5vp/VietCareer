import { authenticated, reply } from "@/lib/http";
import { page } from "@/lib/read-query";
import { statuses } from "@/lib/contracts";
import { listJobs } from "@/lib/store";
import { z } from "zod";
export const GET = (request: Request) => authenticated(request, async (user) => {
  const query = new URL(request.url).searchParams;
  return reply(await listJobs(user.id, page(query), z.string().trim().max(100).parse(query.get("q") ?? ""),
    z.enum(statuses).optional().parse(query.get("status") || undefined)));
});
