import { saveFromCatalog } from "@/lib/catalog";
import { authenticated, reply } from "@/lib/http";

export const runtime = "nodejs";
export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  authenticated(request, async ({ id }) => reply(await saveFromCatalog(id, (await params).id)), true);
