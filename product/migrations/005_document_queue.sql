ALTER TABLE source_document ADD COLUMN proposed_claims jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE task_run ALTER COLUMN job_id DROP NOT NULL, ALTER COLUMN profile_version DROP NOT NULL;
ALTER TABLE task_run ADD COLUMN document_id uuid;
ALTER TABLE task_run DROP CONSTRAINT task_run_kind_check;
ALTER TABLE task_run ADD CHECK (
  (kind = 'extract_profile' AND document_id IS NOT NULL AND job_id IS NULL AND profile_version IS NULL)
  OR (kind IN ('evaluate_fit','tailor_resume','prepare_interview') AND document_id IS NULL AND job_id IS NOT NULL AND profile_version IS NOT NULL)
);
ALTER TABLE task_run ADD FOREIGN KEY(owner_id, document_id) REFERENCES source_document ON DELETE CASCADE;
ALTER TABLE task_run ADD UNIQUE(owner_id, document_id);
