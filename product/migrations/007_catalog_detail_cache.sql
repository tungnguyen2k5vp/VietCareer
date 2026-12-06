ALTER TABLE catalog_job
  ADD COLUMN detail jsonb,
  ADD COLUMN detail_attempted_at timestamptz,
  ADD COLUMN detail_fetched_at timestamptz;

CREATE TABLE catalog_detail_limit (
  owner_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 30)
);
