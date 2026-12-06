import { z } from "zod";
import { transaction } from "./db";
import { deleteDocument, lockOwner } from "./store";

const ownerId = z.string().min(1).max(256);
const deletedAt = z.iso.datetime({ offset: true });
export const deletionJournal = z.object({
  version: z.literal(1),
  accounts: z.array(z.object({ ownerId, deletedAt })),
  documents: z.array(z.object({ ownerId, documentId: z.uuid(), deletedAt, deleteClaims: z.boolean() })),
});
export type DeletionJournal = z.infer<typeof deletionJournal>;

export function exportDeletions(): Promise<DeletionJournal> {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: accounts } = await client.query(`SELECT owner_id AS "ownerId", deleted_at AS "deletedAt"
      FROM account_deletion ORDER BY deleted_at,owner_id`);
    const { rows: documents } = await client.query(`SELECT owner_id AS "ownerId", document_id AS "documentId", delete_claims AS "deleteClaims",
      deleted_at AS "deletedAt" FROM document_deletion ORDER BY deleted_at,owner_id,document_id`);
    return deletionJournal.parse(JSON.parse(JSON.stringify({ version: 1, accounts, documents })));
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
      await client.query(`DELETE FROM verification WHERE identifier=(SELECT email FROM "user" WHERE id=$1)`, [account.ownerId]);
      await client.query(`DELETE FROM "user" WHERE id=$1`, [account.ownerId]);
    }
    for (const doc of journal.documents) {
      const { rowCount } = await client.query('SELECT 1 FROM "user" WHERE id=$1', [doc.ownerId]);
      if (!rowCount) continue;
      await lockOwner(client, doc.ownerId);
      await deleteDocument(client, doc.ownerId, doc.documentId, doc.deleteClaims, doc.deletedAt);
    }
  });
}
