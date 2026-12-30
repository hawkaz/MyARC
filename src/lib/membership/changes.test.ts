import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, memberChange, person, user, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { EXPORT_TABLES, exportColumns } from "@/lib/export";
import messages from "../../../messages/en-US.json" with { type: "json" };
import {
  addHouseholdMember,
  changeOwnDetails,
  createHousehold,
  createHouseholdRule,
  createMembershipType,
  decideMemberChange,
  getMemberRecord,
  getReviewedFields,
  listMemberChanges,
  MembershipError,
  pendingChanges,
  removeHouseholdMember,
  selfServicePeople,
  setReviewedFields,
  updateMemberRecord,
  type MembershipTypeInput,
} from ".";

// Clubs and their rows stay after the run: audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const fieldError = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof MembershipError ? `${error.field}:${error.code}` : String(error)),
  );
const family: MembershipTypeInput = {
  name: "Family",
  priceCents: 3000,
  termMonths: 12,
  renewalModel: "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: true,
};

async function addPerson(clubId: string, name: string, phone?: string): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [{ id }] = (await tx.insert(person).values({ clubId, name, email: `${randomUUID()}@example.org`, phone }).returning({ id: person.id })) as [{ id: string }];
    return id;
  });
}
const stored = (id: string) =>
  inA(async (tx) => {
    const [row] = await tx.select({ name: person.name, phone: person.phone, address: person.address }).from(person).where(eq(person.id, id));
    return { ...row, callSign: (await getMemberRecord(tx, id))!.callSign };
  });
const auditsOf = (actions: string[]) =>
  inA((tx) => tx.select().from(auditEntry).where(inArray(auditEntry.action, actions)).orderBy(asc(auditEntry.seq)));

let primary = "";
let spouse = "";
let child = "";
let removed = "";
let stranger = "";
let manager = "";
let householdId = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  primary = await addPerson(clubA, "Pat Primary", "555-0100");
  spouse = await addPerson(clubA, "Sam Spouse");
  child = await addPerson(clubA, "Cam Child");
  removed = await addPerson(clubA, "Rey Removed");
  stranger = await addPerson(clubA, "Sol Stranger");
  manager = await addPerson(clubA, "Mo Manager");
  await inA(async (tx) => {
    const typeId = await createMembershipType(tx, "system", family);
    const spouseRule = await createHouseholdRule(tx, "system", typeId, { name: "Spouse", maxMembers: 1, priceCents: 1000, votes: true });
    const childRule = await createHouseholdRule(tx, "system", typeId, { name: "Child", maxMembers: 3, priceCents: 0, votes: false });
    householdId = await createHousehold(tx, "system", typeId, primary);
    await addHouseholdMember(tx, "system", householdId, spouse, spouseRule);
    await addHouseholdMember(tx, "system", householdId, child, childRule);
    await addHouseholdMember(tx, "system", householdId, removed, childRule);
    await removeHouseholdMember(tx, "system", householdId, removed);
    await updateMemberRecord(tx, "system", primary, { callSign: "N0PAT" });
  });
});

describe("member_change", () => {
  it("rejects a bad field or status, a second pending change, and a decision that doesn't match the status", async () => {
    const insert = (values: Partial<typeof memberChange.$inferInsert>) =>
      inA((tx) => tx.insert(memberChange).values({ personId: stranger, requestedByPersonId: stranger, field: "phone", ...values })).then(
        () => "ok",
        () => "rejected",
      );
    expect(await insert({ field: "email" })).toBe("rejected");
    expect(await insert({ status: "maybe" })).toBe("rejected");
    expect(await insert({ status: "approved" })).toBe("rejected");
    expect(await insert({ decidedByPersonId: manager, decidedAt: new Date() })).toBe("rejected");
    expect(await insert({ decidedByPersonId: manager })).toBe("rejected");
    expect(await insert({ status: "rejected", decidedByPersonId: manager })).toBe("rejected");
    expect(await insert({ status: "rejected", decidedAt: new Date() })).toBe("rejected");
    const other = await addPerson(clubB, "Other Club");
    expect(await insert({ personId: other })).toBe("rejected");
    expect(await insert({ requestedByPersonId: other })).toBe("rejected");
    expect(await insert({})).toBe("ok");
    expect(await insert({})).toBe("rejected");
    await inA((tx) => tx.update(memberChange).set({ status: "withdrawn" }).where(eq(memberChange.personId, stranger)));
  });

  it("is in the full data export with a header for each column", () => {
    expect(EXPORT_TABLES).toContain(memberChange);
    const headers: Record<string, string> = messages.dataExport.columns;
    for (const column of exportColumns(memberChange)) expect(headers[column.name], column.name).toBeTruthy();
  });
});

describe("membership.reviewedFields", () => {
  it("defaults to name and call sign and refuses unknown or repeated details", async () => {
    expect(await inA(getReviewedFields)).toEqual(["name", "callSign"]);
    expect(await fieldError(inA((tx) => setReviewedFields(tx, manager, ["email" as "name"])))).toBe("reviewedFields:invalid");
    expect(await fieldError(inA((tx) => setReviewedFields(tx, manager, ["phone", "phone"])))).toBe("reviewedFields:invalid");
    await inA((tx) => setReviewedFields(tx, manager, ["name", "address", "callSign"]));
    expect(await inA(getReviewedFields)).toEqual(["name", "address", "callSign"]);
    const [saved] = (await auditsOf(["setting.update"])).filter((entry) => entry.actor === manager);
    expect(saved).toMatchObject({ targetId: "membership.reviewedFields" });
    // Another club keeps the default.
    expect(await withClub(clubB, getReviewedFields)).toEqual(["name", "callSign"]);
  });
});

describe("selfServicePeople", () => {
  it("gives a primary member their household's current members, and anyone else only themselves", async () => {
    expect(await inA((tx) => selfServicePeople(tx, primary))).toEqual([
      { personId: primary, name: "Pat Primary", self: true },
      { personId: child, name: "Cam Child", self: false },
      { personId: spouse, name: "Sam Spouse", self: false },
    ]);
    expect(await inA((tx) => selfServicePeople(tx, spouse))).toEqual([{ personId: spouse, name: "Sam Spouse", self: true }]);
    expect(await inA((tx) => selfServicePeople(tx, removed))).toEqual([{ personId: removed, name: "Rey Removed", self: true }]);
    expect(await withClub(clubB, (tx) => selfServicePeople(tx, primary))).toEqual([]);
    expect(await inA((tx) => selfServicePeople(tx, "not-a-uuid"))).toEqual([]);
  });
});

describe("changeOwnDetails", () => {
  it("changes details that aren't reviewed at once, audited with the member, and queues reviewed ones", async () => {
    // Reviewed here: name, address and call sign.
    const result = await inA((tx) => changeOwnDetails(tx, primary, primary, { name: " Pat Renamed ", phone: " 555-0199 ", address: "2 Sample Road", callSign: "n0pat" }));
    expect(result).toEqual({ changed: ["phone"], queued: ["name", "address"] });
    expect(await stored(primary)).toEqual({ name: "Pat Primary", phone: "555-0199", address: null, callSign: "N0PAT" });
    const [contact] = await auditsOf(["memberContact.update"]).then((rows) => rows.filter((row) => row.targetId === primary));
    expect(contact).toMatchObject({ actor: primary, before: { phone: "555-0100" }, after: { phone: "555-0199" } });
    const requests = (await auditsOf(["memberChange.request"])).filter((row) => row.actor === primary);
    expect(requests.map((row) => row.after)).toEqual(expect.arrayContaining([
      { personId: primary, field: "name", oldValue: "Pat Primary", newValue: "Pat Renamed" },
      { personId: primary, field: "address", oldValue: null, newValue: "2 Sample Road" },
    ]));
    expect(requests).toHaveLength(2);
    const queued = await inA((tx) => pendingChanges(tx, [primary]));
    expect(queued.map((change) => [change.field, change.newValue, change.requestedByName]).sort()).toEqual([
      ["address", "2 Sample Road", "Pat Primary"],
      ["name", "Pat Renamed", "Pat Primary"],
    ]);
    // Another club neither sees them nor uses this club's setting.
    expect(await withClub(clubB, (tx) => pendingChanges(tx, [primary]))).toEqual([]);
  });

  it("withdraws an earlier pending change for the same detail", async () => {
    await inA((tx) => changeOwnDetails(tx, primary, primary, { address: "3 Sample Lane" }));
    const changes = await inA((tx) => tx.select().from(memberChange).where(and(eq(memberChange.personId, primary), eq(memberChange.field, "address"))).orderBy(asc(memberChange.createdAt)));
    expect(changes.map((change) => [change.status, change.newValue])).toEqual([
      ["withdrawn", "2 Sample Road"],
      ["pending", "3 Sample Lane"],
    ]);
  });

  it("lets a primary member change their household's members", async () => {
    expect(await inA((tx) => changeOwnDetails(tx, primary, child, { phone: "555-0123", name: "Cam Child" }))).toEqual({ changed: ["phone"], queued: [] });
    expect((await stored(child)).phone).toBe("555-0123");
  });

  it("changes a name, address and call sign at once when they aren't reviewed, and a value as stored changes nothing", async () => {
    const solo = await addPerson(clubB, "Solo Sample");
    const userId = randomUUID();
    await withClub(clubB, async (tx) => {
      await tx.insert(user).values({ id: userId, clubId: clubB, name: "Solo Sample", email: `${userId}@example.org` });
      await tx.update(person).set({ userId }).where(eq(person.id, solo));
      await setReviewedFields(tx, "system", []);
    });
    const change = (changes: Parameters<typeof changeOwnDetails>[3]) => withClub(clubB, (tx) => changeOwnDetails(tx, solo, solo, changes));
    expect(await change({ name: "Solo Renamed", address: "4 Sample Court", callSign: "n0solo" })).toEqual({ changed: ["name", "address", "callSign"], queued: [] });
    const audits = () => withClub(clubB, (tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.actor, solo))).orderBy(asc(auditEntry.seq)));
    expect((await audits()).map((entry) => entry.action)).toEqual(["memberName.update", "memberContact.update", "memberRecord.update"]);
    const [row] = await withClub(clubB, (tx) => tx.select({ name: person.name, address: person.address }).from(person).where(eq(person.id, solo)));
    expect(row).toEqual({ name: "Solo Renamed", address: "4 Sample Court" });
    expect((await withClub(clubB, (tx) => tx.select({ name: user.name }).from(user).where(eq(user.id, userId))))[0]!.name).toBe("Solo Renamed");
    expect(await change({ name: "Solo Renamed ", address: "4 Sample Court", callSign: "N0SOLO" })).toEqual({ changed: [], queued: [] });
    expect(await audits()).toHaveLength(3);
    const taken = await addPerson(clubB, "Taken Sample");
    await withClub(clubB, (tx) => updateMemberRecord(tx, "system", taken, { callSign: "N0TKN" }));
    expect(await fieldError(change({ callSign: "N0TKN" }))).toBe("callSign:taken");
  });

  it("refuses anyone the member may not change, storing, queuing and auditing nothing", async () => {
    const before = (await auditsOf(["memberContact.update", "memberChange.request", "memberName.update", "memberRecord.update"])).length;
    const attempts: [string, string, string][] = [
      ["a member changing another member", stranger, primary],
      ["a household member changing the primary", spouse, primary],
      ["a household member changing another household member", spouse, child],
      ["a primary changing a removed household member", primary, removed],
      ["a primary changing someone outside their household", primary, manager],
    ];
    for (const [, actor, target] of attempts) {
      expect(await fieldError(inA((tx) => changeOwnDetails(tx, actor, target, { phone: "555-0666", name: "Taken Over" })))).toBe("personId:notAllowed");
    }
    const other = await addPerson(clubB, "Other Member");
    expect(await fieldError(withClub(clubB, (tx) => changeOwnDetails(tx, primary, other, { phone: "555-0666" })))).toBe("personId:notAllowed");
    expect(await fieldError(withClub(clubB, (tx) => changeOwnDetails(tx, other, primary, { phone: "555-0666" })))).toBe("personId:notAllowed");
    expect((await stored(stranger)).phone).toBeNull();
    expect((await stored(removed)).phone).toBeNull();
    expect((await stored(primary)).phone).toBe("555-0199");
    expect((await auditsOf(["memberContact.update", "memberChange.request", "memberName.update", "memberRecord.update"])).length).toBe(before);
    expect(await inA((tx) => pendingChanges(tx, [stranger, removed, manager, child, spouse]))).toEqual([]);
  });

  it("checks every value before changing anything", async () => {
    expect(await fieldError(inA((tx) => changeOwnDetails(tx, spouse, spouse, { phone: "555-0101", name: " " })))).toBe("name:required");
    expect(await fieldError(inA((tx) => changeOwnDetails(tx, spouse, spouse, { phone: "555-0101", name: "x".repeat(201) })))).toBe("name:tooLong");
    expect(await fieldError(inA((tx) => changeOwnDetails(tx, spouse, spouse, { phone: "5".repeat(41) })))).toBe("phone:tooLong");
    expect(await fieldError(inA((tx) => changeOwnDetails(tx, spouse, spouse, { phone: "555-0101", address: "x".repeat(501) })))).toBe("address:tooLong");
    expect(await fieldError(inA((tx) => changeOwnDetails(tx, spouse, spouse, { phone: "555-0101", callSign: "no call" })))).toBe("callSign:invalid");
    expect((await stored(spouse)).phone).toBeNull();
  });
});

describe("decideMemberChange", () => {
  it("approves a change through the owning function, audited with the manager, and renames the sign-in user", async () => {
    const userId = randomUUID();
    await inA(async (tx) => {
      await tx.insert(user).values({ id: userId, clubId: clubA, name: "Pat Primary", email: `${userId}@example.org` });
      await tx.update(person).set({ userId }).where(eq(person.id, primary));
    });
    const [name] = await inA((tx) => pendingChanges(tx, [primary]));
    await inA((tx) => decideMemberChange(tx, manager, name!.id, "approve"));
    expect((await stored(primary)).name).toBe("Pat Renamed");
    expect((await inA((tx) => tx.select({ name: user.name }).from(user).where(eq(user.id, userId))))[0]!.name).toBe("Pat Renamed");
    const [row] = await inA((tx) => tx.select().from(memberChange).where(eq(memberChange.id, name!.id)));
    expect(row).toMatchObject({ status: "approved", decidedByPersonId: manager, decidedAt: expect.any(Date) });
    const audits = (await auditsOf(["memberName.update", "memberChange.approve"])).filter((entry) => entry.actor === manager);
    expect(audits.map((entry) => [entry.action, entry.after])).toEqual([
      ["memberName.update", { name: "Pat Renamed" }],
      ["memberChange.approve", { personId: primary, field: "name", oldValue: "Pat Primary", newValue: "Pat Renamed" }],
    ]);
  });

  it("rejects a change without storing it, and refuses a change that isn't pending", async () => {
    const [address] = await inA((tx) => pendingChanges(tx, [primary]));
    await inA((tx) => decideMemberChange(tx, manager, address!.id, "reject"));
    expect((await stored(primary)).address).toBeNull();
    const [row] = await inA((tx) => tx.select().from(memberChange).where(eq(memberChange.id, address!.id)));
    expect(row).toMatchObject({ status: "rejected", decidedByPersonId: manager, decidedAt: expect.any(Date) });
    const [reject] = (await auditsOf(["memberChange.reject"])).filter((entry) => entry.targetId === address!.id);
    expect(reject).toMatchObject({ actor: manager, after: { field: "address", newValue: "3 Sample Lane" } });
    expect(await fieldError(inA((tx) => decideMemberChange(tx, manager, address!.id, "approve")))).toBe("changeId:notPending");
    expect(await fieldError(inA((tx) => decideMemberChange(tx, manager, "not-a-uuid", "approve")))).toBe("changeId:notPending");
    expect(await fieldError(inA((tx) => decideMemberChange(tx, manager, address!.id, "maybe" as "approve")))).toBe("decision:invalid");
  });

  it("leaves a change pending when its value no longer passes", async () => {
    await inA((tx) => changeOwnDetails(tx, spouse, spouse, { callSign: "N0SAM" }));
    await inA((tx) => updateMemberRecord(tx, "system", child, { callSign: "N0SAM" }));
    const [callSign] = await inA((tx) => pendingChanges(tx, [spouse]));
    expect(await fieldError(inA((tx) => decideMemberChange(tx, manager, callSign!.id, "approve")))).toBe("callSign:taken");
    expect((await inA((tx) => pendingChanges(tx, [spouse]))).map((change) => change.id)).toEqual([callSign!.id]);
  });

  it("lists the club's pending changes only, and doesn't decide another club's", async () => {
    await inA((tx) => changeOwnDetails(tx, child, child, { name: "Cam Renamed" }));
    const queue = await inA(listMemberChanges);
    expect(queue.map((change) => [change.personName, change.field])).toEqual([
      ["Sam Spouse", "callSign"],
      ["Cam Child", "name"],
    ]);
    expect(await withClub(clubB, listMemberChanges)).toEqual([]);
    const otherManager = await addPerson(clubB, "Other Manager");
    expect(await fieldError(withClub(clubB, (tx) => decideMemberChange(tx, otherManager, queue[0]!.id, "approve")))).toBe("changeId:notPending");
  });
});
