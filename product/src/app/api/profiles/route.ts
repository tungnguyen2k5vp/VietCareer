import { authenticated, reply } from "@/lib/http";
import { page } from "@/lib/read-query";
import { listProfiles } from "@/lib/store";
export const GET = (request: Request) => authenticated(request, async (user) =>
  reply(await listProfiles(user.id, page(new URL(request.url).searchParams))));
