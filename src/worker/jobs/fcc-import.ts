// The weekly FCC license import (P1-15, docs/specs/fcc-license-data.md): downloads the FCC's
// amateur file to a folder named after the job, so a retry resumes it, and loads it in the job's transaction.
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listClubIds } from "../../db/operator.ts";
import { downloadFile } from "../../lib/fcc/download.ts";
import { importLicenses } from "../../lib/fcc/import.ts";
import { scheduleJob, type JobHandler, type RetryPolicy } from "../../lib/jobs/index.ts";
import { getSetting } from "../../lib/settings/index.ts";
import { queueLicenseChecks } from "./fcc-license-check.ts";

export const FCC_IMPORT_JOB = "fcc.import";
// A Raspberry Pi can take well over pg-boss's default 15 minutes to download and load the file.
export const FCC_IMPORT_RETRY: RetryPolicy = { limit: 3, delaySeconds: 30 * 60, backoff: true, expireSeconds: 4 * 60 * 60 };
/** Mondays at 04:00 in the club's time zone, after the FCC's weekend refresh of its weekly files. */
export const FCC_IMPORT_CRON = "0 4 * * 1";

export function createFccImportHandler(options: { workDir?: string } = {}): JobHandler<unknown> {
  const workDir = options.workDir ?? join(tmpdir(), "myarc-fcc");
  return async ({ id, clubId, tx }) => {
    // Folders of earlier jobs hold only partial downloads that no retry will resume.
    for (const name of await readdir(workDir).catch(() => [])) {
      if (name !== id) await rm(join(workDir, name), { recursive: true, force: true });
    }
    const folder = join(workDir, id);
    const file = join(folder, "l_amat.zip");
    await downloadFile(await getSetting(clubId, "fcc.licenseDataAddress"), file);
    const counts = await importLicenses(tx, file);
    console.log(
      `FCC license data loaded: ${counts.licenses} licenses from ${counts.lines.HD} HD, ${counts.lines.EN} EN and ${counts.lines.AM} AM lines; ${counts.skipped} lines skipped.`,
    );
    // Queued while this transaction still holds the import lock, so each check waits for the commit.
    await queueLicenseChecks(await listClubIds());
    await rm(folder, { recursive: true, force: true });
  };
}

export const fccImportJob = createFccImportHandler();

/** Schedules the weekly import for the first club; the table is shared, so it loads once per install. False while there is no club. */
export async function scheduleFccImport(clubId?: string): Promise<boolean> {
  clubId ??= (await listClubIds())[0];
  if (!clubId) return false;
  await scheduleJob(clubId, FCC_IMPORT_JOB, FCC_IMPORT_CRON, {}, await getSetting(clubId, "club.timeZone"));
  return true;
}
