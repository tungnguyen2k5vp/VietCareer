import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type { CanonicalJd } from "./contracts";

export const AI_PROMPT_VERSION = "vc-2.0";
const version = "posting-guard-text-1";
const rootRequire = createRequire(process.cwd() + "/package.json");
const { guard } = rootRequire("../posting-guard.mjs") as { guard(text: string, mode: "text"): { clean: string } };

export function normalizeJd(raw: string): CanonicalJd {
  // NUL is also used for internal guard placeholders. Discard raw NUL before the guard parks its own values.
  const text = guard(raw.replace(/\0/g, " ").replace(/\r\n?/g, "\n"), "text").clean.normalize("NFC");
  return { version, text, hash: createHash("sha256").update(text).digest("hex") };
}
