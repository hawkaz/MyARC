import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { application, club, manualPayment, membershipType, payment, paymentNotice, person, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { createPosition, movePosition } from "@/lib/positions";
import { setSetting } from "@/lib/settings";

// The queue is replaced: each test sees the emails it would have sent, rendered. Sample data only.
type Sent = { to: string | string[]; template: string; values?: Record<string, string>; text: string };
const email = vi.hoisted(() => ({ sent: [] as Sent[], configured: true }));
vi.mock("@/lib/email", async (original) => {
  const actual = await original<typeof import("@/lib/email")>();
  return {
    ...actual,
    sendEmail: async (_clubId: string, message: Omit<Sent, "text">) => {
      if (!email.configured) throw new actual.EmailNotConfiguredError("Not set up");
      const { subject, text } = actual.renderEmail(message.template as Parameters<typeof actual.renderEmail>[0], message.values);
      email.sent.push({ ...message, text: `${subject}\n${text}` });
      return randomUUID();
    },
  };
});
const scheduled = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/lib/jobs", async (original) => ({
  ...(await original<typeof import("@/lib/jobs")>()),
  scheduleClubJob: async (...args: unknown[]) => void scheduled.push(args),
}));

const { notifyPayments, PAYMENT_NOTICES_JOB, PAYMENT_SUMMARY_JOB, schedulePaymentNotices, schedulePaymentSummaries, sendPaymentSummaries, setPaymentNoticeChoice } = await import("./notify.ts");

const timeZone = "America/Phoenix";
// 08:00 on December 15 in Phoenix (UTC-7): the summary covers December 14 there.
const now = new Date("2026-12-15T15:00:00Z");
type Club = { clubId: string; treasurer: string; secretary: string };

async function newClub(): Promise<Club> {
  const clubId = randomUUID();
  return withClub(clubId, async (tx) => {
    await tx.insert(club).values({ id: clubId, name: "Sample Radio Club" });
    const add = async (name: string, mail: string) => (await tx.insert(person).values({ clubId, name, email: mail }).returning({ id: person.id }))[0]!.id;
    const treasurer = await add("Sam Sample", "sam@example.org");
    const secretary = await add("Kim Sample", "kim@example.org");
    for (const [name, who] of [["Treasurer", treasurer], ["Secretary", secretary]] as const) {
      await movePosition(tx, "system", await createPosition(tx, "system", name), who, "2026-01-01");
    }
    await setPaymentNoticeChoice(tx, "system", secretary, "daily");
    return { clubId, treasurer, secretary };
  }).then(async (made) => {
    await setSetting(made.clubId, "club.timeZone", timeZone);
    await setSetting(made.clubId, "club.address", "https://members.example.org");
    await setSetting(made.clubId, "payments.noticePositions", ["Treasurer", "Secretary"]);
    return made;
  });
}

type Paid = { provider?: string; grossCents?: number; currency?: string; createdAt: string; payerPersonId?: string | null; purposeType?: string; purposeId?: string | null };
async function paid(clubId: string, input: Paid): Promise<string> {
  return withClub(clubId, async (tx) => {
    const gross = input.grossCents ?? 2500;
    const [row] = await tx
      .insert(payment)
      .values({
        clubId,
        provider: input.provider ?? "stripe",
        providerPaymentId: `pi_SECRET_${randomUUID()}`,
        payerPersonId: input.payerPersonId ?? null,
        purposeType: input.purposeType ?? "renewal",
        purposeId: input.purposeId ?? null,
        currency: input.currency ?? "USD",
        grossCents: gross,
        feeCents: 100,
        netCents: gross - 100,
        paidAt: new Date(input.createdAt),
        createdAt: new Date(input.createdAt),
      } as typeof payment.$inferInsert)
      .returning({ id: payment.id });
    return row!.id;
  });
}

async function claims(clubId: string) {
  return withClub(clubId, (tx) => tx.select({ personId: paymentNotice.personId, paymentId: paymentNotice.paymentId, summaryDate: paymentNotice.summaryDate }).from(paymentNotice));
}

let c: Club;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await migrate();
  c = await newClub();
  ids.renewal = await paid(c.clubId, { createdAt: "2026-12-14T20:00:00Z", payerPersonId: c.treasurer });
  // A check recorded by hand late on the 14th in Phoenix, for an application: payer and reference typed in.
  ids.check = await paid(c.clubId, { provider: "check", grossCents: 1500, createdAt: "2026-12-15T06:00:00Z", purposeType: "application" });
  await withClub(c.clubId, (tx) => tx.insert(manualPayment).values({ clubId: c.clubId, paymentId: ids.check!, payerName: "Lee Sample", reference: "CHK-REF-4417", recordedByPersonId: c.treasurer }));
  // An application paid by card early on the 15th: the applicant's name is the payer.
  const typeId = await withClub(c.clubId, async (tx) => (await tx.insert(membershipType).values({ clubId: c.clubId, name: "Full", priceCents: 2500, termMonths: 12, renewalModel: "calendar_year", proration: "none", votes: true }).returning({ id: membershipType.id }))[0]!.id);
  const applicationId = await withClub(c.clubId, async (tx) => (await tx.insert(application).values({ clubId: c.clubId, membershipTypeId: typeId, name: "Ray Sample", email: "ray@example.org" } as typeof application.$inferInsert).returning({ id: application.id }))[0]!.id);
  ids.application = await paid(c.clubId, { provider: "square", createdAt: "2026-12-15T08:00:00Z", purposeType: "application", purposeId: applicationId });
  // Never announced: imported history, and a payment recorded more than 24 hours before now.
  await paid(c.clubId, { provider: "import", createdAt: "2026-12-15T07:00:00Z" });
  ids.old = await paid(c.clubId, { createdAt: "2026-12-13T20:00:00Z" });
});

beforeEach(() => {
  email.sent.length = 0;
  email.configured = true;
});

describe("notifyPayments", () => {
  it("emails each per-payment recipient once about each payment of the last 24 hours, without card, bank or reference details", async () => {
    expect(await notifyPayments(c.clubId, now)).toBe(3);
    expect(email.sent.map((m) => [m.to, m.template])).toEqual(Array(3).fill(["sam@example.org", "paymentReceived"]));
    expect(email.sent.map((m) => m.values?.details)).toEqual([
      "$25.00 from Sam Sample for a membership renewal, paid by Stripe on December 14, 2026",
      "$15.00 from Lee Sample for a membership application, paid by check on December 14, 2026",
      "$25.00 from Ray Sample for a membership application, paid by Square on December 15, 2026",
    ]);
    expect(email.sent[0]!.text).toContain("https://members.example.org/finance/payments");
    expect(email.sent[0]!.text).toContain("https://members.example.org/account/payment-emails");
    for (const m of email.sent) expect(m.text).not.toMatch(/pi_SECRET|CHK-REF|4417/);
    // A second run, as when the job runs twice, sends nothing more.
    expect(await notifyPayments(c.clubId, now)).toBe(0);
    expect((await claims(c.clubId)).filter((r) => r.paymentId).map((r) => r.personId)).toEqual(Array(3).fill(c.treasurer));
  });
});

describe("sendPaymentSummaries", () => {
  it("sends each daily recipient one summary of the club's previous day, once", async () => {
    expect(await sendPaymentSummaries(c.clubId, now)).toBe(1);
    expect(email.sent).toHaveLength(1);
    const [summary] = email.sent;
    expect([summary!.to, summary!.template, summary!.values?.date, summary!.values?.count, summary!.values?.total]).toEqual([
      "kim@example.org",
      "paymentSummary",
      "December 14, 2026",
      "2",
      "$40.00",
    ]);
    expect(summary!.text).toContain("received 2 payments on December 14, 2026, $40.00 in all");
    expect(summary!.text).toContain("- $25.00 from Sam Sample for a membership renewal");
    expect(summary!.text).toContain("- $15.00 from Lee Sample for a membership application");
    expect(summary!.text).not.toMatch(/Ray Sample|pi_SECRET|CHK-REF/);
    expect(await sendPaymentSummaries(c.clubId, new Date("2026-12-15T23:00:00Z"))).toBe(0);
    expect((await claims(c.clubId)).filter((r) => r.summaryDate)).toEqual([{ personId: c.secretary, paymentId: null, summaryDate: "2026-12-14" }]);
  });

  it("totals each currency apart", async () => {
    const other = await newClub();
    await paid(other.clubId, { createdAt: "2026-12-14T20:00:00Z" });
    await paid(other.clubId, { currency: "CAD", grossCents: 1000, createdAt: "2026-12-14T21:00:00Z" });
    expect(await sendPaymentSummaries(other.clubId, now)).toBe(1);
    expect(email.sent[0]!.values?.total).toBe("$25.00 and CA$10.00");
  });

  it("sends nothing on a day with no payments", async () => {
    expect(await sendPaymentSummaries(c.clubId, new Date("2026-12-21T15:00:00Z"))).toBe(0);
    expect(email.sent).toEqual([]);
    expect((await claims(c.clubId)).filter((r) => r.summaryDate === "2026-12-20")).toEqual([]);
  });
});

describe("the edges of each window", () => {
  it("announces a payment recorded just under 24 hours ago, not one just over", async () => {
    const other = await newClub();
    await paid(other.clubId, { grossCents: 1100, createdAt: "2026-12-14T15:01:00Z" });
    await paid(other.clubId, { grossCents: 2200, createdAt: "2026-12-14T14:59:00Z" });
    expect(await notifyPayments(other.clubId, now)).toBe(1);
    expect(email.sent[0]!.values?.details).toMatch(/^\$11\.00 /);
  });

  it("summarizes from local midnight to midnight, leaving imported history out", async () => {
    const other = await newClub();
    // 00:00 and 23:59 on December 14 in Phoenix count; 23:59 on the 13th and 00:00 on the 15th don't.
    await paid(other.clubId, { grossCents: 100, createdAt: "2026-12-14T07:00:00Z" });
    await paid(other.clubId, { grossCents: 200, createdAt: "2026-12-15T06:59:00Z" });
    await paid(other.clubId, { grossCents: 400, createdAt: "2026-12-14T06:59:00Z" });
    await paid(other.clubId, { grossCents: 800, createdAt: "2026-12-15T07:00:00Z" });
    await paid(other.clubId, { provider: "import", grossCents: 1600, createdAt: "2026-12-14T20:00:00Z" });
    expect(await sendPaymentSummaries(other.clubId, now)).toBe(1);
    expect([email.sent[0]!.values?.count, email.sent[0]!.values?.total]).toEqual(["2", "$3.00"]);
  });
});

describe("when nothing can be sent", () => {
  it("claims nothing while email isn't set up or the finance module is off", async () => {
    const other = await newClub();
    await paid(other.clubId, { createdAt: "2026-12-14T20:00:00Z" });
    email.configured = false;
    expect(await notifyPayments(other.clubId, now)).toBe(0);
    expect(await sendPaymentSummaries(other.clubId, now)).toBe(0);
    expect(await claims(other.clubId)).toEqual([]);
    email.configured = true;
    await setSetting(other.clubId, "club.modules", { finance: false });
    expect(await notifyPayments(other.clubId, now)).toBe(0);
    expect(await sendPaymentSummaries(other.clubId, now)).toBe(0);
    expect(email.sent).toEqual([]);
    expect(await claims(other.clubId)).toEqual([]);
  });
});

describe("schedules", () => {
  it("are worker handlers and club schedules", async () => {
    const { handlers } = await import("@/worker/handlers");
    const { clubSchedules } = await import("@/worker/club-schedules");
    expect(handlers.map((h) => h.name)).toEqual(expect.arrayContaining([PAYMENT_NOTICES_JOB, PAYMENT_SUMMARY_JOB]));
    expect(clubSchedules.map((s) => s.schedule)).toEqual(expect.arrayContaining([schedulePaymentNotices, schedulePaymentSummaries]));
  });

  it("schedules the per-payment job every 2 minutes and the summary at 07:05 club time, per club", async () => {
    scheduled.length = 0;
    await schedulePaymentNotices(c.clubId);
    await schedulePaymentSummaries(c.clubId);
    expect(scheduled).toEqual([
      [c.clubId, PAYMENT_NOTICES_JOB, "*/2 * * * *", {}],
      [c.clubId, PAYMENT_SUMMARY_JOB, "5 7 * * *", {}, timeZone],
    ]);
  });
});
