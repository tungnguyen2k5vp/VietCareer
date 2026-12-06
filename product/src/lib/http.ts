import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { auth } from "./auth";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function authenticated(request: Request, callback: (user: { id: string; name: string; email: string }) => Promise<Response>, mutate = false) {
  const requestId = randomUUID();
  const start = Date.now();
  const finish = (response: Response, errorCode?: string) => {
    response.headers.set("X-Request-Id", requestId);
    if (mutate || response.status >= 500) {
      console.log(JSON.stringify({ event: "request_finished", requestId, method: request.method,
        status: response.status, durationMs: Date.now() - start, errorCode }));
    }
    return response;
  };
  try {
    if (mutate) {
      const expected = new URL(process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100").origin;
      if (request.headers.get("origin") !== expected) throw new ApiError(403, "Nguồn yêu cầu không hợp lệ.");
    }
    const session = await auth().api.getSession({ headers: request.headers });
    if (!session) throw new ApiError(401, "Bạn cần đăng nhập để tiếp tục.");
    const { id, name, email } = session.user;
    const expectedOwner=request.headers.get("X-Workspace-Owner");
    if(expectedOwner && expectedOwner!==id) throw new ApiError(409,"Tài khoản đã thay đổi ở tab khác. Hãy tải lại dữ liệu trước khi tiếp tục.");
    return finish(await callback({ id, name, email }));
  } catch (error) {
    if (error instanceof ZodError) return finish(reply({ error: "Dữ liệu gửi lên không hợp lệ.", fields: error.issues.map(({ path }) => path.join(".")) }, 400), "invalid_input");
    if (error instanceof ApiError) return finish(reply({ error: error.message }, error.status), `http_${error.status}`);
    return finish(reply({ error: "Không thể hoàn tất yêu cầu. Vui lòng thử lại." }, 500), "unhandled_request");
  }
}

export async function bodyBytes(request: Request, maximum: number) {
  if (Number(request.headers.get("content-length")) > maximum) throw new ApiError(413, "Dữ liệu vượt giới hạn dung lượng.");
  if (!request.body) throw new ApiError(400, "Yêu cầu thiếu nội dung.");
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw new ApiError(413, "Dữ liệu vượt giới hạn dung lượng.");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function jsonBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new ApiError(415, "Yêu cầu phải dùng định dạng JSON.");
  const bytes = await bodyBytes(request, 1024 * 1024);
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw new ApiError(400, "Nội dung JSON không hợp lệ."); }
}
