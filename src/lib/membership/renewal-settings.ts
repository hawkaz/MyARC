// The renewal settings form (P1-11, docs/specs/renewals.md, part 3): reads the club's reminder
// intervals, grace period and lapse notice text, and saves what the membership manager changed.
import type { ClubTransaction } from "../../db/index.ts";
import { readSetting, writeSetting } from "../settings/index.ts";

export const MAX_REMINDERS = 6;
export const MAX_DAYS = 365;
export const MAX_LAPSE_NOTICE = 2000;

export type RenewalSettings = { reminderDays: number[]; graceDays: number; lapseNotice: string };
export type RenewalProblem = { field: "reminderDays" | "graceDays" | "lapseNotice"; code: string };

export class RenewalSettingsError extends Error {
  override name = "RenewalSettingsError";
  constructor(readonly problems: RenewalProblem[]) {
    super(`Renewal settings are not valid: ${problems.map((p) => `${p.field}:${p.code}`).join(", ")}`);
  }
}

export async function readRenewalSettings(tx: ClubTransaction, clubId: string): Promise<RenewalSettings> {
  return {
    reminderDays: await readSetting(tx, clubId, "renewals.reminderDays"),
    graceDays: await readSetting(tx, clubId, "renewals.graceDays"),
    lapseNotice: await readSetting(tx, clubId, "renewals.lapseNotice"),
  };
}

const WHOLE = /^\d+$/;

/** Checks the form's text: intervals as comma-separated days, the grace period in days and the notice. */
export function parseRenewalSettings(input: { reminderDays: string; graceDays: string; lapseNotice: string }): RenewalSettings {
  const problems: RenewalProblem[] = [];
  const parts = input.reminderDays.split(/[,\s]+/).filter(Boolean);
  if (parts.length === 0) problems.push({ field: "reminderDays", code: "required" });
  else if (!parts.every((part) => WHOLE.test(part) && Number(part) >= 1 && Number(part) <= MAX_DAYS)) problems.push({ field: "reminderDays", code: "outOfRange" });
  const reminderDays = [...new Set(parts.map(Number))].sort((a, b) => b - a);
  if (reminderDays.length > MAX_REMINDERS) problems.push({ field: "reminderDays", code: "tooMany" });
  const grace = input.graceDays.trim();
  if (!WHOLE.test(grace) || Number(grace) > MAX_DAYS) problems.push({ field: "graceDays", code: "outOfRange" });
  if (input.lapseNotice.length > MAX_LAPSE_NOTICE) problems.push({ field: "lapseNotice", code: "tooLong" });
  if (problems.length) throw new RenewalSettingsError(problems);
  return { reminderDays, graceDays: Number(grace), lapseNotice: input.lapseNotice };
}

/** Saves the form, writing (and auditing) only the settings that changed. Throws RenewalSettingsError, writing nothing, on bad input. */
export async function saveRenewalSettings(
  tx: ClubTransaction,
  clubId: string,
  actor: string,
  input: { reminderDays: string; graceDays: string; lapseNotice: string },
): Promise<void> {
  const next = parseRenewalSettings(input);
  const current = await readRenewalSettings(tx, clubId);
  if (next.reminderDays.join(",") !== current.reminderDays.join(",")) await writeSetting(tx, clubId, "renewals.reminderDays", next.reminderDays, actor);
  if (next.graceDays !== current.graceDays) await writeSetting(tx, clubId, "renewals.graceDays", next.graceDays, actor);
  if (next.lapseNotice !== current.lapseNotice) await writeSetting(tx, clubId, "renewals.lapseNotice", next.lapseNotice, actor);
}
