import { z } from "zod";
import { syncCatalog } from "@/lib/catalog";
import { authenticated, jsonBody, reply } from "@/lib/http";

export const runtime = "nodejs";
const input = z.strictObject({ sourceId: z.string().min(1).max(80).optional() });

export const POST = (request: Request) => authenticated(request, async () => {
  const { sourceId } = input.parse(request.body ? await jsonBody(request) : {});
  return reply(await syncCatalog(sourceId));
}, true);
