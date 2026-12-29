import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, payment, payout, person, refund, refundRequest, role, setting, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { clubDate } from "@/lib/membership";
import { grantRole, seedDefaultRoles } from "@/lib/permissions";
import { generateMasterKey } from "@/lib/secrets";
import { setSetting } from "@/lib/settings";
import type { PaymentProvider, RefundRequest } from "./provider.ts";
import { recordEvent } from "./record.ts";
import { noonOn } from "./manual.ts";
import { listPayments, listPayouts, PENDING_DAYS, refundPayment, RefundError, type RefundInput } from "./refunds.ts";
import { testProvider } from "./test-adapter.ts";

// Sample data only. The rows stay after the run: payments are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const keyDir = mkdtempSync(join(tmpdir(), "myarc-refunds-"));
const timeZone = "America/Phoenix";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const today = () => clubDate(new Date(), timeZone);
let treasurer = "";
let member = "";

// The test processor, remembering every refund it was asked for. It never moves money.
const asked: RefundRequest[] = [];
let refuse = false;
const spy: PaymentProvider = {
  ...testProvider,
  async refund(_credentials, request) {
    if (refuse) throw new Error("declined");
    asked.push(request);
    return { providerRefundId: `re_${request.idempotencyKey}` };
  },
};
const providers = { test: spy };

async function paid(provider: string, grossCents: number, feeCents: number, paidAt = new Date(), payerPersonId: string | null = null): Promise<string> {
  const providerPaymentId = `pay_${randomUUID()}`;
  await inA((tx) =>
    recordEvent(tx, provider, { kind: "payment", eventId: `evt_${randomUUID()}`, type: "checkout.completed", providerPaymentId, grossCents, feeCents, currency: "USD", paidAt, payerPersonId, purposeType: "dues", purposeId: null }),
  );
  const [row] = await inA((tx) => tx.select({ id: payment.id }).from(payment).where(eq(payment.providerPaymentId, providerPaymentId)));
  return row!.id;
}

const byHand = (paymentId: string, input: Partial<RefundInput> = {}): RefundInput => ({ key: randomUUID(), paymentId, amountCents: 1000, method: "check", reference: "2001", refundedOn: today(), ...input });
const refundAs = (personId: string, input: RefundInput) => inA((tx) => refundPayment(tx, personId, input, { providers }));
const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof RefundError ? [error.reason, ...error.fields].join(":") : String(error)),
  );

beforeAll(async () => {
  const keyPath = join(keyDir, "master");
  writeFileSync(keyPath, generateMasterKey());
  process.env.MYARC_KEY_PATH = keyPath;
  await migrate();
  for (const id of [clubA, clubB]) {
    await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
    await setSetting(id, "club.modules", { finance: true });
    await setSetting(id, "club.timeZone", timeZone);
  }
  await setSetting(clubA, "payments.credentials", { test: { webhookSecret: "whsec_sample_only" } });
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
  await withClub(clubA, (tx) => tx.delete(setting).where(and(eq(setting.clubId, clubA), eq(setting.key, "payments.credentials"))));
  delete process.env.MYARC_KEY_PATH;
  rmSync(keyDir, { recursive: true, force: true });
});

describe("refundPayment by hand", () => {
  it("stores a partial refund of a check payment against it, with who recorded it", async () => {
    const id = await paid("check", 2400, 0);
    const input = byHand(id, { amountCents: 1000 });
    expect(await refundAs(treasurer, input)).toEqual({ outcome: "refunded" });
    const refunds = await inA((tx) => tx.select().from(refund).where(eq(refund.paymentId, id)));
    expect(refunds).toMatchObject([{ amountCents: 1000, feeReturnedCents: 0, netCents: 1000, providerRefundId: input.key }]);
    expect(refunds[0]!.refundedAt).toEqual(noonOn(today(), timeZone));
    expect(await inA((tx) => tx.select().from(refundRequest).where(eq(refundRequest.paymentId, id)))).toMatchObject([
      { amountCents: 1000, method: "check", reference: "2001", requestedByPersonId: treasurer },
    ]);
    const audit = await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, refunds[0]!.id)).orderBy(asc(auditEntry.seq)));
    expect(audit).toMatchObject([{ actor: treasurer, action: "refund.recorded" }]);
    expect(asked).toHaveLength(0);
  });

  it("refunds once for a key sent twice", async () => {
    const id = await paid("cash", 2400, 0);
    const input = byHand(id, { method: "cash", reference: "" });
    expect(await refundAs(treasurer, input)).toEqual({ outcome: "refunded" });
    expect(await refundAs(treasurer, input)).toEqual({ outcome: "duplicate" });
    expect(await inA((tx) => tx.select().from(refund).where(eq(refund.paymentId, id)))).toHaveLength(1);
  });

  it("refuses more than is left, a wrong input or someone without finance.post, recording nothing", async () => {
    const id = await paid("zelle", 2400, 0, new Date(Date.now() - 3 * 86_400_000));
    await refundAs(treasurer, byHand(id, { amountCents: 2000, method: "zelle", reference: "ZL1" }));
    expect(await refusal(refundAs(treasurer, byHand(id, { amountCents: 401 })))).toBe("tooMuch:amountCents");
    expect(await refusal(refundAs(member, byHand(id)))).toBe("forbidden");
    expect(await refusal(refundAs(treasurer, byHand(id, { key: "not-a-key" })))).toBe("invalid");
    expect(await refusal(refundAs(treasurer, byHand(id, { amountCents: 0 })))).toBe("invalid:amountCents");
    expect(await refusal(refundAs(treasurer, byHand(id, { amountCents: 1.5 })))).toBe("invalid:amountCents");
    expect(await refusal(refundAs(treasurer, byHand(id, { method: "card", reference: "x".repeat(101), refundedOn: "2001-01-01" })))).toBe("invalid:method:reference:refundedOn");
    expect(await refusal(refundAs(treasurer, byHand(id, { method: "check", reference: " " })))).toBe("invalid:reference");
    expect(await refusal(refundAs(treasurer, byHand(id, { refundedOn: "2999-01-01" })))).toBe("invalid:refundedOn");
    expect(await refusal(refundAs(treasurer, byHand(id, { refundedOn: "2026-02-30" })))).toBe("invalid:refundedOn");
    expect(await refusal(refundAs(treasurer, byHand(id, { method: "zelle", reference: "" })))).toBe("invalid:reference");
    expect(await refusal(refundAs(treasurer, byHand(id, { amountCents: -5, refundedOn: "2999-01-01" })))).toBe("invalid:amountCents:refundedOn");
    expect(await refusal(refundAs(treasurer, byHand(randomUUID())))).toBe("notFound");
    const elsewhere = await withClub(clubB, async (tx) =>
      (await tx.insert(payment).values({ provider: "cash", providerPaymentId: `pay_${randomUUID()}`, purposeType: "dues", grossCents: 100, feeCents: 0, netCents: 100, paidAt: new Date() }).returning({ id: payment.id }))[0]!.id,
    );
    expect(await refusal(refundAs(treasurer, byHand(elsewhere, { amountCents: 1 })))).toBe("notFound");
    expect(await refusal(withClub(clubB, (tx) => refundPayment(tx, treasurer, byHand(id), { providers })))).toBe("forbidden");
    expect(await inA((tx) => tx.select().from(refund).where(eq(refund.paymentId, id)))).toHaveLength(1);
    expect(await inA((tx) => tx.select().from(refundRequest).where(eq(refundRequest.paymentId, id)))).toHaveLength(1);
    const [first] = await inA((tx) => tx.select().from(refund).where(eq(refund.paymentId, id)));
    expect(await inA((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, first!.id)))).toHaveLength(1);
  });
});

describe("refundPayment through the processor", () => {
  it("asks the processor with the payment's ID, the amount and the key, and keeps the refund ID", async () => {
    const id = await paid("test", 2400, 100);
    const input: RefundInput = { key: randomUUID(), paymentId: id, amountCents: 2400 };
    expect(await refundAs(treasurer, input)).toEqual({ outcome: "requested" });
    const [row] = await inA((tx) => tx.select({ provider: payment.providerPaymentId }).from(payment).where(eq(payment.id, id)));
    expect(asked.at(-1)).toEqual({ providerPaymentId: row!.provider, amountCents: 2400, idempotencyKey: input.key });
    expect(await inA((tx) => tx.select().from(refund).where(eq(refund.paymentId, id)))).toHaveLength(0);
    expect(await inA((tx) => tx.select().from(refundRequest).where(eq(refundRequest.paymentId, id)))).toMatchObject([
      { amountCents: 2400, method: "processor", providerRefundId: `re_${input.key}`, requestedByPersonId: treasurer },
    ]);
    const audit = await inA((tx) => tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, id), eq(auditEntry.action, "refund.requested"))));
    expect(audit).toMatchObject([{ actor: treasurer, after: { amountCents: 2400, providerRefundId: `re_${input.key}` } }]);
    expect(await refundAs(treasurer, input)).toEqual({ outcome: "duplicate" });
    expect(asked.filter((a) => a.idempotencyKey === input.key)).toHaveLength(1);
  });

  it("counts a pending refund against what is left, until the webhook stores it", async () => {
    const id = await paid("test", 3000, 100);
    await refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 2000 });
    expect(await refusal(refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 1001 }))).toBe("tooMuch:amountCents");
    const [listed] = await inA((tx) => listPayments(tx, { paymentId: id }));
    expect(listed).toMatchObject({ refundedCents: 0, pendingCents: 2000, status: "paid" });
    const [request] = await inA((tx) => tx.select().from(refundRequest).where(eq(refundRequest.paymentId, id)));
    const [pay] = await inA((tx) => tx.select().from(payment).where(eq(payment.id, id)));
    await inA((tx) =>
      recordEvent(tx, "test", { kind: "refund", eventId: `evt_${randomUUID()}`, type: "refund.created", providerPaymentId: pay!.providerPaymentId, providerRefundId: request!.providerRefundId, amountCents: 2000, feeReturnedCents: 60, refundedAt: new Date() }),
    );
    const [after] = await inA((tx) => listPayments(tx, { paymentId: id }));
    expect(after).toMatchObject({ refundedCents: 2000, pendingCents: 0, status: "partlyRefunded" });
    expect(await refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 1000 })).toEqual({ outcome: "requested" });
  });

  it("checks two refunds of one payment at once one after the other", async () => {
    const id = await paid("test", 2400, 100);
    const key = randomUUID();
    const same = await Promise.all([refundAs(treasurer, { key, paymentId: id, amountCents: 500 }), refundAs(treasurer, { key, paymentId: id, amountCents: 500 })]);
    expect(same.map((r) => r.outcome).sort()).toEqual(["duplicate", "requested"]);
    const both = await Promise.all([1, 2].map(() => refusal(refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 1500 }))));
    expect(both.sort()).toEqual(["no error", "tooMuch:amountCents"]);
  });

  it(`stops counting a pending refund after ${PENDING_DAYS} days, as the processor may have failed it`, async () => {
    const id = await paid("test", 2400, 100);
    const stale = new Date(Date.now() - (PENDING_DAYS + 1) * 86_400_000);
    await inA((tx) => tx.insert(refundRequest).values({ paymentId: id, key: randomUUID(), amountCents: 2400, method: "processor", providerRefundId: "re_failed", requestedByPersonId: treasurer, createdAt: stale }));
    const [listed] = await inA((tx) => listPayments(tx, { paymentId: id }));
    expect(listed).toMatchObject({ pendingCents: 0, status: "paid" });
    expect(await refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 2400 })).toEqual({ outcome: "requested" });
  });

  it("refuses a processor the club hasn't connected, or one that fails, recording nothing", async () => {
    const id = await paid("test", 2400, 100);
    refuse = true;
    expect(await refusal(refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 100 }))).toBe("failed");
    refuse = false;
    await setSetting(clubA, "payments.credentials", {});
    expect(await refusal(refundAs(treasurer, { key: randomUUID(), paymentId: id, amountCents: 100 }))).toBe("notConnected");
    await setSetting(clubA, "payments.credentials", { test: { webhookSecret: "whsec_sample_only" } });
    expect(await inA((tx) => tx.select().from(refundRequest).where(eq(refundRequest.paymentId, id)))).toHaveLength(0);
  });
});

describe("listPayments and listPayouts", () => {
  it("shows gross, fee, net and status, newest first, and each filter narrows the list", async () => {
    const old = new Date("2025-03-15T19:00:00Z");
    const first = await paid("square", 5000, 175, old, member);
    const second = await paid("square", 6000, 204, new Date("2025-03-16T03:00:00Z"));
    const later = await paid("square", 7000, 233, new Date("2025-03-16T08:00:00Z"));
    const [pay] = await inA((tx) => tx.select().from(payment).where(eq(payment.id, first)));
    await inA((tx) => recordEvent(tx, "square", { kind: "refund", eventId: `evt_${randomUUID()}`, type: "refund.updated", providerPaymentId: pay!.providerPaymentId, providerRefundId: "rf_1", amountCents: 5000, feeReturnedCents: 0, refundedAt: old }));

    // 03:00 UTC on the 16th is still the 15th in Phoenix; 08:00 UTC is the 16th there.
    const march = await inA((tx) => listPayments(tx, { from: "2025-03-15", to: "2025-03-15", provider: "square" }));
    expect(march.map((p) => p.id)).toEqual([second, first]);
    expect((await inA((tx) => listPayments(tx, { from: "2025-03-16", to: "2025-03-16", provider: "square" }))).map((p) => p.id)).toEqual([later]);
    expect(march[1]).toMatchObject({ grossCents: 5000, feeCents: 175, netCents: 4825, refundedCents: 5000, status: "refunded", payerName: "Kim Sample" });
    expect(march[0]).toMatchObject({ grossCents: 6000, feeCents: 204, netCents: 5796, status: "paid" });
    expect((await inA((tx) => listPayments(tx, { from: "2025-03-15", to: "2025-03-16", status: "refunded" }))).map((p) => p.id)).toEqual([first]);
    expect(await inA((tx) => listPayments(tx, { from: "2025-03-15", to: "2025-03-16", provider: "paypal" }))).toHaveLength(0);
    expect((await inA((tx) => listPayments(tx, { payerPersonId: member }))).map((p) => p.id)).toEqual([first]);
    expect((await withClub(clubB, (tx) => listPayments(tx))).map((p) => p.id)).not.toContain(first);
  });

  it("lists payouts by arrival date and provider", async () => {
    const arrived = (amountCents: number, at: string) =>
      inA((tx) => recordEvent(tx, "stripe", { kind: "payout", eventId: `evt_${randomUUID()}`, type: "payout.paid", providerPayoutId: `po_${randomUUID()}`, amountCents, currency: "USD", arrivedAt: new Date(at) }));
    await arrived(9621, "2025-04-02T18:00:00Z");
    await arrived(-500, "2025-04-03T05:00:00Z"); // still April 2 in Phoenix
    await arrived(1200, "2025-04-03T18:00:00Z");
    const found = await inA((tx) => listPayouts(tx, { from: "2025-04-02", to: "2025-04-02" }));
    expect(found).toMatchObject([{ provider: "stripe", amountCents: -500 }, { provider: "stripe", amountCents: 9621 }]);
    expect(await inA((tx) => listPayouts(tx, { from: "2025-04-02", to: "2025-04-02", provider: "square" }))).toHaveLength(0);
    expect(await inA((tx) => tx.select().from(payout))).not.toHaveLength(0);
  });
});
