import { auth } from "@/lib/auth";
import { completeChatgpt } from "@/lib/chatgpt";
import { ApiError } from "@/lib/http";

export const runtime = "nodejs";
export async function GET(request: Request) {
  let result = "failed";
  try {
    const session = await auth().api.getSession({ headers: request.headers });
    if (!session) result = "session";
    else {
      if (request.url.length > 16_000) throw new Error("callback_size");
      await completeChatgpt(session.user.id, new URL(request.url).searchParams);
      result = "connected";
    }
  } catch (error) {
    result = error instanceof ApiError && error.status === 403 ? "permission"
      : error instanceof ApiError && error.status === 409 ? "expired" : "failed";
  }
  return new Response(null, { status: 303, headers: {
    Location: new URL("/?view=settings&chatgpt=" + result, process.env.BETTER_AUTH_URL).href,
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
  } });
}
