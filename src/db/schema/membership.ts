import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { clubPolicy, CURRENT_CLUB_ID } from "../rls.ts";
import { clubIdColumn } from "./club.ts";
import { person } from "./person.ts";

import { APPROVAL_MODES, PRORATION_RULES, RENEWAL_MODELS } from "./membership-values.ts";

export { APPROVAL_MODES, PRORATION_RULES, RENEWAL_MODELS };

/**
 * A kind of membership the club offers (glossary: Membership type). Read and change types
 * through src/lib/membership; a retired type stays so past terms keep pointing at it.
 */
export const membershipType = pgTable(
  "membership_type",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    name: text("name").notNull(),
    priceCents: integer("price_cents").notNull(),
    // Null: the term never expires (life or honorary membership).
    termMonths: integer("term_months"),
    renewalModel: text("renewal_model", { enum: RENEWAL_MODELS }).notNull(),
    proration: text("proration", { enum: PRORATION_RULES }).notNull().default("none"),
    votes: boolean("votes").notNull(),
    eligibilityNotes: text("eligibility_notes").notNull().default(""),
    householdAllowed: boolean("household_allowed").notNull().default(false),
    approvalMode: text("approval_mode", { enum: APPROVAL_MODES }).notNull().default("manual"),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // (club_id, id) is unique so terms and applications can point at a type in their own club only.
  (t) => [
    unique("membership_type_club_id_name_unique").on(t.clubId, t.name),
    unique("membership_type_club_id_id_unique").on(t.clubId, t.id),
    check("membership_type_price", sql`${t.priceCents} >= 0`),
    check("membership_type_term_months", sql`${t.termMonths} is null or ${t.termMonths} between 1 and 120`),
    check("membership_type_renewal_model", sql`${t.renewalModel} in ('calendar_year', 'fiscal_year', 'anniversary')`),
    check("membership_type_proration", sql`${t.proration} in ('none', 'monthly')`),
    check(
      "membership_type_whole_years",
      sql`${t.renewalModel} = 'anniversary' or ${t.termMonths} is null or ${t.termMonths} % 12 = 0`,
    ),
    check("membership_type_approval_mode", sql`${t.approvalMode} in ('manual', 'automatic')`),
    check("membership_type_anniversary_not_prorated", sql`${t.renewalModel} <> 'anniversary' or ${t.proration} = 'none'`),
    clubPolicy(),
  ],
);

/** A term's place in its life: renewals (#139) move current terms to grace and then lapsed. */
export const TERM_STATUSES = ["pending", "active", "grace", "lapsed", "cancelled"] as const;

/**
 * A kind of household member a membership type allows, such as "Child": how many, what each
 * costs for a full term and whether each votes (docs/specs/members-and-households.md).
 */
export const householdRule = pgTable(
  "household_rule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    name: text("name").notNull(),
    maxMembers: integer("max_members").notNull(),
    priceCents: integer("price_cents").notNull(),
    votes: boolean("votes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("household_rule_type_name_unique").on(t.clubId, t.membershipTypeId, t.name),
    unique("household_rule_club_id_id_unique").on(t.clubId, t.id),
    unique("household_rule_club_type_id_unique").on(t.clubId, t.membershipTypeId, t.id),
    check("household_rule_max_members", sql`${t.maxMembers} between 1 and 20`),
    check("household_rule_price", sql`${t.priceCents} >= 0`),
    foreignKey({ name: "household_rule_type_fk", columns: [t.clubId, t.membershipTypeId], foreignColumns: [membershipType.clubId, membershipType.id] }),
    clubPolicy(),
  ],
);

/** People sharing one membership of one type (glossary: Household). */
export const household = pgTable(
  "household",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTypeId: uuid("membership_type_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("household_club_id_id_unique").on(t.clubId, t.id),
    foreignKey({ name: "household_type_fk", columns: [t.clubId, t.membershipTypeId], foreignColumns: [membershipType.clubId, membershipType.id] }),
    clubPolicy(),
  ],
);

/**
 * A person in a household. The primary member has no rule; the others have the rule they are
 * covered under. Leaving sets removed_at, and a person is in at most one household at a time.
 */
export const householdMember = pgTable(
  "household_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    householdId: uuid("household_id").notNull(),
    personId: uuid("person_id").notNull(),
    householdRuleId: uuid("household_rule_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("household_member_one_household").on(t.clubId, t.personId).where(sql`${t.removedAt} is null`),
    uniqueIndex("household_member_one_primary")
      .on(t.householdId)
      .where(sql`${t.removedAt} is null and ${t.householdRuleId} is null`),
    index("household_member_household_id_idx").on(t.householdId),
    foreignKey({ name: "household_member_household_fk", columns: [t.clubId, t.householdId], foreignColumns: [household.clubId, household.id] }),
    foreignKey({ name: "household_member_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "household_member_rule_fk", columns: [t.clubId, t.householdRuleId], foreignColumns: [householdRule.clubId, householdRule.id] }),
    clubPolicy(),
  ],
);

/**
 * One term of one person on one membership type (glossary: Term). end_date is the expiry date,
 * the last day covered; null never expires. price_cents is what the term was charged.
 */
export const membershipTerm = pgTable(
  "membership_term",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    membershipTypeId: uuid("membership_type_id").notNull(),
    householdRuleId: uuid("household_rule_id"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    status: text("status", { enum: TERM_STATUSES }).notNull(),
    priceCents: integer("price_cents").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("membership_term_club_id_id_unique").on(t.clubId, t.id),
    check("membership_term_status", sql`${t.status} in ('pending', 'active', 'grace', 'lapsed', 'cancelled')`),
    check("membership_term_price", sql`${t.priceCents} >= 0`),
    check("membership_term_dates", sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
    index("membership_term_person_id_idx").on(t.personId),
    index("membership_term_status_idx").on(t.clubId, t.status),
    foreignKey({ name: "membership_term_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    foreignKey({ name: "membership_term_type_fk", columns: [t.clubId, t.membershipTypeId], foreignColumns: [membershipType.clubId, membershipType.id] }),
    // A term's rule must be one of the term's own type.
    foreignKey({
      name: "membership_term_rule_fk",
      columns: [t.clubId, t.membershipTypeId, t.householdRuleId],
      foreignColumns: [householdRule.clubId, householdRule.membershipTypeId, householdRule.id],
    }),
    clubPolicy(),
  ],
);

/** What a renewal email is: a reminder before expiry, or the notice that the term lapsed. */
export const RENEWAL_NOTICE_KINDS = ["reminder", "lapse"] as const;

/**
 * One renewal email claimed for a term (P1-11, docs/specs/renewals.md): a reminder for one
 * interval, or the lapse notice. The unique key is what makes each email go out once.
 */
export const renewalNotice = pgTable(
  "renewal_notice",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTermId: uuid("membership_term_id").notNull(),
    kind: text("kind", { enum: RENEWAL_NOTICE_KINDS }).notNull(),
    // Null for the lapse notice; nulls not distinct, so a term has one lapse notice at most.
    daysBefore: integer("days_before"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("renewal_notice_once").on(t.clubId, t.membershipTermId, t.kind, t.daysBefore).nullsNotDistinct(),
    check("renewal_notice_kind", sql`${t.kind} in ('reminder', 'lapse')`),
    check(
      "renewal_notice_days",
      sql`(${t.kind} = 'reminder' and ${t.daysBefore} is not null and ${t.daysBefore} between 1 and 365) or (${t.kind} = 'lapse' and ${t.daysBefore} is null)`,
    ),
    foreignKey({ name: "renewal_notice_term_fk", columns: [t.clubId, t.membershipTermId], foreignColumns: [membershipTerm.clubId, membershipTerm.id] }),
    clubPolicy(),
  ],
);

/**
 * A one-click renewal link for one term (P1-12, docs/specs/renewal-links.md). Only the token's
 * SHA-256 hash is stored; the link works until expires_on and is used up when the term is renewed.
 */
export const renewalLink = pgTable(
  "renewal_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    membershipTermId: uuid("membership_term_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresOn: date("expires_on").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("renewal_link_token_hash_unique").on(t.tokenHash),
    index("renewal_link_term_idx").on(t.clubId, t.membershipTermId),
    foreignKey({ name: "renewal_link_term_fk", columns: [t.clubId, t.membershipTermId], foreignColumns: [membershipTerm.clubId, membershipTerm.id] }),
    clubPolicy(),
  ],
);

/** FCC operator class codes, as in fcc_license: Technician, General, Amateur Extra, Advanced, Novice, Technician Plus. */
export const LICENSE_CLASSES = ["T", "G", "E", "A", "N", "P"] as const;
export const LICENSE_STATES = ["active", "expired", "cancelled"] as const;
export const LICENSE_FLAG_KINDS = ["expired", "cancelled", "classChanged"] as const;

/**
 * A person's license details and ARRL membership (P1-14, docs/specs/member-record.md); at most
 * one row per person, and no row means an empty record. Change it through src/lib/membership.
 */
export const memberRecord = pgTable(
  "member_record",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    callSign: text("call_sign"),
    licenseClass: text("license_class", { enum: LICENSE_CLASSES }),
    licenseExpiresOn: date("license_expires_on"),
    arrlMember: boolean("arrl_member").notNull().default(false),
    // Null with arrl_member: a life membership, or one whose expiry isn't known.
    arrlExpiresOn: date("arrl_expires_on"),
    // Set by the FCC license check (rest of P1-15); null until it first runs for this person.
    fccRefreshedAt: timestamp("fcc_refreshed_at", { withTimezone: true }),
    // What the FCC data said at the last license check (docs/specs/license-flags.md); null before the first.
    licenseState: text("license_state", { enum: LICENSE_STATES }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("member_record_club_person_unique").on(t.clubId, t.personId),
    unique("member_record_club_call_sign_unique").on(t.clubId, t.callSign),
    check("member_record_call_sign", sql`${t.callSign} ~ '^[A-Z0-9/]{3,12}$'`),
    check("member_record_license_class", sql`${t.licenseClass} in ('T', 'G', 'E', 'A', 'N', 'P')`),
    check("member_record_license_state", sql`${t.licenseState} in ('active', 'expired', 'cancelled')`),
    check("member_record_arrl_expiry", sql`${t.arrlMember} or ${t.arrlExpiresOn} is null`),
    foreignKey({ name: "member_record_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);

/**
 * A license to follow up after an FCC check (P1-15, docs/specs/license-flags.md): it expired, was
 * cancelled or changed class. Kept after a manager clears it, with who cleared it and when.
 */
export const licenseFlag = pgTable(
  "license_flag",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: clubIdColumn().default(sql.raw(CURRENT_CLUB_ID)),
    personId: uuid("person_id").notNull(),
    callSign: text("call_sign").notNull(),
    kind: text("kind", { enum: LICENSE_FLAG_KINDS }).notNull(),
    previousClass: text("previous_class", { enum: LICENSE_CLASSES }),
    newClass: text("new_class", { enum: LICENSE_CLASSES }),
    flaggedAt: timestamp("flagged_at", { withTimezone: true }).notNull().defaultNow(),
    // When the email listing it was queued; null until then.
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
    clearedBy: text("cleared_by"),
  },
  (t) => [
    index("license_flag_person").on(t.clubId, t.personId),
    check("license_flag_kind", sql`${t.kind} in ('expired', 'cancelled', 'classChanged')`),
    check(
      "license_flag_classes",
      sql`(${t.kind} = 'classChanged' and ${t.previousClass} is not null and ${t.newClass} is not null) or (${t.kind} <> 'classChanged' and ${t.previousClass} is null and ${t.newClass} is null)`,
    ),
    check("license_flag_cleared", sql`${t.clearedBy} is null or ${t.clearedAt} is not null`),
    foreignKey({ name: "license_flag_person_fk", columns: [t.clubId, t.personId], foreignColumns: [person.clubId, person.id] }),
    clubPolicy(),
  ],
);
