import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { application, auditEntry, club, youthConsent, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { EXPORT_TABLES, exportColumns } from "@/lib/export";
import { setSetting } from "@/lib/settings";
import { createApplication, createMembershipType } from ".";
import { hashLinkToken } from "./link-token.ts";
import {
  ConsentError,
  createConsentRequest,
  deleteExpiredConsentRequests,
  findConsentRequest,
  giveConsent,
  isUnder13,
  parseDateOfBirth,
} from "./youth.ts";

// Sample data only. The clubs keep the default time zone, UTC.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const NOW = new Date("2027-06-15T12:00:00Z");
const DAY = 86_400_000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
const guardian = { dateOfBirth: "2018-03-04", guardianName: "Sam Sample", guardianEmail: "sam@example.org" };
const request = (input: Record<string, unknown> = {}, now = NOW) => inA((tx) => createConsentRequest(tx, { ...guardian, ...input }, now));
const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ConsentError);
  return `${(error as ConsentError).field}:${(error as ConsentError).code}`;
};

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
});

describe("isUnder13 and parseDateOfBirth", () => {
  it("is true until the 13th birthday", () => {
    expect(isUnder13("2014-06-15", "2027-06-14")).toBe(true);
    expect(isUnder13("2014-06-15", "2027-06-15")).toBe(false);
    expect(isUnder13("2000-01-01", "2027-06-15")).toBe(false);
  });

  it("moves a 29 February birthday to 1 March in a common year", () => {
    expect(isUnder13("2012-02-29", "2025-02-28")).toBe(true);
    expect(isUnder13("2012-02-29", "2025-03-01")).toBe(false);
    expect(isUnder13("2016-02-29", "2029-02-28")).toBe(true);
    expect(isUnder13("2016-02-29", "2029-03-01")).toBe(false);
  });

  it("refuses dates that aren't real, are after today or are too long ago", () => {
    expect(parseDateOfBirth(" 2018-03-04 ", "2027-06-15")).toBe("2018-03-04");
    expect(parseDateOfBirth("1907-06-15", "2027-06-15")).toBe("1907-06-15");
    for (const [text, code] of [
      ["", "required"],
      [undefined, "required"],
      ["2018-02-30", "notDate"],
      ["4 March 2018", "notDate"],
      ["2027-06-16", "future"],
      ["1907-06-14", "tooOld"],
    ] as const) {
      expect(() => parseDateOfBirth(text, "2027-06-15"), String(text)).toThrow(expect.objectContaining({ field: "dateOfBirth", code }));
    }
  });
});

describe("consent requests", () => {
  it("stores only the token's hash, expires in 7 days and audits without personal data", async () => {
    const { id, token } = await request();
    const [row] = await inA((tx) => tx.select().from(youthConsent).where(eq(youthConsent.id, id)));
    expect(row).toMatchObject({ dateOfBirth: "2018-03-04", guardianName: "Sam Sample", guardianEmail: "sam@example.org", consentedAt: null, usedAt: null });
    expect(row!.tokenHash).toBe(hashLinkToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row!.expiresAt.getTime()).toBe(later(7).getTime());
    const audit = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, id)).orderBy(auditEntry.seq));
    expect(audit).toMatchObject([{ actor: "applicant", action: "youthConsent.request", targetType: "youthConsent", before: null, after: null }]);
    expect((await request()).token).not.toBe(token);
  });

  it("refuses bad input and anyone 13 or over, storing nothing", async () => {
    const before = (await inA((tx) => tx.select().from(youthConsent))).length;
    expect(await refusal(request({ dateOfBirth: "2014-06-15" }))).toBe("dateOfBirth:notUnder13");
    expect(await refusal(request({ dateOfBirth: "soon" }))).toBe("dateOfBirth:notDate");
    expect(await refusal(request({ guardianName: "  " }))).toBe("guardianName:required");
    expect(await refusal(request({ guardianName: "x".repeat(201) }))).toBe("guardianName:tooLong");
    expect(await refusal(request({ guardianEmail: "" }))).toBe("guardianEmail:required");
    expect(await refusal(request({ guardianEmail: "sam at example.org" }))).toBe("guardianEmail:invalid");
    expect((await inA((tx) => tx.select().from(youthConsent))).length).toBe(before);
  });

  it("finds a working link only", async () => {
    const { id, token } = await request();
    const find = (t: unknown, now = NOW, clubId = clubA) => withClub(clubId, (tx) => findConsentRequest(tx, t, now));
    expect(await find(token)).toMatchObject({ id, dateOfBirth: "2018-03-04", guardianEmail: "sam@example.org", consentedAt: null });
    const changed = (token[0] === "A" ? "B" : "A") + token.slice(1);
    expect(await find(changed)).toBeNull();
    expect(await find("not a token")).toBeNull();
    expect(await find(token, later(7))).toBeNull();
    expect(await find(token, NOW, clubB)).toBeNull();
    await inA((tx) => tx.update(youthConsent).set({ usedAt: NOW }).where(eq(youthConsent.id, id)));
    expect(await find(token)).toBeNull();
  });

  it("records consent once, gives 30 days to apply and audits it", async () => {
    const { id, token } = await request();
    const given = await inA((tx) => giveConsent(tx, token, later(2)));
    expect(given).toMatchObject({ id, consentedAt: later(2), expiresAt: later(32) });
    const again = await inA((tx) => giveConsent(tx, token, later(3)));
    expect(again?.consentedAt?.getTime()).toBe(later(2).getTime());
    expect(again?.expiresAt.getTime()).toBe(later(32).getTime());
    const audit = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, id)).orderBy(auditEntry.seq));
    expect(audit.map((entry) => [entry.actor, entry.action])).toEqual([
      ["applicant", "youthConsent.request"],
      ["guardian", "youthConsent.give"],
    ]);
    expect(await inA((tx) => giveConsent(tx, token, later(33)))).toBeNull();
    expect(await inA((tx) => giveConsent(tx, "not a token", later(3)))).toBeNull();
  });

  it("deletes expired requests no application used, and audits the count", async () => {
    await inA((tx) => tx.delete(youthConsent).where(eq(youthConsent.clubId, clubA)));
    const stale = await request();
    const consented = await request();
    await inA((tx) => giveConsent(tx, consented.token, NOW));
    const fresh = await request({}, later(5));
    const applied = await request();
    const typeId = await inA((tx) =>
      createMembershipType(tx, "system", {
        name: "Youth",
        priceCents: 0,
        termMonths: 12,
        renewalModel: "anniversary",
        proration: "none",
        votes: false,
        eligibilityNotes: "",
        householdAllowed: false,
      }),
    );
    const applicationId = await inA((tx) => createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "sam@example.org" }));
    await inA((tx) => tx.update(application).set({ youthConsentId: applied.id }).where(eq(application.id, applicationId)));
    const deleted = await inA((tx) => deleteExpiredConsentRequests(tx, later(8)));
    expect(deleted).toBe(1);
    const left = (await inA((tx) => tx.select({ id: youthConsent.id }).from(youthConsent))).map((row) => row.id).sort();
    expect(left).toEqual([consented.id, fresh.id, applied.id].sort());
    expect(left).not.toContain(stale.id);
    const [entry] = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.action, "youthConsent.expire")).orderBy(auditEntry.seq));
    expect(entry).toMatchObject({ actor: "system", after: { count: 1 } });
    expect(await inA((tx) => deleteExpiredConsentRequests(tx, later(8)))).toBe(0);
  });

  it("works out the age on the club's date", async () => {
    // 2027-06-15T02:00Z is still 14 June in Phoenix: a child born 2014-06-15 is 12 there.
    await setSetting(clubA, "club.timeZone", "America/Phoenix");
    try {
      const early = new Date("2027-06-15T02:00:00Z");
      expect((await request({ dateOfBirth: "2014-06-15" }, early)).token).toBeTruthy();
      expect(await refusal(request({ dateOfBirth: "2014-06-15" }, new Date("2027-06-15T08:00:00Z")))).toBe("dateOfBirth:notUnder13");
    } finally {
      await setSetting(clubA, "club.timeZone", "UTC");
    }
  });

  it("lets an application hold only its own club's request", async () => {
    const { id } = await request();
    const typeId = await withClub(clubB, (tx) =>
      createMembershipType(tx, "system", { name: "Individual", priceCents: 0, termMonths: 12, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false }),
    );
    const applicationId = await withClub(clubB, (tx) => createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org" }));
    await expect(withClub(clubB, (tx) => tx.update(application).set({ youthConsentId: id }).where(eq(application.id, applicationId)))).rejects.toThrow();
  });

  it("is in the full data export without the token hash", () => {
    expect(EXPORT_TABLES).toContain(youthConsent);
    const names = exportColumns(youthConsent).map((column) => column.name);
    expect(names).toEqual(["id", "date_of_birth", "guardian_name", "guardian_email", "expires_at", "consented_at", "used_at", "created_at"]);
    expect(exportColumns(application).map((column) => column.name)).toContain("youth_consent_id");
  });
});
