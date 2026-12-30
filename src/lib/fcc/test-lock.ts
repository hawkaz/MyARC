// For tests only. fcc_license is shared by every test file, and an import replaces all of it, so
// test files that load it or rely on rows they put there hold this lock while they run.
import pg from "pg";
import { databaseUrl } from "../../db/client.ts";

/** Waits until no other test file holds the FCC table, then holds it; call the result to let go. */
export async function holdFccTable(): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  await client.query("select pg_advisory_lock(hashtext('myarc:test-fcc-table'))");
  return () => client.end();
}
