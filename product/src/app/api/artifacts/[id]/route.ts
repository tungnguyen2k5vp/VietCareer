import { authenticated, reply } from "@/lib/http";
import { id } from "@/lib/inputs";
import { artifactDetail } from "@/lib/store";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) =>
  reply(await artifactDetail(user.id, id.parse((await params).id))));
