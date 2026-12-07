ALTER TABLE task_run ADD COLUMN execution_deadline timestamptz, ADD COLUMN error_code text;
-- Existing workers did not set an execution deadline. Let their leases expire before reclaiming.
UPDATE task_run SET execution_deadline=deadline WHERE status='running';

CREATE TABLE saved_job_deletion (
  owner_id text NOT NULL, job_id uuid NOT NULL, deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, job_id)
);

-- Reservations deliberately contain no owner or task identity, so budget accounting survives deletions.
CREATE TABLE provider_budget (
  day date PRIMARY KEY, requests int NOT NULL, tokens bigint NOT NULL
);
CREATE TABLE provider_slot (
  token uuid PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE TABLE execution_slot (
  token uuid PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE TABLE worker_heartbeat (
  worker_id uuid PRIMARY KEY, seen_at timestamptz NOT NULL
);
