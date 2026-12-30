import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { applicationHouseholdMember, auditEntry, club, householdMember, membershipTerm, person, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { EXPORT_TABLES } from "@/lib/export";
import {
  ApplicationError,
  approveApplication,
  countApplicationHouseholdMembers,
  createApplication,
  createHouseholdRule,
  createMembershipType,
  getApplication,
  getMemberRecord,
  listApplicationHouseholdMembers,
  routeApplication,
  submitApplication,
  updateApplication,
  termForClub,
  updateHouseholdRule,
  updateMembershipType,
  type HouseholdMemberInput,
  type MembershipTypeInput,
} from ".";

// Sample data only (docs/specs/application-household-members.md).
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
let n = 0;

const family: MembershipTypeInput = {
  name: "Family",
  priceCents: 3000,
  termMonths: 12,
  renewalModel: "anniversary",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: true,
};

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof ApplicationError ? `${error.field}:${error.code}` : String(error)),
  );

async function familyType(input: Partial<MembershipTypeInput> = {}) {
  const typeId = await inA((tx) => createMembershipType(tx, "system", { ...family, name: `Family ${++n}`, ...input }));
  const spouse = await inA((tx) => createHouseholdRule(tx, "system", typeId, { name: "Spouse or partner", maxMembers: 1, priceCents: 1000, votes: true }));
  const child = await inA((tx) => createHouseholdRule(tx, "system", typeId, { name: "Child", maxMembers: 3, priceCents: 500, votes: false }));
  return { typeId, spouse, child };
}

const apply = (typeId: string, householdMembers: HouseholdMemberInput[], callSign: string | null = null) =>
  inA((tx) => createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org", callSign, householdMembers }));

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
});

describe("storing household members", () => {
  it("stores them in form order with their details, and is exported", async () => {
    const { typeId, spouse, child } = await familyType();
    const id = await apply(typeId, [
      { householdRuleId: spouse, name: " Sam Sample ", callSign: "n1call", licenseClass: "General", licenseExpiresOn: "2033-01-31" },
      { householdRuleId: child, name: "Alex Sample" },
    ]);
    const members = await inA((tx) => listApplicationHouseholdMembers(tx, id));
    expect(members.map((m) => [m.position, m.name, m.callSign, m.licenseClass, m.licenseExpiresOn, m.householdRuleId])).toEqual([
      [0, "Sam Sample", "N1CALL", "General", "2033-01-31", spouse],
      [1, "Alex Sample", null, null, null, child],
    ]);
    expect(await withClub(clubB, (tx) => listApplicationHouseholdMembers(tx, id))).toEqual([]);
    const alone = await apply(typeId, []);
    expect([...(await inA((tx) => countApplicationHouseholdMembers(tx, [id, alone])))]).toEqual([[id, 2]]);
    expect([...(await withClub(clubB, (tx) => countApplicationHouseholdMembers(tx, [id])))]).toEqual([]);
    expect(EXPORT_TABLES).toContain(applicationHouseholdMember);
    const sqlState = await inA((tx) => tx.update(applicationHouseholdMember).set({ licenseLookup: "maybe" as never })).then(
      () => "no error",
      (error: { cause?: { code?: string } }) => error.cause?.code,
    );
    expect(sqlState).toBe("23514");
  });

  it("refuses members for a type without households, an unknown rule, a full rule, a repeated call sign and bad details", async () => {
    const { typeId, spouse, child } = await familyType();
    const other = await familyType();
    const single = await inA((tx) => createMembershipType(tx, "system", { ...family, name: `Single ${++n}`, householdAllowed: false }));
    expect(await failure(apply(single, [{ householdRuleId: spouse, name: "Sam Sample" }]))).toBe("householdMembers:notAllowed");
    expect(await failure(apply(typeId, [{ householdRuleId: other.spouse, name: "Sam Sample" }]))).toBe("householdMembers.0.householdRuleId:notFound");
    const two = [
      { householdRuleId: spouse, name: "Sam Sample" },
      { householdRuleId: spouse, name: "Jo Sample" },
    ];
    expect(await failure(apply(typeId, two))).toBe("householdMembers.1.householdRuleId:full");
    expect(await failure(apply(typeId, [{ householdRuleId: child, name: "Alex Sample", callSign: "N0CALL" }], "N0CALL"))).toBe("householdMembers.0.callSign:duplicate");
    expect(await failure(apply(typeId, [{ householdRuleId: child, name: " " }]))).toBe("householdMembers.0.name:required");
    expect(await failure(apply(typeId, [{ householdRuleId: child, name: "Alex Sample", callSign: "no way" }]))).toBe("householdMembers.0.callSign:invalid");
    expect(await failure(apply(typeId, [{ householdRuleId: child, name: "Alex Sample", licenseExpiresOn: "2033-02-30" }]))).toBe("householdMembers.0.licenseExpiresOn:notDate");
    expect(await failure(apply(typeId, [{ householdRuleId: child, name: "Alex Sample", licenseClass: "x".repeat(51) }]))).toBe("householdMembers.0.licenseClass:tooLong");
    expect(await failure(inA((tx) => createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org", householdMembers: "x" as never })))).toBe(
      "householdMembers:invalid",
    );
  });

  it("replaces the list on update and audits it as a changed detail", async () => {
    const { typeId, spouse, child } = await familyType();
    const id = await apply(typeId, [{ householdRuleId: spouse, name: "Sam Sample" }]);
    await inA((tx) => updateApplication(tx, "applicant", id, { name: "Pat Q Sample" }));
    expect((await inA((tx) => listApplicationHouseholdMembers(tx, id))).map((m) => m.name)).toEqual(["Sam Sample"]);
    await inA((tx) => updateApplication(tx, "applicant", id, { householdMembers: [{ householdRuleId: child, name: "Alex Sample" }] }));
    expect((await inA((tx) => listApplicationHouseholdMembers(tx, id))).map((m) => m.name)).toEqual(["Alex Sample"]);
    const audited = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, id), eq(auditEntry.action, "application.update"))).orderBy(auditEntry.seq),
    );
    expect(audited.map((entry) => entry.after)).toEqual([{ changed: ["name"] }, { changed: ["householdMembers"] }]);
  });
});

describe("price", () => {
  it("adds each household member's rule price to the main applicant's", async () => {
    const { typeId, spouse, child } = await familyType();
    const id = await apply(typeId, [
      { householdRuleId: spouse, name: "Sam Sample" },
      { householdRuleId: child, name: "Alex Sample" },
      { householdRuleId: child, name: "Jo Sample" },
    ]);
    await inA((tx) => submitApplication(tx, "applicant", id));
    expect((await inA((tx) => getApplication(tx, id)))!.priceCents).toBe(3000 + 1000 + 500 + 500);
  });

  it("prorates household members' prices by their rule's price as the type is", async () => {
    const typeInput = { renewalModel: "calendar_year", proration: "monthly", priceCents: 1200 } as const;
    const { typeId, child } = await familyType(typeInput);
    await inA((tx) => updateHouseholdRule(tx, "system", child, { priceCents: 600 }));
    const id = await apply(typeId, [{ householdRuleId: child, name: "Alex Sample" }]);
    await inA((tx) => submitApplication(tx, "applicant", id));
    // The same term rules on today's club date, priced at the type's and at the rule's price.
    const rules = { ...family, ...typeInput };
    const expected = await inA(async (tx) => (await termForClub(tx, clubA, rules)).priceCents + (await termForClub(tx, clubA, { ...rules, priceCents: 600 })).priceCents);
    expect((await inA((tx) => getApplication(tx, id)))!.priceCents).toBe(expected);
    // Monthly proration of a calendar year: 1200 and 600 become 100 and 50 a month left, January included.
    expect(expected % 150).toBe(0);
  });

  it("checks the list again on submission", async () => {
    const { typeId, child } = await familyType();
    const id = await apply(typeId, [
      { householdRuleId: child, name: "Alex Sample" },
      { householdRuleId: child, name: "Jo Sample" },
    ]);
    await inA((tx) => updateHouseholdRule(tx, "system", child, { maxMembers: 1 }));
    expect(await failure(inA((tx) => submitApplication(tx, "applicant", id)))).toBe("householdMembers.1.householdRuleId:full");
    expect((await inA((tx) => getApplication(tx, id)))!.status).toBe("draft");
  });
});

describe("approval", () => {
  it("creates each household member's person, record, household place and term priced by their rule", async () => {
    const { typeId, spouse, child } = await familyType();
    const id = await apply(typeId, [
      { householdRuleId: spouse, name: "Sam Sample", callSign: "N2CALL", licenseClass: "Technician", licenseExpiresOn: "2031-03-01" },
      { householdRuleId: child, name: "Alex Sample" },
    ]);
    await inA((tx) => submitApplication(tx, "applicant", id));
    const personId = await inA((tx) => approveApplication(tx, randomUUID(), id));
    const members = await inA((tx) => listApplicationHouseholdMembers(tx, id));
    const ids = members.map((m) => m.personId!);
    expect(ids.every(Boolean)).toBe(true);
    const people = await inA((tx) => tx.select().from(person).where(eq(person.id, ids[0]!)));
    expect(people[0]).toMatchObject({ name: "Sam Sample", email: null });
    expect(await inA((tx) => getMemberRecord(tx, ids[0]!))).toMatchObject({ callSign: "N2CALL", licenseClass: "T", licenseExpiresOn: "2031-03-01" });
    const [primary] = await inA((tx) => tx.select().from(householdMember).where(eq(householdMember.personId, personId)));
    const places = await inA((tx) => tx.select().from(householdMember).where(eq(householdMember.householdId, primary!.householdId)));
    expect(places.map((p) => [p.personId, p.householdRuleId]).sort()).toEqual(
      [
        [personId, null],
        [ids[0], spouse],
        [ids[1], child],
      ].sort(),
    );
    const terms = await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, ids[1]!)));
    expect(terms).toMatchObject([{ status: "active", membershipTypeId: typeId, householdRuleId: child, priceCents: 500 }]);
    const [spouseTerm] = await inA((tx) => tx.select().from(membershipTerm).where(eq(membershipTerm.personId, ids[0]!)));
    expect(spouseTerm).toMatchObject({ householdRuleId: spouse, priceCents: 1000 });
    const audited = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, id), eq(auditEntry.action, "application.update"))).orderBy(auditEntry.seq),
    );
    expect(audited.at(-1)!.after).toEqual({ changed: ["personId"], personId, householdPersonIds: ids });
  });

  it("refuses members once the type stops allowing households, and automatic approval leaves it for an approver", async () => {
    const { typeId, child } = await familyType({ priceCents: 0, approvalMode: "automatic" });
    await inA((tx) => updateHouseholdRule(tx, "system", child, { priceCents: 0 }));
    const id = await apply(typeId, [{ householdRuleId: child, name: "Alex Sample" }]);
    await inA((tx) => submitApplication(tx, "applicant", id));
    await inA((tx) => updateMembershipType(tx, "system", typeId, { householdAllowed: false }));
    expect(await inA((tx) => routeApplication(tx, "applicant", id))).toBe("waiting_for_approval");
    expect(await failure(inA((tx) => approveApplication(tx, randomUUID(), id)))).toBe("householdMembers:notAllowed");
  });

  it("refuses a household member's call sign on file, and automatic approval leaves it for an approver", async () => {
    const { typeId, child } = await familyType({ priceCents: 0, approvalMode: "automatic" });
    await inA((tx) => updateHouseholdRule(tx, "system", child, { priceCents: 0 }));
    const first = await apply(typeId, [], "N3CALL");
    await inA((tx) => submitApplication(tx, "applicant", first));
    expect(await inA((tx) => routeApplication(tx, "applicant", first))).toBe("approved");
    const second = await apply(typeId, [{ householdRuleId: child, name: "Alex Sample", callSign: "N3CALL" }]);
    await inA((tx) => submitApplication(tx, "applicant", second));
    expect(await inA((tx) => routeApplication(tx, "applicant", second))).toBe("waiting_for_approval");
    expect(await failure(inA((tx) => approveApplication(tx, randomUUID(), second)))).toBe("householdMembers.0.callSign:taken");
    expect((await inA((tx) => listApplicationHouseholdMembers(tx, second)))[0]!.personId).toBeNull();
  });
});
