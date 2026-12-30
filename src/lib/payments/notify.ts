// Payment emails (P1-10, docs/specs/payment-notifications.md): who is told about payments, how
// each of them chooses to be told, and the two jobs that tell them. Relative imports only, because
// the worker runs the jobs without the @/ alias.
import { sql, type SQL } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { defaultLocale } from "../../i18n/config.ts";
import messages from "../../../messages/en-US.json" with { type: "json" };
import { PAYMENT_NOTICE_MODES, paymentNoticeChoice, withClub, type ClubTransaction, type PaymentNoticeMode } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { EmailNotConfiguredError, sendEmail, type EmailTemplate } from "../email/index.ts";
import { scheduleClubJob, type JobHandler, type RetryPolicy } from "../jobs/index.ts";
import { clubDate } from "../membership/rules.ts";
import { getSetting, readSetting } from "../settings/index.ts";

export const PAYMENT_NOTICES_JOB = "payments.notify";
export const PAYMENT_NOTICES_RETRY: RetryPolicy = { limit: 3, delaySeconds: 60 };
/** Every 2 minutes, as the approver emails, so a payment is announced soon after it is recorded. */
export const PAYMENT_NOTICES_CRON = "*/2 * * * *";
export const PAYMENT_SUMMARY_JOB = "payments.daily-summary";
export const PAYMENT_SUMMARY_RETRY: RetryPolicy = { limit: 3, delaySeconds: 15 * 60 };
/** Daily at 07:05 in the club's time zone, summarizing the day before. */
export const PAYMENT_SUMMARY_CRON = "5 7 * * *";
/** A payment is announced on its own only this long after it is recorded. */
const NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type PaymentNoticeRecipient = { personId: string; name: string; email: string; mode: PaymentNoticeMode };

/** A mode that isn't each or daily, or a person who isn't the club's. */
export class PaymentNoticeError extends Error {
  override name = "PaymentNoticeError";
  readonly reason: "invalid" | "notFound";
  constructor(reason: "invalid" | "notFound") {
    super(reason === "invalid" ? "The choice must be each or daily" : "The person is not in this club");
    this.reason = reason;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function currentClub(tx: ClubTransaction): Promise<string> {
  const { rows } = await tx.execute<{ id: string | null }>(sql`select nullif(current_setting('app.club_id', true), '') as id`);
  if (!rows[0]?.id) throw new Error("Payment notices must run inside withClub");
  return rows[0].id;
}

/**
 * Everyone with an email address who holds one of the club's payments.noticePositions today (the
 * term currentHolders counts), once per person, by email, with how they chose to be told (each by default).
 */
export async function paymentNoticeRecipients(tx: ClubTransaction): Promise<PaymentNoticeRecipient[]> {
  const clubId = await currentClub(tx);
  const names = await readSetting(tx, clubId, "payments.noticePositions");
  if (!names.length) return [];
  // Names match as auth.strongSignIn matches them: trimmed and in any case.
  const wanted = sql.join(names.map((name) => sql`${name.trim().toLowerCase()}`), sql`, `);
  // One row per person, even when two people share an address: claims and choices are per person.
  const { rows } = await tx.execute<PaymentNoticeRecipient>(sql`
    select * from (
      select distinct on (p.id) p.id as "personId", p.name, lower(p.email) as email, coalesce(c.mode, 'each') as mode
      from position_term t
      join position o on o.club_id = t.club_id and o.id = t.position_id
      join person p on p.club_id = t.club_id and p.id = t.person_id
      left join payment_notice_choice c on c.club_id = p.club_id and c.person_id = p.id
      where t.club_id = ${clubId} and lower(trim(o.name)) in (${wanted})
        and t.start_date <= current_date and (t.end_date is null or t.end_date > current_date)
        and coalesce(p.email, '') <> ''
      order by p.id
    ) r
    order by email, "personId"`);
  return rows;
}

/** A person's choice: an email per payment (also when they haven't chosen) or a daily summary. */
export async function getPaymentNoticeChoice(tx: ClubTransaction, personId: string): Promise<PaymentNoticeMode> {
  const clubId = await currentClub(tx);
  if (!UUID.test(personId)) return "each";
  const { rows } = await tx.execute<{ mode: PaymentNoticeMode }>(
    sql`select mode from payment_notice_choice where club_id = ${clubId} and person_id = ${personId}`,
  );
  return rows[0]?.mode ?? "each";
}

/** Stores how a person is told about payments, with one audit entry when it changes. */
export async function setPaymentNoticeChoice(tx: ClubTransaction, actor: string, personId: string, mode: string): Promise<void> {
  const clubId = await currentClub(tx);
  if (!(PAYMENT_NOTICE_MODES as readonly string[]).includes(mode)) throw new PaymentNoticeError("invalid");
  if (!UUID.test(personId)) throw new PaymentNoticeError("notFound");
  // Locking the person serializes two changes to one person's choice, before its row exists too.
  const { rows } = await tx.execute(sql`select id from person where club_id = ${clubId} and id = ${personId} for update`);
  if (!rows.length) throw new PaymentNoticeError("notFound");
  const before = await getPaymentNoticeChoice(tx, personId);
  if (before === mode) return;
  const next = mode as PaymentNoticeMode;
  await tx
    .insert(paymentNoticeChoice)
    .values({ clubId, personId, mode: next })
    .onConflictDoUpdate({ target: [paymentNoticeChoice.clubId, paymentNoticeChoice.personId], set: { mode: next, updatedAt: sql`now()` } });
  await recordAudit(tx, {
    actor,
    action: "paymentNoticeChoice.update",
    targetType: "payment_notice_choice",
    targetId: personId,
    before: { mode: before },
    after: { mode: next },
  });
}

type Setup = { clubName: string; address: string; timeZone: string; recipients: PaymentNoticeRecipient[] };
type Recorded = { id: string; provider: string; purposeType: string; currency: string; grossCents: number; paidAt: Date; payer: string };

// Null while the finance module is off or nobody is told in this mode.
async function setupFor(clubId: string, mode: PaymentNoticeMode): Promise<Setup | null> {
  return withClub(clubId, async (tx) => {
    if ((await readSetting(tx, clubId, "club.modules")).finance === false) return null;
    const recipients = (await paymentNoticeRecipients(tx)).filter((r) => r.mode === mode);
    if (!recipients.length) return null;
    const { rows } = await tx.execute<{ name: string }>(sql`select name from club where id = ${clubId}`);
    return {
      recipients,
      clubName: rows[0]?.name ?? "",
      address: await readSetting(tx, clubId, "club.address"),
      timeZone: await readSetting(tx, clubId, "club.timeZone"),
    };
  });
}

// Payments recorded by a processor or by hand (never imported history), oldest first, with the
// payer's name: the person, the name typed for a manual payment, or the applicant. No processor
// payment ID and no manual payment reference is read, so neither can reach an email.
async function recordedPayments(tx: ClubTransaction, clubId: string, when: SQL): Promise<Recorded[]> {
  const { rows } = await tx.execute<Omit<Recorded, "paidAt" | "grossCents"> & { paidAt: string; grossCents: string }>(sql`
    select y.id, y.provider, y.purpose_type as "purposeType", y.currency, y.gross_cents::text as "grossCents", y.paid_at as "paidAt",
      coalesce(p.name, m.payer_name, a.name, '') as payer
    from payment y
    left join person p on p.club_id = y.club_id and p.id = y.payer_person_id
    left join manual_payment m on m.club_id = y.club_id and m.payment_id = y.id
    left join application a on a.club_id = y.club_id and y.purpose_type = 'application' and a.id::text = y.purpose_id
    where y.club_id = ${clubId} and y.provider <> 'import' and ${when}
    order by y.created_at, y.id`);
  // bigint arrives as text; Number keeps whole cents exactly up to 2^53.
  return rows.map((row) => ({ ...row, grossCents: Number(row.grossCents), paidAt: new Date(row.paidAt) }));
}

function words(setup: Setup) {
  // Not named t: the message key checker reads only translators from useTranslations and getTranslations.
  const say = createTranslator({ locale: defaultLocale, messages, namespace: "paymentNotice" });
  // Amounts are in the currency's minor unit: cents for dollars, whole yen for yen.
  const money = (minor: number, currency: string) => {
    const format = new Intl.NumberFormat(defaultLocale, { style: "currency", currency });
    return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
  };
  const line = (payment: Recorded) =>
    say("line", {
      amount: money(payment.grossCents, payment.currency),
      payer: payment.payer || say("unknownPayer"),
      purpose: payment.purposeType,
      method: payment.provider,
      paidOn: new Intl.DateTimeFormat(defaultLocale, { dateStyle: "long", timeZone: setup.timeZone }).format(payment.paidAt),
    });
  return { say, money, line };
}

const links = (setup: Setup) => ({
  listUrl: new URL("/finance/payments", setup.address).toString(),
  choiceUrl: new URL("/account/payment-emails", setup.address).toString(),
});

/**
 * Claims one email in its own committed transaction, queues it, and deletes the claim only if
 * nothing was queued, so a run repeated, or two at once, never send it twice (as renewal reminders).
 */
async function claimAndSend(
  clubId: string,
  claim: { personId: string; paymentId?: string; summaryDate?: string },
  email: { to: string; template: EmailTemplate; values: Record<string, string> },
): Promise<"sent" | "skipped" | "notConfigured"> {
  const id = await withClub(clubId, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into payment_notice (club_id, person_id, payment_id, summary_date)
      values (${clubId}, ${claim.personId}, ${claim.paymentId ?? null}, ${claim.summaryDate ?? null})
      on conflict do nothing returning id`);
    return rows[0]?.id;
  });
  if (!id) return "skipped";
  let queued = false;
  try {
    await sendEmail(clubId, email);
    queued = true;
  } catch (error) {
    if (!(error instanceof EmailNotConfiguredError)) throw error;
  } finally {
    if (!queued) await withClub(clubId, (tx) => tx.execute(sql`delete from payment_notice where club_id = ${clubId} and id = ${id}`));
  }
  return queued ? "sent" : "notConfigured";
}

/** Emails each recipient who chose an email per payment about each payment recorded in the 24 hours before now. Returns how many were queued. */
export async function notifyPayments(clubId: string, now: Date = new Date()): Promise<number> {
  const setup = await setupFor(clubId, "each");
  if (!setup) return 0;
  const since = new Date(now.getTime() - NOTICE_WINDOW_MS);
  const payments = await withClub(clubId, (tx) => recordedPayments(tx, clubId, sql`y.created_at > ${since.toISOString()}::timestamptz and y.created_at <= ${now.toISOString()}::timestamptz`));
  const { line } = words(setup);
  let sent = 0;
  for (const payment of payments) {
    const values = { clubName: setup.clubName, details: line(payment), ...links(setup) };
    for (const recipient of setup.recipients) {
      const outcome = await claimAndSend(clubId, { personId: recipient.personId, paymentId: payment.id }, { to: recipient.email, template: "paymentReceived", values });
      if (outcome === "notConfigured") return sent;
      if (outcome === "sent") sent++;
    }
  }
  return sent;
}

/**
 * Sends each recipient who chose a daily summary one email listing the payments recorded on the
 * club's calendar day before now, with a total per currency. Nothing on a day with no payments.
 * Returns how many were queued.
 */
export async function sendPaymentSummaries(clubId: string, now: Date = new Date()): Promise<number> {
  const setup = await setupFor(clubId, "daily");
  if (!setup) return 0;
  const today = clubDate(now, setup.timeZone);
  const day = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const payments = await withClub(clubId, (tx) => recordedPayments(tx, clubId, sql`(y.created_at at time zone ${setup.timeZone})::date = ${day}::date`));
  if (!payments.length) return 0;
  const { say, money, line } = words(setup);
  const totals = new Map<string, number>();
  for (const p of payments) totals.set(p.currency, (totals.get(p.currency) ?? 0) + p.grossCents);
  const values = {
    clubName: setup.clubName,
    date: new Intl.DateTimeFormat(defaultLocale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)),
    count: String(payments.length),
    lines: payments.map((p) => `- ${line(p)}`).join("\n"),
    total: [...totals].map(([currency, cents]) => money(cents, currency)).join(say("totalSeparator")),
    ...links(setup),
  };
  let sent = 0;
  for (const recipient of setup.recipients) {
    const outcome = await claimAndSend(clubId, { personId: recipient.personId, summaryDate: day }, { to: recipient.email, template: "paymentSummary", values });
    if (outcome === "notConfigured") return sent;
    if (outcome === "sent") sent++;
  }
  return sent;
}

/** The worker's handlers. */
export const paymentNoticesJob: JobHandler<unknown> = async ({ clubId }) => {
  await notifyPayments(clubId);
};
export const paymentSummaryJob: JobHandler<unknown> = async ({ clubId }) => {
  await sendPaymentSummaries(clubId);
};

/** Schedules the per-payment emails every 2 minutes; scheduling again changes nothing. */
export async function schedulePaymentNotices(clubId: string): Promise<void> {
  await scheduleClubJob(clubId, PAYMENT_NOTICES_JOB, PAYMENT_NOTICES_CRON, {});
}

/** Schedules the daily summary at 07:05 in the club's time zone. */
export async function schedulePaymentSummaries(clubId: string): Promise<void> {
  await scheduleClubJob(clubId, PAYMENT_SUMMARY_JOB, PAYMENT_SUMMARY_CRON, {}, await getSetting(clubId, "club.timeZone"));
}
