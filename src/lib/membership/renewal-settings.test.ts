import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { auditEntry, club, withClub } from "@/db";
import { migrate } from "@/db/migrate";
import { parseRenewalSettings, readRenewalSettings, RenewalSettingsError, saveRenewalSettings } from "./renewal-settings.ts";

const clubId = randomUUID();
const form = (reminderDays: string, graceDays = "30", lapseNotice = "") => ({ reminderDays, graceDays, lapseNotice });
const problemsOf = (input: ReturnType<typeof form>) => {
  try {
    parseRenewalSettings(input);
    return [];
  } catch (error) {
    if (!(error instanceof RenewalSettingsError)) throw error;
    return error.problems.map((p) => `${p.field}:${p.code}`);
  }
};

beforeAll(async () => {
  await migrate();
  await withClub(clubId, (tx) => tx.insert(club).values({ id: clubId, name: "Sample Radio Club" }));
});

describe("parseRenewalSettings", () => {
  it("reads comma-separated days, largest first, without repeats", () => {
    expect(parseRenewalSettings(form("3, 30,14 14"))).toEqual({ reminderDays: [30, 14, 3], graceDays: 30, lapseNotice: "" });
  });

  it.each([
    ["", "reminderDays:required"],
    ["30, soon", "reminderDays:outOfRange"],
    ["0", "reminderDays:outOfRange"],
    ["366", "reminderDays:outOfRange"],
    ["1.5", "reminderDays:outOfRange"],
    ["60, 50, 40, 30, 20, 10, 5", "reminderDays:tooMany"],
  ])("refuses intervals %j", (days, problem) => {
    expect(problemsOf(form(days))).toEqual([problem]);
  });

  it("refuses a grace period that isn't 0 to 365 days and a notice over 2,000 characters, naming each field", () => {
    expect(problemsOf(form("30", "-1", "x".repeat(2001)))).toEqual(["graceDays:outOfRange", "lapseNotice:tooLong"]);
    expect(problemsOf(form("30", "366"))).toEqual(["graceDays:outOfRange"]);
    expect(problemsOf(form("30", ""))).toEqual(["graceDays:outOfRange"]);
    expect(problemsOf(form("30", "0"))).toEqual([]);
  });
});

describe("saveRenewalSettings", () => {
  it("writes and audits only what changed", async () => {
    await withClub(clubId, (tx) => saveRenewalSettings(tx, clubId, "person-1", form("30, 14, 3", "10", "Rejoin at the next meeting.")));
    expect(await withClub(clubId, (tx) => readRenewalSettings(tx, clubId))).toEqual({ reminderDays: [30, 14, 3], graceDays: 10, lapseNotice: "Rejoin at the next meeting." });
    const audits = await withClub(clubId, (tx) => tx.select().from(auditEntry).where(eq(auditEntry.action, "setting.update")));
    expect(audits.map((a) => a.targetId).sort()).toEqual(["renewals.graceDays", "renewals.lapseNotice"]);
  });

  it("writes nothing when any field is wrong", async () => {
    await expect(withClub(clubId, (tx) => saveRenewalSettings(tx, clubId, "person-1", form("7", "400")))).rejects.toThrow(RenewalSettingsError);
    expect((await withClub(clubId, (tx) => readRenewalSettings(tx, clubId))).reminderDays).toEqual([30, 14, 3]);
  });
});
