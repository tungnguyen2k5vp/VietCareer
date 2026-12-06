import { authenticated, reply } from "@/lib/http";
import { id } from "@/lib/inputs";
import { sourceProposals } from "@/lib/store";

export const runtime = "nodejs";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) =>
  reply(await sourceProposals(user.id, id.parse((await params).id))));
