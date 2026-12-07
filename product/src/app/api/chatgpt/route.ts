import { z } from "zod";
import { ApiError, authenticated, jsonBody, reply } from "@/lib/http";
import { rateAllowed } from "@/lib/auth-policy";
import { chatgptModels, chatgptStatus, disconnectChatgpt, selectApiProvider, selectChatgpt, startChatgpt } from "@/lib/chatgpt";

export const runtime = "nodejs";
const id = z.uuid();
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("connect"), id: id.optional() }),
  z.strictObject({ action: z.literal("select"), id, model: z.string().min(1).max(200).optional() }),
  z.strictObject({ action: z.literal("disconnect"), id }),
  z.strictObject({ action: z.literal("api") }),
]);
export const GET = (request: Request) => authenticated(request, async user => {
  const selected = new URL(request.url).searchParams.get("models");
  if (selected && !await rateAllowed("chatgpt-models:" + user.id, 60, 15)) throw new ApiError(429, "Đã tải model nhiều lần. Chờ một phút rồi thử lại.");
  return reply(selected ? { models: await chatgptModels(user.id, id.parse(selected)) } : await chatgptStatus(user.id));
});
export const POST = (request: Request) => authenticated(request, async user => {
  const input = action.parse(await jsonBody(request));
  if (!await rateAllowed("chatgpt-actions:" + user.id, 60, 20)) throw new ApiError(429, "Quá nhiều thao tác kết nối. Chờ một phút rồi thử lại.");
  if (input.action === "connect") return reply(await startChatgpt(user.id, input.id));
  if (input.action === "select") return reply(await selectChatgpt(user.id, input.id, input.model));
  if (input.action === "disconnect") return reply(await disconnectChatgpt(user.id, input.id));
  return reply(await selectApiProvider(user.id));
}, true);
