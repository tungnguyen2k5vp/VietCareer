import { authenticated, reply } from "@/lib/http";
import { page, artifactKind } from "@/lib/read-query";
import { listArtifacts } from "@/lib/store";
export const GET = (request: Request) => authenticated(request, async (user) => {
  const query = new URL(request.url).searchParams;
  return reply(await listArtifacts(user.id, page(query), artifactKind(query)));
});
