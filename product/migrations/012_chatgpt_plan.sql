CREATE TABLE chatgpt_host (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  host_id text NOT NULL
);
CREATE TABLE chatgpt_connection (
  owner_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  client_id text,
  subject text,
  email text NOT NULL DEFAULT '',
  tokens text,
  scopes text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz,
  model text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,id),
  UNIQUE(owner_id,client_id)
);
CREATE UNIQUE INDEX chatgpt_active_owner ON chatgpt_connection(owner_id) WHERE active;
CREATE TABLE chatgpt_authorization (
  owner_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  state_hash text NOT NULL UNIQUE,
  connection_id uuid NOT NULL,
  secret text NOT NULL,
  consumed boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY(owner_id,connection_id) REFERENCES chatgpt_connection(owner_id,id) ON DELETE CASCADE
);
-- Tokens here reserve API-key usage only. Plan usage is metered separately by ChatGPT.
ALTER TABLE provider_budget ADD COLUMN plan_requests integer NOT NULL DEFAULT 0;
