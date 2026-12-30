// The license check after each FCC import (P1-15, docs/specs/license-flags.md): the import queues
// it for every club; each run updates that club's member records, then emails its managers.
import { sql } from "drizzle-orm";
import { withClub } from "../../db/index.ts";
import { notifyLicenseFlags } from "../../lib/fcc/flag-email.ts";
import { checkLicenses } from "../../lib/fcc/flags.ts";
import { FCC_IMPORT_LOCK } from "../../lib/fcc/import.ts";
import { enqueue, type JobHandler, type RetryPolicy } from "../../lib/jobs/index.ts";

export const FCC_LICENSE_CHECK_JOB = "fcc.license-check";
export const FCC_LICENSE_CHECK_RETRY: RetryPolicy = { limit: 3, delaySeconds: 15 * 60, backoff: true };

export const fccLicenseCheckJob: JobHandler<unknown> = async ({ clubId }) => {
  const counts = await withClub(clubId, async (tx) => {
    // The import that queued this job holds the lock until it commits, so this reads its data.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${FCC_IMPORT_LOCK}))`);
    return checkLicenses(tx);
  });
  const emailed = await notifyLicenseFlags(clubId);
  console.log(`FCC license check: ${counts.refreshed} member records refreshed, ${counts.flagged} flags added, ${emailed} listed in an email.`);
};

/** Queues the license check for each club; the import calls it while it still holds the lock. */
export async function queueLicenseChecks(clubIds: string[]): Promise<void> {
  for (const clubId of clubIds) await enqueue(clubId, FCC_LICENSE_CHECK_JOB, {}, { retry: FCC_LICENSE_CHECK_RETRY });
}
