// Payment emails (P1-10, docs/specs/payment-notifications.md): who is told about payments, and
// how each of them chooses to be told. Relative imports only, because the worker runs the jobs
// that send them without the @/ alias.
import { sql } from "drizzle-orm";
import { PAYMENT_NOTICE_MODES, paymentNoticeChoice, type ClubTransaction, type PaymentNoticeMode } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { readSetting } from "../settings/index.ts";

export type PaymentNoticeRecipient = { personId: string; name: string; email: string; mode: PaymentNoticeMode };

/** A mode that isn't each or daily, or a person who isn't the club's. */
export class PaymentNoticeError extends Error {
  override name = "PaymentNoticeError";
  constructor(readonly reason: "invalid" | "notFound") {
    super(reason === "invalid" ? "The choice must be each or daily" : "The person is not in this club");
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
