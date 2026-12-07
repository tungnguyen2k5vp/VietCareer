import { authenticated, reply } from "@/lib/http";
import { id } from "@/lib/inputs";
import { sourceProposals } from "@/lib/store";
import { z } from "zod";

export const runtime = "nodejs";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) =>
  reply(await sourceProposals(user.id, id.parse((await params).id),
    z.coerce.number().int().min(0).max(120_000).parse(new URL(request.url).searchParams.get("offset") ?? 0))));
