import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { application, club, youthConsent, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { renderEmail } from "@/lib/email";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { createMembershipType } from ".";
import { hashLinkToken } from "./link-token.ts";
import { createConsentRequest } from "./youth.ts";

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

const { askGuardianConsent, confirmConsent, openConsent } = await import("./youth-request.ts");
const { submitJoinApplication } = await import("./join.ts");

const clubId = randomUUID();
const inClub = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubId, fn);
const keyDir = mkdtempSync(join(tmpdir(), "myarc-youth-"));
const guardian = { guardianName: "Sam Sample", guardianEmail: "sam@example.org" };
let typeId = "";
// A date of birth this many years and a day or so before the club's date (UTC).
const born = (years: number, days = 0) => {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await inClub((tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  await setSetting(clubId, "club.address", "https://club.example.org");
  // The queue is mocked; confirming consent checks only that a transport is chosen.
  await setSetting(clubId, "email.transport", "smtp");
  typeId = await inClub((tx) =>
    createMembershipType(tx, "system", { name: "Individual", priceCents: 0, termMonths: 12, renewalModel: "anniversary", proration: "none", votes: true, eligibilityNotes: "", householdAllowed: false }),
  );
});

afterAll(() => rmSync(keyDir, { recursive: true, force: true }));

beforeEach(async () => {
  email.sent.length = 0;
  email.configured = true;
  await setSetting(clubId, "membership.youth", true);
});

describe("askGuardianConsent", () => {
  it("stores the request and emails the guardian the notice with the link", async () => {
    expect(await askGuardianConsent(clubId, { dateOfBirth: born(10), ...guardian })).toEqual({ emailed: true });
    expect(email.sent).toHaveLength(1);
    const sent = email.sent[0]!;
    expect(sent).toMatchObject({ to: "sam@example.org", template: "youthConsentRequest", values: { clubName: "Sample Radio Club", guardianName: "Sam Sample", days: "7", contact: "https://club.example.org" } });
    const url = sent.values!.consentUrl!;
    expect(url).toMatch(/^https:\/\/club\.example\.org\/join\/consent\/[A-Za-z0-9_-]{43}$/);
    const [row] = await inClub((tx) => tx.select().from(youthConsent).where(eq(youthConsent.tokenHash, hashLinkToken(url.split("/").pop()!))));
    expect(row).toMatchObject({ dateOfBirth: born(10), guardianName: "Sam Sample", guardianEmail: "sam@example.org", consentedAt: null });
    // The direct notice says what was collected, why, what's next and how it's deleted.
    const { text } = renderEmail("youthConsentRequest", sent.values);
    for (const words of ["date of birth", "only to ask for your consent", "doesn't sell them", "within 7 days", "deletes", "at https://club.example.org", "withdraw consent", url]) {
      expect(text).toContain(words);
    }
  });

  it("keeps nothing when the club has no email set up", async () => {
    email.configured = false;
    const before = (await inClub((tx) => tx.select().from(youthConsent))).length;
    expect(await askGuardianConsent(clubId, { dateOfBirth: born(10), ...guardian })).toEqual({ emailed: false });
    expect((await inClub((tx) => tx.select().from(youthConsent))).length).toBe(before);
  });

  it("refuses bad input and asks nothing with youth membership off", async () => {
    await expect(askGuardianConsent(clubId, { dateOfBirth: born(10), guardianName: "", guardianEmail: "sam@example.org" })).rejects.toMatchObject({ field: "guardianName", code: "required" });
    await expect(askGuardianConsent(clubId, { dateOfBirth: born(13), ...guardian })).rejects.toMatchObject({ field: "dateOfBirth", code: "notUnder13" });
    await setSetting(clubId, "membership.youth", false);
    await expect(askGuardianConsent(clubId, { dateOfBirth: born(10), ...guardian })).rejects.toMatchObject({ field: "club", code: "closed" });
    expect(email.sent).toEqual([]);
  });
});

describe("submitJoinApplication with youth membership on", () => {
  const apply = (dateOfBirth?: string) => submitJoinApplication(clubId, { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org", ...(dateOfBirth === undefined ? {} : { dateOfBirth }) });

  it("takes an applicant of 13 or over without storing the date of birth", async () => {
    const { id } = await apply(born(13));
    const [row] = await inClub((tx) => tx.select().from(application).where(eq(application.id, id)));
    expect(row).toMatchObject({ status: "waiting_for_approval", youthConsentId: null });
    expect(JSON.stringify(row)).not.toContain(born(13));
  });

  it("refuses a missing date of birth and one under 13 without consent", async () => {
    await expect(apply()).rejects.toMatchObject({ field: "dateOfBirth", code: "required" });
    await expect(apply("not a date")).rejects.toMatchObject({ field: "dateOfBirth", code: "notDate" });
    await expect(apply(born(13, 1))).rejects.toMatchObject({ field: "dateOfBirth", code: "needsConsent" });
  });

  it("asks no date of birth with youth membership off", async () => {
    await setSetting(clubId, "membership.youth", false);
    expect((await apply()).id).toBeTruthy();
  });
});

describe("consent from the link", () => {
  const newRequest = () => inClub((tx) => createConsentRequest(tx, { dateOfBirth: born(10), ...guardian }));
  const apply = (consentToken: string) => submitJoinApplication(clubId, { membershipTypeId: typeId, name: "Kim Sample", email: "sam@example.org", consentToken });

  it("opens a working link only while youth membership is on", async () => {
    const { id, token } = await newRequest();
    expect(await openConsent(clubId, token)).toMatchObject({ id, consentedAt: null });
    expect(await openConsent(clubId, "not a token")).toBeNull();
    await setSetting(clubId, "membership.youth", false);
    expect(await openConsent(clubId, token)).toBeNull();
    expect(await confirmConsent(clubId, token)).toBeNull();
  });

  it("records consent and emails the guardian a confirmation once", async () => {
    const { token } = await newRequest();
    const given = await confirmConsent(clubId, token);
    expect(given).toMatchObject({ consentedAt: expect.any(Date) });
    expect(email.sent).toMatchObject([{ to: "sam@example.org", template: "youthConsentGiven", values: { guardianName: "Sam Sample", days: "30" } }]);
    expect(renderEmail("youthConsentGiven", email.sent[0]!.values).text).toContain("withdraw it");
    await confirmConsent(clubId, token);
    expect(email.sent).toHaveLength(1);
  });

  it("records nothing when the club has no email set up, so the confirmation can't be skipped", async () => {
    const other = await newRequest();
    await setSetting(clubId, "email.transport", "none");
    try {
      expect(await confirmConsent(clubId, other.token)).toBe("noEmail");
      expect((await openConsent(clubId, other.token))?.consentedAt).toBeNull();
    } finally {
      await setSetting(clubId, "email.transport", "smtp");
    }
  });

  it("sends one confirmation for two presses at once", async () => {
    const { token } = await newRequest();
    await Promise.all([confirmConsent(clubId, token), confirmConsent(clubId, token)]);
    expect(email.sent.filter((sent) => sent.template === "youthConsentGiven")).toHaveLength(1);
  });

  it("sends the application with the consent and uses the link up", async () => {
    const { id: consentId, token } = await newRequest();
    await expect(apply(token)).rejects.toMatchObject({ field: "consent", code: "notFound" });
    await confirmConsent(clubId, token);
    const { id } = await apply(token);
    const [row] = await inClub((tx) => tx.select().from(application).where(eq(application.id, id)));
    expect(row).toMatchObject({ youthConsentId: consentId, status: "waiting_for_approval" });
    const [consent] = await inClub((tx) => tx.select().from(youthConsent).where(eq(youthConsent.id, consentId)));
    expect(consent!.usedAt).toBeInstanceOf(Date);
    expect(await openConsent(clubId, token)).toBeNull();
    await expect(apply(token)).rejects.toMatchObject({ field: "consent", code: "notFound" });
  });
});
