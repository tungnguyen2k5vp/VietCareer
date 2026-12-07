import assert from "node:assert/strict";
import type { Job, Profile } from "../src/lib/contracts";
import { aiReadiness, runTask } from "../src/lib/domain";

assert.equal(process.env.VC_LIVE_MODEL_TEST, "1", "Enable this single-request smoke explicitly.");
assert.ok(process.env.AI_BASE_URL && process.env.AI_MODEL, "Set the endpoint and model explicitly.");
const ready = await aiReadiness();
assert.ok(ready.ready, "The configured endpoint did not confirm the model.");

const profile: Profile = {
  id: "fixture", version: 1, displayName: "Ứng viên tổng hợp", email: "", phone: "", headline: "", location: "",
  targetRole: "", workPreference: "", salaryExpectation: "", links: "", createdAt: "",
  claims: [{ id: "synthetic-skill", kind: "skill", text: "Tôi từng dùng TypeScript.", source: "user_stated", confirmed: true }],
};
const job: Job = {
  id: "fixture", title: "Vị trí kỹ sư tổng hợp", company: "Doanh nghiệp giả lập", description: "Sử dụng TypeScript.",
  url: "", locationRaw: "", workMode: "", salaryRaw: "", liveness: "unknown", status: "Saved", notes: "", version: 1,
  contentHash: "fixture", createdAt: "", updatedAt: "", artifacts: [], events: [],
};
let requests = 0;
try {
  const result = await runTask("evaluate_fit", profile, job, {
    mode: "live", language: "vi", signal: AbortSignal.timeout(45_000),
    beforeRequest: ({ inputBytes, maxOutputTokens }) => {
      assert.ok(++requests === 1 && inputBytes <= 8192 && maxOutputTokens !== null && maxOutputTokens <= 4096);
    },
  });
  assert.ok("requirements" in result);
  assert.equal(requests, 1);
} catch {
  console.error("Synthetic provider smoke failed. Model output is withheld.");
  process.exit(1);
}
console.log("Synthetic provider smoke passed", { provider: ready.provider, model: ready.model, requests });
