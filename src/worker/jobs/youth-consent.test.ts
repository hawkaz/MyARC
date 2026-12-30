import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { auditEntry, club, setting, youthConsent, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { createConsentRequest, saveYouthMembership, youthMembershipOn } from "@/lib/membership/youth";
import { clubSchedules } from "@/worker/club-schedules";
import { handlers } from "@/worker/handlers";

const scheduled = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/lib/jobs", async (original) => ({
  ...(await original<typeof import("@/lib/jobs")>()),
  scheduleClubJob: async (...args: unknown[]) => void scheduled.push(args),
}));

const { YOUTH_CONSENT_JOB, scheduleYouthConsent, youthConsentJob } = await import("./youth-consent.ts");

// Sample data only.
const clubId = randomUUID();
const inClub = <T>(fn: Parameters<typeof withClub<T>>[1]) => withClub(clubId, fn);

beforeAll(async () => {
  await migrate();
  await inClub((tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
});

describe("youth membership setting", () => {
  it("is off by default, and a change is saved and audited once", async () => {
    expect(await inClub((tx) => youthMembershipOn(tx))).toBe(false);
    await inClub((tx) => saveYouthMembership(tx, "person-1", true));
    await inClub((tx) => saveYouthMembership(tx, "person-1", true));
    expect(await inClub((tx) => youthMembershipOn(tx))).toBe(true);
    const audit = await inClub((tx) => tx.select().from(auditEntry).where(eq(auditEntry.targetId, "membership.youth")).orderBy(auditEntry.seq));
    expect(audit).toMatchObject([{ actor: "person-1", action: "setting.update", after: { value: true } }]);
    await inClub((tx) => saveYouthMembership(tx, "person-1", false));
    expect(await inClub((tx) => tx.select({ value: setting.value }).from(setting).where(eq(setting.key, "membership.youth")))).toEqual([{ value: false }]);
  });
});

describe("the daily deletion of expired consent requests", () => {
  it("deletes requests past their expiry, with youth membership on or off", async () => {
    const old = await inClub((tx) => createConsentRequest(tx, { dateOfBirth: "2018-03-04", guardianName: "Sam Sample", guardianEmail: "sam@example.org" }, new Date(Date.now() - 8 * 86_400_000)));
    const fresh = await inClub((tx) => createConsentRequest(tx, { dateOfBirth: "2018-03-04", guardianName: "Sam Sample", guardianEmail: "sam@example.org" }));
    await youthConsentJob({ clubId, id: randomUUID(), name: YOUTH_CONSENT_JOB, data: {} } as unknown as Parameters<typeof youthConsentJob>[0]);
    const left = await inClub((tx) => tx.select({ id: youthConsent.id }).from(youthConsent));
    expect(left).toEqual([{ id: fresh.id }]);
    expect(left).not.toContainEqual({ id: old.id });
    // Again with youth membership on.
    await inClub((tx) => saveYouthMembership(tx, "person-1", true));
    const older = await inClub((tx) => createConsentRequest(tx, { dateOfBirth: "2018-03-04", guardianName: "Sam Sample", guardianEmail: "sam@example.org" }, new Date(Date.now() - 9 * 86_400_000)));
    await youthConsentJob({ clubId, id: randomUUID(), name: YOUTH_CONSENT_JOB, data: {} } as unknown as Parameters<typeof youthConsentJob>[0]);
    expect(await inClub((tx) => tx.select({ id: youthConsent.id }).from(youthConsent))).not.toContainEqual({ id: older.id });
  });

  it("is a worker handler, scheduled daily for every club", async () => {
    expect(handlers.map((h) => h.name)).toContain(YOUTH_CONSENT_JOB);
    expect(clubSchedules.find((s) => s.schedule === scheduleYouthConsent)).toBeTruthy();
    await scheduleYouthConsent(clubId);
    expect(scheduled).toContainEqual([clubId, YOUTH_CONSENT_JOB, "40 3 * * *", {}]);
  });
});
