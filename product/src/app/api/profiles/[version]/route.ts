import { z } from "zod";
import { authenticated, reply } from "@/lib/http";
import { profileVersion } from "@/lib/store";

export const runtime = "nodejs";
const validVersion = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(2_147_483_647));

export const GET = (request: Request, { params }: { params: Promise<{ version: string }> }) => authenticated(request, async (user) => {
  return reply(await profileVersion(user.id, validVersion.parse((await params).version)));
});
