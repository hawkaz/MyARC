import { sql } from "drizzle-orm";
import { check, date, foreignKey, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { payment } from "./payments.ts";
import { person } from "./person.ts";

/** How a recipient hears about payments (P1-10, docs/specs/payment-notifications.md): an email per payment or a daily summary. */
export const PAYMENT_NOTICE_MODES = ["each", "daily"] as const;
export type PaymentNoticeMode = (typeof PAYMENT_NOTICE_MODES)[number];

/** One person's choice of how they hear about payments; no row means an email per payment. */
export const paymentNoticeChoice = pgTable(
  "payment_notice_choice",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    mode: text("mode", { enum: PAYMENT_NOTICE_MODES }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("payment_notice_choice_person_unique").on(t.clubId, t.personId),
    check("payment_notice_choice_mode", sql`${t.mode} in ('each', 'daily')`),
    foreignKey({ name: "payment_notice_choice_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);

/**
 * One payment email claimed for a recipient: about one payment, or the summary of one club
 * calendar date. The unique key is what makes each email go out once.
 */
export const paymentNotice = pgTable(
  "payment_notice",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    paymentId: uuid("payment_id"),
    summaryDate: date("summary_date"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("payment_notice_once").on(t.clubId, t.personId, t.paymentId, t.summaryDate).nullsNotDistinct(),
    check("payment_notice_one_kind", sql`(${t.paymentId} is null) <> (${t.summaryDate} is null)`),
    foreignKey({ name: "payment_notice_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "payment_notice_payment_fk", columns: [t.clubId, t.paymentId], foreignColumns: [payment.clubId, payment.id] }),
    clubPolicy(),
  ],
);
