// Deletes parental consent requests that ran out without an application (P1-20,
// docs/specs/youth-consent.md; 16 CFR 312.5(c)(1)). Relative imports only: the worker runs plain Node.
import { withClub } from "../../db/index.ts";
import { scheduleClubJob, type JobHandler, type RetryPolicy } from "../../lib/jobs/index.ts";
import { deleteExpiredConsentRequests } from "../../lib/membership/youth.ts";

export const YOUTH_CONSENT_JOB = "youth-consent.expire";
export const YOUTH_CONSENT_RETRY: RetryPolicy = { limit: 3, delaySeconds: 15 * 60 };
/** Daily at 03:40 UTC, away from the backup and the morning emails. */
export const YOUTH_CONSENT_CRON = "40 3 * * *";

/** Runs whether youth membership is on or off, so switching it off still deletes what was asked for. */
export const youthConsentJob: JobHandler<unknown> = async ({ clubId }) => {
  const deleted = await withClub(clubId, (tx) => deleteExpiredConsentRequests(tx));
  console.log(`Parental consent: ${deleted} expired request(s) deleted.`);
};

/** Schedules the daily deletion for a club; scheduling again changes nothing. */
export async function scheduleYouthConsent(clubId: string): Promise<void> {
  await scheduleClubJob(clubId, YOUTH_CONSENT_JOB, YOUTH_CONSENT_CRON, {});
}
