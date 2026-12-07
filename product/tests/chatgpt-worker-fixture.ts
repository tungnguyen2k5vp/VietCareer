// Loaded only by the isolated ChatGPT integration test; no endpoint override ships to production.
if (process.env.VC_TEST_DATABASE !== "1" || process.env.VC_CHATGPT_WORKER_FIXTURE !== "1" ||
    !/^\/vietcareer_test(?:_[a-z0-9_]+)?$/.test(new URL(process.env.DATABASE_URL!).pathname)) throw new Error("Fixture database required");
const original = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) !== "https://api.openai.com/v1/responses") return original(url, options);
  const body = JSON.parse(String(options?.body));
  if (body.store !== false || body.stream !== true || body.max_output_tokens !== undefined ||
      !new Headers(options?.headers).get("Authorization")?.startsWith("Bearer synthetic-")) throw new Error("Invalid plan fixture request");
  return new Response([
    { type: "response.output_text.delta", delta: JSON.stringify({ requirements: [] }) },
    { type: "response.completed", response: { status: "completed", usage: { input_tokens: 11, output_tokens: 7 } } },
  ].map(event => "data: " + JSON.stringify(event) + "\n\n").join(""), { headers: { "Content-Type": "text/event-stream" } });
};
