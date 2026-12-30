// The roster and who sees which of its fields (P1-17, P1-18, docs/specs/roster.md). Every function
// runs inside the caller's withClub transaction; queries filter on the club too.
import { and, eq, sql, type SQL } from "drizzle-orm";
import { person, rosterPreference, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { can } from "../permissions/index.ts";
import { readSetting, SettingValueError, writeSetting } from "../settings/index.ts";
import { ROSTER_FIELDS, type RosterField, type RosterLevel } from "../settings/club-values.ts";
import { assertPerson, currentClub, fail } from "./households.ts";
import { currentMembers } from "./members.ts";

export type RosterVisibility = Record<RosterField, RosterLevel>;
export type RosterPreference = { hideEmail: boolean; hidePhone: boolean; hideAddress: boolean };
/** One member as a viewer sees them: only the fields the viewer may see; a hidden or empty value is null. */
export type RosterRow = Partial<Record<RosterField, string | null>> & { personId?: string };
export type Roster = { level: RosterLevel; fields: RosterField[]; rows: RosterRow[] };
/**
 * Who to list (docs/specs/roster-export.md): the shown membership type, a current status and a
 * household. Status and household need membership.view; the type needs that or a visible type field.
 */
export const ROSTER_FILTER_STATUSES = ["active", "grace"] as const;
export type RosterFilter = { membershipTypeId?: string; status?: (typeof ROSTER_FILTER_STATUSES)[number]; householdId?: string };

const RANK: Record<RosterLevel, number> = { public: 0, members: 1, board: 2 };
const PREFERENCES = ["hideEmail", "hidePhone", "hideAddress"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Each field's value in the roster query below. Members can hide the last three from everyone but the board.
const VALUES: Record<RosterField, SQL> = {
  name: sql`p.name`,
  callSign: sql`r.call_sign`,
  licenseClass: sql`r.license_class`,
  membershipType: sql`ty.name`,
  email: sql`p.email`,
  phone: sql`p.phone`,
  address: sql`p.address`,
};
const HIDE: Partial<Record<RosterField, SQL>> = { email: sql`rp.hide_email`, phone: sql`rp.hide_phone`, address: sql`rp.hide_address` };

export async function getRosterVisibility(tx: ClubTransaction): Promise<RosterVisibility> {
  return readSetting(tx, await currentClub(tx), "roster.visibility");
}

/** Saves who sees each field; audited as setting.update. */
export async function setRosterVisibility(tx: ClubTransaction, actor: string, visibility: RosterVisibility): Promise<void> {
  try {
    await writeSetting(tx, await currentClub(tx), "roster.visibility", visibility, actor);
  } catch (error) {
    if (error instanceof SettingValueError) fail("visibility", "invalid", "Each roster field needs public, members or board");
    throw error;
  }
}

/** What a person hides from other members; nothing hidden with no row; null for a person not in the club. */
export async function getRosterPreference(tx: ClubTransaction, personId: string): Promise<RosterPreference | null> {
  if (!UUID.test(personId)) return null;
  const clubId = await currentClub(tx);
  const exists = await assertPerson(tx, clubId, personId).then(
    () => true,
    () => false,
  );
  if (!exists) return null;
  const [row] = await tx
    .select({ hideEmail: rosterPreference.hideEmail, hidePhone: rosterPreference.hidePhone, hideAddress: rosterPreference.hideAddress })
    .from(rosterPreference)
    .where(and(eq(rosterPreference.clubId, clubId), eq(rosterPreference.personId, personId)));
  return row ?? { hideEmail: false, hidePhone: false, hideAddress: false };
}

/** Changes what a person hides, creating the row if needed, with one audit entry of what changed. */
export async function setRosterPreference(tx: ClubTransaction, actor: string, personId: string, changes: Partial<RosterPreference>): Promise<void> {
  const clubId = await currentClub(tx);
  await assertPerson(tx, clubId, personId);
  for (const key of PREFERENCES) if (key in changes && typeof changes[key] !== "boolean") fail(key, "invalid", "Must be yes or no");
  // Locking the row (or, before it exists, the person) serializes two changes to one person's choices.
  await tx.execute(sql`select id from person where club_id = ${clubId} and id = ${personId} for update`);
  const before = (await getRosterPreference(tx, personId))!;
  const next = { ...before, ...Object.fromEntries(PREFERENCES.filter((key) => key in changes).map((key) => [key, changes[key]])) };
  const changed = PREFERENCES.filter((key) => next[key] !== before[key]);
  if (!changed.length) return;
  await tx
    .insert(rosterPreference)
    .values({ clubId, personId, ...next })
    .onConflictDoUpdate({ target: [rosterPreference.clubId, rosterPreference.personId], set: { ...next, updatedAt: sql`now()` } });
  await recordAudit(tx, {
    actor,
    action: "rosterPreference.update",
    targetType: "roster_preference",
    targetId: personId,
    before: Object.fromEntries(changed.map((key) => [key, before[key]])),
    after: Object.fromEntries(changed.map((key) => [key, next[key]])),
  });
}

export type MemberContact = { phone: string | null; address: string | null };
export const MAX_PHONE_LENGTH = 40;
export const MAX_ADDRESS_LENGTH = 500;

/**
 * Changes a person's phone and address (free text the roster shows), with one audit entry of what
 * changed. Text is trimmed, an empty value is none, and an address keeps its line breaks as \n.
 */
export async function updateMemberContact(tx: ClubTransaction, actor: string, personId: string, changes: Partial<MemberContact>): Promise<void> {
  const clubId = await currentClub(tx);
  await assertPerson(tx, clubId, personId);
  const clean = (field: keyof MemberContact, max: number): string | null => {
    const value = changes[field];
    if (value !== null && value !== undefined && typeof value !== "string") fail(field, "invalid", "Must be text");
    const text = (value ?? "").replace(/\r\n?/g, "\n").trim();
    if (text.length > max) fail(field, "tooLong", `At most ${max} characters`);
    return text || null;
  };
  const [before] = await tx
    .select({ phone: person.phone, address: person.address })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)))
    .for("update");
  const next = { ...before! };
  if ("phone" in changes) next.phone = clean("phone", MAX_PHONE_LENGTH);
  if ("address" in changes) next.address = clean("address", MAX_ADDRESS_LENGTH);
  const changed = (["phone", "address"] as const).filter((key) => next[key] !== before![key]);
  if (!changed.length) return;
  await tx.update(person).set(next).where(and(eq(person.clubId, clubId), eq(person.id, personId)));
  await recordAudit(tx, {
    actor,
    action: "memberContact.update",
    targetType: "person",
    targetId: personId,
    before: Object.fromEntries(changed.map((key) => [key, before![key]])),
    after: Object.fromEntries(changed.map((key) => [key, next[key]])),
  });
}

/** board with directory.viewAll, members with directory.view, otherwise (and signed out) public. */
export async function rosterViewerLevel(tx: ClubTransaction, personId: string | null): Promise<RosterLevel> {
  if (!personId) return "public";
  if (await can(tx, personId, "directory.viewAll")) return "board";
  if (await can(tx, personId, "directory.view")) return "members";
  return "public";
}

/**
 * The current members as this viewer may see them. The query selects only the fields the viewer
 * may see, so nothing else leaves the database, and orders by the first of them.
 */
export async function rosterFor(tx: ClubTransaction, viewerPersonId: string | null, filter: RosterFilter = {}): Promise<Roster> {
  const clubId = await currentClub(tx);
  const level = await rosterViewerLevel(tx, viewerPersonId);
  const visibility = await getRosterVisibility(tx);
  const fields = ROSTER_FIELDS.filter((field) => RANK[level] >= RANK[visibility[field]]);
  const withIds = viewerPersonId !== null && (await can(tx, viewerPersonId, "membership.view"));
  const filters = rosterFilters(clubId, filter, withIds, fields);
  if (!fields.length) return { level, fields, rows: [] };
  const value = (field: RosterField) => {
    const hide = level === "board" ? undefined : HIDE[field];
    const shown = hide ? sql`case when coalesce(${hide}, false) then null else ${VALUES[field]} end` : VALUES[field];
    return sql`nullif(${shown}, '')`;
  };
  const columns = sql.join(
    fields.map((field) => sql`${value(field)} as ${sql.identifier(field)}`),
    sql`, `,
  );
  const anyValue = sql.join(
    fields.map((field) => sql`${value(field)} is not null`),
    sql` or `,
  );
  const { rows } = await tx.execute<Record<string, string | null>>(sql`
    with current_members as (${currentMembers(clubId)}),
    types as (
      select distinct on (t.person_id) t.person_id, mt.id, mt.name
      from membership_term t
      join membership_type mt on mt.club_id = t.club_id and mt.id = t.membership_type_id
      where t.club_id = ${clubId} and t.status in ('active', 'grace')
      order by t.person_id, mt.name)
    select p.id as "personId", ${columns}
    from current_members c
    join person p on p.club_id = ${clubId} and p.id = c.person_id
    left join member_record r on r.club_id = ${clubId} and r.person_id = p.id
    left join roster_preference rp on rp.club_id = ${clubId} and rp.person_id = p.id
    left join types ty on ty.person_id = p.id
    where (${anyValue})${filters}
    order by ${value(fields[0]!)} nulls last, p.id`);
  return {
    level,
    fields,
    rows: rows.map(({ personId, ...row }) => (withIds ? { personId: personId!, ...row } : row)),
  };
}

// The filter as extra conditions on the roster query. A filter the viewer may not use is refused,
// so it can't tell them anything the roster doesn't show.
function rosterFilters(clubId: string, filter: RosterFilter, membershipView: boolean, fields: RosterField[]): SQL {
  const { membershipTypeId, status, householdId } = filter;
  const conditions: SQL[] = [];
  if (membershipTypeId !== undefined) {
    if (!membershipView && !fields.includes("membershipType")) fail("filter", "notAllowed", "Filtering by membership type needs the type on the roster");
    if (typeof membershipTypeId !== "string" || !UUID.test(membershipTypeId)) fail("filter", "invalid", "Not a membership type");
    conditions.push(sql`ty.id = ${membershipTypeId}`);
  }
  if (status !== undefined || householdId !== undefined) {
    if (!membershipView) fail("filter", "notAllowed", "Filtering by status or household needs membership.view");
  }
  if (status !== undefined) {
    if (status !== "active" && status !== "grace") fail("filter", "invalid", "Status is active or grace");
    const active = sql`exists (select 1 from membership_term a where a.club_id = ${clubId} and a.person_id = p.id and a.status = 'active')`;
    conditions.push(status === "active" ? active : sql`not ${active}`);
  }
  if (householdId !== undefined) {
    if (typeof householdId !== "string" || !UUID.test(householdId)) fail("filter", "invalid", "Not a household");
    conditions.push(
      sql`exists (select 1 from household_member hm where hm.club_id = ${clubId} and hm.person_id = p.id and hm.household_id = ${householdId} and hm.removed_at is null)`,
    );
  }
  return sql.join(
    conditions.map((condition) => sql` and ${condition}`),
    sql``,
  );
}

export type RosterFilterOptions = {
  /** The types the roster shows for its members (each member's first current type by name), by name; null when the viewer may not filter by type. */
  types: { id: string; name: string }[] | null;
  /** Whether the viewer may filter by status and household. */
  statusAndHousehold: boolean;
  /** Households with a current member, named by their primary member; empty without the permission. */
  households: { id: string; name: string }[];
};

/**
 * The filters this viewer may use on the roster, with their choices (docs/specs/roster-export.md). The
 * filter's chosen type stays a choice even when no member holds it now, so the form shows it.
 */
export async function rosterFilterOptions(tx: ClubTransaction, viewerPersonId: string | null, chosenTypeId?: string): Promise<RosterFilterOptions> {
  const clubId = await currentClub(tx);
  const membershipView = viewerPersonId !== null && (await can(tx, viewerPersonId, "membership.view"));
  const { fields } = membershipView ? { fields: ROSTER_FIELDS } : await rosterFields(tx, viewerPersonId);
  const types = membershipView || fields.includes("membershipType")
    ? (
        await tx.execute<{ id: string; name: string }>(sql`
          select ty.id, ty.name from (
            select distinct on (t.person_id) mt.id, mt.name
            from membership_term t
            join membership_type mt on mt.club_id = t.club_id and mt.id = t.membership_type_id
            where t.club_id = ${clubId} and t.status in ('active', 'grace')
            order by t.person_id, mt.name) ty
            union
            select id, name from membership_type where club_id = ${clubId} and id::text = ${chosenTypeId ?? ""}
          order by name, id`)
      ).rows
    : null;
  if (!membershipView) return { types, statusAndHousehold: false, households: [] };
  const { rows: households } = await tx.execute<{ id: string; name: string }>(sql`
    with current_members as (${currentMembers(clubId)})
    select h.id, p.name
    from household h
    join household_member pm on pm.club_id = h.club_id and pm.household_id = h.id and pm.removed_at is null and pm.household_rule_id is null
    join person p on p.club_id = h.club_id and p.id = pm.person_id
    where h.club_id = ${clubId}
      and exists (select 1 from household_member hm join current_members c on c.person_id = hm.person_id
        where hm.club_id = ${clubId} and hm.household_id = h.id and hm.removed_at is null)
    order by p.name, h.id`);
  return { types, statusAndHousehold: true, households };
}

async function rosterFields(tx: ClubTransaction, viewerPersonId: string | null): Promise<{ fields: readonly RosterField[] }> {
  const level = await rosterViewerLevel(tx, viewerPersonId);
  const visibility = await getRosterVisibility(tx);
  return { fields: ROSTER_FIELDS.filter((field) => RANK[level] >= RANK[visibility[field]]) };
}
