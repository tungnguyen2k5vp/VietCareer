ALTER TABLE "user" ADD COLUMN "demoExpiresAt" timestamptz;
CREATE INDEX user_demo_expiry ON "user" ("demoExpiresAt") WHERE "demoExpiresAt" IS NOT NULL;
CREATE TABLE signup_invite (code_hash text PRIMARY KEY, expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE beta_rate (scope text NOT NULL, bucket bigint NOT NULL, hits integer NOT NULL, PRIMARY KEY(scope,bucket));
