CREATE TABLE demo_daily_usage (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  day date NOT NULL,
  attempts integer NOT NULL CHECK (attempts >= 1),
  PRIMARY KEY (owner_id,day)
);
INSERT INTO demo_daily_usage(owner_id,day,attempts)
SELECT t.owner_id,(now() AT TIME ZONE 'UTC')::date,count(*)::integer
FROM task_run t JOIN workspace_settings w ON w.owner_id=t.owner_id
WHERE w.mode='demo' AND t.input->>'mode'='demo' AND NOT (t.input ? 'edit')
  AND t.created_at>=date_trunc('day',now(),'UTC')
GROUP BY t.owner_id;
