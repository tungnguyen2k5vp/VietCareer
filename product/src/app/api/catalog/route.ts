import { listCatalog } from "@/lib/catalog";
import { authenticated, reply } from "@/lib/http";

export const runtime = "nodejs";
export const GET = (request: Request) => authenticated(request, async () =>
  reply(await listCatalog(new URL(request.url).searchParams)));
