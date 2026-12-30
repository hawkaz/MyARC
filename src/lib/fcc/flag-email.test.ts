// The email listing new license flags (docs/specs/license-flags.md). The queue is replaced: each
// test sees the emails it would have sent. Sample data only.
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { club, licenseFlag, person, position, positionTerm, role, withClub, type ClubTransaction } from "@/db";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { setSetting } from "@/lib/settings";

const email = vi.hoisted(() => ({ sent: [] as { to: string | string[]; template: string; values?: Record<string, string> }[], configured: true, fail: false }));
vi.mock("../email/index.ts", async (original) => {
  const actual = await original<typeof import("../email/index.ts")>();
  return {
    ...actual,
    sendEmail: async (_clubId: string, message: (typeof email.sent)[number]) => {
      if (!email.configured) throw new actual.EmailNotConfiguredError("Not set up");
      if (email.fail) throw new Error("The queue is down");
      email.sent.push(message);
      return randomUUID();
    },
  };
});
const { notifyLicenseFlags } = await import("./flag-email.ts");
const { renderEmail } = await import("../email/index.ts");

const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const addPerson = (clubId: string, name: string, mail: string | null) =>
  withClub(clubId, async (tx) => (await tx.insert(person).values({ clubId, name, email: mail }).returning({ id: person.id }))[0]!.id);
const roleId = async (tx: ClubTransaction, key: string) => (await tx.select({ id: role.id }).from(role).where(eq(role.key, key)))[0]!.id;
const unnotified = (clubId: string) => withClub(clubId, (tx) => tx.select({ id: licenseFlag.id }).from(licenseFlag).where(and(isNull(licenseFlag.notifiedAt), isNull(licenseFlag.clearedAt))));

let pat = "";
let lee = "";
let otherPerson = "";

beforeAll(async () => {
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
    await setSetting(id, "club.address", "https://club.example.org");
    await withClub(id, (tx) => seedDefaultRoles(tx, "system"));
  }
  pat = await addPerson(clubA, "Pat Sample", null);
  lee = await addPerson(clubA, "Lee Sample", null);
  const manager = await addPerson(clubA, "Sam Manager", "manager@example.org");
  const holder = await addPerson(clubA, "Kim Manager", "kim@example.org");
  const treasurer = await addPerson(clubA, "Ann Treasurer", "treasurer@example.org");
  await inA(async (tx) => {
    await grantRole(tx, "system", await roleId(tx, "membershipManager"), { person: manager });
    await grantRole(tx, "system", await roleId(tx, "treasurer"), { person: treasurer });
    // Kim holds membership.manage through the Membership Manager position.
    const [office] = await tx.insert(position).values({ clubId: clubA, name: "Membership Manager" }).returning({ id: position.id });
    await grantRole(tx, "system", await roleId(tx, "membershipManager"), { position: office!.id });
    await tx.insert(positionTerm).values({ clubId: clubA, positionId: office!.id, personId: holder, startDate: "2021-01-01" });
  });
  otherPerson = await addPerson(clubB, "Other Sample", null);
});

beforeEach(() => {
  email.sent.length = 0;
  email.configured = true;
  email.fail = false;
});

const flag = (clubId: string, values: Omit<typeof licenseFlag.$inferInsert, "clubId">) => withClub(clubId, (tx) => tx.insert(licenseFlag).values({ clubId, ...values }));

describe("notifyLicenseFlags", () => {
  it("emails each membership manager one list of the new flags, once", async () => {
    await flag(clubA, { personId: pat, callSign: "N0CALL", kind: "classChanged", previousClass: "G", newClass: "E" });
    await flag(clubA, { personId: lee, callSign: "N0CALA", kind: "expired" });
    await flag(clubA, { personId: lee, callSign: "N0CALA", kind: "cancelled", clearedAt: new Date(), clearedBy: "system" });
    await flag(clubB, { personId: otherPerson, callSign: "N0CALB", kind: "expired" });

    expect(await notifyLicenseFlags(clubA)).toBe(2);
    expect(email.sent.map((m) => m.to)).toEqual(["kim@example.org", "manager@example.org"]);
    const values = email.sent[0]!.values!;
    expect(values).toEqual({
      clubName: "Sample Radio Club",
      count: "2",
      list: `N0CALA (Lee Sample): expired.\nhttps://club.example.org/membership/members/${lee}\n\nN0CALL (Pat Sample): class changed from General to Amateur Extra.\nhttps://club.example.org/membership/members/${pat}`,
    });
    expect(renderEmail("licenseFlags", values).subject).toBe("2 licenses to check at Sample Radio Club");

    // Already listed: nothing more to send. Another club's flags aren't touched.
    expect(await notifyLicenseFlags(clubA)).toBe(0);
    expect(email.sent).toHaveLength(2);
    expect(await unnotified(clubB)).toHaveLength(1);
  });

  it("keeps the flags for the next import when email isn't set up or the queue fails", async () => {
    await flag(clubA, { personId: pat, callSign: "N0CALL", kind: "expired" });
    email.configured = false;
    expect(await notifyLicenseFlags(clubA)).toBe(0);
    expect(await unnotified(clubA)).toHaveLength(1);

    email.configured = true;
    email.fail = true;
    await expect(notifyLicenseFlags(clubA)).rejects.toThrow("The queue is down");
    expect(await unnotified(clubA)).toHaveLength(1);

    email.fail = false;
    expect(await notifyLicenseFlags(clubA)).toBe(1);
    expect(await unnotified(clubA)).toHaveLength(0);
  });

  it("sends nothing with the membership module off or no manager with an address", async () => {
    await setSetting(clubA, "club.modules", { membership: false });
    await flag(clubA, { personId: pat, callSign: "N0CALL", kind: "cancelled" });
    expect(await notifyLicenseFlags(clubA)).toBe(0);
    expect(await unnotified(clubA)).toHaveLength(1);
    await setSetting(clubA, "club.modules", { membership: true });

    // Club B has flags, and its only membership manager has no address.
    const noEmail = await addPerson(clubB, "Ray Nomail", null);
    await withClub(clubB, async (tx) => grantRole(tx, "system", await roleId(tx, "membershipManager"), { person: noEmail }));
    expect(await notifyLicenseFlags(clubB)).toBe(0);
    expect(email.sent).toEqual([]);
    expect(await unnotified(clubB)).toHaveLength(1);

    expect(await notifyLicenseFlags(clubA)).toBe(1);
  });
});
