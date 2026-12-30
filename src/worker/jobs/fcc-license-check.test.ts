// The fcc.license-check job (docs/specs/license-flags.md): it waits for the import that queued it,
// then updates the club's records and emails its managers. Sample data only.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { club, licenseFlag, memberRecord, person, role, withClub, type ClubTransaction } from "../../db/index.ts";
import { holdFccTable } from "../../db/test-fcc-lock.ts";
import { FCC_IMPORT_LOCK } from "../../lib/fcc/import.ts";
import { updateMemberRecord } from "../../lib/membership/record.ts";
import { grantRole, seedDefaultRoles } from "../../lib/permissions/index.ts";
import { setSetting } from "../../lib/settings/index.ts";

const sent = vi.hoisted(() => [] as { to: string | string[]; template: string }[]);
vi.mock("../../lib/email/index.ts", async (original) => ({
  ...(await original<object>()),
  sendEmail: async (_clubId: string, message: (typeof sent)[number]) => {
    sent.push(message);
    return "job";
  },
}));
const { fccLicenseCheckJob } = await import("./fcc-license-check.ts");

const clubId = randomUUID();
const otherClub = randomUUID();
let pat = "";
let otherPat = "";
// Other test files load fcc_license too; see src/db/test-fcc-lock.ts.
let releaseFcc: () => Promise<void> = async () => {};
beforeAll(async () => {
  releaseFcc = await holdFccTable();
}, 120_000);
beforeAll(async () => {
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  await setSetting(clubId, "club.address", "https://club.example.org");
  await withClub(clubId, async (tx) => {
    await seedDefaultRoles(tx, "system");
    const manager = (await tx.insert(person).values({ clubId, name: "Sam Manager", email: "manager@example.org" }).returning({ id: person.id }))[0]!.id;
    const [managerRole] = await tx.select({ id: role.id }).from(role).where(eq(role.key, "membershipManager"));
    await grantRole(tx, "system", managerRole!.id, { person: manager });
    pat = (await tx.insert(person).values({ clubId, name: "Pat Sample" }).returning({ id: person.id }))[0]!.id;
    await updateMemberRecord(tx, "system", pat, { callSign: "N0FLJ", licenseClass: "G" });
  });
  // Another club with the same call sign: a check for the first club leaves it alone.
  await withClub(otherClub, async (tx) => {
    await tx.insert(club).values({ id: otherClub, name: "Other Sample Club" });
    otherPat = (await tx.insert(person).values({ clubId: otherClub, name: "Pat Other" }).returning({ id: person.id }))[0]!.id;
    await updateMemberRecord(tx, "system", otherPat, { callSign: "N0FLJ", licenseClass: "G" });
  });
});
const fcc = (tx: ClubTransaction, statement: ReturnType<typeof sql>) =>
  tx.execute(sql`select set_config('app.fcc_import', 'on', true)`).then(() => tx.execute(statement));
afterAll(async () => {
  await withClub(clubId, (tx) => fcc(tx, sql`delete from fcc_license where call_sign = 'N0FLJ'`));
  await releaseFcc();
});

describe("the fcc.license-check job", () => {
  it("waits for the import to commit, then updates the records and emails the managers", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    let commit = () => {};
    let locked = () => {};
    const isLocked = new Promise<void>((done) => (locked = done));
    // An import still in its transaction: it holds the lock and its new row isn't visible yet.
    const importing = withClub(clubId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${FCC_IMPORT_LOCK}))`);
      await fcc(tx, sql`insert into fcc_license (call_sign, name, license_class, status, expires_on) values ('N0FLJ', 'Pat Sample', 'E', 'A', '2034-05-01')`);
      locked();
      await new Promise<void>((done) => (commit = done));
    });
    await isLocked;
    let finished = false;
    const job = withClub(clubId, (tx) => fccLicenseCheckJob({ id: randomUUID(), name: "fcc.license-check", clubId, payload: {}, attempt: 1, tx })).then(() => {
      finished = true;
    });
    await new Promise((done) => setTimeout(done, 300));
    expect(finished).toBe(false);
    commit();
    await importing;
    await job;

    const [record] = await withClub(clubId, (tx) => tx.select().from(memberRecord).where(eq(memberRecord.personId, pat)));
    expect(record).toMatchObject({ licenseClass: "E", licenseExpiresOn: "2034-05-01", licenseState: "active" });
    const [other] = await withClub(otherClub, (tx) => tx.select().from(memberRecord).where(eq(memberRecord.personId, otherPat)));
    expect(other).toMatchObject({ licenseClass: "G", fccRefreshedAt: null, licenseState: null });
    expect(await withClub(otherClub, (tx) => tx.select().from(licenseFlag))).toEqual([]);
    expect(sent).toEqual([expect.objectContaining({ to: "manager@example.org", template: "licenseFlags" })]);
    expect(log).toHaveBeenCalledWith("FCC license check: 1 member records refreshed, 1 flags added, 1 listed in an email.");
    log.mockRestore();
  });
});
