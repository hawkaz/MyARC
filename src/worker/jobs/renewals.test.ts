import { randomUUID } from "node:crypto";
import { and, asc, eq, like } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auditEntry, club, membershipTerm, person, renewalLink, renewalNotice, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { createMembershipTerm, createMembershipType } from "@/lib/membership";
import { findRenewalLink } from "@/lib/membership/renewal-links";
import { recordEvent } from "@/lib/payments";
import { setSetting } from "@/lib/settings";
import { clubSchedules } from "@/worker/club-schedules";
import { handlers } from "@/worker/handlers";

// The queue is replaced: each test sees the emails it would have sent. Sample data only.
const email = vi.hoisted(() => ({ sent: [] as { to: string | string[]; template: string; values?: Record<string, string> }[], configured: true, failing: false }));
vi.mock("@/lib/email", async (original) => {
  const actual = await original<typeof import("@/lib/email")>();
  return {
    ...actual,
    sendEmail: async (_clubId: string, message: (typeof email.sent)[number]) => {
      if (!email.configured) throw new actual.EmailNotConfiguredError("Not set up");
      if (email.failing) throw new Error("The queue is down");
      actual.renderEmail(message.template as Parameters<typeof actual.renderEmail>[0], message.values);
      email.sent.push(message);
      return randomUUID();
    },
  };
});

const scheduled = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/lib/jobs", async (original) => ({
  ...(await original<typeof import("@/lib/jobs")>()),
  scheduleClubJob: async (...args: unknown[]) => void scheduled.push(args),
}));

const { RENEWALS_JOB, runRenewals, scheduleRenewals } = await import("./renewals.ts");

/** Noon UTC on a date: the club's date in UTC. */
const on = (date: string) => new Date(`${date}T12:00:00Z`);

async function newClub(): Promise<{ clubId: string; typeId: string }> {
  const clubId = randomUUID();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
  const typeId = await withClub(clubId, (tx) =>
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
  return { clubId, typeId };
}

/** A member whose term runs from joinDate for a year; joining 2027-01-01 expires 2027-12-31. */
async function member(clubId: string, typeId: string, joinDate = "2027-01-01", mail: string | null = "pat@example.org") {
  return withClub(clubId, async (tx) => {
    const [row] = await tx.insert(person).values({ clubId, name: "Pat Sample", email: mail }).returning({ id: person.id });
    const termId = await createMembershipTerm(tx, "system", { personId: row!.id, membershipTypeId: typeId, joinDate, status: "active" });
    return { personId: row!.id, termId };
  });
}

const reminders = () => email.sent.map((m) => [m.template, m.values?.days ?? null]);
const statusOf = async (clubId: string, id: string) =>
  (await withClub(clubId, (tx) => tx.select({ status: membershipTerm.status }).from(membershipTerm).where(eq(membershipTerm.id, id))))[0]?.status;

beforeAll(async () => {
  await migrate();
});

beforeEach(() => {
  email.sent.length = 0;
  email.configured = true;
  email.failing = false;
});

describe("reminders", () => {
  it("are sent at each interval, once each, with the type, expiry date and days left", async () => {
    const { clubId, typeId } = await newClub();
    await member(clubId, typeId);
    for (const date of ["2027-11-30", "2027-12-01", "2027-12-01", "2027-12-17", "2027-12-20", "2027-12-28", "2027-12-31"]) await runRenewals(clubId, on(date));
    expect(reminders()).toEqual([
      ["renewalReminder", "30"],
      ["renewalReminder", "14"],
      ["renewalReminder", "3"],
    ]);
    expect(email.sent[0]).toMatchObject({
      to: "pat@example.org",
      values: { name: "Pat Sample", clubName: "Sample Radio Club", typeName: "Individual", expiresOn: "December 31, 2027", days: "30" },
    });
  });

  it("send only the latest interval reached to a term first seen late", async () => {
    const { clubId, typeId } = await newClub();
    await member(clubId, typeId);
    await runRenewals(clubId, on("2027-12-21"));
    expect(reminders()).toEqual([["renewalReminder", "14"]]);
  });

  it("stop as soon as the member pays, and the paid term never goes to grace or lapses", async () => {
    const { clubId, typeId } = await newClub();
    const { termId } = await member(clubId, typeId);
    await runRenewals(clubId, on("2027-12-01"));
    await withClub(clubId, (tx) =>
      recordEvent(tx, "test", {
        kind: "payment", eventId: `evt_${randomUUID()}`, type: "checkout.completed", providerPaymentId: `pay_${randomUUID()}`, grossCents: 2500, feeCents: 0,
        currency: "USD", paidAt: new Date(), payerPersonId: null, purposeType: "renewal", purposeId: termId,
      }),
    );
    for (const date of ["2027-12-17", "2027-12-28", "2028-01-01", "2028-03-01"]) await runRenewals(clubId, on(date));
    expect(reminders()).toEqual([["renewalReminder", "30"]]);
    expect(await statusOf(clubId, termId)).toBe("active");
  });

  it("go to nobody without an email address, and to every club only for its own terms", async () => {
    const { clubId, typeId } = await newClub();
    await member(clubId, typeId, "2027-01-01", null);
    const other = await newClub();
    await member(other.clubId, other.typeId);
    await runRenewals(clubId, on("2027-12-01"));
    expect(email.sent).toEqual([]);
  });
});

describe("renewal links", () => {
  it("each reminder carries a new link of its own that opens the term's renewal; the lapse notice none", async () => {
    const { clubId, typeId } = await newClub();
    await setSetting(clubId, "club.address", "https://members.example.org");
    const { termId } = await member(clubId, typeId);
    await runRenewals(clubId, on("2027-12-01"));
    await runRenewals(clubId, on("2027-12-17"));
    const urls = email.sent.map((m) => new URL(m.values!.renewUrl!));
    expect(urls.map((u) => u.origin)).toEqual(["https://members.example.org", "https://members.example.org"]);
    expect(urls[0]!.pathname).not.toBe(urls[1]!.pathname);
    for (const url of urls) {
      const token = url.pathname.replace(/^\/renew\//, "");
      expect(await withClub(clubId, (tx) => findRenewalLink(tx, token, "2027-12-17"))).toMatchObject({ termId });
    }
    await runRenewals(clubId, on("2028-01-31"));
    expect(email.sent.at(-1)).toMatchObject({ template: "renewalLapsed" });
    expect(email.sent.at(-1)!.values).not.toHaveProperty("renewUrl");
  });
});

describe("grace and lapse", () => {
  it("move the term, then send the club's lapse notice once, all audited", async () => {
    const { clubId, typeId } = await newClub();
    const { termId } = await member(clubId, typeId);
    await setSetting(clubId, "renewals.reminderDays", [3]);
    await setSetting(clubId, "renewals.lapseNotice", "Rejoin at the next meeting.");
    await runRenewals(clubId, on("2027-12-30"));
    await runRenewals(clubId, on("2028-01-01"));
    expect(await statusOf(clubId, termId)).toBe("grace");
    await runRenewals(clubId, on("2028-01-31"));
    await runRenewals(clubId, on("2028-02-01"));
    expect(await statusOf(clubId, termId)).toBe("lapsed");
    expect(reminders()).toEqual([
      ["renewalReminder", "3"],
      ["renewalLapsed", null],
    ]);
    expect(email.sent[1]?.values).toMatchObject({ expiresOn: "December 31, 2027", notice: "Rejoin at the next meeting." });
    const audits = await withClub(clubId, (tx) =>
      tx.select().from(auditEntry).where(and(eq(auditEntry.targetId, termId), like(auditEntry.action, "%.%"))).orderBy(asc(auditEntry.seq)),
    );
    expect(audits.filter((a) => a.action !== "membershipTerm.create").map((a) => [a.action, a.actor, a.after])).toEqual([
      ["renewal.reminder", "system", { daysBefore: 3 }],
      ["membershipTerm.status", "system", { status: "grace" }],
      ["membershipTerm.status", "system", { status: "lapsed" }],
      ["renewal.lapseNotice", "system", null],
    ]);
  });

  it("send no lapse notice more than 7 days after the lapse date", async () => {
    const { clubId, typeId } = await newClub();
    await member(clubId, typeId, "2026-01-01");
    // Expired 2026-12-31; lapsed on 2027-01-31; the notice window closed on 2027-02-07.
    await runRenewals(clubId, on("2027-02-08"));
    expect(email.sent).toEqual([]);
  });
});

describe("the daily run", () => {
  it("sends nothing twice when two runs overlap", async () => {
    const { clubId, typeId } = await newClub();
    for (let i = 0; i < 5; i++) await member(clubId, typeId);
    // And one that expired on 2027-10-31, so lapses on 2027-12-01 after 30 days' grace.
    await member(clubId, typeId, "2026-11-01");
    const runs = () => Promise.all([1, 2, 3].map(() => runRenewals(clubId, on("2027-12-01"))));
    await runs();
    await runs();
    expect(reminders().filter(([t]) => t === "renewalReminder")).toHaveLength(5);
    expect(reminders().filter(([t]) => t === "renewalLapsed")).toHaveLength(1);
    const claims = await withClub(clubId, (tx) => tx.select().from(renewalNotice));
    expect(claims).toHaveLength(6);
  });

  it("moves and sends nothing while the membership module is off", async () => {
    const { clubId, typeId } = await newClub();
    const { termId } = await member(clubId, typeId);
    await setSetting(clubId, "club.modules", { membership: false });
    await runRenewals(clubId, on("2028-03-01"));
    expect(await statusOf(clubId, termId)).toBe("active");
    expect(email.sent).toEqual([]);
  });

  it("still moves statuses without email set up, and sends the waiting email once it is", async () => {
    const { clubId, typeId } = await newClub();
    const { termId } = await member(clubId, typeId);
    email.configured = false;
    await runRenewals(clubId, on("2028-01-31"));
    expect(await statusOf(clubId, termId)).toBe("lapsed");
    expect(await withClub(clubId, (tx) => tx.select().from(renewalNotice))).toEqual([]);
    email.configured = true;
    await runRenewals(clubId, on("2028-02-02"));
    expect(reminders()).toEqual([["renewalLapsed", null]]);
  });

  it("gives back the claim and fails the run when the queue fails, so a retry sends it", async () => {
    const { clubId, typeId } = await newClub();
    await member(clubId, typeId);
    email.failing = true;
    await expect(runRenewals(clubId, on("2027-12-01"))).rejects.toThrow("The queue is down");
    expect(await withClub(clubId, (tx) => tx.select().from(renewalNotice))).toEqual([]);
    expect(await withClub(clubId, (tx) => tx.select().from(renewalLink))).toEqual([]);
    email.failing = false;
    await runRenewals(clubId, on("2027-12-01"));
    expect(reminders()).toEqual([["renewalReminder", "30"]]);
  });

  it("is a worker handler, scheduled daily at 09:05 in the club's time zone", async () => {
    expect(handlers.map((h) => h.name)).toContain(RENEWALS_JOB);
    expect(clubSchedules.find((s) => s.label === "Renewals")?.schedule).toBe(scheduleRenewals);
    const { clubId } = await newClub();
    await setSetting(clubId, "club.timeZone", "America/Phoenix");
    await scheduleRenewals(clubId);
    expect(scheduled).toContainEqual([clubId, RENEWALS_JOB, "5 9 * * *", {}, "America/Phoenix"]);
  });
});
