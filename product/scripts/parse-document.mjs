import { DomainError } from "../src/lib/domain-error.ts";
import { parseSource } from "../src/lib/document-source.ts";

process.once("message", async (message) => {
  if (!process.send) return;
  if (!Buffer.isBuffer(message.bytes) || message.bytes.length > 5_000_000 || typeof message.mime !== "string" ||
    (message.sourceId !== undefined && typeof message.sourceId !== "string")) {
    process.send({ error: "input_limit" });
    return;
  }
  try {
    process.send({ parsed: await parseSource(message.bytes, message.mime, message.sourceId) });
  } catch (error) {
    process.send({ error: error instanceof DomainError ? error.code : "unknown" });
  }
});
