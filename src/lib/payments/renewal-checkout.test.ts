import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditEntry, club, membershipTerm, person, renewalLink, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { clubDate, createMembershipTerm, createMembershipType, retireMembershipType } from "@/lib/membership";
import { createRenewalLink, findRenewalLink } from "@/lib/membership/renewal-links";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { CheckoutError, handleWebhook, startRenewalCheckout, type PaymentProvider } from ".";
import { signTestWebhook, TEST_SIGNATURE_HEADER, testProvider } from "./test-adapter.ts";

// Sample data only. Terms join today in the club's time zone, so each is current and expires in a year.
const clubA = randomUUID();
const clubB = randomUUID();
const secret = "whsec_sample_only";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-renewal-checkout-"));
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const other: PaymentProvider = { ...testProvider, name: "other", credentialFields: [{ key: "apiKey", pattern: /^\S+$/ }] };
const list = { test: testProvider, other };
const description = (typeName: string) => `${typeName} renewal`;
const today = () => clubDate(new Date(), "America/New_York");
let n = 0;

async function linked(priceCents = 2500): Promise<{ termId: string; personId: string; token: string; typeId: string }> {
  return inA(async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Type ${++n}`,
      priceCents,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    const [row] = await tx.insert(person).values({ clubId: clubA, name: "Pat Sample", email: "pat@example.org" }).returning({ id: person.id });
    const termId = await createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate: today(), status: "active" });
    return { termId, personId: row!.id, typeId, token: await createRenewalLink(tx, termId, today()) };
  });
}

const refusal = (promise: Promise<unknown>) => promise.then(() => "no error", (error: unknown) => (error instanceof CheckoutError ? error.reason : String(error)));
const start = (token: string, provider = "test", clubId = clubA) => startRenewalCheckout(clubId, token, provider, { description, providers: list });

function webhookPayment(termId: string, grossCents: number) {
  const body = JSON.stringify({
    kind: "payment",
    eventId: `evt_${randomUUID()}`,
    type: "checkout.completed",
    providerPaymentId: `pay_${randomUUID()}`,
    grossCents,
    feeCents: 100,
    currency: "USD",
    paidAt: new Date().toISOString(),
    payerPersonId: null,
    purposeType: "renewal",
    purposeId: termId,
  });
  return new Request("http://localhost/api/payments/test/webhook", { method: "POST", body, headers: { [TEST_SIGNATURE_HEADER]: signTestWebhook(secret, body) } });
}
const deliver = (request: Request) => handleWebhook(request, "test", { clubId: async () => clubA, providers: list, allow: () => true });

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
    await setSetting(id, "payments.credentials", { test: { webhookSecret: secret } });
    await setSetting(id, "club.modules", { finance: true });
    await setSetting(id, "club.timeZone", "America/New_York");
    await setSetting(id, "club.address", "https://members.example.org");
  }
});

afterAll(async () => {
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.delete(setting).where(eq(setting.clubId, id)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("startRenewalCheckout", () => {
  it("asks the processor for the next term's price, for that member's renewal, returning to the link", async () => {
    const { termId, personId, token } = await linked();
    const create = vi.spyOn(testProvider, "createCheckout");
    const { url } = await start(token);
    expect(url).toMatch(/\?amount=2500$/);
    const [, request] = create.mock.calls[0]!;
    expect(request).toMatchObject({ amountCents: 2500, currency: "USD", description: `Type ${n} renewal`, payerPersonId: personId, purposeType: "renewal", purposeId: termId });
    expect(request.successUrl).toBe(`https://members.example.org/renew/${token}?checkout=done`);
    expect(request.cancelUrl).toBe(`https://members.example.org/renew/${token}?checkout=cancelled`);
    create.mockRestore();
  });

  it("audits each checkout on the term, by its person, with nothing that finds the link", async () => {
    const { termId, personId, token } = await linked();
    await start(token);
    await start(token);
    const entries = await inA((tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.action, "renewalLink.checkout"), eq(auditEntry.targetId, termId))).orderBy(asc(auditEntry.seq)),
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ actor: personId, targetType: "membership_term", after: { provider: "test", amountCents: 2500 } });
    const [stored] = await inA((tx) => tx.select({ hash: renewalLink.tokenHash }).from(renewalLink).where(eq(renewalLink.membershipTermId, termId)));
    expect(JSON.stringify(entries)).not.toContain(token);
    expect(JSON.stringify(entries)).not.toContain(stored!.hash);
  });

  it("refuses a link that doesn't work, an unconnected processor and nothing due, calling no processor", async () => {
    const create = vi.spyOn(testProvider, "createCheckout");
    const { token, typeId } = await linked();
    const last = token.at(-1) === "A" ? "B" : "A";
    expect(await refusal(start(`${token.slice(0, -1)}${last}`))).toBe("notFound");
    expect(await refusal(start(token, "test", clubB))).toBe("notFound");
    expect(await refusal(start("not-a-token"))).toBe("notFound");
    expect(await refusal(start(token, "other"))).toBe("provider");
    expect(await refusal(start(token, "stripe"))).toBe("provider");
    const free = await linked(0);
    expect(await refusal(start(free.token))).toBe("notDue");
    await inA((tx) => retireMembershipType(tx, "system", typeId));
    expect(await refusal(start(token))).toBe("notDue");
    const expired = await linked();
    await inA((tx) => tx.update(renewalLink).set({ expiresOn: "2000-01-01" }).where(eq(renewalLink.membershipTermId, expired.termId)));
    expect(await refusal(start(expired.token))).toBe("notFound");
    expect(create).not.toHaveBeenCalled();
    create.mockRestore();
  });

  it("asks only for what is still due after a part payment", async () => {
    const { termId, token } = await linked();
    expect((await deliver(webhookPayment(termId, 1000))).status).toBe(200);
    expect((await start(token)).url).toMatch(/\?amount=1500$/);
  });
});

describe("a renewal paid through the link", () => {
  it("renews the term and uses the link up, so it is refused afterwards", async () => {
    const { termId, personId, token } = await linked();
    await start(token);
    expect((await deliver(webhookPayment(termId, 2500))).status).toBe(200);
    const terms = await inA((tx) => tx.select({ status: membershipTerm.status }).from(membershipTerm).where(eq(membershipTerm.personId, personId)));
    expect(terms.map((t) => t.status)).toEqual(["active", "active"]);
    expect(await inA((tx) => findRenewalLink(tx, token, today()))).toBeNull();
    expect(await refusal(start(token))).toBe("notFound");
  });
});
