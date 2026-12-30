// The daily renewals job (P1-11, docs/specs/renewals.md): moves terms to grace and lapsed, then
// sends each due reminder and lapse notice once. Relative imports only: the worker runs plain Node.
import { sql } from "drizzle-orm";
import { withClub, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../../lib/audit/index.ts";
import { EmailNotConfiguredError, sendEmail, type EmailTemplate } from "../../lib/email/index.ts";
import { scheduleClubJob, type JobHandler, type RetryPolicy } from "../../lib/jobs/index.ts";
import { createRenewalLink, hashRenewalToken } from "../../lib/membership/renewal-links.ts";
import { renewed, updateTermStatuses } from "../../lib/membership/renewals.ts";
import { clubDate } from "../../lib/membership/rules.ts";
import { getSetting, readSetting } from "../../lib/settings/index.ts";

export const RENEWALS_JOB = "renewals.daily";
export const RENEWALS_RETRY: RetryPolicy = { limit: 3, delaySeconds: 15 * 60 };
/** Daily at 09:05 in the club's time zone, so emails arrive in the morning. */
export const RENEWALS_CRON = "5 9 * * *";
/** A lapse notice is still sent this many days after the lapse date, as when email is set up late. */
const LAPSE_NOTICE_DAYS = 7;

type Due = { termId: string; personId: string; name: string; email: string; typeName: string; endDate: string; daysBefore: number | null };
type Setup = { clubName: string; lapseNotice: string; today: string; address: string };

/** Runs the club's renewals for the club's date at now. Returns how many emails were queued. */
export async function runRenewals(clubId: string, now: Date = new Date()): Promise<number> {
  const setup = await withClub(clubId, async (tx): Promise<(Setup & { days: number[]; graceDays: number }) | null> => {
    if ((await readSetting(tx, clubId, "club.modules")).membership === false) return null;
    const today = clubDate(now, await readSetting(tx, clubId, "club.timeZone"));
    await updateTermStatuses(tx, today);
    const { rows } = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
    return {
      today,
      clubName: rows[0]?.name ?? "",
      address: await readSetting(tx, clubId, "club.address"),
      days: await readSetting(tx, clubId, "renewals.reminderDays"),
      graceDays: await readSetting(tx, clubId, "renewals.graceDays"),
      lapseNotice: await readSetting(tx, clubId, "renewals.lapseNotice"),
    };
  });
  if (!setup) return 0;
  const due = await withClub(clubId, async (tx) => [...(await dueReminders(tx, clubId, setup.today, setup.days)), ...(await dueLapseNotices(tx, clubId, setup.today, setup.graceDays))]);
  let sent = 0;
  for (const notice of due) {
    const outcome = await send(clubId, setup, notice);
    if (outcome === "notConfigured") break;
    if (outcome === "sent") sent++;
  }
  return sent;
}

const DUE_COLUMNS = sql.raw(`t.id as "termId", t.person_id as "personId", p.name, p.email, y.name as "typeName", t.end_date::text as "endDate"`);
const DUE_JOINS = sql.raw(`join person p on p.club_id = t.club_id and p.id = t.person_id
  join membership_type y on y.club_id = t.club_id and y.id = t.membership_type_id`);

// The due interval is the smallest one already reached, so a term seen late gets one reminder, not several.
async function dueReminders(tx: ClubTransaction, clubId: string, today: string, days: number[]): Promise<Due[]> {
  const { rows } = await tx.execute<Due>(sql`
    select * from (
      select ${DUE_COLUMNS}, (select min(d) from unnest(${`{${days.join(",")}}`}::int[]) d where ${today}::date >= t.end_date - d) as "daysBefore"
      from membership_term t ${DUE_JOINS}
      where t.club_id = ${clubId} and t.status = 'active' and t.end_date >= ${today}::date and coalesce(p.email, '') <> '' and not ${renewed("t")}
    ) due
    where "daysBefore" is not null
      and not exists (select 1 from renewal_notice n where n.club_id = ${clubId} and n.membership_term_id = due."termId" and n.kind = 'reminder' and n.days_before = due."daysBefore")
    order by "endDate", "termId"`);
  return rows;
}

async function dueLapseNotices(tx: ClubTransaction, clubId: string, today: string, graceDays: number): Promise<Due[]> {
  const { rows } = await tx.execute<Due>(sql`
    select ${DUE_COLUMNS}, null as "daysBefore"
    from membership_term t ${DUE_JOINS}
    where t.club_id = ${clubId} and t.status = 'lapsed' and t.end_date is not null and coalesce(p.email, '') <> '' and not ${renewed("t")}
      and ${today}::date between t.end_date + ${graceDays}::int + 1 and t.end_date + ${graceDays + 1 + LAPSE_NOTICE_DAYS}::int
      and not exists (select 1 from renewal_notice n where n.club_id = ${clubId} and n.membership_term_id = t.id and n.kind = 'lapse')
    order by t.end_date, t.id`);
  return rows;
}

/**
 * Claims the email in its own committed transaction, with a new renewal link for a reminder, queues
 * it, then audits it. The claim and link are deleted only when nothing was queued, so a failure
 * later never sends it twice; a claim another run took first, or a term renewed meanwhile, sends nothing.
 */
async function send(clubId: string, setup: Setup, notice: Due): Promise<"sent" | "skipped" | "notConfigured"> {
  const kind = notice.daysBefore === null ? "lapse" : "reminder";
  const claimed = await withClub(clubId, async (tx) => {
    // The person lock orders this after a renewal being recorded, so a fresh read sees it.
    await tx.execute(sql`select 1 from person where club_id = ${clubId} and id = ${notice.personId} for update`);
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into renewal_notice (club_id, membership_term_id, kind, days_before)
      select ${clubId}, t.id, ${kind}, ${notice.daysBefore}::int from membership_term t
      where t.club_id = ${clubId} and t.id = ${notice.termId} and t.status = ${kind === "lapse" ? "lapsed" : "active"} and not ${renewed("t")}
      on conflict do nothing
      returning id`);
    const id = rows[0]?.id;
    // The token is only ever in this email: the table keeps its hash (docs/specs/renewal-links.md).
    return id && { id, token: kind === "reminder" ? await createRenewalLink(tx, notice.termId, setup.today) : null };
  });
  if (!claimed) return "skipped";
  const expiresOn = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${notice.endDate}T00:00:00Z`));
  const values: Record<string, string> = { name: notice.name, clubName: setup.clubName, typeName: notice.typeName, expiresOn };
  if (claimed.token) values.renewUrl = new URL(`/renew/${claimed.token}`, setup.address).toString();
  if (kind === "reminder") values.days = String(notice.daysBefore);
  else values.notice = setup.lapseNotice.trim();
  const template: EmailTemplate = kind === "reminder" ? "renewalReminder" : "renewalLapsed";
  let queued = false;
  try {
    await sendEmail(clubId, { to: notice.email, template, values });
    queued = true;
  } catch (error) {
    if (!(error instanceof EmailNotConfiguredError)) throw error;
  } finally {
    if (!queued) {
      await withClub(clubId, async (tx) => {
        if (claimed.token) await tx.execute(sql`delete from renewal_link where club_id = ${clubId} and token_hash = ${hashRenewalToken(claimed.token)}`);
        await tx.execute(sql`delete from renewal_notice where club_id = ${clubId} and id = ${claimed.id}`);
      });
    }
  }
  if (!queued) return "notConfigured";
  // No address or name in the entry: the term and the interval say which email it was.
  await withClub(clubId, (tx) =>
    recordAudit(tx, {
      actor: "system",
      action: kind === "reminder" ? "renewal.reminder" : "renewal.lapseNotice",
      targetType: "membership_term",
      targetId: notice.termId,
      after: kind === "reminder" ? { daysBefore: notice.daysBefore } : null,
    }),
  );
  return "sent";
}

/** The worker's handler: the club's daily renewals. */
export const renewalsJob: JobHandler<unknown> = async ({ clubId }) => {
  const sent = await runRenewals(clubId);
  console.log(`Renewals: ${sent} email(s) queued.`);
};

/** Schedules the daily renewals for a club in its time zone; scheduling again changes nothing. */
export async function scheduleRenewals(clubId: string): Promise<void> {
  await scheduleClubJob(clubId, RENEWALS_JOB, RENEWALS_CRON, {}, await getSetting(clubId, "club.timeZone"));
}
