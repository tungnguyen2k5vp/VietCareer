import { existsSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { db } from "../src/lib/db";
import { deletionJournal, exportDeletions, replayDeletions } from "../src/lib/deletions";

const explicitDatabase = Boolean(process.env.DATABASE_URL);
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const [action, file, extra] = process.argv.slice(2);
const maxBytes = 10 * 1024 * 1024;
if (!file || extra || (action !== "export" && action !== "replay")) {
  console.error("Usage: db:deletions export <new-journal-file> | replay <journal-file>");
  process.exitCode = 1;
} else if (action === "replay" && !explicitDatabase) {
  console.error("Set DATABASE_URL explicitly to the isolated restore database before replay.");
  process.exitCode = 1;
} else {
  try {
    if (action === "export") {
      const journal = await exportDeletions();
      const contents = JSON.stringify(journal);
      if (Buffer.byteLength(contents) > maxBytes) throw new Error("Journal is too large");
      await writeFile(file, contents, { encoding: "utf8", mode: 0o600, flag: "wx", flush: true });
      console.log(`Deletion journal saved (${journal.accounts.length} accounts, ${journal.documents.length} documents, ${journal.jobs.length} saved jobs).`);
    } else {
      if ((await stat(file)).size > maxBytes) throw new Error("Journal is too large");
      const journal = deletionJournal.parse(JSON.parse(await readFile(file, "utf8")));
      await replayDeletions(journal);
      console.log(`Deletion journal replayed (${journal.accounts.length} account entries, ${journal.documents.length} document entries, ${journal.jobs.length} saved job entries).`);
    }
  } catch {
    console.error("Deletion journal operation failed. Check the migrated database, file path and journal format.");
    process.exitCode = 1;
  } finally {
    if (process.env.DATABASE_URL) await db().end();
  }
}
