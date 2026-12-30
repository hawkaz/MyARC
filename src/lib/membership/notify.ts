// Emails about applications (P1-04, P1-05, docs/specs/approvals.md): approvers hear about each
// application waiting for them, and applicants get a link to their status page. Relative imports
// only, because the worker runs the approver job without the @/ alias.
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { withClub, type ClubTransaction } from "../../db/index.ts";
import { EmailNotConfiguredError, sendEmail, type EmailTemplate } from "../email/index.ts";
import { scheduleClubJob, type JobHandler, type RetryPolicy } from "../jobs/index.ts";
import { deriveKey } from "../secrets/index.ts";
import { getSetting, readSetting } from "../settings/index.ts";

export const NOTIFY_APPROVERS_JOB = "application.notify-approvers";
export const NOTIFY_APPROVERS_RETRY: RetryPolicy = { limit: 3, delaySeconds: 60 };
/** Every 2 minutes, so approvers hear about a waiting application soon after it starts waiting. */
export const NOTIFY_APPROVERS_CRON = "*/2 * * * *";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The key in an application's status link: an HMAC of the club and application, so nothing is stored. */
export function applicationStatusKey(clubId: string, applicationId: string): string {
  return createHmac("sha256", deriveKey("myarc:application-status")).update(`${clubId}:${applicationId}`).digest("base64url");
}

/** True when key is the application's status key; compared in constant time. */
export function checkApplicationStatusKey(clubId: string, applicationId: string, key: unknown): boolean {
  if (typeof key !== "string" || !UUID.test(applicationId)) return false;
  const expected = Buffer.from(applicationStatusKey(clubId, applicationId));
  const given = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The full address of the applicant's status page, on the club's address. */
export async function applicationStatusUrl(clubId: string, applicationId: string): Promise<string> {
  const url = new URL(`/join/status/${applicationId}`, await getSetting(clubId, "club.address"));
  url.searchParams.set("key", applicationStatusKey(clubId, applicationId));
  return url.toString();
}

/** Email addresses of everyone holding membership.approve; see permissionEmails. */
export function approverEmails(tx: ClubTransaction): Promise<string[]> {
  return permissionEmails(tx, "membership.approve");
}

/**
 * Email addresses of everyone holding `permission`: granted to them, or to a position they hold
 * today, counted as `can` and heldPositions count them. Committee grants join once committees
 * register a subject source. Lower-cased and without repeats.
 */
export async function permissionEmails(tx: ClubTransaction, permission: string): Promise<string[]> {
  const { rows } = await tx.execute<{ email: string }>(sql`
    with club as (select nullif(current_setting('app.club_id', true), '')::uuid as id),
    grants as (
      select g.person_id, g.position_id from role_grant g
      join role_permission p on p.club_id = g.club_id and p.role_id = g.role_id
      where g.club_id = (select id from club) and p.permission = ${permission}
    ),
    approvers as (
      select person_id from grants where person_id is not null
      union
      select t.person_id from position_term t join grants g on g.position_id = t.position_id
      where t.club_id = (select id from club) and t.start_date <= current_date and (t.end_date is null or t.end_date > current_date)
    )
    select distinct lower(p.email) as email from person p join approvers a on a.person_id = p.id
    where p.club_id = (select id from club) and coalesce(p.email, '') <> ''
    order by email`);
  return rows.map((row) => row.email);
}

/**
 * Emails approvers once about each application waiting for approval and not yet announced.
 * Each application is marked in its own committed transaction before its email is queued, and
 * unmarked if queueing fails, because the job queue commits on its own connection: an email is
 * never queued for a mark that later rolls back, so no application is announced twice. With the
 * membership module off, no email set up or no approver with an address, nothing is announced and
 * applications wait for later. Returns how many were announced.
 */
export async function notifyApprovers(clubId: string): Promise<number> {
  const setup = await withClub(clubId, async (tx) => {
    const switches = await readSetting(tx, clubId, "club.modules");
    if (switches.membership === false) return null;
    const to = await approverEmails(tx);
    return to.length ? { to, clubName: await clubNameOf(tx, clubId), address: await readSetting(tx, clubId, "club.address") } : null;
  });
  if (!setup) return 0;
  let sent = 0;
  for (;;) {
    const next = await withClub(clubId, async (tx) => {
      const { rows } = await tx.execute<{ id: string; name: string; type: string }>(sql`
        select a.id, a.name, t.name as type from application a
        join membership_type t on t.club_id = a.club_id and t.id = a.membership_type_id
        where a.club_id = ${clubId} and a.status = 'waiting_for_approval' and a.approvers_notified_at is null
        order by a.submitted_at, a.id
        limit 1
        for update of a skip locked`);
      const row = rows[0];
      if (row) await tx.execute(sql`update application set approvers_notified_at = now() where club_id = ${clubId} and id = ${row.id}`);
      return row;
    });
    if (!next) return sent;
    const queueUrl = new URL(`/membership/approvals/${next.id}`, setup.address).toString();
    const values = { clubName: setup.clubName, applicantName: next.name, typeName: next.type, queueUrl };
    // One email per approver, so no approver sees the others' addresses. Once any is queued the
    // mark stays, so a failure part-way never sends the first ones twice.
    let queued = false;
    try {
      for (const to of setup.to) queued = (await queue(clubId, { to, template: "applicationWaiting", values })) || queued;
    } finally {
      if (!queued) {
        await withClub(clubId, (tx) => tx.execute(sql`update application set approvers_notified_at = null where club_id = ${clubId} and id = ${next.id}`));
      }
    }
    if (!queued) return sent;
    sent++;
  }
}

/** What the applicant hears about: their application arriving, a request for information, a message, or the decision. */
export type ApplicantNotice = "received" | "needsInformation" | "message" | "approved" | "rejected";
const APPLICANT_TEMPLATES: Record<ApplicantNotice, EmailTemplate> = {
  received: "applicationReceived",
  needsInformation: "applicationNeedsInformation",
  message: "applicationMessage",
  approved: "applicationApproved",
  rejected: "applicationRejected",
};

/**
 * Emails the applicant a link to their status page. Call it after the change it reports has
 * committed: the email is queued at once, on the queue's own connection. False, sending nothing,
 * when the club has no email set up or the application isn't the club's.
 */
export async function notifyApplicant(clubId: string, applicationId: string, notice: ApplicantNotice): Promise<boolean> {
  if (!UUID.test(applicationId)) return false;
  const found = await withClub(clubId, async (tx) => {
    const { rows } = await tx.execute<{ name: string; email: string }>(
      sql`select name, email from application where club_id = ${clubId} and id = ${applicationId}`,
    );
    return rows[0] && { ...rows[0], clubName: await clubNameOf(tx, clubId) };
  });
  if (!found) return false;
  const applicant = found;
  const values = { clubName: found.clubName, name: applicant.name, statusUrl: await applicationStatusUrl(clubId, applicationId) };
  return queue(clubId, { to: applicant.email, template: APPLICANT_TEMPLATES[notice], values });
}

async function clubNameOf(tx: ClubTransaction, clubId: string): Promise<string> {
  const { rows } = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
  return rows[0]?.name ?? "";
}

async function queue(clubId: string, email: Parameters<typeof sendEmail>[1]): Promise<boolean> {
  try {
    await sendEmail(clubId, email);
    return true;
  } catch (error) {
    if (error instanceof EmailNotConfiguredError) return false;
    throw error;
  }
}

/** The worker's handler: announces the club's waiting applications. */
export const notifyApproversJob: JobHandler<unknown> = async ({ clubId }) => {
  await notifyApprovers(clubId);
};

/** Schedules the approver emails for a club every 2 minutes; scheduling again changes nothing. */
export async function scheduleApproverEmails(clubId: string): Promise<void> {
  await scheduleClubJob(clubId, NOTIFY_APPROVERS_JOB, NOTIFY_APPROVERS_CRON, {});
}
