import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocument } from "../src/lib/document-process";

test("isolated document parser caps input, reports corrupt PDFs and terminates on cancellation", async () => {
  const controller = new AbortController();
  const evidence = "Đã phối hợp với nhóm kỹ thuật.";
  const parsed = await parseDocument(Buffer.from(evidence), "text/plain", controller.signal);
  assert.equal(parsed.text, evidence);
  assert.equal(parsed.claims[0].quote, evidence);
  assert.equal(parsed.claims[0].confirmed, false);
  assert.throws(() => parseDocument(Buffer.alloc(5_000_001), "text/plain", controller.signal), { code: "input_limit" });
  await assert.rejects(parseDocument(Buffer.from("%PDF-1.4\nInvalid body\n%%EOF"), "application/pdf", controller.signal), { code: "bad_pdf" });
  const cancelled = parseDocument(Buffer.from(evidence), "text/plain", controller.signal);
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
});
