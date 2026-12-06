import { authenticated, jsonBody, reply } from "@/lib/http";
import { mutation } from "@/lib/inputs";
import { mutate } from "@/lib/store";

export const runtime = "nodejs";
export const POST = (request: Request) => authenticated(request, async (user) => {
  const input = mutation.parse(await jsonBody(request));
  return reply(await mutate(user.id, input));
}, true);
