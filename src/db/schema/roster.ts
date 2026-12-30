import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

/**
 * What a member hides from other members on the roster (P1-18, docs/specs/roster.md); at most one
 * row per person, and no row hides nothing. The board still sees hidden fields.
 */
export const rosterPreference = pgTable(
  "roster_preference",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    hideEmail: boolean("hide_email").notNull().default(false),
    hidePhone: boolean("hide_phone").notNull().default(false),
    hideAddress: boolean("hide_address").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("roster_preference_club_person_unique").on(t.clubId, t.personId),
    foreignKey({ name: "roster_preference_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);

/**
 * A change a member asked for to a detail the club reviews (P1-13, docs/specs/my-membership.md):
 * pending until the membership manager approves or rejects it, or a newer request withdraws it.
 */
export const memberChange = pgTable(
  "member_change",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    requestedByPersonId: uuid("requested_by_person_id").notNull(),
    field: text("field").notNull(),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    status: text("status").notNull().default("pending"),
    decidedByPersonId: uuid("decided_by_person_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("member_change_one_pending").on(t.clubId, t.personId, t.field).where(sql`${t.status} = 'pending'`),
    index("member_change_person_id_idx").on(t.personId),
    check("member_change_field", sql`${t.field} in ('name', 'phone', 'address', 'callSign')`),
    check("member_change_status", sql`${t.status} in ('pending', 'approved', 'rejected', 'withdrawn')`),
    check(
      "member_change_decision",
      sql`(${t.status} in ('approved', 'rejected')) = (${t.decidedByPersonId} is not null) and (${t.decidedByPersonId} is null) = (${t.decidedAt} is null)`,
    ),
    foreignKey({ name: "member_change_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "member_change_requester_fk", columns: [t.clubId, t.requestedByPersonId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "member_change_decider_fk", columns: [t.clubId, t.decidedByPersonId], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);
