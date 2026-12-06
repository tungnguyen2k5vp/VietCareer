CREATE TABLE document_deletion (
  owner_id text NOT NULL REFERENCES "user" ON DELETE CASCADE,
  document_id uuid NOT NULL, delete_claims boolean NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id, document_id)
);

-- Older audit rows do not record the user's claim choice. Replay conservatively.
INSERT INTO document_deletion(owner_id,document_id,delete_claims,deleted_at)
SELECT owner_id,resource_id,true,min(created_at) FROM audit_event
WHERE action='delete_document' AND resource_id IS NOT NULL GROUP BY owner_id,resource_id;
