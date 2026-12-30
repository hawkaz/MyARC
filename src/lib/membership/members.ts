// Membership terms, roster counts and the voter list (P1-02, docs/specs/members-and-households.md).
// Every function runs inside the caller's withClub transaction; queries filter on the club too.
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { household, householdMember, householdRule, membershipTerm, TERM_STATUSES, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { readSetting } from "../settings/index.ts";
import { assertPerson, currentClub, fail, offeredType } from "./households.ts";
import { termFor, type Term } from "./terms.ts";

export type TermStatus = (typeof TERM_STATUSES)[number];
export type MembershipTerm = typeof membershipTerm.$inferSelect;
export type RosterCounts = { members: number; voting: number; nonVoting: number; households: number };

/** The statuses a term can move to from each status; lapsed and cancelled are final. */
const NEXT: Record<TermStatus, readonly TermStatus[]> = {
  pending: ["active", "cancelled"],
  active: ["grace", "lapsed", "cancelled"],
  grace: ["active", "lapsed", "cancelled"],
  lapsed: [],
  cancelled: [],
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a new term would be: its dates, price and household rule, worked out as createMembershipTerm does. */
export type TermQuote = { membershipTypeId: string; householdRuleId: string | null; startDate: string; endDate: string | null; priceCents: number };

/**
 * Works out the term a person would get on a type for a join date (YYYY-MM-DD), without storing
 * it. A current household member of a household of this type is charged their rule's price.
 */
export async function quoteTerm(tx: ClubTransaction, input: { personId: string; membershipTypeId: string; joinDate: string }): Promise<TermQuote> {
  const clubId = await currentClub(tx);
  const type = await offeredType(tx, clubId, input.membershipTypeId);
  await assertPerson(tx, clubId, input.personId);
  const [rule] = await tx
    .select({ id: householdRule.id, priceCents: householdRule.priceCents })
    .from(householdMember)
    .innerJoin(household, and(eq(household.clubId, householdMember.clubId), eq(household.id, householdMember.householdId)))
    .innerJoin(householdRule, and(eq(householdRule.clubId, householdMember.clubId), eq(householdRule.id, householdMember.householdRuleId)))
    .where(
      and(
        eq(householdMember.clubId, clubId),
        eq(householdMember.personId, input.personId),
        isNull(householdMember.removedAt),
        eq(household.membershipTypeId, type.id),
      ),
    );
  const fiscalYearStart = await readSetting(tx, clubId, "club.fiscalYearStart");
  let term: Term;
  try {
    term = termFor({ ...type, priceCents: rule?.priceCents ?? type.priceCents }, input.joinDate, fiscalYearStart);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    fail("joinDate", "invalid", "The join date must be a calendar date (YYYY-MM-DD)");
  }
  return { membershipTypeId: type.id, householdRuleId: rule?.id ?? null, startDate: term.start, endDate: term.end, priceCents: term.priceCents };
}

/**
 * Adds a term for a join date (YYYY-MM-DD) with the type's term rules. A current household
 * member of a household of this type is charged their rule's price, and the rule is stored.
 */
export async function createMembershipTerm(
  tx: ClubTransaction,
  actor: string,
  input: { personId: string; membershipTypeId: string; joinDate: string; status?: "pending" | "active" },
): Promise<string> {
  const status = input.status ?? "pending";
  if (status !== "pending" && status !== "active") fail("status", "unknown", "A new term is pending or active");
  const clubId = await currentClub(tx);
  const quote = await quoteTerm(tx, input);
  const values = { personId: input.personId, ...quote, status };
  const [created] = await tx
    .insert(membershipTerm)
    .values({ ...values, clubId })
    .returning({ id: membershipTerm.id });
  await recordAudit(tx, { actor, action: "membershipTerm.create", targetType: "membership_term", targetId: created!.id, after: values });
  return created!.id;
}

/** Moves a term to another status, if that move is allowed, and audits it. */
export async function setMembershipTermStatus(tx: ClubTransaction, actor: string, id: string, status: TermStatus): Promise<void> {
  const clubId = await currentClub(tx);
  const [current] = UUID.test(id)
    ? await tx
        .select({ status: membershipTerm.status })
        .from(membershipTerm)
        .where(and(eq(membershipTerm.clubId, clubId), eq(membershipTerm.id, id)))
        .for("update")
    : [];
  if (!current) fail("id", "notFound", "The term is not in this club");
  if (!NEXT[current.status].includes(status)) fail("status", "notAllowed", `A ${current.status} term can't become ${status}`);
  await tx
    .update(membershipTerm)
    .set({ status, updatedAt: sql`now()` })
    .where(and(eq(membershipTerm.clubId, clubId), eq(membershipTerm.id, id)));
  await recordAudit(tx, {
    actor,
    action: "membershipTerm.status",
    targetType: "membership_term",
    targetId: id,
    before: { status: current.status },
    after: { status },
  });
}

/** A person's terms, newest first. */
export async function listMembershipTerms(tx: ClubTransaction, personId: string): Promise<MembershipTerm[]> {
  if (!UUID.test(personId)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(membershipTerm)
    .where(and(eq(membershipTerm.clubId, clubId), eq(membershipTerm.personId, personId)))
    .orderBy(desc(membershipTerm.startDate), desc(membershipTerm.createdAt));
}

// One row per person with a current (active or grace) term; votes when any current term votes.
// A term votes by its household rule, or by its type when it has no rule.
export const currentMembers = (clubId: string) => sql`
  select t.person_id, bool_or(coalesce(r.votes, mt.votes)) as votes
  from membership_term t
  join membership_type mt on mt.club_id = t.club_id and mt.id = t.membership_type_id
  left join household_rule r on r.club_id = t.club_id and r.id = t.household_rule_id
  where t.club_id = ${clubId} and t.status in ('active', 'grace')
  group by t.person_id`;

/**
 * How many people have a current term and how many of them vote; and how many households have
 * a current member whose term is of the household's type.
 */
export async function rosterCounts(tx: ClubTransaction): Promise<RosterCounts> {
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<{ members: number; voting: number; households: number }>(sql`
    with current_members as (${currentMembers(clubId)})
    select
      count(*)::int as members,
      count(*) filter (where c.votes)::int as voting,
      (select count(distinct hm.household_id)::int
        from household_member hm
        join household h on h.club_id = hm.club_id and h.id = hm.household_id
        join membership_term t on t.club_id = hm.club_id and t.person_id = hm.person_id and t.membership_type_id = h.membership_type_id
        where hm.club_id = ${clubId} and hm.removed_at is null and t.status in ('active', 'grace')) as households
    from current_members c`);
  const { members, voting, households } = rows[0]!;
  return { members, voting, nonVoting: members - voting, households };
}

/** The people with a current voting term, by name. */
export async function voterList(tx: ClubTransaction): Promise<{ personId: string; name: string }[]> {
  const clubId = await currentClub(tx);
  const { rows } = await tx.execute<{ personId: string; name: string }>(sql`
    with current_members as (${currentMembers(clubId)})
    select p.id as "personId", p.name
    from current_members c
    join person p on p.club_id = ${clubId} and p.id = c.person_id
    where c.votes
    order by p.name, p.id`);
  return rows;
}
