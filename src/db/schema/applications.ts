import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { householdRule, membershipType } from "./membership.ts";
import { person } from "./person.ts";

/** The kinds of extra question a club can ask on an application (docs/specs/applications.md). */
export const APPLICATION_FIELD_KINDS = ["text", "choice", "yes_no", "date"] as const;

/**
 * An extra question a club asks on applications for one membership type. Field definitions are
 * data: change them through src/lib/membership. A retired field stays so old answers keep their question.
 */
export const applicationField = pgTable(
  "application_field",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    label: text("label").notNull(),
    helpText: text("help_text").notNull().default(""),
    kind: text("kind", { enum: APPLICATION_FIELD_KINDS }).notNull(),
    choices: jsonb("choices").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("application_field_club_id_id_unique").on(t.clubId, t.id),
    check("application_field_kind", sql`${t.kind} in ('text', 'choice', 'yes_no', 'date')`),
    check("application_field_choices", sql`jsonb_typeof(${t.choices}) = 'array'`),
    index("application_field_type_idx").on(t.clubId, t.membershipTypeId, t.position),
    foreignKey({
      name: "application_field_type_fk",
      columns: [t.clubId, t.membershipTypeId],
      foreignColumns: [membershipType.clubId, membershipType.id],
    }).onDelete("restrict"),
    clubPolicy(),
  ],
);

/**
 * A parent or guardian's consent for an applicant under 13 (P1-20, docs/specs/youth-consent.md).
 * Before consent it holds only the child's date of birth, to decide the age, and the guardian's
 * contact details, to ask for consent. Only the link token's SHA-256 hash is stored.
 */
export const youthConsent = pgTable(
  "youth_consent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    dateOfBirth: date("date_of_birth", { mode: "string" }).notNull(),
    guardianName: text("guardian_name").notNull(),
    guardianEmail: text("guardian_email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    // When an application was sent with this consent; the link works no more.
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("youth_consent_club_id_id_unique").on(t.clubId, t.id),
    unique("youth_consent_token_hash_unique").on(t.tokenHash),
    index("youth_consent_expires_idx").on(t.clubId, t.expiresAt),
    clubPolicy(),
  ],
);

/** Where an application is (docs/specs/applications.md, "Statuses and transitions"). */
export const APPLICATION_STATUSES = [
  "draft",
  "submitted",
  "waiting_for_payment",
  "waiting_for_approval",
  "needs_information",
  "approved",
  "rejected",
] as const;
/** What the call sign lookup (#127) found; null when no call sign was given. */
export const LICENSE_LOOKUPS = ["found", "not_found"] as const;

/**
 * A request to join (glossary: Application). Holds only what the form and approval need;
 * the club's extra questions are in answers, keyed by application_field ID.
 */
export const application = pgTable(
  "application",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    status: text("status", { enum: APPLICATION_STATUSES }).notNull().default("draft"),
    name: text("name").notNull(),
    email: text("email").notNull(),
    callSign: text("call_sign"),
    licenseClass: text("license_class"),
    licenseExpiresOn: date("license_expires_on", { mode: "string" }),
    licenseLookup: text("license_lookup", { enum: LICENSE_LOOKUPS }),
    answers: jsonb("answers").$type<Record<string, string | boolean>>().notNull().default({}),
    // The amount due, set from the type's term rules on submission.
    priceCents: integer("price_cents"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    // The person approval created (docs/specs/approvals.md); null until approved.
    personId: uuid("person_id"),
    // When approvers were emailed about it waiting; null until then.
    approversNotifiedAt: timestamp("approvers_notified_at", { withTimezone: true }),
    // The guardian's consent an applicant under 13 applied with (docs/specs/youth-consent.md).
    youthConsentId: uuid("youth_consent_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("application_club_id_id_unique").on(t.clubId, t.id),
    check(
      "application_status",
      sql`${t.status} in ('draft', 'submitted', 'waiting_for_payment', 'waiting_for_approval', 'needs_information', 'approved', 'rejected')`,
    ),
    check("application_license_lookup", sql`${t.licenseLookup} is null or ${t.licenseLookup} in ('found', 'not_found')`),
    check("application_answers", sql`jsonb_typeof(${t.answers}) = 'object'`),
    check("application_price", sql`${t.priceCents} is null or ${t.priceCents} >= 0`),
    index("application_status_idx").on(t.clubId, t.status),
    foreignKey({
      name: "application_type_fk",
      columns: [t.clubId, t.membershipTypeId],
      foreignColumns: [membershipType.clubId, membershipType.id],
    }).onDelete("restrict"),
    foreignKey({ name: "application_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }).onDelete("restrict"),
    foreignKey({ name: "application_youth_consent_fk", columns: [t.clubId, t.youthConsentId], foreignColumns: [youthConsent.clubId, youthConsent.id] }).onDelete("restrict"),
    unique("application_youth_consent_unique").on(t.youthConsentId),
    clubPolicy(),
  ],
);

/**
 * An application's status history and messages, oldest first. Append-only: a trigger rejects
 * changes and removals. from_status and to_status are both null for a message alone.
 */
export const applicationEvent = pgTable(
  "application_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    applicationId: uuid("application_id").notNull(),
    actor: text("actor").notNull(),
    fromStatus: text("from_status", { enum: APPLICATION_STATUSES }),
    toStatus: text("to_status", { enum: APPLICATION_STATUSES }),
    message: text("message").notNull().default(""),
    fromApplicant: boolean("from_applicant").notNull().default(false),
    // The clock, not the transaction's start, so events in one transaction keep their order.
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    check("application_event_change", sql`(${t.toStatus} is not null) or (${t.fromStatus} is null and ${t.message} <> '')`),
    index("application_event_application_idx").on(t.clubId, t.applicationId, t.createdAt),
    foreignKey({
      name: "application_event_application_fk",
      columns: [t.clubId, t.applicationId],
      foreignColumns: [application.clubId, application.id],
    }).onDelete("restrict"),
    clubPolicy(),
  ],
);

/**
 * A household member listed on an application (docs/specs/application-household-members.md),
 * covered under one of the type's household rules. person_id is set when approval creates them.
 */
export const applicationHouseholdMember = pgTable(
  "application_household_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    applicationId: uuid("application_id").notNull(),
    householdRuleId: uuid("household_rule_id").notNull(),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    callSign: text("call_sign"),
    licenseClass: text("license_class"),
    licenseExpiresOn: date("license_expires_on", { mode: "string" }),
    licenseLookup: text("license_lookup", { enum: LICENSE_LOOKUPS }),
    personId: uuid("person_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("application_household_member_license_lookup", sql`${t.licenseLookup} is null or ${t.licenseLookup} in ('found', 'not_found')`),
    index("application_household_member_application_idx").on(t.clubId, t.applicationId, t.position),
    foreignKey({
      name: "application_household_member_application_fk",
      columns: [t.clubId, t.applicationId],
      foreignColumns: [application.clubId, application.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "application_household_member_rule_fk",
      columns: [t.clubId, t.householdRuleId],
      foreignColumns: [householdRule.clubId, householdRule.id],
    }).onDelete("restrict"),
    foreignKey({ name: "application_household_member_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }).onDelete("restrict"),
    clubPolicy(),
  ],
);
