import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { application, auditEntry, club, manualPayment, memberRecord, membershipTerm, payment, person, role, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { clubDate, createApplication, createMembershipTerm, createMembershipType, getApplication, routeApplication, submitApplication, type MembershipTypeInput } from "@/lib/membership";
import { renewed } from "@/lib/membership/renewals";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import { handleWebhook } from ".";
import { ManualPaymentError, noonOn, recordManualPayment, type ManualPaymentInput } from "./manual.ts";
import { signTestWebhook, TEST_SIGNATURE_HEADER, testProvider } from "./test-adapter.ts";

// Sample data only. Clubs and their rows stay after the run: payments are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const secret = "whsec_sample_only";
const keyDir = mkdtempSync(join(tmpdir(), "myarc-manual-"));
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
let treasurer = "";
let member = "";
let n = 0;
const timeZone = "America/Phoenix";
const today = () => clubDate(new Date(), timeZone);

const base: MembershipTypeInput = {
  name: "Individual",
  priceCents: 2400,
  termMonths: 12,
  renewalModel: "anniversary",
  proration: "none",
  votes: true,
  eligibilityNotes: "",
  householdAllowed: false,
};

async function waiting(typeId: string): Promise<string> {
  const id = await inA((tx) =>
    createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org", callSign: `N${++n}CALL`, licenseClass: "General", licenseExpiresOn: "2035-06-30" }),
  );
  await inA(async (tx) => {
    await submitApplication(tx, "applicant", id);
    await routeApplication(tx, "applicant", id);
  });
  return id;
}

async function expiringTerm(typeId: string, joinDate: string, status: "active" | "pending" = "active", clubId = clubA): Promise<string> {
  return withClub(clubId, async (tx) => {
    const [row] = await tx.insert(person).values({ clubId, name: "Lee Sample", email: "lee@example.org" }).returning({ id: person.id });
    return createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate, status });
  });
}

const manual = (purpose: ManualPaymentInput["purpose"], input: Partial<ManualPaymentInput> = {}): ManualPaymentInput => ({
  key: randomUUID(),
  method: "check",
  purpose,
  payerName: "Pat Sample",
  reference: "1042",
  paidOn: today(),
  amountCents: 2400,
  ...input,
});

// The online path: a signed webhook through the test processor, as a hosted checkout's would arrive.
async function online(purposeType: string, purposeId: string, grossCents: number): Promise<number> {
  const eventId = `evt_${randomUUID()}`;
  const body = JSON.stringify({ kind: "payment", eventId, type: "checkout.completed", providerPaymentId: `pay_${eventId}`, grossCents, feeCents: 100, currency: "USD", paidAt: new Date().toISOString(), payerPersonId: null, purposeType, purposeId });
  const request = new Request("http://localhost/api/payments/test/webhook", { method: "POST", body, headers: { [TEST_SIGNATURE_HEADER]: signTestWebhook(secret, body) } });
  const response = await handleWebhook(request, "test", { clubId: async () => clubA, providers: { test: testProvider }, allow: () => true, notifyApproved: async () => undefined });
  return response.status;
}

// What an application's payment leads to, without IDs, call signs or times.
async function applicationState(id: string) {
  const found = (await inA((tx) => getApplication(tx, id)))!;
  const [row] = await inA((tx) => tx.select({ personId: application.personId }).from(application).where(eq(application.id, id)));
  const terms = row?.personId
    ? await inA((tx) =>
        tx.select({ typeId: membershipTerm.membershipTypeId, status: membershipTerm.status, start: membershipTerm.startDate, end: membershipTerm.endDate, price: membershipTerm.priceCents })
          .from(membershipTerm).where(eq(membershipTerm.personId, row.personId!)).orderBy(asc(membershipTerm.startDate)),
      )
    : [];
  const records = row?.personId
    ? await inA((tx) => tx.select({ licenseClass: memberRecord.licenseClass, licenseExpiresOn: memberRecord.licenseExpiresOn, arrlMember: memberRecord.arrlMember }).from(memberRecord).where(eq(memberRecord.personId, row.personId!)))
    : [];
  return { status: found.status, hasPerson: Boolean(row?.personId), terms, records };
}

async function renewalState(termId: string) {
  return inA(async (tx) => {
    const [old] = await tx.select().from(membershipTerm).where(eq(membershipTerm.id, termId));
    const terms = await tx
      .select({ typeId: membershipTerm.membershipTypeId, status: membershipTerm.status, start: membershipTerm.startDate, end: membershipTerm.endDate, price: membershipTerm.priceCents })
      .from(membershipTerm).where(eq(membershipTerm.personId, old!.personId)).orderBy(asc(membershipTerm.startDate));
    const { rows } = await tx.execute<{ renewed: boolean }>(sqlRenewed(termId));
    return { terms, renewed: rows[0]!.renewed };
  });
}

const sqlRenewed = (termId: string) => sql`select ${renewed("t")} as renewed from membership_term t where t.id = ${termId}`;

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof ManualPaymentError ? `${error.reason}${error.field ? `:${error.field}` : ""}` : String(error)),
  );

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  for (const id of [clubA, clubB]) {
    await setSetting(id, "payments.credentials", { test: { webhookSecret: secret } });
    await setSetting(id, "club.modules", { finance: true });
    await setSetting(id, "club.timeZone", timeZone);
  }
  await inA(async (tx) => {
    await seedDefaultRoles(tx, "system");
    const [t] = await tx.insert(person).values({ clubId: clubA, name: "Sam Sample", email: "sam@example.org" }).returning({ id: person.id });
    const [m] = await tx.insert(person).values({ clubId: clubA, name: "Kim Sample", email: "kim@example.org" }).returning({ id: person.id });
    treasurer = t!.id;
    member = m!.id;
    const [found] = await tx.select({ id: role.id }).from(role).where(eq(role.key, "treasurer"));
    await grantRole(tx, "system", found!.id, { person: treasurer });
  });
});

afterAll(async () => {
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.delete(setting).where(and(eq(setting.clubId, id), eq(setting.key, "payments.credentials"))));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("recordManualPayment", () => {
  it("stores a check payment with no fee, paid at noon on its date in the club's time zone, and audits it as the treasurer", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const id = await waiting(typeId);
    const result = await inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "application", applicationId: id }, { paidOn: "2026-12-01", payerName: "  Pat Sample " })));
    expect(result.outcome).toBe("recorded");
    const [row] = await inA((tx) => tx.select().from(payment).where(eq(payment.id, result.paymentId!)));
    expect(row).toMatchObject({ provider: "check", grossCents: 2400, feeCents: 0, netCents: 2400, currency: "USD", purposeType: "application", purposeId: id, payerPersonId: null });
    expect(row!.paidAt.toISOString()).toBe("2026-12-01T19:00:00.000Z");
    const [extra] = await inA((tx) => tx.select().from(manualPayment).where(eq(manualPayment.paymentId, row!.id)));
    expect(extra).toMatchObject({ payerName: "Pat Sample", reference: "1042", recordedByPersonId: treasurer });
    const audit = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, row!.id), eq(auditEntry.action, "payment.recorded"))));
    expect(audit.map((e) => [e.actor, e.after])).toEqual([[treasurer, { provider: "check", grossCents: 2400, feeCents: 0, netCents: 2400 }]]);
  });

  it("refuses without finance.post, with bad fields, and for a purpose that isn't the club's or isn't due, recording nothing", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const id = await waiting(typeId);
    const app = { type: "application", applicationId: id } as const;
    const typeB = await withClub(clubB, (tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const otherApplication = await withClub(clubB, (tx) =>
      createApplication(tx, "applicant", { membershipTypeId: typeB, name: "Pat Sample", email: "pat@example.org", callSign: `N${++n}CALL`, licenseClass: "General", licenseExpiresOn: "2035-06-30" }),
    );
    const otherTerm = await expiringTerm(typeB, "2026-01-15", "active", clubB);
    const draft = await inA((tx) =>
      createApplication(tx, "applicant", { membershipTypeId: typeId, name: "Pat Sample", email: "pat@example.org", callSign: `N${++n}CALL`, licenseClass: "General", licenseExpiresOn: "2035-06-30" }),
    );
    const lifeType = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}`, termMonths: null }));
    const lifeTerm = await expiringTerm(lifeType, "2026-01-15");
    const pendingTerm = await expiringTerm(typeId, "2027-03-01", "pending");
    const before = (await inA((tx) => tx.select({ id: payment.id }).from(payment))).length;
    const cases: [string, string, ManualPaymentInput][] = [
      ["forbidden", member, manual(app)],
      ["invalid:method", treasurer, manual(app, { method: "card" })],
      ["invalid:amountCents", treasurer, manual(app, { amountCents: 0 })],
      ["invalid:amountCents", treasurer, manual(app, { amountCents: 24.5 })],
      ["invalid:amountCents", treasurer, manual(app, { amountCents: 10_000_001 })],
      ["invalid:payerName", treasurer, manual(app, { payerName: "  " })],
      ["invalid:payerName", treasurer, manual(app, { payerName: "x".repeat(201) })],
      ["invalid:reference", treasurer, manual(app, { reference: "" })],
      ["invalid:reference", treasurer, manual(app, { method: "zelle", reference: " " })],
      ["invalid:reference", treasurer, manual(app, { reference: "x".repeat(101) })],
      ["invalid:paidOn", treasurer, manual(app, { paidOn: "2999-01-01" })],
      ["invalid:paidOn", treasurer, manual(app, { paidOn: "1999-12-31" })],
      ["invalid:paidOn", treasurer, manual(app, { paidOn: "2026-02-30" })],
      ["notFound:purpose", treasurer, manual({ type: "application", applicationId: randomUUID() })],
      ["notFound:purpose", treasurer, manual({ type: "renewal", termId: randomUUID() })],
      ["invalid", treasurer, manual(app, { key: "not-a-key" })],
      // Another club's application and term aren't found from this club.
      ["notFound:purpose", treasurer, manual({ type: "application", applicationId: otherApplication })],
      ["notFound:purpose", treasurer, manual({ type: "renewal", termId: otherTerm })],
      // Not due: a draft application, a term that never expires, a pending term.
      ["notDue:purpose", treasurer, manual({ type: "application", applicationId: draft })],
      ["notDue:purpose", treasurer, manual({ type: "renewal", termId: lifeTerm })],
      ["notDue:purpose", treasurer, manual({ type: "renewal", termId: pendingTerm })],
    ];
    // Every wrong field is named at once.
    const all = await inA((tx) => recordManualPayment(tx, treasurer, manual(app, { method: "zelle", reference: "", payerName: "", amountCents: 0 }))).catch((error: ManualPaymentError) => error.fields);
    expect(all).toEqual(["payerName", "reference", "amountCents"]);
    for (const [expected, actor, input] of cases) expect([expected, await refusal(inA((tx) => recordManualPayment(tx, actor, input)))]).toEqual([expected, expected]);
    expect((await inA((tx) => tx.select({ id: payment.id }).from(payment))).length).toBe(before);
    // Cash needs no reference.
    expect(await inA((tx) => recordManualPayment(tx, treasurer, manual(app, { method: "cash", reference: "" })))).toMatchObject({ outcome: "recorded", effect: "waitingForApproval" });
    // Paid in full, it no longer waits for payment.
    expect(await refusal(inA((tx) => recordManualPayment(tx, treasurer, manual(app))))).toBe("notDue:purpose");
  });

  it("a form sent again after it paid the application in full is a duplicate, not a refusal", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const id = await waiting(typeId);
    const input = manual({ type: "application", applicationId: id });
    expect((await inA((tx) => recordManualPayment(tx, treasurer, input))).outcome).toBe("recorded");
    expect((await applicationState(id)).status).toBe("waiting_for_approval");
    expect(await inA((tx) => recordManualPayment(tx, treasurer, input))).toEqual({ outcome: "duplicate", paymentId: null, effect: null, approvedApplicationId: null });
    expect(await inA((tx) => tx.select({ id: payment.id }).from(payment).where(eq(payment.purposeId, id)))).toHaveLength(1);
  });

  it("records one payment for a form sent twice", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const id = await waiting(typeId);
    const input = manual({ type: "application", applicationId: id }, { amountCents: 1000 });
    expect((await inA((tx) => recordManualPayment(tx, treasurer, input))).outcome).toBe("recorded");
    expect((await inA((tx) => recordManualPayment(tx, treasurer, input))).outcome).toBe("duplicate");
    expect(await inA((tx) => tx.select({ id: payment.id }).from(payment).where(eq(payment.purposeId, id)))).toHaveLength(1);
  });
});

describe("a manual payment completes an application as an online one does", () => {
  it.each(["manual", "automatic"] as const)("%s approval: both paths reach the same state", async (approvalMode) => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}`, approvalMode }));
    const [byWebhook, byHand] = [await waiting(typeId), await waiting(typeId)];
    expect(await online("application", byWebhook, 2400)).toBe(200);
    const result = await inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "application", applicationId: byHand })));
    const [webhookState, manualState] = [await applicationState(byWebhook), await applicationState(byHand)];
    expect(manualState).toEqual(webhookState);
    expect(manualState.status).toBe(approvalMode === "automatic" ? "approved" : "waiting_for_approval");
    if (approvalMode === "automatic") expect([manualState.terms.length, manualState.records.length]).toEqual([1, 1]);
    expect(result).toMatchObject({ effect: approvalMode === "automatic" ? "approved" : "waitingForApproval", approvedApplicationId: approvalMode === "automatic" ? byHand : null });
  });

  it("a payment below the amount due leaves it waiting for payment", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const id = await waiting(typeId);
    const result = await inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "application", applicationId: id }, { amountCents: 2399, method: "zelle", reference: "ZL-1" })));
    expect(result.effect).toBe("waitingForPayment");
    expect((await applicationState(id)).status).toBe("waiting_for_payment");
  });
});

describe("a manual payment renews a term as an online one does", () => {
  it("both paths create the same next term and count the old one as renewed, which stops reminders", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const [byWebhook, byHand] = [await expiringTerm(typeId, "2026-01-15"), await expiringTerm(typeId, "2026-01-15")];
    expect(await online("renewal", byWebhook, 2400)).toBe(200);
    const result = await inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "renewal", termId: byHand }, { method: "cash", reference: "" })));
    const [webhookState, manualState] = [await renewalState(byWebhook), await renewalState(byHand)];
    expect(manualState).toEqual(webhookState);
    expect(manualState.terms.map((t) => [t.status, t.start, t.end])).toEqual([["active", "2026-01-15", "2027-01-14"], ["active", "2027-01-15", "2028-01-14"]]);
    expect(manualState.renewed).toBe(true);
    expect(result.effect).toBe("renewed");
    const [row] = await inA((tx) => tx.select({ payer: payment.payerPersonId }).from(payment).where(eq(payment.id, result.paymentId!)));
    const [owner] = await inA((tx) => tx.select({ personId: membershipTerm.personId }).from(membershipTerm).where(eq(membershipTerm.id, byHand)));
    expect(row!.payer).toBe(owner!.personId);
    // Renewed, it takes no further renewal payment.
    expect(await refusal(inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "renewal", termId: byHand }))))).toBe("notDue:purpose");
  });

  it("moves a term in grace back to active, as the webhook does", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const [byWebhook, byHand] = [await expiringTerm(typeId, "2025-12-01"), await expiringTerm(typeId, "2025-12-01")];
    await inA((tx) => tx.update(membershipTerm).set({ status: "grace" }).where(inArray(membershipTerm.id, [byWebhook, byHand])));
    expect(await online("renewal", byWebhook, 2400)).toBe(200);
    await inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "renewal", termId: byHand })));
    const manualState = await renewalState(byHand);
    expect(manualState).toEqual(await renewalState(byWebhook));
    expect(manualState.terms.map((t) => t.status)).toEqual(["active", "active"]);
  });

  it("a renewal payment below the price renews nothing, as the webhook's doesn't", async () => {
    const typeId = await inA((tx) => createMembershipType(tx, "system", { ...base, name: `Type ${++n}` }));
    const termId = await expiringTerm(typeId, "2026-01-15");
    const result = await inA((tx) => recordManualPayment(tx, treasurer, manual({ type: "renewal", termId }, { amountCents: 1000 })));
    expect(result).toMatchObject({ outcome: "recorded", effect: "notRenewed" });
    expect((await renewalState(termId)).terms).toHaveLength(1);
  });
});

describe("noonOn", () => {
  it("is noon on the date in the time zone", () => {
    expect(noonOn("2026-07-04", "America/New_York").toISOString()).toBe("2026-07-04T16:00:00.000Z");
    expect(noonOn("2026-01-04", "America/New_York").toISOString()).toBe("2026-01-04T17:00:00.000Z");
    expect(noonOn("2026-01-04", "Pacific/Auckland").toISOString()).toBe("2026-01-03T23:00:00.000Z");
  });
});
