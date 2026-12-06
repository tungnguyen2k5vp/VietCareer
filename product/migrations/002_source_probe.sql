CREATE TABLE source_probe (
  source_id text PRIMARY KEY, checked_at timestamptz NOT NULL DEFAULT now(), result jsonb
);

ALTER TABLE application_event ADD CONSTRAINT event_artifact_owner
  FOREIGN KEY(owner_id, artifact_id) REFERENCES artifact(owner_id, id) ON DELETE SET NULL (artifact_id);
