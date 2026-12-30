import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { club, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { setModuleEnabled } from "@/lib/modules";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import {
  ApplicationError,
  applicationHistory,
  createApplicationField,
  createHouseholdRule,
  createMembershipType,
  getApplication,
  listApplicationHouseholdMembers,
} from ".";
import { holdFccTable } from "../../db/test-fcc-lock.ts";

// The queue is replaced: each test sees the emails it would have sent. Sample data only.
const email = vi.hoisted(() => ({ sent: [] as { to: string | string[]; template: string; values?: Record<string, string> }[], configured: true }));
vi.mock("@/lib/email", async (original) => {
  const actual = await original<typeof import("@/lib/email")>();
  return {
    ...actual,
    sendEmail: async (_clubId: string, message: (typeof email.sent)[number]) => {
      if (!email.configured) throw new actual.EmailNotConfiguredError("Not set up");
      email.sent.push(message);
      return randomUUID();
    },
  };
});

const { checkJoinSpam, JOIN_MIN_FILL_MS, joinFormToken, JOIN_RATE_LIMIT, lookupCallSign, recordJoinAccepted, resetJoinRateLimit, submitJoinApplication } = await import("./join.ts");

const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const keyDir = mkdtempSync(join(tmpdir(), "myarc-join-"));
let freeType = "";
let paidType = "";
let fieldId = "";
const sample = { name: "Pat Sample", email: "pat@example.org" };

// Other test files load fcc_license too; see src/db/test-fcc-lock.ts.
let releaseFcc: () => Promise<void> = async () => {};
// Another file may hold the table for a while.
beforeAll(async () => {
  releaseFcc = await holdFccTable();
}, 120_000);
beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  await setSetting(clubA, "club.address", "https://club.example.org");
  const rules = { termMonths: 12, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false } as const;
  freeType = await inA((tx) => createMembershipType(tx, "system", { name: "Individual", priceCents: 0, ...rules }));
  paidType = await inA((tx) => createMembershipType(tx, "system", { name: "Family", priceCents: 3000, ...rules }));
  fieldId = await inA((tx) => createApplicationField(tx, "system", freeType, { label: "How did you hear about us?", helpText: "", kind: "text", choices: [], required: true }));
  // Made-up licenses; only the import may write the table.
  await inA(async (tx) => {
    await tx.execute(sql`select set_config('app.fcc_import', 'on', true)`);
    await tx.execute(sql`delete from fcc_license where call_sign in ('N0CALL', 'N0EXP')`);
    await tx.execute(sql`insert into fcc_license (call_sign, name, license_class, status, expires_on)
      values ('N0CALL', 'Pat Q Sample', 'G', 'A', '2034-05-01'), ('N0EXP', 'Sam Sample', null, 'E', '2020-01-01')`);
  });
});

afterAll(() => rmSync(keyDir, { recursive: true, force: true }));

beforeEach(() => {
  email.sent.length = 0;
  email.configured = true;
  resetJoinRateLimit();
});

describe("lookupCallSign", () => {
  it("returns the name, class name and expiry of a call sign on file, whatever its case and spacing", async () => {
    expect(await inA((tx) => lookupCallSign(tx, " n0call "))).toEqual({
      found: true,
      callSign: "N0CALL",
      name: "Pat Q Sample",
      licenseClass: "General",
      expiresOn: "2034-05-01",
    });
  });

  it("returns an expired license with no class as found, so the approver sees its expiry", async () => {
    expect(await inA((tx) => lookupCallSign(tx, "N0EXP"))).toMatchObject({ found: true, licenseClass: null, expiresOn: "2020-01-01" });
  });

  it("reports anything else as not found", async () => {
    for (const text of ["N0NONE", "", "a", "N0CALL'; --", "X".repeat(13)]) {
      expect(await inA((tx) => lookupCallSign(tx, text))).toEqual({ found: false });
    }
  });
});

describe("checkJoinSpam", () => {
  const shownAgo = (ms: number) => {
    vi.setSystemTime(Date.now() - ms);
    const token = joinFormToken();
    vi.useRealTimers();
    return token;
  };
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() }));
  afterEach(() => vi.useRealTimers());

  it("accepts a form filled in at a person's pace", () => {
    expect(checkJoinSpam({ token: shownAgo(10_000), website: "", ip: "192.0.2.1" })).toBe("ok");
  });

  it("accepts at once a token dated back by the minimum time, as an expired form gets", () => {
    expect(checkJoinSpam({ token: joinFormToken(Date.now() - JOIN_MIN_FILL_MS), website: "", ip: "192.0.2.2" })).toBe("ok");
  });

  it("catches the hidden field, a form sent too fast, an old, forged or missing token", () => {
    expect(checkJoinSpam({ token: shownAgo(10_000), website: "https://spam.example", ip: "192.0.2.1" })).toBe("honeypot");
    expect(checkJoinSpam({ token: shownAgo(1_000), website: "", ip: "192.0.2.1" })).toBe("tooFast");
    expect(checkJoinSpam({ token: shownAgo(25 * 3600_000), website: "", ip: "192.0.2.1" })).toBe("expired");
    const [time] = shownAgo(10_000).split(".");
    expect(checkJoinSpam({ token: `${time}.forged`, website: "", ip: "192.0.2.1" })).toBe("expired");
    expect(checkJoinSpam({ token: undefined, website: "", ip: "192.0.2.1" })).toBe("expired");
  });

  it("limits each address to 5 accepted applications an hour, and other addresses go on", () => {
    const token = shownAgo(10_000);
    for (let i = 0; i < JOIN_RATE_LIMIT; i++) {
      expect(checkJoinSpam({ token, website: "", ip: "192.0.2.9" })).toBe("ok");
      recordJoinAccepted("192.0.2.9");
    }
    expect(checkJoinSpam({ token, website: "", ip: "192.0.2.9" })).toBe("rateLimited");
    expect(checkJoinSpam({ token, website: "", ip: "192.0.2.10" })).toBe("ok");
    vi.setSystemTime(Date.now() + 3601_000);
    expect(checkJoinSpam({ token, website: "", ip: "192.0.2.9" })).toBe("ok");
  });

  it("doesn't count checks that weren't followed by an accepted application", () => {
    const token = shownAgo(10_000);
    for (let i = 0; i < JOIN_RATE_LIMIT * 2; i++) expect(checkJoinSpam({ token, website: "", ip: "192.0.2.11" })).toBe("ok");
  });

  it("keeps counting a busy address while many forged ones come and go", () => {
    const token = shownAgo(10_000);
    for (let i = 0; i < JOIN_RATE_LIMIT; i++) recordJoinAccepted("192.0.2.12");
    for (let i = 0; i < 12_000; i++) recordJoinAccepted(`198.51.${i >> 8}.${i & 255}`);
    // The busy address was seen longest ago, so the cap dropped it; new addresses still work.
    expect(checkJoinSpam({ token, website: "", ip: "203.0.113.1" })).toBe("ok");
    recordJoinAccepted("192.0.2.12");
    expect(checkJoinSpam({ token, website: "", ip: "192.0.2.12" })).toBe("ok");
  }, 30_000);
});

describe("submitJoinApplication", () => {
  it("stores, submits and routes the application, notes the lookup and emails the status link", async () => {
    const result = await submitJoinApplication(clubA, {
      ...sample,
      membershipTypeId: freeType,
      callSign: "n0call",
      licenseClass: "General",
      licenseExpiresOn: "2034-05-01",
      licenseLookup: "not_found",
      answers: { [fieldId]: "A friend" },
    });
    expect(result.emailed).toBe(true);
    const app = await inA((tx) => getApplication(tx, result.id));
    expect(app).toMatchObject({ status: "waiting_for_approval", callSign: "N0CALL", licenseLookup: "found", priceCents: 0 });
    const history = await inA((tx) => applicationHistory(tx, result.id));
    expect(history.map((event) => [event.actor, event.toStatus])).toEqual([
      ["applicant", "draft"],
      ["applicant", "submitted"],
      ["applicant", "waiting_for_approval"],
    ]);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]).toMatchObject({ to: "pat@example.org", template: "applicationReceived" });
    expect(email.sent[0]!.values!.statusUrl).toMatch(new RegExp(`^https://club\\.example\\.org/join/status/${result.id}\\?key=`));
  });

  it("looks up each household member's call sign and refuses a class that isn't an FCC name", async () => {
    const rules = { priceCents: 0, termMonths: 12, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: true } as const;
    const typeId = await inA((tx) => createMembershipType(tx, "system", { name: "Household", ...rules }));
    const ruleId = await inA((tx) => createHouseholdRule(tx, "system", typeId, { name: "Child", maxMembers: 2, priceCents: 0, votes: false }));
    const members = [
      { householdRuleId: ruleId, name: "Sam Sample", callSign: "n0exp", licenseLookup: "not_found" as const },
      { householdRuleId: ruleId, name: "Alex Sample", callSign: "N9NONE", licenseLookup: "found" as const },
    ];
    const { id } = await submitJoinApplication(clubA, { ...sample, membershipTypeId: typeId, householdMembers: members });
    expect((await inA((tx) => listApplicationHouseholdMembers(tx, id))).map((m) => [m.callSign, m.licenseLookup])).toEqual([
      ["N0EXP", "found"],
      ["N9NONE", "not_found"],
    ]);
    const refused = await submitJoinApplication(clubA, { ...sample, membershipTypeId: typeId, householdMembers: [{ ...members[0]!, licenseClass: "Expert" }] }).then(
      () => "no error",
      (error: ApplicationError) => `${error.field}:${error.code}`,
    );
    expect(refused).toBe("householdMembers.0.licenseClass:unknown");
    const notList = await submitJoinApplication(clubA, { ...sample, membershipTypeId: typeId, householdMembers: "Sam" as never }).then(
      () => "no error",
      (error: ApplicationError) => `${error.field}:${error.code}`,
    );
    expect(notList).toBe("householdMembers:invalid");
  });

  it("notes an unknown call sign, and no lookup without one", async () => {
    const unknown = await submitJoinApplication(clubA, { ...sample, membershipTypeId: paidType, callSign: "N0NONE", licenseLookup: "found" });
    const none = await submitJoinApplication(clubA, { ...sample, membershipTypeId: paidType });
    expect(await inA((tx) => getApplication(tx, unknown.id))).toMatchObject({ licenseLookup: "not_found", status: "waiting_for_payment", priceCents: 3000 });
    expect(await inA((tx) => getApplication(tx, none.id))).toMatchObject({ licenseLookup: null, callSign: null });
  });

  it("stores nothing when the input is invalid or an answer is missing", async () => {
    const before = await inA((tx) => tx.execute(sql`select count(*)::int as n from application`));
    await expect(submitJoinApplication(clubA, { ...sample, membershipTypeId: freeType, email: "nope" })).rejects.toMatchObject({ field: "email" });
    await expect(submitJoinApplication(clubA, { ...sample, membershipTypeId: freeType })).rejects.toMatchObject({ field: "answers" });
    await expect(submitJoinApplication(clubA, { ...sample, membershipTypeId: randomUUID() })).rejects.toBeInstanceOf(ApplicationError);
    const after = await inA((tx) => tx.execute(sql`select count(*)::int as n from application`));
    expect(after.rows).toEqual(before.rows);
  });

  it("refuses a license class that isn't an FCC class name, and stores nothing", async () => {
    await expect(submitJoinApplication(clubA, { ...sample, membershipTypeId: paidType, email: "class@example.org", licenseClass: "Ham Extra" })).rejects.toMatchObject({
      field: "licenseClass",
      code: "unknown",
    });
    const { rows } = await inA((tx) => tx.execute(sql`select count(*)::int as n from application where email = 'class@example.org'`));
    expect(rows).toEqual([{ n: 0 }]);
  });

  it("refuses a type of another club", async () => {
    await expect(submitJoinApplication(clubB, { ...sample, membershipTypeId: paidType })).rejects.toMatchObject({ field: "membershipTypeId", code: "notFound" });
  });

  it("keeps the application when the club has no email set up, and says no email went", async () => {
    email.configured = false;
    const result = await submitJoinApplication(clubA, { ...sample, membershipTypeId: paidType });
    expect(result.emailed).toBe(false);
    expect(await inA((tx) => getApplication(tx, result.id))).not.toBeNull();
  });

  it("refuses applications while the membership module is off", async () => {
    await inA((tx) => setModuleEnabled(tx, "system", "membership", false));
    try {
      await expect(submitJoinApplication(clubA, { ...sample, membershipTypeId: paidType })).rejects.toMatchObject({ field: "club", code: "closed" });
    } finally {
      await inA((tx) => setModuleEnabled(tx, "system", "membership", true));
    }
  });
});

afterAll(() => releaseFcc());
