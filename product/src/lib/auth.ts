import { betterAuth } from "better-auth";
import { db } from "./db";

let instance: ReturnType<typeof createAuth> | undefined;

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be at least 32 characters");
  return betterAuth({
    database: db(),
    secret,
    baseURL: process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3100",
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    logger: { disabled: true },
  });
}

export function auth() {
  return instance ??= createAuth();
}
