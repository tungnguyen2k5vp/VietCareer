import { z } from "zod";

export const page = (query: URLSearchParams) => z.coerce.number().int().min(1).max(100_000).parse(query.get("page") ?? 1);
export const artifactKind = (query: URLSearchParams) =>
  z.enum(["evaluation", "resume", "interview"]).optional().parse(query.get("kind") ?? undefined);
