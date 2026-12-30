import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, payment, paymentNotice, paymentNoticeChoice, person, positionTerm, withClub, type ClubTransaction } from "@/db";
import { migrate } from "@/db/migrate";
import { createPosition, movePosition } from "@/lib/positions";
import { getSetting, setSetting } from "@/lib/settings";
import { getPaymentNoticeChoice, paymentNoticeRecipients, PaymentNoticeError, setPaymentNoticeChoice } from "./notify.ts";

// Sample data only. Clubs and their rows stay after the run: terms and audit entries are never deleted.
const clubA = randomUUID();
const clubB = randomUUID();
const actor = "system";
const inA = <T>(fn: (tx: ClubTransaction) => Promise<T>) => withClub(clubA, fn);
const people: Record<string, string> = {};
const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof PaymentNoticeError ? error.reason : String(error)),
  );

async function addPerson(clubId: string, name: string, email: string | null): Promise<string> {
  return withClub(clubId, async (tx) => (await tx.insert(person).values({ clubId, name, email }).returning({ id: person.id }))[0]!.id);
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  await migrate();
  for (const id of [clubA, clubB]) await withClub(id, (tx) => tx.insert(club).values({ id, name: "Sample Club" }));
  people.treasurer = await addPerson(clubA, "Sam Sample", "Sam@Example.org");
  people.secretary = await addPerson(clubA, "Kim Sample", "kim@example.org");
  people.noEmail = await addPerson(clubA, "Lee Sample", null);
  people.former = await addPerson(clubA, "Pat Sample", "pat@example.org");
  people.future = await addPerson(clubA, "Ray Sample", "ray@example.org");
  people.other = await addPerson(clubB, "Jo Sample", "jo@example.org");
  people.household = await addPerson(clubA, "Max Sample", "KIM@example.org");
  await inA(async (tx) => {
    const treasurer = await createPosition(tx, actor, "Treasurer");
    const secretary = await createPosition(tx, actor, "Secretary");
    const president = await createPosition(tx, actor, "President");
    const trustee = await createPosition(tx, actor, "Trustee");
    // The former treasurer's term ended yesterday; the treasurer holds it from then.
    await movePosition(tx, actor, treasurer, people.former!, day(-30));
    await movePosition(tx, actor, treasurer, people.treasurer!, day(-1));
    await movePosition(tx, actor, secretary, people.secretary!, day(-10));
    // The treasurer also holds a second chosen position, and is told once.
    await movePosition(tx, actor, president, people.treasurer!, day(-10));
    await movePosition(tx, actor, trustee, people.noEmail!, day(-10));
    // Shares the secretary's address, in a position named in another case with spaces.
    const webmaster = await createPosition(tx, actor, "webmaster ");
    await movePosition(tx, actor, webmaster, people.household!, day(-10));
    // A term that starts tomorrow doesn't count yet.
    const auditor = await createPosition(tx, actor, "Auditor");
    await tx.insert(positionTerm).values({ clubId: clubA, positionId: auditor, personId: people.future!, startDate: day(1) });
  });
  await setSetting(clubA, "payments.noticePositions", ["Treasurer", "President", "Trustee", "Auditor"]);
  await withClub(clubB, async (tx) => {
    const treasurer = await createPosition(tx, actor, "Treasurer");
    await movePosition(tx, actor, treasurer, people.other!, day(-10));
  });
});

describe("payment notice tables", () => {
  it("keep each club's rows to itself and reject a second claim or a claim of both kinds", async () => {
    const paymentId = await inA(
      async (tx) =>
        (await tx.insert(payment).values({ provider: "cash", providerPaymentId: `pay_${randomUUID()}`, purposeType: "other", grossCents: 100, feeCents: 0, netCents: 100, paidAt: new Date() }).returning({ id: payment.id }))[0]!.id,
    );
    await inA((tx) => tx.insert(paymentNotice).values({ personId: people.secretary!, paymentId }));
    await inA((tx) => tx.insert(paymentNotice).values({ personId: people.secretary!, summaryDate: "2026-12-01" }));
    const failure = (fn: (tx: ClubTransaction) => Promise<unknown>) => inA(fn).then(() => "accepted", (e: { cause?: { constraint?: string } }) => e.cause?.constraint);
    expect(await failure((tx) => tx.insert(paymentNotice).values({ personId: people.secretary!, paymentId }))).toBe("payment_notice_once");
    expect(await failure((tx) => tx.insert(paymentNotice).values({ personId: people.secretary!, summaryDate: "2026-12-01" }))).toBe("payment_notice_once");
    expect(await failure((tx) => tx.insert(paymentNotice).values({ personId: people.secretary!, paymentId, summaryDate: "2026-12-02" }))).toBe("payment_notice_one_kind");
    expect(await failure((tx) => tx.insert(paymentNotice).values({ personId: people.secretary! }))).toBe("payment_notice_one_kind");
    expect(await failure((tx) => tx.insert(paymentNoticeChoice).values({ personId: people.secretary!, mode: "weekly" as "each" }))).toBe("payment_notice_choice_mode");
    // Another club's person can't be pointed at, and another club sees no rows.
    expect(await failure((tx) => tx.insert(paymentNotice).values({ personId: people.other!, summaryDate: "2026-12-01" }))).toBe("payment_notice_person_fk");
    const otherPayment = await withClub(
      clubB,
      async (tx) =>
        (await tx.insert(payment).values({ provider: "cash", providerPaymentId: `pay_${randomUUID()}`, purposeType: "other", grossCents: 100, feeCents: 0, netCents: 100, paidAt: new Date() }).returning({ id: payment.id }))[0]!.id,
    );
    expect(await failure((tx) => tx.insert(paymentNotice).values({ personId: people.secretary!, paymentId: otherPayment }))).toBe("payment_notice_payment_fk");
    expect(await failure((tx) => tx.insert(paymentNoticeChoice).values({ personId: people.other!, mode: "daily" }))).toBe("payment_notice_choice_person_fk");
    await inA((tx) => tx.insert(paymentNoticeChoice).values({ personId: people.former!, mode: "daily" }));
    expect(await failure((tx) => tx.insert(paymentNoticeChoice).values({ personId: people.former!, mode: "each" }))).toBe("payment_notice_choice_person_unique");
    expect(await withClub(clubB, (tx) => tx.select().from(paymentNotice))).toEqual([]);
    expect(await withClub(clubB, (tx) => tx.select().from(paymentNoticeChoice))).toEqual([]);
  });
});

describe("paymentNoticeRecipients", () => {
  it("defaults to the Treasurer and takes up to 50 names, none blank", async () => {
    expect(await getSetting(clubB, "payments.noticePositions")).toEqual(["Treasurer"]);
    const refused = (value: string[]) => setSetting(clubB, "payments.noticePositions", value).then(() => "saved", () => "refused");
    expect(await refused(Array.from({ length: 51 }, (_, i) => `Position ${i}`))).toBe("refused");
    expect(await refused(["Treasurer", "  "])).toBe("refused");
    expect(await refused(Array.from({ length: 50 }, (_, i) => `Position ${i}`))).toBe("saved");
    await setSetting(clubB, "payments.noticePositions", ["Treasurer"]);
  });

  it("lists today's holders of the chosen positions with an email, once each, by email", async () => {
    expect(await inA((tx) => paymentNoticeRecipients(tx))).toEqual([{ personId: people.treasurer, name: "Sam Sample", email: "sam@example.org", mode: "each" }]);
    expect(await withClub(clubB, (tx) => paymentNoticeRecipients(tx))).toEqual([{ personId: people.other, name: "Jo Sample", email: "jo@example.org", mode: "each" }]);
  });

  it("follows the club's choice of positions, matched in any case, and each person's choice", async () => {
    await setSetting(clubA, "payments.noticePositions", ["Treasurer", " SECRETARY", "Webmaster"]);
    await inA((tx) => setPaymentNoticeChoice(tx, actor, people.secretary!, "daily"));
    // Two people who share an address are two recipients, each with their own choice.
    const recipients = await inA((tx) => paymentNoticeRecipients(tx));
    expect(recipients.map((r) => r.email)).toEqual(["kim@example.org", "kim@example.org", "sam@example.org"]);
    expect(recipients.map((r) => [r.name, r.mode]).sort()).toEqual([
      ["Kim Sample", "daily"],
      ["Max Sample", "each"],
      ["Sam Sample", "each"],
    ]);
    await setSetting(clubA, "payments.noticePositions", []);
    expect(await inA((tx) => paymentNoticeRecipients(tx))).toEqual([]);
    await setSetting(clubA, "payments.noticePositions", ["Treasurer", "Secretary"]);
  });
});

describe("setPaymentNoticeChoice", () => {
  it("stores the mode with one audit entry per change", async () => {
    const id = people.treasurer!;
    expect(await inA((tx) => getPaymentNoticeChoice(tx, id))).toBe("each");
    await inA((tx) => setPaymentNoticeChoice(tx, actor, id, "daily"));
    await inA((tx) => setPaymentNoticeChoice(tx, actor, id, "daily"));
    await inA((tx) => setPaymentNoticeChoice(tx, actor, id, "each"));
    expect(await inA((tx) => getPaymentNoticeChoice(tx, id))).toBe("each");
    const entries = await inA((tx) =>
      tx
        .select({ action: auditEntry.action, before: auditEntry.before, after: auditEntry.after })
        .from(auditEntry)
        .where(and(eq(auditEntry.targetType, "payment_notice_choice"), eq(auditEntry.targetId, id)))
        .orderBy(asc(auditEntry.seq)),
    );
    expect(entries).toEqual([
      { action: "paymentNoticeChoice.update", before: { mode: "each" }, after: { mode: "daily" } },
      { action: "paymentNoticeChoice.update", before: { mode: "daily" }, after: { mode: "each" } },
    ]);
  });

  it("refuses another mode, or a person who isn't the club's", async () => {
    expect(await reason(inA((tx) => setPaymentNoticeChoice(tx, actor, people.treasurer!, "weekly")))).toBe("invalid");
    expect(await reason(inA((tx) => setPaymentNoticeChoice(tx, actor, people.other!, "daily")))).toBe("notFound");
    expect(await reason(inA((tx) => setPaymentNoticeChoice(tx, actor, "not-a-uuid", "daily")))).toBe("notFound");
  });
});
