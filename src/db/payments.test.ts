import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { closeDb, getPool } from "./client.ts";
import { migrate } from "./migrate.ts";
import { club, manualPayment, payment, paymentEvent, payout, person, refund, refundRequest, withClub } from "./index.ts";

// Payment tables are append-only (P1-07, ADR 0008), also for the table owner. Sample data only;
// the rows stay after the run because they can't be deleted.
const clubId = randomUUID();
const paymentId = randomUUID();

async function asOwner(query: string): Promise<string> {
  const client = await getPool().connect();
  try {
    await client.query(query);
    return "no error";
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  await migrate();
  await withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Club" });
    await tx.insert(payment).values({ id: paymentId, provider: "test", providerPaymentId: "pay_1", purposeType: "dues", grossCents: 100, feeCents: 3, netCents: 97, paidAt: new Date() });
    await tx.insert(refund).values({ paymentId, providerRefundId: "re_1", amountCents: 100, netCents: 100, refundedAt: new Date() });
    await tx.insert(payout).values({ provider: "test", providerPayoutId: "po_1", amountCents: 97, arrivedAt: new Date() });
    await tx.insert(paymentEvent).values({ provider: "test", providerEventId: "evt_1", eventType: "checkout.completed", outcome: "recorded" });
    const [treasurer] = await tx.insert(person).values({ clubId, name: "Sam Sample", email: "sam@example.org" }).returning({ id: person.id });
    await tx.insert(manualPayment).values({ paymentId, payerName: "Pat Sample", reference: "1042", recordedByPersonId: treasurer!.id });
    await tx.insert(refundRequest).values({ paymentId, key: randomUUID(), amountCents: 100, method: "processor", providerRefundId: "re_1", requestedByPersonId: treasurer!.id });
  });
  return closeDb;
});

describe("payment tables", () => {
  it.each(["payment", "refund", "payout", "payment_event", "manual_payment", "refund_request"])("%s rejects UPDATE, DELETE and TRUNCATE, also for the owner", async (table) => {
    const where = `where club_id = '${clubId}'`;
    expect(await asOwner(`update ${table} set id = id ${where}`)).toBe("42501");
    expect(await asOwner(`delete from ${table} ${where}`)).toBe("42501");
    expect(await asOwner(`truncate ${table} cascade`)).toBe("42501");
  });

  it("refuses a second manual_payment row for one payment and a payer name over 200 characters", async () => {
    const insert = (payer: string) =>
      asOwner(`insert into manual_payment (club_id, payment_id, payer_name, recorded_by_person_id) select '${clubId}', '${paymentId}', '${payer}', id from person where club_id = '${clubId}' limit 1`);
    expect(await insert("Pat Sample")).toBe("23505");
    expect(await insert("x".repeat(201))).toBe("23514");
    expect(await insert("")).toBe("23514");
    const reference = await asOwner(
      `insert into manual_payment (club_id, payment_id, payer_name, reference, recorded_by_person_id) select '${clubId}', '${paymentId}', 'Pat Sample', '${"x".repeat(101)}', id from person where club_id = '${clubId}' limit 1`,
    );
    expect(reference).toBe("23514");
  });

  it("refuses a manual_payment recorded by another club's person, and hides its rows from another club", async () => {
    const otherClub = randomUUID();
    await withClub(otherClub, (tx) => tx.insert(club).values({ id: otherClub, name: "Other Sample Club" }));
    const outsider = await withClub(otherClub, async (tx) => (await tx.insert(person).values({ clubId: otherClub, name: "Lee Sample", email: "lee@example.org" }).returning({ id: person.id }))[0]!.id);
    const [second] = await withClub(clubId, (tx) =>
      tx.insert(payment).values({ provider: "cash", providerPaymentId: "pay_2", purposeType: "dues", grossCents: 100, feeCents: 0, netCents: 100, paidAt: new Date() }).returning({ id: payment.id }),
    );
    expect(await asOwner(`insert into manual_payment (club_id, payment_id, payer_name, recorded_by_person_id) values ('${clubId}', '${second!.id}', 'Pat Sample', '${outsider}')`)).toBe("23503");
    expect(await withClub(clubId, (tx) => tx.select().from(manualPayment))).toHaveLength(1);
    expect(await withClub(otherClub, (tx) => tx.select().from(manualPayment))).toHaveLength(0);
  });

  it("refuses a refund over the payment's gross, even inserted directly", async () => {
    const code = await asOwner(
      `insert into refund (club_id, payment_id, provider_refund_id, amount_cents, net_cents, refunded_at) values ('${clubId}', '${paymentId}', 're_2', 1, 1, now())`,
    );
    expect(code).toBe("23514");
  });

  it("refuses a refund_request with another method, a zero amount or a long reference, and hides its rows from another club", async () => {
    const insert = (method: string, amount: number, reference = "") =>
      asOwner(
        `insert into refund_request (club_id, payment_id, key, amount_cents, method, reference, provider_refund_id, requested_by_person_id) select '${clubId}', '${paymentId}', gen_random_uuid(), ${amount}, '${method}', '${reference}', 're_x', id from person where club_id = '${clubId}' limit 1`,
      );
    expect(await insert("card", 1)).toBe("23514");
    expect(await insert("cash", 0)).toBe("23514");
    expect(await insert("check", 1, "x".repeat(101))).toBe("23514");
    expect(await insert("check", 1, "1043")).toBe("no error");
    expect(await withClub(randomUUID(), (tx) => tx.select().from(refundRequest))).toHaveLength(0);
  });

  it("refuses a refund_request key used twice, or naming another club's person", async () => {
    const key = randomUUID();
    const insert = (who: string) =>
      asOwner(`insert into refund_request (club_id, payment_id, key, amount_cents, method, provider_refund_id, requested_by_person_id) values ('${clubId}', '${paymentId}', '${key}', 1, 'cash', 're_y', '${who}')`);
    const [own] = await withClub(clubId, (tx) => tx.select({ id: person.id }).from(person).limit(1));
    expect(await insert(own!.id)).toBe("no error");
    expect(await insert(own!.id)).toBe("23505");
    const otherClub = randomUUID();
    await withClub(otherClub, (tx) => tx.insert(club).values({ id: otherClub, name: "Other Sample Club" }));
    const outsider = await withClub(otherClub, async (tx) => (await tx.insert(person).values({ clubId: otherClub, name: "Lee Sample", email: "lee@example.org" }).returning({ id: person.id }))[0]!.id);
    const otherKey = await asOwner(`insert into refund_request (club_id, payment_id, key, amount_cents, method, provider_refund_id, requested_by_person_id) values ('${clubId}', '${paymentId}', gen_random_uuid(), 1, 'cash', 're_z', '${outsider}')`);
    expect(otherKey).toBe("23503");
  });
});
