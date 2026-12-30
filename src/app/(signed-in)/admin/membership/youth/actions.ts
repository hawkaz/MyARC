"use server";
import { revalidatePath } from "next/cache";
import { withClub } from "@/db";
import { saveYouthMembership } from "@/lib/membership/youth";
import { can } from "@/lib/permissions";
import { viewer } from "../../../viewer";

export type SaveState = { status: "idle" } | { status: "saved"; at: number; on: boolean } | { status: "forbidden" | "failed"; at: number };

/** Switches youth membership for someone who holds membership.manage (docs/specs/youth-consent.md, part 2). */
export async function saveYouth(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const on = form.get("enabled") === "on";
  const at = Date.now();
  try {
    const allowed = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return false;
      await saveYouthMembership(tx, person.id, on);
      return true;
    });
    if (!allowed) return { status: "forbidden", at };
  } catch (error) {
    console.error("Saving youth membership failed:", error);
    return { status: "failed", at };
  }
  revalidatePath("/admin/membership/youth");
  return { status: "saved", at, on };
}
