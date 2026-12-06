CREATE TABLE catalog_source_run (
  source_id text PRIMARY KEY,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  last_success_at timestamptz,
  report jsonb
);

CREATE TABLE catalog_job (
  source_id text NOT NULL REFERENCES catalog_source_run ON DELETE CASCADE,
  source_job_id text NOT NULL,
  listing jsonb NOT NULL,
  search_text text NOT NULL,
  published_at timestamptz,
  fetched_at timestamptz NOT NULL,
  PRIMARY KEY (source_id, source_job_id)
);

CREATE INDEX catalog_job_newest ON catalog_job ((coalesce(published_at, fetched_at)) DESC, source_id, source_job_id);
