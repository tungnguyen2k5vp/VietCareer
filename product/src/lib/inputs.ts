import { createHash } from "node:crypto";
import { z } from "zod";
import { salaryPeriods, statuses, workModes } from "./contracts";

const text = (max: number) => z.string().trim().max(max);
export const id = z.uuid();
const short = text(200);
const claim = z.object({
  id: text(100).min(1), kind: text(64).min(1), text: text(2000).min(1),
  source: z.enum(["user_stated", "document"]), sourceId: id.optional(),
  quote: text(1500).optional(), confirmed: z.boolean(),
});

const preferenceList = <T extends z.ZodType>(value: T) => z.strictObject({
  values: z.array(value).min(1).max(10), required: z.boolean(),
});
export const candidatePreferencesInput = z.strictObject({
  roles: preferenceList(short.min(1)).optional(),
  locations: preferenceList(short.min(1)).optional(),
  workModes: preferenceList(z.enum(workModes)).optional(),
  relocation: z.strictObject({ willing: z.boolean(), required: z.boolean() }).optional(),
  salary: z.strictObject({
    minimum: z.number().positive().max(Number.MAX_SAFE_INTEGER), currency: short.toUpperCase().regex(/^[A-Z]{3}$/),
    period: z.enum(salaryPeriods), basis: z.enum(["gross", "net", "unknown"]), required: z.boolean(),
  }).optional(),
});

export const profileInput = z.object({
  version: z.number().int().nonnegative().optional(),
  displayName: short.min(1), email: z.union([z.email().max(254), z.literal("")]), phone: text(64),
  location: short, headline: text(250), targetRole: short, workPreference: short, salaryExpectation: short,
  links: text(2000), candidatePreferences: candidatePreferencesInput.optional(), claims: z.array(claim).max(100).refine((claims) => new Set(claims.map(({ id }) => id)).size === claims.length),
});

const jobInput = z.object({
  title: short.min(1), company: short.min(1), description: text(50_000).min(1),
  url: text(2048).default("").refine((value) => value === "" || canonicalUrl(value) !== null),
  locationRaw: short.default(""), workMode: short.default(""), salaryRaw: text(300).default(""),
  relocationRequired: z.boolean().optional(),
});

export const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save_profile"), profile: profileInput }),
  jobInput.extend({ action: z.literal("save_job") }),
  z.object({ action: z.literal("update_job"), id, version: z.number().int().positive(), status: z.enum(statuses), notes: text(8_000).default(""), confirmedApplied: z.boolean().default(false), artifactId: id.optional() }),
  z.object({ action: z.literal("enqueue"), kind: z.enum(["evaluate_fit", "tailor_resume", "prepare_interview"]), jobId: id, profileVersion: z.number().int().positive(), language: z.enum(["vi", "en"]).default("vi"), idempotencyKey: text(128).min(1) }),
  z.object({ action: z.literal("cancel_task"), id }),
  z.object({ action: z.literal("delete_job"), id }),
  z.object({ action: z.literal("delete_document"), id, deleteClaims: z.boolean() }),
  z.object({ action: z.literal("delete_account"), confirmed: z.literal(true) }),
  z.object({ action: z.literal("export_resume"), artifactId: id, confirmed: z.literal(true) }),
  z.object({ action: z.literal("save_resume"), artifactId: id, bullets: z.array(z.object({ text: text(2000).min(1), claimIds: z.array(text(100).min(1)).length(1) })).min(1).max(20), idempotencyKey: text(128).min(1).optional() }),
  z.object({ action: z.literal("save_interview_notes"), artifactId: id, notes: text(8000) }),
  z.object({ action: z.literal("probe_source"), sourceId: z.enum(["careerviet", "greenhouse-stripe"]).default("careerviet"), jobId: z.string().regex(/^\d{5,12}$/).optional() }),
]);

export type Mutation = z.infer<typeof mutation>;
export type ProfileInput = z.infer<typeof profileInput>;
export type JobInput = z.infer<typeof jobInput>;

export function canonicalUrl(input: string) {
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.toString();
  } catch { return null; }
}

export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)).digest("hex");

export const jobHash = (job: JobInput) => hash([...([job.title, job.company, job.description, job.locationRaw, job.workMode, job.salaryRaw]
  .map((value) => value.normalize("NFC").replace(/\s+/gu, " ").trim())), ...(job.relocationRequired === undefined ? [] : [job.relocationRequired])]);
