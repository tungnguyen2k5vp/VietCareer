import { basename } from "node:path";
import { ApiError, authenticated, bodyBytes, reply } from "@/lib/http";
import { queueDocument } from "@/lib/store";

export const runtime = "nodejs";
const maxBytes = 5_000_000;
const formats = new Map([
  [".pdf", "application/pdf"], [".txt", "text/plain"], [".md", "text/markdown"], [".markdown", "text/markdown"],
]);

export const POST = (request: Request) => authenticated(request, async (user) => {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data;")) throw new ApiError(415, "Hãy chọn một tệp PDF, TXT hoặc Markdown.");
  const bytes = await bodyBytes(request, maxBytes + 64 * 1024);
  let form: FormData;
  try { form = await new Response(new Uint8Array(bytes), { headers: { "Content-Type": contentType } }).formData(); }
  catch { throw new ApiError(400, "Không thể đọc tệp tải lên."); }
  const file = form.get("file");
  if (!(file instanceof File) || [...form].length !== 1 || file.size === 0) throw new ApiError(400, "Hãy chọn một tệp có nội dung.");
  if (file.size > maxBytes) throw new ApiError(413, "Tệp vượt giới hạn 5 MB.");
  const name = basename(file.name.replaceAll("\\", "/")).replaceAll(/[\u0000-\u001f\u007f]/g, "").slice(0, 180);
  const mime = formats.get(name.match(/\.[^.]+$/)?.[0].toLowerCase() ?? "");
  if (!mime || ![mime, "", "application/octet-stream", ...(mime === "text/markdown" ? ["text/plain"] : [])].includes(file.type)) {
    throw new ApiError(415, "Định dạng hỗ trợ gồm PDF có lớp chữ, TXT và Markdown.");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (mime === "application/pdf" && !buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new ApiError(422, "Tệp PDF bị hỏng hoặc sai định dạng.");
  if (mime !== "application/pdf" && buffer.includes(0)) throw new ApiError(422, "Tệp văn bản cần dùng mã hóa UTF-8.");
  return reply(await queueDocument(user.id, name, mime, buffer), 201);
}, true);
