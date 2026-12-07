import { createServer } from "node:http";
import { json } from "node:stream/consumers";

createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.method === "GET" && req.url === "/v1/models") {
    res.end(JSON.stringify({ data: [{ id: "fixture" }] }));
    return;
  }
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
    res.writeHead(404).end("{}");
    return;
  }
  try {
    const { model, max_tokens, messages } = await json(req);
    if (model !== "fixture" || !Number.isInteger(max_tokens) || max_tokens > 4096 || max_tokens < 1) throw new Error();
    const [instruction, input] = messages.map(({ content }) => content);
    const { description, claims } = JSON.parse(input);
    const result = instruction.includes("requirements:")
      ? { requirements: [{ quote: description.split("\n")[0], importance: "required", claimIds: claims.slice(0, 1).map(({ id }) => id) }] }
      : { claimIds: claims.slice(0, 4).map(({ id }) => id) };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }],
      usage: { prompt_tokens: 64, completion_tokens: 16 } }));
  } catch {
    res.writeHead(400).end("{}");
  }
}).listen(3111, "127.0.0.1");
