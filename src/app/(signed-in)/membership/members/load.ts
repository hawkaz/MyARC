import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { householdMember, householdRule, person, type ClubTransaction } from "@/db";
import { getHousehold, getMemberRecord, getRosterPreference, listMembershipTerms, listMembershipTypes } from "@/lib/membership";
import { listLicenseFlags } from "@/lib/fcc/flags";
import { can } from "@/lib/permissions";
import { listPayments } from "@/lib/payments/refunds";

/**
 * What the member page shows: the person, their record, terms and current household, or null when
 * the viewer lacks membership.view or the person isn't in the club, and the payments they made. Contact details only for viewers with directory.viewAll.
 */
export async function loadMember(tx: ClubTransaction, clubId: string, viewerId: string, personId: string) {
  if (!(await can(tx, viewerId, "membership.view"))) return null;
  const [canManage, seesContact] = await Promise.all([
    can(tx, viewerId, "membership.manage"),
    // Contact details follow the roster's rule: only viewers who see every roster field see them here.
    can(tx, viewerId, "directory.viewAll"),
  ]);
  const details = await loadMemberDetails(tx, clubId, personId, seesContact);
  // License flags are notes for the managers (P1-15), so only the member page shows them.
  return details && { ...details, canManage, flags: await listLicenseFlags(tx, personId) };
}

/**
 * One person's name, record, terms, household and payments, with contact details when asked for:
 * no permission check, so callers decide who may see whom (the member page, or a member's own My membership page).
 */
export async function loadMemberDetails(tx: ClubTransaction, clubId: string, personId: string, seesContact: boolean) {
  const record = await getMemberRecord(tx, personId);
  if (!record) return null;
  const [found] = await tx
    .select({ name: person.name, email: person.email, phone: person.phone, address: person.address })
    .from(person)
    .where(and(eq(person.clubId, clubId), eq(person.id, personId)));
  const [terms, types] = await Promise.all([listMembershipTerms(tx, personId), listMembershipTypes(tx, { includeRetired: true })]);
  const contact = seesContact ? { email: found!.email, phone: found!.phone, address: found!.address, hidden: (await getRosterPreference(tx, personId))! } : null;
  const [membership] = await tx
    .select({ householdId: householdMember.householdId })
    .from(householdMember)
    .where(and(eq(householdMember.clubId, clubId), eq(householdMember.personId, personId), isNull(householdMember.removedAt)));
  const household = membership ? await getHousehold(tx, membership.householdId) : null;
  const ids = household?.members.map((member) => member.personId) ?? [];
  const names = ids.length
    ? await tx.select({ id: person.id, name: person.name }).from(person).where(and(eq(person.clubId, clubId), inArray(person.id, ids))).orderBy(asc(person.name))
    : [];
  const rules = household ? await tx.select({ id: householdRule.id, name: householdRule.name }).from(householdRule).where(eq(householdRule.clubId, clubId)) : [];
  const typeName = (id: string) => types.find((type) => type.id === id)?.name ?? "";
  const members = names.map(({ id, name }) => {
    const member = household!.members.find((row) => row.personId === id)!;
    return { id, name, primary: member.primary, rule: rules.find((rule) => rule.id === member.householdRuleId)?.name ?? "" };
  });
  return {
    name: found!.name,
    record,
    contact,
    terms: terms.map((term) => ({ ...term, typeName: typeName(term.membershipTypeId) })),
    household: household && { typeName: typeName(household.membershipTypeId), members },
    // The member's own payments and whether each was refunded (P1-09, docs/specs/refunds.md).
    payments: await listPayments(tx, { payerPersonId: personId }),
  };
}
