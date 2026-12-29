import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { club, membershipTerm, person, renewalLink, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { recordEvent, type ProviderEvent } from "@/lib/payments";
import { setSetting } from "@/lib/settings";
import { EXPORT_TABLES, exportColumns } from "@/lib/export";
import { createMembershipTerm, createMembershipType, setMembershipTermStatus } from ".";
import { createRenewalLink, findRenewalLink, hashRenewalToken } from "./renewal-links.ts";

// Sample data only. A term joining 2027-01-01 expires 2027-12-31; the grace period is 30 days.
const clubA = randomUUID();
const clubB = randomUUID();
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const TODAY = "2027-12-01";
let typeId = "";

async function member(joinDate = "2027-01-01"): Promise<{ personId: string; termId: string }> {
  return inA(async (tx) => {
    const [row] = await tx.insert(person).values({ clubId: clubA, name: "Pat Sample", email: "pat@example.org" }).returning({ id: person.id });
    const termId = await createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate, status: "active" });
    return { personId: row!.id, termId };
  });
}

const link = (termId: string, today = TODAY) => inA((tx) => createRenewalLink(tx, termId, today));
const find = (token: unknown, today = TODAY, clubId = clubA) => withClub(clubId, (tx) => findRenewalLink(tx, token, today));

const renewalPayment = (termId: string, grossCents: number): ProviderEvent => ({
  kind: "payment",
  eventId: `evt_${randomUUID()}`,
  type: "checkout.completed",
  providerPaymentId: `pay_${randomUUID()}`,
  grossCents,
  feeCents: 0,
  currency: "USD",
  paidAt: new Date(),
  payerPersonId: null,
  purposeType: "renewal",
  purposeId: termId,
});

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Radio Club" }));
  typeId = await inA((tx) =>
    createMembershipType(tx, "system", {
      name: "Individual",
      priceCents: 2500,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    }),
  );
});

describe("renewal_link", () => {
  it("rejects a link to another club's term, and a second link with the same hash", async () => {
    const { termId } = await member();
    const values = { membershipTermId: termId, tokenHash: hashRenewalToken(randomUUID()), expiresOn: "2028-01-30" };
    await expect(withClub(clubB, (tx) => tx.insert(renewalLink).values({ clubId: clubB, ...values }))).rejects.toThrow();
    await inA((tx) => tx.insert(renewalLink).values({ clubId: clubA, ...values }));
    await expect(inA((tx) => tx.insert(renewalLink).values({ clubId: clubA, ...values }))).rejects.toThrow();
  });
});

describe("the data export", () => {
  it("holds renewal links without their token hashes", () => {
    expect(EXPORT_TABLES).toContain(renewalLink);
    expect(exportColumns(renewalLink).map((column) => column.name)).toEqual(["id", "membership_term_id", "expires_on", "used_at", "created_at"]);
  });
});

describe("createRenewalLink", () => {
  it("stores only the token's SHA-256 hash, expiring at the end of the grace period", async () => {
    const { termId } = await member();
    const token = await link(termId);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = await inA((tx) => tx.select().from(renewalLink).where(eq(renewalLink.membershipTermId, termId)));
    expect(rows).toEqual([expect.objectContaining({ tokenHash: hashRenewalToken(token), expiresOn: "2028-01-30", usedAt: null })]);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(hashRenewalToken(token)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("makes a new token every time", async () => {
    const { termId } = await member();
    const tokens = new Set(await Promise.all(Array.from({ length: 20 }, () => link(termId))));
    expect(tokens.size).toBe(20);
  });

  it("refuses a term that isn't current, past its grace period, or another club's", async () => {
    const { termId } = await member();
    await expect(link(termId, "2028-01-31")).rejects.toThrow();
    await expect(withClub(clubB, (tx) => createRenewalLink(tx, termId, TODAY))).rejects.toThrow();
    await expect(link(randomUUID())).rejects.toThrow();
    await inA((tx) => setMembershipTermStatus(tx, "system", termId, "cancelled"));
    await expect(link(termId)).rejects.toThrow();
  });
});

describe("findRenewalLink", () => {
  it("returns the term for a working link, through the last day of the grace period", async () => {
    const { termId, personId } = await member();
    const token = await link(termId);
    const expected = { termId, personId, membershipTypeId: typeId, endDate: "2027-12-31", status: "active" };
    expect(await find(token)).toMatchObject(expected);
    expect(await find(token, "2028-01-30")).toMatchObject(expected);
  });

  it("refuses a tampered, expired, unknown or malformed token, and another club's link", async () => {
    const { termId } = await member();
    const token = await link(termId);
    const last = token.at(-1) === "A" ? "B" : "A";
    expect(await find(`${token.slice(0, -1)}${last}`)).toBeNull();
    expect(await find(token, "2028-01-31")).toBeNull();
    expect(await find(hashRenewalToken(token))).toBeNull();
    for (const bad of ["", `${token}A`, token.slice(1), 42, null, undefined]) expect(await find(bad)).toBeNull();
    expect(await find(token, TODAY, clubB)).toBeNull();
  });

  it("refuses a used link even when the term isn't renewed, as after the new term is cancelled", async () => {
    const { termId } = await member();
    const token = await link(termId);
    await inA((tx) => tx.update(renewalLink).set({ usedAt: new Date() }).where(eq(renewalLink.tokenHash, hashRenewalToken(token))));
    expect(await find(token)).toBeNull();
  });

  it("refuses a link whose term was cancelled", async () => {
    const { termId } = await member();
    const token = await link(termId);
    await inA((tx) => setMembershipTermStatus(tx, "system", termId, "cancelled"));
    expect(await find(token)).toBeNull();
  });
});

describe("renewing a term", () => {
  it("uses up every link of the term in the payment's transaction, so none works again", async () => {
    const { termId } = await member();
    const [first, second] = [await link(termId), await link(termId)];
    const other = await member();
    const untouched = await link(other.termId);
    expect(await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 2500)))).toBe("recorded");
    expect(await find(first)).toBeNull();
    expect(await find(second)).toBeNull();
    const rows = await inA((tx) => tx.select({ usedAt: renewalLink.usedAt }).from(renewalLink).where(eq(renewalLink.membershipTermId, termId)));
    expect(rows.every((row) => row.usedAt instanceof Date)).toBe(true);
    expect(await find(untouched)).not.toBeNull();
  });

  it("leaves the links working when the payment renews nothing", async () => {
    const { termId } = await member();
    const token = await link(termId);
    await inA((tx) => recordEvent(tx, "test", renewalPayment(termId, 1000)));
    expect(await find(token)).toMatchObject({ termId });
  });

  it("refuses a link to a term renewed another way, such as by hand", async () => {
    const { termId, personId } = await member();
    const token = await link(termId);
    await inA((tx) => createMembershipTerm(tx, "system", { personId, membershipTypeId: typeId, joinDate: "2028-01-01", status: "active" }));
    expect(await find(token)).toBeNull();
  });

  it("works for a term in grace until the grace period ends", async () => {
    await setSetting(clubA, "renewals.graceDays", 10);
    const { termId } = await member();
    const token = await link(termId);
    await inA((tx) => tx.update(membershipTerm).set({ status: "grace" }).where(eq(membershipTerm.id, termId)));
    expect(await find(token, "2028-01-10")).toMatchObject({ termId, status: "grace" });
    expect(await find(token, "2028-01-11")).toBeNull();
    await setSetting(clubA, "renewals.graceDays", 30);
  });
});
