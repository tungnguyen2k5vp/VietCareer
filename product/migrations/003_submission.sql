ALTER TABLE saved_job ADD COLUMN submitted_at timestamptz;

UPDATE saved_job j SET submitted_at=e.first_submission
FROM (SELECT owner_id,job_id,min(submitted_at) AS first_submission FROM application_event
  WHERE submitted_at IS NOT NULL GROUP BY owner_id,job_id) e
WHERE e.owner_id=j.owner_id AND e.job_id=j.id;
