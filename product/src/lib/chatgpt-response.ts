import { z } from "zod";
import { DomainError } from "./domain-error";

const invalid = () => new DomainError("ai_invalid", "ChatGPT chưa trả kết quả hoàn chỉnh hoặc vượt giới hạn phản hồi. Hãy thử lại.");
const usageSchema = z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() });

export async function readChatgptResponse(response: Response): Promise<{ text: string; usage: z.infer<typeof usageSchema> | null }> {
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) throw invalid();
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", data: string[] = [], text = "", size = 0, completed = false;
  let usage: z.infer<typeof usageSchema> | null = null;
  function dispatch() {
    if (!data.length) return;
    const raw = data.join("\n"); data = [];
    if (raw === "[DONE]") { if (!completed) throw invalid(); return; }
    const event = JSON.parse(raw);
    if (["error", "response.failed", "response.incomplete"].includes(event.type)) throw invalid();
    if (event.type === "response.output_text.delta") {
      if (completed || typeof event.delta !== "string") throw invalid();
      text += event.delta;
      if (Buffer.byteLength(text) > 120_000) throw invalid();
    } else if (event.type === "response.completed") {
      if (completed || event.response?.status !== "completed") throw invalid();
      completed = true;
      const parsed = usageSchema.safeParse(event.response.usage);
      usage = parsed.success ? parsed.data : null;
    }
  }
  function lines() {
    for (;;) {
      const end = buffer.search(/[\r\n]/);
      if (end < 0 || (buffer[end] === "\r" && end === buffer.length - 1)) return;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + (buffer.slice(end, end + 2) === "\r\n" ? 2 : 1));
      if (!line) dispatch();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > 512_000) throw invalid();
      buffer += decoder.decode(value, { stream: true }); lines();
    }
    buffer += decoder.decode(); lines();
    // SSE dispatch requires an empty line; a truncated final event never counts as success.
    if (!completed || !text || data.length || buffer.trim()) throw invalid();
    return { text, usage };
  } finally {
    await reader.cancel().catch(() => undefined); reader.releaseLock();
  }
}
