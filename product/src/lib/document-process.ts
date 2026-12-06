import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { DomainError } from "./domain";

const errors: Record<string, string> = {
  bad_pdf: "Không đọc được PDF. Hãy thử tệp khác hoặc dán văn bản.",
  scan_pdf: "PDF không có đủ lớp văn bản. Hãy dán nội dung hoặc tải PDF có thể chọn chữ.",
  bad_type: "Chỉ hỗ trợ PDF, TXT và Markdown.",
  bad_text: "Tệp văn bản không phải UTF-8 hợp lệ.",
  input_limit: "Tài liệu vượt giới hạn nội dung hoặc số trang.",
};
const result = z.union([
  z.object({ error: z.string().max(64) }),
  z.object({ parsed: z.object({ text: z.string().min(1).max(120_000), claims: z.array(z.object({
    id: z.uuid(), kind: z.literal("other"), source: z.literal("document"), text: z.string().min(1).max(1500),
    quote: z.string().min(1).max(1500), confirmed: z.literal(false),
  })).max(100) }) }),
]);

export function parseDocument(bytes: Buffer, mime: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (bytes.length > 5_000_000) throw new DomainError("input_limit", errors.input_limit);
  return new Promise<Extract<z.infer<typeof result>, { parsed: unknown }>["parsed"]>((resolve, reject) => {
    const child = fork(fileURLToPath(new URL("../../scripts/parse-document.mjs", import.meta.url)), [], {
      execArgv: ["--max-old-space-size=192", "--experimental-transform-types"],
      // The parser has no provider or database credentials. SystemRoot is needed by Node on Windows.
      env: { NODE_ENV: "production", SystemRoot: process.env.SystemRoot, CAREER_OPS_NO_DNS_CACHE: "1" },
      silent: true, windowsHide: true, serialization: "advanced",
    });
    child.stdout?.resume();
    child.stderr?.resume();
    let settled = false;
    const finish = (error?: unknown, parsed?: Extract<z.infer<typeof result>, { parsed: unknown }>["parsed"]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      child.kill("SIGKILL");
      if (parsed) resolve(parsed);
      else reject(error ?? new DomainError("bad_document", "Không đọc được tài liệu. Hãy thử tệp khác hoặc dán văn bản."));
    };
    const abort = () => finish(signal.reason);
    const timer = setTimeout(() => finish(new DomainError("parse_timeout", "Tài liệu mất quá nhiều thời gian để đọc.")), 15_000);
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", () => finish());
    child.once("exit", () => finish());
    child.once("message", (message) => {
      const checked = result.safeParse(message);
      if (!checked.success) return finish();
      if ("error" in checked.data) {
        const code = checked.data.error;
        return finish(Object.hasOwn(errors, code) ? new DomainError(code, errors[code]) : undefined);
      }
      const { parsed } = checked.data;
      if (parsed.claims.some((claim) => claim.text !== claim.quote || !parsed.text.includes(claim.quote))) return finish();
      finish(undefined, parsed);
    });
    child.send({ bytes, mime }, (error) => { if (error) finish(); });
  });
}
