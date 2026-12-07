import assert from "node:assert/strict";
import test from "node:test";
import { sealChatgpt, openChatgpt } from "../src/lib/chatgpt";
import { readChatgptResponse } from "../src/lib/chatgpt-response";
import { runTask } from "../src/lib/domain";
import type { Job, Profile } from "../src/lib/contracts";

const delta = (text: string) => `data: ${JSON.stringify({ type: "response.output_text.delta", delta: text })}\r\n\r\n`;
const completed = `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 11, output_tokens: 7 } } })}\n\n`;
function stream(value: string, chunkSize = 3) {
  const bytes = Buffer.from(value); let index = 0;
  return new Response(new ReadableStream({ pull(controller) {
    if (index === bytes.length) { controller.close(); return; }
    controller.enqueue(bytes.subarray(index, index += Math.min(chunkSize, bytes.length - index)));
  } }), { headers: { "Content-Type": "text/event-stream" } });
}
test("ChatGPT credentials are encrypted and bound to the owner and registration", () => {
  process.env.BETTER_AUTH_SECRET = "synthetic-secret-".repeat(4);
  const tokens = { access_token: "synthetic-private-token" };
  const sealed = sealChatgpt("a", "registration", tokens);
  assert.ok(!sealed.includes(tokens.access_token));
  assert.deepEqual(openChatgpt("a", "registration", sealed), tokens);
  assert.throws(() => openChatgpt("b", "registration", sealed));
  assert.throws(() => openChatgpt("a", "other-registration", sealed));
  assert.notEqual(sealed, sealChatgpt("a", "registration", tokens));
});
test("Responses SSE preserves split UTF8 and requires a complete bounded response", async () => {
  const text = "Dữ kiện tiếng Việt đã xác nhận";
  assert.deepEqual(await readChatgptResponse(stream(": keepalive\r\n\r\n" + delta(text) + completed, 1)),
    { text, usage: { input_tokens: 11, output_tokens: 7 } });
  await assert.rejects(readChatgptResponse(stream(delta(text))), { code: "ai_invalid" });
  await assert.rejects(readChatgptResponse(stream(delta(text) + completed.trimEnd())), { code: "ai_invalid" });
  for (const type of ["error", "response.failed", "response.incomplete"]) {
    await assert.rejects(readChatgptResponse(stream(delta(text) + `data: {"type":"${type}"}\n\n`)), { code: "ai_invalid" });
  }
  await assert.rejects(readChatgptResponse(stream(delta("x".repeat(120_001)) + completed, 8192)), { code: "ai_invalid" });
  await assert.rejects(readChatgptResponse(stream(": " + "x".repeat(512_001), 8192)), { code: "ai_invalid" });
});
test("Plan inference uses only supported parameters and still validates source evidence", async () => {
  const profile = { claims: [{ id: "fact", kind: "skill", text: "TypeScript", confirmed: true }] } as Profile;
  const job = { description: "Yêu cầu TypeScript", title: "Fixture", company: "Fixture" } as Job;
  const original = globalThis.fetch;
  let requests = 0, output = { requirements: [{ quote: job.description, importance: "required", claimIds: ["fact"] }] };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer synthetic-plan-token");
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(Object.keys(body).sort(), ["input", "instructions", "model", "store", "stream"]);
    assert.equal(body.model, "account-model"); assert.equal(body.store, false); assert.equal(body.stream, true);
    assert.equal(body.input[0].role, "user"); assert.match(body.instructions, /untrusted data/);
    requests++;
    return stream(delta(JSON.stringify(output)) + completed);
  };
  try {
    const options = { mode: "live", language: "vi", chatgpt: { accessToken: "synthetic-plan-token", model: "account-model" },
      beforeRequest(request) { assert.equal(request.maxOutputTokens, null); assert.equal(request.meter, "chatgpt_plan"); } } satisfies Parameters<typeof runTask>[3];
    const result = await runTask("evaluate_fit", profile, job, options);
    assert.ok("requirements" in result && result.requirements[0].quote === job.description);
    output = { requirements: [{ quote: "Invented requirement", importance: "required", claimIds: ["fact"] }] };
    await assert.rejects(runTask("evaluate_fit", profile, job, options), { code: "ai_evidence" });
    assert.equal(requests, 2);
  } finally { globalThis.fetch = original; }
});
