// Membership cards (P1-16, docs/specs/membership-cards.md): what a card shows and who may get it.
// Sample data only (N0CALL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { club, person, role, roleGrant, rolePermission, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { setModuleEnabled } from "@/lib/modules";
import type { Permission } from "@/lib/permissions";
import { setSetting } from "@/lib/settings";
import { createMembershipTerm, createMembershipType, setMembershipTermStatus, updateMemberRecord, type MembershipTypeInput } from ".";
import { cardHeading, cardLines, mayGetCard, membershipCard } from "./card.ts";

const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const type = (name: string, termMonths: number | null = 12): MembershipTypeInput => ({
  name,
  priceCents: 2500,
  termMonths,
  renewalModel: termMonths === null ? "anniversary" : "calendar_year",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
});

async function addPerson(clubId: string, name: string, permissions: Permission[] = []): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [{ id }] = (await tx.insert(person).values({ clubId, name }).returning({ id: person.id })) as [{ id: string }];
    if (permissions.length) {
      const [{ id: roleId }] = (await tx.insert(role).values({ key: randomUUID() }).returning({ id: role.id })) as [{ id: string }];
      await tx.insert(rolePermission).values(permissions.map((permission) => ({ roleId, permission })));
      await tx.insert(roleGrant).values({ roleId, personId: id });
    }
    return id;
  });
}
const addTerm = (clubId: string, personId: string, typeId: string, status: "active" | "grace" | "pending" | "lapsed" = "active") =>
  withClub(clubId, async (tx) => {
    const id = await createMembershipTerm(tx, actor, { personId, membershipTypeId: typeId, joinDate: "2026-03-01", status: status === "pending" ? "pending" : "active" });
    if (status === "lapsed" || status === "grace") await setMembershipTermStatus(tx, actor, id, status);
    return id;
  });

let full = "";
let life = "";
let pat = "";
let lee = "";
let manager = "";
let viewer = "";
let nobody = "";
let pending = "";
let stranger = "";

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  full = await inA((tx) => createMembershipType(tx, actor, type("Full")));
  life = await inA((tx) => createMembershipType(tx, actor, type("Life", null)));
  pat = await addPerson(clubA, "Pat Sample");
  await inA((tx) => updateMemberRecord(tx, actor, pat, { callSign: "N0CALL" }));
  await addTerm(clubA, pat, full);
  lee = await addPerson(clubA, "Lee Sample");
  await addTerm(clubA, lee, full, "grace");
  manager = await addPerson(clubA, "Morgan Manager", ["membership.manage"]);
  viewer = await addPerson(clubA, "Vic Viewer", ["membership.view"]);
  nobody = await addPerson(clubA, "Nat Nobody");
  pending = await addPerson(clubA, "Pending Sample");
  await addTerm(clubA, pending, full, "pending");
  await addTerm(clubA, pending, life, "lapsed");
  const otherType = await withClub(clubB, (tx) => createMembershipType(tx, actor, type("Full")));
  stranger = await addPerson(clubB, "Other Club Member", ["membership.manage"]);
  await addTerm(clubB, stranger, otherType);
});

describe("membershipCard", () => {
  it("shows the name, call sign, type and expiry of the current term, with the club's name and call sign", async () => {
    await setSetting(clubA, "club.callSign", "W0ABC");
    const card = await inA((tx) => membershipCard(tx, pat));
    expect(card).toMatchObject({ personId: pat, name: "Pat Sample", callSign: "N0CALL", typeName: "Full", grace: false, clubName: "Sample Radio Club", clubCallSign: "W0ABC" });
    expect(card!.expiresOn).toMatch(/^\d{4}-12-31$/);
    expect(await inA((tx) => membershipCard(tx, lee))).toMatchObject({ callSign: null, grace: true });
  });

  it("chooses the current term that expires last, one without an end date counting as last", async () => {
    const both = await addPerson(clubA, "Both Sample");
    await addTerm(clubA, both, full);
    expect((await inA((tx) => membershipCard(tx, both)))!.typeName).toBe("Full");
    await addTerm(clubA, both, life);
    expect(await inA((tx) => membershipCard(tx, both))).toMatchObject({ typeName: "Life", expiresOn: null });
    // Two terms ending the same day: by type name.
    const two = await addPerson(clubA, "Two Sample");
    const associate = await inA((tx) => createMembershipType(tx, actor, type("Associate")));
    await addTerm(clubA, two, full);
    await addTerm(clubA, two, associate);
    expect((await inA((tx) => membershipCard(tx, two)))!.typeName).toBe("Associate");
  });

  it("is null without a current term, for an ID that isn't a UUID and for a person of another club", async () => {
    expect(await inA((tx) => membershipCard(tx, pending))).toBeNull();
    expect(await inA((tx) => membershipCard(tx, nobody))).toBeNull();
    expect(await inA((tx) => membershipCard(tx, "not-a-uuid"))).toBeNull();
    expect(await inA((tx) => membershipCard(tx, stranger))).toBeNull();
  });
});

describe("cardLines and cardHeading", () => {
  it("give the card's heading and its lines in reading order, saying None, No expiry date and grace when they apply", async () => {
    const card = (await inA((tx) => membershipCard(tx, pat)))!;
    expect(cardHeading(card)).toBe("Sample Radio Club · W0ABC");
    expect(cardHeading({ ...card, clubCallSign: "" })).toBe("Sample Radio Club");
    const year = card.expiresOn!.slice(0, 4);
    expect(cardLines(card)).toEqual([
      { label: "Call sign", value: "N0CALL" },
      { label: "Membership", value: "Full" },
      { label: "Expires", value: `December 31, ${year}` },
    ]);
    expect(cardLines({ ...card, callSign: null, expiresOn: null }).map((line) => line.value)).toEqual(["None", "Full", "No expiry date"]);
    expect(cardLines({ ...card, grace: true })[2]!.value).toBe(`December 31, ${year}, in grace period`);
  });
});

describe("mayGetCard", () => {
  it("lets a member get only their own card and the membership manager anyone's", async () => {
    const may = (requester: string, subject: string) => inA((tx) => mayGetCard(tx, requester, subject));
    expect(await may(pat, pat)).toBe(true);
    expect(await may(lee, lee)).toBe(true);
    expect(await may(pat, lee)).toBe(false);
    expect(await may(lee, pat)).toBe(false);
    expect(await may(manager, pat)).toBe(true);
    expect(await may(manager, lee)).toBe(true);
    expect(await may(viewer, pat)).toBe(false);
    expect(await may(nobody, pat)).toBe(false);
    expect(await may(stranger, pat)).toBe(false);
    expect(await may(stranger, stranger)).toBe(false);
    expect(await may(manager, stranger)).toBe(false);
    // No card, no one gets it; nor with the membership module off.
    expect(await may(manager, pending)).toBe(false);
    expect(await may(pending, pending)).toBe(false);
    await inA((tx) => setModuleEnabled(tx, actor, "membership", false));
    expect(await may(pat, pat)).toBe(false);
    expect(await may(manager, pat)).toBe(false);
    await inA((tx) => setModuleEnabled(tx, actor, "membership", true));
  });
});
