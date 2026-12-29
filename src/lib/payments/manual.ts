// Zelle, cash and check payments recorded by hand (P1-08, docs/specs/manual-payments.md). Server
// code only, and not exported from ./index.ts: the worker loads that under plain Node, and this
// file uses the @/ alias. A manual payment is stored by recordEvent, the function processor
// webhooks use, so it moves an application or renewal on in exactly the same way.
import { sql } from "drizzle-orm";
import { manualPayment, type ClubTransaction } from "@/db";
import { readSetting } from "@/lib/settings";
import { can } from "@/lib/permissions";
import { clubDate } from "@/lib/membership/rules";
import { renewed } from "@/lib/membership/renewals";
import { recordEvent } from "./record.ts";

export const MANUAL_METHODS = ["zelle", "cash", "check"] as const;
export type ManualMethod = (typeof MANUAL_METHODS)[number];
export const MAX_MANUAL_CENTS = 10_000_000;
export const MAX_PAYER_NAME = 200;
export const MAX_REFERENCE = 100;

export type ManualPaymentInput = {
  /** A UUID made when the form is shown; the same key records one payment however often it's sent. */
  key: string;
  method: string;
  /** An application waiting for payment, or a member's expiring term to renew. */
  purpose: { type: "application"; applicationId: string } | { type: "renewal"; termId: string };
  payerName: string;
  reference: string;
  /** The club's calendar date of the payment, YYYY-MM-DD. */
  paidOn: string;
  amountCents: number;
};

export type ManualField = "method" | "purpose" | "payerName" | "reference" | "paidOn" | "amountCents";
/** What the payment did: the application's status after it, or whether the term is now renewed. */
export type ManualEffect = "approved" | "waitingForApproval" | "waitingForPayment" | "renewed" | "notRenewed";
export type ManualPaymentResult =
  | { outcome: "recorded"; paymentId: string; effect: ManualEffect; approvedApplicationId: string | null }
  | { outcome: "duplicate"; paymentId: null; effect: null; approvedApplicationId: null };

export class ManualPaymentError extends Error {
  override name = "ManualPaymentError";
  constructor(
    readonly reason: "forbidden" | "invalid" | "notFound" | "notDue",
    /** Every field that is wrong, for an invalid input; the purpose for notFound and notDue. */
    readonly fields: ManualField[] = [],
  ) {
    super(fields.length > 0 ? `${reason}: ${fields.join(", ")}` : reason);
  }

  /** The first field named, if any. */
  get field(): ManualField | undefined {
    return this.fields[0];
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The instant at noon on date (YYYY-MM-DD) in timeZone, so the date reads the same in any zone near it. */
export function noonOn(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, 12);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(guess);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const local = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  return new Date(guess - (local - guess));
}

function validDate(date: string): boolean {
  if (!DATE.test(date)) return false;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

// Throws one refusal naming every wrong field, so a form can list them all at once.
function check(input: ManualPaymentInput, today: string): ManualMethod {
  // The key is a hidden field the form makes, so a bad one names no field the person can fix.
  if (!UUID.test(input.key)) throw new ManualPaymentError("invalid");
  const known = (MANUAL_METHODS as readonly string[]).includes(input.method);
  const payer = input.payerName.trim();
  const reference = input.reference.trim();
  const wrong: ManualField[] = [];
  if (!known) wrong.push("method");
  if (payer.length === 0 || payer.length > MAX_PAYER_NAME) wrong.push("payerName");
  if (reference.length > MAX_REFERENCE || (known && input.method !== "cash" && reference.length === 0)) wrong.push("reference");
  if (!validDate(input.paidOn) || input.paidOn > today || input.paidOn < "2000-01-01") wrong.push("paidOn");
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > MAX_MANUAL_CENTS) wrong.push("amountCents");
  if (wrong.length > 0) throw new ManualPaymentError("invalid", wrong);
  return input.method as ManualMethod;
}

// The purpose's ID and payer person, or a refusal. The row is read here only to refuse early;
// recordEvent's routing locks it and decides what the payment does.
async function purposeOf(tx: ClubTransaction, clubId: string, purpose: ManualPaymentInput["purpose"]): Promise<{ type: string; id: string; payerPersonId: string | null }> {
  if (purpose.type === "application") {
    if (!UUID.test(purpose.applicationId)) throw new ManualPaymentError("notFound", ["purpose"]);
    const { rows } = await tx.execute<{ status: string }>(sql`select status from application where club_id = ${clubId} and id = ${purpose.applicationId}`);
    if (!rows[0]) throw new ManualPaymentError("notFound", ["purpose"]);
    if (rows[0].status !== "waiting_for_payment") throw new ManualPaymentError("notDue", ["purpose"]);
    return { type: "application", id: purpose.applicationId, payerPersonId: null };
  }
  if (purpose.type !== "renewal" || !UUID.test(purpose.termId)) throw new ManualPaymentError("notFound", ["purpose"]);
  const { rows } = await tx.execute<{ person_id: string; due: boolean }>(sql`
    select t.person_id, (t.end_date is not null and t.status in ('active', 'grace', 'lapsed') and not ${renewed("t")}) as due
    from membership_term t where t.club_id = ${clubId} and t.id = ${purpose.termId}`);
  if (!rows[0]) throw new ManualPaymentError("notFound", ["purpose"]);
  if (!rows[0].due) throw new ManualPaymentError("notDue", ["purpose"]);
  return { type: "renewal", id: purpose.termId, payerPersonId: rows[0].person_id };
}

const DUPLICATE = { outcome: "duplicate", paymentId: null, effect: null, approvedApplicationId: null } as const;

async function effectOf(tx: ClubTransaction, clubId: string, purpose: { type: string; id: string }): Promise<ManualEffect> {
  if (purpose.type === "renewal") {
    const { rows } = await tx.execute<{ renewed: boolean }>(sql`select ${renewed("t")} as renewed from membership_term t where t.club_id = ${clubId} and t.id = ${purpose.id}`);
    return rows[0]?.renewed ? "renewed" : "notRenewed";
  }
  const { rows } = await tx.execute<{ status: string }>(sql`select status from application where club_id = ${clubId} and id = ${purpose.id}`);
  const status = rows[0]?.status;
  return status === "approved" ? "approved" : status === "waiting_for_approval" ? "waitingForApproval" : "waitingForPayment";
}

/**
 * Records a Zelle, cash or check payment for the person actorPersonId, who needs finance.post.
 * Throws ManualPaymentError, recording nothing, for a refusal. Call it inside withClub; when the
 * payment approved an application, email the applicant after the transaction commits.
 */
export async function recordManualPayment(tx: ClubTransaction, actorPersonId: string, input: ManualPaymentInput): Promise<ManualPaymentResult> {
  if (!(await can(tx, actorPersonId, "finance.post"))) throw new ManualPaymentError("forbidden");
  const clubId = (await tx.execute<{ id: string }>(sql`select current_setting('app.club_id', true) as id`)).rows[0]!.id;
  const timeZone = await readSetting(tx, clubId, "club.timeZone");
  const method = check(input, clubDate(new Date(), timeZone));
  // A form sent again finds its payment before the purpose is checked, since the first send may have moved the application on.
  const { rows: sent } = await tx.execute(sql`select 1 from payment where club_id = ${clubId} and provider = ${method} and provider_payment_id = ${input.key}`);
  if (sent.length > 0) return DUPLICATE;
  const purpose = await purposeOf(tx, clubId, input.purpose);
  let approvedApplicationId: string | null = null;
  const outcome = await recordEvent(
    tx,
    method,
    {
      kind: "payment",
      eventId: `manual-${input.key}`,
      type: "manual.recorded",
      providerPaymentId: input.key,
      grossCents: input.amountCents,
      feeCents: 0,
      currency: "USD",
      paidAt: noonOn(input.paidOn, timeZone),
      payerPersonId: purpose.payerPersonId,
      purposeType: purpose.type,
      purposeId: purpose.id,
    },
    { actor: actorPersonId, onApproved: (id) => (approvedApplicationId = id) },
  );
  if (outcome !== "recorded") return DUPLICATE;
  const { rows } = await tx.execute<{ id: string }>(sql`select id from payment where club_id = ${clubId} and provider = ${method} and provider_payment_id = ${input.key}`);
  const paymentId = rows[0]!.id;
  await tx.insert(manualPayment).values({ paymentId, payerName: input.payerName.trim(), reference: input.reference.trim(), recordedByPersonId: actorPersonId });
  return { outcome: "recorded", paymentId, effect: await effectOf(tx, clubId, purpose), approvedApplicationId };
}
