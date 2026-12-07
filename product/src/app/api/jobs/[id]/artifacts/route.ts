import { authenticated, reply } from "@/lib/http";
import { page, artifactKind } from "@/lib/read-query";
import { id } from "@/lib/inputs";
import { listJobArtifacts } from "@/lib/store";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) => {
  const query = new URL(request.url).searchParams;
  return reply(await listJobArtifacts(user.id, id.parse((await params).id), page(query), artifactKind(query)));
});
