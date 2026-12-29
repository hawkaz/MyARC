// Refunds started in the app, and the payment list (P1-09, docs/specs/refunds.md). Server code
// only, and not exported from ./index.ts, as it uses the @/ alias (see manual.ts). A refund is a
// new refund row against its payment, never an edit (ADR 0008).
import { sql } from "drizzle-orm";
import { refundRequest, type ClubTransaction } from "@/db";
import { recordAudit } from "@/lib/audit";
import { clubDate } from "@/lib/membership/rules";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import { connectedCredentials } from "./checkout.ts";
import { MANUAL_METHODS, MAX_REFERENCE, noonOn } from "./manual.ts";
import type { PaymentProvider } from "./provider.ts";
import { providers as registered } from "./providers.ts";
import { recordEvent } from "./record.ts";

export type RefundInput = {
  /** A UUID made when the form is shown; the same key refunds once however often it's sent. */
  key: string;
  paymentId: string;
  amountCents: number;
  /** For a refund by hand only: how the money went back, a reference and the club's date (YYYY-MM-DD). */
  method?: string;
  reference?: string;
  refundedOn?: string;
};
export type RefundField = "amountCents" | "method" | "reference" | "refundedOn";
export type RefundResult = { outcome: "refunded" | "requested" | "duplicate" };

export class RefundError extends Error {
  override name = "RefundError";
  constructor(
    readonly reason: "forbidden" | "invalid" | "notFound" | "tooMuch" | "notConnected" | "failed",
    readonly fields: RefundField[] = [],
  ) {
    super(fields.length > 0 ? `${reason}: ${fields.join(", ")}` : reason);
  }

  get field(): RefundField | undefined {
    return this.fields[0];
  }
}

type Options = { providers?: Readonly<Record<string, PaymentProvider>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const currentClub = async (tx: ClubTransaction) => (await tx.execute<{ id: string }>(sql`select current_setting('app.club_id', true) as id`)).rows[0]!.id;

// Refunds stored, and refunds asked of a processor in the last PENDING_DAYS whose webhook hasn't
// stored them yet. A refund the processor later fails is never stored, so it stops counting after
// that; the processor itself still refuses a refund over what is left.
export const PENDING_DAYS = 14;
const refundedSql = (p: string) =>
  sql.raw(`coalesce((select sum(r.amount_cents) from refund r where r.club_id = ${p}.club_id and r.payment_id = ${p}.id), 0)`);
const pendingSql = (p: string) =>
  sql.raw(`coalesce((select sum(q.amount_cents) from refund_request q where q.club_id = ${p}.club_id and q.payment_id = ${p}.id and q.method = 'processor'
    and q.created_at > now() - interval '${PENDING_DAYS} days' and not exists (select 1 from refund r where r.club_id = q.club_id and r.payment_id = q.payment_id and r.provider_refund_id = q.provider_refund_id)), 0)`);

function validDate(date: string): boolean {
  if (!DATE.test(date)) return false;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/**
 * Refunds all or part of a payment for actorPersonId, who needs finance.post. A processor payment
 * is refunded through its adapter (the webhook then stores the refund); any other is recorded by
 * hand at once. Throws RefundError, recording nothing, for a refusal. Call it inside withClub.
 */
export async function refundPayment(tx: ClubTransaction, actorPersonId: string, input: RefundInput, { providers = registered }: Options = {}): Promise<RefundResult> {
  if (!(await can(tx, actorPersonId, "finance.post"))) throw new RefundError("forbidden");
  if (!UUID.test(input.key)) throw new RefundError("invalid");
  if (!UUID.test(input.paymentId)) throw new RefundError("notFound");
  const clubId = await currentClub(tx);
  // Locked first, so a second refund of this payment waits here, then reads the first one's rows
  // in the statements below (each sees what was committed before it started).
  const { rows: locked } = await tx.execute(sql`select 1 from payment where club_id = ${clubId} and id = ${input.paymentId} for update`);
  if (locked.length === 0) throw new RefundError("notFound");
  const { rows: sent } = await tx.execute(sql`select 1 from refund_request where club_id = ${clubId} and key = ${input.key}`);
  if (sent.length > 0) return { outcome: "duplicate" };
  const { rows } = await tx.execute<{ id: string; provider: string; provider_payment_id: string; gross: string; paid_at: string; refunded: string; pending: string }>(sql`
    select p.id, p.provider, p.provider_payment_id, p.gross_cents as gross, p.paid_at, ${refundedSql("p")} as refunded, ${pendingSql("p")} as pending
    from payment p where p.club_id = ${clubId} and p.id = ${input.paymentId}`);
  const paid = rows[0]!;
  const adapter = Object.hasOwn(providers, paid.provider) ? providers[paid.provider] : undefined;
  const timeZone = await readSetting(tx, clubId, "club.timeZone");

  // One refusal naming every wrong field, so a form can list them all at once.
  const wrong: RefundField[] = [];
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1) wrong.push("amountCents");
  if (!adapter) {
    const method = input.method ?? "";
    const reference = (input.reference ?? "").trim();
    const refundedOn = input.refundedOn ?? "";
    const known = (MANUAL_METHODS as readonly string[]).includes(method);
    if (!known) wrong.push("method");
    if (reference.length > MAX_REFERENCE || (known && method !== "cash" && reference.length === 0)) wrong.push("reference");
    if (!validDate(refundedOn) || refundedOn > clubDate(new Date(), timeZone) || refundedOn < clubDate(new Date(paid.paid_at), timeZone)) wrong.push("refundedOn");
  }
  if (wrong.length > 0) throw new RefundError("invalid", wrong);
  if (input.amountCents > Number(paid.gross) - Number(paid.refunded) - Number(paid.pending)) throw new RefundError("tooMuch", ["amountCents"]);

  if (adapter) {
    const choice = (await connectedCredentials(tx, clubId, providers)).find(({ provider }) => provider.name === adapter.name);
    if (!choice) throw new RefundError("notConnected");
    let providerRefundId: string;
    try {
      ({ providerRefundId } = await adapter.refund(choice.credentials, { providerPaymentId: paid.provider_payment_id, amountCents: input.amountCents, idempotencyKey: input.key }));
    } catch (error) {
      console.error(`The refund through ${adapter.name} failed: ${error instanceof Error ? error.name : "unknown error"}`);
      throw new RefundError("failed");
    }
    await tx.insert(refundRequest).values({ paymentId: paid.id, key: input.key, amountCents: input.amountCents, method: "processor", providerRefundId, requestedByPersonId: actorPersonId });
    await recordAudit(tx, { actor: actorPersonId, action: "refund.requested", targetType: "payment", targetId: paid.id, after: { amountCents: input.amountCents, providerRefundId } });
    return { outcome: "requested" };
  }

  const outcome = await recordEvent(
    tx,
    paid.provider,
    {
      kind: "refund",
      eventId: `manual-refund-${input.key}`,
      type: "manual.refunded",
      providerPaymentId: paid.provider_payment_id,
      providerRefundId: input.key,
      amountCents: input.amountCents,
      feeReturnedCents: 0,
      refundedAt: noonOn(input.refundedOn!, timeZone),
    },
    { actor: actorPersonId },
  );
  if (outcome !== "recorded") return { outcome: "duplicate" };
  await tx.insert(refundRequest).values({
    paymentId: paid.id,
    key: input.key,
    amountCents: input.amountCents,
    method: input.method!,
    reference: (input.reference ?? "").trim(),
    providerRefundId: input.key,
    requestedByPersonId: actorPersonId,
  });
  return { outcome: "refunded" };
}

export type PaymentStatus = "paid" | "partlyRefunded" | "refunded";
export const PAYMENT_STATUSES: readonly PaymentStatus[] = ["paid", "partlyRefunded", "refunded"];
export type PaymentFilters = { from?: string; to?: string; provider?: string; status?: PaymentStatus; payerPersonId?: string; paymentId?: string };
export type PaymentRow = {
  id: string;
  paidAt: Date;
  provider: string;
  payerName: string | null;
  payerPersonId: string | null;
  purposeType: string;
  currency: string;
  grossCents: number;
  feeCents: number;
  netCents: number;
  refundedCents: number;
  pendingCents: number;
  status: PaymentStatus;
};
export type PayoutRow = { id: string; provider: string; currency: string; amountCents: number; arrivedAt: Date };

export const LIST_LIMIT = 200;

// The club's calendar date of a column, for the date filters.
const dateFilters = (column: string, timeZone: string, { from, to }: PaymentFilters) => [
  ...(from && validDate(from) ? [sql`(${sql.raw(column)} at time zone ${timeZone})::date >= ${from}::date`] : []),
  ...(to && validDate(to) ? [sql`(${sql.raw(column)} at time zone ${timeZone})::date <= ${to}::date`] : []),
];

/** Payments newest first, at most LIST_LIMIT + 1 (so a caller can tell there are more), with what was refunded and is pending. */
export async function listPayments(tx: ClubTransaction, filters: PaymentFilters = {}): Promise<PaymentRow[]> {
  const clubId = await currentClub(tx);
  const timeZone = await readSetting(tx, clubId, "club.timeZone");
  const where = [
    sql`p.club_id = ${clubId}`,
    ...dateFilters("p.paid_at", timeZone, filters),
    ...(filters.provider ? [sql`p.provider = ${filters.provider}`] : []),
    ...(filters.payerPersonId && UUID.test(filters.payerPersonId) ? [sql`p.payer_person_id = ${filters.payerPersonId}`] : []),
    ...(filters.paymentId ? [UUID.test(filters.paymentId) ? sql`p.id = ${filters.paymentId}` : sql`false`] : []),
  ];
  const status = filters.status && PAYMENT_STATUSES.includes(filters.status) ? filters.status : undefined;
  const { rows } = await tx.execute<{
    id: string; paid_at: string; provider: string; payer_name: string | null; payer_person_id: string | null; purpose_type: string; currency: string;
    gross: string; fee: string; net: string; refunded: string; pending: string; status: PaymentStatus;
  }>(sql`
    select * from (
      select l.*, case when l.refunded = 0 then 'paid' when l.refunded < l.gross then 'partlyRefunded' else 'refunded' end as status from (
        select p.id, p.paid_at, p.provider, coalesce(pe.name, m.payer_name) as payer_name, p.payer_person_id, p.purpose_type, p.currency,
          p.gross_cents as gross, p.fee_cents as fee, p.net_cents as net, ${refundedSql("p")} as refunded, ${pendingSql("p")} as pending
        from payment p
        left join person pe on pe.club_id = p.club_id and pe.id = p.payer_person_id
        left join manual_payment m on m.club_id = p.club_id and m.payment_id = p.id
        where ${sql.join(where, sql` and `)}
      ) l
    ) s
    ${status ? sql`where s.status = ${status}` : sql``}
    order by s.paid_at desc, s.id
    limit ${LIST_LIMIT + 1}`);
  return rows.map((r) => ({
    id: r.id,
    paidAt: new Date(r.paid_at),
    provider: r.provider,
    payerName: r.payer_name,
    payerPersonId: r.payer_person_id,
    purposeType: r.purpose_type,
    currency: r.currency,
    grossCents: Number(r.gross),
    feeCents: Number(r.fee),
    netCents: Number(r.net),
    refundedCents: Number(r.refunded),
    pendingCents: Number(r.pending),
    status: r.status,
  }));
}

/** Payouts newest first, at most LIST_LIMIT + 1, filtered by the club's dates of arrival and the provider. */
export async function listPayouts(tx: ClubTransaction, filters: PaymentFilters = {}): Promise<PayoutRow[]> {
  const clubId = await currentClub(tx);
  const timeZone = await readSetting(tx, clubId, "club.timeZone");
  const where = [sql`o.club_id = ${clubId}`, ...dateFilters("o.arrived_at", timeZone, filters), ...(filters.provider ? [sql`o.provider = ${filters.provider}`] : [])];
  const { rows } = await tx.execute<{ id: string; provider: string; currency: string; amount: string; arrived_at: string }>(sql`
    select o.id, o.provider, o.currency, o.amount_cents as amount, o.arrived_at from payout o
    where ${sql.join(where, sql` and `)} order by o.arrived_at desc, o.id limit ${LIST_LIMIT + 1}`);
  return rows.map((r) => ({ id: r.id, provider: r.provider, currency: r.currency, amountCents: Number(r.amount), arrivedAt: new Date(r.arrived_at) }));
}
