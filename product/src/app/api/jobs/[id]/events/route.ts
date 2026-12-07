import { authenticated, reply } from "@/lib/http";
import { page } from "@/lib/read-query";
import { id } from "@/lib/inputs";
import { listJobEvents } from "@/lib/store";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) =>
  reply(await listJobEvents(user.id, id.parse((await params).id), page(new URL(request.url).searchParams))));
