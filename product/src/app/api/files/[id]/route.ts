import { authenticated } from "@/lib/http";
import { id } from "@/lib/inputs";
import { downloadPdf } from "@/lib/store";

export const runtime = "nodejs";
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => authenticated(request, async (user) => {
  const pdf = await downloadPdf(user.id, id.parse((await params).id));
  return new Response(new Uint8Array(pdf), { headers: {
    "Cache-Control": "private, no-store", "Content-Type": "application/pdf",
    "Content-Disposition": 'attachment; filename="VietCareer-CV.pdf"', "X-Content-Type-Options": "nosniff",
  } });
});
