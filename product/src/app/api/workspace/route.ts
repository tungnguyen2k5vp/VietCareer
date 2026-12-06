import { authenticated, reply } from "@/lib/http";
import { workspace } from "@/lib/store";

export const runtime = "nodejs";
export const GET = (request: Request) => authenticated(request, async (user) => reply(await workspace(user)));
