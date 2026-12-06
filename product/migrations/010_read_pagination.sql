CREATE INDEX saved_job_owner_recent ON saved_job (owner_id, updated_at DESC, id DESC);
CREATE INDEX artifact_owner_kind_recent ON artifact (owner_id, kind, created_at DESC, id DESC);
CREATE INDEX artifact_job_recent ON artifact (owner_id, job_id, created_at DESC, id DESC);
CREATE INDEX application_event_job_recent ON application_event (owner_id, job_id, created_at DESC, id DESC);
