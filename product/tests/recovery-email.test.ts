import assert from "node:assert/strict";
import { test } from "node:test";
import { recoveryConfigured, sendRecovery } from "../src/lib/auth-policy";

test("Recovery uses the fixed Resend endpoint and keeps delivery failures private", async (t) => {
  const errorLog = t.mock.method(console, "error", () => {});
  let requests = 0;
  let result = 202;
  let shouldThrow = false;
  let response: Response | undefined;
  const input = { user: { email: "applicant@example.invalid" }, url: "https://app.example.invalid/api/auth/reset-password/synthetic" };
  const requestsSeen: { endpoint: string; options?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options?: RequestInit) => {
    requests++;
    requestsSeen.push({ endpoint: url, options });
    if (shouldThrow) throw new Error("synthetic provider outage");
    return response = new Response("synthetic provider output", { status: result });
  });
  const variables = ["VC_TEST_DATABASE", "RESEND_API_KEY", "RECOVERY_EMAIL_FROM"] as const;
  const original = Object.fromEntries(variables.map((key) => [key, process.env[key]]));
  try {
    for (const key of variables) delete process.env[key];
    assert.equal(recoveryConfigured(), false);
    await sendRecovery(input);
    assert.equal(requests, 0);
    process.env.RESEND_API_KEY = "re_fixture";
    process.env.RECOVERY_EMAIL_FROM = "VietCareer <recovery@example.invalid>";
    assert.equal(recoveryConfigured(), false);
    process.env.RECOVERY_EMAIL_FROM = "recovery@example.invalid";
    assert.equal(recoveryConfigured(), true);
    await sendRecovery(input);
    assert.equal(requests, 1);
    const [{ endpoint, options }] = requestsSeen;
    assert.equal(endpoint, "https://api.resend.com/emails");
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    assert.ok(options?.signal instanceof AbortSignal);
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer re_fixture");
    const message = JSON.parse(String(options.body));
    assert.equal(message.from, "recovery@example.invalid");
    assert.deepEqual(message.to, [input.user.email]);
    assert.equal(message.subject, "Đặt lại mật khẩu VietCareer");
    assert.ok(message.text.includes(input.url));
    assert.equal(message.html, undefined);
    assert.equal(response?.bodyUsed, true);
    result = 502;
    await sendRecovery(input);
    shouldThrow = true;
    await sendRecovery(input);
    assert.equal(requests, 3);
    assert.deepEqual(errorLog.mock.calls.map(({ arguments: args }) => args), [
      ["Recovery email delivery failed."], ["Recovery email delivery failed."],
    ]);
  } finally {
    for (const key of variables) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
