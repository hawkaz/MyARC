// Records verified processor events exactly once (P1-07, P1-09, docs/specs/payments-core.md).
// Server code only. An adapter verifies a webhook and turns it into a ProviderEvent; recordEvent
// stores it inside the caller's withClub transaction.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { application, payment, paymentEvent, payout, refund, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents = z.number().int().refine(Number.isSafeInteger);
const id = z.string().min(1).max(255);
const common = { eventId: id, type: z.string().min(1).max(100) };

/** A verified event in the app's terms. Amounts are integer cents. */
export const providerEvent = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("payment"),
    ...common,
    providerPaymentId: id,
    grossCents: cents.positive(),
    feeCents: cents.nonnegative(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    paidAt: z.date(),
    payerPersonId: z.uuid().nullable(),
    purposeType: z.string().min(1).max(50),
    purposeId: id.nullable(),
  }),
  z.object({
    kind: z.literal("refund"),
    ...common,
    providerPaymentId: id,
    providerRefundId: id,
    amountCents: cents.positive(),
    feeReturnedCents: cents.nonnegative(),
    refundedAt: z.date(),
  }),
  z.object({
    kind: z.literal("payout"),
    ...common,
    providerPayoutId: id,
    amountCents: cents.refine((n) => n !== 0),
    currency: z.string().regex(/^[A-Z]{3}$/),
    arrivedAt: z.date(),
  }),
  z.object({ kind: z.literal("ignored"), ...common }),
]);

export type ProviderEvent = z.infer<typeof providerEvent>;
export type RecordOutcome = "recorded" | "duplicate" | "ignored";

export const PROVIDER_NAME = /^[a-z][a-z0-9_]{0,31}$/;

export type RecordOptions = {
  /** Who the audit entries name; `payments:<provider>` unless a person recorded the payment by hand. */
  actor?: string;
  /** Called with an application this payment approved (automatic approval), so the caller can tell the applicant once the transaction commits. */
  onApproved?: (applicationId: string) => void;
};

export class PaymentRecordError extends Error {
  override name = "PaymentRecordError";
}

/**
 * Stores one verified event for provider. Returns "duplicate", writing nothing, when the
 * provider's event ID was handled before, or when an earlier event already stored the same
 * payment, refund or payout. Throws PaymentRecordError (so the transaction rolls back and the
 * processor retries) for a refund of a payment the club hasn't recorded.
 */
export async function recordEvent(tx: ClubTransaction, provider: string, input: ProviderEvent, options: RecordOptions = {}): Promise<RecordOutcome> {
  if (!PROVIDER_NAME.test(provider)) throw new PaymentRecordError("The provider name is not valid.");
  const event = providerEvent.parse(input);
  const [seen] = await tx
    .select({ id: paymentEvent.id })
    .from(paymentEvent)
    .where(and(eq(paymentEvent.provider, provider), eq(paymentEvent.providerEventId, event.eventId)));
  if (seen) return "duplicate";

  const actor = options.actor ?? `payments:${provider}`;
  let stored: { id: string; after: Record<string, unknown> } | undefined;
  if (event.kind === "ignored") {
    // Nothing to store but the event row.
  } else if (event.kind === "payment") {
    const { providerPaymentId, payerPersonId, purposeType, purposeId, currency, paidAt, grossCents, feeCents } = event;
    const [row] = await tx
      .insert(payment)
      .values({ provider, providerPaymentId, payerPersonId, purposeType, purposeId, currency, paidAt, grossCents, feeCents, netCents: grossCents - feeCents })
      .onConflictDoNothing()
      .returning({ id: payment.id });
    if (row) stored = { id: row.id, after: { provider, grossCents, feeCents, netCents: grossCents - feeCents } };
  } else if (event.kind === "refund") {
    const [paid] = await tx
      .select({ id: payment.id })
      .from(payment)
      .where(and(eq(payment.provider, provider), eq(payment.providerPaymentId, event.providerPaymentId)));
    if (!paid) throw new PaymentRecordError("The refund is for a payment that has not been recorded.");
    const { amountCents, feeReturnedCents } = event;
    const netCents = amountCents - feeReturnedCents;
    const [row] = await tx
      .insert(refund)
      .values({ paymentId: paid.id, providerRefundId: event.providerRefundId, amountCents, feeReturnedCents, netCents, refundedAt: event.refundedAt })
      .onConflictDoNothing()
      .returning({ id: refund.id });
    if (row) stored = { id: row.id, after: { paymentId: paid.id, amountCents, feeReturnedCents, netCents } };
  } else {
    const { amountCents, currency } = event;
    const [row] = await tx
      .insert(payout)
      .values({ provider, providerPayoutId: event.providerPayoutId, amountCents, currency, arrivedAt: event.arrivedAt })
      .onConflictDoNothing()
      .returning({ id: payout.id });
    if (row) stored = { id: row.id, after: { provider, amountCents, currency } };
  }
  // Written last, with its outcome, because the row can't be changed later. A second copy of the
  // event arriving at the same moment waits on the unique key and then finds this one.
  const outcome: RecordOutcome = event.kind === "ignored" ? "ignored" : stored ? "recorded" : "duplicate";
  const [handled] = await tx
    .insert(paymentEvent)
    .values({ provider, providerEventId: event.eventId, eventType: event.type, outcome })
    .onConflictDoNothing()
    .returning({ id: paymentEvent.id });
  if (!handled && stored) throw new PaymentRecordError("The event was handled by another request at the same time.");
  if (!handled) return "duplicate";
  if (!stored) return outcome;
  // Amounts and IDs only: no payer details in the audit log.
  await recordAudit(tx, { actor, action: `${event.kind}.recorded`, targetType: event.kind, targetId: stored.id, after: stored.after });
  // A payment for an application moves it on in the same transaction (docs/specs/approvals.md).
  if (event.kind === "payment" && event.purposeType === "application" && event.purposeId) {
    if ((await routePaidApplication(tx, actor, event.purposeId)) === "approved") options.onApproved?.(event.purposeId);
  }
  // A payment for a renewal creates the next term once the term's payments cover it (docs/specs/renewals.md).
  if (event.kind === "payment" && event.purposeType === "renewal" && event.purposeId) {
    const { renewTerm } = await import("../membership/renewals.ts");
    await renewTerm(tx, actor, event.purposeId);
  }
  return "recorded";
}

// A payment naming an application the club doesn't have is still stored; the treasurer sees it.
// Returns "approved" only when this payment approved it, not for one decided before. The row is
// locked before its status is read, so of two payments (or a payment and an approver) at once only one approves it.
// The membership code is loaded only when needed: the worker records payouts through this module
// and runs under plain Node, which can't load it (it imports through the @/ alias).
async function routePaidApplication(tx: ClubTransaction, actor: string, applicationId: string): Promise<"approved" | "other"> {
  const [{ ApplicationError }, { routeApplication }] = await Promise.all([import("../membership/applications.ts"), import("../membership/approvals.ts")]);
  try {
    if (!UUID.test(applicationId)) return "other";
    const [locked] = await tx.select({ status: application.status }).from(application)
      .where(and(eq(application.clubId, sql`current_setting('app.club_id', true)::uuid`), eq(application.id, applicationId)))
      .for("update");
    const before = locked?.status;
    if (before !== "submitted" && before !== "waiting_for_payment") return "other";
    return (await routeApplication(tx, actor, applicationId)) === "approved" ? "approved" : "other";
  } catch (error) {
    if (!(error instanceof ApplicationError && error.code === "notFound")) throw error;
    return "other";
  }
}
