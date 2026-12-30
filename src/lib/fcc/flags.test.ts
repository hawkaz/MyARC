// The license check after an FCC import (docs/specs/license-flags.md). fcc_license is shared by
// every test file, so each check loads its own call signs in the transaction it runs in and
// removes them before it commits.
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, licenseFlag, memberRecord, person, withClub, type ClubTransaction } from "@/db";
import { updateMemberRecord } from "../membership/record.ts";
import { checkLicenses, clearLicenseFlag, listLicenseFlags } from "./flags.ts";

const clubA = randomUUID();
const clubB = randomUUID();
type Fcc = { callSign: string; licenseClass: string | null; status: string; expiresOn: string | null };

/** Runs checkLicenses in clubId with these FCC rows loaded in the same transaction. */
const check = (clubId: string, fcc: Fcc[]) =>
  withClub(clubId, async (tx) => {
    await tx.execute(sql`select set_config('app.fcc_import', 'on', true)`);
    for (const f of fcc) {
      await tx.execute(sql`delete from fcc_license where call_sign = ${f.callSign}`);
      await tx.execute(sql`insert into fcc_license (call_sign, name, license_class, status, expires_on)
        values (${f.callSign}, 'Sample', ${f.licenseClass}, ${f.status}, ${f.expiresOn})`);
    }
    await tx.execute(sql`select set_config('app.fcc_import', 'off', true)`);
    const counts = await checkLicenses(tx);
    // Left in the table, they would count against the import's half-the-rows guard in other files.
    await tx.execute(sql`select set_config('app.fcc_import', 'on', true)`);
    for (const f of fcc) await tx.execute(sql`delete from fcc_license where call_sign = ${f.callSign}`);
    return counts;
  });
const addMember = (clubId: string, name: string, callSign: string, licenseClass: "T" | "G" | "E" | null) =>
  withClub(clubId, async (tx) => {
    const id = (await tx.insert(person).values({ clubId, name }).returning({ id: person.id }))[0]!.id;
    await updateMemberRecord(tx, "system", id, { callSign, licenseClass, licenseExpiresOn: "2030-01-01" });
    return id;
  });
const record = (clubId: string, personId: string) =>
  withClub(clubId, async (tx) => (await tx.select().from(memberRecord).where(eq(memberRecord.personId, personId)))[0]!);
const flags = (clubId: string, personId: string) =>
  withClub(clubId, (tx: ClubTransaction) =>
    tx
      .select({ kind: licenseFlag.kind, callSign: licenseFlag.callSign, previousClass: licenseFlag.previousClass, newClass: licenseFlag.newClass })
      .from(licenseFlag)
      .where(eq(licenseFlag.personId, personId))
      .orderBy(licenseFlag.kind),
  );
const audits = (clubId: string, personId: string) =>
  withClub(clubId, (tx) =>
    tx
      .select({ before: auditEntry.before, after: auditEntry.after, actor: auditEntry.actor })
      .from(auditEntry)
      .where(and(eq(auditEntry.action, "memberRecord.update"), eq(auditEntry.targetId, personId)))
      .orderBy(auditEntry.seq),
  );

let upgraded = "";
let expired = "";
let cancelled = "";
let unlisted = "";
let blank = "";
let terminated = "";
let other = "";
const FCC: Fcc[] = [
  { callSign: "N0FLA", licenseClass: "E", status: "A", expiresOn: "2034-05-01" },
  { callSign: "N0FLB", licenseClass: "G", status: "E", expiresOn: "2024-01-01" },
  { callSign: "N0FLC", licenseClass: "T", status: "C", expiresOn: "2031-01-01" },
  { callSign: "N0FLE", licenseClass: "G", status: "A", expiresOn: "2032-02-02" },
  { callSign: "N0FLF", licenseClass: "T", status: "T", expiresOn: "2031-01-01" },
];

beforeAll(async () => {
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  upgraded = await addMember(clubA, "Pat Sample", "N0FLA", "G");
  expired = await addMember(clubA, "Lee Sample", "N0FLB", "G");
  cancelled = await addMember(clubA, "Sam Sample", "N0FLC", "T");
  unlisted = await addMember(clubA, "Kim Sample", "N0FLD", "T");
  blank = await addMember(clubA, "Ash Sample", "N0FLE", null);
  terminated = await addMember(clubA, "Jo Sample", "N0FLF", "T");
  other = await addMember(clubB, "Other Sample", "N0FLA", "G");
});

describe("checkLicenses", () => {
  it("updates each record from the FCC data, audited, and flags what changed", async () => {
    expect(await check(clubA, FCC)).toEqual({ refreshed: 5, flagged: 4 });

    const up = await record(clubA, upgraded);
    expect(up).toMatchObject({ licenseClass: "E", licenseExpiresOn: "2034-05-01", licenseState: "active" });
    expect(up.fccRefreshedAt).toBeInstanceOf(Date);
    expect(await flags(clubA, upgraded)).toEqual([{ kind: "classChanged", callSign: "N0FLA", previousClass: "G", newClass: "E" }]);
    expect((await audits(clubA, upgraded)).at(-1)).toEqual({
      actor: "system",
      before: { licenseClass: "G", licenseExpiresOn: "2030-01-01" },
      after: { licenseClass: "E", licenseExpiresOn: "2034-05-01" },
    });

    expect(await record(clubA, expired)).toMatchObject({ licenseState: "expired", licenseExpiresOn: "2024-01-01" });
    expect(await flags(clubA, expired)).toEqual([{ kind: "expired", callSign: "N0FLB", previousClass: null, newClass: null }]);
    expect(await record(clubA, cancelled)).toMatchObject({ licenseState: "cancelled" });
    expect(await flags(clubA, cancelled)).toEqual([{ kind: "cancelled", callSign: "N0FLC", previousClass: null, newClass: null }]);
    // T (terminated) counts as cancelled.
    expect(await record(clubA, terminated)).toMatchObject({ licenseState: "cancelled" });
    expect(await flags(clubA, terminated)).toEqual([{ kind: "cancelled", callSign: "N0FLF", previousClass: null, newClass: null }]);

    // A record with no class takes the FCC's class without a flag.
    expect(await record(clubA, blank)).toMatchObject({ licenseClass: "G", licenseState: "active" });
    expect(await flags(clubA, blank)).toEqual([]);
  });

  it("leaves a record whose call sign isn't in the FCC data as it is", async () => {
    expect(await record(clubA, unlisted)).toMatchObject({ licenseClass: "T", fccRefreshedAt: null, licenseState: null });
    expect(await flags(clubA, unlisted)).toEqual([]);
  });

  it("adds no flag and no audit entry when run again on the same data", async () => {
    const before = await audits(clubA, upgraded);
    expect(await check(clubA, FCC)).toEqual({ refreshed: 5, flagged: 0 });
    expect(await audits(clubA, upgraded)).toEqual(before);
    expect(await flags(clubA, expired)).toHaveLength(1);
  });

  it("flags an active license that expires by date", async () => {
    const later = FCC.map((f) => (f.callSign === "N0FLE" ? { ...f, expiresOn: "2020-02-02" } : f));
    expect(await check(clubA, later)).toEqual({ refreshed: 5, flagged: 1 });
    expect(await flags(clubA, blank)).toEqual([{ kind: "expired", callSign: "N0FLE", previousClass: null, newClass: null }]);
  });

  it("changes nothing when none of the club's call signs is in the FCC data", async () => {
    const clubC = randomUUID();
    await withClub(clubC, (tx) => tx.insert(club).values({ id: clubC, name: "Sample Radio Club" }));
    const nobody = await addMember(clubC, "Lou Sample", "N0FLZ", "G");
    const before = await audits(clubC, nobody);
    expect(await check(clubC, [])).toEqual({ refreshed: 0, flagged: 0 });
    expect(await record(clubC, nobody)).toMatchObject({ licenseClass: "G", fccRefreshedAt: null, licenseState: null });
    expect(await flags(clubC, nobody)).toEqual([]);
    expect(await audits(clubC, nobody)).toEqual(before);
  });

  it("touches only the club's own records", async () => {
    expect(await record(clubB, other)).toMatchObject({ licenseClass: "G", fccRefreshedAt: null });
    expect(await flags(clubB, other)).toEqual([]);
    const recordA = await record(clubA, upgraded);
    const auditsA = await audits(clubA, upgraded);
    expect(await check(clubB, FCC)).toEqual({ refreshed: 1, flagged: 1 });
    expect(await record(clubB, other)).toMatchObject({ licenseClass: "E", licenseState: "active" });
    expect(await record(clubA, upgraded)).toEqual(recordA);
    expect(await audits(clubA, upgraded)).toEqual(auditsA);
    expect(await flags(clubA, upgraded)).toHaveLength(1);
  });
});

describe("the license_flag table", () => {
  const insert = (values: Partial<typeof licenseFlag.$inferInsert>) =>
    withClub(clubA, (tx) => tx.insert(licenseFlag).values({ personId: upgraded, callSign: "N0FLA", kind: "expired", ...values })).then(
      () => "inserted",
      (error: { cause?: { constraint?: string } }) => error.cause?.constraint ?? String(error),
    );

  it("rejects an unknown kind, stray or missing classes, a clearer without a time and another club's person", async () => {
    expect(await insert({ kind: "lost" as "expired" })).toBe("license_flag_kind");
    expect(await insert({ previousClass: "G", newClass: "E" })).toBe("license_flag_classes");
    expect(await insert({ kind: "classChanged", previousClass: "G" })).toBe("license_flag_classes");
    expect(await insert({ clearedBy: "system" })).toBe("license_flag_cleared");
    expect(await insert({ personId: other })).toBe("license_flag_person_fk");
    expect(await insert({ kind: "classChanged", previousClass: "G", newClass: "E", clearedAt: new Date(), clearedBy: "system" })).toBe("inserted");
  });

  it("rejects an unknown license state on a record", async () => {
    const result = await withClub(clubA, (tx) =>
      tx.update(memberRecord).set({ licenseState: "lost" as "active" }).where(eq(memberRecord.personId, upgraded)),
    ).then(
      () => "updated",
      (error: { cause?: { constraint?: string } }) => error.cause?.constraint ?? String(error),
    );
    expect(result).toBe("member_record_license_state");
  });
});

describe("listLicenseFlags and clearLicenseFlag", () => {
  const clears = (flagId: string) =>
    withClub(clubA, (tx) => tx.select({ actor: auditEntry.actor, after: auditEntry.after }).from(auditEntry).where(and(eq(auditEntry.action, "licenseFlag.clear"), eq(auditEntry.targetId, flagId))).orderBy(auditEntry.seq));

  it("lists a person's uncleared flags, newest first", async () => {
    const listed = await withClub(clubA, (tx) => listLicenseFlags(tx, expired));
    expect(listed.map((f) => f.kind)).toEqual(["expired"]);
    expect(await withClub(clubA, (tx) => listLicenseFlags(tx, "not-an-id"))).toEqual([]);
    // Another club's flags for the same call sign aren't listed.
    expect(await withClub(clubB, (tx) => listLicenseFlags(tx, upgraded))).toEqual([]);
  });

  it("clears a flag once, audited, and only in its own club", async () => {
    const [flag] = await withClub(clubA, (tx) => listLicenseFlags(tx, expired));
    expect(await withClub(clubB, (tx) => clearLicenseFlag(tx, "manager", expired, flag!.id))).toBeNull();
    // Another person's page can't clear it.
    expect(await withClub(clubA, (tx) => clearLicenseFlag(tx, "manager", upgraded, flag!.id))).toBeNull();
    expect(await withClub(clubA, (tx) => listLicenseFlags(tx, expired))).toHaveLength(1);
    expect(await withClub(clubA, (tx) => clearLicenseFlag(tx, "manager", expired, flag!.id))).toBe("expired");
    expect(await withClub(clubA, (tx) => listLicenseFlags(tx, expired))).toEqual([]);
    const [stored] = await withClub(clubA, (tx) => tx.select().from(licenseFlag).where(eq(licenseFlag.id, flag!.id)));
    expect(stored).toMatchObject({ clearedBy: "manager" });
    expect(stored!.clearedAt).toBeInstanceOf(Date);
    expect(await clears(flag!.id)).toEqual([{ actor: "manager", after: { personId: expired, callSign: "N0FLB", kind: "expired" } }]);

    // Already cleared: nothing changes.
    expect(await withClub(clubA, (tx) => clearLicenseFlag(tx, "manager", expired, flag!.id))).toBeNull();
    expect(await clears(flag!.id)).toHaveLength(1);
    expect(await withClub(clubA, (tx) => clearLicenseFlag(tx, "manager", expired, "not-an-id"))).toBeNull();
  });
});
