import { authenticated, reply } from "@/lib/http";
import { id } from "@/lib/inputs";
import { retryDocument } from "@/lib/store";

export const runtime = "nodejs";
export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) =>
  reply(await retryDocument(user.id, id.parse((await params).id))), true);
