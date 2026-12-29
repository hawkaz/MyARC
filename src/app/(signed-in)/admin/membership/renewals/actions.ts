"use server";
import { revalidatePath } from "next/cache";
import { withClub } from "@/db";
import { RenewalSettingsError, saveRenewalSettings, type RenewalProblem } from "@/lib/membership/renewal-settings";
import { can } from "@/lib/permissions";
import { viewer } from "../../../viewer";

export type SaveState =
  | { status: "idle" }
  | { status: "saved"; at: number }
  | { status: "invalid"; at: number; problems: RenewalProblem[] }
  | { status: "forbidden" | "failed"; at: number };

/** Saves the renewal settings for someone who holds membership.manage (docs/specs/renewals.md, part 3). */
export async function saveRenewals(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const text = (name: string) => String(form.get(name) ?? "");
  const at = Date.now();
  try {
    const allowed = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return false;
      await saveRenewalSettings(tx, clubId, person.id, { reminderDays: text("reminderDays"), graceDays: text("graceDays"), lapseNotice: text("lapseNotice") });
      return true;
    });
    if (!allowed) return { status: "forbidden", at };
  } catch (error) {
    if (error instanceof RenewalSettingsError) return { status: "invalid", at, problems: error.problems };
    console.error("Saving renewal settings failed:", error);
    return { status: "failed", at };
  }
  revalidatePath("/admin/membership/renewals");
  return { status: "saved", at };
}
