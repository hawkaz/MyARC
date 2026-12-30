import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { club, membershipTerm, person, setting, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { clubDate, createMembershipTerm, createMembershipType } from "@/lib/membership";
import { createRenewalLink } from "@/lib/membership/renewal-links";
import { recordEvent } from "@/lib/payments";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { loadRenewal } from "./load";

// Sample data only, in a club of its own: the processor's keys are made up and never used.
const clubId = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-renew-"));
const today = () => clubDate(new Date(), "UTC");
let n = 0;

async function linked(priceCents = 2500) {
  return withClub(clubId, async (tx) => {
    const typeId = await createMembershipType(tx, "system", {
      name: `Individual ${++n}`,
      priceCents,
      termMonths: 12,
      renewalModel: "anniversary",
      proration: "none",
      votes: true,
      eligibilityNotes: "",
      householdAllowed: false,
    });
    const [row] = await tx.insert(person).values({ clubId, name: "Pat Sample", email: "pat@example.org", phone: "555-0100" }).returning({ id: person.id });
    const termId = await createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate: today(), status: "active" });
    return { termId, token: await createRenewalLink(tx, termId, today()) };
  });
}

const pay = (termId: string) =>
  withClub(clubId, (tx) =>
    recordEvent(tx, "test", {
      kind: "payment",
      eventId: `evt_${randomUUID()}`,
      type: "checkout.completed",
      providerPaymentId: `pay_${randomUUID()}`,
      grossCents: 2500,
      feeCents: 0,
      currency: "USD",
      paidAt: new Date(),
      payerPersonId: null,
      purposeType: "renewal",
      purposeId: termId,
    }),
  );

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  await setSetting(clubId, "club.timeZone", "UTC");
  await setSetting(clubId, "club.modules", { finance: true });
  await setSetting(clubId, "payments.credentials", { stripe: { secretKey: "sk_test_sample_N0CALL", webhookSecret: "whsec_sample_N0CALL" } });
  await setSetting(clubId, "payments.manualInstructions", "Pay at a meeting.");
});

afterAll(async () => {
  await withClub(clubId, (tx) => tx.delete(setting).where(eq(setting.clubId, clubId)));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("loadRenewal", () => {
  it("shows only the link's term: the name, type, expiry and amount, and the ways to pay", async () => {
    const { token } = await linked();
    const page = await loadRenewal(clubId, token, false);
    expect(page).toEqual({
      state: "open",
      name: "Pat Sample",
      typeName: `Individual ${n}`,
      endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      inGrace: false,
      dueCents: 2500,
      providers: ["stripe"],
      manualInstructions: "Pay at a meeting.",
    });
    expect(JSON.stringify(page)).not.toMatch(/example\.org|555-0100/);
  });

  it("offers no way to pay when nothing is due", async () => {
    const { token } = await linked(0);
    expect(await loadRenewal(clubId, token, false)).toMatchObject({ state: "open", dueCents: 0, providers: [], manualInstructions: "" });
  });

  it("refuses a tampered or unknown link alike, naming nobody", async () => {
    const { token } = await linked();
    const last = token.at(-1) === "A" ? "B" : "A";
    expect(await loadRenewal(clubId, `${token.slice(0, -1)}${last}`, false)).toEqual({ state: "refused" });
    expect(await loadRenewal(clubId, "nonsense", true)).toEqual({ state: "refused" });
  });

  it("says a link just used up is paid straight after checkout, and refuses it otherwise or once an hour has passed", async () => {
    const { termId, token } = await linked();
    await pay(termId);
    expect(await loadRenewal(clubId, token, true)).toEqual({ state: "paid" });
    expect(await loadRenewal(clubId, token, false)).toEqual({ state: "refused" });
    await withClub(clubId, (tx) => tx.execute(`update renewal_link set used_at = now() - interval '61 minutes' where membership_term_id = '${termId}'`));
    expect(await loadRenewal(clubId, token, true)).toEqual({ state: "refused" });
  });

  it("marks a term in its grace period", async () => {
    const { termId, token } = await linked();
    await withClub(clubId, (tx) => tx.update(membershipTerm).set({ status: "grace" }).where(eq(membershipTerm.id, termId)));
    expect(await loadRenewal(clubId, token, false)).toMatchObject({ state: "open", inGrace: true });
  });
});
