import { authenticated } from "@/lib/http";
import { id } from "@/lib/inputs";
import { downloadSource } from "@/lib/store";

export const runtime = "nodejs";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) => {
  const doc = await downloadSource(user.id, id.parse((await params).id));
  const filename = encodeURIComponent(doc.name.toWellFormed()).replaceAll(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
  return new Response(new Uint8Array(doc.content), { headers: {
    "Cache-Control": "private, no-store", "Content-Type": doc.content_type,
    "Content-Disposition": `attachment; filename="source"; filename*=UTF-8''${filename}`, "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  } });
});
