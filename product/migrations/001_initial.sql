CREATE TABLE "user" (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false, image text,
  "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE TABLE session (
  id text PRIMARY KEY, token text NOT NULL UNIQUE, "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL,
  "ipAddress" text, "userAgent" text, "userId" text NOT NULL REFERENCES "user" ON DELETE CASCADE
);
CREATE INDEX session_user_id_idx ON session("userId");
CREATE TABLE account (
  id text PRIMARY KEY, "accountId" text NOT NULL, "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  "accessToken" text, "refreshToken" text, "idToken" text, "scope" text, password text,
  "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz,
  "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL,
  UNIQUE("providerId", "accountId")
);
CREATE INDEX account_user ON account("userId");
CREATE TABLE verification (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL,
  "expiresAt" timestamptz NOT NULL, "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE INDEX verification_identifier ON verification(identifier);

CREATE TABLE workspace_settings (
  owner_id text PRIMARY KEY REFERENCES "user" ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live','demo')),
  profile_sequence integer NOT NULL DEFAULT 0
);
CREATE TABLE profile_version (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  version integer NOT NULL, id uuid NOT NULL UNIQUE, data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id, version)
);
CREATE TABLE source_document (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  id uuid NOT NULL, name text NOT NULL, content_type text NOT NULL,
  content bytea NOT NULL, extracted_text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, id)
);
CREATE TABLE saved_job (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  id uuid NOT NULL, mode text NOT NULL CHECK (mode IN ('live','demo')),
  snapshot jsonb NOT NULL, canonical_url text, content_hash text NOT NULL,
  status text NOT NULL DEFAULT 'Saved' CHECK (status IN ('Saved','Preparing','Applied','Screening','Interview','Offer','Rejected','Withdrawn','Archived')),
  notes text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, id)
);
CREATE UNIQUE INDEX job_url ON saved_job(owner_id, canonical_url) WHERE canonical_url IS NOT NULL;
CREATE INDEX job_hash ON saved_job (owner_id, content_hash);
CREATE TABLE application_event (
  owner_id text NOT NULL, id uuid NOT NULL, job_id uuid NOT NULL,
  old_status text, new_status text NOT NULL, note text NOT NULL,
  submitted_at timestamptz, artifact_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, id), FOREIGN KEY(owner_id, job_id) REFERENCES saved_job ON DELETE CASCADE
);
CREATE INDEX event_job ON application_event(owner_id, job_id, created_at);
CREATE TABLE task_run (
  owner_id text NOT NULL, id uuid NOT NULL, job_id uuid NOT NULL,
  profile_version integer NOT NULL, kind text NOT NULL CHECK (kind IN ('evaluate_fit','tailor_resume','prepare_interview')),
  idempotency_key text NOT NULL, input jsonb NOT NULL, input_hash text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','cancelled')),
  attempt integer NOT NULL DEFAULT 0, lease_token uuid, lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(), deadline timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  result_id uuid, error text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, id), UNIQUE(owner_id, idempotency_key),
  FOREIGN KEY(owner_id, job_id) REFERENCES saved_job ON DELETE CASCADE,
  FOREIGN KEY(owner_id, profile_version) REFERENCES profile_version ON DELETE CASCADE
);
CREATE INDEX task_queue ON task_run(available_at, created_at) WHERE status IN ('queued','running');
CREATE TABLE artifact (
  owner_id text NOT NULL, id uuid NOT NULL, job_id uuid NOT NULL, task_id uuid NOT NULL,
  profile_version integer NOT NULL, kind text NOT NULL CHECK (kind IN ('evaluation','resume','interview')),
  mode text NOT NULL CHECK (mode IN ('live','demo')), data jsonb NOT NULL, pdf bytea,
  export_confirmed boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, id), UNIQUE(owner_id, task_id),
  FOREIGN KEY(owner_id, task_id) REFERENCES task_run ON DELETE CASCADE,
  FOREIGN KEY(owner_id, job_id) REFERENCES saved_job ON DELETE CASCADE,
  FOREIGN KEY(owner_id, profile_version) REFERENCES profile_version ON DELETE CASCADE,
  CHECK ((kind = 'resume') = (pdf IS NOT NULL))
);
CREATE INDEX artifact_job ON artifact(owner_id, job_id, created_at);
CREATE TABLE usage_ledger (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  task_id uuid NOT NULL, attempt integer NOT NULL, provider text NOT NULL, model text NOT NULL,
  input_hash text NOT NULL, prompt_version text, input_tokens integer, output_tokens integer,
  latency_ms integer, outcome text NOT NULL DEFAULT 'started', created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, task_id, attempt)
);
CREATE INDEX usage_owner_day ON usage_ledger(owner_id, created_at);
CREATE TABLE daily_usage (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  day date NOT NULL, attempts integer NOT NULL CHECK (attempts >= 1),
  PRIMARY KEY(owner_id, day)
);
CREATE TABLE audit_event (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), action text NOT NULL, resource_id uuid
);
CREATE TABLE account_deletion (
  owner_id text PRIMARY KEY, deleted_at timestamptz NOT NULL DEFAULT now()
);
