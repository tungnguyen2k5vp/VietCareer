import { DomainError, parseSource } from "../src/lib/domain.ts";

process.once("message", async (message) => {
  if (!process.send) return;
  if (!Buffer.isBuffer(message.bytes) || message.bytes.length > 5_000_000 || typeof message.mime !== "string") {
    process.send({ error: "input_limit" });
    return;
  }
  try {
    process.send({ parsed: await parseSource(message.bytes, message.mime) });
  } catch (error) {
    process.send({ error: error instanceof DomainError ? error.code : "unknown" });
  }
});
