import { catalogDetail } from "@/lib/catalog";
import { authenticated, reply } from "@/lib/http";

export const runtime = "nodejs";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  authenticated(request, async (user) => reply(await catalogDetail(user.id, (await params).id)));
