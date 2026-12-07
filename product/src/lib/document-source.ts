import { createHash } from "node:crypto";
import type { Claim } from "./contracts";
import { DomainError } from "./domain-error.ts";

const TEXT_LIMIT = 120_000;

export function sourceCandidates(text: string, offset = 0, sourceId?: string) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new DomainError("input_limit", "Vị trí đọc tài liệu không hợp lệ.");
  const segments = text.split(/\r\n?|\n/u).flatMap((value) => value.match(/[^\r\n]{1,700}/gu) ?? [])
    .map((value) => value.trim()).filter((value) => value.length >= 8);
  const sourceHash = createHash("sha256").update(sourceId ?? "").update("\0").update(text).digest("hex");
  const claims = segments.slice(offset, offset + 100).map((quote, index): Claim => ({
    id: createHash("sha256").update(sourceHash + ":" + (offset + index)).digest("hex"),
    kind: "other", text: quote, source: "document", quote, confirmed: false, ...(sourceId ? { sourceId } : {}),
  }));
  return { claims, totalSegments: segments.length, offset, proposedCount: claims.length, limited: offset + claims.length < segments.length };
}

export async function parseSource(buffer: Buffer, mime: string, sourceId?: string) {
  if (!buffer.length || buffer.length > 5_000_000) throw new DomainError("input_limit", "Tệp phải nhỏ hơn 5 MB và có nội dung.");
  let text = "";
  if (mime === "application/pdf") {
    if (buffer.subarray(0, 5).toString() !== "%PDF-") throw new DomainError("bad_pdf", "Tệp PDF không đọc được.");
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: Uint8Array.from(buffer), stopAtErrors: true, disableFontFace: true, maxImageSize: 1, isOffscreenCanvasSupported: false, verbosity: 0 });
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      void task.destroy().catch(() => undefined);
    }, 12_000);
    try {
      const doc = await task.promise;
      if (doc.numPages > 40) throw new DomainError("input_limit", "PDF vượt quá 40 trang.");
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const reader = page.streamTextContent().getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            for (const item of value.items) {
              if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
              if (text.length > TEXT_LIMIT) throw new DomainError("input_limit", "Văn bản vượt giới hạn xử lý.");
            }
          }
          text += "\n";
        } finally {
          await reader.cancel().catch(() => undefined);
          page.cleanup();
        }
      }
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (expired) throw new DomainError("input_limit", "PDF cần quá nhiều thời gian xử lý.");
      throw new DomainError("bad_pdf", "Không đọc được PDF. Hãy thử tệp khác hoặc dán văn bản.");
    } finally {
      clearTimeout(deadline);
      await task.destroy().catch(() => undefined);
    }
    if (text.trim().length < 16) throw new DomainError("scan_pdf", "PDF không có đủ lớp văn bản. Hãy dán nội dung hoặc tải PDF có thể chọn chữ.");
  } else {
    if (!["text/plain", "text/markdown", "text/x-markdown"].includes(mime)) throw new DomainError("bad_type", "Chỉ hỗ trợ PDF, TXT và Markdown.");
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch { throw new DomainError("bad_text", "Tệp văn bản không phải UTF-8 hợp lệ."); }
    if (text.includes("\0") || text.startsWith("%PDF-")) throw new DomainError("bad_text", "Tệp không phải văn bản thuần.");
  }
  if (!text.trim() || text.length > TEXT_LIMIT) throw new DomainError("input_limit", "Văn bản rỗng hoặc vượt giới hạn xử lý.");
  return { text, ...sourceCandidates(text, 0, sourceId) };
}
