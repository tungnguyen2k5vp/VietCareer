import { z } from "zod";
import { transaction } from "./db";
import { deleteDocument, deleteJob, lockOwner } from "./store";

const ownerId = z.string().min(1).max(256);
const deletedAt = z.iso.datetime({ offset: true });
const legacyJournal = z.object({
  version: z.literal(1),
  accounts: z.array(z.object({ ownerId, deletedAt })),
  documents: z.array(z.object({ ownerId, documentId: z.uuid(), deletedAt, deleteClaims: z.boolean() })),
});
const jobJournal = legacyJournal.extend({
  version: z.literal(2),
  jobs: z.array(z.object({ ownerId, jobId: z.uuid(), deletedAt })),
});
export const deletionJournal = z.discriminatedUnion("version", [legacyJournal, jobJournal])
  .transform((journal) => journal.version === 2 ? journal : { ...journal, version: 2 as const, jobs: [] });
export type DeletionJournal = z.infer<typeof deletionJournal>;

export function exportDeletions(): Promise<DeletionJournal> {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: accounts } = await client.query(`SELECT owner_id AS "ownerId", deleted_at AS "deletedAt"
      FROM account_deletion ORDER BY deleted_at,owner_id`);
    const { rows: documents } = await client.query(`SELECT owner_id AS "ownerId", document_id AS "documentId", delete_claims AS "deleteClaims",
      deleted_at AS "deletedAt" FROM document_deletion ORDER BY deleted_at,owner_id,document_id`);
    const { rows: jobs } = await client.query(`SELECT owner_id AS "ownerId", job_id AS "jobId", deleted_at AS "deletedAt"
      FROM saved_job_deletion ORDER BY deleted_at,owner_id,job_id`);
    return deletionJournal.parse(JSON.parse(JSON.stringify({ version: 2, accounts, documents, jobs })));
  });
}

export function replayDeletions(journal: DeletionJournal) {
  return transaction(async (client) => {
    for (const account of journal.accounts) {
      const { rowCount } = await client.query('SELECT 1 FROM "user" WHERE id=$1', [account.ownerId]);
      if (rowCount) await lockOwner(client, account.ownerId);
      await client.query(`INSERT INTO account_deletion(owner_id,deleted_at) VALUES($1,$2) ON CONFLICT(owner_id)
        DO UPDATE SET deleted_at=least(account_deletion.deleted_at,excluded.deleted_at)`, [account.ownerId, account.deletedAt]);
      if (!rowCount) continue;
      await client.query(`DELETE FROM verification WHERE identifier=(SELECT email FROM "user" WHERE id=$1)
        OR (identifier LIKE 'reset-password:%' AND value=$1)`, [account.ownerId]);
      await client.query(`DELETE FROM "user" WHERE id=$1`, [account.ownerId]);
    }
    for (const job of journal.jobs) {
      const { rowCount } = await client.query('SELECT 1 FROM "user" WHERE id=$1', [job.ownerId]);
      if (rowCount) await lockOwner(client, job.ownerId);
      await deleteJob(client, job.ownerId, job.jobId, job.deletedAt);
    }
    for (const doc of [...journal.documents].sort((a, b) => Date.parse(a.deletedAt) - Date.parse(b.deletedAt))) {
      const { rowCount } = await client.query('SELECT 1 FROM "user" WHERE id=$1', [doc.ownerId]);
      if (!rowCount) continue;
      await lockOwner(client, doc.ownerId);
      await deleteDocument(client, doc.ownerId, doc.documentId, doc.deleteClaims, doc.deletedAt);
    }
  });
}
