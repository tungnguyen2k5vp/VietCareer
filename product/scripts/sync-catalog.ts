import { syncCatalog } from "../src/lib/catalog";
import { db } from "../src/lib/db";

try {
  console.log(await syncCatalog(process.argv[2]));
} finally {
  await db().end();
}
