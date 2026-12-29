import { sql } from "drizzle-orm";
import { bigint, check, foreignKey, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

// Payments, refunds and payouts (P1-07, P1-09, docs/specs/payments-core.md). All four tables are
// append-only: a trigger rejects UPDATE, DELETE and TRUNCATE (ADR 0008). Write them only with
// recordEvent from src/lib/payments, or, for imported history with provider "import", with
// storeImportedPayments from src/lib/membership/import-payments-run.ts.

const cents = (name: string) => bigint(name, { mode: "number" }).notNull();
const at = (name: string) => timestamp(name, { withTimezone: true }).notNull();
const provider = () => text("provider").notNull();
const currency = () => text("currency").notNull().default("USD");
const clubId = () => clubIdColumn().default(sql.raw(CURRENT_CLUB_ID));

/** One payment a processor reports, with gross, processor fee and net. */
export const payment = pgTable(
  "payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    provider: provider(),
    providerPaymentId: text("provider_payment_id").notNull(),
    payerPersonId: uuid("payer_person_id"),
    purposeType: text("purpose_type").notNull(),
    purposeId: text("purpose_id"),
    currency: currency(),
    grossCents: cents("gross_cents"),
    feeCents: cents("fee_cents"),
    netCents: cents("net_cents"),
    paidAt: at("paid_at"),
    createdAt: at("created_at").defaultNow(),
  },
  (t) => [
    unique("payment_provider_id_unique").on(t.clubId, t.provider, t.providerPaymentId),
    unique("payment_club_id_id_unique").on(t.clubId, t.id),
    check("payment_provider_name", sql`${t.provider} ~ '^[a-z][a-z0-9_]{0,31}$'`),
    check("payment_currency_code", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("payment_amounts", sql`${t.grossCents} > 0 and ${t.feeCents} >= 0 and ${t.netCents} = ${t.grossCents} - ${t.feeCents}`),
    index("payment_payer_person_id_idx").on(t.payerPersonId),
    foreignKey({ name: "payment_payer_fk", columns: [t.clubId, t.payerPersonId], foreignColumns: [person.clubId, person.id] }).onDelete("restrict"),
    clubPolicy(),
  ],
);

/** A full or partial refund of one payment. Net is what leaves the processor's clearing account. */
export const refund = pgTable(
  "refund",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    paymentId: uuid("payment_id").notNull(),
    providerRefundId: text("provider_refund_id").notNull(),
    amountCents: cents("amount_cents"),
    feeReturnedCents: cents("fee_returned_cents").default(0),
    netCents: cents("net_cents"),
    refundedAt: at("refunded_at"),
    createdAt: at("created_at").defaultNow(),
  },
  (t) => [
    unique("refund_provider_id_unique").on(t.clubId, t.paymentId, t.providerRefundId),
    check(
      "refund_amounts",
      sql`${t.amountCents} > 0 and ${t.feeReturnedCents} >= 0 and ${t.netCents} = ${t.amountCents} - ${t.feeReturnedCents}`,
    ),
    foreignKey({ name: "refund_payment_fk", columns: [t.clubId, t.paymentId], foreignColumns: [payment.clubId, payment.id] }).onDelete("restrict"),
    clubPolicy(),
  ],
);

/** A transfer from a processor to the club's bank account; negative when the processor takes money back. */
export const payout = pgTable(
  "payout",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    provider: provider(),
    providerPayoutId: text("provider_payout_id").notNull(),
    currency: currency(),
    amountCents: cents("amount_cents"),
    arrivedAt: at("arrived_at"),
    createdAt: at("created_at").defaultNow(),
  },
  (t) => [
    unique("payout_provider_id_unique").on(t.clubId, t.provider, t.providerPayoutId),
    check("payout_provider_name", sql`${t.provider} ~ '^[a-z][a-z0-9_]{0,31}$'`),
    check("payout_currency_code", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("payout_amount", sql`${t.amountCents} <> 0`),
    clubPolicy(),
  ],
);

/** One webhook event handled. The unique key makes a replayed event a no-op. No payload is kept. */
export const paymentEvent = pgTable(
  "payment_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    provider: provider(),
    providerEventId: text("provider_event_id").notNull(),
    eventType: text("event_type").notNull(),
    outcome: text("outcome").notNull(),
    receivedAt: at("received_at").defaultNow(),
  },
  (t) => [
    unique("payment_event_provider_id_unique").on(t.clubId, t.provider, t.providerEventId),
    check("payment_event_outcome", sql`${t.outcome} in ('recorded', 'duplicate', 'ignored')`),
    clubPolicy(),
  ],
);

/** What a processor would otherwise know about a Zelle, cash or check payment (P1-08, docs/specs/manual-payments.md). Append-only. */
export const manualPayment = pgTable(
  "manual_payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    paymentId: uuid("payment_id").notNull(),
    payerName: text("payer_name").notNull(),
    reference: text("reference").notNull().default(""),
    recordedByPersonId: uuid("recorded_by_person_id").notNull(),
    createdAt: at("created_at").defaultNow(),
  },
  (t) => [
    unique("manual_payment_payment_unique").on(t.clubId, t.paymentId),
    check("manual_payment_payer_name", sql`char_length(${t.payerName}) between 1 and 200`),
    check("manual_payment_reference", sql`char_length(${t.reference}) <= 100`),
    foreignKey({ name: "manual_payment_payment_fk", columns: [t.clubId, t.paymentId], foreignColumns: [payment.clubId, payment.id] }).onDelete("restrict"),
    foreignKey({ name: "manual_payment_recorded_by_fk", columns: [t.clubId, t.recordedByPersonId], foreignColumns: [person.clubId, person.id] }).onDelete("restrict"),
    clubPolicy(),
  ],
);

/** A refund someone started in the app (P1-09, docs/specs/refunds.md): who asked, how the money goes back, and the processor's refund ID. Append-only. */
export const refundRequest = pgTable(
  "refund_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubId(),
    paymentId: uuid("payment_id").notNull(),
    key: uuid("key").notNull(),
    amountCents: cents("amount_cents"),
    method: text("method").notNull(),
    reference: text("reference").notNull().default(""),
    providerRefundId: text("provider_refund_id").notNull(),
    requestedByPersonId: uuid("requested_by_person_id").notNull(),
    createdAt: at("created_at").defaultNow(),
  },
  (t) => [
    unique("refund_request_key_unique").on(t.clubId, t.key),
    check("refund_request_amount", sql`${t.amountCents} > 0`),
    check("refund_request_method", sql`${t.method} in ('processor', 'zelle', 'cash', 'check')`),
    check("refund_request_reference", sql`char_length(${t.reference}) <= 100`),
    index("refund_request_payment_id_idx").on(t.paymentId),
    foreignKey({ name: "refund_request_payment_fk", columns: [t.clubId, t.paymentId], foreignColumns: [payment.clubId, payment.id] }).onDelete("restrict"),
    foreignKey({ name: "refund_request_requested_by_fk", columns: [t.clubId, t.requestedByPersonId], foreignColumns: [person.clubId, person.id] }).onDelete("restrict"),
    clubPolicy(),
  ],
);
