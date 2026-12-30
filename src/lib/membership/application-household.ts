// Household members listed on an application (P1-02, docs/specs/application-household-members.md).
// Checked and stored inside the caller's withClub transaction, priced at submission and made into
// people, household places and terms on approval (approvals.ts).
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { applicationHouseholdMember, householdRule, LICENSE_LOOKUPS, type ClubTransaction } from "@/db";
import { checkAnswers } from "./fields.ts";
import { currentClub } from "./households.ts";

export type ApplicationHouseholdMember = typeof applicationHouseholdMember.$inferSelect;

/** One household member as the applicant lists them. Optional details can be null. */
export type HouseholdMemberInput = {
  householdRuleId: string;
  name: string;
  callSign?: string | null;
  licenseClass?: string | null;
  licenseExpiresOn?: string | null;
  licenseLookup?: (typeof LICENSE_LOOKUPS)[number] | null;
};

export type CheckedHouseholdMember = {
  householdRuleId: string;
  name: string;
  callSign: string | null;
  licenseClass: string | null;
  licenseExpiresOn: string | null;
  licenseLookup: (typeof LICENSE_LOOKUPS)[number] | null;
};

type Fail = (field: string, code: string, message: string) => never;

const CALL_SIGN = /^[A-Z0-9/]{3,12}$/;
const optional = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Checks the household members against the type's rules: each detail as the main applicant's,
 * a rule of the type, no more under a rule than it allows and no call sign twice.
 */
export async function checkHouseholdMembers(
  tx: ClubTransaction,
  clubId: string,
  type: { id: string; householdAllowed: boolean },
  given: unknown,
  applicantCallSign: string | null,
  fail: Fail,
): Promise<CheckedHouseholdMember[]> {
  if (given === undefined || given === null) return [];
  if (!Array.isArray(given)) fail("householdMembers", "invalid", "Household members must be a list");
  if (given.length === 0) return [];
  if (!type.householdAllowed) fail("householdMembers", "notAllowed", "The membership type doesn't allow household members");
  const rules = await tx
    .select()
    .from(householdRule)
    .where(and(eq(householdRule.clubId, clubId), eq(householdRule.membershipTypeId, type.id)));
  const used = new Map<string, number>();
  const callSigns = new Set(applicantCallSign ? [applicantCallSign] : []);
  return given.map((raw: unknown, index) => {
    const member = (raw && typeof raw === "object" ? raw : {}) as Partial<HouseholdMemberInput>;
    const at = `householdMembers.${index}`;
    const rule = rules.find((r) => r.id === member.householdRuleId);
    if (!rule) fail(`${at}.householdRuleId`, "notFound", "The kind of household member is not one of this type's");
    used.set(rule.id, (used.get(rule.id) ?? 0) + 1);
    if (used.get(rule.id)! > rule.maxMembers) fail(`${at}.householdRuleId`, "full", `${rule.name} allows at most ${rule.maxMembers}`);
    const name = optional(member.name) ?? "";
    if (!name) fail(`${at}.name`, "required", "A name is required");
    if (name.length > 200) fail(`${at}.name`, "tooLong", "The name is longer than 200 characters");
    const callSign = optional(member.callSign)?.toUpperCase() ?? null;
    if (callSign && !CALL_SIGN.test(callSign)) fail(`${at}.callSign`, "invalid", "Not a call sign");
    if (callSign && callSigns.has(callSign)) fail(`${at}.callSign`, "duplicate", "The call sign is listed twice on this application");
    if (callSign) callSigns.add(callSign);
    const licenseClass = optional(member.licenseClass);
    if (licenseClass && licenseClass.length > 50) fail(`${at}.licenseClass`, "tooLong", "The license class is longer than 50 characters");
    const licenseExpiresOn = optional(member.licenseExpiresOn);
    if (licenseExpiresOn && !checkAnswers([{ id: "d", kind: "date", choices: [], required: false }], { d: licenseExpiresOn }, { complete: false }).ok) {
      fail(`${at}.licenseExpiresOn`, "notDate", "Not a date");
    }
    const licenseLookup = callSign ? (member.licenseLookup ?? null) : null;
    if (licenseLookup !== null && !LICENSE_LOOKUPS.includes(licenseLookup)) fail(`${at}.licenseLookup`, "unknown", "Unknown lookup result");
    return { householdRuleId: rule.id, name, callSign, licenseClass, licenseExpiresOn, licenseLookup };
  });
}

/** An application's household members, in form order. */
export async function listApplicationHouseholdMembers(tx: ClubTransaction, applicationId: string): Promise<ApplicationHouseholdMember[]> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(applicationId)) return [];
  const clubId = await currentClub(tx);
  return tx
    .select()
    .from(applicationHouseholdMember)
    .where(and(eq(applicationHouseholdMember.clubId, clubId), eq(applicationHouseholdMember.applicationId, applicationId)))
    .orderBy(asc(applicationHouseholdMember.position), asc(applicationHouseholdMember.id));
}

/** Replaces an application's household members with these, in this order. */
export async function storeHouseholdMembers(tx: ClubTransaction, clubId: string, applicationId: string, members: CheckedHouseholdMember[]): Promise<void> {
  await tx
    .delete(applicationHouseholdMember)
    .where(and(eq(applicationHouseholdMember.clubId, clubId), eq(applicationHouseholdMember.applicationId, applicationId)));
  if (members.length === 0) return;
  await tx.insert(applicationHouseholdMember).values(members.map((member, position) => ({ ...member, clubId, applicationId, position })));
}

/** The details compared to tell whether the list changed. */
export const householdMemberKey = (members: CheckedHouseholdMember[]) =>
  JSON.stringify(members.map((m) => [m.householdRuleId, m.name, m.callSign, m.licenseClass, m.licenseExpiresOn, m.licenseLookup]));

/** How many household members each of these applications lists, by application ID (none are left out). */
export async function countApplicationHouseholdMembers(tx: ClubTransaction, applicationIds: string[]): Promise<Map<string, number>> {
  if (applicationIds.length === 0) return new Map();
  const clubId = await currentClub(tx);
  const rows = await tx
    .select({ applicationId: applicationHouseholdMember.applicationId, n: count() })
    .from(applicationHouseholdMember)
    .where(and(eq(applicationHouseholdMember.clubId, clubId), inArray(applicationHouseholdMember.applicationId, applicationIds)))
    .groupBy(applicationHouseholdMember.applicationId);
  return new Map(rows.map((row) => [row.applicationId, row.n]));
}
